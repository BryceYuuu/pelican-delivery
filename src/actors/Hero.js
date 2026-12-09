// 主角：鹈鹕 + 自行车。
//
// ── 主角模型契约（以后换成正式 GLB 模型时，只需实现同样的接口）────────────────
//   root: THREE.Object3D
//       原点 = 两轮中点的地面；+X 前进方向；+Y 向上；单位 = 米。
//   anchors: { saddle, gripL, gripR, rearBasket, frontBasket, focus }
//       root 局部坐标里的关键挂点（坐垫、左右握把、前后外卖箱、视觉中心）。
//   update(pose)
//       pose = { dt, time, speed, speed01, accel, steer, timeScale }
//       由外部按骑行状态驱动：车轮/曲柄转动、踩踏、身体起伏、惯性摆动等。
//   reset()
//       回到初始状态（确定性跳转时使用）。
// ──────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { Bicycle, BIKE } from './hero/Bicycle.js';
import { Pelican } from './hero/Pelican.js';
import { LANE_Z, RIDE_MIN_X, RIDE_MAX_X, roadHeight, roadSlope } from '../world/layout.js';
import { HERO_X0 } from '../world/stages.js';
import { markHeroMaterial } from '../render/PostPipeline.js';
import { clamp, damp, Spring } from '../core/math.js';

const GEAR = 2.4; // 车轮转 2.4 圈，曲柄转 1 圈

/**
 * 玩家横向操控（只在车道内活动）：
 *   speed  最大横移速度（米/秒）
 *   accel  按住方向键时的加速度
 *   brake  松开方向键后的减速度
 *   limit  车身中心允许的 |z| 上限（路沿在 ±4.5，留 0.5 m 余量）
 */
export const STEER = { speed: 4.4, accel: 19, brake: 23, limit: 4.0 };

/** 跳跃：起跳初速度与重力（米 / 秒）。腾空约 0.75 秒，最高约 1.1 米 */
export const JUMP = { v: 6.0, g: 16 };

export function createHeroModel({ source = 'procedural', shared, url = null } = {}) {
  if (source === 'procedural') return new ProceduralHero(shared);
  if (source === 'gltf') {
    throw new Error('GLTF 主角模型尚未接入：请按 src/actors/Hero.js 顶部的模型契约实现，并在这里返回实例（url=' + url + '）');
  }
  throw new Error('未知的主角模型来源: ' + source);
}

class ProceduralHero {
  constructor(shared) {
    this.shared = shared;
    this.root = new THREE.Group();
    this.root.name = 'heroModel';
    this.bike = new Bicycle();
    this.pelican = new Pelican(shared);
    this.root.add(this.bike.group, this.pelican.root);
    this.anchors = {
      saddle: BIKE.saddle.clone(),
      gripL: BIKE.gripL.clone(),
      gripR: BIKE.gripR.clone(),
      rearBasket: BIKE.rearCrate.clone().setY(BIKE.rearCrate.y + 0.14),
      frontBasket: BIKE.frontCrate.clone().setY(BIKE.frontCrate.y + 0.13),
      focus: new THREE.Vector3(-0.1, 1.2, 0),
    };
    this._pedalR = new THREE.Vector3();
    this._pedalL = new THREE.Vector3();
    this.sway = new Spring(90, 7);
    this.reset();
  }

  reset() {
    this.wheelAngle = 0;
    this.crankAngle = 0.6;
    this.sway.reset(0);
    this.pelican.resetSprings();
    this.update({ dt: 0, time: 0, speed: 0, speed01: 0, accel: 0, steer: 0, timeScale: 1 });
  }

  update({ dt, time, speed, speed01, accel, steer, timeScale, secondaryMotion = 1 }) {
    const omega = speed / BIKE.R;
    this.wheelAngle += omega * dt;
    this.crankAngle += (omega / GEAR) * dt;
    this.sway.target = -accel * 0.012;
    if (dt > 0) this.sway.step(dt);
    this.bike.setPose({
      wheelAngle: this.wheelAngle,
      crankAngle: this.crankAngle,
      steer,
      spin: omega * timeScale,
      rearSway: this.sway.x,
      frontSway: this.sway.x * 0.6,
    });
    this.bike.pedalPosition(0, this._pedalR);
    this.bike.pedalPosition(1, this._pedalL);
    this.pelican.update(dt, {
      crankAngle: this.crankAngle,
      crankRate: omega / GEAR,
      secondaryMotion,
      pedalR: this._pedalR,
      pedalL: this._pedalL,
      speed01,
      accel,
      time,
    });
    // 羽毛与围巾随风速变化
    this.shared.uFlutter.value = 0.25 + speed01 * 0.8;
    this.shared.uLift.value = speed01 * 0.5;
    this.shared.uWind.value = 0.25 + speed01 * 0.75;
  }
}

