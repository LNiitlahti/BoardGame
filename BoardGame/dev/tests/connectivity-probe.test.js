/**
 * ConnectivityProbe (shared/scripts/connectivity.js): server-answer based
 * online/offline state for admin.html and team.html.
 */
const test = require('node:test');
const assert = require('node:assert');

const ConnectivityProbe = require('../../shared/scripts/connectivity.js');

function fakeRef(answers) {
    const calls = [];
    return {
        calls,
        get(opts) {
            calls.push(opts);
            const a = answers.shift();
            return a === 'ok' ? Promise.resolve({ exists: true }) : Promise.reject(Object.assign(new Error('unavailable'), { code: 'unavailable' }));
        }
    };
}

function fakeWindow() {
    const handlers = {};
    return {
        navigator: { onLine: true },
        addEventListener: (n, f) => { handlers[n] = f; },
        removeEventListener: (n) => { delete handlers[n]; },
        fire: (n) => handlers[n] && handlers[n]()
    };
}

test('a rejecting server read moves the state to offline and fires onChange once; a good read brings it back', async () => {
    const ref = fakeRef(['fail', 'fail', 'ok']);
    const changes = [];
    const p = ConnectivityProbe.create({ getRef: () => ref, onChange: s => changes.push(s), win: null, doc: null });
    assert.strictEqual(p.getState(), 'unknown');
    assert.strictEqual(await p.probe(), 'offline');
    assert.strictEqual(await p.probe(), 'offline');
    assert.deepStrictEqual(changes, ['offline'], 'no repeat notification while still offline');
    assert.strictEqual(await p.probe(), 'online');
    assert.deepStrictEqual(changes, ['offline', 'online']);
    assert.deepStrictEqual(ref.calls[0], { source: 'server' }, 'asks the server, never the cache');
    assert.strictEqual(p.isOffline(), false);
});

test('with staleMs, a tick skips the probe while snapshots keep arriving and probes once they stop', async () => {
    let t = 1000;
    const ref = fakeRef(['ok', 'ok', 'ok']);
    const p = ConnectivityProbe.create({ getRef: () => ref, staleMs: 60000, now: () => t, win: null, doc: null });
    await p.probe();                         // t=1000: online, 1 read
    t = 30000; p.noteSnapshot();             // live data at 30 s
    t = 80000; await p.tick();               // 50 s since the snapshot: quiet
    assert.strictEqual(ref.calls.length, 1, 'no read while data is fresh');
    t = 95000; await p.tick();               // 65 s since the snapshot: probe
    assert.strictEqual(ref.calls.length, 2);
});

test('while offline every tick probes, so recovery is noticed even with staleMs', async () => {
    let t = 0;
    const ref = fakeRef(['fail', 'fail', 'ok']);
    const changes = [];
    const p = ConnectivityProbe.create({ getRef: () => ref, staleMs: 60000, now: () => t, onChange: s => changes.push(s), win: null, doc: null });
    await p.probe();
    t = 1000; p.noteSnapshot(); await p.tick();   // cached snapshot does not prove the server
    t = 2000; await p.tick();
    assert.strictEqual(ref.calls.length, 3);
    assert.deepStrictEqual(changes, ['offline', 'online']);
});

test('window offline event flips to offline without a read; online event probes; start/stop attach and detach', async () => {
    const ref = fakeRef(['ok', 'ok']);
    const w = fakeWindow();
    const changes = [];
    const p = ConnectivityProbe.create({ getRef: () => ref, intervalMs: 100000, onChange: s => changes.push(s), win: w, doc: null });
    p.start();
    await new Promise(r => setTimeout(r, 0));
    assert.strictEqual(p.getState(), 'online', 'start() probes once');
    w.fire('offline');
    assert.strictEqual(p.getState(), 'offline');
    assert.strictEqual(ref.calls.length, 1, 'the offline event costs no read');
    w.fire('online');
    await new Promise(r => setTimeout(r, 0));
    assert.strictEqual(p.getState(), 'online');
    assert.deepStrictEqual(changes, ['online', 'offline', 'online']);
    p.stop();
    w.fire('offline');
    assert.strictEqual(p.getState(), 'online', 'detached after stop()');
});

test('concurrent probe() calls share one read', async () => {
    const ref = fakeRef(['ok']);
    const p = ConnectivityProbe.create({ getRef: () => ref, win: null, doc: null });
    await Promise.all([p.probe(), p.probe(), p.probe()]);
    assert.strictEqual(ref.calls.length, 1);
});
