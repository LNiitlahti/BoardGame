/**
 * PointsLedger: the one function every team.points change goes through,
 * and the points_changed log entry it produces. research/round2/PLAN.md
 * item 3; docs/architecture/scoring.md "Ledger".
 */
const test = require('node:test');
const assert = require('node:assert');

const PointsLedger = require('../../shared/scripts/points-ledger.js');

test('change with a delta mutates the team and returns the full entry', () => {
    const team = { id: 1, name: 'Red', points: 30 };
    const e = PointsLedger.change(team, { delta: 2, reason: 'Round 2 heart income', source: 'income', ref: { round: 2 } });
    assert.strictEqual(team.points, 32);
    assert.deepStrictEqual(e, { teamId: 1, teamName: 'Red', delta: 2, before: 30, after: 32,
        reason: 'Round 2 heart income', source: 'income', ref: { round: 2 } });
});

test('change with set replaces the total; both floor at 0', () => {
    const team = { id: 2, name: 'Blue', points: 5 };
    const e = PointsLedger.change(team, { set: 9, reason: 'Set', source: 'correction' });
    assert.strictEqual(team.points, 9);
    assert.strictEqual(e.delta, 4);
    PointsLedger.change(team, { delta: -20, reason: 'Oops', source: 'correction' });
    assert.strictEqual(team.points, 0);
    PointsLedger.change(team, { set: -3, reason: 'Oops', source: 'correction' });
    assert.strictEqual(team.points, 0);
});

test('missing points, string deltas and a nameless team are handled', () => {
    const team = { id: 'x' };
    const e = PointsLedger.change(team, { delta: '3', reason: '', source: 'spell' });
    assert.strictEqual(team.points, 3);
    assert.strictEqual(e.before, 0);
    assert.strictEqual(e.teamName, 'Team x');
    assert.deepStrictEqual(e.ref, {});
});

test('unknown source or no team throws', () => {
    assert.throws(() => PointsLedger.change({ id: 1 }, { delta: 1, source: 'magic' }), /unknown source/);
    assert.throws(() => PointsLedger.change(null, { delta: 1, source: 'match' }), /team required/);
});

test('diff lists only the teams whose points differ', () => {
    const before = [{ id: 1, name: 'Red', points: 30 }, { id: 2, name: 'Blue', points: 24 }];
    const after = [{ id: 1, name: 'Red', points: 29 }, { id: 2, name: 'Blue', points: 24 }];
    const out = PointsLedger.diff(before, after, { reason: 'Undo of match_result_confirmed', source: 'undo', ref: { undoneLogId: 'abc' } });
    assert.strictEqual(out.length, 1);
    assert.deepStrictEqual(out[0], { teamId: 1, teamName: 'Red', delta: -1, before: 30, after: 29,
        reason: 'Undo of match_result_confirmed', source: 'undo', ref: { undoneLogId: 'abc' } });
});

test('log writes a points_changed entry with the undoable flag and previous points', async () => {
    const calls = [];
    const logAction = (...a) => { calls.push(a); return Promise.resolve('log-id-1'); };
    const entry = { teamId: 1, teamName: 'Red', delta: 1, before: 30, after: 31, reason: 'Match #3 win', source: 'match', ref: { matchId: 1003 } };
    const id = await PointsLedger.log(entry, logAction, { undoable: false });
    assert.strictEqual(id, 'log-id-1');
    assert.strictEqual(calls.length, 1);
    const [type, category, payload, prev] = calls[0];
    assert.strictEqual(type, 'points_changed');
    assert.strictEqual(category, 'points');
    assert.deepStrictEqual(payload, { ...entry, undoable: false });
    assert.deepStrictEqual(prev, { points: 30 });
});

test('log defaults to undoable and tolerates a missing logger', async () => {
    const calls = [];
    await PointsLedger.log({ teamId: 1, before: 1, after: 2, delta: 1, source: 'spell' }, (...a) => calls.push(a));
    assert.strictEqual(calls[0][2].undoable, true);
    await assert.doesNotReject(() => PointsLedger.log({ teamId: 1, before: 1, after: 2 }, undefined));
});
