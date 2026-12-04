// BoardGame/dev/cinematic-film/film-main.js
// Boots the WebGL "film" cinematic and renders any song time on demand.
// Contract for dev/tools/cinematic-render/render.js:
//   window.CINEMATIC.render = { armed, durationMs, script: 'film', nameWindows, error }
//   await window.FILM.frame(tMs, subframes)  -> draws that frame on the canvas
//   window.FILM.frameTo(tMs, subframes)      -> renders it into an offscreen buffer instead
//   window.FILM.present()                    -> copies that buffer to the canvas
// Without ?render=1 the page shows a scrubber for looking around by hand.
import * as THREE from 'three';
import { createStage, applyLook } from './film-stage.js';
import { FilmBoard } from './film-board.js';
import { FilmCamera } from './film-camera.js';
import { FilmFx } from './film-fx.js';
import { FilmAtmos } from './film-atmos.js';
import { FilmPost } from './film-post.js';

const F = window.FilmScript;
const params = new URLSearchParams(location.search);
// Output size: 1080p by default; the renderer passes w/h for a 4K master.
const W = Math.max(640, Number(params.get('w')) || 1920), H = Math.max(360, Number(params.get('h')) || 1080);
const FRAME_MS = 1000 / 60;
const BASE = '../..';

window.CINEMATIC = { render: { armed: false, script: 'film', error: null } };
window.addEventListener('error', e => { window.CINEMATIC.render.error = String(e.message || e); });
window.addEventListener('unhandledrejection', e => { window.CINEMATIC.render.error = String((e.reason && e.reason.stack) || e.reason); });

async function json(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r.json();
}

function loadTextures(renderer, layout, coords) {
    const loader = new THREE.TextureLoader();
    const aniso = renderer.capabilities.getMaxAnisotropy();
    const map = new Map();
    return Promise.all(coords.map(([q, r]) => new Promise(resolve => {
        const coord = `q${q}r${r}`;
        loader.load(`${BASE}/${layout.artDir}/${coord}.${layout.artExt}`, tex => {
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = aniso;
            map.set(coord, tex);
            resolve();
        }, undefined, () => {
            console.warn(`[film] tile art failed: ${coord}, using a dark fallback`);
            const t = new THREE.DataTexture(new Uint8Array([40, 36, 32, 255]), 1, 1);
            t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
            map.set(coord, t);
            resolve();
        });
    }))).then(() => map);
}

function lookAt(look, tSec) {
    if (tSec <= look[0].t) return { ...look[0] };
    for (let i = 0; i < look.length - 1; i++) {
        const a = look[i], b = look[i + 1];
        if (tSec <= b.t) {
            const p = (tSec - a.t) / (b.t - a.t);
            const out = {};
            for (const k of Object.keys(a)) out[k] = typeof a[k] === 'number' ? a[k] + (b[k] - a[k]) * p : a[k];
            return out;
        }
    }
    return { ...look[look.length - 1] };
}

