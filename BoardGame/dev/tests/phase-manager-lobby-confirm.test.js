// Lobby check setting (gameState.lobbyConfirmRequired): off by default, so a
// match lobby is ready once Discord has everyone; on = players must also
// confirm the game lobby. Admin/god can flip it at any time.
const test = require('node:test');
const assert = require('node:assert');
global.window = global.window || {};
global.ICON_SVGS = global.ICON_SVGS || new Proxy({}, { get: (_, k) => `[${String(k)}]` });
require('../../full/scripts/phase-manager.js');
const PhaseManager = global.window.PhaseManager;

function makeGs(extra = {}) {
    return {
        currentPhase: { name: 'matches_in_progress', roundNumber: 1, startedAt: 1, slots: { 1: 'lobby', 2: 'setup' } },
        teams: [
            { id: 1, name: 'Tiimi 1', color: '#ff4444', players: [{ id: 'p1', uid: 'u1', name: 'Pelaaja01' }, { id: 'p2', uid: 'u2', name: 'Pelaaja02' }] },
            { id: 2, name: 'Tiimi 2', color: '#4488ff', players: [{ id: 'p3', uid: 'u3', name: 'Pelaaja03' }, { id: 'p4', uid: 'u4', name: 'Pelaaja04' }] }
        ],
        players: {
            p1: { id: 'p1', name: 'Pelaaja01', teamId: 1 }, p2: { id: 'p2', name: 'Pelaaja02', teamId: 1 },
            p3: { id: 'p3', name: 'Pelaaja03', teamId: 2 }, p4: { id: 'p4', name: 'Pelaaja04', teamId: 2 }
        },
        gameDefinitions: { aoe4: { name: 'Age of Empires IV' } },
        gameQueue: [
            { id: 1, matchNumber: 1, status: 'pending', slot: 1, roundNumber: 1, game: 'aoe4',
              teams: [{ id: 'TEAM_A', name: 'TEAM A', playerIds: ['p1', 'p2'] }, { id: 'TEAM_B', name: 'TEAM B', playerIds: ['p3', 'p4'] }] }
        ],
        // Everyone moved by the Discord bot, nobody pressed "Lobby"
        lobbyReady: { u1: { discord: true }, u2: { discord: true }, u3: { discord: true }, u4: { discord: true } },
        ...extra
    };
}

test('default (setting absent): only Discord is required and the lobby is ready', () => {
    const pm = new PhaseManager(makeGs(), {});
    assert.strictEqual(pm.lobbyConfirmRequired(), false);
    const reqs = pm.getSlotRequirements(1);
    assert.deepStrictEqual(reqs.map(r => r.label), ['Discord: 4/4']);
    assert.ok(reqs.every(r => r.met));
    const st = pm.getLobbyPlayerStatuses(1);
    assert.ok(st.every(p => p.gameLobby && p.discord && p.gameLobbyRequired === false));
});

test('setting on: game lobby confirmation is required again', () => {
    const pm = new PhaseManager(makeGs({ lobbyConfirmRequired: true }), {});
    assert.strictEqual(pm.lobbyConfirmRequired(), true);
    const reqs = pm.getSlotRequirements(1);
    assert.deepStrictEqual(reqs.map(r => r.label), ['Game lobby: 0/4', 'Discord: 4/4']);
    assert.strictEqual(reqs[0].met, false);
    assert.ok(pm.getLobbyPlayerStatuses(1).every(p => !p.gameLobby && p.gameLobbyRequired === true));
});

test('setting off: a player not yet in Discord is still not ready', () => {
    const gs = makeGs();
    gs.lobbyReady.u4 = { discord: false };
    const pm = new PhaseManager(gs, {});
    assert.deepStrictEqual(pm.getSlotRequirements(1).map(r => `${r.label}:${r.met}`), ['Discord: 3/4:false']);
});

test('setting off: lobby chips show only the Discord icon when not ready, a check when ready', () => {
    const gs = makeGs();
    gs.lobbyReady.u4 = { discord: false };
    const pm = new PhaseManager(gs, {});
    pm._escHtml = (v) => String(v);
    const html = pm.renderSlotDetailsHtml(1, { players: true });
    const chipOf = (name) => html.slice(html.lastIndexOf('<span class="slot-lobby-player', html.indexOf(name)), html.indexOf(name));
    assert.ok(chipOf('Pelaaja01').includes('is-ready') && chipOf('Pelaaja01').includes('[check]'));
    const c4 = chipOf('Pelaaja04');
    assert.ok(c4.includes('not-ready') && c4.includes('[headphones]') && !c4.includes('[gamepad2]'));
});

test('challenge lobby follows the same setting', () => {
    const gs = makeGs({ currentPhase: { name: 'challenge_game', roundNumber: 1, startedAt: 1, challengeLobbyState: 'lobby' } });
    gs.gameQueue[0].isChallenge = true; delete gs.gameQueue[0].slot;
    const pm = new PhaseManager(gs, {});
    assert.deepStrictEqual(pm.getChallengeLobbyRequirements().map(r => r.label), ['Discord: 4/4']);
    gs.lobbyConfirmRequired = true;
    assert.deepStrictEqual(pm.getChallengeLobbyRequirements().map(r => r.label), ['Game lobby: 0/4', 'Discord: 4/4']);
});
