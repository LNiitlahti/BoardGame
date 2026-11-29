const test = require('node:test');
const assert = require('node:assert');
const C = require('../../tools/hex-slicer-core.js');
const BoardLayouts = require('../../shared/scripts/board-layouts.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('coordinates(): same hexes and order as board-layouts.js', () => {
    for (const layout of [BoardLayouts.get(1), BoardLayouts.get(2)]) {
        assert.deepStrictEqual(C.coordinates(layout.radius), BoardLayouts.coordinates(layout));
    }
});

test('specialHexes(): starts and hearts match board-layouts.js', () => {
    for (const layout of [BoardLayouts.get(1), BoardLayouts.get(2)]) {
        const marks = C.specialHexes(layout.radius);
        assert.deepStrictEqual(Object.keys(marks).filter(c => marks[c] === 'S'), [...layout.startingLocations]);
        assert.deepStrictEqual(Object.keys(marks).filter(c => marks[c] === 'H'), [...layout.sideHeartLocations]);
        assert.strictEqual(marks[layout.mountainHeartLocation], 'MH');
    }
});

test('screenOffset(): q0r-7 ends up top-right after the +30 deg board turn', () => {
    const [x, y] = C.screenOffset(0, -7);
    assert.ok(x > 0 && y < 0);
    near(Math.atan2(y, x) * 180 / Math.PI, -60);
});

test('nearestHex() inverts screenOffset() on the whole v2 board', () => {
    for (const [q, r] of C.coordinates(7)) {
        const [x, y] = C.screenOffset(q, r);
        assert.deepStrictEqual(C.nearestHex(x - 4, y + 5), [q, r]);
    }
});

test('same numbers as the Python slicer (dev/tools/hex-slicer/geometry.py)', () => {
    const cal = { cx: 3838.7, cy: 3366.7, scale: 7.3822 };
    const m = C.tileAffine(3, -2, cal, 310, 270);
    [m.a, m.b, m.c, m.d, m.e, m.f].forEach((v, i) =>
        near(v, [1.278635, -0.73822, 4763.078983, 0.73822, 1.278635, 3434.005836][i], 1e-5));
    const [x, y] = C.sourceCenter(-7, 0, cal);
    near(x, 2406.629307, 1e-5);
    near(y, 886.2808, 1e-5);
});

test('tileCanvasTransform() is the inverse of tileAffine()', () => {
    const cal = { cx: 500, cy: 400, scale: 3.3 };
    const m = C.tileAffine(-2, 5, cal, 310, 270);
    const [A, B, Cc, D, E, F] = C.tileCanvasTransform(-2, 5, cal, 310, 270);
    for (const [u, v] of [[0, 0], [310, 0], [155, 135], [17, 250]]) {
        const sx = m.a * u + m.b * v + m.c, sy = m.d * u + m.e * v + m.f;
        near(A * sx + Cc * sy + E, u, 1e-6);
        near(B * sx + D * sy + F, v, 1e-6);
    }
});

test('tileSourceRect() covers every source point the tile reads', () => {
    const cal = { cx: 500, cy: 400, scale: 3.3 };
    const m = C.tileAffine(1, 1, cal, 62, 54);
    const rect = C.tileSourceRect(1, 1, cal, 62, 54);
    for (const [u, v] of [[0, 0], [62, 0], [0, 54], [62, 54]]) {
        const x = m.a * u + m.b * v + m.c, y = m.d * u + m.e * v + m.f;
        assert.ok(x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h);
    }
});

test('fitCalibration() recovers a known board from rough guesses', () => {
    const truth = { cx: 1234.5, cy: 987.25, scale: 7.3 };
    const centers = C.coordinates(7).filter((_, i) => i % 3 === 0).map(([q, r]) => C.sourceCenter(q, r, truth));
    const { cal, rms } = C.fitCalibration(centers, { cx: 1200, cy: 1010, scale: 6.9 });
    near(cal.cx, truth.cx); near(cal.cy, truth.cy); near(cal.scale, truth.scale);
    assert.ok(rms < 1e-6);
});

