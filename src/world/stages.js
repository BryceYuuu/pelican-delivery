// Stage 系统：沿路的 8 个 Stage 组成完整的一天，天色、灯光、雾、海面、调色与地面色调随骑行距离连续插值。
//
// 坐标约定：
//   u      累计骑行距离对应的“展开世界 x”（u = HERO_X0 + travel，单调递增）
//   槽位 j  展开世界 x ∈ [SLOT_X0 + 240j, SLOT_X0 + 240(j+1))，套件按槽位铺设
//   q(u)   调色板坐标：q ∈ [0,1) 是 Stage 0，之后每个 Stage 占 1
//
// 第一个 Stage（海边公路）只占槽位 0～1（展开 x < 80）：开场约 3 秒后从槽位 1 起点开始骑行，
// 约 26 秒后进入城市；之后每 240 m 换一个 Stage。天空的过渡发生在每个 Stage 的后半段，所以天色几乎一直在变。
import * as THREE from 'three';
import { smoothstep, clamp } from '../core/math.js';
import { PERIOD, SLOT_X0, STAGE_X0 } from './layout.js';

export const HERO_X0 = -160;                 // travel = 0 时鹈鹕的世界 x（= 槽位 1 起点；约 3 秒开场后正好到第一家餐厅前）
export const STAGE_COUNT = 8;
const FIRST_BLEND_X = -40;                   // 第一个过渡起点（展开 x）
const FIRST_STAGE_END = 80;                  // 第一个 Stage 结束（= 槽位 2 起点）

