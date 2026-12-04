// BoardGame/dev/cinematic-film/film-post.js
// Post chain at supersampled resolution (ss x 1920x1080):
//   scene -> depth of field (photographic CoC) -> bloom -> tone map/sRGB
// then motion blur by accumulating sub-frames in a float target, and a final
// composite to the 1920x1080 canvas: box downsample, colour grade, anamorphic
// lens flare, flash, vignette, film grain and letterbox bars. Doing the grade
// in the page (not ffmpeg) keeps --stills identical to the video.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const ACCUM_FS = `
uniform sampler2D tSrc; uniform float uWeight; varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(tSrc, vUv).rgb * uWeight, 1.0); }`;

const COMPOSITE_FS = `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uSS;
uniform float uContrast; uniform float uSaturation; uniform float uWarmth;
uniform float uVignette; uniform float uGrain; uniform float uFrame;
uniform float uBars; uniform float uBarsH; uniform float uFlash; uniform vec3 uFlashCol; uniform float uFade;
uniform vec2 uFlarePos; uniform float uFlare; uniform vec3 uFlareCol; uniform float uAspect;
varying vec2 vUv;
// Integer hash (pcg3d). A float hash on whole-pixel inputs correlated along
// rows in some frames and drew faint stripes and blocks into the grain.
float hash(vec2 p, float f) {
  uvec3 v = uvec3(uvec2(ivec2(p)), uint(f));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return float(v.x) / 4294967296.0;
}
void main() {
  // Box downsample of the ss x ss block under this pixel.
  vec3 c = vec3(0.0);
  float n = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    if (float(x) >= uSS || float(y) >= uSS) continue;
    vec2 o = (vec2(float(x), float(y)) + 0.5 - uSS * 0.5) * uTexel;
    c += texture2D(tSrc, vUv + o).rgb; n += 1.0;
  }
  c /= n;
  // Lens flare: anamorphic streak + halo + two ghosts mirrored through the centre.
  if (uFlare > 0.001) {
    vec2 d = vUv - uFlarePos; d.x *= uAspect;
    float streak = exp(-abs(d.y) * 260.0) * exp(-abs(d.x) * 1.6);
    float halo = exp(-length(d) * 9.0) * 0.6;
    vec2 g1 = vUv - (vec2(1.0) - uFlarePos) ; g1.x *= uAspect;
    vec2 g2 = vUv - mix(uFlarePos, vec2(0.5), 1.6); g2.x *= uAspect;
    float ghost = (1.0 - smoothstep(0.0, 0.06, length(g1))) * 0.12 + (1.0 - smoothstep(0.0, 0.03, length(g2))) * 0.1;
    c += uFlareCol * uFlare * (streak * 0.9 + halo) + vec3(0.6, 0.8, 1.0) * ghost * uFlare;
  }
  c += uFlashCol * uFlash;
  // Grade: contrast around mid grey, saturation, split-tone by warmth.
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(L), c, uSaturation);
  c = (c - 0.5) * uContrast + 0.5;
  vec3 shadowTint = mix(vec3(-0.012, 0.004, 0.022), vec3(-0.004, 0.0, 0.01), clamp(uWarmth + 0.5, 0.0, 1.0));
  vec3 highTint = mix(vec3(-0.01, 0.0, 0.02), vec3(0.03, 0.012, -0.02), clamp(uWarmth * 0.5 + 0.5, 0.0, 1.0));
  c += mix(shadowTint, highTint, smoothstep(0.0, 1.0, L));
  // Vignette.
  vec2 v = (vUv - 0.5) * vec2(uAspect, 1.0);
  c *= 1.0 - uVignette * smoothstep(0.35, 1.05, length(v));
  // Grain (luma-weighted, stronger in the mids).
  // 3x3-pixel grain cells at 1080p: per-pixel white noise cost x5 in bitrate.
  float g = hash(floor(vUv * vec2(640.0, 360.0)), uFrame) - 0.5;
  c += g * uGrain * (0.6 + 0.8 * L * (1.0 - L));
  c *= uFade;
  // Letterbox.
  float bh = uBarsH * uBars;
  if (vUv.y < bh || vUv.y > 1.0 - bh) c = vec3(0.0);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const QUAD_VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class FilmPost {
    constructor(stage, W, H, cfg) {
        const P = cfg.post;
        this.cfg = cfg;
        this.W = W; this.H = H;
        this.ss = Math.max(1, Math.min(4, Math.round(P.ss)));
        const iw = W * this.ss, ih = H * this.ss;
        const { renderer, scene, camera, depthCamera } = stage;
        this.renderer = renderer;

        const rt = new THREE.WebGLRenderTarget(iw, ih, { type: THREE.HalfFloatType, samples: 4 });
        this.composer = new EffectComposer(renderer, rt);
        this.composer.setPixelRatio(1);
        this.composer.setSize(iw, ih);
        this.composer.renderToScreen = false;
        this.composer.addPass(new RenderPass(scene, camera));

        this.bokeh = new BokehPass(scene, depthCamera, { focus: 10, aperture: P.aperture, maxblur: P.maxBlur });
        // Photographic circle of confusion: blur ~ |1 - focus/z|, strong in
        // front of the focus plane, saturating behind it.
        const fs = this.bokeh.materialBokeh.fragmentShader;
        const patched = fs.replace(/float factor = \( focus \+ viewZ \);[^\n]*/,
            'float zz = max(-viewZ, 0.001); float factor = (zz - focus) / zz * 20.0;');
        if (patched === fs) console.warn('[FilmPost] BokehShader patch did not apply; linear DOF in use');
        this.bokeh.materialBokeh.fragmentShader = patched;
        this.bokeh.materialBokeh.needsUpdate = true;
        this.composer.addPass(this.bokeh);

        this.bloom = new UnrealBloomPass(new THREE.Vector2(iw, ih), 0.8, P.bloomRadius, P.bloomThreshold);
        this.composer.addPass(this.bloom);
        this.composer.addPass(new OutputPass());

        this.accum = new THREE.WebGLRenderTarget(iw, ih, { type: THREE.HalfFloatType, depthBuffer: false });
        this.accumQuad = new FullScreenQuad(new THREE.ShaderMaterial({
            vertexShader: QUAD_VS, fragmentShader: ACCUM_FS,
            uniforms: { tSrc: { value: null }, uWeight: { value: 1 } },
            blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
            depthTest: false, depthWrite: false
        }));
        this.compMat = new THREE.ShaderMaterial({
            vertexShader: QUAD_VS, fragmentShader: COMPOSITE_FS,
            uniforms: {
                tSrc: { value: this.accum.texture }, uTexel: { value: new THREE.Vector2(1 / iw, 1 / ih) }, uSS: { value: this.ss },
                uContrast: { value: P.contrast }, uSaturation: { value: P.saturation }, uWarmth: { value: 0 },
                uVignette: { value: P.vignette }, uGrain: { value: P.grain }, uFrame: { value: 0 },
                uBars: { value: 1 }, uBarsH: { value: Math.max(0, (1 - (W / H) / P.barsAspect) / 2) },
                uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color(1, 1, 1) }, uFade: { value: 1 },
                uFlarePos: { value: new THREE.Vector2(0.5, 0.5) }, uFlare: { value: 0 },
                uFlareCol: { value: new THREE.Color(0.6, 0.85, 1.0) }, uAspect: { value: W / H }
            },
            depthTest: false, depthWrite: false
        });
        this.compQuad = new FullScreenQuad(this.compMat);

        // Double buffer for the offline renderer: a finished frame can be
        // composited here while the canvas still holds the previous frame
        // that Chrome is busy capturing; present() then copies it over.
        // 8-bit like the canvas, so the copy is bit-exact.
        this.presentRT = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false, type: THREE.UnsignedByteType });
        this.copyQuad = new FullScreenQuad(new THREE.ShaderMaterial({
            vertexShader: QUAD_VS,
            fragmentShader: 'uniform sampler2D tSrc; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tSrc, vUv); }',
            uniforms: { tSrc: { value: this.presentRT.texture } },
            depthTest: false, depthWrite: false
        }));
    }

    /** Copy the buffered frame to the canvas. */
    present() {
        this.renderer.setRenderTarget(null);
        this.renderer.setViewport(0, 0, this.W, this.H);
        this.copyQuad.render(this.renderer);
    }

    /** Lens/bloom parameters for the next sub-frame. */
    setLens({ focus, aperture, bloom }) {
        const u = this.bokeh.uniforms;
        u.focus.value = focus;
        u.aperture.value = aperture;
        u.maxblur.value = this.cfg.post.maxBlur;
        this.bloom.strength = bloom;
    }

    beginFrame() {
        const r = this.renderer;
        r.setRenderTarget(this.accum);
        r.setClearColor(0x000000, 1);
        r.clear(true, false, false);
    }

    /** Render the scene once and add it to the accumulation with weight w. */
    addSubframe(w) {
        this.composer.render();
        const src = this.composer.readBuffer.texture;
        this.accumQuad.material.uniforms.tSrc.value = src;
        this.accumQuad.material.uniforms.uWeight.value = w;
        this.renderer.setRenderTarget(this.accum);
        // autoClear would wipe the earlier sub-frames: accumulate instead.
        const auto = this.renderer.autoClear;
        this.renderer.autoClear = false;
        this.accumQuad.render(this.renderer);
        this.renderer.autoClear = auto;
    }

    /** Composite the accumulated frame to the canvas (or, with toBuffer, to the present buffer). */
    endFrame(g, toBuffer = false) {
        const u = this.compMat.uniforms;
        u.uWarmth.value = g.warmth;
        u.uFrame.value = g.frame;
        u.uBars.value = g.bars;
        u.uFlash.value = g.flash;
        if (g.flashCol) u.uFlashCol.value.setRGB(g.flashCol[0], g.flashCol[1], g.flashCol[2]); else u.uFlashCol.value.setRGB(1, 1, 1);
        u.uFade.value = g.fade;
        u.uFlare.value = g.flare;
        if (g.flarePos) u.uFlarePos.value.copy(g.flarePos);
        if (g.flareCol) u.uFlareCol.value.copy(g.flareCol);
        this.renderer.setRenderTarget(toBuffer ? this.presentRT : null);
        this.renderer.setViewport(0, 0, this.W, this.H);
        this.compQuad.render(this.renderer);
    }
}
