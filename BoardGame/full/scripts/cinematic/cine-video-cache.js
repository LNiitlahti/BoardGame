// BoardGame/full/scripts/cinematic/cine-video-cache.js
// Keeps a copy of the pre-rendered cinematic (full/video/cinematic.mp4) in the
// browser's Cache Storage so the TV does not depend on the venue connection at
// the moment the cinematic starts. view.html loads this on every open (not only
// in cinematic mode) and calls warmUp() a few seconds after the board shows:
// the morning check of the TV is what fills the cache. cine-video.js asks
// match(meta) first and only then falls back to its timed download.
//
// The cached copy is tied to cinematic-meta.json (renderedAt + sourceHash +
// duration): a new render on the server replaces the cached file on the next
// warm-up. Without the Cache API (old browser, insecure origin) everything
// behaves exactly as before this file existed.
(function () {
    'use strict';
    const CACHE = 'boardgame-cinematic-v1';
    const VIDEO_DIR = 'video/';
    const META_URL = VIDEO_DIR + 'cinematic-meta.json';
    const MP4_URL = VIDEO_DIR + 'cinematic.mp4';
    const supported = () => typeof caches !== 'undefined' && caches && typeof caches.open === 'function';
    // idle | checking | downloading | cached | unavailable | failed
    const state = { status: 'idle', error: null, renderedAt: null };

    function setStatus(status, extra) {
        Object.assign(state, { status }, extra || {});
        try { document.documentElement.dataset.cineCache = status; } catch (e) { /* no DOM */ }
        renderBadge();
    }

    // A small corner line while the download runs; gone once cached.
    function renderBadge() {
        if (typeof document === 'undefined' || !document.body) return;
        let el = document.getElementById('cineCacheBadge');
        const show = state.status === 'downloading' || state.status === 'failed';
        if (!show) { if (el) el.remove(); return; }
        if (!el) {
            el = document.createElement('div');
            el.id = 'cineCacheBadge';
            el.style.cssText = 'position:fixed;right:14px;bottom:10px;z-index:9000;font:500 12px/1.3 Quantico,system-ui,sans-serif;' +
                'color:rgba(200,179,126,0.75);background:rgba(5,7,16,0.6);padding:4px 8px;border-radius:6px;pointer-events:none;letter-spacing:.04em';
            document.body.appendChild(el);
        }
        el.textContent = state.status === 'downloading'
            ? 'Cinematic: downloading to this screen\u2026'
            : 'Cinematic: not cached (plays with the 30 s rule)';
    }

    const stamp = m => m ? `${m.renderedAt || ''}|${m.sourceHash || ''}|${m.durationMs || ''}` : '';

    async function fetchMeta() {
        const res = await fetch(META_URL, { cache: 'no-store' });
        if (!res.ok) throw new Error(`${META_URL}: HTTP ${res.status}`);
        return res.json();
    }

    /**
     * The cached cinematic.mp4 Response for exactly this meta, else null.
     * A copy that belongs to another render is dropped.
     */
    async function match(meta) {
        if (!supported() || !meta) return null;
        try {
            const c = await caches.open(CACHE);
            const metaRes = await c.match(META_URL);
            const cachedMeta = metaRes ? await metaRes.json().catch(() => null) : null;
            const hit = await c.match(MP4_URL);
            if (hit && cachedMeta && stamp(cachedMeta) === stamp(meta)) return hit;
            if (hit || metaRes) { await c.delete(MP4_URL); await c.delete(META_URL); }
        } catch (e) {
            console.warn('[CineVideoCache] cache read failed:', e);
        }
        return null;
    }

    /** Put a freshly downloaded Response (unconsumed clone) into the cache. */
    async function store(meta, response) {
        if (!supported() || !meta || !response) return false;
        try {
            const c = await caches.open(CACHE);
            await c.put(MP4_URL, response);
            await c.put(META_URL, new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
            setStatus('cached', { renderedAt: meta.renderedAt || null, error: null });
            console.info('[CineVideoCache] cinematic.mp4 cached for render ' + (meta.renderedAt || '?'));
            return true;
        } catch (e) {
            setStatus('failed', { error: String(e && e.message || e) });
            console.warn('[CineVideoCache] could not cache cinematic.mp4:', e);
            return false;
        }
    }

    let inflight = null;
    /**
     * Download the whole file into the cache, no time limit, once per page.
     * Resolves true when the cache holds a copy for the current meta.
     */
    function warmUp() {
        if (inflight) return inflight;
        inflight = (async () => {
            if (!supported()) { setStatus('unavailable'); return false; }
            setStatus('checking');
            let meta;
            try { meta = await fetchMeta(); }
            catch (e) { setStatus('unavailable', { error: String(e && e.message || e) }); return false; }
            if (await match(meta)) { setStatus('cached', { renderedAt: meta.renderedAt || null }); return true; }
            setStatus('downloading');
            let res;
            try {
                res = await fetch(MP4_URL);
                if (!res.ok) throw new Error(`${MP4_URL}: HTTP ${res.status}`);
            } catch (e) {
                setStatus('failed', { error: String(e && e.message || e) });
                console.warn('[CineVideoCache] download failed:', e);
                return false;
            }
            return store(meta, res);
        })().finally(() => { inflight = null; });
        return inflight;
    }

    const api = { warmUp, match, store, state, CACHE, META_URL, MP4_URL };
    if (typeof window !== 'undefined') window.CineVideoCache = api;
})();
