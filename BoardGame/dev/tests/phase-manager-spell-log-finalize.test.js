/**
 * _clearSpellPhaseState() and the manual spell log.
 *
 * Since Round 2 (2026-12) the Spell Log bar writes its spell_used_manual
 * entry the moment the admin adds a line (admin-improved-adapter.js
 * addSpellLogEntry, helpers in full/scripts/spell-log.js), so the phase
 * manager must NOT write anything when the window closes: a second write
 * would double every spell in the summary. It only clears the window's list
 * and deactivates the digital spell phase.
 *
 * Same require pattern as phase-manager-slot-requirements.test.js: stub
 * global.window, require the plain-script file, read the class back off it.
 */
const test = require('node:test');
const assert = require('node:assert');

global.window = global.window || {};
global.ICON_SVGS = global.ICON_SVGS || new Proxy({}, { get: () => '' });
require('../../full/scripts/phase-manager.js');
const PhaseManager = global.window.PhaseManager;

function makePhaseManager(gameState, logActionCallback) {
    return new PhaseManager(gameState, { logActionCallback });
}

function makeCallerPhaseManager(gameState, logActionCallback) {
    const pm = new PhaseManager(gameState, {
        uiManager: { showStatus: () => {} },
        saveCallback: async () => {},
        logActionCallback
    });
    pm.recheckRequirements = () => {};
    pm.renderPhaseIndicator = () => {};
    return pm;
}

const ENTRIES = [
    { id: 'sl_1', teamId: 't1', teamName: 'Red', spellId: 'get-away', spellName: 'Irti minusta', actionLogId: 'log1', addedAt: 1 },
    { id: 'sl_2', teamId: 't2', teamName: 'Blue', spellId: '__other__', spellName: 'Shield', actionLogId: 'log2', addedAt: 2 }
];

function baseGameState(overrides = {}) {
    return {
        currentPhase: { name: 'spell_window_2', roundNumber: 3 },
        spellPhase: { isActive: true },
        spellWindowLog: JSON.parse(JSON.stringify(ENTRIES)),
        ...overrides
    };
}

test('_clearSpellPhaseState writes no log entry (the bar already logged each spell when it was added)', async () => {
    const logged = [];
    const pm = makePhaseManager(baseGameState(), (...args) => logged.push(args));

    await pm._clearSpellPhaseState();

    assert.strictEqual(logged.length, 0);
});

test('_clearSpellPhaseState clears gameState.spellWindowLog', async () => {
    const gs = baseGameState();
    await makePhaseManager(gs, () => {})._clearSpellPhaseState();
    assert.strictEqual(gs.spellWindowLog, null);
});

test('_clearSpellPhaseState deactivates spellPhase.isActive', async () => {
    const gs = baseGameState();
    await makePhaseManager(gs, () => {})._clearSpellPhaseState();
    assert.strictEqual(gs.spellPhase.isActive, false);
});

test('_clearSpellPhaseState is harmless when the list is empty or absent', async () => {
    const logged = [];
    await makePhaseManager(baseGameState({ spellWindowLog: [] }), (...a) => logged.push(a))._clearSpellPhaseState();
    const gsAbsent = baseGameState(); delete gsAbsent.spellWindowLog;
    await makePhaseManager(gsAbsent, (...a) => logged.push(a))._clearSpellPhaseState();
    assert.strictEqual(logged.length, 0);
    assert.strictEqual(gsAbsent.spellWindowLog, null);
});

test('advancePhase into an auto-inserted break clears the list and writes nothing', async () => {
    const logged = [];
    const gs = {
        currentPhase: { name: 'spell_window_4', roundNumber: 3 },
        spellPhase: { isActive: true },
        breakSettings: { intervalRounds: 2, roundsSinceLastBreak: 2 },
        spellWindowLog: JSON.parse(JSON.stringify(ENTRIES))
    };
    const pm = makeCallerPhaseManager(gs, (actionType, category, payload) => logged.push({ actionType, category, payload }));

    const ok = await pm.advancePhase(true);

    assert.strictEqual(ok, true);
    assert.strictEqual(gs.currentPhase.name, 'break', 'sanity: the break branch is the one that ran');
    assert.strictEqual(logged.filter(l => l.actionType === 'spell_used_manual').length, 0);
    assert.strictEqual(gs.spellWindowLog, null);
});

test('endTournament clears the list before saving and writes no spell entry', async () => {
    const logged = [];
    const gs = {
        currentPhase: { name: 'spell_window_2', roundNumber: 5 },
        spellPhase: { isActive: true },
        spellWindowLog: JSON.parse(JSON.stringify(ENTRIES))
    };
    const saves = [];
    const pm = makeCallerPhaseManager(gs, (actionType, category, payload) => logged.push({ actionType, category, payload }));
    pm._save = async () => { saves.push(gs.spellWindowLog); };

    await pm.endTournament();

    assert.strictEqual(gs.currentPhase.name, 'tournament_end');
    assert.strictEqual(logged.filter(l => l.actionType === 'spell_used_manual').length, 0);
    assert.strictEqual(saves.length, 1);
    assert.strictEqual(saves[0], null, 'the list is already cleared when the state is persisted');
});
