// BoardGame/dev/cinematic-film/film-camera.js
// Turns a FilmScript pose into the three.js camera: orbit-style placement
// around a target (dist/pitch/yaw), a basis built from yaw so a straight-down
// shot never flips, plus handheld drift and impact shake on top. Returns the
// focus distance for depth of field (pose.f scales it for focus pulls).
import * as THREE from 'three';

const F = window.FilmScript;
const DEG = Math.PI / 180;

export class FilmCamera {
    constructor(camera, depthCamera, baseY) {
        this.camera = camera;
        this.depthCamera = depthCamera;
        this.baseY = baseY;
        this._m = new THREE.Matrix4();
        this._target = new THREE.Vector3();
        this._pos = new THREE.Vector3();
        this._f = new THREE.Vector3();
        this._r = new THREE.Vector3();
        this._u = new THREE.Vector3();
        this._b = new THREE.Vector3();
        this._q = new THREE.Quaternion();
    }

    /**
     * @param {object} pose     FilmScript pose
     * @param {number} tMs      song ms (drift/shake noise)
     * @param {number} drift    0..1 handheld amount
     * @param {{pos:number, rot:number}} shake  current shake amplitude
     * @returns {{ focus:number, target:THREE.Vector3 }}
     */
    apply(pose, tMs, drift, shake) {
        const ts = tMs / 1000;
        const pitch = Math.min(89.9, pose.pitch) * DEG, yaw = pose.yaw * DEG;
        const target = this._target.set(pose.x, this.baseY + pose.ty, pose.z);
        const cp = Math.cos(pitch);
        const pos = this._pos.set(
            target.x + pose.dist * cp * Math.sin(yaw),
            target.y + pose.dist * Math.sin(pitch),
            target.z + pose.dist * cp * Math.cos(yaw));

        // Handheld: slow positional sway + small rotations.
        const dAmp = drift * Math.min(1, pose.dist / 6) * 0.06;
        pos.x += F.wobble(1, ts * 0.6) * dAmp;
        pos.y += F.wobble(2, ts * 0.5) * dAmp * 0.6;
        pos.z += F.wobble(3, ts * 0.55) * dAmp;
        if (shake.pos > 0) {
            pos.x += F.wobble(11, ts * 31) * shake.pos;
            pos.y += F.wobble(12, ts * 29) * shake.pos;
            pos.z += F.wobble(13, ts * 33) * shake.pos;
        }

        const f = this._f.subVectors(target, pos).normalize();
        // Right vector from yaw (stable even looking straight down).
        const r = this._r.set(Math.cos(yaw), 0, -Math.sin(yaw));
        const u = this._u.crossVectors(r, f).normalize();
        r.crossVectors(f, u).normalize();
        const back = this._b.copy(f).negate();
        this._m.makeBasis(r, u, back);
        this.camera.quaternion.setFromRotationMatrix(this._m);

        const rollDeg = (pose.roll || 0)
            + drift * 0.6 * F.wobble(4, ts * 0.45)
            + shake.rot * F.wobble(14, ts * 27);
        const yawJ = drift * 0.35 * F.wobble(5, ts * 0.5) + shake.rot * 0.5 * F.wobble(15, ts * 25);
        const pitchJ = drift * 0.35 * F.wobble(6, ts * 0.43) + shake.rot * 0.5 * F.wobble(16, ts * 23);
        this._q.setFromEuler(new THREE.Euler(pitchJ * DEG, yawJ * DEG, rollDeg * DEG, 'YXZ'));
        this.camera.quaternion.multiply(this._q);

        this.camera.position.copy(pos);
        this.camera.fov = pose.fov;
        this.camera.updateProjectionMatrix();
        this.camera.updateMatrixWorld(true);

        this.depthCamera.position.copy(this.camera.position);
        this.depthCamera.quaternion.copy(this.camera.quaternion);
        this.depthCamera.fov = this.camera.fov;
        this.depthCamera.near = this.camera.near;
        this.depthCamera.far = this.camera.far;
        this.depthCamera.aspect = this.camera.aspect;
        this.depthCamera.updateProjectionMatrix();
        this.depthCamera.updateMatrixWorld(true);

        return { focus: pos.distanceTo(target) * (pose.f || 1), target };
    }
}