async function boot() {
    const cfg = await json(`${BASE}/full/data/cinematic-scene-film.json`);
    const materialsDoc = await json(`${BASE}/shared/data/hex-materials.json`);
    const [overall, drums, strings] = await Promise.all(
        ['music-cues.json', 'music-cues-drums.json', 'music-cues-strings.json']
            .map(f => window.CineMusic.load(`${BASE}/full/data/${f}`)));

    const layout = window.BoardLayouts.get(2);
    const coords = window.BoardLayouts.coordinates(layout);
    const plan = window.CineExpansionPlan.planExpansion(cfg, coords, drums.beats);
    const problems = window.CineExpansionPlan.validateActs(cfg.acts, drums.durationMs);
    if (problems.length) throw new Error('acts: ' + problems.join('; '));
    const shots = F.compileShots(cfg, drums.beats);
    const shotProblems = F.validateShots(shots, cfg.acts);
    if (shotProblems.length) throw new Error('shots: ' + shotProblems.join('; '));

    // Capture sequence: who holds what, from when (pure data, see cine-capture-plan.js).
    const rooms = (typeof LOCAL_DEFAULT_ROOMS_V2 !== 'undefined') ? LOCAL_DEFAULT_ROOMS_V2 : [];
    const capture = cfg.capture ? window.CineCapturePlan.planCaptures(cfg.capture, coords, drums.beats, {
        breakMs: cfg.acts.break, radius: layout.radius, sideHearts: [...layout.sideHeartLocations], rooms
    }) : null;
    const teamColors = new Map((capture ? capture.teams : []).map(t => [t.id, window.CineCapturePlan.hexToRgb(t.color)]));

    if (params.get('ss')) cfg.post.ss = Number(params.get('ss'));
    const canvas = document.getElementById('film');
    canvas.width = W; canvas.height = H;
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    const stage = createStage(canvas, W, H, cfg);
    const textures = await loadTextures(stage.renderer, layout, coords);
    const board = new FilmBoard(coords, textures, cfg, (materialsDoc.boards || {})[layout.name] || {}, layout.sideHeartLocations,
        { captures: capture ? capture.captures : new Map(), rooms, teamColors, renderer: stage.renderer });
    stage.scene.add(board.group);
    const cam = new FilmCamera(stage.camera, stage.depthCamera, board.top);
    const fx = new FilmFx(stage.scene, board, cfg, plan, capture);
    const atmos = new FilmAtmos(stage.scene, cfg, stage.key);
    const post = new FilmPost(stage, W, H, cfg);

    const A = cfg.acts, X = cfg.fx;
    const dropFor = new Map(plan.drops.map(d => [d.coord, d]));
    const allLanded = Math.max(...plan.drops.map(d => d.landAt));
    const lastEruptLandRamped = Math.max(...plan.drops.filter(d => d.kind === 'erupt').map(d => d.landAt - A.break));

    // Beat waves: when each ring pulses.
    const ringPulses = Array.from({ length: 8 }, () => []);
    drums.beats.forEach((b, i) => {
        if (b < A.familiarDone || b >= A.settle) return;
        if (b < A.break) {
            if (b >= A.breath) return;
            ringPulses[i % 6].push(b);
            return;
        }
        if (b < allLanded) return;
        for (let r = 0; r <= 7; r++) ringPulses[r].push(b + r * X.waveRingDelayMs);
    });
    ringPulses.forEach(a => a.sort((x, y) => x - y));

    const impacts = plan.drops.filter(d => d.kind === 'drop' && d.ring <= 1).map(d => ({ at: d.landAt, amp: d.ring === 0 ? 1.6 : 1, ...X.shake.impact }));
    impacts.push({ at: A.break, amp: 1, ...X.shake.break });
    // A side heart changing hands shakes the camera a little.
    for (const e of (capture ? capture.heartEvents : [])) impacts.push({ at: e.at, amp: 0.7, ...X.shake.impact, durationMs: 520 });

    const lavaTiles = [...board.tiles.values()].filter(t => t.material === 'lava' && !t.heart);
    const lavaCentre = lavaTiles.reduce((v, t) => { const w = F.hexWorld(t.q, t.r); v.x += w.x / lavaTiles.length; v.z += w.z / lavaTiles.length; return v; }, new THREE.Vector3(0, 0.8, 0));

    // Lightning storm (the flicker in the music around 0:14): strikes with
    // weaker re-strikes, a faint fast shimmer through the tremolo. Deterministic.
    const LN = cfg.lightning || null;
    const skyFlash = new THREE.Color().fromArray((LN && LN.color) || [0.72, 0.82, 1]);
    function lightningAt(t) {
        if (!LN) return 0;
        let L = 0;
        for (const [atS, amp] of LN.strikes || []) {
            const age = t - atS * 1000;
            if (age < 0 || age > 800) continue;
            let v = Math.exp(-age / 70);
            for (let k = 1; k <= 3; k++) {   // re-strikes 60..420 ms later, each weaker
                const d = 60 + 120 * k * (0.5 + F.hash2(k, Math.round(atS * 100)));
                const a2 = age - d;
                if (a2 >= 0) v = Math.max(v, (0.8 - 0.2 * k) * Math.exp(-a2 / 60));
            }
            L = Math.max(L, amp * v);
        }
        if (LN.tremolo && t >= LN.tremolo[0] * 1000 && t < LN.tremolo[1] * 1000) {
            const ph = (t / 1000) * (LN.tremoloHz || 20) * Math.PI * 2;
            L = Math.max(L, (LN.tremoloAmp || 0.12) * (0.5 + 0.5 * Math.sin(ph)) * (0.6 + 0.4 * F.hash2(Math.floor(t / 50), 9)));
        }
        return Math.min(1, L);
    }

    function storyAt(t) {
        const tSec = t / 1000;
        const look = lookAt(cfg.look, tSec);
        const lightning = lightningAt(t);
        if (lightning > 0) { look.hemi += 0.2 * lightning; look.rim += 1.0 * lightning; look.key += 0.25 * lightning; }
        const eruptClock = t >= A.break ? F.rampTime(t - A.break, cfg.eruption.speedRamp) : -1;
        const s = { acts: A, look, eruptClock, dropFor, lightning };
        s.musicAmp = overall.envelopeAt(t);
        s.drumPulse = F.beatPulse(drums.beats, t, 180, A.heartDrop, A.end);
        const str = strings.envelopeAt(t);
        if (t < A.heartDrop) { const ramp = t / A.heartDrop; s.voidGlow = X.voidGlowMax * (0.15 + 0.55 * ramp + 0.3 * str * ramp); }
        else s.voidGlow = t < A.heartDrop + 6000 ? X.voidGlowMax * 0.6 * (1 - (t - A.heartDrop) / 6000) : 0;
        s.mountainHeart = t < A.heartDrop ? 0 : t < A.familiarDone ? 0.12 : 0.12 + 0.88 * F.smooth(A.familiarDone, A.familiarDone + 1500, t);
        if (t >= A.breath && t < A.break) s.mountainHeart *= 0.55 + 0.45 * (1 - (t - A.breath) / (A.break - A.breath));
        s.sideHearts = F.smooth(allLanded, allLanded + 1200, t);
        s.matGlow = F.smooth(A.familiarDone - 2000, A.familiarDone + 3000, t) * (t >= A.breath && t < A.break ? 0.45 : 1);
        s.landedAmt = tile => {
            const d = dropFor.get(tile.coord);
            return d.kind === 'drop' ? (t >= d.landAt ? 1 : 0) : (eruptClock >= d.landAt - A.break ? 1 : 0);
        };
        if (t >= A.unrest && t < A.breath) {
            const p = (t - A.unrest) / (A.breath - A.unrest);
            s.crackProgress = p; s.crackBright = X.crackBrightnessUnrest * Math.min(1, 0.25 + p);
            s.tremor = p * 0.6;
        } else if (t >= A.breath && t < A.break) {
            const p = (t - A.breath) / (A.break - A.breath);
            s.crackProgress = 1;
            s.crackBright = X.crackBrightnessUnrest + (X.crackBrightnessBreath - X.crackBrightnessUnrest) * p;
            const toBreak = A.break - t;
            s.tremor = Math.max(0.6 * (1 - p * 1.5), 0) + (toBreak < 2000 ? 1 - toBreak / 2000 : 0);
        } else { s.crackProgress = 0; s.crackBright = 0; s.tremor = 0; }
        if (t >= A.break && t < A.break + X.shockwaveMs) {
            const p = (t - A.break) / X.shockwaveMs;
            s.shockR = 38 * (1 - Math.pow(1 - p, 3)); s.shockA = Math.pow(1 - p, 1.5) * 1.3;
        } else { s.shockR = 0; s.shockA = 0; }
        if (t >= A.break && t < A.break + X.breakFlashMs) {
            const p = (t - A.break) / X.breakFlashMs;
            s.flash = 0.6 * (p < 0.08 ? p / 0.08 : Math.pow((1 - p) / 0.92, 2));
        } else s.flash = 0;
        s.flashCol = null;
        // Capture sequence: colours drain away before the end; a side-heart
        // capture washes the frame in the team's colour for a moment.
        s.drain = capture ? 1 - F.smooth(capture.drainStartMs, capture.drainStartMs + capture.drainMs, t) : 1;
        if (capture) {
            for (const e of capture.heartEvents) {
                const age = t - e.at;
                if (age >= 0 && age < 900) {
                    const p = age / 900;
                    const k = cfg.capture.heartMoment.flash * (p < 0.1 ? p / 0.1 : Math.pow((1 - p) / 0.9, 2)) * s.drain;
                    if (k > s.flash) { s.flash = k; s.flashCol = window.CineCapturePlan.hexToRgb(e.color); }
                }
            }
        }
        if (lightning > 0) {
            const k = (LN.flash || 0.1) * lightning;
            if (k > s.flash) { s.flash = k; s.flashCol = LN.color || [0.72, 0.82, 1]; }
        }
        s.beatFor = tile => Math.min(1.2, F.beatPulse(ringPulses[tile.ring], t, X.beatDecayMs));
        s.ghostGrid = 0.55 * F.smooth(1500, 16000, t) * (0.65 + 0.35 * str) * (1 - F.smooth(A.heartDrop, A.heartDrop + 9000, t));
        s.ghostReach = 0.4 + 6.4 * F.smooth(2500, 30000, t);
        const act = (a, b) => t >= a && t < b;
        // The void's smoke thins away as the heart approaches (before the cut to
        // the slam, not at it); the slam then stirs up a lighter haze.
        const voidFog = 0.13 - 0.105 * F.smooth(A.heartDrop - 5000, A.heartDrop - 800, t) + 0.05 * F.smooth(A.heartDrop + 300, A.heartDrop + 4000, t);
        s.fogSheet = t < A.breath ? voidFog : act(A.breath, A.break) ? 0.11 : t >= A.settle ? 0.07 - 0.05 * F.smooth(A.settle, A.end - 6000, t) : 0.075;
        s.shafts = act(0, A.heartDrop) ? 0.05 + 0.05 * str : act(A.familiarDone, A.unrest) ? 0.09 : act(A.unrest, A.breath) ? 0.05 : act(A.breath, A.break) ? 0.025 : act(A.break, A.settle) ? 0.1 : 0.04;
        s.moteAmt = t >= A.settle ? 1 - F.smooth(A.settle + 5000, A.end - 4000, t) : 1;
        s.dustLight = Math.min(1, 0.25 + look.key / 2.2);
        s.ambientLift = look.hemi;
        let sp = 0, sr = 0;
        for (const im of impacts) {
            if (t < im.at || t > im.at + im.durationMs) continue;
            const k = Math.pow(1 - (t - im.at) / im.durationMs, 2) * im.amp;
            sp += im.pos * k; sr += im.rot * k;
        }
        s.shake = { pos: sp, rot: sr };
        return s;
    }

    const proj = new THREE.Vector3();
    const heartPos = new THREE.Vector3();
    let curFocus = 10, curAp = 1, curPose = null;

    function applyTime(t) {
        const tSec = t / 1000;
        const s = storyAt(t);
        applyLook(stage, s.look, tSec, cfg);
        // Lightning brightens the sky (background and fog colour) for the flash.
        stage.scene.background.copy(stage.fogColor).lerp(skyFlash, 0.1 * (s.lightning || 0));
        stage.scene.fog.color.copy(stage.scene.background);
        board.update(t, s);
        const { pose, shot } = F.poseAt(shots, t);
        curPose = pose;
        const res = cam.apply(pose, t, shot.drift, s.shake);
        const scale = (H * post.ss) / (2 * Math.tan(THREE.MathUtils.degToRad(stage.camera.fov) / 2));
        fx.update(t, s, stage.camera, scale, s.look.fog);
        const mh = [...board.tiles.values()].find(x => x.heart === 'mountain');
        if (mh.mesh.visible) board.worldTop(mh.coord, heartPos); else heartPos.set(0, board.top, 0);
        const glows = [{ pos: heartPos.clone().setY(heartPos.y + 0.6), color: X.heartColor, amt: Math.max(s.mountainHeart, s.voidGlow) * 1.1 }];
        for (const h of fx.hearts) if (h.tile.heart === 'side' && s.sideHearts > 0) glows.push({ pos: h.light.position, color: h.curColor || X.sideHeartColor, amt: s.sideHearts * 0.7 * (1 + (h.boost || 0)) });
        if (s.flash > 0) glows.push({ pos: new THREE.Vector3(0, 1.5, 0), color: s.flashCol || [1, 0.8, 0.6], amt: s.flash * 4 });
        if (lavaTiles.length) glows.push({ pos: lavaCentre, color: X.materials.lava.color, amt: 0.25 * s.matGlow * (lavaTiles.some(l => l.mesh.visible) ? 1 : 0) });
        atmos.update(t, s, stage.camera, glows.slice(0, 8));
        curFocus = res.focus;
        curAp = pose.ap;
        post.setLens({
            focus: curFocus,
            aperture: cfg.post.aperture * curAp,
            bloom: s.look.bloom + 0.3 * s.musicAmp + 0.8 * s.flash
        });

        // Lens flare from the mountain heart (on screen and in front only).
        proj.copy(heartPos).setY(heartPos.y + 0.5).project(stage.camera);
        const onScreen = proj.z < 1 && Math.abs(proj.x) < 1.15 && Math.abs(proj.y) < 1.15;
        let flare = 0;
        flare += F.window01(t, A.familiarDone - 200, A.familiarDone + 6000, 400, 4500) * 0.9;
        flare += F.window01(t, 264000, A.settle + 2500, 1500, 2500) * 1.0;
        flare += s.mountainHeart * 0.18 * (0.5 + s.musicAmp);
        flare += s.voidGlow * 0.35;
        s.flare = onScreen ? flare * cfg.post.flareStrength : 0;
        s.flarePos = new THREE.Vector2(proj.x * 0.5 + 0.5, proj.y * 0.5 + 0.5);
        return s;
    }

    function frame(tMs, sub = 1, toBuffer = false) {
        sub = Math.max(1, Math.round(sub));
        const shutter = FRAME_MS * 0.5;
        const here = F.shotIndexAt(shots, tMs);
        post.beginFrame();
        let s = null;
        for (let k = 0; k < sub; k++) {
            let tk = sub === 1 ? tMs : tMs - shutter * (sub - 1 - k) / (sub - 1);
            if (F.shotIndexAt(shots, tk) !== here) tk = Math.max(tk, shots[here].t); // never blur across a cut
            s = applyTime(Math.max(0, tk));
            post.addSubframe(1 / sub);
        }
        const fade = Math.min(1, tMs / 2000);
        post.endFrame({
            warmth: s.look.warmth, frame: Math.round(tMs / FRAME_MS), bars: s.look.bars,
            flash: s.flash, flashCol: s.flashCol, fade, flare: s.flare, flarePos: s.flarePos
        }, toBuffer);
        return { shot: shots[here].name, focus: curFocus };
    }
    const frameTo = (tMs, sub = 1) => frame(tMs, sub, true);
    const present = () => post.present();

    window.FILM = { frame, frameTo, present, shots, plan, capture, cfg, durationMs: A.end, debug: { stage, board, fx, atmos, post, storyAt } };
    Object.assign(window.CINEMATIC.render, {
        armed: true, durationMs: A.end, script: 'film',
        nameWindows: cfg.nameWindows.map(w => ({ startMs: w.startMs, endMs: w.endMs }))
    });

    if (params.get('render') !== '1') setupScrubber(frame, shots, A.end, capture);
    else frame(Number(params.get('t') || 0) * 1000);
}

