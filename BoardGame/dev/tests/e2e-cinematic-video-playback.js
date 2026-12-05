// view.html plays a pre-rendered cinematic when one matches, else falls back.
// Also: the browser cache of the file (cine-video-cache.js) is filled by a
// normal view.html open, serves the cinematic on a throttled connection where
// the 30 s download would fail, and is replaced when the render changes.
//   node dev/tests/e2e-cinematic-video-playback.js [--headed]
// Needs ffmpeg. The fake video lives in a temp folder that the test server
// overlays on /full/video/, so the real renders under full/video/ are never touched.
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const puppeteer = require('puppeteer');
const { startServer } = require('./e2e-server.js');

const ROOT = path.resolve(__dirname, '../..');
const VIDEO_DIR = path.join(require('os').tmpdir(), 'boardgame-e2e-cinematic-video');
const PORT = 5551;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function snapshot(boardVersion) {
    return {
        tournamentName: 'E2E', ...(boardVersion === 2 ? { boardVersion: 2 } : {}),
        teams: [{ id: 1, name: 'T1', players: [{ name: 'Wustra' }] }, { id: 2, name: 'T2', players: [{ name: 'Touch' }] }],
        players: {}, board: {}, rooms: [], lobbyReady: {}, gameQueue: [],
        currentPhase: { name: 'pre_game_setup', roundNumber: 0 }
    };
}

// Busy test pattern at a low crf so the file is a few MB: large enough that a
// throttled download misses the 30 s limit, small enough to make in seconds.
function writeFakeVideo(meta) {
    fs.mkdirSync(VIDEO_DIR, { recursive: true });
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4',
        '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '4', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-shortest', path.join(VIDEO_DIR, 'cinematic.mp4')]);
    assert.strictEqual(r.status, 0, 'ffmpeg made the fake video');
    fs.writeFileSync(path.join(VIDEO_DIR, 'cinematic-meta.json'), JSON.stringify(meta));
    return fs.statSync(path.join(VIDEO_DIR, 'cinematic.mp4')).size;
}

