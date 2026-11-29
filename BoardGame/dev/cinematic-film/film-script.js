// BoardGame/dev/cinematic-film/film-script.js
// Pure, DOM-free helpers for the WebGL "film" cinematic: board geometry in
// world units, the shot list (camera poses, cuts snapped to drum beats), the
// eruption speed ramp and music-driven envelopes. Everything is a function of
// song time, so any frame can be rendered on its own (seekable, deterministic).
// Dual export: window.FilmScript in the page, module.exports for node tests.
//
// World: board on the XZ plane, y up, hex circumradius 1. Board-local axial
// coords are flat-top (like BoardModule.hexToPixel); the whole board is turned
// 30 deg clockwise as seen from above, exactly like BoardRenderer's
// `rotate(30deg)`, so a top-down camera with yaw 0 shows the dashboard view.

(function (root) {
    'use strict';

    const SQRT3 = Math.sqrt(3);
    const ROT = -Math.PI / 6; // three.js rotation.y of the board group
    const COS = Math.cos(ROT), SIN = Math.sin(ROT);

    function ringOf(q, r) { return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)); }

    /** Board-local (unrotated) centre of hex q,r. */
    function hexLocal(q, r) { return { x: 1.5 * q, z: SQRT3 * (r + q / 2) }; }

    /** World centre of hex q,r (board rotation applied). */
    function hexWorld(q, r) {
        const { x, z } = hexLocal(q, r);
        return { x: x * COS + z * SIN, z: -x * SIN + z * COS };
    }

    function parseCoord(s) {
        const m = /^q(-?\d+)r(-?\d+)$/.exec(String(s));
        if (!m) throw new Error(`[FilmScript] bad coord "${s}"`);
        return { q: Number(m[1]), r: Number(m[2]) };
    }

    /** "q3r-6" | [x, z] -> { x, z } world. */
    function resolveAt(at) {
        if (Array.isArray(at)) return { x: Number(at[0]) || 0, z: Number(at[1]) || 0 };
        const { q, r } = parseCoord(at);
        return hexWorld(q, r);
    }

    // Song-time ease curves for a shot's progress.
    const EASE = {
        linear: p => p,
        inOut: p => p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2,
        inOutCubic: p => p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2,
        in: p => p * p,
        out: p => 1 - (1 - p) * (1 - p),
        outCubic: p => 1 - Math.pow(1 - p, 3),
        outExpo: p => p >= 1 ? 1 : 1 - Math.pow(2, -10 * p),
        sine: p => -(Math.cos(Math.PI * p) - 1) / 2
    };

    const POSE_FIELDS = ['x', 'z', 'ty', 'dist', 'pitch', 'yaw', 'fov', 'roll', 'f', 'ap'];
    const POSE_DEFAULTS = { ty: 0, dist: 10, pitch: 35, yaw: 0, fov: 35, roll: 0, f: 1, ap: 1 };

    function resolveKey(k, prev) {
        const base = prev ? { ...prev } : { ...POSE_DEFAULTS, x: 0, z: 0 };
        const out = { ...base };
        if (k.at !== undefined) {
            const p = resolveAt(k.at);
            out.x = p.x; out.z = p.z;
        }
        if (k.off) { out.x += Number(k.off[0]) || 0; out.z += Number(k.off[1]) || 0; }
        for (const f of POSE_FIELDS) {
            if (f === 'x' || f === 'z') continue;
            if (typeof k[f] === 'number') out[f] = k[f];
        }
        return out;
    }

    /** Nearest beat within maxMs of t, else t. */
    function snapToBeat(t, beats, maxMs) {
        let best = t, bestD = Infinity;
        for (const b of beats || []) {
            const d = Math.abs(b - t);
            if (d < bestD) { bestD = d; best = b; }
        }
        return bestD <= maxMs ? best : t;
    }

    /**
     * Shot list from the scene config into absolute-ms shots with resolved keys.
     * Shot: { t (s), snap?, ease?, continue?, drift?, keys: [pose...] , name? }
     * Each key inherits unspecified fields from the key before it; with
     * `continue: true` the first key starts from the previous shot's last pose
     * (a move that carries on rather than a cut).
     */
    function compileShots(cfg, beats) {
        const endMs = cfg.acts.end;
        const snapMs = (cfg.camera && cfg.camera.snapMs) || 400;
        const src = (cfg.camera && cfg.camera.shots) || [];
        const shots = [];
        let lastPose = null;
        for (const s of src) {
            let t = Math.round(s.t * 1000);
            if (s.snap) t = snapToBeat(t, beats, snapMs);
            let prev = s.continue && lastPose ? lastPose : null;
            const keys = [];
            if (s.continue && lastPose) keys.push({ ...lastPose });
            for (const k of s.keys) {
                const key = resolveKey(k, prev || (keys.length ? keys[keys.length - 1] : lastPose));
                keys.push(key);
                prev = key;
            }
            lastPose = keys[keys.length - 1];
            shots.push({
                name: s.name || `shot${shots.length + 1}`,
                t, ease: s.ease || 'inOut',
                drift: typeof s.drift === 'number' ? s.drift : 0.25,
                cut: !s.continue,
                keys
            });
        }
        shots.sort((a, b) => a.t - b.t);
        shots.forEach((s, i) => { s.end = i + 1 < shots.length ? shots[i + 1].t : endMs; });
        return shots;
    }

    function validateShots(shots, acts) {
        const problems = [];
        if (!shots.length) problems.push('no shots');
        else if (shots[0].t !== 0) problems.push('first shot must start at 0');
        for (let i = 0; i < shots.length; i++) {
            const s = shots[i];
            if (s.end <= s.t) problems.push(`${s.name} has no length`);
            if (s.t > acts.end) problems.push(`${s.name} starts after the end`);
            if (!s.keys.length) problems.push(`${s.name} has no keys`);
            if (!EASE[s.ease]) problems.push(`${s.name}: unknown ease ${s.ease}`);
            for (const k of s.keys) {
                if (!(k.dist > 0)) problems.push(`${s.name}: dist must be > 0`);
                if (k.pitch < 1 || k.pitch > 90) problems.push(`${s.name}: pitch out of range`);
            }
        }
        return problems;
    }

    // Uniform Catmull-Rom through n keys at u in [0,1], ends clamped.
    function splineKeys(keys, u) {
        const n = keys.length;
        if (n === 1) return { ...keys[0] };
        const seg = Math.min(n - 2, Math.floor(u * (n - 1)));
        const t = u * (n - 1) - seg;
        const k0 = keys[Math.max(0, seg - 1)], k1 = keys[seg], k2 = keys[seg + 1], k3 = keys[Math.min(n - 1, seg + 2)];
        const out = {};
        const t2 = t * t, t3 = t2 * t;
        for (const f of POSE_FIELDS) {
            const p0 = k0[f], p1 = k1[f], p2 = k2[f], p3 = k3[f];
            // Clamped ends: no overshoot past the first/last key.
            const m1 = seg === 0 ? (p2 - p1) : (p2 - p0) / 2;
            const m2 = seg + 2 >= n ? (p2 - p1) : (p3 - p1) / 2;
            out[f] = (2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + t) * m1
                + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * m2;
        }
        return out;
    }

    function shotIndexAt(shots, t) {
        let lo = 0, hi = shots.length - 1;
        if (t <= shots[0].t) return 0;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (shots[mid].t <= t) lo = mid; else hi = mid - 1;
        }
        return lo;
    }

    /** Camera pose at song time t (ms): { pose, shot, index, p }. */
    function poseAt(shots, t) {
        const i = shotIndexAt(shots, t);
        const s = shots[i];
        const raw = Math.max(0, Math.min(1, (t - s.t) / Math.max(1, s.end - s.t)));
        const p = EASE[s.ease](raw);
        return { pose: splineKeys(s.keys, p), shot: s, index: i, p: raw };
    }

    /**
     * Eruption clock: slow for `slowMs` (at `slowFactor` speed), then faster
     * until it has caught up with real time at `catchMs`, then real time.
     * Monotonic and continuous; ramp(catchMs) === catchMs.
     */
    function rampTime(dt, ramp) {
        if (!ramp || dt <= 0) return dt;
        const { slowMs, slowFactor, catchMs } = ramp;
        if (dt <= slowMs) return dt * slowFactor;
        if (dt >= catchMs) return dt;
        const c = (catchMs - slowMs * slowFactor) / (catchMs - slowMs);
        return slowMs * slowFactor + (dt - slowMs) * c;
    }

    function lowerBound(arr, x) {
        let lo = 0, hi = arr.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; }
        return lo;
    }

    /** Sum of exponential decays of every beat at or before t (0..~1.5). */
    function beatPulse(beats, t, decayMs, from = -Infinity, to = Infinity) {
        if (!beats || !beats.length) return 0;
        let i = lowerBound(beats, t + 0.0001) - 1, sum = 0;
        for (; i >= 0; i--) {
            const b = beats[i];
            const age = t - b;
            if (age > decayMs * 5) break;
            if (b < from || b >= to) continue;
            sum += Math.exp(-age / decayMs);
        }
        return sum;
    }

    /** Last beat at or before t (or null). */
    function lastBeat(beats, t) {
        const i = lowerBound(beats || [], t + 0.0001) - 1;
        return i >= 0 ? beats[i] : null;
    }

    function mulberry32(seed) {
        return function () {
            seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    /** Smooth deterministic noise in [-1, 1] (sum of incommensurate sines). */
    function wobble(seed, tSec) {
        const a = Math.sin(tSec * 0.71 + seed * 1.3);
        const b = Math.sin(tSec * 1.37 + seed * 2.9) * 0.6;
        const c = Math.sin(tSec * 2.83 + seed * 5.1) * 0.3;
        return (a + b + c) / 1.9;
    }

    /** Hash-based value in [0,1) for an integer pair (deterministic). */
    function hash2(a, b) {
        let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
    function smooth(a, b, x) { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }

    /** Envelope that is 0 outside [a,b], rising over `inMs` and falling over `outMs`. */
    function window01(t, a, b, inMs, outMs) {
        if (t <= a || t >= b) return 0;
        return Math.min(inMs > 0 ? clamp01((t - a) / inMs) : 1, outMs > 0 ? clamp01((b - t) / outMs) : 1);
    }

    const FilmScript = {
        SQRT3, BOARD_ROT_Y: ROT, ringOf, hexLocal, hexWorld, parseCoord, resolveAt,
        EASE, POSE_FIELDS, compileShots, validateShots, splineKeys, poseAt, shotIndexAt,
        snapToBeat, rampTime, beatPulse, lastBeat, mulberry32, wobble, hash2,
        clamp01, smooth, window01
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = FilmScript;
    if (root) root.FilmScript = FilmScript;
})(typeof window !== 'undefined' ? window : null);
