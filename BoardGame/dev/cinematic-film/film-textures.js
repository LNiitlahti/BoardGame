// BoardGame/dev/cinematic-film/film-textures.js
// Procedural, seeded canvas textures (no image files): fractal value noise for
// cloud shadows and fog sheets, soft round sprites for glows and particles.
import * as THREE from 'three';

function rng(seed) {
    return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Tileable fractal value noise in [0,1], size x size. */
export function noiseField(size, seed, octaves = 5, scale = 4) {
    const r = rng(seed);
    const out = new Float32Array(size * size);
    let amp = 1, total = 0;
    for (let o = 0; o < octaves; o++) {
        const cells = Math.max(1, Math.round(scale * Math.pow(2, o)));
        const grid = new Float32Array(cells * cells);
        for (let i = 0; i < grid.length; i++) grid[i] = r();
        for (let y = 0; y < size; y++) {
            const gy = (y / size) * cells, y0 = Math.floor(gy), fy = gy - y0;
            const sy = fy * fy * (3 - 2 * fy);
            for (let x = 0; x < size; x++) {
                const gx = (x / size) * cells, x0 = Math.floor(gx), fx = gx - x0;
                const sx = fx * fx * (3 - 2 * fx);
                const a = grid[(y0 % cells) * cells + (x0 % cells)];
                const b = grid[(y0 % cells) * cells + ((x0 + 1) % cells)];
                const c = grid[((y0 + 1) % cells) * cells + (x0 % cells)];
                const d = grid[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
                out[y * size + x] += amp * ((a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy);
            }
        }
        total += amp;
        amp *= 0.5;
    }
    for (let i = 0; i < out.length; i++) out[i] /= total;
    return out;
}

/** Grey noise texture remapped to [lo, hi] (contrast-stretched first). */
export function noiseTexture(size, seed, { lo = 0, hi = 1, octaves = 5, scale = 4, gamma = 1 } = {}) {
    const f = noiseField(size, seed, octaves, scale);
    let mn = Infinity, mx = -Infinity;
    for (const v of f) { if (v < mn) mn = v; if (v > mx) mx = v; }
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < f.length; i++) {
        let v = (f[i] - mn) / (mx - mn || 1);
        v = Math.pow(v, gamma);
        const g = Math.round(255 * (lo + (hi - lo) * v));
        img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g;
        img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
}

/** Soft radial sprite: white centre falling off to transparent. */
export function glowTexture(size = 256, power = 2.2) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = (x + 0.5) / size * 2 - 1, dy = (y + 0.5) / size * 2 - 1;
            const d = Math.min(1, Math.hypot(dx, dy));
            const a = Math.pow(1 - d, power);
            const i = (y * size + x) * 4;
            img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
            img.data[i + 3] = Math.round(255 * a);
        }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.NoColorSpace;
    return tex;
}
