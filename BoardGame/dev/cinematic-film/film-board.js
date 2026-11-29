// BoardGame/dev/cinematic-film/film-board.js
// The 169 tiles as real bevelled plates: art on the top face (mipmapped,
// max anisotropy, so it stays crisp at grazing angles), the same art darkened
// on the bevel and sides. Tiles sit nearly flush so the continuous painting
// reads as one landscape. Every tile's pose/glow is a pure function of song
// time, computed in update().
import * as THREE from 'three';

const F = window.FilmScript;
const RING_STEP_IN = { 6: 5 / 6, 7: 5 / 7 };

function tileGeometry(cfg) {
    const { thickness, bevel, gap } = cfg.board;
    const R = 1 - gap - bevel;
    const shape = new THREE.Shape();
    for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const x = R * Math.cos(a), y = R * Math.sin(a);
        if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: Math.max(0.01, thickness - 2 * bevel), bevelEnabled: true,
        bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 1
    });
    geo.rotateX(-Math.PI / 2);           // shape y -> world -z, extrusion -> +y
    geo.translate(0, bevel, 0);          // bottom at y = 0, top at y = thickness
    // Planar UVs from the top view for every face: the art covers the hex's
    // bounding box (flat-top, 2 x sqrt3), image top = -z (screen up).
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    const h = Math.sqrt(3);
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i);
        uv.setXY(i, (x + 1) / 2, (h / 2 - z) / h);
    }
    uv.needsUpdate = true;
    geo.computeVertexNormals();
    // Side group shade: vertical walls nearly black, sloped bevels lighter.
    const nrm = geo.attributes.normal, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
        const ny = Math.abs(nrm.getY(i));
        const k = ny < 0.15 ? 0.09 : 0.09 + 0.91 * Math.min(1, (ny - 0.15) / 0.55);
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
}

export class FilmBoard {
    constructor(coords, textures, cfg, materialsMap, sideHearts) {
        this.cfg = cfg;
        this.group = new THREE.Group();
        this.group.rotation.y = F.BOARD_ROT_Y;
        this.tiles = new Map();
        this.top = cfg.board.thickness;
        const geo = tileGeometry(cfg);
        const sideHeartSet = new Set(sideHearts);
        for (const [q, r] of coords) {
            const coord = `q${q}r${r}`;
            const tex = textures.get(coord);
            const topMat = new THREE.MeshStandardMaterial({
                map: tex, emissiveMap: tex, emissive: 0x000000,
                roughness: cfg.board.roughness, metalness: 0.0
            });
            const sideMat = new THREE.MeshStandardMaterial({
                map: tex, color: new THREE.Color().setScalar(cfg.board.sideTint),
                emissiveMap: tex, emissive: 0x000000, roughness: 0.92, metalness: 0.0, vertexColors: true
            });
            const mesh = new THREE.Mesh(geo, [topMat, sideMat]);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            const local = F.hexLocal(q, r);
            mesh.position.set(local.x, 0, local.z);
            this.group.add(mesh);
            this.tiles.set(coord, {
                coord, q, r, ring: F.ringOf(q, r), local, mesh, topMat, sideMat,
                material: materialsMap[coord] || 'dust',
                heart: coord === 'q0r0' ? 'mountain' : (sideHeartSet.has(coord) ? 'side' : null),
                seed: F.hash2(q * 31 + 7, r * 17 + 3) * 1000
            });
        }
        this._c = new THREE.Color();
    }

    /** World position of a tile's top centre (current pose). */
    worldTop(coord, out = new THREE.Vector3()) {
        const t = this.tiles.get(coord);
        out.set(t.mesh.position.x, t.mesh.position.y + this.top, t.mesh.position.z);
        return this.group.localToWorld(out);
    }

