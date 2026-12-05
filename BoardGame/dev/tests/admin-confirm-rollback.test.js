/**
 * confirmResult's rollback (research/round2 item 4) must never overwrite a
 * newer tournament state that the snapshot listener already applied: when
 * two admins confirm at the same moment, the loser's versioned save is
 * refused, and by then the winner's document may already be on the loser's
 * page. Found by the emulator's two-admin result race (round 08, 2026-12-05).
 *
 * Same Node loading pattern as admin-action-status.test.js.
 */
const test = require('node:test');
const assert = require('node:assert');

function fakeElement(tag) {
    const classes = new Set();
    let text = '';
    const el = {
        tagName: (tag || 'div').toUpperCase(),
        innerHTML: '', style: {}, disabled: false, children: [],
        onclick: null,
        // Like the DOM: assigning textContent drops every child node.
        get textContent() { return text; },
        set textContent(v) { text = String(v); el.children.length = 0; },
        // innerHTML likewise; the status line now sets HTML so team names can be coloured.
        get innerHTML() { return text; },
        set innerHTML(v) { text = String(v).replace(/<[^>]*>/g, ''); el.children.length = 0; },
        get className() { return [...classes].join(' '); },
        set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            toggle: (c) => classes.has(c) ? classes.delete(c) : classes.add(c),
            contains: (c) => classes.has(c)
        },
        addEventListener() {}, remove() {},
        appendChild(child) { el.children.push(child); return child; },
        querySelector: () => null, querySelectorAll: () => []
    };
    return el;
}

const statusEl = fakeElement('div');
global.window = global.window || {};
global.document = {
    getElementById: (id) => (id === 'statusMessage' ? statusEl : fakeElement()),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    createElement: (tag) => fakeElement(tag)
};
global.firebase = { firestore: { FieldValue: { arrayUnion: (v) => v, arrayRemove: (v) => v, serverTimestamp: () => null } } };
global.GAMES_CONFIG = require('../../shared/scripts/games-config.js');
require('../../shared/scripts/icon-svgs.js');
global.ICON_SVGS = global.window.ICON_SVGS;
global.iconSvg = global.window.iconSvg;
require('../../full/scripts/action-logger.js');
global.ActionLogger = global.window.ActionLogger;
require('../../full/scripts/admin.js');


const rollbackConfirmResult = global.window.rollbackConfirmResult;
const setState = global.window.__setAdminTestState;

function stateAt(version, points) {
    return {
        stateVersion: version,
        teams: [{ id: 1, name: 'A', points, gamesWon: points, gamesLost: 0, gamesPlayed: points, splitCount: 0, challengeSplitCount: 0 }],
        gameHistory: new Array(points).fill({}),
        gamesPlayed: points,
        board: { q0r0: 1 },
        heartHexControl: {},
        gameQueue: [{ id: 7, status: 'completed' }]
    };
}
const ctxFor = (version) => ({
    matchId: 7,
    stateVersion: version,
    prevTeamStats: { 1: { gamesWon: 0, gamesLost: 0, gamesPlayed: 0, splitCount: 0, challengeSplitCount: 0, points: 0 } },
    prevGamesPlayed: 0,
    prevHistoryLength: 0,
    prevBoard: {},
    prevHeartHexControl: {},
    prevQueueEntry: { id: 7, status: 'ongoing' }
});

test('same version (no newer state arrived): the pre-click copies are restored', () => {
    statusEl.textContent = '';
    const gs = stateAt(5, 1);
    setState({ gameState: gs });
    rollbackConfirmResult(ctxFor(5));
    assert.strictEqual(gs.teams[0].points, 0);
    assert.strictEqual(gs.gameHistory.length, 0);
    assert.strictEqual(gs.gameQueue[0].status, 'ongoing');
    assert.deepStrictEqual(gs.board, {});
    assert.match(statusEl.textContent, /rolled back/);
});

test('a newer version is on the page already: nothing is restored, the server state stays', () => {
    statusEl.textContent = '';
    const gs = stateAt(6, 1);   // the winner's save (v6) reached this page before the rollback
    setState({ gameState: gs });
    rollbackConfirmResult(ctxFor(5));
    assert.strictEqual(gs.teams[0].points, 1, 'points from the server state kept');
    assert.strictEqual(gs.gameHistory.length, 1);
    assert.strictEqual(gs.gameQueue[0].status, 'completed');
    assert.deepStrictEqual(gs.board, { q0r0: 1 });
    assert.match(statusEl.textContent, /latest state/);
});

test('a context without a version (older callers) still restores', () => {
    const gs = stateAt(9, 1);
    setState({ gameState: gs });
    const ctx = ctxFor(5); delete ctx.stateVersion;
    rollbackConfirmResult(ctx);
    assert.strictEqual(gs.teams[0].points, 0);
});
