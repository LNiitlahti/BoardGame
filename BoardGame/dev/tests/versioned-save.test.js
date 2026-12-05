/**
 * VersionedSave.save() on the contended Node store: first save writes v1,
 * a matching expected version bumps, a stale one throws and writes nothing.
 * Also the store's own rules: a transaction that lost a race retries and
 * commits; a throw inside aborts without writing.
 */
const test = require('node:test');
const assert = require('node:assert');
const { createContendedFirestore } = require('./_contended-firestore-stub');
const VersionedSave = require('../../shared/scripts/versioned-save.js');

const DOC = 'tournaments/demo';
const ref = (db) => db.collection('tournaments').doc('demo');

test('store: a transaction that read a document someone else changed re-runs and then commits', async () => {
    const { client, store } = createContendedFirestore({ [DOC]: { n: 0 } });
    const a = client(), b = client();
    let runs = 0;
    const p = a.runTransaction(async (tx) => {
        runs++;
        const snap = await tx.get(ref(a));
        if (runs === 1) await ref(b).update({ n: 100 }); // foreign write between read and commit
        tx.update(ref(a), { n: snap.data().n + 1 });
    });
    await p;
    assert.strictEqual(runs, 2, 'retried once');
    assert.strictEqual(store[DOC].n, 101, 'the retry read the foreign value');
});

test('store: an error thrown inside the transaction aborts it and writes nothing', async () => {
    const { client, store } = createContendedFirestore({ [DOC]: { n: 0 } });
    const a = client();
    await assert.rejects(() => a.runTransaction(async (tx) => { tx.update(ref(a), { n: 5 }); throw new Error('boom'); }), /boom/);
    assert.strictEqual(store[DOC].n, 0);
});

test('first save on a document without stateVersion writes v1 and keeps the other fields', async () => {
    const { client, store } = createContendedFirestore({ [DOC]: { name: 'Demo', teams: [{ id: 1, points: 3 }] } });
    const v = await VersionedSave.save(client(), ref(client()), { teams: [{ id: 1, points: 4 }] }, undefined);
    assert.strictEqual(v, 1);
    assert.strictEqual(store[DOC].stateVersion, 1);
    assert.strictEqual(store[DOC].name, 'Demo');
    assert.deepStrictEqual(store[DOC].teams, [{ id: 1, points: 4 }]);
});

test('a save with the matching expected version bumps it by one', async () => {
    const { client, store } = createContendedFirestore({ [DOC]: { stateVersion: 7, phase: 'a' } });
    const v = await VersionedSave.save(client(), ref(client()), { phase: 'b' }, 7);
    assert.strictEqual(v, 8);
    assert.strictEqual(store[DOC].stateVersion, 8);
    assert.strictEqual(store[DOC].phase, 'b');
});

test('a save with a stale expected version throws StaleStateError and writes nothing', async () => {
    const { client, store } = createContendedFirestore({ [DOC]: { stateVersion: 9, phase: 'new' } });
    await assert.rejects(
        () => VersionedSave.save(client(), ref(client()), { phase: 'old' }, 8),
        (e) => e instanceof VersionedSave.StaleStateError && e.code === 'stale-state' && e.expected === 8 && e.actual === 9 && VersionedSave.isStale(e)
    );
    assert.strictEqual(store[DOC].phase, 'new');
    assert.strictEqual(store[DOC].stateVersion, 9);
});

test('creating a document that does not exist yet writes v1 whatever was expected', async () => {
    const { client, store } = createContendedFirestore({});
    const v = await VersionedSave.save(client(), ref(client()), { phase: 'x' }, 3);
    assert.strictEqual(v, 1);
    assert.strictEqual(store[DOC].stateVersion, 1);
});
