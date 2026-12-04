// BoardGame/dev/cinematic-film/film-board.js
// The 169 tiles as real bevelled plates: art on the top face (mipmapped,
// max anisotropy, so it stays crisp at grazing angles), the same art darkened
// on the bevel and sides. Tiles sit nearly flush so the continuous painting
// reads as one landscape. Every tile's pose/glow is a pure function of song
// time, computed in update().
//
// Capture sequence (cine-capture-plan.js): a held tile takes its team's hue
// (55 % colour blend, like the live board's held-hex look), a banner band
// over its top third, a solid capture fill that fades over 2.2 s and a small
// bounce. Room tiles carry a short extruded wall ring (bone, metal sheen)
// that turns half team colour when held. Everything drains to zero before
// the end of the film.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const F = window.FilmScript;
const RING_STEP_IN = { 6: 5 / 6, 7: 5 / 7 };
const LUMA = 'vec3(0.299, 0.587, 0.114)';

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

/**
 * Low stone ring `inset` inside the tile edge: the live board's bone room
 * ring as an inlaid ridge. It is sunk into the tile (base below the top
 * face) so only a low lip shows, chamfered, with a baked ambient-occlusion
 * gradient in the vertex colours: dark where it meets the tile, light on
 * the crown.
 */
function roomWallGeometry(cfg) {
    const { bevel, gap } = cfg.board;
    const room = cfg.capture.room;
    const R = (1 - gap - bevel) * (1 - room.inset);
    const Ri = R - room.wallWidth;
    const ring = new THREE.Shape();
    for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        if (i === 0) ring.moveTo(R * Math.cos(a), R * Math.sin(a)); else ring.lineTo(R * Math.cos(a), R * Math.sin(a));
    }
    ring.closePath();
    const hole = new THREE.Path();
    for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        if (i === 0) hole.moveTo(Ri * Math.cos(a), Ri * Math.sin(a)); else hole.lineTo(Ri * Math.cos(a), Ri * Math.sin(a));
    }
    hole.closePath();
    ring.holes.push(hole);
    const chamfer = room.chamfer || 0.008;
    const geo = new THREE.ExtrudeGeometry(ring, {
        depth: Math.max(0.01, room.wallHeight - chamfer), bevelEnabled: true,
        bevelThickness: chamfer, bevelSize: chamfer, bevelSegments: 2, curveSegments: 1
    });
    geo.rotateX(-Math.PI / 2);
    // Base sits `sink` below the tile's top face: the ridge grows out of the stone.
    const base = cfg.board.thickness - (room.sink || 0.025) + chamfer;
    geo.translate(0, base, 0);
    geo.computeVertexNormals();
    const pos = geo.attributes.position, nrm = geo.attributes.normal;
    const col = new Float32Array(pos.count * 3);
    const y0 = cfg.board.thickness, y1 = y0 + (room.wallHeight - (room.sink || 0.025));
    for (let i = 0; i < pos.count; i++) {
        const h = THREE.MathUtils.clamp((pos.getY(i) - y0) / Math.max(1e-3, y1 - y0), 0, 1);
        let k = 0.5 + 0.5 * Math.pow(h, 0.7);                 // contact shadow at the foot
        if (Math.abs(nrm.getY(i)) < 0.3) k *= 0.92;            // walls a touch darker than the crown
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
}

/**
 * Procedural aged-bronze textures for the room rings: a colour map with
 * patina mottling and scratches, and a grey map reused as roughness
 * (worn bright spots, dull patina) and as a light bump (hammered surface).
 */
function bronzeTextures(size = 256) {
    const rnd = F.mulberry32 ? F.mulberry32(7) : Math.random;
    const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return [c, c.getContext('2d')]; };
    const [c, g] = mk();
    g.fillStyle = '#6f4e2c';
    g.fillRect(0, 0, size, size);
    // Patina mottling: soft dark green-brown blotches.
    for (let b = 0; b < 90; b++) {
        const r = 6 + rnd() * 26, x = rnd() * size, y = rnd() * size;
        const grad = g.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, rnd() < 0.5 ? 'rgba(52,44,30,0.5)' : 'rgba(96,66,34,0.4)');
        grad.addColorStop(1, 'rgba(52,44,30,0)');
        g.fillStyle = grad;
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    // Grain and bright worn flecks.
    const img = g.getImageData(0, 0, size, size), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
        const n = (rnd() - 0.5) * 30;
        d[i] += n; d[i + 1] += n * 0.9; d[i + 2] += n * 0.7;
    }
    g.putImageData(img, 0, 0);
    g.globalAlpha = 0.35;
    g.lineWidth = 0.8;
    for (let s = 0; s < 40; s++) {
        g.strokeStyle = rnd() < 0.5 ? '#b08a55' : '#3e2c18';
        const x = rnd() * size, y = rnd() * size, a = rnd() * Math.PI, l = 6 + rnd() * 30;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    g.globalAlpha = 1;
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;

    // Grey map: roughness in G (0.3 worn .. 0.75 patina) and bump height.
    const [c2, g2] = mk();
    const img2 = g2.createImageData(size, size), d2 = img2.data;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const lowf = 0.5 + 0.5 * Math.sin(x * 0.11 + rnd() * 0.3) * Math.sin(y * 0.09 + 1.3);
        const v = Math.round(255 * THREE.MathUtils.clamp(0.42 + 0.4 * lowf + (rnd() - 0.5) * 0.18, 0, 1));
        d2[i] = d2[i + 1] = d2[i + 2] = v; d2[i + 3] = 255;
    }
    g2.putImageData(img2, 0, 0);
    const grey = new THREE.CanvasTexture(c2);

    for (const t of [map, grey]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1.6, 1.6); t.anisotropy = 8; }
    return { map, grey };
}

