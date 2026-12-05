/**
 * Node-only Firestore stand-in with real transaction semantics, for unit
 * tests where several clients write the same document (the stale-save race
 * behind tournaments/{id}.stateVersion, research/round2/PLAN.md item 6).
 *
 *   const { client, store, versions } = createContendedFirestore({ 'tournaments/demo': {...} });
 *   const dbA = client(), dbB = client();   // window.firebaseDB-shaped, one shared store
 *
 * Rules (the same the browser mock in mock-firebase.js follows):
 *  - every committed write bumps the document's version;
 *  - runTransaction(fn) records the version of every document fn reads and
 *    buffers its writes; at the end it commits only if nothing it read has
 *    changed, otherwise it re-runs fn (5 attempts, then rejects 'aborted');
 *  - an error thrown by fn propagates unchanged and nothing is written.
 *
 * _firestore-transaction-stub.js (single client, writes applied at once)
 * stays as it is for the tests that use it.
 */
function createContendedFirestore(initialStore = {}) {
    const store = {};
    for (const [p, v] of Object.entries(initialStore)) store[p] = clone(v);
    const versions = new Map();
    const bump = (p) => versions.set(p, (versions.get(p) || 0) + 1);

    function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
    function mergeDeep(target, src) {
        for (const k of Object.keys(src)) {
            const v = src[k];
            if (v && typeof v === 'object' && !Array.isArray(v)) {
                if (!target[k] || typeof target[k] !== 'object' || Array.isArray(target[k])) target[k] = {};
                mergeDeep(target[k], v);
            } else target[k] = clone(v);
        }
    }
    function setPath(obj, path, v) {
        const keys = String(path).split('.'); let o = obj;
        for (let i = 0; i < keys.length - 1; i++) { if (!o[keys[i]] || typeof o[keys[i]] !== 'object') o[keys[i]] = {}; o = o[keys[i]]; }
        o[keys[keys.length - 1]] = clone(v);
    }

    class DocSnap {
        constructor(ref) { this.ref = ref; this.id = ref.id; this._d = clone(store[ref.path]); this.exists = this._d !== undefined; }
        data() { return this._d; }
    }
    class DocRef {
        constructor(path) { this.path = path; this.id = path.split('/').pop(); }
        collection(sub) { return new Collection(this.path + '/' + sub); }
        get() { return Promise.resolve(new DocSnap(this)); }
        set(data, opts) {
            if (opts && opts.merge) { store[this.path] = store[this.path] || {}; mergeDeep(store[this.path], data); }
            else store[this.path] = clone(data);
            bump(this.path); return Promise.resolve();
        }
        update(a, ...rest) {
            if (store[this.path] === undefined) return Promise.reject(Object.assign(new Error('No document to update: ' + this.path), { code: 'not-found' }));
            const fields = typeof a === 'string' ? { [a]: rest[0] } : a;
            Object.keys(fields).forEach(k => setPath(store[this.path], k, fields[k]));
            bump(this.path); return Promise.resolve();
        }
        delete() { delete store[this.path]; bump(this.path); return Promise.resolve(); }
    }
    let autoId = 0;
    class Collection {
        constructor(path) { this.path = path; }
        doc(id) { return new DocRef(this.path + '/' + (id || ('auto' + (autoId++)))); }
        get() {
            const depth = this.path.split('/').length + 1;
            const docs = Object.keys(store).filter(p => p.startsWith(this.path + '/') && p.split('/').length === depth).map(p => new DocSnap(new DocRef(p)));
            return Promise.resolve({ docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) });
        }
    }

    async function runTransaction(fn) {
        for (let attempt = 0; attempt < 5; attempt++) {
            const reads = new Map(); const writes = [];
            const tx = {
                get: (ref) => { reads.set(ref.path, versions.get(ref.path) || 0); return ref.get(); },
                set: (r, d, o) => { writes.push(() => r.set(d, o)); return tx; },
                update: (r, ...a) => { writes.push(() => r.update(...a)); return tx; },
                delete: (r) => { writes.push(() => r.delete()); return tx; }
            };
            const result = await fn(tx);
            let conflict = false;
            for (const [p, v] of reads) if ((versions.get(p) || 0) !== v) { conflict = true; break; }
            if (conflict) continue;
            for (const w of writes) await w();
            return result;
        }
        throw Object.assign(new Error('transaction aborted after 5 attempts'), { code: 'aborted' });
    }

    function client() {
        return { collection: (p) => new Collection(p), doc: (p) => new DocRef(p), runTransaction };
    }
    return { client, store, versions };
}

module.exports = { createContendedFirestore };
