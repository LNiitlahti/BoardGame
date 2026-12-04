const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const F = require('../cinematic-film/film-script.js');
const P = require('../../full/scripts/cinematic/cine-expansion-plan.js');

const ROOT = path.resolve(__dirname, '../..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'full/data/cinematic-scene-film.json'), 'utf8'));
const xcfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'full/data/cinematic-scene-expansion.json'), 'utf8'));
const drums = JSON.parse(fs.readFileSync(path.join(ROOT, 'full/data/music-cues-drums.json'), 'utf8'));
const materials = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/data/hex-materials.json'), 'utf8'));

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('film acts match the expansion script and are valid', () => {
    assert.deepStrictEqual(cfg.acts, xcfg.acts);
    assert.deepStrictEqual(P.validateActs(cfg.acts, drums.durationMs), []);
    assert.deepStrictEqual(cfg.nameWindows, xcfg.nameWindows);
});

test('shipped shot list compiles and validates', () => {
    const shots = F.compileShots(cfg, drums.beats);
    assert.deepStrictEqual(F.validateShots(shots, cfg.acts), []);
    for (let i = 1; i < shots.length; i++) assert.ok(shots[i].t > shots[i - 1].t, `${shots[i].name} after ${shots[i - 1].name}`);
    assert.strictEqual(shots[shots.length - 1].end, cfg.acts.end);
});

test('snapped cuts land on a drum beat (or stay put when none is near)', () => {
    const shots = F.compileShots(cfg, drums.beats);
    cfg.camera.shots.filter(s => s.snap).forEach(s => {
        const c = shots.find(x => x.name === s.name);
        const wanted = Math.round(s.t * 1000);
        const onBeat = drums.beats.includes(c.t);
        assert.ok(onBeat || c.t === wanted, `${s.name}`);
        assert.ok(Math.abs(c.t - wanted) <= cfg.camera.snapMs, `${s.name} moved too far`);
    });
});

test('the capture sequence shots run in story order, then the middle and the settle', () => {
    const names = F.compileShots(cfg, drums.beats).map(s => s.name);
    const order = ['war-begins', 'front-red', 'the-meeting', 'unrest-orbit', 'war-outward', 'heart-red',
        'borders-meet', 'heart-gold', 'room-walls', 'war-wide', 'the-middle', 'settle'];
    const idx = order.map(n => names.indexOf(n));
    idx.forEach((i, k) => assert.ok(i >= 0, `${order[k]} missing`));
    for (let i = 1; i < idx.length; i++) assert.ok(idx[i] > idx[i - 1], `${order[i]} out of order`);
    assert.strictEqual(names[names.length - 1], 'settle');
});

test('the heart spotlight shots sit just before the planned heart captures', () => {
    const shots = F.compileShots(cfg, drums.beats);
    const C = require('../../full/scripts/cinematic/cine-capture-plan.js');
    const coords = [];
    for (let q = -7; q <= 7; q++) for (let r = -7; r <= 7; r++) if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= 7) coords.push([q, r]);
    const plan = C.planCaptures(cfg.capture, coords, drums.beats, {
        breakMs: cfg.acts.break, radius: 7, sideHearts: ['q-6r3', 'q-3r-3', 'q3r-6', 'q6r-3', 'q3r3', 'q-3r6'], rooms: []
    });
    assert.strictEqual(plan.heartEvents.length, 2);
    for (const [shot, coord] of [['heart-red', 'q6r-3'], ['heart-gold', 'q-3r-3']]) {
        const sh = shots.find(s => s.name === shot);
        const ev = plan.heartEvents.find(e => e.coord === coord);
        assert.ok(sh && ev, shot);
        assert.ok(ev.at - sh.t > 2000 && ev.at - sh.t < 6000, `${shot} should lead the capture by 2-6 s (${ev.at - sh.t} ms)`);
    }
});

test('poseAt passes through first and last keys; a cut jumps, continue does not', () => {
    const c = { acts: { end: 10000 }, camera: { shots: [
        { name: 'a', t: 0, ease: 'linear', keys: [{ at: [0, 0], dist: 10, yaw: 0 }, { dist: 20, yaw: 90 }] },
        { name: 'b', t: 4, ease: 'linear', keys: [{ at: [5, 5], dist: 3 }] },
        { name: 'c', t: 6, continue: true, ease: 'linear', keys: [{ at: [0, 0], dist: 7 }] }
    ] } };
    const shots = F.compileShots(c, []);
    assert.ok(near(F.poseAt(shots, 0).pose.dist, 10));
    assert.ok(near(F.poseAt(shots, 3999.9).pose.dist, 20, 0.01));
    assert.ok(near(F.poseAt(shots, 4000).pose.dist, 3));          // cut
    assert.ok(near(F.poseAt(shots, 6000).pose.dist, 3));          // continue starts where b ended
    assert.ok(near(F.poseAt(shots, 10000).pose.dist, 7));
    assert.ok(near(F.poseAt(shots, 6000).pose.x, 5));
});

test('keys inherit unspecified fields from the key before', () => {
    const c = { acts: { end: 1000 }, camera: { shots: [
        { t: 0, keys: [{ at: 'q0r0', dist: 5, pitch: 20, fov: 40 }, { dist: 8 }] }] } };
    const [s] = F.compileShots(c, []);
    assert.strictEqual(s.keys[1].pitch, 20);
    assert.strictEqual(s.keys[1].fov, 40);
});

test('hexWorld turns the board 30 deg clockwise like BoardRenderer', () => {
    const w = F.hexWorld(1, 0); // local (1.5, sqrt3/2)
    const lx = 1.5, lz = Math.sqrt(3) / 2;
    const a = Math.PI / 6; // clockwise on screen with y down
    assert.ok(near(w.x, lx * Math.cos(a) - lz * Math.sin(a)));
    assert.ok(near(w.z, lx * Math.sin(a) + lz * Math.cos(a)));
    assert.ok(near(Math.hypot(F.hexWorld(7, -7).x, F.hexWorld(7, -7).z), 7 * Math.sqrt(3)));
});

test('rampTime is slow, then catches up exactly, monotonic', () => {
    const R = cfg.eruption.speedRamp;
    assert.ok(near(F.rampTime(R.slowMs, R), R.slowMs * R.slowFactor));
    assert.ok(near(F.rampTime(R.catchMs, R), R.catchMs));
    assert.ok(near(F.rampTime(R.catchMs + 500, R), R.catchMs + 500));
    let prev = -1;
    for (let t = 0; t <= R.catchMs + 100; t += 10) {
        const v = F.rampTime(t, R);
        assert.ok(v >= prev, `not monotonic at ${t}`);
        prev = v;
    }
});

test('beatPulse peaks on a beat and decays', () => {
    const beats = [1000, 2000];
    assert.ok(near(F.beatPulse(beats, 1000, 200), 1));
    assert.ok(F.beatPulse(beats, 1200, 200) < 0.4);
    assert.strictEqual(F.beatPulse(beats, 999, 200), 0);
    assert.strictEqual(F.beatPulse(beats, 2000, 200, 0, 1500) < 0.01, true);
});

test('v2 materials only use known labels on real hexes', () => {
    const v2 = materials.boards.v2;
    const known = new Set(['lava', 'water', 'magic', 'dust']);
    for (const [k, v] of Object.entries(v2)) {
        assert.ok(known.has(v), `${k}: ${v}`);
        const { q, r } = F.parseCoord(k);
        assert.ok(F.ringOf(q, r) <= 7, k);
    }
    assert.ok(Object.keys(v2).length >= 40, 'v2 draft labels present');
});