/** Small neutral environment for the metal rings only (the tiles keep their own lighting). */
function ringEnvironment(renderer) {
    if (!renderer) return null;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    return tex;
}

/** Shader patch on a tile's top material: team hue blend, banner band, capture fill. */
function patchTopMaterial(mat, u) {
    mat.onBeforeCompile = sh => {
        sh.uniforms.uTeam = u.team;
        sh.uniforms.uHold = u.hold;
        sh.uniforms.uFlash = u.flash;
        sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform vec3 uTeam; uniform float uHold; uniform float uFlash;')
            .replace('#include <map_fragment>', `#include <map_fragment>
    {
        // Live board: mix-blend-mode color at 55 % with saturate(0.7): keep the
        // tile's own light and shadow, take the team hue.
        float lum = dot(diffuseColor.rgb, ${LUMA});
        float tl = max(0.05, dot(uTeam, ${LUMA}));
        vec3 hued = clamp(uTeam * (lum / tl), 0.0, 1.0);
        hued = mix(vec3(lum), hued, 0.7);
        diffuseColor.rgb = mix(diffuseColor.rgb, hued, 0.55 * uHold) * (1.0 + 0.06 * uHold);
        // Banner: team colour across the top third, gone by two thirds, 30 %.
        float band = smoothstep(0.58, 0.92, vMapUv.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, uTeam, 0.3 * uHold * band);
        // Capture moment: solid fill that fades into the held look.
        diffuseColor.rgb = mix(diffuseColor.rgb, uTeam, uFlash);
    }`);
    };
    mat.customProgramCacheKey = () => 'film-tile-hold';
}

