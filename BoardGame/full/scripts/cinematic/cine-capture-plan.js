// BoardGame/full/scripts/cinematic/cine-capture-plan.js
// The film's capture sequence as pure data: five teams start at five corners
// of the old board and take one adjacent hex per turn, inward before the
// eruption, outward after it, two of them reaching a side heart on a given
// turn. Nothing is random (a hash breaks ties) and no hex ever changes hands,
// so every frame of the film can be derived from song time alone.
// No DOM. Dual export: window.CineCapturePlan in the page, module.exports in node.
//
// cfg.capture (full/data/cinematic-scene-film.json):
//   teams:   [{ id, color: '#rrggbb', start: 'q5r0' }]   five corners of ring 5
//   turns:   [seconds...]  one capture per team per turn (snapped to a drum beat)
//   snapMs:  how far a turn may move to meet a beat
//   hearts:  [{ team, turn, heart: 'q6r-3' }]  turn index (0-based) of a side-heart capture
//   roomBias: how much a room is preferred over a plain hex (score units)
//   drainStartMs, drainMs: when and how fast every colour leaves the board
(function (root) {
    'use strict';

    const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

    function ringOf(q, r) { return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)); }
    function dist(a, b) { return ringOf(a.q - b.q, a.r - b.r); }
    function key(q, r) { return `q${q}r${r}`; }
    function parse(s) {
        const m = /^q(-?\d+)r(-?\d+)$/.exec(String(s));
        if (!m) throw new Error(`[CineCapturePlan] bad coord "${s}"`);
        return { q: Number(m[1]), r: Number(m[2]) };
    }
    function hash2(a, b) {
        let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }
    function snapToBeat(t, beats, maxMs) {
        let best = t, bestD = Infinity;
        for (const b of beats || []) {
            const d = Math.abs(b - t);
            if (d < bestD) { bestD = d; best = b; }
        }
        return bestD <= maxMs ? best : t;
    }

    /**
     * @param {object} cap        cfg.capture
     * @param {Array<[q,r]>} coords  every hex of the board
     * @param {number[]} beats    drum beat times (ms)
     * @param {object} env        { breakMs, radius, sideHearts: string[], rooms: string[] }
     * @returns {{ turns:number[], captures: Map<string,{team,at,turn,heart,room,q,r}>,
     *            heartEvents: Array<{coord,team,at,color}>, teams, drainStartMs, drainMs }}
     */
    function planCaptures(cap, coords, beats, env) {
        if (!cap || !Array.isArray(cap.teams) || !cap.teams.length) throw new Error('[CineCapturePlan] capture.teams missing');
        const radius = env.radius;
        const onBoard = new Set(coords.map(([q, r]) => key(q, r)));
        const rooms = new Set(env.rooms || []);
        const sideHearts = new Set(env.sideHearts || []);
        const turns = (cap.turns || []).map(s => snapToBeat(Math.round(s * 1000), beats, cap.snapMs || 350));
        for (let i = 1; i < turns.length; i++) if (turns[i] <= turns[i - 1]) throw new Error(`[CineCapturePlan] turns must increase (turn ${i})`);
        const heartPlan = new Map(); // team id -> { turn, heart }
        for (const h of cap.hearts || []) {
            if (!sideHearts.has(h.heart)) throw new Error(`[CineCapturePlan] ${h.heart} is not a side heart`);
            heartPlan.set(h.team, h);
        }

        const captures = new Map();
        const teams = cap.teams.map(t => ({ ...t, hexes: [] }));
        const own = (coord, team, at, turn) => {
            const { q, r } = parse(coord);
            captures.set(coord, { coord, q, r, team: team.id, at, turn, heart: sideHearts.has(coord), room: rooms.has(coord) });
            team.hexes.push(coord);
        };
        // Turn -1: the starting corners are held from the first turn minus one beat.
        const t0 = turns.length ? Math.max(0, turns[0] - 2400) : 0;
        teams.forEach(team => {
            const { q, r } = parse(team.start);
            if (ringOf(q, r) !== radius - 2) throw new Error(`[CineCapturePlan] ${team.start} is not a corner of the old board`);
            own(team.start, team, t0, -1);
        });

        const heartEvents = [];
        turns.forEach((at, turnIdx) => {
            const maxRing = at < env.breakMs ? radius - 2 : radius; // old board until the eruption
            teams.forEach((team, ti) => {
                const hp = heartPlan.get(team.id);
                const heartDone = hp && captures.has(hp.heart);
                const heart = hp && !heartDone ? parse(hp.heart) : null;
                let best = null, bestScore = Infinity;
                for (const coord of team.hexes) {
                    const c = parse(coord);
                    for (const [dq, dr] of DIRS) {
                        const q = c.q + dq, r = c.r + dr, k = key(q, r);
                        if (!onBoard.has(k) || captures.has(k) || k === 'q0r0') continue;
                        const ring = ringOf(q, r);
                        if (ring > maxRing) continue;
                        // A side heart is taken only by its planned team on its planned turn.
                        if (sideHearts.has(k) && !(hp && hp.heart === k && hp.turn === turnIdx)) continue;
                        const jitter = hash2(q * 131 + ti, r * 71 + turnIdx);
                        let score;
                        if (hp && hp.heart === k && hp.turn === turnIdx) score = -1000;
                        else if (heart && at >= env.breakMs) score = dist({ q, r }, heart) * 2 + jitter * 0.5;   // steer to the heart
                        else if (at < env.breakMs) score = ring + jitter * 0.9;                                   // inward
                        else score = -ring + jitter * 0.9;                                                         // outward
                        if (rooms.has(k)) score -= cap.roomBias || 0;
                        if (score < bestScore) { bestScore = score; best = k; }
                    }
                }
                if (hp && hp.turn === turnIdx && best !== hp.heart) {
                    throw new Error(`[CineCapturePlan] team ${team.id} cannot reach ${hp.heart} on turn ${turnIdx} (${at} ms)`);
                }
                if (!best) return; // boxed in: this team sits the turn out
                own(best, team, at, turnIdx);
                if (sideHearts.has(best)) heartEvents.push({ coord: best, team: team.id, at, color: team.color });
            });
        });

        return {
            turns, captures, heartEvents, teams: teams.map(({ hexes, ...t }) => t),
            drainStartMs: cap.drainStartMs, drainMs: cap.drainMs
        };
    }

    /**
     * Border edges of every captured tile: edge k (0..5, DIRS order) is drawn
     * from `on` until `off` (Infinity = until the drain). An edge exists while
     * the neighbour across it is not held by the same team.
     * @returns {Map<string, Array<{k:number, on:number, off:number}>>}
     */
    function borderEdges(captures) {
        const out = new Map();
        for (const c of captures.values()) {
            const edges = [];
            DIRS.forEach(([dq, dr], k) => {
                const n = captures.get(key(c.q + dq, c.r + dr));
                if (!n || n.team !== c.team) { edges.push({ k, on: c.at, off: Infinity }); return; }
                if (n.at > c.at) edges.push({ k, on: c.at, off: n.at });
                // n.at <= c.at: the neighbour was ours already, no edge between them
            });
            out.set(c.coord, edges);
        }
        return out;
    }

    function hexToRgb(hex) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
        if (!m) return [0.6, 0.6, 0.6];
        return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255);
    }

    const CineCapturePlan = { DIRS, ringOf, dist, key, parse, hash2, planCaptures, borderEdges, hexToRgb };
    if (typeof module !== 'undefined' && module.exports) module.exports = CineCapturePlan;
    if (root) root.CineCapturePlan = CineCapturePlan;
})(typeof window !== 'undefined' ? window : null);
