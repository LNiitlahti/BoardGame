/**
 * TeamAttention.compute(): the "your move" events behind team.html's popup,
 * tab title and opt-in notification (research/round2/PLAN.md item 5).
 */
const test = require('node:test');
const assert = require('node:assert');

const TeamAttention = require('../../full/scripts/team-attention.js');
const ChallengeNotices = require('../../full/scripts/challenge-notices.js');

const NOW = Date.parse('2026-12-05T18:00:00Z');
const MY = new Set(['p1', 'p2', 'demo-player']);
const involves = (m) => (m.teams || []).some(s => (s.playerIds || []).some(id => MY.has(id)));
const histInvolves = (h) => [...(h.winningPlayerIds || []), ...(h.losingPlayerIds || [])].some(id => MY.has(id));

function ctx(extra = {}) {
    return { teamId: 1, uid: 'demo-player', myPlayerIds: MY, matchInvolvesUs: involves, historyInvolvesUs: histInvolves, now: NOW, ...extra };
}
function base(overrides = {}) {
    return {
        currentPhase: { name: 'matches_in_progress', roundNumber: 3, slots: { 1: 'playing', 2: 'setup' } },
        teams: [{ id: 1, name: 'Red' }, { id: 2, name: 'Blue' }],
        gameDefinitions: { valorant: { name: 'Valorant' }, cs2: { name: 'Counter-Strike 2' } },
        gameQueue: [], gameHistory: [],
        ...overrides
    };
}
const liveMatch = { id: 1003, matchNumber: 3, game: 'valorant', status: 'ongoing', slot: 1, teams: [{ playerIds: ['p1', 'p4'] }, { playerIds: ['p2x', 'p3'] }] };

test('nothing to do -> no events, plain tab title', () => {
    const ev = TeamAttention.compute(base(), ctx());
    assert.deepStrictEqual(ev, []);
    assert.strictEqual(TeamAttention.tabTitle('My Team', ev), 'My Team');
});

test('spell turn: only when spells are digital, the phase is active, it is our index and we are not done', () => {
    const gd = base({ currentPhase: { name: 'spell_window_1', roundNumber: 3 }, spellsActive: true,
        spellPhase: { isActive: true, turnOrder: [1, 2], currentTeamIndex: 0, teamsCompleted: [] } });
    const ev = TeamAttention.compute(gd, ctx());
    assert.strictEqual(ev.length, 1);
    assert.strictEqual(ev[0].type, 'spell_turn');
    assert.strictEqual(ev[0].key, 'spell:3:spell_window_1');
    assert.strictEqual(ev[0].target, 'spellPhaseOverlay');
    assert.strictEqual(TeamAttention.tabTitle('My Team', ev), 'YOUR TURN · My Team');
    // done -> none; someone else's turn -> none; physical spells -> none
    assert.deepStrictEqual(TeamAttention.compute({ ...gd, spellPhase: { ...gd.spellPhase, teamsCompleted: [1] } }, ctx()), []);
    assert.deepStrictEqual(TeamAttention.compute({ ...gd, spellPhase: { ...gd.spellPhase, currentTeamIndex: 1 } }, ctx()), []);
    assert.deepStrictEqual(TeamAttention.compute({ ...gd, spellsActive: false }, ctx()), []);
});

