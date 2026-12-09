// 游戏阶段的骑行镜头。
//
// 镜头以鹈鹕为锚点，用与开场相同的球坐标关键帧格式描述（az = 180 表示相机在鹈鹕正后方）：
//   目标点 = 鹈鹕前方 ahead 米、离地 lookY 米；相机在目标点后上方，水平距离 = ahead + back、高度 up。
//   side = 相机相对鹈鹕的横向偏移（米，正值 = 靠山一侧，负值 = 海侧）。
//          正后方看过去长嘴会被头挡住，所以默认视角要向一侧偏出；side 换算成方位角
//          az = 180 - atan2(side, ahead + back)，相机仍然精确落在 (back, up, side) 上。
//
// 三个预设（按 V 循环切换）：
//   rider  全景骑行（默认）：相机在鹈鹕后上方并向靠山一侧偏出，整只鹈鹕、自行车、长嘴和前方的路都在画面里
//   eye    第一人称：真正的眼睛视角，只看得到伸向前方的喙尖
//   chase  追尾视角：正后方贴近车尾的机位
//
// 叠加的次级运动：踩踏起伏、转弯侧倾、速度变焦（fov 随速度变宽）、冲击震动、
// 配送聚焦（focus）与结束拉远（pullBack）两个可由玩法层驱动的钩子。
import * as THREE from 'three';
import { clamp, damp } from '../core/math.js';

export const CAMERA_MODES = ['rider', 'eye', 'chase'];
export const CAMERA_LABELS = { rider: '全景骑行', eye: '第一人称', chase: '追尾视角' };

export const PRESETS = {
  //        相机相对鹈鹕的位置              目标点              视场        跟随头部的程度   横向偏移   滚转继承
  // 全景骑行：车后 4 米、离地 2.9 米，向靠山一侧偏出 2.2 米（鹈鹕在画面左侧约 40% 处，路在右前方铺开）。
  // roll = 相机继承车身侧倾 / 踩踏摆动的比例：第三人称下 0.25，否则整个画面会跟着鹈鹕左右摇。
  rider: { back: 4.0, up: 2.9, ahead: 5.0, lookY: 0.85, fov: 58, bob: 0.35, follow: 0.3, side: 2.2, roll: 0.25 },
  // 相机在头部中心前方 0.13 m、上方 0.136 m（实测：头心 (0.226, 1.772)，喙根 (0.305, 1.809)，喙尖 (0.871, 1.58)）。
  // 画面底边处的近裁剪面在 0.137 m，这个位置让喙进入画面时已经在 0.19 m 之外，
  // 不会被近裁剪面切开（否则会从切口里露出下喙顶面），喙尖落在画面下部约 30% 处。
  eye: { back: -0.357, up: 1.908, ahead: 6.0, lookY: 1.02, fov: 84, bob: 1.25, follow: 1.0, side: 0, roll: 1 },
  chase: { back: 3.5, up: 2.55, ahead: 7.0, lookY: 0.9, fov: 58, bob: 0.5, follow: 0.15, side: 0, roll: 0.25 },
};

/** 把预设换算成导演用的球坐标状态（不含起伏 / 侧倾 / 变焦等次级运动），开场末帧用它保证与游戏镜头无缝衔接 */
export function presetState(p) {
  const dx = p.ahead + p.back;
  const dy = p.up - p.lookY;
  const side = p.side || 0;
  const horiz = Math.hypot(dx, side);
  const dist = Math.hypot(horiz, dy);
  return {
    az: 180 - (Math.atan2(side, dx) * 180) / Math.PI,
    el: (Math.asin(clamp(dy / dist, -1, 1)) * 180) / Math.PI,
    dist,
    fov: p.fov,
    tx: p.ahead,
    ty: p.lookY,
    tz: 0,
    roll: 0,
  };
}

const _v = new THREE.Vector3();

/** 相机允许的最大横向位置：路沿在 ±4.5，步道上有路灯（z = ±5.9）与街道家具 */
const CAMERA_CORRIDOR = 4.5;

export class GameCamera {
  constructor() {
    this.mode = 'rider';
    this.cur = { ...PRESETS.rider };
    this.focus = 0;      // 配送聚焦：0..1，镜头向目标点推近
    this.pullBack = 0;   // 结束拉远：0..1，镜头升高拉远
    this.speedKick = 0;
    this._bobPhase = 0;
    this.state = { az: 180, el: 0, dist: 1, fov: 78, tx: 5, ty: 0.95, tz: 0, roll: 0 };
  }

