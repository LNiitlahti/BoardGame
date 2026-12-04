// BoardGame/dev/cinematic-film/film-fx.js
// Story effects for the film: heart lights + glow sprites, the faint ghost
// grid of the board-to-be (Act 1), rim cracks that creep across the ring-5
// tiles (Acts 4-5), the shockwave, and all particles (landing dust, rim dust,
// embers, eruption sparks, near-lens motes). Every particle position is a
// closed-form function of song time and a hash, so frames are deterministic.
import * as THREE from 'three';
import { LAYER_FX, LAYER_WORLD } from './film-stage.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { glowTexture } from './film-textures.js';

const F = window.FilmScript;
const SQ3 = Math.sqrt(3);

// ---------------------------------------------------------------- particles
const PARTICLE_VS = `
attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
uniform float uScale; uniform float uFog;
varying float vAlpha; varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.05);
  gl_PointSize = clamp(aSize * uScale / d, 1.0, 900.0);
  // Very close points are big out-of-focus discs: spread their light thinner.
  float spread = clamp(aSize * uScale / d / 40.0, 1.0, 30.0);
  vAlpha = aAlpha * exp(-uFog * d * 0.8) / sqrt(spread);
  vColor = aColor;
  gl_Position = projectionMatrix * mv;
}`;
const PARTICLE_FS = `
varying float vAlpha; varying vec3 vColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot(p, p);
  if (r > 1.0) discard;
  float a = pow(1.0 - r, 1.6) * vAlpha;
  gl_FragColor = vec4(vColor * a, a);
}`;

class ParticleLayer {
    constructor(capacity, additive) {
        this.capacity = capacity;
        const g = new THREE.BufferGeometry();
        this.pos = new Float32Array(capacity * 3);
        this.col = new Float32Array(capacity * 3);
        this.size = new Float32Array(capacity);
        this.alpha = new Float32Array(capacity);
        g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
        this.geo = g;
        this.mat = new THREE.ShaderMaterial({
            vertexShader: PARTICLE_VS, fragmentShader: PARTICLE_FS,
            uniforms: { uScale: { value: 1000 }, uFog: { value: 0.02 } },
            transparent: true, depthWrite: false, depthTest: true,
            // Premultiplied colour: additive adds light, "normal" darkens behind (dust).
            blending: THREE.CustomBlending,
            blendSrc: THREE.OneFactor,
            blendDst: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor
        });
        this.points = new THREE.Points(g, this.mat);
        this.points.frustumCulled = false;
        this.points.layers.set(LAYER_FX);
        this.n = 0;
    }
    begin() { this.n = 0; }
    push(x, y, z, r, g, b, size, alpha) {
        if (this.n >= this.capacity || alpha <= 0.002) return;
        const i = this.n++;
        this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
        this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b;
        this.size[i] = size; this.alpha[i] = alpha;
    }
    end() {
        for (const k of ['position', 'aColor', 'aSize', 'aAlpha']) this.geo.attributes[k].needsUpdate = true;
        this.geo.setDrawRange(0, this.n);
    }
}