test('lobby confirm: our slot in lobby, confirmation required, not yet confirmed', () => {
    const gd = base({ currentPhase: { name: 'matches_in_progress', roundNumber: 3, slots: { 1: 'lobby', 2: 'setup' } },
        gameQueue: [{ ...liveMatch, status: 'pending' }], lobbyReady: {} });
    const ev = TeamAttention.compute(gd, ctx({ lobbyConfirmRequired: true }));
    assert.strictEqual(ev.length, 1);
    assert.strictEqual(ev[0].type, 'lobby_confirm');
    assert.strictEqual(ev[0].key, 'lobby:3:1');
    assert.match(ev[0].body, /Match #3: Valorant/);
    assert.deepStrictEqual(TeamAttention.compute({ ...gd, lobbyReady: { 'demo-player': { gameLobby: true } } }, ctx({ lobbyConfirmRequired: true })), []);
    assert.deepStrictEqual(TeamAttention.compute(gd, ctx({ lobbyConfirmRequired: false })), []);
});

test('live match: one event keyed by the match id', () => {
    const ev = TeamAttention.compute(base({ gameQueue: [liveMatch] }), ctx());
    assert.strictEqual(ev.length, 1);
    assert.strictEqual(ev[0].type, 'match_live');
    assert.strictEqual(ev[0].key, 'live:1003');
    assert.match(ev[0].body, /Match #3: Valorant/);
    assert.strictEqual(ev[0].target, 'currentMatchSection');
});

test('challenge received: from the ChallengeNotices defender entry; the challenger gets nothing', () => {
    const gd = base({ gameQueue: [{ id: 77, matchNumber: 6, isChallenge: true, status: 'pending', game: 'cs2', challengeHexCoord: 'q0r0', disputingSideA: [2], disputingSideB: [1] }] });
    const getHexType = () => 'mountain-heart';
    const mine = ChallengeNotices.compute(gd, 1, { getHexType });
    const ev = TeamAttention.compute(gd, ctx({ challengeNotices: mine }));
    assert.strictEqual(ev.length, 1);
    assert.strictEqual(ev[0].type, 'challenge_received');
    assert.strictEqual(ev[0].key, 'challenge:77');
    assert.match(ev[0].body, /Blue challenged your Mountain Heart/);
    const theirs = ChallengeNotices.compute(gd, 2, { getHexType });
    assert.deepStrictEqual(TeamAttention.compute(gd, ctx({ teamId: 2, challengeNotices: theirs })), []);
});

test('result confirmed: newest entry involving us within 10 minutes, with the verdict', () => {
    const win = { id: 'h1', matchNumber: 3, game: 'valorant', winningSide: 'A', winningPlayerIds: ['p1', 'p4'], losingPlayerIds: ['p9'], completedAt: new Date(NOW - 60000).toISOString() };
    const old = { id: 'h0', matchNumber: 1, game: 'cs2', winningPlayerIds: ['p1'], losingPlayerIds: [], completedAt: new Date(NOW - 20 * 60000).toISOString() };
    const ev = TeamAttention.compute(base({ gameHistory: [old, win] }), ctx());
    assert.strictEqual(ev.length, 1);
    assert.strictEqual(ev[0].key, 'result:h1');
    assert.strictEqual(ev[0].body, 'Match #3: Valorant. You won.');
    assert.deepStrictEqual(TeamAttention.compute(base({ gameHistory: [old] }), ctx()), [], 'older than 10 min: nothing');
    const loss = { ...win, id: 'h2', winningPlayerIds: ['p9'], losingPlayerIds: ['p1'] };
    assert.strictEqual(TeamAttention.compute(base({ gameHistory: [loss] }), ctx())[0].body, 'Match #3: Valorant. You lost.');
    assert.deepStrictEqual(TeamAttention.compute(base({ gameHistory: [{ ...win, winningPlayerIds: ['p8'], losingPlayerIds: ['p9'] }] }), ctx()), [], 'not our match: nothing');
});

test('keys are stable across calls with the same data and events keep priority order', () => {
    const gd = base({ currentPhase: { name: 'spell_window_1', roundNumber: 3 }, spellsActive: true,
        spellPhase: { isActive: true, turnOrder: [1], currentTeamIndex: 0, teamsCompleted: [] },
        gameQueue: [liveMatch] });
    const a = TeamAttention.compute(gd, ctx()), b = TeamAttention.compute(gd, ctx());
    assert.deepStrictEqual(a.map(e => e.key), b.map(e => e.key));
    assert.deepStrictEqual(a.map(e => e.type), ['spell_turn', 'match_live']);
});
