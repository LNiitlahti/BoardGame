/**
 * points_changed (PointsLedger) and the undo manager:
 *  - a spell/correction entry is undoable and restores previousState.points;
 *  - a mirror (payload.undoable === false) is refused, so "Undo Last Action"
 *    reaches the original action instead;
 *  - every undo that moves points writes its own points_changed mirror with
 *    source 'undo' (PointsLedger.diff), before the action_undone record.
 * See docs/architecture/scoring.md, "Ledger".
 */
const test = require('node:test');
const assert = require('node:assert');
const { makeFakeFirebaseDB } = require('./_firestore-transaction-stub');

global.window = global.window || {};
require('../../shared/scripts/points-ledger.js');
require('../../full/scripts/undo-manager.js');
const UndoManager = global.window.UndoManager;
const PointsLedger = global.PointsLedger;

function makeGameState() {
    return {
        tournamentId: 't1',
        teams: [{ id: 1, name: 'Red', points: 10 }, { id: 2, name: 'Blue', points: 4 }],
        board: {}, gameQueue: [], gameHistory: []
    };
}

function makeUndo(gs, logged, marked) {
    global.window.firebaseDB = makeFakeFirebaseDB(gs, { actionLogUpdateSpy: (id, data) => marked.push({ id, data }) });
    return new UndoManager(gs, {
        saveCallback: async () => {},
        logActionCallback: (actionType, category, payload, prev) => { logged.push({ actionType, category, payload, prev }); return Promise.resolve('log_' + logged.length); }
    });
}

function ledgerLogEntry(gs, teamId, change, { undoable = true, id = 'e1' } = {}) {
    const team = gs.teams.find(t => t.id === teamId);
    const entry = PointsLedger.change(team, change);
    return { id, actionType: 'points_changed', category: 'points', undone: false, payload: { ...entry, undoable }, previousState: { points: entry.before } };
}

test('a spell entry is undoable; previewUndo names the team and both totals', () => {
    const gs = makeGameState();
    const undo = makeUndo(gs, [], []);
    const entry = ledgerLogEntry(gs, 1, { delta: 2, source: 'spell', reason: 'Spell: Gift' });
    assert.strictEqual(gs.teams[0].points, 12);
    assert.deepStrictEqual(undo.canUndo(entry), { canUndo: true, reason: '' });
    const preview = undo.previewUndo(entry);
    assert.deepStrictEqual(preview.changes, [{ field: 'Red points', from: 12, to: 10 }]);
});

test('a mirror entry (undoable: false) is refused with a reason that points at the original', () => {
    const gs = makeGameState();
    const undo = makeUndo(gs, [], []);
    const match = ledgerLogEntry(gs, 1, { delta: 1, source: 'match', reason: 'Match #3 win' }, { undoable: false });
    const income = ledgerLogEntry(gs, 2, { delta: 4, source: 'income', reason: 'Round 3 heart income' }, { undoable: false });
    assert.strictEqual(undo.canUndo(match).canUndo, false);
    assert.match(undo.canUndo(match).reason, /Mirror entry/);
    assert.strictEqual(undo.canUndo(income).canUndo, false);
});

test('executeUndo of a correction restores the points, marks it undone and writes an undo mirror', async () => {
    const gs = makeGameState();
    const logged = [], marked = [];
    const undo = makeUndo(gs, logged, marked);
    const entry = ledgerLogEntry(gs, 2, { delta: -3, source: 'correction', reason: 'Manual adjustment' }, { id: 'corr1' });
    assert.strictEqual(gs.teams[1].points, 1);

    const ok = await undo.executeUndo(entry);

    assert.strictEqual(ok, true);
    assert.strictEqual(gs.teams[1].points, 4, 'points restored');
    assert.deepStrictEqual(marked.map(m => m.id), ['corr1']);
    assert.strictEqual(marked[0].data.undone, true);

    const types = logged.map(l => l.actionType);
    assert.deepStrictEqual(types, ['points_changed', 'action_undone'], 'undo mirror first, then the undo record');
    const mirror = logged[0];
    assert.strictEqual(mirror.category, 'points');
    assert.strictEqual(mirror.payload.teamId, 2);
    assert.strictEqual(mirror.payload.delta, 3);
    assert.strictEqual(mirror.payload.before, 1);
    assert.strictEqual(mirror.payload.after, 4);
    assert.strictEqual(mirror.payload.source, 'undo');
    assert.strictEqual(mirror.payload.undoable, false);
    assert.strictEqual(mirror.payload.reason, 'Undo of points_changed');
    assert.strictEqual(mirror.payload.ref.undoneLogId, 'corr1');
    assert.deepStrictEqual(mirror.prev, { points: 1 });
});

test('an undo that moves no points writes no mirror', async () => {
    const gs = makeGameState();
    gs.board = { q0r0: 1 };
    const logged = [];
    const undo = makeUndo(gs, logged, []);
    const entry = { id: 'pl1', actionType: 'plate_removed', undone: false, payload: { hexCoord: 'q1r0', teamId: 2, cause: 'spell' }, previousState: { board: { q1r0: 2 } } };
    assert.strictEqual(undo.canUndo(entry).canUndo, true);
    await undo.executeUndo(entry);
    assert.strictEqual(gs.board.q1r0, 2);
    assert.deepStrictEqual(logged.map(l => l.actionType), ['action_undone']);
});