test('autoCalibrate(): uses lone hex pictures, ignores groups and a stray', () => {
    const truth = { cx: 960, cy: 800, scale: 1.75 };
    const half = { w: C.HEX_SIZE * truth.scale * Math.sqrt(3) / 2, h: C.HEX_SIZE * truth.scale };
    const boxes = C.coordinates(7).filter((_, i) => i % 4 === 0).map(([q, r]) => {
        const [x, y] = C.sourceCenter(q, r, truth);
        return { x0: x - half.w, y0: y - half.h, x1: x + half.w, y1: y + half.h };
    });
    boxes.push({ x0: 0, y0: 0, x1: 1920, y1: 1600 });          // background
    boxes.push({ x0: 100, y0: 100, x1: 400, y1: 380 });        // group of hexes
    const b = boxes[3];                                        // a glow pushed off-centre
    boxes[3] = { x0: b.x0 + 9, y0: b.y0, x1: b.x1 + 9, y1: b.y1 };
    const fit = C.autoCalibrate(boxes, 1920, 1600);
    near(fit.cal.cx, truth.cx, 1e-6); near(fit.cal.cy, truth.cy, 1e-6); near(fit.cal.scale, truth.scale, 1e-9);
});

test('autoCalibrate(): null when there are no hex pictures', () => {
    assert.strictEqual(C.autoCalibrate([{ x0: 0, y0: 0, x1: 100, y1: 100 }], 100, 100), null);
});

test('pdfImageBoxes(): follows save/restore/transform and form matrices', () => {
    const OPS = { save: 1, restore: 2, transform: 3, paintImageXObject: 4, paintFormXObjectBegin: 5,
        paintFormXObjectEnd: 6, paintInlineImageXObject: 7, paintImageMaskXObject: 8, paintJpegXObject: 9 };
    const opList = {
        fnArray: [1, 3, 4, 2, 5, 1, 3, 4, 2, 6, 4],
        argsArray: [null, [100, 0, 0, 50, 10, 20], ['img1'], null,
            [[2, 0, 0, 2, 0, 0], null], null, [10, 0, 0, 10, 5, 5], ['img2'], null, null, ['img3']]
    };
    const boxes = C.pdfImageBoxes(opList, OPS, [1, 0, 0, 1, 0, 0]);
    assert.deepStrictEqual(boxes, [
        { x0: 10, y0: 20, x1: 110, y1: 70 },
        { x0: 10, y0: 10, x1: 30, y1: 30 },
        { x0: 0, y0: 0, x1: 1, y1: 1 }
    ]);
});

test('templateSize() and templateCalibration() agree (a template re-imports exactly)', () => {
    for (const radius of [5, 7]) {
        const { width } = C.templateSize(radius, 3.75);
        near(C.templateCalibration(radius, width).scale, 3.75, 0.01);
    }
});

test('suggestMaterial(): solid colours', () => {
    const solid = (r, g, b) => { const a = new Uint8ClampedArray(4 * 100); for (let i = 0; i < a.length; i += 4) { a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255; } return a; };
    assert.strictEqual(C.suggestMaterial(solid(255, 90, 10)), 'lava');
    assert.strictEqual(C.suggestMaterial(solid(30, 190, 230)), 'water');
    assert.strictEqual(C.suggestMaterial(solid(150, 60, 220)), 'magic');
    assert.strictEqual(C.suggestMaterial(solid(120, 95, 70)), null);
});

test('rgbToHsv(): matches Pillow HSV scale', () => {
    assert.deepStrictEqual(C.rgbToHsv(255, 0, 0), [0, 255, 255]);
    assert.deepStrictEqual(C.rgbToHsv(0, 0, 0), [0, 0, 0]);
    near(C.rgbToHsv(0, 255, 255)[0], 180);
});
