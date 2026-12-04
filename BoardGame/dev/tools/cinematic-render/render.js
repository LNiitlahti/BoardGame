#!/usr/bin/env node
// Offline renderer for the view.html cinematic.
//   node dev/tools/cinematic-render/render.js --board=2
//   node dev/tools/cinematic-render/render.js --board=2 --preview=10
//   node dev/tools/cinematic-render/render.js --board=2 --from=195 --to=210
//   node dev/tools/cinematic-render/render.js --board=2 --motion-blur=4
//   node dev/tools/cinematic-render/render.js --check
// Output: full/video/cinematic.mp4 + full/video/cinematic-meta.json
// (gitignored; upload both to the web host next to view.html's video/ dir).
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const puppeteer = require('puppeteer');
const { startServer } = require('../../tests/e2e-server.js');
const { fixture } = require('./fixtures.js');
const { sourceHash } = require('./source-hash.js');

const ROOT = path.resolve(__dirname, '../../..'); // BoardGame/
const FPS = 60;
let W = 1920, H = 1080;              // --size=4k switches to 3840x2160 (film renderer only)
const FRAME_MS = 1000 / FPS;
const FADE_S = 0.6;

function arg(name, def) {
    const hit = process.argv.find(a => a === `--${name}` || a.startsWith(`--${name}=`));
    if (!hit) return def;
    return hit.includes('=') ? hit.split('=').slice(1).join('=') : true;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function die(msg) { console.error(`\n[render] ${msg}`); process.exit(1); }

function checkMode(outDir) {
    const metaPath = path.join(outDir, 'cinematic-meta.json');
    if (!fs.existsSync(metaPath)) die(`no ${metaPath} — nothing rendered yet`);
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const now = sourceHash(ROOT);
    if (meta.sourceHash === now) { console.log('[render] video is UP TO DATE'); process.exit(0); }
    console.log('[render] video is STALE — art, music, timings or cinematic code changed since it was rendered');
    process.exit(2);
}

async function main() {
    const outDir = path.resolve(ROOT, arg('out', 'full/video'));
    if (arg('check', false)) return checkMode(outDir);

    const board = String(arg('board', '2'));
    if (board !== '1' && board !== '2') die('--board must be 1 or 2');
    const previewS = arg('preview', false) ? Number(arg('preview')) : null;
    const fromS = Number(arg('from', 0)) || 0;
    const toArg = arg('to', false) ? Number(arg('to')) : null;
    const blurN = Math.max(1, Math.round(Number(arg('motion-blur', 1)) || 1));
    const script = arg('script', false);
    const headless = !!arg('headless', false);
    const port = Number(arg('port', 5531));
    const size = String(arg('size', '1080'));
    const pipeline = String(arg('pipeline', '1')) !== '0'; // --pipeline=0: old one-frame-at-a-time loop
    if (size !== '1080' && size !== '4k') die('--size must be 1080 or 4k');
    if (size === '4k') { W = 3840; H = 2160; }

    const renderer = String(arg('renderer', board === '2' ? 'film' : 'css'));
    if (renderer !== 'film' && renderer !== 'css') die('--renderer must be film or css');
    if (renderer === 'film' && board !== '2') die('--renderer=film only exists for --board=2');
    const stillsArg = arg('stills', false);
    if (!stillsArg && spawnSync('ffmpeg', ['-version']).status !== 0) die('ffmpeg not found on PATH');
    fs.mkdirSync(outDir, { recursive: true });
    if (renderer === 'film') {
        if (!fs.existsSync(path.join(ROOT, 'node_modules/three/build/three.module.js'))) {
            die('three is not installed: run `npm install three` in BoardGame/');
        }
        return renderFilm({ outDir, fromS, toArg, previewS, blurN, headless, port, stillsArg, size, pipeline });
    }
    if (size !== '1080') die('--size=4k only exists for --renderer=film');

    const clockSrc = fs.readFileSync(
        path.join(ROOT, 'full/scripts/cinematic/cine-virtual-clock.js'), 'utf8');

    const server = await startServer(ROOT, port);
    const browser = await puppeteer.launch({
        headless,
        // The installed Google Chrome (real GPU path); Puppeteer's bundled
        // download is not required.
        channel: 'chrome',
        defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
        args: [`--window-size=${W},${H + 140}`, '--autoplay-policy=no-user-gesture-required',
               '--force-color-profile=srgb', '--hide-scrollbars']
    });
    let ffmpeg = null;
    try {
        const page = await browser.newPage();
        page.on('pageerror', e => console.error('[page error]', e.message));
        await page.evaluateOnNewDocument(
            `${clockSrc}\nwindow.__cineClock = createVirtualClock(window, { seed: 1 });\nwindow.__cineClock.install();`);

        const url = `http://localhost:${port}/full/view.html?tournamentId=__dev_preview__&cinematic=1&render=1` +
            (script ? `&script=${encodeURIComponent(script)}` : '');
        await page.goto(url, { waitUntil: 'domcontentloaded' });

        // The page's own timers are virtual now: keep stepping (and give real
        // time to network/script loading) until each condition holds.
        async function stepUntil(fnSrc, label, maxIter = 3000) {
            for (let i = 0; i < maxIter; i++) {
                if (await page.evaluate(fnSrc)) return;
                await page.evaluate(() => window.__cineClock.step(16));
                await sleep(10);
            }
            die(`timed out waiting for ${label}`);
        }

        await stepUntil(() => typeof window.__devPreviewSnapshot === 'function'
            && !!window.CINEMATIC, 'view.html + cinematic scripts');
        await page.evaluate(d => window.__devPreviewSnapshot(d), fixture(board));
        await stepUntil(() => !!(window.CINEMATIC.render && window.CINEMATIC.render.armed),
            'cinematic to arm (config/music fetch)');

        // Pre-decode every tile image so no frame shows a half-loaded board.
        await page.evaluate(async () => {
            const css = (document.getElementById('hex-images-dynamic-css') || {}).textContent || '';
            const urls = [...new Set([...css.matchAll(/url\('([^']+)'\)/g)].map(m => m[1]))];
            await Promise.all(urls.map(u => { const img = new Image(); img.src = u; return img.decode().catch(() => {}); }));
        });
        await page.waitForNetworkIdle({ idleTime: 500, timeout: 60000 }).catch(() => {});

        const info = await page.evaluate(() => window.CINEMATIC.render);
        const fullS = info.durationMs / 1000;
        const endS = Math.min(fullS, toArg !== null ? toArg : (previewS ? fromS + previewS : fullS));
        if (!(endS > fromS)) die('--to must be after --from');
        const lengthS = endS - fromS;
        const partial = fromS > 0 || endS < fullS;
        const totalFrames = Math.ceil(lengthS * FPS);
        const mp4 = path.join(outDir, 'cinematic.mp4');
        console.log(`[render] board ${board}, script ${info.script}, ${fromS}-${endS.toFixed(1)} s, ` +
            `${totalFrames} frames x${blurN} motion blur -> ${mp4}`);

        // Fast-forward to --from without capturing.
        for (let t = 0; t < fromS * 1000; t += 50) {
            await page.evaluate(ms => window.__cineClock.step(ms), Math.min(50, fromS * 1000 - t));
        }

        // Motion blur: N sub-frames per output frame, averaged by ffmpeg.
        const blurVf = blurN > 1 ? `tmix=frames=${blurN},framestep=${blurN},` : '';
        const vf = blurVf + (partial ? 'format=yuv420p'
            : `fade=t=out:st=${(lengthS - FADE_S).toFixed(3)}:d=${FADE_S},format=yuv420p`);
        ffmpeg = spawn('ffmpeg', [
            '-y', '-loglevel', 'error',
            '-f', 'image2pipe', '-framerate', String(FPS * blurN), '-c:v', 'mjpeg', '-i', '-',
            '-ss', fromS.toFixed(3), '-i', path.join(ROOT, 'full/audio/cinematic-music.mp3'),
            '-map', '0:v', '-map', '1:a', '-t', lengthS.toFixed(3),
            '-vf', vf,
            '-c:v', 'libx264', '-preset', partial ? 'veryfast' : 'slow', '-crf', '18',
            '-r', String(FPS), '-c:a', 'aac', '-b:a', '192k',
            '-movflags', '+faststart', mp4
        ], { stdio: ['pipe', 'inherit', 'inherit'] });
        const ffmpegDone = new Promise((res, rej) => ffmpeg.on('close', c => c === 0 ? res() : rej(new Error(`ffmpeg exited ${c}`))));

        const cdp = await page.createCDPSession();
        const t0 = Date.now();
        const totalShots = totalFrames * blurN;
        for (let i = 0; i < totalShots; i++) {
            const f = Math.floor(i / blurN);
            if (i > 0) await page.evaluate(ms => window.__cineClock.step(ms), FRAME_MS / blurN);
            const err = await page.evaluate(() => window.CINEMATIC.render.error);
            if (err) die(`page error during render at frame ${f}: ${err}`);
            const { data } = await cdp.send('Page.captureScreenshot',
                { format: 'jpeg', quality: 95, optimizeForSpeed: true });
            if (!ffmpeg.stdin.write(Buffer.from(data, 'base64'))) {
                await new Promise(r => ffmpeg.stdin.once('drain', r));
            }
            if ((i % blurN === 0 && f % 60 === 0) || i === totalShots - 1) {
                const el = (Date.now() - t0) / 1000;
                const eta = i > 0 ? (el / i) * (totalShots - i) : 0;
                process.stdout.write(`\r[render] frame ${f + 1}/${totalFrames}  ${(f / Math.max(el, 0.001)).toFixed(1)} fps  ETA ${Math.round(eta)} s   `);
            }
        }
        ffmpeg.stdin.end();
        await ffmpegDone;
        process.stdout.write('\n');

        const meta = {
            version: 1,
            boardVersion: board,
            durationMs: Math.round(lengthS * 1000),
            fps: FPS, width: W, height: H,
            script: info.script || 'classic',
            motionBlur: blurN,
            preview: partial,
            fromMs: Math.round(fromS * 1000),
            nameWindows: info.nameWindows,
            renderedAt: new Date().toISOString(),
            sourceHash: sourceHash(ROOT)
        };
        fs.writeFileSync(path.join(outDir, 'cinematic-meta.json'), JSON.stringify(meta, null, 2));
        console.log(`[render] done in ${Math.round((Date.now() - t0) / 1000)} s -> ${outDir}`);
    } finally {
        if (ffmpeg && ffmpeg.exitCode === null) ffmpeg.kill();
        await browser.close();
        server.close();
    }
}

// --------------------------------------------------------------------------
// WebGL "film" renderer (dev/cinematic-film/film.html). Every frame is a pure
// function of song time, so there is no virtual clock: the page renders the
// asked time (with in-page motion blur and supersampling) and we capture it.
async function renderFilm({ outDir, fromS, toArg, previewS, blurN, headless, port, stillsArg, size, pipeline }) {
    // 4K: the page already renders 3840x2160 internally for the 1080p master
    // (2x supersampling), so the 4K master defaults to ss=1 at the same cost.
    const ss = Math.max(1, Math.min(4, Math.round(Number(arg('ss', size === '4k' ? 1 : 2)) || 2)));
    const fourK = size === '4k';
    const server = await startServer(ROOT, port);
    const browser = await puppeteer.launch({
        headless,
        channel: 'chrome',
        defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
        args: [`--window-size=${W},${H + 140}`, '--force-color-profile=srgb', '--hide-scrollbars',
               '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--use-angle=d3d11',
               '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
               '--disable-background-timer-throttling']
    });
    let ffmpeg = null;
    try {
        const page = await browser.newPage();
        page.on('pageerror', e => console.error('[page error]', e.message));
        page.on('console', m => { if (m.type() === 'error' || m.type() === 'warn') console.error(`[page ${m.type()}]`, m.text()); });
        const url = `http://localhost:${port}/dev/cinematic-film/film.html?render=1&ss=${ss}&w=${W}&h=${H}`;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        const t0wait = Date.now();
        for (;;) {
            const st = await page.evaluate(() => window.CINEMATIC && window.CINEMATIC.render);
            if (st && st.error) die(`page failed: ${st.error}`);
            if (st && st.armed) break;
            if (Date.now() - t0wait > 120000) die('timed out waiting for the film page to load');
            await sleep(200);
        }
        const info = await page.evaluate(() => window.CINEMATIC.render);
        const cdp = await page.createCDPSession();
        const renderAt = async (tMs, sub) => {
            await page.evaluate((t, n) => { window.FILM.frame(t, n); }, tMs, sub);
            const err = await page.evaluate(() => window.CINEMATIC.render.error);
            if (err) die(`page error at ${(tMs / 1000).toFixed(2)} s: ${err}`);
        };

        if (stillsArg) {
            const dir = path.join(outDir, 'stills');
            fs.mkdirSync(dir, { recursive: true });
            const times = String(stillsArg).split(',').map(Number).filter(Number.isFinite);
            for (const t of times) {
                await renderAt(t * 1000, blurN);
                const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
                const f = path.join(dir, `still-${t.toFixed(2).padStart(7, '0')}.png`);
                fs.writeFileSync(f, Buffer.from(data, 'base64'));
                console.log(`[render] still ${t} s -> ${f}`);
            }
            return;
        }

        const fullS = info.durationMs / 1000;
        const endS = Math.min(fullS, toArg !== null ? toArg : (previewS ? fromS + previewS : fullS));
        if (!(endS > fromS)) die('--to must be after --from');
        const lengthS = endS - fromS;
        const partial = fromS > 0 || endS < fullS;
        const totalFrames = Math.ceil(lengthS * FPS);
        const mp4 = path.join(outDir, fourK ? 'cinematic-4k.mp4' : 'cinematic.mp4');
        console.log(`[render] film, ${fromS}-${endS.toFixed(1)} s, ${totalFrames} frames at ${W}x${H}, ` +
            `${ss}x supersampling, ${blurN} motion-blur sub-frames -> ${mp4}`);

        const vf = partial ? 'format=yuv420p'
            : `fade=t=out:st=${(lengthS - FADE_S).toFixed(3)}:d=${FADE_S},format=yuv420p`;
        ffmpeg = spawn('ffmpeg', [
            '-y', '-loglevel', 'error',
            '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
            '-ss', fromS.toFixed(3), '-i', path.join(ROOT, 'full/audio/cinematic-music.mp3'),
            '-map', '0:v', '-map', '1:a', '-t', lengthS.toFixed(3),
            '-vf', vf,
            // 4K: x264 "slow" cannot keep up with the page at 2160p60; "medium" at
            // a lower CRF gives YouTube a high-bitrate master in reasonable time.
            '-c:v', 'libx264', '-preset', partial ? 'fast' : (fourK ? 'medium' : 'slow'), '-crf', fourK ? '16' : '17', '-tune', 'film',
            '-r', String(FPS), '-c:a', 'aac', '-b:a', '192k',
            '-movflags', '+faststart', mp4
        ], { stdio: ['pipe', 'inherit', 'inherit'] });
        const ffmpegDone = new Promise((res, rej) => ffmpeg.on('close', c => c === 0 ? res() : rej(new Error(`ffmpeg exited ${c}`))));

        const t0 = Date.now();
        // Pipelined capture: while Chrome encodes and ships frame f from the
        // canvas, the page already renders frame f+1 into an offscreen buffer;
        // the buffer is copied to the canvas only after the capture returned.
        // The canvas never changes during a capture, so frames cannot tear.
        const renderNext = async (tMs) => {
            await page.evaluate((t, n) => { window.FILM.frameTo(t, n); }, tMs, blurN);
            const err = await page.evaluate(() => window.CINEMATIC.render.error);
            if (err) die(`page error at ${(tMs / 1000).toFixed(2)} s: ${err}`);
        };
        const presentNext = () => page.evaluate(() => { window.FILM.present(); });
        console.log(`[render] capture: ${pipeline ? 'pipelined (render ahead)' : 'sequential'}`);
        if (pipeline) { await renderNext(fromS * 1000); await presentNext(); }
        for (let f = 0; f < totalFrames; f++) {
            let data;
            if (pipeline) {
                const cap = cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 96, optimizeForSpeed: true });
                const ahead = f + 1 < totalFrames ? renderNext(fromS * 1000 + (f + 1) * FRAME_MS) : null;
                data = (await cap).data;
                if (ahead) { await ahead; await presentNext(); }
            } else {
                await renderAt(fromS * 1000 + f * FRAME_MS, blurN);
                data = (await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 96, optimizeForSpeed: true })).data;
            }
            if (!ffmpeg.stdin.write(Buffer.from(data, 'base64'))) {
                await new Promise(r => ffmpeg.stdin.once('drain', r));
            }
            if (f % 60 === 0 || f === totalFrames - 1) {
                const el = (Date.now() - t0) / 1000;
                const eta = f > 0 ? (el / f) * (totalFrames - f) : 0;
                process.stdout.write(`\r[render] frame ${f + 1}/${totalFrames}  ${(f / Math.max(el, 0.001)).toFixed(1)} fps  ETA ${Math.round(eta)} s   `);
            }
        }
        ffmpeg.stdin.end();
        await ffmpegDone;
        process.stdout.write('\n');

        const meta = {
            version: 1, boardVersion: '2', durationMs: Math.round(lengthS * 1000),
            fps: FPS, width: W, height: H, script: 'film', renderer: 'film',
            motionBlur: blurN, supersample: ss, preview: partial,
            fromMs: Math.round(fromS * 1000), nameWindows: info.nameWindows,
            renderedAt: new Date().toISOString(), sourceHash: sourceHash(ROOT)
        };
        fs.writeFileSync(path.join(outDir, fourK ? 'cinematic-4k-meta.json' : 'cinematic-meta.json'), JSON.stringify(meta, null, 2));
        console.log(`[render] done in ${Math.round((Date.now() - t0) / 1000)} s -> ${outDir}`);
    } finally {
        if (ffmpeg && ffmpeg.exitCode === null) ffmpeg.kill();
        await browser.close();
        server.close();
    }
}

main().catch(e => die(e.stack || e.message));
