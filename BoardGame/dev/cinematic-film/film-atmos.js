// BoardGame/dev/cinematic-film/film-atmos.js
// Air: stacked horizontal fog sheets drifting over the board (lit by the
// hearts and other glow sources, which reads as volumetric light) and a few
// soft light shafts falling along the key light's direction.
import * as THREE from 'three';
import { LAYER_FX } from './film-stage.js';
import { noiseTexture } from './film-textures.js';

const MAX_GLOWS = 8;

const SHEET_VS = `
varying vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const SHEET_FS = `
uniform sampler2D uNoise; uniform vec2 uOff; uniform vec2 uOff2; uniform float uOpacity; uniform vec3 uColor;
uniform vec3 uCam; uniform vec3 uGlowPos[${MAX_GLOWS}]; uniform vec3 uGlowCol[${MAX_GLOWS}];
uniform float uSky; uniform vec3 uSkyCol;
varying vec3 vW;
void main() {
  float n = texture2D(uNoise, vW.xz * 0.035 + uOff).r * 0.65 + texture2D(uNoise, vW.xz * 0.09 + uOff2).r * 0.35;
  float a = smoothstep(0.38, 0.9, n) * uOpacity;
  float rad = length(vW.xz);
  a *= 1.0 - smoothstep(18.0, 34.0, rad);                    // no visible sheet border
  float dc = distance(vW, uCam);
  a *= smoothstep(0.4, 3.0, dc);                       // never a wall in front of the lens
  a *= mix(0.18, 1.0, smoothstep(0.05, 0.5, abs(normalize(vW - uCam).y))); // edge-on sheets stay thin
  vec3 c = uColor;
  for (int i = 0; i < ${MAX_GLOWS}; i++) {
    float d = distance(vW, uGlowPos[i]);
    c += uGlowCol[i] / (1.0 + d * d * 0.35);
  }
  // Lightning: the sky lights the whole sheet, denser fog catches more of it.
  c += uSkyCol * uSky * 0.5 * (0.4 + 0.6 * n);
  a *= 1.0 + 0.6 * uSky;
  if (a < 0.002) discard;
  gl_FragColor = vec4(c * a, a);
}`;

const SHAFT_VS = `
varying vec3 vN; varying vec3 vV; varying float vY;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  vY = uv.y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const SHAFT_FS = `
uniform float uAmt; uniform vec3 uColor; uniform float uPhase;
varying vec3 vN; varying vec3 vV; varying float vY;
void main() {
  float facing = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
  float along = smoothstep(0.0, 0.35, vY) * (1.0 - smoothstep(0.55, 1.0, vY));
  float a = facing * along * uAmt * (0.8 + 0.2 * sin(uPhase + vY * 6.0));
  if (a < 0.002) discard;
  gl_FragColor = vec4(uColor * a, 1.0);
}`;

export class FilmAtmos {
    constructor(scene, cfg, keyLight) {
        this.cfg = cfg;
        const noise = noiseTexture(512, 21, { octaves: 5, scale: 4 });
        noise.colorSpace = THREE.NoColorSpace;
        this.glowPos = Array.from({ length: MAX_GLOWS }, () => new THREE.Vector3(0, -100, 0));
        this.glowCol = Array.from({ length: MAX_GLOWS }, () => new THREE.Color(0, 0, 0));
        this.sheets = [];
        const n = cfg.atmosphere.fogSheets;
        for (let i = 0; i < n; i++) {
            const mat = new THREE.ShaderMaterial({
                vertexShader: SHEET_VS, fragmentShader: SHEET_FS,
                uniforms: {
                    uNoise: { value: noise }, uOff: { value: new THREE.Vector2() }, uOff2: { value: new THREE.Vector2() },
                    uOpacity: { value: 0.08 }, uColor: { value: new THREE.Color(0.16, 0.19, 0.25) },
                    uCam: { value: new THREE.Vector3() },
                    uGlowPos: { value: this.glowPos }, uGlowCol: { value: this.glowCol },
                    uSky: { value: 0 }, uSkyCol: { value: new THREE.Color().fromArray((cfg.lightning && cfg.lightning.color) || [0.72, 0.82, 1]) }
                },
                transparent: true, depthWrite: false, side: THREE.DoubleSide,
                blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor
            });
            const m = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), mat);
            m.rotation.x = -Math.PI / 2;
            m.position.y = 0.35 + i * 0.42 + (i % 2) * 0.13;
            m.layers.set(LAYER_FX);
            m.renderOrder = 1;
            scene.add(m);
            this.sheets.push({ mesh: m, mat, seed: i * 0.37 });
        }

        // Shafts along the key light direction.
        this.shafts = [];
        const dir = new THREE.Vector3().subVectors(keyLight.position, keyLight.target.position).normalize();
        const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const spots = [[-3, 2], [4, -3], [1, 5], [-6, -4], [6, 3], [-1, -7]].slice(0, cfg.atmosphere.shafts);
        spots.forEach(([x, z], i) => {
            const mat = new THREE.ShaderMaterial({
                vertexShader: SHAFT_VS, fragmentShader: SHAFT_FS,
                uniforms: { uAmt: { value: 0 }, uColor: { value: new THREE.Color(1.0, 0.86, 0.66) }, uPhase: { value: 0 } },
                transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
            });
            const g = new THREE.CylinderGeometry(0.5 + (i % 3) * 0.3, 2.2 + (i % 2), 36, 40, 1, true);
            g.translate(0, 18, 0); // base at the board, reaching up to the light
            const m = new THREE.Mesh(g, mat);
            m.position.set(x, 0, z);
            m.quaternion.copy(quat);
            m.layers.set(LAYER_FX);
            scene.add(m);
            this.shafts.push({ mesh: m, mat, seed: i * 1.7 });
        });
    }

    /** glows: [{pos:Vector3, color:[r,g,b], amt}] (up to 8). */
    update(t, s, cam, glows) {
        const ts = t / 1000;
        for (let i = 0; i < MAX_GLOWS; i++) {
            const g = glows[i];
            if (g && g.amt > 0) { this.glowPos[i].copy(g.pos); this.glowCol[i].setRGB(g.color[0] * g.amt, g.color[1] * g.amt, g.color[2] * g.amt); }
            else { this.glowPos[i].set(0, -100, 0); this.glowCol[i].setRGB(0, 0, 0); }
        }
        for (const sh of this.sheets) {
            const u = sh.mat.uniforms;
            u.uOff.value.set(ts * 0.004 + sh.seed, ts * 0.0025 - sh.seed * 0.5);
            u.uOff2.value.set(-ts * 0.006 + sh.seed * 2, ts * 0.004 + sh.seed);
            u.uOpacity.value = s.fogSheet;
            u.uSky.value = s.lightning || 0;
            u.uColor.value.setRGB(0.12 + 0.1 * s.ambientLift, 0.15 + 0.1 * s.ambientLift, 0.2 + 0.1 * s.ambientLift);
            u.uCam.value.copy(cam.position);
        }
        for (const sh of this.shafts) {
            sh.mat.uniforms.uAmt.value = s.shafts * (0.7 + 0.3 * Math.sin(ts * 0.21 + sh.seed));
            sh.mat.uniforms.uPhase.value = ts * 0.4 + sh.seed;
        }
    }
}
