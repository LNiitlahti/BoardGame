/**
 * Hex Slicer core - geometry for cutting board artwork into per-hex tiles.
 * Used by tools/hex-tile-slicer.html; the same maths lives in Python in
 * dev/tools/hex-slicer/geometry.py (keep the two in step - both have tests).
 *
 * How the live board draws a hex (board-module.js + board-renderer.js):
 *   - hexes are laid out FLAT-TOP in a "native" frame: size 32 px, centre of
 *     (q, r) at (48 q, 32*sqrt(3) * (r + q/2));
 *   - the whole board is then turned +30 deg, so on screen (and in the
 *     artwork) hexes are POINTY-TOP;
 *   - the art sits on a 62x54 native px box (66x58 minus a 2 px inset),
 *     clipped to a flat-top hexagon, with background-size: cover.
 * A tile is the artwork around the hex's on-screen centre, turned -30 deg
 * back into the native frame, covering 62x54 native px.
 *
 * A calibration says where the board sits in the source image:
 *   { cx, cy, scale }  - board centre in source px, source px per native px.
 *
 * Dual-export (window.HexSlicerCore / module.exports) like board-layouts.js.
 */
(function (root) {
    'use strict';

    const HEX_SIZE = 32;
    const ROTATION_DEG = 30;
    const ART_W = 62;
    const ART_H = 54;
    const SQRT3 = Math.sqrt(3);
    const HEX_ASPECT = SQRT3 / 2; // width / height of a pointy-top hex picture

    // Glow-material suggestion (see suggestMaterial). Same rules as
    // MATERIAL_RULES in dev/tools/hex-slicer/slice_board.py.
    const MATERIAL_RULES = {
        lava: { share: 0.04, hues: [[0, 40], [345, 360]], sat: 150, val: 120 },
        water: { share: 0.12, hues: [[165, 215]], sat: 90, val: 80 },
        magic: { share: 0.08, hues: [[245, 320]], sat: 60, val: 60 }
    };

    function coordinates(radius) {
        const out = [];
        for (let q = -radius; q <= radius; q++) {
            for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) {
                out.push([q, r]);
            }
        }
        return out;
    }

    function rotate(x, y, degrees) {
        const a = degrees * Math.PI / 180;
        return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    }

    function nativeCenter(q, r) {
        return [HEX_SIZE * 1.5 * q, HEX_SIZE * SQRT3 * (r + q / 2)];
    }

    /** Hex centre as drawn on screen (after the +30 deg turn), native px from the board centre. */
    function screenOffset(q, r) {
        const [x, y] = nativeCenter(q, r);
        return rotate(x, y, ROTATION_DEG);
    }

    function sourceCenter(q, r, cal) {
        const [sx, sy] = screenOffset(q, r);
        return [cal.cx + cal.scale * sx, cal.cy + cal.scale * sy];
    }

    /**
     * Affine map tile px -> source px, as {a, b, c, d, e, f}:
     *   srcX = a*u + b*v + c,  srcY = d*u + e*v + f
     */
    function tileAffine(q, r, cal, outW, outH) {
        const [px, py] = sourceCenter(q, r, cal);
        const k = cal.scale;
        const rad = ROTATION_DEG * Math.PI / 180;
        const cos = Math.cos(rad), sin = Math.sin(rad);
        const sx = ART_W / outW, sy = ART_H / outH;
        const a = k * cos * sx, b = -k * sin * sy;
        const d = k * sin * sx, e = k * cos * sy;
        return { a, b, c: px - a * outW / 2 - b * outH / 2, d, e, f: py - d * outW / 2 - e * outH / 2 };
    }

    /** Canvas setTransform() arguments that draw the source into a tile (inverse of tileAffine). */
    function tileCanvasTransform(q, r, cal, outW, outH) {
        const { a, b, c, d, e, f } = tileAffine(q, r, cal, outW, outH);
        const det = a * e - b * d;
        const ia = e / det, ib = -b / det, id = -d / det, ie = a / det;
        // canvas: x' = A x + C y + E ; y' = B x + D y + F
        return [ia, id, ib, ie, -(ia * c + ib * f), -(id * c + ie * f)];
    }

    /** Source-px bounding box a tile reads from (for drawing only that part). */
    function tileSourceRect(q, r, cal, outW, outH) {
        const m = tileAffine(q, r, cal, outW, outH);
        const pts = [[0, 0], [outW, 0], [0, outH], [outW, outH]].map(([u, v]) =>
            [m.a * u + m.b * v + m.c, m.d * u + m.e * v + m.f]);
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        const x = Math.floor(Math.min(...xs)) - 2, y = Math.floor(Math.min(...ys)) - 2;
        return { x, y, w: Math.ceil(Math.max(...xs)) + 2 - x, h: Math.ceil(Math.max(...ys)) + 2 - y };
    }

    /** Pointy-top hexagon (how a hex looks in the artwork) around (cx, cy). */
    function screenHexagon(cx, cy, size) {
        const pts = [];
        for (let i = 0; i < 6; i++) {
            const a = (60 * i - 90) * Math.PI / 180;
            pts.push([cx + size * Math.cos(a), cy + size * Math.sin(a)]);
        }
        return pts;
    }

    /** The flat-top clip polygon the game applies to a tile, in tile px. */
    function artHexagon(w, h) {
        return [[0.25 * w, 0], [0.75 * w, 0], [w, 0.5 * h], [0.75 * w, h], [0.25 * w, h], [0, 0.5 * h]];
    }

    /** (q, r) whose screen centre is nearest the offset (native px from the board centre). */
    function nearestHex(dx, dy) {
        const [nx, ny] = rotate(dx, dy, -ROTATION_DEG);
        const qf = (2 / 3 * nx) / HEX_SIZE;
        const rf = (-1 / 3 * nx + SQRT3 / 3 * ny) / HEX_SIZE;
        const sf = -qf - rf;
        let q = Math.round(qf), r = Math.round(rf);
        const s = Math.round(sf);
        const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s - sf);
        if (dq > dr && dq > ds) q = -r - s;
        else if (dr > ds) r = -q - s;
        return [q + 0, r + 0]; // + 0 turns -0 into 0
    }

    /**
     * Least-squares board centre + scale from hex centres found in the source.
     * @returns {{cal, matches: Array<[q, r, x, y]>, rms: number}}
     */
    function fitCalibration(centers, guess) {
        let cal = { ...guess };
        let matches = [];
        for (let iter = 0; iter < 5; iter++) {
            matches = centers.map(([x, y]) => {
                const [q, r] = nearestHex((x - cal.cx) / cal.scale, (y - cal.cy) / cal.scale);
                return [q, r, x, y];
            });
            const n = matches.length;
            let sO2 = 0, sOx = 0, sOy = 0, sX = 0, sY = 0, sXO = 0;
            for (const [q, r, x, y] of matches) {
                const [ox, oy] = screenOffset(q, r);
                sO2 += ox * ox + oy * oy; sOx += ox; sOy += oy;
                sX += x; sY += y; sXO += x * ox + y * oy;
            }
            const k = (n * sXO - sX * sOx - sY * sOy) / (n * sO2 - sOx * sOx - sOy * sOy);
            const next = { cx: (sX - k * sOx) / n, cy: (sY - k * sOy) / n, scale: k };
            const done = ['cx', 'cy', 'scale'].every(key => Math.abs(next[key] - cal[key]) < 1e-9);
            cal = next;
            if (done) break;
        }
        let err2 = 0;
        for (const [q, r, x, y] of matches) {
            const [px, py] = sourceCenter(q, r, cal);
            err2 += (px - x) ** 2 + (py - y) ** 2;
        }
        return { cal, matches, rms: Math.sqrt(err2 / Math.max(1, matches.length)) };
    }

    /**
     * Calibrate from the pictures placed on a PDF page: exports from
     * Inkscape/cairo place each standalone hex as its own picture.
     * @param {Array<{x0,y0,x1,y1}>} boxes - picture bounding boxes, source px
     * @returns {{cal, matches, rms}|null}
     */
    function autoCalibrate(boxes, width, height) {
        let singles = boxes
            .map(b => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0 }))
            .filter(b => b.h > 0 && Math.abs(b.w / b.h - HEX_ASPECT) < 0.02);
        if (singles.length < 6) return null;
        const hs = singles.map(b => b.h).sort((a, b) => a - b);
        const medianH = hs[Math.floor(hs.length / 2)];
        singles = singles.filter(b => Math.abs(b.h / medianH - 1) < 0.06);
        const centers = singles.map(b => [b.x, b.y]);
        let fit = fitCalibration(centers, { cx: width / 2, cy: height / 2, scale: medianH / (2 * HEX_SIZE) });
        // Drop stragglers (a picture with a glow or bleed that isn't centred) and refit.
        const keep = fit.matches
            .filter(([q, r, x, y]) => {
                const [px, py] = sourceCenter(q, r, fit.cal);
                return Math.hypot(px - x, py - y) < Math.max(2, 3 * fit.rms);
            })
            .map(([, , x, y]) => [x, y]);
        if (keep.length >= 6 && keep.length < centers.length) fit = fitCalibration(keep, fit.cal);
        return fit;
    }

    /**
     * Starting guess for an image with no other clue: the board centred and
     * sized the way the blank template draws it (exact for a template).
     */
    function templateCalibration(radius, width) {
        const maxX = Math.max(...coordinates(radius).map(([q, r]) => Math.abs(screenOffset(q, r)[0])));
        return { scale: width / (2 * (maxX + 2 * HEX_SIZE)) };
    }

    /** Template image size for a board drawn at `scale` (see templateCalibration). */
    function templateSize(radius, scale) {
        const offs = coordinates(radius).map(([q, r]) => screenOffset(q, r));
        const maxX = Math.max(...offs.map(o => Math.abs(o[0])));
        const maxY = Math.max(...offs.map(o => Math.abs(o[1])));
        return {
            width: Math.floor(2 * scale * (maxX + 2 * HEX_SIZE)),
            height: Math.floor(2 * scale * (maxY + 2 * HEX_SIZE))
        };
    }

    /** RGB 0-255 -> [hueDegrees, sat 0-255, val 0-255], like Pillow's HSV mode. */
    function rgbToHsv(r, g, b) {
        const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
        let h = 0;
        if (d > 0) {
            if (max === r) h = ((g - b) / d) % 6;
            else if (max === g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h *= 60;
            if (h < 0) h += 360;
        }
        return [h, max === 0 ? 0 : (d / max) * 255, max];
    }

    /**
     * 'lava' | 'water' | 'magic' | null from a tile's glowing pixels.
     * @param {Uint8ClampedArray} rgba - ImageData.data of a small copy of the tile
     */
    function suggestMaterial(rgba) {
        const n = rgba.length / 4;
        const counts = { lava: 0, water: 0, magic: 0 };
        for (let i = 0; i < rgba.length; i += 4) {
            const [deg, sat, val] = rgbToHsv(rgba[i], rgba[i + 1], rgba[i + 2]);
            for (const name of Object.keys(MATERIAL_RULES)) {
                const rule = MATERIAL_RULES[name];
                if (sat >= rule.sat && val >= rule.val && rule.hues.some(([lo, hi]) => deg >= lo && deg < hi)) {
                    counts[name]++;
                    break;
                }
            }
        }
        let best = null, bestShare = 0;
        for (const name of Object.keys(counts)) {
            const share = counts[name] / n / MATERIAL_RULES[name].share;
            if (share > bestShare) { best = name; bestShare = share; }
        }
        return bestShare >= 1 ? best : null;
    }

    /**
     * Bounding boxes (in viewport px) of every picture a pdf.js page paints.
     * @param {{fnArray, argsArray}} opList - page.getOperatorList()
     * @param {Object} OPS - pdfjsLib.OPS
     * @param {number[]} viewportTransform - viewport.transform
     */
    function pdfImageBoxes(opList, OPS, viewportTransform) {
        const mul = (m, n) => [
            m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
            m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
            m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
        ];
        let ctm = [1, 0, 0, 1, 0, 0];
        const stack = [];
        const boxes = [];
        const paint = () => {
            const m = mul(viewportTransform, ctm);
            const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) =>
                [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
            const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
            boxes.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
        };
        const { fnArray, argsArray } = opList;
        for (let i = 0; i < fnArray.length; i++) {
            const fn = fnArray[i], args = argsArray[i];
            if (fn === OPS.save) stack.push(ctm);
            else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
            else if (fn === OPS.transform) ctm = mul(ctm, args);
            else if (fn === OPS.paintFormXObjectBegin) {
                stack.push(ctm);
                if (Array.isArray(args[0]) && args[0].length === 6) ctm = mul(ctm, args[0]);
            } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
            else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject ||
                     fn === OPS.paintImageMaskXObject || fn === OPS.paintJpegXObject) paint();
        }
        return boxes;
    }

    /** Starts and hearts, same rules as board-layouts.js: {coord: 'S'|'H'|'MH'}. */
    function specialHexes(radius) {
        const R = radius, k = R - 1, h = k / 2;
        const marks = { q0r0: 'MH' };
        [`q0r-${R}`, `q${R}r-${R}`, `q${R}r0`, `q0r${R}`, `q-${R}r${R}`, `q-${R}r0`].forEach(c => { marks[c] = 'S'; });
        [`q${-k}r${h}`, `q${-h}r${-h}`, `q${h}r${-k}`, `q${k}r${-h}`, `q${h}r${h}`, `q${-h}r${k}`].forEach(c => { marks[c] = 'H'; });
        return marks;
    }

    const api = {
        HEX_SIZE, ROTATION_DEG, ART_W, ART_H, MATERIAL_RULES,
        coordinates, rotate, nativeCenter, screenOffset, sourceCenter,
        tileAffine, tileCanvasTransform, tileSourceRect, screenHexagon, artHexagon,
        nearestHex, fitCalibration, autoCalibrate, templateCalibration, templateSize,
        rgbToHsv, suggestMaterial, pdfImageBoxes, specialHexes
    };
    if (typeof window !== 'undefined') window.HexSlicerCore = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : undefined);