export class Hero {
  constructor(shared, { source = 'procedural', url = null, weave = 0.3 } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'hero';
    this.model = createHeroModel({ source, shared, url });
    this.group.add(this.model.root);
    const opaqueMaterials = new Set();
    this.group.traverse((object) => {
      if (!object.isMesh) return;
      for (const material of [object.material].flat()) {
        if (!material.transparent) opaqueMaterials.add(material);
      }
    });
    for (const material of opaqueMaterials) markHeroMaterial(material);

    // 上帝视角里的“主角定位光环”：帮助在俯视的沙盘里一眼找到鹈鹕（由 App 按开场时间驱动）
    const ringMat = () =>
      new THREE.MeshBasicMaterial({ color: 0x4fe3d2, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const ringGeo = new THREE.RingGeometry(1.4, 1.56, 56).rotateX(-Math.PI / 2);
    this.marker = new THREE.Group();
    this.markerRing = new THREE.Mesh(ringGeo, ringMat());
    this.markerPulse = new THREE.Mesh(ringGeo, ringMat());
    this.marker.add(this.markerRing, this.markerPulse);
    this.marker.position.y = 0.07;
    this.marker.visible = false;
    this.markerAmount = 0;
    this.group.add(this.marker);
    this.position = this.group.position;
    this.weave = weave;
    this.speed = 8;
    this.reset();
  }

  /** @param lateral 起始横向偏移（相对车道中心，米）；默认在车道中心 */
  reset(lateral = 0) {
    this.x = HERO_X0; // 世界 x 必须与展开坐标 u = HERO_X0 + travel 一致
    this.lateral = lateral; // 玩家操控的横向偏移（相对车道中心，米）
    this.z = LANE_Z + lateral;
    this.lateralV = 0;     // 横向速度（米/秒）
    this.jumpY = 0;        // 离地高度（米）
    this.jumpV = 0;        // 竖直速度（米/秒）
    this.jumpPitch = 0;    // 腾空时的抬头 / 低头
    this.wobble = 0;       // 落地 / 撞击后的车身晃动幅度
    this.justLanded = false; // 本帧是否刚刚落地（供音效使用）
    this.roadPitch = 0;    // 路面坡度带来的俯仰（镜头只跟随这一项）
    this.travel = 0;
    this.accel = 0;
    this.speed = 8;
    this.lean = 0;
    this.model.reset();
    this.update(0, 0, 1, 0.45);
  }

  /** 起跳（只有落地状态才有效），返回是否真的起跳 */
  jump() {
    if (this.jumpY > 0 || this.jumpV > 0) return false;
    this.jumpV = JUMP.v;
    return true;
  }

  /** 撞上障碍：车身左右晃动（strength 0..1） */
  hit(strength = 1) {
    this.wobble = Math.max(this.wobble, 0.14 * strength);
  }

  /**
   * @param dt 模拟时间步长  @param sim 模拟时间  @param timeScale 当前时间变速
   * @param steer 玩家横移方向：-1 海侧（左）、+1 靠山侧（右）、0 不动
   */
  update(dt, sim, timeScale = 1, secondaryMotion = 1, steer = 0, clearance = null) {
    this.justLanded = false;
    this.x += this.speed * dt;
    this.travel += this.speed * dt;
    if (this.x > RIDE_MAX_X) this.x -= RIDE_MAX_X - RIDE_MIN_X;

    // 玩家横向操控：按住方向键加速横移，松开后刹停；靠边时速度清零，不会骑上路沿。
    const targetV = clamp(steer, -1, 1) * STEER.speed;
    const maxDv = (Math.abs(targetV) > 1e-6 ? STEER.accel : STEER.brake) * dt;
    this.lateralV += clamp(targetV - this.lateralV, -maxDv, maxDv);
    this.lateral += this.lateralV * dt;
    const weaveMax = this.weave * 1.35;                       // 自动摆动的最大幅度
    const maxLateral = STEER.limit - weaveMax - LANE_Z;       // 靠山侧（+z）
    const minLateral = -(STEER.limit - weaveMax + LANE_Z);    // 海侧（-z）
    if (this.lateral > maxLateral) {
      this.lateral = maxLateral;
      if (this.lateralV > 0) this.lateralV = 0;
    }
    if (this.lateral < minLateral) {
      this.lateral = minLateral;
      if (this.lateralV < 0) this.lateralV = 0;
    }

    // 跳跃：竖直速度积分；落地瞬间给一次轻微晃动
    if (this.jumpV !== 0 || this.jumpY > 0) {
      this.jumpV -= JUMP.g * dt;
      this.jumpY += this.jumpV * dt;
      if (this.jumpY <= 0) {
        this.jumpY = 0;
        this.jumpV = 0;
        this.wobble = Math.max(this.wobble, 0.05);
        this.justLanded = true;
      }
    }
    // 腾空时的俯仰：起跳抬头、落地前低头
    const air = this.jumpY > 0 ? clamp(this.jumpV / JUMP.v, -1, 1) : 0;
    this.jumpPitch = damp(this.jumpPitch, air * 0.16, 16, dt);
    this.wobble *= Math.exp(-4.2 * dt);

    // 用路径的解析导数算转向与侧倾，避免暂停、回放或变速时差分放大。
    const a = sim * 0.55;
    const b = sim * 1.3 + 1.0;
    const amplitude = this.weave * secondaryMotion;
    let z = LANE_Z + this.lateral + amplitude * (Math.sin(a) + 0.35 * Math.sin(b));
    const vz = amplitude * (0.55 * Math.cos(a) + 0.455 * Math.cos(b));
    const az = -amplitude * (0.3025 * Math.sin(a) + 0.5915 * Math.sin(b));
    if (clearance) {
      const safeZ = clamp(z, clearance.x, clearance.y);
      if (safeZ !== z) {
        this.lateral += safeZ - z;
        if ((z - safeZ) * this.lateralV > 0) this.lateralV = 0;
        z = safeZ;
      }
    }
    this.z = z;
    // 玩家横移带来的侧倾：横移速度越大，车身越向移动方向压下去
    this.lean = clamp(az * 0.22 + vz * 0.05 + this.lateralV * 0.035 + Math.sin(sim * 38) * this.wobble, -0.32, 0.32);

    this.roadPitch = Math.atan(roadSlope(this.x));
    // 俯仰绕两轮中点旋转，会把低的那只轮子压进路面（落地瞬间前轮会陷进去约 9 cm）。
    // 按轮心位置与轮胎半径算出最低点的高度差，把它托回地面：
    // 最低点 = -|轮心 x|·|sin p| + R·cos p - R，所以补偿量 = R(1 - cos p) + |轮心 x|·|sin p|。
    // 路面坡度本身是贴合的（路面也按同一角度倾斜），不需要补偿。
    const p = this.jumpPitch;
    const tireLift = BIKE.R * (1 - Math.cos(p)) + Math.abs(BIKE.frontHub.x) * Math.abs(Math.sin(p));
    this.group.position.set(this.x, roadHeight(this.x) + this.jumpY + tireLift, z);
    // 侧倾 + 随路面坡度俯仰（坡顶前后车身会明显抬头 / 低头）+ 腾空时的抬头 / 低头
    this.group.rotation.set(this.lean, 0, this.roadPitch + this.jumpPitch);

    const ma = this.markerAmount;
    this.marker.visible = ma > 0.002;
    if (this.marker.visible) {
      const ph = (sim * 0.8) % 1;
      this.markerRing.material.opacity = ma * 0.8;
      this.markerPulse.scale.setScalar(1 + ph * 0.9);
      this.markerPulse.material.opacity = ma * 0.5 * (1 - ph);
    }

    this.model.update({
      dt,
      time: sim,
      speed: this.speed,
      speed01: clamp(this.speed / 12),
      accel: this.accel || 0,
      // 车把绕 +Y 正转会让车轮指向 -Z（画面左侧），所以这里取负：向右横移时车轮向右
      steer: -Math.atan2(vz + this.lateralV, Math.max(1, this.speed)),
      timeScale,
      secondaryMotion,
    });
  }
}
