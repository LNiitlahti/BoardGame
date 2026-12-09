/**
 * The team page's drink buttons were spammable (owner's manual test
 * 2026-12-08). logDrink() now arms a 10 s per-device cooldown BEFORE the
 * write, so a double tap or button mashing records one drink, and a refused
 * write clears the cooldown again. removeDrink() takes one back (a
 * misclick), never below zero, with its own 10 s cooldown. Same vm loader as the other
 * team-controls tests; firebase.firestore() is a stub that records updates.
 */
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE_PATH = path.join(__dirname, '..', '..', 'full', 'scripts', 'team-controls.js');
const source = fs.readFileSync(SOURCE_PATH, 'utf8');
const DrinkCounter = require('../../shared/scripts/drink-counter.js');

const BRIDGE = `
;globalThis.__testBridge = {
    logDrink: (t) => logDrink(t),
    removeDrink: (t) => removeDrink(t),
    cooldownLeft: () => _drinkCooldownLeftMs(),
    removeCooldownLeft: () => _drinkRemoveCooldownLeftMs(),
    expireCooldown: () => { _drinkCooldownUntil = 0; },
    expireRemoveCooldown: () => { _drinkRemoveCooldownUntil = 0; },
    setState: (nextGameData, nextCurrentUser, nextTournamentId, nextTeamId) => {
        gameData = nextGameData; currentUser = nextCurrentUser; currentTournamentId = nextTournamentId; currentTeamId = nextTeamId;
    }
};
`;

function load({ failWrite = false, counts = {} } = {}) {
    const updates = [];
    const firestore = () => ({ collection: () => ({ doc: () => ({ update: async (patch) => { if (failWrite) throw new Error('permission-denied'); updates.push(patch); } }) }) });
    firestore.FieldValue = { increment: (n) => ({ increment: n }) };
    const windowStub = { addEventListener: () => {}, location: { search: '' }, dispatchEvent: () => {}, DrinkCounter };
    const sandbox = {
        console: { ...console, log: () => {}, error: () => {} },
        window: windowStub,
        // showStatus() (used on the error path) needs a status element; the drink body stays null so nothing renders.
        document: { addEventListener: () => {}, getElementById: (id) => id === 'statusMessage' ? { style: {}, classList: { remove() {}, add() {} } } : null },
        URLSearchParams, CustomEvent: function CustomEvent() {},
        ICON_SVGS: new Proxy({}, { get: () => '' }),
        firebase: { firestore },
        setInterval: () => 0, clearInterval: () => {}, setTimeout, clearTimeout, Date
    };
    sandbox.window.window = sandbox.window;
    sandbox.globalThis = sandbox;
    const context = vm.createContext(sandbox);
    vm.runInContext(source + BRIDGE, context, { filename: 'team-controls.js' });
    const bridge = context.__testBridge;
    bridge.setState({ drinkCounts: counts }, { uid: 'u1', displayName: 'P1' }, 'demo', 1);
    return { bridge, updates };
}

test('a double tap records exactly one drink, the second is refused by the cooldown', async () => {
    const { bridge, updates } = load();
    assert.strictEqual(await bridge.logDrink('beer'), true);
    assert.strictEqual(await bridge.logDrink('beer'), false);
    assert.strictEqual(await bridge.logDrink('soft'), false, 'the cooldown is per player, not per drink type');
    assert.strictEqual(updates.length, 1);
    assert.deepStrictEqual(updates[0]['drinkCounts.u1.beer'], { increment: 1 });
    const left = bridge.cooldownLeft();
    assert.ok(left > 9000 && left <= 10000, `cooldown is about 10 s, got ${left}`);
});

test('after the cooldown the next drink is recorded again', async () => {
    const { bridge, updates } = load();
    await bridge.logDrink('soft');
    bridge.expireCooldown();
    assert.strictEqual(await bridge.logDrink('soft'), true);
    assert.strictEqual(updates.length, 2);
});

test('a refused write clears the cooldown so the player can retry at once', async () => {
    const { bridge, updates } = load({ failWrite: true });
    await bridge.logDrink('beer');
    assert.strictEqual(updates.length, 0);
    assert.strictEqual(bridge.cooldownLeft(), 0, 'nothing was written, no waiting');
});

test('a misclick can be taken back at once, even while the add cooldown runs', async () => {
    const { bridge, updates } = load({ counts: { u1: { beer: 1 } } });
    assert.strictEqual(await bridge.logDrink('beer'), true);
    assert.ok(bridge.cooldownLeft() > 0);
    assert.strictEqual(await bridge.removeDrink('beer'), true, 'removal has its own cooldown');
    assert.deepStrictEqual(updates[1]['drinkCounts.u1.beer'], { increment: -1 });
});

test('removing is limited to one per 10 s', async () => {
    const { bridge, updates } = load({ counts: { u1: { soft: 3 } } });
    assert.strictEqual(await bridge.removeDrink('soft'), true);
    assert.strictEqual(await bridge.removeDrink('soft'), false);
    assert.strictEqual(updates.length, 1);
    const left = bridge.removeCooldownLeft();
    assert.ok(left > 9000 && left <= 10000, `removal cooldown is about 10 s, got ${left}`);
    bridge.expireRemoveCooldown();
    assert.strictEqual(await bridge.removeDrink('soft'), true);
    assert.strictEqual(updates.length, 2);
});

test('nothing to remove at zero: refused, no write, no cooldown', async () => {
    const { bridge, updates } = load({ counts: { u1: { beer: 2 } } });
    assert.strictEqual(await bridge.removeDrink('soft'), false);
    assert.strictEqual(updates.length, 0);
    assert.strictEqual(bridge.removeCooldownLeft(), 0);
});

test('a refused removal clears its cooldown', async () => {
    const { bridge, updates } = load({ failWrite: true, counts: { u1: { beer: 1 } } });
    await bridge.removeDrink('beer');
    assert.strictEqual(updates.length, 0);
    assert.strictEqual(bridge.removeCooldownLeft(), 0);
});