function setupScrubber(frame, shots, endMs, capture) {
    const ui = document.getElementById('ui');
    ui.hidden = false;
    const range = document.getElementById('time');
    const label = document.getElementById('label');
    const speedEl = document.getElementById('speed');
    range.max = String(endMs / 1000);
    const start = Number(params.get('t') || 0);
    range.value = String(start);
    if (speedEl && params.get('speed')) speedEl.value = params.get('speed');
    const speed = () => Number(speedEl && speedEl.value) || 1;
    let playing = false, last = 0;
    const draw = () => {
        const t = Number(range.value) * 1000;
        const info = frame(t, 1);
        label.textContent = `${(t / 1000).toFixed(2)} s  ·  ${info.shot}`;
    };
    range.addEventListener('input', draw);
    document.getElementById('play').addEventListener('click', () => { playing = !playing; last = performance.now(); if (playing) tick(); });
    function tick() {
        if (!playing) return;
        const now = performance.now();
        range.value = String(Math.min(endMs / 1000, Number(range.value) + (now - last) / 1000 * speed()));
        last = now;
        draw();
        requestAnimationFrame(tick);
    }
    document.getElementById('shots').innerHTML = shots.map(s => `<button data-t="${s.t / 1000}">${s.name}</button>`).join('');
    document.getElementById('shots').addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        range.value = b.dataset.t; draw();
    });
    const turnsEl = document.getElementById('turns');
    if (turnsEl && capture) {
        const hearts = new Set(capture.heartEvents.map(h => h.at));
        turnsEl.innerHTML = capture.turns.map((t, i) => `<button data-t="${t / 1000 - 0.3}">${hearts.has(t) ? '♥ ' : ''}turn ${i + 1}</button>`).join('')
            + `<button data-t="${capture.drainStartMs / 1000 - 0.5}">drain</button>`;
        turnsEl.addEventListener('click', e => {
            const b = e.target.closest('button'); if (!b) return;
            range.value = b.dataset.t; draw();
        });
    }
    draw();
}

boot().catch(e => {
    console.error(e);
    window.CINEMATIC.render.error = String((e && e.stack) || e);
    const el = document.getElementById('err');
    if (el) { el.hidden = false; el.textContent = String((e && e.stack) || e); }
});