async function openNormal(browser, extra = '') {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    await page.goto(`http://localhost:${PORT}/full/view.html?tournamentId=__dev_preview__${extra}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CineVideoCache, { timeout: 20000 });
    return page;
}
const cacheState = page => page.evaluate(async () => {
    const c = await caches.open(window.CineVideoCache.CACHE);
    const mp4 = await c.match(window.CineVideoCache.MP4_URL);
    const meta = await c.match(window.CineVideoCache.META_URL);
    return { mp4: !!mp4, bytes: mp4 ? (await mp4.blob()).size : 0, renderedAt: meta ? (await meta.json()).renderedAt : null, status: document.documentElement.dataset.cineCache || null };
});
const clearCache = page => page.evaluate(() => caches.delete(window.CineVideoCache.CACHE));
// Only the video file is slowed (40 KB/s: the few-MB fake takes minutes, far
// past the 30 s rule); the page, config and music load at full speed.
const THROTTLE = {};
const slowVideo = on => { if (on) THROTTLE['/full/video/cinematic.mp4'] = 40 * 1024; else delete THROTTLE['/full/video/cinematic.mp4']; };

async function openCinematic(browser, snap) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    await page.goto(`http://localhost:${PORT}/full/view.html?tournamentId=__dev_preview__&cinematic=1&volume=0`,
        { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.__devPreviewSnapshot === 'function' && !!window.CINEMATIC, { timeout: 20000 });
    await sleep(1500); // config + music cue fetches inside the controller's init()
    await page.evaluate(d => window.__devPreviewSnapshot(d), snap);
    return page;
}

(async () => {
    fs.rmSync(VIDEO_DIR, { recursive: true, force: true });
    const server = await startServer(ROOT, PORT, { overlay: { '/full/video/': VIDEO_DIR }, throttle: THROTTLE });
    const browser = await puppeteer.launch({
        headless: !process.argv.includes('--headed'),
        channel: 'chrome',
        args: ['--autoplay-policy=no-user-gesture-required']
    });
    try {
        // 1) Matching video: it plays, names are drawn, then it hands off to the dashboard.
        const META1 = { version: 1, boardVersion: '2', durationMs: 4000, fps: 30, width: 1280, height: 720,
            nameWindows: [{ startMs: 500, endMs: 3500 }], renderedAt: '2026-01-01T00:00:00.000Z', sourceHash: 'one' };
        const videoBytes = writeFakeVideo(META1);
        assert.ok(videoBytes > 1.5 * 1024 * 1024, `fake video is a few MB (${videoBytes} bytes)`);
        let page = await openCinematic(browser, snapshot(2));
        await page.waitForSelector('#cineVideo', { timeout: 15000 });
        await page.waitForFunction(() => {
            const t = document.querySelector('#cineVideoTextHost #cineText');
            return t && t.textContent.length > 0;
        }, { timeout: 5000 });
        const seen = new Set();
        for (let i = 0; i < 25; i++) {
            const s = await page.evaluate(() => (document.querySelector('#cineVideoTextHost #cineText') || {}).textContent || '');
            if (s) seen.add(s);
            await sleep(100);
        }
        assert.ok(seen.has('Sota Jatkuu') || seen.has('Wustra'), `overlay showed title/names, saw ${[...seen]}`);
        assert.strictEqual(await page.evaluate(() => document.body.classList.contains('cine-active')), false,
            'live cinematic did not arm');
        await page.waitForFunction(() => !location.search.includes('cinematic=1'), { timeout: 10000 });
        await page.close();
        console.log('  ok  matching video plays with names and hands off to the dashboard');

        // 1b) The timed download of case 1 left a copy in the browser cache.
        page = await openNormal(browser, '&cineCache=0');
        let cs = await cacheState(page);
        assert.ok(cs.mp4 && cs.bytes === videoBytes && cs.renderedAt === META1.renderedAt, `cache holds the file after a timed download: ${JSON.stringify(cs)}`);
        await page.close();
        console.log('  ok  a successful timed download is kept in the browser cache');

        // 1c) Slow video link, cache warm: the cinematic still starts (no 30 s download).
        slowVideo(true);
        page = await openCinematic(browser, snapshot(2));
        const t0 = Date.now();
        await page.waitForSelector('#cineVideo', { timeout: 20000 });
        console.log(`  ok  video file at 40 KB/s with a warm cache: the video started after ${Date.now() - t0} ms`);
        await page.close();

        // 1d) Same slow link, cache cleared: the 30 s rule gives up and the live cinematic arms.
        page = await openNormal(browser, '&cineCache=0');
        await clearCache(page);
        await page.close();
        page = await openCinematic(browser, snapshot(2));
        await page.waitForFunction(() => document.body.classList.contains('cine-active'), { timeout: 60000 });
        assert.strictEqual(await page.$('#cineVideo'), null, 'no video element on a cold cache over a slow link');
        await page.close();
        slowVideo(false);
        console.log('  ok  cold cache over a slow link falls back to the live cinematic as before');

        // 1e) A normal open (the morning check) fills the cache in the background.
        page = await openNormal(browser, '&cineCacheDelay=0');
        await page.waitForFunction(() => document.documentElement.dataset.cineCache === 'cached', { timeout: 30000 });
        cs = await cacheState(page);
        assert.ok(cs.mp4 && cs.bytes === videoBytes, `normal open cached the file: ${JSON.stringify(cs)}`);
        assert.strictEqual(await page.$('#cineCacheBadge'), null, 'the corner badge is gone once cached');
        await page.close();
        console.log('  ok  a normal view.html open downloads the cinematic into the cache');

        // 1f) A new render on the server replaces the cached copy on the next warm-up.
        const META2 = { ...META1, renderedAt: '2026-02-02T00:00:00.000Z', sourceHash: 'two' };
        const bytes2 = writeFakeVideo(META2);
        page = await openNormal(browser, '&cineCacheDelay=0');
        await page.waitForFunction(() => document.documentElement.dataset.cineCache === 'cached', { timeout: 30000 });
        cs = await cacheState(page);
        assert.ok(cs.renderedAt === META2.renderedAt && cs.bytes === bytes2, `cache follows the new render: ${JSON.stringify(cs)}`);
        await page.close();
        console.log('  ok  a changed cinematic-meta.json replaces the cached file');

        // 2) Board mismatch (Legacy tournament, Version 2 video): live cinematic.
        page = await openCinematic(browser, snapshot(1));
        await page.waitForFunction(() => document.body.classList.contains('cine-active'), { timeout: 10000 });
        assert.strictEqual(await page.$('#cineVideo'), null);
        await page.close();
        console.log('  ok  board-version mismatch falls back to the live cinematic');

        // 3) No video at all: live cinematic.
        fs.rmSync(VIDEO_DIR, { recursive: true, force: true });
        page = await openCinematic(browser, snapshot(2));
        await page.waitForFunction(() => document.body.classList.contains('cine-active'), { timeout: 10000 });
        assert.strictEqual(await page.$('#cineVideo'), null);
        await page.close();
        console.log('  ok  missing video falls back to the live cinematic');

        console.log('e2e-cinematic-video-playback: PASS');
    } finally {
        await browser.close();
        server.close();
        fs.rmSync(VIDEO_DIR, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exit(1); });