    /**
     * @param {number} t   song ms
     * @param {object} s   story state from film-main (see storyAt)
     */
    update(t, s) {
        const cfg = this.cfg, D = cfg.drops, E = cfg.eruption, X = cfg.fx;
        const c = this._c;
        for (const tile of this.tiles.values()) {
            const d = s.dropFor.get(tile.coord);
            const m = tile.mesh;
            let x = tile.local.x, y = 0, z = tile.local.z, rx = 0, ry = 0, rz = 0, visible = true;
            let landedFor = -1; // ms since this tile landed, -1 = not yet

            if (d.kind === 'drop') {
                if (t < d.at) visible = false;
                else if (t < d.landAt) {
                    const p = (t - d.at) / d.duration;
                    const e = p * p; // ease-in: accelerate into the impact
                    y = D.heightUnits * (1 - e);
                    ry = THREE.MathUtils.degToRad(D.spinDegrees) * (1 - e);
                    rx = 0.25 * Math.sin(tile.seed) * (1 - e);
                    rz = 0.25 * Math.cos(tile.seed) * (1 - e);
                } else landedFor = t - d.landAt;
            } else { // erupt (rings 6-7) on the eruption's own ramped clock
                const tau = s.eruptClock; // ramped ms since the break (or -1 before)
                const startOff = d.at - s.acts.break;
                if (tau < startOff) visible = false;
                else if (tau < startOff + d.duration) {
                    const p = (tau - startOff) / d.duration;
                    const e = 1 - Math.pow(1 - p, 3);
                    const k = RING_STEP_IN[tile.ring] || 0.7;
                    const sx = tile.local.x * k, sz = tile.local.z * k;
                    x = sx + (tile.local.x - sx) * e;
                    z = sz + (tile.local.z - sz) * e;
                    y = -E.startDepth * (1 - e) + E.arcHeight * Math.sin(Math.PI * e);
                    ry = THREE.MathUtils.degToRad(E.spinDegrees) * (1 - e) * (tile.seed % 2 > 1 ? 1 : -1);
                    rx = 0.9 * (1 - e) * Math.sin(tile.seed * 1.7);
                    rz = 0.9 * (1 - e) * Math.cos(tile.seed * 1.3);
                } else landedFor = s.eruptClock - (startOff + d.duration);
            }

            // Small settle bounce after landing.
            if (landedFor >= 0 && landedFor < 260) y += 0.05 * Math.sin(Math.PI * landedFor / 260) * (d.kind === 'drop' ? 1 : 1.6);

            // Tremor on the old rim (Acts 4-5).
            if (s.tremor > 0 && d.kind === 'drop' && tile.ring >= 4) {
                const f = tile.ring === 5 ? 1 : X.tremorRing4Factor;
                const a = s.tremor * X.tremorMax * f;
                const ts = t / 1000;
                y += a * Math.abs(F.wobble(tile.seed, ts * 23));
                rx += a * 0.9 * F.wobble(tile.seed + 3, ts * 19);
                rz += a * 0.9 * F.wobble(tile.seed + 7, ts * 21);
            }

            m.visible = visible;
            m.position.set(x, y, z);
            m.rotation.set(rx, ry, rz);

            // Glow: material ambience + beat waves + landing flash + hearts.
            let er = 0, eg = 0, eb = 0;
            if (visible && landedFor >= 0) {
                const mat = X.materials[tile.material] || X.materials.dust;
                const on = Math.min(1, landedFor / 1200);
                const ph = Math.sin((t / mat.periodMs) * Math.PI * 2 + tile.seed);
                const amt = on * (mat.base + mat.pulse * (0.5 + 0.5 * ph)) * s.matGlow;
                er += mat.color[0] * amt; eg += mat.color[1] * amt; eb += mat.color[2] * amt;
                const flash = landedFor < X.landFlashMs ? Math.pow(1 - landedFor / X.landFlashMs, 2) * 0.9 : 0;
                const beat = s.beatFor(tile) * 0.42;
                const w = flash + beat;
                er += w; eg += w * 0.92; eb += w * 0.8;
                if (tile.heart) {
                    const hc = tile.heart === 'mountain' ? X.heartColor : X.sideHeartColor;
                    const h = tile.heart === 'mountain' ? s.mountainHeart : s.sideHearts;
                    er += hc[0] * h * 0.32; eg += hc[1] * h * 0.32; eb += hc[2] * h * 0.32;
                }
            }
            tile.topMat.emissive.setRGB(er, eg, eb);
            tile.sideMat.emissive.setRGB(er * 0.06, eg * 0.06, eb * 0.06);
        }
    }
}