// ---------------------------------------------------------------- cracks
const CRACK_VS = `
attribute float aReveal; varying float vReveal; varying float vEdge;
attribute float aEdge;
void main() { vReveal = aReveal; vEdge = aEdge; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const CRACK_FS = `
uniform float uProgress; uniform float uBright; uniform vec3 uColor; uniform float uTime;
varying float vReveal; varying float vEdge;
void main() {
  float on = smoothstep(vReveal, vReveal + 0.04, uProgress);
  float core = 1.0 - abs(vEdge);            // bright centre line, soft sides
  float flick = 0.85 + 0.15 * sin(uTime * 9.0 + vReveal * 40.0);
  float a = on * core * core * uBright * flick;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor * a * 3.0, 1.0);
}`;

function crackGeometry(tileQ, tileR, R, top, seed) {
    // Outer edges of a ring-5 tile: the edges whose neighbour lies in ring 6.
    const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    const rnd = F.mulberry32(seed);
    const pos = [], reveal = [], edge = [];
    const tileAngle = Math.atan2(SQ3 * (tileR + tileQ / 2), 1.5 * tileQ); // local angle of the tile
    const base = ((tileAngle / (Math.PI * 2)) + 1) % 1;                   // 0..1 around the rim

    function strip(points, w0, w1, r0, r1) {
        for (let i = 0; i < points.length - 1; i++) {
            const [ax, az] = points[i], [bx, bz] = points[i + 1];
            const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1;
            const nx = -dz / L, nz = dx / L;
            const wa = w0 + (w1 - w0) * (i / (points.length - 1));
            const wb = w0 + (w1 - w0) * ((i + 1) / (points.length - 1));
            const ra = r0 + (r1 - r0) * (i / (points.length - 1));
            const rb = r0 + (r1 - r0) * ((i + 1) / (points.length - 1));
            const quad = [
                [ax + nx * wa, az + nz * wa, ra, 1], [ax - nx * wa, az - nz * wa, ra, -1], [bx + nx * wb, bz + nz * wb, rb, 1],
                [bx + nx * wb, bz + nz * wb, rb, 1], [ax - nx * wa, az - nz * wa, ra, -1], [bx - nx * wb, bz - nz * wb, rb, -1]];
            for (const [x, z, rv, e] of quad) { pos.push(x, top + 0.004, z); reveal.push(rv); edge.push(e); }
        }
    }

    dirs.forEach(([dq, dr], k) => {
        if (F.ringOf(tileQ + dq, tileR + dr) <= 5) return;
        // Edge between this tile and the outer neighbour, in tile-local coords.
        const nx = 1.5 * dq, nz = SQ3 * (dr + dq / 2);
        const L = Math.hypot(nx, nz), ux = nx / L, uz = nz / L;   // outward unit
        const px = -uz, pz = ux;                                   // along the edge
        const ex = ux * (SQ3 / 2) * R, ez = uz * (SQ3 / 2) * R;    // edge midpoint
        const half = R / 2;
        const r0 = (base + k * 0.004) * 0.85;
        // Seam along the whole edge.
        const seam = [];
        for (let i = 0; i <= 6; i++) {
            const s = -half + (2 * half * i) / 6;
            const j = (rnd() - 0.5) * 0.03;
            seam.push([ex + px * s + ux * j, ez + pz * s + uz * j]);
        }
        strip(seam, 0.022, 0.022, r0, r0 + 0.03);
        // Two or three jagged cracks running inward across the art.
        const n = 2 + Math.floor(rnd() * 2);
        for (let c = 0; c < n; c++) {
            const s = (rnd() - 0.5) * half * 1.6;
            let x = ex + px * s, z = ez + pz * s;
            const pts = [[x, z]];
            const len = 0.45 + rnd() * 0.5;
            let ang = Math.atan2(-uz, -ux) + (rnd() - 0.5) * 0.9;
            const steps = 7;
            for (let i = 0; i < steps; i++) {
                ang += (rnd() - 0.5) * 0.9;
                x += Math.cos(ang) * len / steps; z += Math.sin(ang) * len / steps;
                pts.push([x, z]);
            }
            strip(pts, 0.03, 0.004, r0 + 0.02 + c * 0.01, r0 + 0.12 + c * 0.01);
        }
    });
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aReveal', new THREE.Float32BufferAttribute(reveal, 1));
    g.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 1));
    return g;
}

// ---------------------------------------------------------------- heart crystals
// A cluster of hexagonal crystal shards standing on the heart tile: one tall
// centre shard and four leaning smaller ones, flat-shaded so the facets catch
// the key light, glowing from inside with the heart's colour.
function crystalCluster(scale, color, env) {
    const group = new THREE.Group();
    const mat = new THREE.MeshPhysicalMaterial({
        color, emissive: color, emissiveIntensity: 0.3, roughness: 0.25, metalness: 0,
        clearcoat: 1, clearcoatRoughness: 0.15, transparent: true, opacity: 0.94,
        envMap: env || null, envMapIntensity: 0.8, flatShading: true
    });
    const shards = [
        [0, 0, 1, 0, 0], [0.17, 0.09, 0.62, 0.38, 0.45], [-0.15, 0.11, 0.52, -0.3, 0.25],
        [0.03, -0.18, 0.56, 0.2, -0.42], [-0.12, -0.1, 0.42, -0.28, -0.3]
    ];
    for (const [x, z, k, tx, tz] of shards) {
        const h = 0.6 * k * scale, r = 0.13 * k * scale;
        const body = new THREE.CylinderGeometry(r * 0.78, r, h * 0.62, 6, 1);
        body.translate(0, h * 0.31, 0);
        const tip = new THREE.CylinderGeometry(0, r * 0.78, h * 0.38, 6, 1);
        tip.translate(0, h * 0.62 + h * 0.19, 0);
        const geo = mergeGeometries([body, tip]);
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x * scale, -0.03, z * scale);
        m.rotation.set(tx, (x + z) * 3, tz);
        m.castShadow = true;
        group.add(m);
    }
    group.userData.mat = mat;
    return group;
}

// ---------------------------------------------------------------- territory borders
// One strip per edge of a held tile, parented to the tile (so it trembles and
// bounces with it). Each edge knows when it appears (aOn) and when it stops
// being a border because the neighbour joined the territory (aOff). The core
// line is solid team colour, a wider glow at 30 % sits inside it, and a new
// edge pulses bright for a moment: the live board's territory line.
const BORDER_VS = `
attribute float aOn; attribute float aOff; attribute float aEdge; attribute float aGlow;
varying float vOn; varying float vOff; varying float vEdge; varying float vGlow;
void main() { vOn = aOn; vOff = aOff; vEdge = aEdge; vGlow = aGlow;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BORDER_FS = `
uniform float uTime; uniform vec3 uColor; uniform float uDrain; uniform float uGlowAlpha;
varying float vOn; varying float vOff; varying float vEdge; varying float vGlow;
void main() {
  if (uTime < vOn || uTime >= vOff) discard;
  float in1 = smoothstep(vOn, vOn + 500.0, uTime);
  float out1 = 1.0 - smoothstep(vOff - 400.0, vOff, uTime);
  float pulse = 1.0 + 0.6 * exp(-(uTime - vOn) / 700.0);
  // Clamp: the interpolated edge value can overshoot 1 by a hair, and
  // pow() of a negative is NaN, which additive blending and the bloom blur
  // would smear over the whole frame.
  float across = clamp(1.0 - abs(vEdge), 0.0, 1.0);
  float a = vGlow > 0.5 ? uGlowAlpha * pow(across, 1.4) : smoothstep(0.0, 0.35, across);
  a *= in1 * out1 * uDrain;
  if (!(a >= 0.003)) discard;
  gl_FragColor = vec4(uColor * (vGlow > 0.5 ? 0.7 : 1.05) * pulse * a, 1.0);
}`;

// Each edge strip is a mitred trapezoid just inside the top face: its outer
// side runs corner to corner on the hex outline, its inner side on a smaller
// hex (radius shrunk by width / cos 30deg), so neighbouring edges meet in a
// clean mitre with no overshoot and no notch, like the live board's SVG line.
function borderGeometry(edges, R, top, bcfg) {
    const pos = [], on = [], off = [], edge = [], glow = [];
    const DIRS = window.CineCapturePlan.DIRS;
    const strip = (theta, w, e, isGlow) => {
        const Ri = R - w * 2 / SQ3;
        const a0 = theta - Math.PI / 6, a1 = theta + Math.PI / 6;
        const oA = [R * Math.cos(a0), R * Math.sin(a0)], oB = [R * Math.cos(a1), R * Math.sin(a1)];
        const iA = [Ri * Math.cos(a0), Ri * Math.sin(a0)], iB = [Ri * Math.cos(a1), Ri * Math.sin(a1)];
        // Edge profile: brightest in the middle of the strip (vEdge 0), fading
        // to the outline (+1) and to the inside (-1).
        const quad = [[oA, 1], [iA, -1], [oB, 1], [oB, 1], [iA, -1], [iB, -1]];
        for (const [[x, z], s] of quad) {
            pos.push(x, top + bcfg.lift + (isGlow ? 0 : 0.002), z); on.push(e.on); off.push(Math.min(e.off, 1e9)); edge.push(s); glow.push(isGlow ? 1 : 0);
        }
    };
    for (const e of edges) {
        const [dq, dr] = DIRS[e.k];
        const theta = Math.atan2(SQ3 * (dr + dq / 2), 1.5 * dq); // outward normal of edge k
        strip(theta, bcfg.glowWidth, e, true);
        strip(theta, bcfg.width, e, false);
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aOn', new THREE.Float32BufferAttribute(on, 1));
    g.setAttribute('aOff', new THREE.Float32BufferAttribute(off, 1));
    g.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 1));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(glow, 1));
    return g;
}