export const STAGES = [
  {
    id: 'seaside', name: '海边公路', sub: '破晓', set: 'seaside',
    zenith: [0.05, 0.17, 0.47], mid: [0.2, 0.43, 0.78], horizon: [0.79, 0.76, 0.73],
    sun: [1.0, 0.7, 0.4], haze: [0.78, 0.63, 0.53],
    sunAz: -60.75, sunEl: 16.2, sunDisc: 1,
    sunLight: 0xffd9a8, sunIntensity: 3.4,
    hemiSky: 0xa9c8ff, hemiGround: 0xd9b98c, hemiIntensity: 0.85,
    fill: 0xd6e4ff, fillIntensity: 0.45,
    fog: [0.78, 0.63, 0.53], fogDensity: 0.00055,
    seaDeep: [0.01, 0.09, 0.17], seaShallow: [0.06, 0.42, 0.44],
    cloudLit: [1.21, 1.08, 0.96], cloudShade: [0.44, 0.51, 0.67], cloud: 0.5, stars: 0,
    night: 0, rain: 0, wet: 0,
    exposure: 1.0, saturation: 1.08, contrast: 1.07,
    shadowTint: [-0.004, 0.004, 0.012], highlightTint: [0.014, 0.006, -0.01],
    bloom: 0.4, bloomThreshold: 0.95, env: 0.55, flare: 1,
    zone: { land: [1, 1, 1], paving: [1, 1, 1], sand: [1, 1, 1], seabed: [1, 1, 1] },
    road: [1, 1, 1], roadRough: 1, roadEnv: 0.45,
  },
  {
    id: 'city', name: '现代城市', sub: '上午', set: 'city',
    zenith: [0.05, 0.2, 0.6], mid: [0.2, 0.47, 0.9], horizon: [0.78, 0.88, 1.02],
    sun: [1.0, 0.94, 0.82], haze: [0.74, 0.83, 0.95],
    sunAz: -42, sunEl: 36, sunDisc: 1,
    sunLight: 0xfff3e2, sunIntensity: 3.5,
    hemiSky: 0xbcd8ff, hemiGround: 0xcfc8b8, hemiIntensity: 1.0,
    fill: 0xdce8ff, fillIntensity: 0.5,
    fog: [0.74, 0.83, 0.95], fogDensity: 0.0016,
    seaDeep: [0.01, 0.1, 0.22], seaShallow: [0.05, 0.4, 0.5],
    cloudLit: [1.25, 1.2, 1.12], cloudShade: [0.5, 0.52, 0.6], cloud: 0.3, stars: 0,
    night: 0, rain: 0, wet: 0,
    exposure: 1.0, saturation: 1.1, contrast: 1.08,
    shadowTint: [-0.006, 0.002, 0.014], highlightTint: [0.01, 0.006, -0.006],
    bloom: 0.36, bloomThreshold: 0.98, env: 0.6, flare: 0.8,
    zone: { land: [0.85, 0.95, 0.85], paving: [0.82, 0.84, 0.88], sand: [0.5, 0.52, 0.56], seabed: [0.7, 0.8, 0.9] },
    road: [0.86, 0.88, 0.92], roadRough: 1, roadEnv: 0.5,
  },
  {
    id: 'town', name: '欧洲小镇', sub: '正午', set: 'town',
    zenith: [0.07, 0.24, 0.58], mid: [0.28, 0.52, 0.86], horizon: [0.98, 0.92, 0.8],
    sun: [1.0, 0.92, 0.76], haze: [0.88, 0.85, 0.78],
    sunAz: -18, sunEl: 56, sunDisc: 1,
    sunLight: 0xfff0d6, sunIntensity: 3.7,
    hemiSky: 0xc4dcff, hemiGround: 0xd8c8a0, hemiIntensity: 1.05,
    fill: 0xe8ecff, fillIntensity: 0.45,
    fog: [0.88, 0.85, 0.78], fogDensity: 0.0014,
    seaDeep: [0.01, 0.11, 0.24], seaShallow: [0.07, 0.45, 0.5],
    cloudLit: [1.35, 1.28, 1.12], cloudShade: [0.55, 0.55, 0.62], cloud: 0.55, stars: 0,
    night: 0, rain: 0, wet: 0,
    exposure: 1.0, saturation: 1.12, contrast: 1.06,
    shadowTint: [0.0, 0.004, 0.01], highlightTint: [0.016, 0.008, -0.012],
    bloom: 0.38, bloomThreshold: 0.97, env: 0.6, flare: 0.7,
    zone: { land: [1.0, 1.0, 0.9], paving: [1.0, 0.96, 0.9], sand: [1, 1, 1], seabed: [1, 1, 1] },
    road: [1.02, 0.98, 0.94], roadRough: 1, roadEnv: 0.45,
  },
  {
    id: 'forest', name: '森林公路', sub: '午后', set: 'forest',
    zenith: [0.06, 0.22, 0.46], mid: [0.28, 0.5, 0.66], horizon: [0.83, 0.88, 0.90],
    sun: [1.0, 0.94, 0.84], haze: [0.78, 0.84, 0.90],
    sunAz: -67, sunEl: 32, sunDisc: 1,
    sunLight: 0xfff0d9, sunIntensity: 3.5,
    hemiSky: 0xd0e2f3, hemiGround: 0x81776a, hemiIntensity: 0.95,
    fill: 0xf0f2f6, fillIntensity: 0.5,
    fog: [0.78, 0.84, 0.90], fogDensity: 0.00165,
    seaDeep: [0.01, 0.09, 0.15], seaShallow: [0.08, 0.38, 0.36],
    cloudLit: [1.18, 1.17, 1.08], cloudShade: [0.46, 0.51, 0.59], cloud: 0.45, stars: 0,
    night: 0, rain: 0, wet: 0,
    exposure: 1.0, saturation: 1.0, contrast: 1.0,
    shadowTint: [0, 0, 0], highlightTint: [0, 0, 0],
    bloom: 0.18, bloomThreshold: 1.05, env: 0.6, flare: 0.18,
    zone: { land: [0.92, 0.94, 0.88], paving: [0.92, 0.94, 0.95], sand: [0.87, 0.84, 0.76], seabed: [0.7, 0.85, 0.8] },
    road: [0.99, 1.0, 1.0], roadRough: 1, roadEnv: 0.45,
  },
  {
    id: 'valley', name: '山谷', sub: '黄金时刻', set: 'valley',
    zenith: [0.09, 0.19, 0.44], mid: [0.42, 0.44, 0.6], horizon: [1.35, 0.78, 0.32],
    sun: [1.0, 0.6, 0.24], haze: [0.98, 0.66, 0.4],
    sunAz: -58, sunEl: 11, sunDisc: 1.15,
    sunLight: 0xffb56a, sunIntensity: 3.9,
    hemiSky: 0xaab4ec, hemiGround: 0xc98a58, hemiIntensity: 0.78,
    fill: 0xd8c8f0, fillIntensity: 0.4,
    fog: [0.98, 0.66, 0.4], fogDensity: 0.0019,
    seaDeep: [0.02, 0.08, 0.16], seaShallow: [0.1, 0.36, 0.4],
    cloudLit: [1.6, 1.05, 0.62], cloudShade: [0.5, 0.38, 0.5], cloud: 0.6, stars: 0,
    night: 0, rain: 0, wet: 0,
    exposure: 1.04, saturation: 1.1, contrast: 1.08,
    shadowTint: [0.004, 0.0, 0.016], highlightTint: [0.02, 0.008, -0.016],
    bloom: 0.48, bloomThreshold: 0.92, env: 0.6, flare: 1.2,
    zone: { land: [1.2, 0.98, 0.62], paving: [1.05, 0.95, 0.85], sand: [0.95, 0.85, 0.75], seabed: [0.9, 0.85, 0.8] },
    road: [1.06, 0.98, 0.9], roadRough: 1, roadEnv: 0.5,
  },
  {
    id: 'dusk', name: '黄昏城市', sub: '日落', set: 'city',
    zenith: [0.068, 0.106, 0.273], mid: [0.30, 0.31, 0.47], horizon: [1.06, 0.54, 0.36],
    sun: [1.0, 0.44, 0.18], haze: [0.78, 0.4, 0.38],
    sunAz: -41, sunEl: 5, sunDisc: 1.2,
    sunLight: 0xff9550, sunIntensity: 3.3,
    hemiSky: 0x8c7ccc, hemiGround: 0x6e4a52, hemiIntensity: 0.6,
    fill: 0xb89ae8, fillIntensity: 0.3,
    fog: [0.62, 0.36, 0.4], fogDensity: 0.0021,
    seaDeep: [0.03, 0.05, 0.14], seaShallow: [0.16, 0.2, 0.32],
    cloudLit: [1.18, 0.71, 0.53], cloudShade: [0.29, 0.32, 0.45], cloud: 0.65, stars: 0.15,
    night: 0.5, rain: 0, wet: 0,
    exposure: 1.1, saturation: 1.14, contrast: 1.08,
    shadowTint: [0.006, -0.002, 0.02], highlightTint: [0.022, 0.006, -0.014],
    bloom: 0.55, bloomThreshold: 0.9, env: 0.6, flare: 1.3,
    zone: { land: [1.0, 0.9, 0.9], paving: [0.9, 0.85, 0.9], sand: [0.7, 0.6, 0.62], seabed: [0.8, 0.7, 0.85] },
    road: [1.0, 0.94, 0.96], roadRough: 0.85, roadEnv: 0.7,
  },
  {
    id: 'neon', name: '霓虹夜港', sub: '深夜', set: 'city',
    zenith: [0.008, 0.012, 0.045], mid: [0.03, 0.035, 0.1], horizon: [0.18, 0.072, 0.24],
    sun: [0.62, 0.72, 1.0], haze: [0.07, 0.06, 0.13],
    sunAz: -34, sunEl: 40, sunDisc: 0.35,
    sunLight: 0x8ea6ff, sunIntensity: 0.6,
    hemiSky: 0x4a5cb0, hemiGround: 0x241a30, hemiIntensity: 0.95,
    fill: 0x60b1ce, fillIntensity: 0.54,
    fog: [0.055, 0.05, 0.11], fogDensity: 0.0022,
    seaDeep: [0.004, 0.012, 0.04], seaShallow: [0.02, 0.07, 0.13],
    cloudLit: [0.22, 0.2, 0.34], cloudShade: [0.04, 0.04, 0.08], cloud: 0.35, stars: 1,
    night: 1, rain: 0, wet: 0.79,
    exposure: 1.3, saturation: 1.2, contrast: 1.1,
    shadowTint: [0.0, 0.002, 0.022], highlightTint: [0.014, 0.004, 0.01],
    bloom: 0.75, bloomThreshold: 0.8, env: 0.5, flare: 0.4,
    zone: { land: [0.6, 0.7, 0.9], paving: [0.7, 0.72, 0.85], sand: [0.5, 0.52, 0.65], seabed: [0.6, 0.7, 0.9] },
    road: [0.8, 0.82, 0.92], roadRough: 0.55, roadEnv: 1.0,
  },
  {
    id: 'rain', name: '雨天城市', sub: '雨夜', set: 'city',
    zenith: [0.025, 0.035, 0.06], mid: [0.06, 0.08, 0.12], horizon: [0.15, 0.17, 0.21],
    sun: [0.5, 0.56, 0.66], haze: [0.12, 0.14, 0.18],
    sunAz: -60, sunEl: 68, sunDisc: 0,
    sunLight: 0x8c9cb8, sunIntensity: 0.4,
    hemiSky: 0x6a7c9c, hemiGround: 0x2a2c36, hemiIntensity: 1.15,
    fill: 0x83b7c9, fillIntensity: 0.67,
    fog: [0.12, 0.14, 0.18], fogDensity: 0.0048,
    seaDeep: [0.01, 0.02, 0.04], seaShallow: [0.03, 0.07, 0.1],
    cloudLit: [0.17, 0.20, 0.245], cloudShade: [0.066, 0.078, 0.101], cloud: 1, stars: 0,
    night: 0.9, rain: 1, wet: 1,
    exposure: 1.33, saturation: 0.99, contrast: 1.06,
    shadowTint: [0.0, 0.004, 0.018], highlightTint: [0.008, 0.006, 0.008],
    bloom: 0.7, bloomThreshold: 0.82, env: 0.5, flare: 0,
    zone: { land: [0.6, 0.68, 0.75], paving: [0.62, 0.66, 0.74], sand: [0.45, 0.48, 0.55], seabed: [0.6, 0.7, 0.8] },
    road: [0.72, 0.76, 0.86], roadRough: 0.28, roadEnv: 1.5,
  },
];

