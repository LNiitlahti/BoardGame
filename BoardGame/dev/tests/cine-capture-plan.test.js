// The film's capture sequence: adjacency only, mountain heart never taken, old
// board only before the eruption, side hearts by the planned teams on the
// planned turns, no hex changes hands, border edges, determinism.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const P = require('../../full/scripts/cinematic/cine-capture-plan.js');
const BoardLayouts = require('../../shared/scripts/board-layouts.js');
const { LOCAL_DEFAULT_ROOMS_V2 } = require('../../shared/scripts/default-rooms.js');

const ROOT = path.resolve(__dirname, '../..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'full/data/cinematic-scene-film.json'), 'utf8'));
const drums = JSON.parse(fs.readFileSync(path.join(ROOT, 'full/data/music-cues-drums.json'), 'utf8'));
const layout = BoardLayouts.get(2);
const coords = BoardLayouts.coordinates(layout);
const env = { breakMs: cfg.acts.break, radius: layout.radius, sideHearts: [...layout.sideHeartLocations], rooms: [...LOCAL_DEFAULT_ROOMS_V2] };

function plan() { return P.planCaptures(cfg.capture, coords, drums.beats, env); }

test('shipped capture plan: every turn every team takes exactly one hex adjacent to its own', () => {
    const p = plan();
    const byTurn = new Map();
    for (const c of p.captures.values()) {
        if (c.turn < 0) continue;
        byTurn.set(c.turn, (byTurn.get(c.turn) || 0) + 1);
        const own = [...p.captures.values()].filter(o => o.team === c.team && o.at < c.at);
        assert.ok(own.some(o => P.dist(o, c) === 1), `${c.coord} (team ${c.team}, turn ${c.turn}) touches no earlier hex of its team`);
    }
    p.turns.forEach((_, i) => assert.strictEqual(byTurn.get(i), cfg.capture.teams.length, `turn ${i}`));
});

test('the mountain heart is never captured and the old board holds until the eruption', () => {
    const p = plan();
    assert.ok(!p.captures.has('q0r0'));
    for (const c of p.captures.values()) {
        if (c.at < cfg.acts.break) assert.ok(P.ringOf(c.q, c.r) <= 5, `${c.coord} taken before the break`);
    }
});

test('side hearts: exactly the planned ones, by the planned teams, on the planned turns', () => {
    const p = plan();
    const hearts = [...p.captures.values()].filter(c => c.heart);
    assert.deepStrictEqual(hearts.map(h => [h.team, h.turn, h.coord]).sort(),
        cfg.capture.hearts.map(h => [h.team, h.turn, h.heart]).sort());
    assert.strictEqual(p.heartEvents.length, cfg.capture.hearts.length);
    assert.ok(p.heartEvents.every(e => e.color.startsWith('#')));
});

test('turns are snapped onto drum beats and increase', () => {
    const p = plan();
    const beats = new Set(drums.beats);
    p.turns.forEach((t, i) => {
        assert.ok(beats.has(t), `turn ${i} at ${t} is not on a beat`);
        if (i) assert.ok(t > p.turns[i - 1]);
    });
});

test('deterministic: two runs give the same captures', () => {
    const a = [...plan().captures.values()].map(c => `${c.coord}:${c.team}:${c.at}`).join(',');
    const b = [...plan().captures.values()].map(c => `${c.coord}:${c.team}:${c.at}`).join(',');
    assert.strictEqual(a, b);
});

test('borderEdges: an edge between two hexes of one team lives only until the later capture', () => {
    const captures = new Map([
        ['q0r1', { coord: 'q0r1', q: 0, r: 1, team: 1, at: 100 }],
        ['q1r0', { coord: 'q1r0', q: 1, r: 0, team: 1, at: 200 }],   // neighbour of q0r1 (dir [1,-1]), same team, later
        ['q1r1', { coord: 'q1r1', q: 1, r: 1, team: 2, at: 150 }]    // neighbour of q0r1 (dir [1,0]), other team
    ]);
    const e = P.borderEdges(captures);
    const first = e.get('q0r1');
    assert.strictEqual(first.length, 6, 'all six edges exist at some point');
    const toLater = first.find(x => x.k === 1);
    assert.deepStrictEqual(toLater, { k: 1, on: 100, off: 200 });
    const toOther = first.find(x => x.k === 0);
    assert.deepStrictEqual(toOther, { k: 0, on: 100, off: Infinity });
    const later = e.get('q1r0');
    assert.ok(!later.some(x => x.k === 4), 'the later hex has no edge back toward the earlier one');
});

test('hexToRgb parses #rrggbb and falls back to grey', () => {
    assert.deepStrictEqual(P.hexToRgb('#ff0080').map(v => Math.round(v * 255)), [255, 0, 128]);
    assert.deepStrictEqual(P.hexToRgb('red'), [0.6, 0.6, 0.6]);
});