  reset() {
    Object.assign(this.cur, PRESETS[this.mode] || PRESETS.rider);
    this.speedKick = 0;
    this._bobPhase = 0;
  }

  cycle() {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.mode = CAMERA_MODES[(i + 1) % CAMERA_MODES.length];
    return this.mode;
  }

  /** 切换预设（blend = 1 表示立即到位） */
  setMode(mode, blend = 1) {
    if (!PRESETS[mode]) return;
    this.mode = mode;
    if (blend >= 1) Object.assign(this.cur, PRESETS[mode]);
  }

  /** 调参用：注册一个临时预设并立即切换过去（截图比较不同机位时使用） */
  setCustom(name, preset) {
    PRESETS[name] = { side: 0, roll: 1, ...preset };
    this.mode = name;
    Object.assign(this.cur, PRESETS[name]);
  }

  /**
   * @param hero    主角（x / z / lean / model.crankAngle / speed）
   * @param dt      模拟时间步长
   * @param speed01 速度归一化（0..1）
   */
  update(hero, dt, speed01) {
    const t = PRESETS[this.mode] || PRESETS.rider;
    const k = 1 - Math.exp(-3.2 * dt);
    for (const key of ['back', 'up', 'ahead', 'lookY', 'fov', 'bob', 'follow', 'side', 'roll']) {
      this.cur[key] += (t[key] - this.cur[key]) * k;
    }
    const c = this.cur;
    // 头部相对车身的横向偏移与侧倾（车身过弯侧倾 + 踩踏时身体左右摆动）：相机按 follow 跟随
    let hz = 0;
    let roll = 0;
    const pel = hero.model && hero.model.pelican;
    if (pel) {
      pel.head.getWorldPosition(_v);
      hz = _v.z - hero.z;
      roll = (hero.lean || 0) + pel.body.rotation.x;
    }
    // 踩踏起伏：与曲柄同步，每圈两次
    this._bobPhase = hero.model ? hero.model.crankAngle : 0;
    const bob = Math.sin(this._bobPhase * 2 + 0.6) * 0.014 * c.bob;
    const sway = Math.sin(this._bobPhase) * 0.006 * c.bob;
    // 速度变焦：速度越高视场越宽（5° 的缓慢呼吸，避免整个画面突然放大缩小）
    this.speedKick = damp(this.speedKick, (speed01 - 0.667) * 1.6, 1.5, dt);
    const fov = c.fov + this.speedKick * 5;
    // 配送聚焦 / 结束拉远
    const focus = this.focus;
    const pull = this.pullBack;
    // 鹈鹕靠边时把相机的横向偏移收进路廊，否则相机会贴上步道上的路灯与长椅；
    // 侧偏收窄的同时把机位抬高一些，避免长嘴被头挡住。
    const wantSide = c.side || 0;
    const side = wantSide > 0 ? Math.max(0, Math.min(wantSide, CAMERA_CORRIDOR - hero.z)) : wantSide;
    const squeeze = wantSide > 0 ? 1 - side / wantSide : 0;
    const back = c.back * (1 - 0.28 * focus) + pull * 4.2;
    const up = c.up * (1 - 0.12 * focus) + pull * 2.4 + bob + squeeze * 0.45;
    const ahead = c.ahead * (1 - 0.35 * focus) + pull * 2.0;
    const lookY = c.lookY + pull * 0.3;
    // 车身随路面坡度俯仰：相机与目标点一起绕鹈鹕原点旋转——视角跟着车身抬头 / 低头，
    // 鹈鹕在画面里的位置保持稳定（否则上下坡时喙根会滑进近裁剪面）
    const pitch = hero.roadPitch !== undefined ? hero.roadPitch : hero.group ? hero.group.rotation.z : 0;
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const cx = -back * cp - up * sp;
    const cy = -back * sp + up * cp;
    const tx = ahead * cp - lookY * sp;
    const ty = ahead * sp + lookY * cp;
    const dx = tx - cx;
    const dy = cy - ty;
    const s = this.state;
    // 横向偏移换算成方位角：相机仍然精确落在 (−back, up, side)
    const horiz = Math.hypot(dx, side);
    s.az = 180 - (Math.atan2(side, dx) * 180) / Math.PI;
    s.dist = Math.hypot(horiz, dy);
    s.el = (Math.asin(clamp(dy / s.dist, -1, 1)) * 180) / Math.PI;
    s.fov = fov + pull * 6;
    s.tx = tx;
    s.ty = ty;
    s.tz = sway + hz * c.follow;
    s.roll = (-roll * 57.3 * c.follow + sway * 40) * (c.roll === undefined ? 1 : c.roll);
    return s;
  }
}