const COLOR_KEYS = ['zenith', 'mid', 'horizon', 'sun', 'haze', 'fog', 'seaDeep', 'seaShallow', 'cloudLit', 'cloudShade', 'road'];
const HEX_KEYS = ['sunLight', 'hemiSky', 'hemiGround', 'fill'];
const ZONE_KEYS = ['land', 'paving', 'sand', 'seabed'];
const NUM_KEYS = [
  'sunAz', 'sunEl', 'sunDisc', 'sunIntensity', 'hemiIntensity', 'fillIntensity', 'fogDensity', 'cloud', 'stars',
  'night', 'rain', 'wet', 'exposure', 'saturation', 'contrast', 'bloom', 'bloomThreshold', 'env', 'flare',
  'roadRough', 'roadEnv',
];

/** 预先把十六进制颜色转成线性 RGB 数组，插值时直接按数组算 */
for (const s of STAGES) {
  for (const k of HEX_KEYS) {
    const c = new THREE.Color(s[k]);
    s[k] = [c.r, c.g, c.b];
  }
}

/** 插值结果（复用同一个对象，避免每帧分配） */
export function createPalette() {
  const p = { id: STAGES[0].id, index: 0, next: 0, blend: 0, q: 0 };
  for (const k of COLOR_KEYS) p[k] = new THREE.Color();
  for (const k of HEX_KEYS) p[k] = new THREE.Color();
  for (const k of ZONE_KEYS) p[k] = new THREE.Color();
  p.shadowTint = new THREE.Vector3();
  p.highlightTint = new THREE.Vector3();
  p.sunDir = new THREE.Vector3();
  for (const k of NUM_KEYS) p[k] = 0;
  return p;
}

