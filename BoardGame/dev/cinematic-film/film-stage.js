// BoardGame/dev/cinematic-film/film-stage.js
// WebGL renderer, scene, fog and the three scene lights (sky/ground ambient,
// key spot with a moving cloud-shadow cookie, cool rim light). Nothing about
// the story lives here; film-main.js sets intensities per frame from the
// scene config's "look" keys.
import * as THREE from 'three';
import { noiseTexture } from './film-textures.js';

export const LAYER_WORLD = 0;   // opaque world: tiles (used for DOF depth)
export const LAYER_FX = 1;      // transparent fx: fog, shafts, particles, glows, cracks

export function createStage(canvas, W, H, cfg) {
    const renderer = new THREE.WebGLRenderer({
        canvas, antialias: false, preserveDrawingBuffer: true,
        powerPreference: 'high-performance', alpha: false
    });
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const fogColor = new THREE.Color().fromArray(cfg.atmosphere.fogColor);
    const scene = new THREE.Scene();
    scene.background = fogColor.clone();
    scene.fog = new THREE.FogExp2(fogColor.clone(), 0.03);

    const camera = new THREE.PerspectiveCamera(35, W / H, 0.05, 400);
    camera.layers.enable(LAYER_FX);
    // Depth-of-field depth pass sees only the opaque world, so fog sheets
    // and particles never become the "focused" surface.
    const depthCamera = camera.clone();
    depthCamera.layers.set(LAYER_WORLD);

    const hemi = new THREE.HemisphereLight(0x8aa6c8, 0x1a1410, 0.3);
    scene.add(hemi);

    // Key: a far spot so its cookie (cloud shadows) and shadow map cover the board.
    const key = new THREE.SpotLight(0xfff1dc, 2, 0, 0.42, 0.55, 0);
    key.position.set(-26, 44, 20);
    key.target.position.set(0, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    key.shadow.camera.near = 20;
    key.shadow.camera.far = 110;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.015;
    const cloud = noiseTexture(512, 7, { lo: 0.42, hi: 1.0, octaves: 5, scale: 3 });
    cloud.wrapS = cloud.wrapT = THREE.RepeatWrapping;
    cloud.colorSpace = THREE.NoColorSpace;
    key.map = cloud;
    scene.add(key, key.target);

    const rim = new THREE.DirectionalLight(0x9fc4ff, 0.8);
    rim.position.set(30, 14, -30);
    scene.add(rim);

    return { renderer, scene, camera, depthCamera, hemi, key, rim, cloud, fogColor };
}

const WARM = [1.0, 0.88, 0.72], NEUTRAL = [1.0, 0.97, 0.92], COOL = [0.72, 0.84, 1.0];

/** Per-frame lighting from an interpolated "look" sample. */
export function applyLook(stage, look, tSec, cfg) {
    const { renderer, scene, hemi, key, rim, cloud } = stage;
    renderer.toneMappingExposure = look.exposure;
    scene.fog.density = look.fog;
    hemi.intensity = look.hemi;
    key.intensity = look.key;
    rim.intensity = look.rim;
    // Warmth shifts the key between cool moonlight and warm sun.
    const w = Math.max(-1, Math.min(1, look.warmth));
    const from = w < 0 ? NEUTRAL : NEUTRAL, to = w < 0 ? COOL : WARM, a = Math.abs(w);
    key.color.setRGB(from[0] + (to[0] - from[0]) * a, from[1] + (to[1] - from[1]) * a, from[2] + (to[2] - from[2]) * a);
    const sp = cfg.atmosphere.cloudSpeed;
    cloud.offset.set(tSec * sp[0], tSec * sp[1]);
}