export class FilmBoard {
    /**
     * @param {Array<[q,r]>} coords
     * @param {Map} textures
     * @param {object} cfg          scene config
     * @param {object} materialsMap coord -> material name
     * @param {Iterable<string>} sideHearts
     * @param {{captures?: Map, rooms?: Iterable<string>, teamColors?: Map<number,[r,g,b]>}} [extras]
     */
    constructor(coords, textures, cfg, materialsMap, sideHearts, extras = {}) {
        this.cfg = cfg;
        this.group = new THREE.Group();
        this.group.rotation.y = F.BOARD_ROT_Y;
        this.tiles = new Map();
        this.top = cfg.board.thickness;
        this.captures = extras.captures || new Map();
        this.teamColors = extras.teamColors || new Map();
        const rooms = new Set(extras.rooms || []);
        const geo = tileGeometry(cfg);
        const wallGeo = cfg.capture ? roomWallGeometry(cfg) : null;
        const wallTex = wallGeo ? bronzeTextures() : null;
        const wallEnv = wallGeo ? ringEnvironment(extras.renderer) : null;
        this.ringEnv = wallEnv; // shared with the heart crystals in film-fx
        const sideHeartSet = new Set(sideHearts);
        const bone = cfg.capture ? cfg.capture.room.color : [0.9, 0.88, 0.82];
        for (const [q, r] of coords) {
            const coord = `q${q}r${r}`;
            const tex = textures.get(coord);
            const uniforms = {
                team: { value: new THREE.Color(0.5, 0.5, 0.5) },
                hold: { value: 0 },
                flash: { value: 0 }
            };
            const cap = this.captures.get(coord) || null;
            if (cap) {
                const c = this.teamColors.get(cap.team);
                if (c) uniforms.team.value.setRGB(c[0], c[1], c[2]);
            }
            const topMat = new THREE.MeshStandardMaterial({
                map: tex, emissiveMap: tex, emissive: 0x000000,
                roughness: cfg.board.roughness, metalness: 0.0
            });
            patchTopMaterial(topMat, uniforms);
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

            let wall = null;
            if (wallGeo && rooms.has(coord)) {
                const wallMat = new THREE.MeshStandardMaterial({
                    map: wallTex.map, roughnessMap: wallTex.grey, bumpMap: wallTex.grey, bumpScale: 0.004,
                    color: new THREE.Color(bone[0], bone[1], bone[2]), vertexColors: true,
                    roughness: 1, metalness: 0.85, envMap: wallEnv, envMapIntensity: 0.55, emissive: 0x000000
                });
                wall = new THREE.Mesh(wallGeo, wallMat);
                wall.castShadow = true;
                wall.receiveShadow = true;
                mesh.add(wall);
            }

            this.tiles.set(coord, {
                coord, q, r, ring: F.ringOf(q, r), local, mesh, topMat, sideMat, uniforms, wall, cap,
                material: materialsMap[coord] || 'dust',
                heart: coord === 'q0r0' ? 'mountain' : (sideHeartSet.has(coord) ? 'side' : null),
                seed: F.hash2(q * 31 + 7, r * 17 + 3) * 1000,
                hold: 0, holdRaw: 0
            });
        }
        this._c = new THREE.Color();
        this._bone = new THREE.Color(bone[0], bone[1], bone[2]);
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
        const cfg = this.cfg, D = cfg.drops, E = cfg.eruption, X = cfg.fx, C = cfg.capture || {};
        const c = this._c;
        const drain = s.drain === undefined ? 1 : s.drain;
        for (const tile of this.tiles.values()) {
            const d = s.dropFor.get(tile.coord);
            const m = tile.mesh;
            let x = tile.local.x, y = 0, z = tile.local.z, rx = 0, ry = 0, rz = 0, visible = true;
            let landedFor = -1; // ms since this tile landed, -1 = not yet
            let falling = false;

            if (d.kind === 'drop') {
                if (t < d.at) visible = false;
                else if (t < d.landAt) {
                    const p = (t - d.at) / d.duration;
                    const e = p * p; // ease-in: accelerate into the impact
                    y = D.heightUnits * (1 - e);
                    ry = THREE.MathUtils.degToRad(D.spinDegrees) * (1 - e);
                    rx = 0.25 * Math.sin(tile.seed) * (1 - e);
                    rz = 0.25 * Math.cos(tile.seed) * (1 - e);
                    falling = true;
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

            // Capture: hold amount (team hue), fill flash, bounce; all gone after the drain.
            const cap = tile.cap;
            let hold = 0, flash = 0;
            if (cap && t >= cap.at && landedFor >= 0) {
                hold = F.smooth(cap.at, cap.at + (C.holdInMs || 900), t);
                const age = t - cap.at;
                if (age < (C.flashMs || 2200)) {
                    const p = age / (C.flashMs || 2200);
                    flash = 0.9 * Math.pow(1 - p, 1.6);
                }
                if (age < (C.bounceMs || 1400)) {
                    const p = age / (C.bounceMs || 1400);
                    y += 0.07 * Math.sin(Math.PI * p) * (1 - p);
                }
            }
            tile.holdRaw = hold;
            hold *= drain; flash *= drain;
            tile.hold = hold;
            tile.uniforms.hold.value = hold;
            tile.uniforms.flash.value = flash;

            // Falling tiles cast no shadow-map shadow until they are close to the
            // ground (film-fx draws a growing blob shadow instead), so the shadow
            // does not pop in the moment the tile appears high above the board.
            m.castShadow = !(falling && y > (D.shadowFromUnits || 0.5));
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
                const lflash = landedFor < X.landFlashMs ? Math.pow(1 - landedFor / X.landFlashMs, 2) * 0.9 : 0;
                const beat = s.beatFor(tile) * 0.42;
                const w = lflash + beat;
                er += w; eg += w * 0.92; eb += w * 0.8;
                if (tile.heart) {
                    let hc = tile.heart === 'mountain' ? X.heartColor : X.sideHeartColor;
                    const h = tile.heart === 'mountain' ? s.mountainHeart : s.sideHearts;
                    if (tile.heart === 'side' && cap && hold > 0) {
                        const tc = tile.uniforms.team.value;
                        hc = [hc[0] + (tc.r - hc[0]) * hold, hc[1] + (tc.g - hc[1]) * hold, hc[2] + (tc.b - hc[2]) * hold];
                    }
                    er += hc[0] * h * 0.32; eg += hc[1] * h * 0.32; eb += hc[2] * h * 0.32;
                }
                if (hold > 0) {
                    const tc = tile.uniforms.team.value;
                    const k = 0.05 * hold + 0.28 * flash;
                    er += tc.r * k; eg += tc.g * k; eb += tc.b * k;
                }
            }
            tile.topMat.emissive.setRGB(er, eg, eb);
            tile.sideMat.emissive.setRGB(er * 0.06, eg * 0.06, eb * 0.06);
            // Sides take a little of the team colour so a held tile reads from a low camera too.
            if (hold > 0 || tile.sideMat.color.r !== cfg.board.sideTint) {
                const tc = tile.uniforms.team.value;
                c.setScalar(cfg.board.sideTint).lerp(tc, 0.5 * hold);
                tile.sideMat.color.copy(c);
            }
            // Room rings: bronze, tinted half way to the team colour when held
            // (the live board mixes the ring 50 % with the team colour).
            if (tile.wall) {
                const tc = tile.uniforms.team.value;
                c.copy(this._bone).lerp(tc, 0.5 * hold);
                tile.wall.material.color.copy(c);
                tile.wall.material.emissive.setRGB(tc.r * 0.1 * hold + er * 0.25, tc.g * 0.1 * hold + eg * 0.25, tc.b * 0.1 * hold + eb * 0.25);
            }
        }
    }
}