const mix3 = (out, a, b, t) => out.setRGB(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
const mixv = (out, a, b, t) => out.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);

/** 调色板坐标 q(u)：展开世界 x → Stage 坐标 */
export function paletteCoord(u) {
  if (u <= FIRST_BLEND_X) return 0;
  if (u < FIRST_STAGE_END) return (u - FIRST_BLEND_X) / (FIRST_STAGE_END - FIRST_BLEND_X);
  return 1 + (u - FIRST_STAGE_END) / PERIOD;
}

/**
 * 展开槽位 j → Stage 序号（0..7）。
 * 必须与调色板坐标 q = j - 1 同周期（8 个 Stage）：早先这里按 7 循环，
 * 第二圈起布景与天色会错位（破晓的天色配城市街道）。
 */
export function stageOfSlot(j) {
  if (j <= 1) return 0;
  return (((j - 1) % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
}

/** 展开世界 x → 展开槽位序号 */
export function slotOfX(u) {
  return Math.floor((u - SLOT_X0) / PERIOD);
}

/** 当前调色板：Stage 内后半段向后一个 Stage 过渡 */
export function samplePalette(u, out) {
  const q = paletteCoord(u);
  const i = Math.floor(q);
  const f = q - i;
  const a = STAGES[((i % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT];
  const b = STAGES[(((i + 1) % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT];
  const t = smoothstep(0.5, 1.0, f);
  out.q = q;
  out.index = ((i % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
  out.next = out.index === STAGE_COUNT - 1 ? 0 : out.index + 1;
  out.blend = t;
  out.id = t < 0.5 ? a.id : b.id;
  for (const k of COLOR_KEYS) mix3(out[k], a[k], b[k], t);
  for (const k of HEX_KEYS) mix3(out[k], a[k], b[k], t);
  for (const k of ZONE_KEYS) mix3(out[k], a.zone[k], b.zone[k], t);
  for (const k of NUM_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  mixv(out.shadowTint, a.shadowTint, b.shadowTint, t);
  mixv(out.highlightTint, a.highlightTint, b.highlightTint, t);
  // 太阳 / 月亮方向：方位角与高度角分别插值（都在同一个象限内，不会绕圈）
  const az = (out.sunAz * Math.PI) / 180;
  const el = (out.sunEl * Math.PI) / 180;
  const ce = Math.cos(el);
  out.sunDir.set(ce * Math.cos(az), Math.sin(el), ce * Math.sin(az)).normalize();
  return out;
}

/** 当前 Stage 的显示名（HUD 用） */
export function stageLabel(palette) {
  const s = STAGES[palette.blend < 0.5 ? palette.index : palette.next];
  return { name: s.name, sub: s.sub, index: palette.blend < 0.5 ? palette.index : palette.next };
}

export { STAGE_X0, clamp };
