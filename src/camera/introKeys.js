// 开场镜头关键帧（16 秒）。相机位置以鹈鹕为锚点的球坐标描述：
//   az   方位角（度）：0 = 正前方，90 = 靠山一侧正侧面，180 = 正后方，负值 = 海侧
//   el   仰角（度）：90 = 正上方俯视
//   dist 到目标点的距离（米）
//   fov  垂直视场角（度）
//   tx   目标点相对鹈鹕的前后偏移（米），ty 目标点高度，tz 目标点横向偏移
//   roll 镜头滚转（度）
//
// 0–7s 远景铺垫 → 7–11s 鹈鹕从镜头旁骑过（特写）→ 11.35–14.65s 贴着车轮低位环绕车身 →
// 14.65–16s 从身后直接拉开、落到骑行机位。原来的“升空 → 世界平面化 → 天空俯视 → 俯冲”整段已去掉。
// 末帧直接取自 GameCamera 的默认预设（全景骑行），这样开场结束、进入游戏时镜头不会跳变。
import { PRESETS, presetState } from './GameCamera.js';

export const INTRO_KEYS = [
  // 0–3s：极远的全景，世界很安静
  { t: 0.0, az: -1.5, el: 1.0, dist: 100, fov: 50, tx: 0, ty: 1.0, tz: 0, roll: 0 },
  { t: 3.0, az: -1.8, el: 1.1, dist: 76, fov: 44, tx: 0, ty: 1.0, tz: 0, roll: 0 },
  // 3–7s：缓慢 Dolly In + 变焦
  { t: 5.0, az: -3.0, el: 1.5, dist: 48, fov: 34, tx: 0, ty: 1.05, tz: 0, roll: 0 },
  { t: 7.0, az: -6.0, el: 2.2, dist: 22, fov: 25, tx: 0, ty: 1.1, tz: 0, roll: 0 },
  // 7–11s：镜头滑向海侧，鹈鹕从镜头旁骑过
  { t: 9.0, az: -10, el: 3.0, dist: 13, fov: 24, tx: 0, ty: 1.15, tz: 0, roll: 0 },
  { t: 10.3, az: -20, el: 3.6, dist: 7.2, fov: 28, tx: 0.1, ty: 1.1, tz: 0, roll: 0 },
  { t: 10.8, az: -22, el: 3.8, dist: 5.4, fov: 34, tx: 0.2, ty: 1.0, tz: 0, roll: -0.5 },
  // 环绕车轮，低位沿同一方向滑过车身。
  { t: 11.35, az: -4, el: 3.4, dist: 4.65, fov: 41, tx: 0.4, ty: 0.90, tz: 0, roll: -1.2 },
  { t: 12.05, az: 35, el: 2.7, dist: 4.2, fov: 46, tx: 0.38, ty: 0.84, tz: 0, roll: -1.8 },
  { t: 12.85, az: 87, el: 2.6, dist: 4.1, fov: 47, tx: 0.1, ty: 0.82, tz: 0, roll: -1.8 },
  { t: 13.65, az: 129, el: 4.7, dist: 4.7, fov: 44, tx: -0.19, ty: 0.86, tz: 0, roll: -1.0 },
  { t: 14.65, az: 163, el: 12, dist: 7.0, fov: 38, tx: 0, ty: 1.0, tz: 0, roll: 0 },
  // 不再升空俯瞰：从身后直接拉开、视角放宽，落到默认骑行机位
  { t: 16.0, ...presetState(PRESETS.rider) },
];

export const INTRO_DURATION = 16;
