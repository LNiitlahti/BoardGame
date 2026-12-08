/**
 * Regression coverage for team-controls.js's match-side resolution on the
 * LEGACY queue side shape admin.js writes (`players: [{ id, name,
 * originalTeamId }]`, no uid) and for a split team that sits on BOTH sides
 * of one 5v5 (owner's manual test 2026-12-08, tournament "Sota Jatkuu
 * mantest"):
 *   - getMatchSidePlayers() resolves the uid from the player registry or
 *     the roster, so lobbyReady lookups and "is this me" checks work;
 *   - _getTeamMatchInfo() labels the LOGGED-IN player's own side, not the
 *     first side that names any teammate ("Side A" while sitting on side B).
 *
 * Same vm loader as team-controls-active-slot.test.js.
 */
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE_PATH = path.join(__dirname, '..', '..', 'full', 'scripts', 'team-controls.js');
const source = fs.readFileSync(SOURCE_PATH, 'utf8');

const BRIDGE = `
;globalThis.__testBridge = {
    getTeamMatchInfo: () => _getTeamMatchInfo(),
    getMatchSidePlayers: (side) => getMatchSidePlayers(side),
    setState: (nextGameData, nextCurrentUser, nextTeamId) => {
        gameData = nextGameData;
        currentUser = nextCurrentUser;
        currentTeamId = nextTeamId;
        teamData = nextGameData.teams.find(t => t.id === nextTeamId);
    }
};
`;

function loadTeamControls() {
    const windowStub = { addEventListener: () => {}, location: { search: '' }, dispatchEvent: () => {} };
    const sandbox = {
        console,
        window: windowStub,
        document: { addEventListener: () => {}, getElementById: () => null },
        URLSearchParams,
        CustomEvent: function CustomEvent() {},
        ICON_SVGS: new Proxy({}, { get: () => '' })
    };
    sandbox.window.window = sandbox.window;
    sandbox.globalThis = sandbox;
    const context = vm.createContext(sandbox);
    vm.runInContext(source + BRIDGE, context, { filename: 'team-controls.js' });
    return context.__testBridge;
}

// Team 1 = Inffi (linked) + Mate (linked); the 5v5 splits them across sides.
function splitData() {
    return {
        teams: [
            { id: 1, name: 'Team 1', color: 'red', players: [{ id: 'p_inffi', name: 'Inffi', uid: 'u-inffi' }, { id: 'p_mate', name: 'Mate', uid: 'u-mate' }] },
            { id: 2, name: 'Team 2', color: 'blue', players: [{ id: 'p_b1', name: 'B1' }, { id: 'p_b2', name: 'B2' }] },
            { id: 3, name: 'Team 3', color: 'green', players: [{ id: 'p_c1', name: 'C1' }, { id: 'p_c2', name: 'C2' }] }
        ],
        players: {
            p_inffi: { name: 'Inffi', teamId: 1, uid: 'u-inffi' }, p_mate: { name: 'Mate', teamId: 1 },
            p_b1: { name: 'B1', teamId: 2 }, p_b2: { name: 'B2', teamId: 2 }, p_c1: { name: 'C1', teamId: 3 }, p_c2: { name: 'C2', teamId: 3 }
        },
        currentPhase: { name: 'matches_in_progress', roundNumber: 1, slots: { 1: 'lobby' } },
        gameQueue: [{
            id: 1, matchNumber: 1, game: 'predecessor', status: 'pending', slot: 1,
            teams: [
                { id: 'TEAM_A', name: 'TEAM A', players: [{ id: 'p_mate', name: 'Mate', originalTeamId: 1 }, { id: 'p_c1', name: 'C1', originalTeamId: 3 }] },
                { id: 'TEAM_B', name: 'TEAM B', players: [{ id: 'p_b1', name: 'B1', originalTeamId: 2 }, { id: 'p_inffi', name: 'Inffi', originalTeamId: 1 }] }
            ]
        }]
    };
}

test('legacy side players get their uid from the registry or the roster', () => {
    const bridge = loadTeamControls();
    const data = splitData();
    bridge.setState(data, { uid: 'u-inffi' }, 1);
    const b = bridge.getMatchSidePlayers(data.gameQueue[0].teams[1]);
    assert.deepStrictEqual(b.map(p => [p.id, p.uid]), [['p_b1', null], ['p_inffi', 'u-inffi']]);
    const a = bridge.getMatchSidePlayers(data.gameQueue[0].teams[0]);
    assert.deepStrictEqual(a.map(p => p.uid), ['u-mate', null], 'roster uid used when the registry has none');
});

test('split team: the side label follows the logged-in player, not the first teammate listed', () => {
    const bridge = loadTeamControls();
    bridge.setState(splitData(), { uid: 'u-inffi' }, 1);
    const info = bridge.getTeamMatchInfo();
    assert.strictEqual(info.hasMatch, true);
    assert.strictEqual(info.sideLabel, 'Side B');

    bridge.setState(splitData(), { uid: 'u-mate' }, 1);
    assert.strictEqual(bridge.getTeamMatchInfo().sideLabel, 'Side A');
});

test('unsplit team: the side is still found by team membership when the viewer is not on a side', () => {
    const bridge = loadTeamControls();
    const data = splitData();
    // Team 3 is only on side A; the viewer is a Team 3 member without any uid link on the side.
    data.teams[2].players[0].uid = 'u-c1';
    bridge.setState(data, { uid: 'u-c1' }, 3);
    assert.strictEqual(bridge.getTeamMatchInfo().sideLabel, 'Side A');
    // A Team 2 viewer whose roster entry is unlinked still resolves by team id.
    bridge.setState(splitData(), { uid: 'u-nobody' }, 2);
    assert.strictEqual(bridge.getTeamMatchInfo().sideLabel, 'Side B');
});
