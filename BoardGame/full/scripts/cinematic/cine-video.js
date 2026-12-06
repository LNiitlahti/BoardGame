// BoardGame/full/scripts/cinematic/cine-video.js
// Plays the pre-rendered cinematic (full/video/cinematic.mp4, rendered by
// dev/tools/cinematic-render/render.js) instead of the live DOM cinematic,
// with the title/player names drawn live on top from the same CineNames
// schedule the live timeline uses. Any problem before playback starts ->
// tryStart() resolves false and the caller runs the live cinematic.

(function () {
    'use strict';
    const VIDEO_DIR = 'video/';
    const LOAD_TIMEOUT_MS = 30000;

    async function fetchJson(url) {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        return res.json();
    }

    // Whole file into memory first: playback must never stream over venue Wi-Fi.
    // A copy that reached the browser cache earlier (cine-video-cache.js, filled
    // when view.html was open before the start) is used without any time limit;
    // otherwise the timed download runs as before and, when it succeeds, its
    // bytes are kept in the cache for the next start.
    async function fetchBlobUrl(url, timeoutMs, meta) {
        const cache = window.CineVideoCache || null;
        if (cache) {
            const hit = await cache.match(meta);
            if (hit) {
                console.info('[CineVideo] playing cinematic.mp4 from the browser cache');
                return URL.createObjectURL(await hit.blob());
            }
        }
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const res = await fetch(url, { signal: ctrl.signal });
            if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
            const forCache = cache ? res.clone() : null;
            const blob = await res.blob();
            if (forCache) cache.store(meta, forCache).catch(() => {});
            return URL.createObjectURL(blob);
        } finally {
            clearTimeout(timer);
        }
    }

    async function startPlayback(video) {
        try { await video.play(); return true; } catch (e) { /* autoplay with sound blocked */ }
        video.muted = true;
        try { await video.play(); return true; } catch (e) { return false; }
    }

    /**
     * @param {object} o
     * @param {object} o.gameState      tournament doc (board version + names)
     * @param {number} o.volume         0..1
     * @param {object} o.config         cinematic-scene.json (text.title, text.displayIntervalMs, tempo)
     * @param {number[]} o.vocalBeats   music-cues-vocals beats (ms)
     * @param {object[]} o.tempoStems   CineMusic stems for CineTempo
     * @param {Function} o.onDone       called on end / skip (fade + go to dashboard)
     * @param {Function} o.onFailMidPlay called if the video errors after starting
     * @returns {Promise<boolean>} true if the video took over
     */
    async function tryStart(o) {
        let meta;
        try { meta = await fetchJson(VIDEO_DIR + 'cinematic-meta.json'); }
        catch (e) { console.info('[CineVideo] no pre-rendered video, using live cinematic'); return false; }
        if (!window.CineVideoMeta.isUsable(meta, o.gameState)) {
            console.info('[CineVideo] video meta not usable for this tournament, using live cinematic', meta);
            return false;
        }

        let blobUrl;
        try { blobUrl = await fetchBlobUrl(VIDEO_DIR + 'cinematic.mp4', LOAD_TIMEOUT_MS, meta); }
        catch (e) {
            console.warn('[CineVideo] video load failed, using live cinematic:', e);
            // Fill the cache in the background so a later start on this screen has it.
            if (window.CineVideoCache) window.CineVideoCache.warmUp().catch(() => {});
            return false;
        }

        const video = document.createElement('video');
        video.id = 'cineVideo';
        video.src = blobUrl;
        video.playsInline = true;
        video.volume = o.volume;
        video.style.cssText =
            'position:fixed;inset:0;width:100vw;height:100vh;object-fit:cover;' +
            'background:#000;z-index:10001;';
        // On <html>, not <body>: view.html scales <body> by min(w/1920, h/1080) to fit
        // the screen, and a fixed 100vw x 100vh element inside it inherits that
        // scale (80 % of the screen at a 1536 px wide viewport, 133 % on 2560 px).
        // <html> is never transformed, so here the video covers the real screen.
        document.documentElement.appendChild(video);

        const host = document.createElement('div');
        host.id = 'cineVideoTextHost';
        host.style.cssText = 'position:fixed;inset:0;z-index:10001;pointer-events:none;';
        document.documentElement.appendChild(host); // same reason as the video
        const text = new window.CineText(host);

        const events = window.CineNames.schedule({
            windows: meta.nameWindows,
            intervalMs: o.config.text.displayIntervalMs,
            title: o.config.text.title,
            names: window.CineNames.namesFromGameState(o.gameState),
            vocalBeats: o.vocalBeats
        });
        const speedAt = ms => window.CineTempo.computeTempo(o.tempoStems, ms, o.config.tempo);

        let idx = 0, rafId = null, finished = false;
        function loop() {
            const tMs = video.currentTime * 1000;
            while (idx < events.length && events[idx].at <= tMs) {
                window.CineNames.apply(text, events[idx++], speedAt);
            }
            rafId = requestAnimationFrame(loop);
        }

        // Browsers refuse sound on a page nobody has touched yet (a refresh or a
        // typed address counts as untouched), so startPlayback() may have fallen
        // back to muted. The first click or key press turns the sound on.
        let hint = null;
        function unmuteOnInteraction() {
            if (!video.muted) return;
            const unmute = () => {
                video.muted = false;
                stopListening();
                if (hint) { hint.remove(); hint = null; }
                console.info('[CineVideo] sound on after the first interaction');
            };
            const stopListening = () => {
                document.removeEventListener('pointerdown', unmute, true);
                document.removeEventListener('keydown', unmute, true);
            };
            document.addEventListener('pointerdown', unmute, true);
            document.addEventListener('keydown', unmute, true);
            hint = document.createElement('div');
            hint.id = 'cineSoundHint';
            hint.textContent = 'Muted by the browser: click or press any key for sound';
            hint.style.cssText = 'position:absolute;right:24px;bottom:20px;padding:8px 14px;border-radius:6px;' +
                'background:rgba(0,0,0,.6);color:#fff;font:600 16px/1.3 system-ui,sans-serif;letter-spacing:.02em;';
            host.appendChild(hint);
            video.__stopUnmuteListening = stopListening;
        }
        function cleanup() {
            document.documentElement.classList.remove('cine-video-playing');
            if (rafId !== null) cancelAnimationFrame(rafId);
            document.removeEventListener('keydown', onKey);
            if (video.__stopUnmuteListening) video.__stopUnmuteListening();
            video.pause();
            video.remove();
            host.remove();
            URL.revokeObjectURL(blobUrl);
        }
        function finish() {
            if (finished) return;
            finished = true;
            if (rafId !== null) cancelAnimationFrame(rafId);
            document.removeEventListener('keydown', onKey);
            if (video.__stopUnmuteListening) video.__stopUnmuteListening();
            video.pause();
            o.onDone(); // fades to black over the frozen last frame, then navigates
        }
        function onKey(e) {
            if (e.key === 's' || e.key === 'S' || e.key === 'Escape') finish();
        }

        if (!(await startPlayback(video))) {
            console.warn('[CineVideo] video would not play, using live cinematic');
            cleanup();
            return false;
        }
        // Nothing but the film and its text runs now: the dashboard under the
        // video stops painting (view.html: html.cine-video-playing). Removed in
        // cleanup() so the live cinematic can take over after a mid-play error.
        document.documentElement.classList.add('cine-video-playing');
        unmuteOnInteraction();

        video.addEventListener('ended', finish);
        video.addEventListener('error', () => {
            if (finished) return;
            finished = true;
            console.error('[CineVideo] playback error, switching to live cinematic');
            cleanup();
            o.onFailMidPlay();
        });
        document.addEventListener('keydown', onKey);
        rafId = requestAnimationFrame(loop);
        return true;
    }

    window.CineVideo = { tryStart };
})();
