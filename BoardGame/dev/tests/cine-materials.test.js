const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const CineMaterials = require('../../full/scripts/cinematic/cine-materials.js');
const BoardLayouts = require('../../shared/scripts/board-layouts.js');

const LEGACY = BoardLayouts.get(1);
const V2 = BoardLayouts.get(2);

test('materialFor: returns the explicitly assigned material (legacy map without a layout)', () => {
    const cm = new CineMaterials({ default: 'dust', boards: { legacy: { q0r0: 'magic', 'q1r-1': 'lava' } } });
    assert.strictEqual(cm.materialFor('q0r0'), 'magic');
    assert.strictEqual(cm.materialFor('q1r-1'), 'lava');
});

test('materialFor: falls back to the doc default for unassigned coords', () => {
    const cm = new CineMaterials({ default: 'dust', boards: { legacy: { q0r0: 'magic' } } });
    assert.strictEqual(cm.materialFor('q5r-5'), 'dust');
});

test('materialFor: falls back to hardcoded "dust" if doc has no default field', () => {
    const cm = new CineMaterials({ boards: { legacy: { q0r0: 'water' } } });
    assert.strictEqual(cm.materialFor('q9r9'), 'dust');
});

test('constructor: tolerates a null/undefined doc entirely (load failure path)', () => {
    const cm = new CineMaterials(null);
    assert.strictEqual(cm.materialFor('q0r0'), 'dust');
    assert.strictEqual(cm.default, 'dust');
    assert.deepStrictEqual(cm.materials, {});
});

test('constructor: tolerates a doc with no boards at all', () => {
    const cm = new CineMaterials({ default: 'water' });
    cm.setLayout(V2);
    assert.strictEqual(cm.materialFor('anything'), 'water');
});

test('setLayout: each board reads its own map; the same coord can differ', () => {
    const cm = new CineMaterials({ default: 'dust', boards: { legacy: { q0r0: 'magic' }, v2: { q0r0: 'lava', 'q7r-7': 'water' } } });
    assert.strictEqual(cm.materialFor('q0r0'), 'magic');
    cm.setLayout(V2);
    assert.strictEqual(cm.materialFor('q0r0'), 'lava');
    assert.strictEqual(cm.materialFor('q7r-7'), 'water');
    cm.setLayout(LEGACY);
    assert.strictEqual(cm.materialFor('q0r0'), 'magic');
    assert.strictEqual(cm.materialFor('q7r-7'), 'dust');
});

test('hex-materials.json: one map per layout, only valid coords and known materials', () => {
    const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '../../shared/data/hex-materials.json'), 'utf8'));
    for (const layout of [LEGACY, V2]) {
        const map = doc.boards[layout.name];
        assert.ok(map && Object.keys(map).length > 0, `${layout.name} has a map`);
        for (const [coord, material] of Object.entries(map)) {
            const m = /^q(-?\d+)r(-?\d+)$/.exec(coord);
            assert.ok(m && BoardLayouts.isValid(layout, +m[1], +m[2]), `${layout.name}: ${coord} on the board`);
            assert.ok(['lava', 'water', 'magic', 'dust'].includes(material), `${coord}: ${material}`);
        }
    }
});
