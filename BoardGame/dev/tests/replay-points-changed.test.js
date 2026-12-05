/**
 * Replay applies points_changed ledger entries exactly once: match wins,
 * spell and correction entries set the team's total to `after`; income
 * mirrors are skipped (the bulk points_awarded entry already pays them)
 * and undo mirrors are skipped (the undone original is skipped by its
 * `undone` flag). See docs/architecture/scoring.md, "Ledger".
 */
const test = require('node:test');
const assert = require('node:assert');

global.window = global.window || { location: { search: '' } };
require('../../full/scripts/replay-engine.js');
const ReplayEngine = global.window.ReplayEngine;

function engine() { return new ReplayEngine({ getFirebaseDB: () => null, tournamentId: 't' }); }
function state() { return { teams: [{ id: 1, name: 'Red', points: 5 }, { id: 2, name: 'Blue', points: 7 }], board: {} }; }
function act(payload) { return { actionType: 'points_changed', payload }; }

test('match, spell and correction entries set the team total to `after`', () => {
    const s = state(); const e = engine();
    e._applyAction(s, act({ teamId: 1, delta: 1, before: 5, after: 6, source: 'match', undoable: false }));
    assert.strictEqual(s.teams[0].points, 6);
    e._applyAction(s, act({ teamId: 1, delta: 2, before: 6, after: 8, source: 'spell', undoable: true }));
    assert.strictEqual(s.teams[0].points, 8);
    e._applyAction(s, act({ teamId: 2, delta: -3, before: 7, after: 4, source: 'correction', undoable: true }));
    assert.strictEqual(s.teams[1].points, 4);
});

test('income and undo mirrors are skipped', () => {
    const s = state(); const e = engine();
    e._applyAction(s, act({ teamId: 1, delta: 4, before: 5, after: 9, source: 'income', undoable: false }));
    e._applyAction(s, act({ teamId: 2, delta: -1, before: 7, after: 6, source: 'undo', undoable: false }));
    assert.strictEqual(s.teams[0].points, 5);
    assert.strictEqual(s.teams[1].points, 7);
});

test('a removed spell log line (reversal mirror, source spell, undoable false) is skipped', () => {
    const s = state(); const e = engine();
    e._applyAction(s, act({ teamId: 1, delta: -2, before: 7, after: 5, source: 'spell', undoable: false }));
    assert.strictEqual(s.teams[0].points, 5);
});

test('the team is found by id or name; unknown teams are ignored', () => {
    const s = state(); const e = engine();
    e._applyAction(s, act({ teamName: 'Blue', delta: 1, before: 7, after: 8, source: 'correction' }));
    assert.strictEqual(s.teams[1].points, 8);
    assert.doesNotThrow(() => e._applyAction(s, act({ teamId: 99, after: 1, source: 'correction' })));
});
