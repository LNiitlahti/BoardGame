/**
 * VersionedSave — whole-document saves that refuse to overwrite a newer
 * document.
 *
 * tournaments/{id}.stateVersion is a counter bumped by every whole-document
 * save (admin.js saveGameState, god-app.js saveGameState). The save runs in
 * a transaction: it reads the document, compares its stateVersion with the
 * version this page last saw, and either writes with version + 1 or throws
 * StaleStateError (code 'stale-state') without writing. Field-scoped
 * transactional writes (points, votes, lobby ready, pending hex wins) do
 * not touch the counter: they re-read their own field and cannot clobber
 * anyone.
 *
 * Plain script (window.VersionedSave) and CommonJS for the unit tests.
 */
(function () {
    'use strict';

    class StaleStateError extends Error {
        constructor(expected, actual) {
            super(`Stale state: this page knew v${expected}, the server has v${actual}`);
            this.name = 'StaleStateError';
            this.code = 'stale-state';
            this.expected = expected;
            this.actual = actual;
        }
    }

    /**
     * @param {Object} db               Firestore (compat) instance
     * @param {Object} ref              document reference
     * @param {Object} data             fields to merge
     * @param {number} expectedVersion  the stateVersion this page last saw (0 / undefined for none)
     * @returns {Promise<number>}       the new stateVersion
     * @throws StaleStateError when the document moved on
     */
    async function save(db, ref, data, expectedVersion) {
        let newVersion = null;
        await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const current = snap.exists ? snap.data() : null;
            const actual = (current && typeof current.stateVersion === 'number') ? current.stateVersion : 0;
            const expected = typeof expectedVersion === 'number' ? expectedVersion : 0;
            if (snap.exists && actual !== expected) throw new StaleStateError(expected, actual);
            newVersion = actual + 1;
            tx.set(ref, { ...data, stateVersion: newVersion }, { merge: true });
        });
        return newVersion;
    }

    const isStale = (error) => !!error && error.code === 'stale-state';

    const api = { save, StaleStateError, isStale };
    if (typeof window !== 'undefined') window.VersionedSave = api;
    if (typeof globalThis !== 'undefined') globalThis.VersionedSave = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
