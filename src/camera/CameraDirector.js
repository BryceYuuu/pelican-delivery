// 镜头导演：把关键帧状态换算成相机位姿，并叠加手持微动、震动和“透视→正交”的平面化混合。
import * as THREE from 'three';
import { DEG, vnoise2, clamp } from '../core/math.js';
import { Track } from './keyframes.js';
import { INTRO_KEYS } from './introKeys.js';

export class CameraDirector {
  constructor(camera) {
    this.camera = camera;
    this.track = new Track(INTRO_KEYS);
    this.state = { ...INTRO_KEYS[0] };
    this.target = new THREE.Vector3();
    this.shake = 0;        // 冲击震动（trauma，0..1）
    this.handheld = 0.25;  // 手持微动幅度
    this.flat = 0;         // 0 = 透视，1 = 正交（平面化）
    this.focusDistance = 20;
    this._ortho = new THREE.Matrix4();
    this._shakeT = 0;
  }

  setTime(t) {
    Object.assign(this.state, this.track.at(t));
  }

  addShake(amount) {
    this.shake = clamp(this.shake + amount, 0, 1);
  }

  /**
   * @param anchor 鹈鹕的世界坐标
   * @param time   真实时间（秒），用于手持微动
   */
  apply(anchor, time, dt = 0) {
    const s = this.state;
    const cam = this.camera;
    const hh = this.handheld;
    const az = (s.az + hh * 0.4 * vnoise2(time * 0.23, 3.1)) * DEG;
    const el = (s.el + hh * 0.25 * vnoise2(time * 0.19, 9.7)) * DEG;
    const dist = s.dist * (1 + hh * 0.012 * vnoise2(time * 0.17, 5.3));

    this.target.set(anchor.x + s.tx, anchor.y + s.ty, anchor.z + s.tz);
    const ce = Math.cos(el);
    cam.position.set(
      this.target.x + dist * ce * Math.cos(az),
      this.target.y + dist * Math.sin(el),
      this.target.z + dist * ce * Math.sin(az),
    );
    // 球坐标的自然“上方向”，在正俯视时也不会退化
    cam.up.set(-Math.sin(el) * Math.cos(az), Math.cos(el), -Math.sin(el) * Math.sin(az));
    cam.lookAt(this.target);

    let roll = (s.roll + hh * 0.3 * vnoise2(time * 0.21, 7.9)) * DEG;
    if (this.shake > 0) {
      this._shakeT += dt * 34;
      const k = this.shake * this.shake;
      roll += k * 0.02 * vnoise2(this._shakeT, 1.3);
      cam.position.x += k * 0.12 * vnoise2(this._shakeT, 2.9);
      cam.position.y += k * 0.12 * vnoise2(this._shakeT, 4.1);
      cam.rotateX(k * 0.012 * vnoise2(this._shakeT, 6.7));
      this.shake = Math.max(0, this.shake - dt * 1.9);
    }
    cam.rotateZ(roll);
    cam.updateMatrixWorld(true);

    this.focusDistance = cam.position.distanceTo(this.target);

    // 投影：透视矩阵与“目标距离处的等效正交矩阵”按 flat 混合
    cam.fov = s.fov;
    cam.near = 0.1;
    cam.far = 9000;
    cam.updateProjectionMatrix();
    if (this.flat > 0.001) {
      const halfH = this.focusDistance * Math.tan((s.fov * DEG) / 2);
      const halfW = halfH * cam.aspect;
      this._ortho.makeOrthographic(-halfW, halfW, halfH, -halfH, cam.near, cam.far);
      const e = cam.projectionMatrix.elements;
      const o = this._ortho.elements;
      for (let i = 0; i < 16; i++) e[i] += (o[i] - e[i]) * this.flat;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
  }
}
