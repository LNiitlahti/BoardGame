// Slot match details for a split pair (3v3 + 2v2): team-level labels name the split team once,
// generic "TEAM A" side names never show, and the lobby card groups ready chips per side.
const test = require('node:test');
const assert = require('node:assert');
global.window = global.window || {};
global.ICON_SVGS = global.ICON_SVGS || new Proxy({}, { get: () => '' });
require('../../full/scripts/phase-manager.js');
const PhaseManager = global.window.PhaseManager;

function makeGs() {
    return {
        currentPhase: { name: 'matches_in_progress', roundNumber: 2, startedAt: 1, slots: { 1: 'done', 2: 'lobby' } },
        teams: [
            { id: 1, name: 'Tiimi 1', color: '#ff4444', players: [{ id: 'p1', uid: 'u1', name: 'Pelaaja01' }, { id: 'p2', uid: 'u2', name: 'Pelaaja02' }] },
            { id: 2, name: 'Tiimi 2', players: [{ id: 'p3', uid: 'u3', name: 'Pelaaja03' }, { id: 'p4', uid: 'u4', name: 'Pelaaja04' }] },
            { id: 3, name: 'Tiimi 3', players: [{ id: 'p5', uid: 'u5', name: 'Pelaaja05' }, { id: 'p6', uid: 'u6', name: 'Pelaaja06' }] },
            { id: 4, name: 'Tiimi 4', players: [{ id: 'p7', uid: 'u7', name: 'Pelaaja07' }, { id: 'p8', uid: 'u8', name: 'Pelaaja08' }] },
            { id: 5, name: 'Tiimi 5', color: '#4488ff', players: [{ id: 'p9', uid: 'u9', name: 'Pelaaja09' }, { id: 'p10', uid: 'u10', name: 'Pelaaja10' }] }
        ],
        players: {
            p1: { id: 'p1', name: 'Pelaaja01', teamId: 1 }, p2: { id: 'p2', name: 'Pelaaja02', teamId: 1 },
            p3: { id: 'p3', name: 'Pelaaja03', teamId: 2 }, p4: { id: 'p4', name: 'Pelaaja04', teamId: 2 },
            p5: { id: 'p5', name: 'Pelaaja05', teamId: 3 }, p6: { id: 'p6', name: 'Pelaaja06', teamId: 3 },
            p7: { id: 'p7', name: 'Pelaaja07', teamId: 4 }, p8: { id: 'p8', name: 'Pelaaja08', teamId: 4 },
            p9: { id: 'p9', name: 'Pelaaja09', teamId: 5 }, p10: { id: 'p10', name: 'Pelaaja10', teamId: 5 }
        },
        gameDefinitions: { aoe4: { name: 'Age of Empires IV' } },
        gameQueue: [
            { id: 4, matchNumber: 4, status: 'pending', slot: 2, roundNumber: 2, game: 'aoe4',
              teams: [{ id: 'TEAM_A', name: 'TEAM A', playerIds: ['p1', 'p2', 'p7'] }, { id: 'TEAM_B', name: 'TEAM B', playerIds: ['p3', 'p4', 'p8'] }] },
            { id: 5, matchNumber: 5, status: 'pending', slot: 2, roundNumber: 2, game: 'aoe4',
              teams: [{ id: 'TEAM_A', name: 'TEAM A', playerIds: ['p5', 'p6'] }, { id: 'TEAM_B', name: 'TEAM B', playerIds: ['p9', 'p10'] }] }
        ],
        lobbyReady: { u1: { gameLobby: true, discord: true }, u9: { gameLobby: true, discord: false } }
    };
}

test('split pair: sides are named by their full teams, the split team once per match', () => {
    const pm = new PhaseManager(makeGs(), {});
    const d = pm.getSlotMatchDetails(2);
    assert.deepStrictEqual(d.map(m => m.format), ['3v3', '2v2']);
    assert.deepStrictEqual(d[0].sides.map(s => s.teamName), ['Tiimi 1', 'Tiimi 2']);
    assert.deepStrictEqual(d[0].splitTeamNames, ['Tiimi 4']);
    assert.deepStrictEqual(d[1].sides.map(s => s.teamName), ['Tiimi 3', 'Tiimi 5']);
    assert.deepStrictEqual(d[1].splitTeamNames, []);
    assert.strictEqual(pm.describeMatchSides(d[0]), 'Tiimi 1 vs Tiimi 2 (split: Tiimi 4)');
    assert.strictEqual(pm.describeMatchSides(d[1]), 'Tiimi 3 vs Tiimi 5');
});

test('a generic "TEAM A" side name never labels a side; a real side name still does', () => {
    const gs = makeGs();
    gs.gameQueue[1].teams[0].name = 'Defenders';
    const pm = new PhaseManager(gs, {});
    const d = pm.getSlotMatchDetails(2);
    assert.ok(!d.some(m => m.sides.some(s => /^team [ab]$/i.test(s.teamName))));
    assert.strictEqual(d[1].sides[0].teamName, 'Defenders');
});

test('lobby card groups the ready chips under the side each player is on', () => {
    const pm = new PhaseManager(makeGs(), {});
    pm._escHtml = (v) => String(v); // the real one needs a DOM
    const html = pm.renderSlotDetailsHtml(2, { players: true });
    const blocks = html.split('<div class="slot-match-detail">').slice(1);
    assert.strictEqual(blocks.length, 2);
    assert.ok(blocks[0].includes('(split: Tiimi 4)'));
    assert.ok(blocks[0].includes('slot-detail-format">3v3<'));
    const sidesA = blocks[0].split('<div class="slot-lobby-side">').slice(1);
    assert.strictEqual(sidesA.length, 2);
    assert.ok(sidesA[0].includes('Pelaaja01') && sidesA[0].includes('Pelaaja07') && !sidesA[0].includes('Pelaaja03'));
    assert.ok(sidesA[1].includes('Pelaaja03') && sidesA[1].includes('Pelaaja08'));
    assert.ok(sidesA[0].includes('is-ready') && sidesA[1].includes('not-ready'));
    assert.ok(!html.includes('TEAM A'));
    assert.ok(!html.includes('<div class="slot-lobby-players">'), 'no leftover flat list when every player sits on a side');
});

test('lobby chips: ready = check mark, not ready = the two halves, name always in team colour', () => {
    const pm = new PhaseManager(makeGs(), {});
    pm._escHtml = (v) => String(v);
    const html = pm.renderSlotDetailsHtml(2, { players: true });
    const chipOf = (name) => html.slice(html.lastIndexOf('<span class="slot-lobby-player', html.indexOf(name)), html.indexOf(name) + name.length);
    const ready = chipOf('Pelaaja01');
    assert.ok(ready.includes('is-ready') && ready.includes('slot-ready-icon on'), 'ready chip is green with its icon lit');
    assert.ok(ready.includes('style="color:#ff4444"'), 'ready name wears team colour');
    const half = chipOf('Pelaaja09');
    assert.ok(half.includes('not-ready'), 'half-ready chip is not ready');
    assert.ok(half.includes('style="color:#4488ff"'), 'not-ready name wears team colour');
    const none = chipOf('Pelaaja05');
    assert.ok(none.includes('not-ready') && !none.includes('style="color:'), 'team without a colour gets no inline colour');
});
