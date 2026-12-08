/**
 * The stale-save race (research/round2/PLAN.md item 6, grill E2):
 * two admin pages, A advances the phase and pays heart income, B still
 * holds the old snapshot and saves the whole document. Without a version
 * check B's save puts the phase back and drops the income.
 *
 * Runs admin.js's real saveGameState() and PhaseManager over the contended
 * Node store (_contended-firestore-stub.js), one client per "page".
 * Before the fix both tests FAIL (the store ends in B's stale state and B's
 * save reports success); after it they pass. research/round2/race-repro.md
 * keeps both outputs.
 */
const test = require('node:test');
const assert = require('node:assert');
const { createContendedFirestore } = require('./_contended-firestore-stub');

function fakeElement() {
    return {
        textContent: '', className: '', innerHTML: '', style: {}, hidden: false,
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        addEventListener() {}, appendChild() {}, remove() {}, querySelector: () => null, querySelectorAll: () => []
    };
}
global.window = global.window || {};
global.document = { getElementById: () => fakeElement(), querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, createElement: () => fakeElement(), title: '' };
global.firebase = { firestore: { FieldValue: { arrayUnion: (v) => v, arrayRemove: (v) => v, serverTimestamp: () => null, delete: () => null, increment: (n) => n } } };
global.GAMES_CONFIG = require('../../shared/scripts/games-config.js');
require('../../shared/scripts/icon-svgs.js');
global.ICON_SVGS = global.window.ICON_SVGS;
global.iconSvg = global.window.iconSvg;
require('../../shared/scripts/versioned-save.js');
require('../../full/scripts/action-logger.js');
global.ActionLogger = global.window.ActionLogger;
require('../../full/scripts/admin.js');
require('../../full/scripts/phase-manager.js');
const PhaseManager = global.window.PhaseManager;
const saveGameState = global.window.saveGameState;
const setState = global.window.__setAdminTestState;

const DOC = 'tournaments/demo';
function baseDoc() {
    return {
        status: 'playing',
        currentPhase: { name: 'scoring_vp', roundNumber: 3, startedAt: '2026-12-05T18:00:00.000Z' },
        teams: [{ id: 1, name: 'Red', points: 30 }, { id: 2, name: 'Blue', points: 20 }],
        gameQueue: [{ id: 1003, status: 'ongoing', slot: 1, roundNumber: 3 }],
        gameHistory: [], pointsHistory: [], heartHexControl: { q0r0: 1 }, board: {}
    };
}
const copy = (v) => JSON.parse(JSON.stringify(v));

/** One "admin page": its own client and its own gameState copy, saving through admin.js. */
function page(db, gs) {
    return {
        gs,
        save: async () => { global.window.firebaseDB = db; setState({ gameState: gs, currentTournamentId: 'demo' }); return saveGameState(); }
    };
}

test('admin.js saveGameState: a stale whole-document save must not undo the other page', async () => {
    const { client, store } = createContendedFirestore({ [DOC]: baseDoc() });
    const A = page(client(), copy(store[DOC]));
    const B = page(client(), copy(store[DOC]));   // B loaded the same snapshot as A

    // A: advanced to hex_placement_1 and paid the heart income
    A.gs.currentPhase.name = 'hex_placement_1';
    A.gs.teams[0].points = 33;
    A.gs.pointsHistory.push({ round: 3, pointsAwarded: { Red: 3 } });
    assert.strictEqual(await A.save(), true, 'A saves fine');

    // B, still on the old snapshot, confirms a match result
    B.gs.teams[0].points = 31;
    B.gs.gameQueue[0].status = 'completed';
    const savedB = await B.save();

    const doc = store[DOC];
    assert.strictEqual(doc.currentPhase.name, 'hex_placement_1', 'the phase must not regress to B\'s stale copy');
    assert.strictEqual(doc.teams[0].points, 33, 'the income A paid must survive');
    assert.strictEqual(savedB, false, 'B\'s stale save must be refused, not reported as saved');
});

test('PhaseManager: B advancing from a stale phase must not overwrite A\'s two advances', async () => {
    const { client, store } = createContendedFirestore({ [DOC]: baseDoc() });
    const A = page(client(), copy(store[DOC]));
    const B = page(client(), copy(store[DOC]));
    const mk = (p) => {
        const pm = new PhaseManager(p.gs, { uiManager: { showStatus: () => {} }, saveCallback: p.save, logActionCallback: () => {} });
        pm.recheckRequirements = () => {};
        pm.renderPhaseIndicator = () => {};
        return pm;
    };
    const pmA = mk(A), pmB = mk(B);
    pmA._onAwardPoints = () => { A.gs.teams[0].points += 3; A.gs.pointsHistory.push({ round: 3, pointsAwarded: { Red: 3 } }); };

    assert.strictEqual(await pmA.advancePhase(true), true, 'A: scoring_vp -> scoring_hex');
    assert.strictEqual(await pmA.advancePhase(true), true, 'A: scoring_hex -> hex_placement_1, income paid');
    assert.strictEqual(store[DOC].currentPhase.name, 'hex_placement_1');
    assert.strictEqual(store[DOC].teams[0].points, 33);

    const okB = await pmB.advancePhase(true);   // B still believes the phase is scoring_vp

    assert.strictEqual(store[DOC].currentPhase.name, 'hex_placement_1', 'B must not drag the phase back to scoring_hex');
    assert.strictEqual(store[DOC].teams[0].points, 33, 'B must not drop the income');
    assert.strictEqual(okB, false, 'B\'s advance must report failure');
});

test('admin.js saveGameState: a stale AUTOMATIC save shows no toast, a stale manual save does', async () => {
    const { client, store } = createContendedFirestore({ [DOC]: baseDoc() });
    const A = page(client(), copy(store[DOC]));
    const B = page(client(), copy(store[DOC]));
    const toasts = [];
    const prevToast = global.showToast;
    global.showToast = (msg) => toasts.push(msg);
    try {
        A.gs.currentPhase.slots = { 1: 'lobby', 2: 'setup' };
        assert.strictEqual(await A.save(), true);
        // B (another open page) tries the same automatic step from its older snapshot
        B.gs.currentPhase.slots = { 1: 'playing', 2: 'setup' };
        const saveB = async (opts) => { setState({ gameState: B.gs, currentTournamentId: 'demo' }); global.window.firebaseDB = client(); return saveGameState(undefined, opts); };
        assert.strictEqual(await saveB({ auto: true }), false, 'refused as stale');
        assert.deepStrictEqual(toasts, [], 'no toast for the automatic step');
        assert.strictEqual(await saveB(), false, 'still stale');
        assert.ok(toasts.some(t => /Another admin changed/.test(t)), 'the manual save gets the toast');
    } finally {
        global.showToast = prevToast;
    }
});
