/**
 * ConnectivityProbe — knows whether Firestore can actually be reached.
 *
 * navigator.onLine only says whether the device has a network interface;
 * "Wi-Fi connected, no internet" looks online to it. This asks the server:
 * a one-shot `get({ source: 'server' })` on a tiny document. It answers →
 * online; it rejects → offline. The page decides what to show and what to
 * refuse (admin.js: the confirm; team-controls.js: votes, ready, challenge).
 *
 *   const probe = ConnectivityProbe.create({
 *     getRef: () => db.collection('tournaments').doc(id).collection('meta').doc('actionLogCounter'),
 *     intervalMs: 20000,       // tick period
 *     staleMs: 0,              // > 0: a tick probes only when no snapshot arrived within staleMs
 *     onChange: state => ...   // 'online' | 'offline'
 *   });
 *   probe.start(); probe.noteSnapshot(); probe.stop();
 *
 * Read budget: with staleMs the probe is silent while live snapshots flow
 * and costs at most one read per tick while the tournament is quiet; when
 * offline it probes every tick so recovery is noticed.
 *
 * Also probes on window 'online', when the tab becomes visible, and on
 * start(); window 'offline' flips to offline at once. Dispatches
 * document event 'connectivity-change' {detail: {state}}.
 *
 * Plain script (window.ConnectivityProbe) and CommonJS for the unit tests.
 */
(function () {
    'use strict';

    function create({ getRef, intervalMs = 20000, staleMs = 0, onChange, now, win, doc } = {}) {
        const clock = typeof now === 'function' ? now : () => Date.now();
        const w = win !== undefined ? win : (typeof window !== 'undefined' ? window : null);
        const d = doc !== undefined ? doc : (typeof document !== 'undefined' ? document : null);

        let state = 'unknown';
        let lastSnapshotAt = 0;
        let inFlight = null;
        let timer = null;
        let started = false;

        function setState(next) {
            if (next === state) return;
            state = next;
            try { if (typeof onChange === 'function') onChange(next); } catch (e) { console.error('[Connectivity] onChange failed:', e); }
            if (d && typeof d.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                d.dispatchEvent(new CustomEvent('connectivity-change', { detail: { state: next } }));
            }
        }

        /** Ask the server once. Resolves to the state after the answer. */
        function probe() {
            if (inFlight) return inFlight;
            const ref = typeof getRef === 'function' ? getRef() : null;
            if (!ref || typeof ref.get !== 'function') return Promise.resolve(state);
            inFlight = Promise.resolve()
                .then(() => ref.get({ source: 'server' }))
                .then(() => { lastSnapshotAt = clock(); setState('online'); })
                .catch(() => { setState('offline'); })
                .then(() => { inFlight = null; return state; });
            return inFlight;
        }

        /** One timer tick: probe unless live data arrived recently. */
        function tick() {
            if (state === 'offline' || !staleMs || clock() - lastSnapshotAt >= staleMs) return probe();
            return Promise.resolve(state);
        }

        /** The page's snapshot listener fired: the channel was alive just now. */
        function noteSnapshot() {
            lastSnapshotAt = clock();
        }

        const onOnline = () => { probe(); };
        const onOffline = () => { setState('offline'); };
        const onVisible = () => { if (d && d.visibilityState === 'visible') probe(); };

        function start() {
            if (started) return;
            started = true;
            if (w && typeof w.addEventListener === 'function') {
                w.addEventListener('online', onOnline);
                w.addEventListener('offline', onOffline);
            }
            if (d && typeof d.addEventListener === 'function') d.addEventListener('visibilitychange', onVisible);
            if (w && typeof w.navigator === 'object' && w.navigator && w.navigator.onLine === false) setState('offline');
            timer = setInterval(tick, intervalMs);
            probe();
        }

        function stop() {
            if (!started) return;
            started = false;
            clearInterval(timer); timer = null;
            if (w && typeof w.removeEventListener === 'function') {
                w.removeEventListener('online', onOnline);
                w.removeEventListener('offline', onOffline);
            }
            if (d && typeof d.removeEventListener === 'function') d.removeEventListener('visibilitychange', onVisible);
        }

        return {
            start, stop, probe, tick, noteSnapshot,
            getState: () => state,
            isOffline: () => state === 'offline'
        };
    }

    const api = { create };
    if (typeof window !== 'undefined') window.ConnectivityProbe = api;
    if (typeof globalThis !== 'undefined') globalThis.ConnectivityProbe = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