// ---------------------------------------------------------------- ghost grid
function ghostGridGeometry(radius, R) {
    const seen = new Set(), pos = [], dist = [], seedA = [];
    const w = 0.02;
    for (let q = -radius; q <= radius; q++) {
        for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) {
            const c = F.hexLocal(q, r);
            for (let i = 0; i < 6; i++) {
                const a0 = (i * Math.PI) / 3, a1 = ((i + 1) * Math.PI) / 3;
                const ax = c.x + Math.cos(a0), az = c.z + Math.sin(a0);
                const bx = c.x + Math.cos(a1), bz = c.z + Math.sin(a1);
                const key = [Math.round((ax + bx) * 100), Math.round((az + bz) * 100)].join(',');
                if (seen.has(key)) continue;
                seen.add(key);
                const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
                const nx = -dz / L * w, nz = dx / L * w;
                // Continuous distance of the edge from the centre (ring units), so the
                // grid grows outward edge by edge, and a seed for the shimmer.
                const mx = (ax + bx) / 2, mz = (az + bz) / 2;
                const d = Math.hypot(mx, mz) / SQ3;
                const seed = F.hash2(Math.round(mx * 100), Math.round(mz * 100));
                for (const [x, z] of [[ax + nx, az + nz], [ax - nx, az - nz], [bx + nx, bz + nz], [bx + nx, bz + nz], [ax - nx, az - nz], [bx - nx, bz - nz]]) {
                    pos.push(x, 0.03, z); dist.push(d); seedA.push(seed);
                }
            }
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aDist', new THREE.Float32BufferAttribute(dist, 1));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seedA, 1));
    return g;
}

export class FilmFx {
    /**
     * @param {THREE.Scene} scene
     * @param {FilmBoard} board
     * @param {object} cfg
     * @param {object} plan        expansion plan (drops)
     * @param {object} [capture]   capture plan (captures, heartEvents, teams) or null
     */
    constructor(scene, board, cfg, plan, capture = null) {
        this.cfg = cfg;
        this.board = board;
        this.plan = plan;
        this.capture = capture;
        const X = cfg.fx;
        const glowTex = glowTexture(256, 2.4);

        // Hearts: a light + a glow sprite each.
        this.hearts = [];
        for (const tile of board.tiles.values()) {
            if (!tile.heart) continue;
            const col = new THREE.Color().fromArray(tile.heart === 'mountain' ? X.heartColor : X.sideHeartColor);
            const light = new THREE.PointLight(col, 0, tile.heart === 'mountain' ? 9 : 6, 2);
            const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
                map: glowTex, color: col, transparent: true, depthWrite: false,
                blending: THREE.AdditiveBlending, opacity: 0
            }));
            sprite.layers.set(LAYER_FX);
            scene.add(light, sprite);
            const gem = crystalCluster(tile.heart === 'mountain' ? 1.25 : 0.7, col, board.ringEnv);
            gem.position.set(0, board.top, 0);
            tile.mesh.add(gem); // rides with the tile: drops, trembles, bounces
            this.hearts.push({ tile, light, sprite, gem, color: col, baseColor: col.clone(), curColor: col.toArray(), boost: 0 });
        }
        this.heartByCoord = new Map(this.hearts.map(h => [h.tile.coord, h]));

        // Territory borders, one mesh per held tile, team material shared.
        this.borderMats = new Map();
        this.borderMeshes = [];
        if (capture) {
            const B = cfg.capture.border;
            const edgesByTile = window.CineCapturePlan.borderEdges(capture.captures);
            const Rb = 1 - cfg.board.gap - cfg.board.bevel - 0.004; // on the top face, just inside its edge
            for (const team of capture.teams) {
                const rgb = window.CineCapturePlan.hexToRgb(team.color);
                this.borderMats.set(team.id, new THREE.ShaderMaterial({
                    vertexShader: BORDER_VS, fragmentShader: BORDER_FS,
                    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(rgb[0], rgb[1], rgb[2]) }, uDrain: { value: 1 }, uGlowAlpha: { value: B.glowAlpha } },
                    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
                }));
            }
            for (const [coord, edges] of edgesByTile) {
                const tile = board.tiles.get(coord);
                const cap = capture.captures.get(coord);
                const mat = tile && this.borderMats.get(cap.team);
                if (!tile || !mat) continue;
                const g = borderGeometry(edges, Rb, board.top, B);
                if (!g) continue;
                const m = new THREE.Mesh(g, mat);
                m.layers.set(LAYER_WORLD); // on the tile surface: same focus as the tile
                m.renderOrder = 3;
                m.frustumCulled = false;
                tile.mesh.add(m);
                this.borderMeshes.push(m);
            }
        }

        // Heart capture shockwave: its own ring plane in the capturing team's colour.
        this.heartShockMat = new THREE.ShaderMaterial({
            vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
            fragmentShader: `uniform float uR; uniform float uA; uniform vec3 uCol; varying vec2 vP;
              void main(){ float d = length(vP); float w = 0.3 + uR*0.05;
              float a = uA * exp(-pow((d-uR)/w, 2.0)) + uA*0.3*exp(-pow((d-uR*0.8)/(w*2.2),2.0));
              if (a<0.003) discard; gl_FragColor = vec4(uCol*a*1.2, 1.0);} `,
            uniforms: { uR: { value: 0 }, uA: { value: 0 }, uCol: { value: new THREE.Color(1, 1, 1) } },
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
        });
        this.heartShock = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), this.heartShockMat);
        this.heartShock.rotation.x = -Math.PI / 2;
        this.heartShock.visible = false;
        this.heartShock.layers.set(LAYER_FX);
        scene.add(this.heartShock);

        // Ghost grid of the familiar 91-hex board (Act 1).
        this.ghostMat = new THREE.ShaderMaterial({
            vertexShader: `attribute float aDist; attribute float aSeed; varying float vDist; varying float vSeed;
              void main(){ vDist=aDist; vSeed=aSeed; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
            fragmentShader: `uniform float uAmt; uniform float uReach; uniform float uTime; varying float vDist; varying float vSeed;
              void main(){
                // Each edge fades in over ~two rings of reach; a slow wave breathes outward
                // from the centre and every edge shimmers a little on its own.
                float reveal = 1.0 - smoothstep(uReach - 1.8, uReach + 0.3, vDist);
                float breathe = 0.78 + 0.22 * sin(uTime * 1.1 - vDist * 1.4 + vSeed * 6.2832);
                float shimmer = 0.9 + 0.1 * sin(uTime * (1.7 + vSeed * 1.3) + vSeed * 12.0);
                float a = uAmt * reveal * breathe * shimmer * (0.55 + 0.45 * (1.0 - clamp(vDist, 0.0, 6.0) / 6.0));
                if (a<0.003) discard; gl_FragColor = vec4(vec3(0.35,0.75,1.0)*a, 1.0);} `,
            uniforms: { uAmt: { value: 0 }, uReach: { value: 0 }, uTime: { value: 0 } },
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
        });
        this.ghost = new THREE.Mesh(ghostGridGeometry(5, 1), this.ghostMat);
        // In the DOF depth pass (LAYER_WORLD): thin lines over the empty void
        // would otherwise take the void's "infinitely far" depth and blur away.
        this.ghost.layers.set(LAYER_WORLD);
        board.group.add(this.ghost);

        // Rim cracks, parented to each ring-5 tile so they tremble with it.
        this.crackMat = new THREE.ShaderMaterial({
            vertexShader: CRACK_VS, fragmentShader: CRACK_FS,
            uniforms: { uProgress: { value: 0 }, uBright: { value: 0 }, uColor: { value: new THREE.Color().fromArray(X.crackColor) }, uTime: { value: 0 } },
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
        });
        const R = 1 - cfg.board.gap;
        for (const tile of board.tiles.values()) {
            if (tile.ring !== 5) continue;
            const g = crackGeometry(tile.q, tile.r, R, board.top, 1000 + Math.round(tile.seed));
            if (!g) continue;
            const m = new THREE.Mesh(g, this.crackMat);
            m.layers.set(LAYER_WORLD); // on the tile surface: same focus as the tile
            m.renderOrder = 2;
            tile.mesh.add(m);
        }

        // Shockwave: a ring computed in the fragment shader on a big flat plane.
        this.shockMat = new THREE.ShaderMaterial({
            vertexShader: `varying vec2 vP; void main(){ vP = position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
            fragmentShader: `uniform float uR; uniform float uA; varying vec2 vP;
              void main(){ float d = length(vP); float w = 0.35 + uR*0.06;
              float a = uA * exp(-pow((d-uR)/w, 2.0)) + uA*0.25*exp(-pow((d-uR*0.82)/(w*2.5),2.0));
              if (a<0.003) discard; gl_FragColor = vec4(vec3(1.0,0.78,0.55)*a*2.5, 1.0);} `,
            uniforms: { uR: { value: 0 }, uA: { value: 0 } },
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
        });
        this.shock = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), this.shockMat);
        this.shock.rotation.x = -Math.PI / 2;
        this.shock.position.y = board.top + 0.25;
        this.shock.layers.set(LAYER_FX);
        scene.add(this.shock);

        // Particles.
        this.add = new ParticleLayer(9000, true);
        this.dust = new ParticleLayer(9000, false);
        scene.add(this.add.points, this.dust.points);

        // Slot world positions and rim edges (for dust).
        this.slotWorld = new Map();
        for (const tile of board.tiles.values()) this.slotWorld.set(tile.coord, F.hexWorld(tile.q, tile.r));
        this.rimEdges = [];
        const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
        for (const tile of board.tiles.values()) {
            if (tile.ring !== 5) continue;
            for (const [dq, dr] of dirs) {
                if (F.ringOf(tile.q + dq, tile.r + dr) <= 5) continue;
                const a = F.hexWorld(tile.q, tile.r), b = F.hexWorld(tile.q + dq, tile.r + dr);
                this.rimEdges.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, ox: (b.x - a.x) / SQ3, oz: (b.z - a.z) / SQ3 });
            }
        }
        this.emberSources = [];
        for (const tile of board.tiles.values()) {
            const mat = X.materials[tile.material] || X.materials.dust;
            let n = mat.embers || 0, kind = tile.material;
            if (tile.heart) { n = 14; kind = tile.heart; }
            if (n > 0) this.emberSources.push({ tile, n, kind });
        }
        this._v = new THREE.Vector3();
    }

    /** Per-frame update. `s` = story state, `cam` = three camera, `scale` = px per world unit at depth 1. */
    update(t, s, cam, scale, fogDensity) {
        const X = this.cfg.fx, A = s.acts, ts = t / 1000;
        const top = this.board.top;
        const v = this._v;

        // Borders and the heart moments of the capture sequence.
        const drain = s.drain === undefined ? 1 : s.drain;
        for (const mat of this.borderMats.values()) { mat.uniforms.uTime.value = t; mat.uniforms.uDrain.value = drain; }
        this.heartShock.visible = false;
        if (this.capture) {
            const HM = this.cfg.capture.heartMoment;
            for (const e of this.capture.heartEvents) {
                const h = this.heartByCoord.get(e.coord);
                if (!h) continue;
                const age = t - e.at;
                const rgb = window.CineCapturePlan.hexToRgb(e.color);
                const k = age >= 0 ? F.smooth(0, 900, age) * drain : 0;
                h.color.copy(h.baseColor).lerp(new THREE.Color(rgb[0], rgb[1], rgb[2]), k);
                h.curColor = h.color.toArray();
                h.light.color.copy(h.color);
                h.sprite.material.color.copy(h.color);
                h.boost = age >= 0 ? (HM.lightBoost - 1) * Math.exp(-age / 1500) * drain : 0;
                if (age >= 0 && age < HM.shockMs) {
                    const p = age / HM.shockMs;
                    this.board.worldTop(e.coord, v);
                    this.heartShock.position.set(v.x, v.y + 0.2, v.z);
                    this.heartShockMat.uniforms.uR.value = HM.shockRadius * (1 - Math.pow(1 - p, 3));
                    this.heartShockMat.uniforms.uA.value = Math.pow(1 - p, 1.5) * 0.5;
                    this.heartShockMat.uniforms.uCol.value.setRGB(rgb[0], rgb[1], rgb[2]);
                    this.heartShock.visible = true;
                }
            }
        }

        // Hearts.
        for (const h of this.hearts) {
            const mountain = h.tile.heart === 'mountain';
            let amt = mountain ? Math.max(s.mountainHeart, s.voidGlow) : s.sideHearts;
            if (!h.tile.mesh.visible && !(mountain && s.voidGlow > 0)) amt = 0;
            const pulse = (1 + 0.25 * s.musicAmp + 0.35 * s.drumPulse * (mountain ? 1 : 0.6)) * (1 + (h.boost || 0));
            if (h.tile.mesh.visible) this.board.worldTop(h.tile.coord, v); else v.set(0, top, 0);
            h.light.position.set(v.x, v.y + (mountain ? 1.5 : 1.2), v.z);
            h.light.intensity = amt * (mountain ? X.heartLight : X.sideHeartLight) * pulse;
            h.sprite.position.set(v.x, v.y + 0.35, v.z);
            const sz = (mountain ? 2.6 : 2.0) * (0.75 + 0.25 * pulse);
            h.sprite.scale.set(sz, sz, 1);
            h.sprite.material.opacity = Math.min(1, amt * (mountain ? 0.1 : 0.16) * pulse);
            const gm = h.gem.userData.mat;
            gm.color.copy(h.color);
            gm.emissive.copy(h.color);
            gm.emissiveIntensity = 0.06 + amt * pulse * (mountain ? 0.32 : 0.28);
            h.gem.rotation.y = ts * (mountain ? 0.12 : 0.18);
        }

        // Ghost grid.
        this.ghostMat.uniforms.uAmt.value = s.ghostGrid;
        this.ghostMat.uniforms.uReach.value = s.ghostReach;
        this.ghostMat.uniforms.uTime.value = ts;

        // Cracks.
        this.crackMat.uniforms.uProgress.value = s.crackProgress;
        this.crackMat.uniforms.uBright.value = s.crackBright;
        this.crackMat.uniforms.uTime.value = ts;

        // Shockwave.
        this.shockMat.uniforms.uR.value = s.shockR;
        this.shockMat.uniforms.uA.value = s.shockA;
        this.shock.visible = s.shockA > 0.001;

        // Particles.
        const add = this.add, dust = this.dust;
        add.begin(); dust.begin();
        add.mat.uniforms.uScale.value = dust.mat.uniforms.uScale.value = scale;
        add.mat.uniforms.uFog.value = dust.mat.uniforms.uFog.value = fogDensity;
        const lit = s.dustLight;

        // Blob shadow under a falling tile: grows and darkens as the tile comes
        // down (the shadow map takes over just before landing, see film-board).
        const D = this.cfg.drops;
        for (const d of this.plan.drops) {
            if (d.kind !== 'drop' || t < d.at || t >= d.landAt) continue;
            const tile = this.board.tiles.get(d.coord);
            if (!tile || !tile.mesh.visible) continue;
            const h = tile.mesh.position.y;
            if (h <= (D.shadowFromUnits || 0.5)) continue;
            const w = this.slotWorld.get(d.coord);
            const near = 1 - Math.min(1, h / D.heightUnits);
            dust.push(w.x, top + 0.03, w.z, 0.0, 0.0, 0.0, 1.5 + 0.9 * (1 - near), 0.62 * Math.pow(near, 1.3));
        }

        // Landing dust (drops) and eruption landing dust.
        for (const d of this.plan.drops) {
            let age;
            if (d.kind === 'drop') age = t - d.landAt;
            else age = s.eruptClock - (d.landAt - A.break);
            if (!(age >= 0 && age < 1900)) continue;
            const w = this.slotWorld.get(d.coord);
            const n = X.dustPerLanding * (d.ring === 0 ? 2 : 1);
            const life = 1900;
            for (let i = 0; i < n; i++) {
                const h1 = F.hash2(i, d.q * 97 + d.r), h2 = F.hash2(i + 333, d.r * 13 + d.q);
                const ang = (i / n) * Math.PI * 2 + h1 * 0.8;
                const sp = (0.9 + 1.4 * h2) * (d.ring === 0 ? 1.8 : 1);
                const tau = age / 1000;
                const dist = sp * tau * (1 - tau / (2 * life / 1000)) + 0.75;
                const x = w.x + Math.cos(ang) * dist, z = w.z + Math.sin(ang) * dist;
                const y = top + 0.05 + (0.35 + 0.5 * h1) * tau - 0.18 * tau * tau;
                const k = 1 - age / life;
                const c = 0.5 * lit + 0.08;   // small, pale, thin: a puff, not a mud blob
                dust.push(x, y, z, c, c * 0.96, c * 0.9, 0.07 + 0.2 * (1 - k), 0.26 * Math.pow(k, 1.6));
            }
        }

        // Eruption sparks and debris from beneath the old rim.
        if (s.eruptClock >= 0 && s.eruptClock < 4500) {
            for (const d of this.plan.drops) {
                if (d.kind !== 'erupt') continue;
                const age = s.eruptClock - (d.at - A.break);
                if (!(age >= 0 && age < 1600)) continue;
                const w = this.slotWorld.get(d.coord);
                const k = d.ring === 6 ? 5 / 6 : 5 / 7;
                for (let i = 0; i < 9; i++) {
                    const h1 = F.hash2(i + 71, d.q * 31 + d.r * 7), h2 = F.hash2(i + 5, d.r * 41 + d.q * 3);
                    const tau = age / 1000;
                    const vx = (h1 - 0.5) * 3 + w.x * 0.12, vz = (h2 - 0.5) * 3 + w.z * 0.12;
                    const vy = 3.5 + 4 * h1;
                    const x = w.x * k + vx * tau, z = w.z * k + vz * tau;
                    const y = top - 0.3 + vy * tau - 4.9 * tau * tau;
                    const f = 1 - age / 1600;
                    if (i % 3 === 0) dust.push(x, y, z, 0.12, 0.1, 0.09, 0.12 + 0.12 * h2, 0.7 * f);
                    else add.push(x, y, z, 1.0, 0.55 + 0.3 * h2, 0.2, 0.035 + 0.03 * h1, 1.2 * f);
                }
            }
        }

        // Rim dust trickling off the old edge (Acts 4-5).
        if (t > A.unrest && t < A.break + 3500) {
            const ev = (from, to, every, idx0) => {
                const first = Math.max(from, t - 3500), last = Math.min(to, t);
                if (last <= first) return;
                let k = Math.ceil((first - from) / every);
                for (let te = from + k * every; te <= last; te += every, k++) {
                    const e = this.rimEdges[Math.floor(F.hash2(k + idx0, 77) * this.rimEdges.length)];
                    const tau = (t - te) / 1000;
                    for (let i = 0; i < 7; i++) {
                        const h = F.hash2(k * 7 + i, idx0 + 5), h2 = F.hash2(i, k + idx0);
                        const along = (h - 0.5) * 0.9;
                        const x = e.x + e.ox * (0.1 + 0.25 * tau) - e.oz * along;
                        const z = e.z + e.oz * (0.1 + 0.25 * tau) + e.ox * along;
                        const y = top - (0.6 + 0.8 * h2) * tau * tau * 1.2;
                        const c = 0.35 * lit + 0.05;
                        dust.push(x, y, z, c, c * 0.9, c * 0.8, 0.05 + 0.12 * h2 + 0.08 * tau, 0.55 * Math.max(0, 1 - tau / 3.5));
                    }
                }
            };
            ev(A.unrest + 4000, A.breath, this.cfg.fx.dustEveryMsUnrest || 420, 0);
            ev(A.breath, A.break, this.cfg.fx.dustEveryMsBreath || 160, 50000);
        }

        // Embers from lava, magic and hearts.
        for (const src of this.emberSources) {
            const tile = src.tile;
            if (!tile.mesh.visible) continue;
            const amt = src.kind === 'mountain' ? s.mountainHeart : src.kind === 'side' ? s.sideHearts : s.matGlow * s.landedAmt(tile);
            if (amt <= 0.01) continue;
            this.board.worldTop(tile.coord, v);
            const col = src.kind === 'mountain' ? X.heartColor
                : src.kind === 'side' ? ((this.heartByCoord.get(tile.coord) || {}).curColor || X.sideHeartColor)
                : (X.materials[src.kind] || X.materials.lava).color;
            for (let i = 0; i < src.n; i++) {
                const h = F.hash2(i, tile.q * 53 + tile.r * 11);
                const P = 3.2 + 1.6 * h;
                const age = ((ts + h * 17) % P) / P;
                const ang = h * 6.283 + age * 2.2;
                const rad = 0.15 + 0.55 * F.hash2(i + 9, tile.r * 29 + tile.q);
                const x = v.x + Math.cos(ang) * rad + 0.25 * Math.sin(ts * 1.3 + i);
                const z = v.z + Math.sin(ang) * rad + 0.25 * Math.cos(ts * 1.1 + i);
                const y = v.y + 0.05 + age * (src.kind === 'magic' ? 1.0 : 2.0);
                const a = Math.sin(Math.PI * age) * amt * (src.kind === 'magic' ? 0.9 : 1.2);
                add.push(x, y, z, col[0], col[1], col[2], 0.03 + 0.03 * h, a);
            }
        }

        // Act 1: sparks drifting in toward the gathering heart glow.
        if (s.voidGlow > 0.01 && t < A.heartDrop + 4000) {
            const gather = Math.min(1, t / A.heartDrop);
            for (let i = 0; i < 160; i++) {
                const h = F.hash2(i, 901), h2 = F.hash2(i, 902), h3 = F.hash2(i, 903);
                const P = 7 + 6 * h;                        // seconds per inward journey
                const age = ((ts + h2 * 40) % P) / P;       // 0 = far out, 1 = arrived
                const r0 = 3 + 9 * h3;
                const rad = r0 * (1 - age) * (1 - 0.35 * gather) + 0.15;
                const ang = h * 6.283 + age * (1.5 + h2 * 2);
                const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
                const y = top + 0.15 + (1 - age) * (0.4 + 1.6 * h2) + 0.25 * Math.sin(ts * 0.8 + i);
                const a = Math.sin(Math.PI * age) * s.voidGlow * 0.9;
                add.push(x, y, z, 0.45, 0.8, 1.0, 0.025 + 0.025 * h2, a);
            }
        }

        // Motes: a box of specks that always surrounds the camera.
        const box = 16, nM = this.cfg.atmosphere.motes;
        const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
        const ma = s.moteAmt;
        if (ma > 0.01) {
            for (let i = 0; i < nM; i++) {
                const hx = F.hash2(i, 1), hy = F.hash2(i, 2), hz = F.hash2(i, 3);
                const wx = hx * box + ts * 0.09 + Math.sin(ts * 0.3 + i) * 0.2;
                const wy = hy * box + ts * 0.03;
                const wz = hz * box + ts * 0.05;
                const x = cx + (((wx - cx) % box) + box) % box - box / 2;
                const y = cy + (((wy - cy) % box) + box) % box - box / 2;
                const z = cz + (((wz - cz) % box) + box) % box - box / 2;
                if (y < top - 0.2) continue;
                const tw = 0.6 + 0.4 * Math.sin(ts * (0.7 + hx) + i);
                add.push(x, y, z, 1.0, 0.86, 0.66, 0.012 + 0.014 * hy, 0.22 * ma * tw);
            }
        }
        add.end(); dust.end();
    }
}
