// 建筑几何库：海侧露台餐厅（四种变体）与山坡小别墅（两栋变体）。
// 局部坐标：原点在建筑中心的地面上，+Z 为正面（朝马路），Y 向上，单位米。
// 摆放与实例化由 sets/*.js 负责。
import * as THREE from 'three';
import { mulberry32 } from '../../core/math.js';
import {
  PAL, merge, box, cyl, ico, oct, paint, tubePath, move, place, canopyGeometry, HOUSE_SPOTS, signCellOffset,
} from './kitlib.js';
import { windowRoom } from './windowRooms.js';
import { archedPanel, archSpandrel, stoneArch } from './masonry.js';
import { SIGN_ASPECT } from './signs.js';
import { NOISE_GLSL } from '../glsl.js';

export const PIZZERIA_X = 62;
export const REST_X = [30, PIZZERIA_X, 94, 126];   // 每个 240 m 周期内的餐厅位置
export const FRONT_Z = -8.6;                      // 餐厅正面的世界 z

export const REST_VARIANTS = [
  { id: 'burger', w: 6.2, d: 4.2, h: 3.4, roof: 'flat', awn: [PAL.teal, PAL.cream], accent: PAL.teal, wall: PAL.stucco, sign: 0, detail: 'pergola' },
  { id: 'pizza', w: 6.8, d: 4.4, h: 3.9, roof: 'pitched', awn: [PAL.coral, PAL.cream], accent: PAL.terracotta, wall: PAL.stuccoWarm, sign: 1, detail: 'chimney' },
  { id: 'ramen', w: 5.4, d: 4.0, h: 4.3, roof: 'flat', awn: [PAL.terracotta, PAL.cream], accent: PAL.mustard, wall: PAL.cream, sign: 2, detail: 'tank' },
  { id: 'cafe', w: 5.8, d: 4.0, h: 3.6, roof: 'pitched', awn: [PAL.tealDark, PAL.cream], accent: PAL.plum, wall: PAL.stucco, sign: 4, detail: 'dormer' },
];

/** 带洞口的墙面：切成互不重叠的墙板，避免 z-fighting */
export function wallPanels(w, y0, y1, holes, thickness, hex) {
  const out = [];
  const xs = new Set([-w / 2, w / 2]);
  for (const h of holes) {
    xs.add(h.x0);
    xs.add(h.x1);
  }
  const xa = [...xs].sort((a, b) => a - b);
  for (let i = 0; i < xa.length - 1; i++) {
    const s0 = xa[i];
    const s1 = xa[i + 1];
    if (s1 - s0 < 1e-4) continue;
    const mid = (s0 + s1) / 2;
    const cover = holes.filter((h) => h.x0 <= mid && h.x1 >= mid).sort((a, b) => a.y0 - b.y0);
    const merged = [];
    for (const c of cover) {
      const last = merged[merged.length - 1];
      if (last && c.y0 <= last.y1 + 1e-6) last.y1 = Math.max(last.y1, c.y1);
      else merged.push({ y0: c.y0, y1: c.y1 });
    }
    let y = y0;
    for (const m of merged) {
      if (m.y0 > y + 1e-4) out.push(box(s1 - s0, m.y0 - y, thickness, mid, (y + m.y0) / 2, 0, hex));
      y = Math.max(y, m.y1);
    }
    if (y < y1 - 1e-4) out.push(box(s1 - s0, y1 - y, thickness, mid, (y + y1) / 2, 0, hex));
  }
  return out;
}

/**
 * 招牌面：在雨篷上沿与檐口之间的墙面带里取一块固定比例（7:1）的长方形，
 * 保证骑过去时整块牌子都在雨篷之上，看得清菜名。
 */
export function signFace({ bottom, top, maxW, maxH = 0.78, margin = 0.1 }) {
  let h = Math.min(maxH, top - bottom - margin);
  if (h < 0.24) h = 0.24;
  let w = h * SIGN_ASPECT;
  if (w > maxW) { w = maxW; h = w / SIGN_ASPECT; }
  return { w, h, y: bottom + (h + margin) / 2 };
}

/** 双坡瓦顶（低面数：少量瓦垄 + 檐口 + 屋脊） */
export function pitchedRoof(parts, w, d, h, pitchDeg, tileHex, ridgeHex, overhang = 0.32, rolls = 3) {
  const first = parts.length;
  const pitch = (pitchDeg * Math.PI) / 180;
  const half = d / 2 + overhang;
  const rise = half * Math.tan(pitch);
  const slopeLen = half / Math.cos(pitch);
  for (const s of [-1, 1]) {
    const g = box(w + overhang * 2, 0.12, slopeLen, 0, 0, 0, tileHex);
    g.rotateX(s * pitch);
    g.translate(0, h + rise / 2, (s * half) / 2);
    parts.push(g);
    for (let i = 0; i < rolls; i++) {
      const x = -w / 2 + (i + 0.5) * (w / rolls);
      const t = cyl(0.1, 0.1, slopeLen - 0.06, 5, 0, 0, 0, tileHex);
      t.rotateX(Math.PI / 2 + s * pitch);
      t.translate(x, h + rise / 2 + 0.09 * Math.cos(pitch), (s * half) / 2 + s * 0.09 * Math.sin(pitch));
      parts.push(t);
    }
    parts.push(box(w + overhang * 2, 0.14, 0.1, 0, h - 0.04, s * half, ridgeHex));
  }
  parts.push(box(w + overhang * 2, 0.18, 0.26, 0, h + rise + 0.06, 0, ridgeHex));
  // 瓦面单独打标签：着色器据此给单片起伏、瓦垄阴影与更细的粗糙度
  for (let i = first; i < parts.length; i++) facadeTag(parts[i], 'tile', 0.66, 0.45);
  return rise;
}

/** 平屋顶 + 女儿墙 */
export function flatRoof(parts, w, d, h, hex, copingHex) {
  parts.push(box(w, 0.16, d, 0, h + 0.08, 0, PAL.stone));
  const ph = 0.55;
  const py = h + 0.16 + ph / 2;
  parts.push(box(w, ph, 0.2, 0, py, d / 2 - 0.1, hex));
  parts.push(box(w, ph, 0.2, 0, py, -d / 2 + 0.1, hex));
  parts.push(box(0.2, ph, d - 0.4, w / 2 - 0.1, py, 0, hex));
  parts.push(box(0.2, ph, d - 0.4, -w / 2 + 0.1, py, 0, hex));
  parts.push(box(w + 0.06, 0.08, 0.28, 0, h + 0.16 + ph, d / 2 - 0.1, copingHex));
  parts.push(box(w + 0.06, 0.08, 0.28, 0, h + 0.16 + ph, -d / 2 + 0.1, copingHex));
}

/** 户外餐桌 */
export function table(parts, x, z, hex) {
  parts.push(cyl(0.34, 0.34, 0.06, 6, x, 0.74, z, hex));
  parts.push(cyl(0.05, 0.06, 0.72, 5, x, 0.37, z, PAL.darkMetal));
}

/** 椅子 */
export function chair(parts, x, z, ry, hex) {
  const g = [];
  g.push(box(0.4, 0.05, 0.4, 0, 0.45, 0, hex));
  g.push(box(0.4, 0.36, 0.05, 0, 0.63, -0.18, hex));
  g.push(box(0.06, 0.44, 0.34, -0.17, 0.22, 0.02, PAL.darkMetal));
  g.push(box(0.06, 0.44, 0.34, 0.17, 0.22, 0.02, PAL.darkMetal));
  for (const gg of g) {
    gg.rotateY(ry);
    gg.translate(x, 0, z);
    parts.push(gg);
  }
}

/** 遮阳伞 */
export function parasol(parts, x, z, hex) {
  parts.push(cyl(0.045, 0.05, 2.25, 5, x, 1.12, z, PAL.woodLight));
  const c = canopyGeometry(0.95, 0.42, [hex, PAL.cream, hex, PAL.cream, hex, PAL.cream, hex, PAL.cream]);
  c.translate(x, 2.05, z);
  parts.push(c);
}


/* ─────────────────────────────────────────────────────────────
 * 近景构件：雨篷扇形垂边、菜单牌、壁灯、天沟、通风口、空调外机。
 * 全部由低面数盒体 / 圆柱拼出，并进已有批次，不新增 draw call。
 * glow 数组收集“夜里发光”的构件，合并后用 aGlow 属性标记。
 * ───────────────────────────────────────────────────────────── */

/** 雨篷下沿的扇形垂边：薄板挤出，下沿是一排半圆 */
export function scallopValance(width, count, depth, hex) {
  const shape = new THREE.Shape();
  const half = width / 2;
  const step = width / count;
  shape.moveTo(-half, 0);
  shape.lineTo(half, 0);
  for (let i = count - 1; i >= 0; i--) {
    const cx = -half + step * (i + 0.5);
    const r = step / 2;
    for (let k = 0; k <= 4; k++) {
      const a = Math.PI * (1 - k / 4);
      shape.lineTo(cx - Math.cos(a) * r, -Math.sin(a) * r);
    }
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1, curveSegments: 1 });
  return paint(geo, hex);
}

/** 露台上的 A 字菜单牌：斜板 + 黑板面 + 粉笔字 + 后撑腿 */
function menuBoard(parts, x, z, ry, hex) {
  const g = [];
  g.push(place(box(0.54, 0.88, 0.05, 0, 0, 0, hex), -0.17, 0, 0, 0, 0.45, 0.075));
  g.push(place(box(0.54, 0.86, 0.05, 0, 0, 0, hex), 0.19, 0, 0, 0, 0.44, -0.085));
  g.push(place(box(0.46, 0.74, 0.014, 0, 0, 0, 0x24282a), -0.17, 0, 0, 0, 0.47, 0.108));
  for (let i = 0; i < 4; i++) {
    g.push(place(box(0.3 - (i % 2) * 0.07, 0.035, 0.012, 0, 0, 0, 0xdad3c0), -0.17, 0, 0, -0.03, 0.74 - i * 0.16, 0.118));
  }
  g.push(place(box(0.58, 0.05, 0.36, 0, 0, 0, hex), 0, 0, 0, 0, 0.02, -0.02));
  for (const gg of g) {
    gg.rotateY(ry);
    gg.translate(x, 0, z);
    parts.push(gg);
  }
}

/** 壁灯：墙上挑臂 + 灯罩，灯罩夜里发光 */
function wallLamp(parts, glow, x, y, z, hex) {
  const pts = [
    new THREE.Vector3(x, y, z),
    new THREE.Vector3(x, y + 0.05, z + 0.16),
    new THREE.Vector3(x, y + 0.17, z + 0.23),
  ];
  parts.push(tubePath(pts, [0.026, 0.023, 0.021], 5, PAL.darkMetal));
  parts.push(cyl(0.075, 0.145, 0.085, 9, x, y + 0.12, z + 0.23, hex));
  glow.push(cyl(0.105, 0.062, 0.05, 8, x, y + 0.062, z + 0.23, 0xffd9a4));
}

/** 檐口天沟：沿正面檐下一道水槽，两端各留一个落水口 */
function gutter(parts, w, front, y, hex) {
  parts.push(box(w + 0.24, 0.07, 0.11, 0, y, front + 0.15, hex));
  parts.push(box(w + 0.24, 0.025, 0.15, 0, y + 0.042, front + 0.16, hex));
  for (const sx of [-1, 1]) {
    parts.push(box(0.13, 0.075, 0.13, sx * (w / 2 - 0.13), y - 0.03, front + 0.16, PAL.darkMetal));
  }
}

/** 墙上的通风格栅 */
function ventLouver(parts, x, y, z, hex) {
  parts.push(box(0.32, 0.28, 0.05, x, y, z + 0.02, hex));
  for (let i = 0; i < 4; i++) {
    const slat = box(0.26, 0.04, 0.05, x, y + 0.095 - i * 0.062, z + 0.045, PAL.darkMetal);
    slat.rotateX(0.42);
    parts.push(slat);
  }
}

/** 空调外机：挂在侧墙上，带风扇格栅、散热片与支架 */
function acUnit(parts, x, y, z, hex) {
  parts.push(box(0.4, 0.34, 0.56, x, y, z, hex));
  parts.push(cyl(0.135, 0.135, 0.028, 10, x - 0.205, y, z, PAL.darkMetal));
  for (let i = 0; i < 5; i++) {
    parts.push(box(0.022, 0.23, 0.055, x - 0.215, y, z - 0.2 + i * 0.1, PAL.darkMetal));
  }
  for (const sz of [-1, 1]) {
    parts.push(box(0.32, 0.035, 0.035, x + 0.09, y - 0.185, z + sz * 0.2, PAL.darkMetal));
    parts.push(box(0.035, 0.19, 0.035, x + 0.22, y - 0.09, z + sz * 0.2, PAL.darkMetal));
  }
}

/** 屋脊压条：一排半圆瓦压住两坡瓦的接缝 */
function ridgeCaps(parts, span, y, hex) {
  const count = Math.max(4, Math.round(span / 0.58));
  const len = (span / count) * 0.9;
  for (let i = 0; i < count; i++) {
    const x = -span / 2 + (i + 0.5) * (span / count);
    const cap = cyl(0.125, 0.125, len, 6, 0, 0, 0, hex);
    cap.rotateZ(Math.PI / 2);
    cap.translate(x, y, 0);
    parts.push(cap);
  }
}

/** 标记“夜里发光”的顶点：统一打上 aGlow 属性后与普通构件合并 */
function tagGlow(geo, value) {
  const n = geo.attributes.position.count;
  geo.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n).fill(value), 1));
  return geo;
}

const DISTRICT_SHOPS = {
  city: { wall: 0xc5b9a4, base: 0x746d62, trim: 0xd6c9af, sash: 0x4d514e, cloth: 0x635f56, roof: 0x706b64 },
  town: { wall: 0xe0bb90, base: 0x998473, trim: 0xd9c5a3, sash: 0x634836, cloth: 0x727251, roof: 0x9d5940 },
  forest: { wall: 0x855d42, base: 0x787369, trim: 0xb99067, sash: 0x594635, cloth: 0x5a6853, roof: 0x5d5149 },
  valley: { wall: 0xcbbc9c, base: 0x87816f, trim: 0xc6b695, sash: 0x58665a, cloth: 0x8b6e4c, roof: 0x9e634b },
};

function shopFront(parts, glow, front, w, district, trim, doorWidth, holes, use) {
  const recess = 0.21;
  const jamb = 0.115;
  const colors = [trim.trim, trim.base, trim.wall];
  for (const window of holes.slice(1)) {
    const { x0, x1, y0, y1 } = window;
    const x = (x0 + x1) / 2;
    const y = (y0 + y1) / 2;
    const width = x1 - x0;
    const height = y1 - y0;
    windowRoom(glow,x,y,front-0.05,width,height,use);
    for (const side of [-1, 1]) {
      parts.push(box(jamb, height + 0.13, 0.15, x + side * (width / 2 + jamb / 2), y + 0.03, front + 0.02, trim.trim));
    }
    parts.push(box(width, 0.062, 0.058, x, y + height * 0.12, front - 0.17, trim.sash));
    parts.push(box(0.051, height, 0.058, x, y, front - 0.17, trim.sash));
    parts.push(box(width + jamb * 2.4, 0.13, 0.29, x, y0 - 0.06, front + 0.046, trim.trim));
    parts.push(box(width + jamb * 2.12, 0.15, 0.20, x, y1 + 0.065, front + 0.036, trim.trim));
  }
  const door = holes[0];
  if (district === 'town' || district === 'valley') {
    const doorParts = [];
    const spring = door.y1 - doorWidth - 0.12;
    archSpandrel(doorParts, doorWidth, spring, door.y1, recess, trim.wall);
    stoneArch(doorParts, doorWidth, spring, door.y0, 0.18, colors, 5);
    doorParts.push(archedPanel(doorWidth, spring, door.y0, -recess, trim.sash));
    doorParts.push(box(doorWidth * 1.70, 0.34, 0.036, 0, spring - 0.19, -recess + 0.03, 0x84816c));
    for (const part of doorParts) parts.push(part.translate(0, 0, front));
  } else {
    const y = (door.y1 + door.y0) / 2;
    const height = door.y1 - door.y0;
    parts.push(box(doorWidth * 2.0, height, 0.056, 0, y, front - recess, trim.sash));
    parts.push(box(doorWidth * 1.73, height * 0.54, 0.036, 0, y + height * 0.16, front - recess + 0.023, 0x878474));
    parts.push(box(doorWidth * 2.0 + 0.25, 0.19, 0.27, 0, door.y1 + 0.072, front + 0.028, trim.trim));
    for (const side of [-1, 1]) {
      parts.push(box(jamb, height + 0.14, 0.258, side * (doorWidth + jamb / 2), y + 0.02, front + 0.012, trim.trim));
    }
  }
  parts.push(box(0.074, 1.46, 0.051, 0, 1.10, front - 0.149, trim.sash));
  parts.push(box(doorWidth * 2.36, 0.15, 0.65, 0, 0.085, front + 0.12, trim.base));

  // 门两侧的壁灯：夜里灯罩亮起，门前有暖色光斑
  wallLamp(parts, glow, -(doorWidth + 0.52), 2.26, front + 0.01, trim.sash);
  wallLamp(parts, glow, doorWidth + 0.52, 2.26, front + 0.01, trim.sash);
  // 窗边菜单牌（A 字板）立在露台上
  menuBoard(parts, -w / 2 + 1.32, front + 0.62, 0.22, trim.sash);
  // 墙角通风格栅
  ventLouver(parts, -w / 2 + 0.34, 2.62, front, trim.trim);

  for (const side of [-1, 1]) {
    const x = side * (w / 2 - 0.22);
    for (let j = 0; j < 5; j++) {
      const width = district === 'forest' ? 0.24 : j % 2 ? 0.38 : 0.27;
      parts.push(box(width, 0.24, 0.17, x, 0.60 + j * 0.278, front - 0.01, colors[j % 3]));
    }
  }

  // 侧窗朝骑手来向，沿路接近时先看到这面墙。
  for (const z of [front - 1.63, front - 2.90]) {
    const x = -w / 2;
    parts.push(box(0.08, 1.02, 0.65, x - 0.025, 1.61, z, trim.sash));
    parts.push(box(0.055, 0.87, 0.52, x - 0.056, 1.62, z, 0x746e58));
    parts.push(box(0.055, 0.83, 0.052, x - 0.080, 1.62, z, trim.sash));
    parts.push(box(0.22, 0.14, 0.86, x - 0.066, 1.045, z, trim.trim));
    parts.push(box(0.16, 0.15, 0.84, x - 0.053, 2.19, z, trim.trim));
  }

}

/** 餐厅主体 */
export function restaurantGeometry(v, district) {
  const parts = [];
  const glow = [];   // 夜里发光的构件（窗内景、壁灯灯罩、招牌背板）
  const { w, d, h } = v;
  const trim = DISTRICT_SHOPS[district];
  const wall = trim?.wall ?? v.wall;
  const tw = 0.22;
  const front = d / 2;
  const y0 = 0.2;
  const y1 = h;

  // 基座与勒脚
  parts.push(box(w + 0.44, 0.6, d + 0.44, 0, -0.1, 0, PAL.stone));
  parts.push(box(w + 0.18, 0.46, d + 0.18, 0, 0.43, 0, trim?.base ?? v.accent));

  // 洞口：门 + 两扇窗
  const doorW = trim ? 0.61 : 0.52;
  const holes = [
    { x0: -doorW, x1: doorW, y0: y0, y1: trim ? 2.52 : 2.3 },
    { x0: -w / 2 + 0.72, x1: -w / 2 + 1.92, y0: trim ? 0.82 : 1.08, y1: trim ? 2.22 : 2.06 },
    { x0: w / 2 - 1.92, x1: w / 2 - 0.72, y0: trim ? 0.82 : 1.08, y1: trim ? 2.22 : 2.06 },
  ];
  for (const g of wallPanels(w, y0, y1, holes, tw, wall)) parts.push(move(g, 0, 0, front - tw / 2));
  // Both approach angles expose a gable wall well before the front door.
  for (const side of [-1,1]) {
    const end=[];
    const endGlow=[];
    const sideWidth=d-tw;
    const opening={x0:-.81,x1:.81,y0:.98,y1:2.30};
    end.push(...wallPanels(sideWidth,y0,y1,[opening],tw,wall));
    windowRoom(endGlow,0,1.64,0,1.62,1.32,v.id);
    end.push(box(1.92,.105,.32,0,.93,.065,trim?.trim ?? PAL.stone),
      box(1.82,.135,.22,0,2.37,.037,trim?.trim ?? PAL.stone),
      box(.060,1.32,.07,0,1.64,.026,trim?.sash ?? PAL.wood));
    for(const panel of end) parts.push(panel.rotateY(side*Math.PI/2)
      .translate(side*(w/2-tw/2),0,-tw/2));
    for(const panel of endGlow) glow.push(panel.rotateY(side*Math.PI/2)
      .translate(side*(w/2-tw/2),0,-tw/2));
  }
  parts.push(box(w, y1 - y0, tw, 0, (y0 + y1) / 2, -front + tw / 2, wall));
  if (district === 'forest') {
    for (let row = 0; row < 8; row++) {
      const y = 0.71 + row * (y1 - 0.76) / 8;
      const tone = row % 3 ? 0x73513a : 0x9a7354;
      parts.push(box(0.046, 0.031, d - 0.08, -w / 2, y, 0, tone));
    }
  }
  // 前墙角柱
  for (const sx of [-1, 1]) {
    parts.push(box(0.2, y1 - y0, 0.2, sx * (w / 2 - 0.1), (y0 + y1) / 2, front - 0.1, wall));
  }

  if (trim) {
    shopFront(parts, glow, front, w, district, trim, doorW, holes, v.id);
  } else {
    // 窗：玻璃 + 上下框 + 窗台
    for (const h of holes.slice(1)) {
      const cx = (h.x0 + h.x1) / 2;
      const cy = (h.y0 + h.y1) / 2;
      const hw = h.x1 - h.x0;
      const hh = h.y1 - h.y0;
      windowRoom(glow,cx,cy,front-0.04,hw,hh,v.id);
      parts.push(box(hw + 0.14, 0.09, 0.07, cx, h.y1 + 0.04, front - 0.02, PAL.cream));
      parts.push(box(hw + 0.14, 0.09, 0.07, cx, h.y0 - 0.04, front - 0.02, PAL.cream));
      parts.push(box(hw + 0.3, 0.09, 0.18, cx, h.y0 - 0.13, front + 0.03, PAL.stone));
    }

    // 门
    parts.push(box(doorW * 2 - 0.08, 2.02, 0.06, 0, y0 + 1.01, front - tw + 0.01, PAL.woodDark));
    parts.push(box(doorW * 2 + 0.12, 0.1, 0.09, 0, 2.35, front - 0.02, PAL.cream));
    parts.push(box(0.1, 2.1, 0.09, -doorW - 0.05, y0 + 1.05, front - 0.02, PAL.cream));
    parts.push(box(0.1, 2.1, 0.09, doorW + 0.05, y0 + 1.05, front - 0.02, PAL.cream));
  }

  // 檐口 + 天沟
  parts.push(box(w + 0.3, 0.18, d + 0.3, 0, y1 + 0.09, 0, trim?.trim ?? v.accent));
  gutter(parts, w, front, y1 - 0.03, trim?.trim ?? v.accent);
  // 侧墙上的空调外机：骑手从侧面接近时先看到它
  acUnit(parts, -w / 2 - 0.22, y1 - 0.72, front - 0.55, trim?.trim ?? PAL.stone);

  // 屋顶
  let rise = 0;
  if ((trim && district !== 'city') || v.roof === 'pitched') {
    const pitch = district === 'forest' ? 37 : 26;
    rise = pitchedRoof(parts, w, d, y1 + 0.18, pitch, trim?.roof ?? PAL.roofTile, PAL.terracottaDark, 0.34, trim ? 7 : 4);
    ridgeCaps(parts, w + 0.68, y1 + 0.18 + rise + 0.13, PAL.terracottaDark);
    if (trim) {
      const base = y1 + 0.11;
      const top = y1 + 0.18 + rise - 0.05;
      const gable = new THREE.Shape([new THREE.Vector2(-d / 2, base), new THREE.Vector2(d / 2, base),
        new THREE.Vector2(d / 2, base + 0.30), new THREE.Vector2(0, top), new THREE.Vector2(-d / 2, base + 0.30)]);
      for (const side of [-1, 1]) {
        const endWall = new THREE.ExtrudeGeometry(gable, { depth: 0.13, bevelEnabled: false });
        parts.push(paint(endWall, wall).rotateY(Math.PI / 2).translate(side * w / 2 - 0.06, 0, 0));
      }
    }
    parts.push(box(0.46, 1.1, 0.46, w * 0.26, y1 + rise * 0.55 + 0.3, -d * 0.1, PAL.stucco));
    parts.push(box(0.58, 0.12, 0.58, w * 0.26, y1 + rise * 0.55 + 0.9, -d * 0.1, PAL.terracottaDark));
  } else {
    flatRoof(parts, w, d, y1 + 0.18, trim?.wall ?? v.accent, trim?.trim ?? PAL.terracotta);
    if (v.detail === 'pergola') {
      for (const sx of [-1, 1]) {
        parts.push(box(0.12, 1.5, 0.12, sx * (w * 0.3), y1 + 0.18 + 0.75, -d * 0.16, PAL.wood));
      }
      for (let i = 0; i < 4; i++) {
        parts.push(box(w * 0.66, 0.06, 0.16, 0, y1 + 0.18 + 1.52, -d * 0.16 - 0.3 + i * 0.2, PAL.woodLight));
      }
      parts.push(box(0.6, 0.42, 0.5, -w * 0.28, y1 + 0.18 + 0.21, d * 0.18, PAL.stoneDark));
    } else if (v.detail === 'tank') {
      parts.push(cyl(0.42, 0.42, 0.66, 7, w * 0.24, y1 + 0.18 + 0.83, -d * 0.14, PAL.tealDark));
      for (const sx of [-1, 1]) {
        parts.push(box(0.1, 0.5, 0.1, w * 0.24 + sx * 0.3, y1 + 0.18 + 0.25, -d * 0.14, PAL.darkMetal));
      }
      parts.push(place(box(1.0, 0.08, 0.8, 0, 0, 0, PAL.glass), -0.35, 0, 0, -w * 0.2, y1 + 0.18 + 0.2, d * 0.16));
      parts.push(box(0.26, 0.5, 0.26, -w * 0.02, y1 + 0.18 + 0.25, d * 0.3, PAL.stone));
    }
  }

  // 遮阳篷（条纹）
  const awnLen = 1.55;
  const awnPitch = trim ? 0.20 : -0.12;
  const awningY = trim ? 2.83 : 2.48;
  const stripes = 6;
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    const x = -w / 2 + sw * (i + 0.5);
    parts.push(place(box(sw * 0.99, 0.09, awnLen, 0, 0, 0, trim ? (i % 2 ? trim.cloth : new THREE.Color(trim.cloth).multiplyScalar(0.86).getHex()) : v.awn[i % 2]), awnPitch, 0, 0, x, awningY, front + 0.74));
  }
  parts.push(place(box(w + 0.04, 0.17, 0.07, 0, 0, 0, v.accent), awnPitch, 0, 0, 0, awningY - 0.16, front + 1.5));
  // 雨篷下沿的扇形垂边：一排半圆挂在篷布前沿
  {
    const edgeY = awningY - Math.sin(awnPitch) * (awnLen / 2) + 0.02;
    const edgeZ = front + 0.74 + Math.cos(awnPitch) * (awnLen / 2) + 0.045;
    parts.push(scallopValance(w + 0.02, 14, 0.05, v.accent).translate(0, edgeY, edgeZ));
  }
  for (const sx of [-1, 1]) {
    const pts = [
      new THREE.Vector3(sx * (w * 0.44), 0.12, front + 0.1),
      new THREE.Vector3(sx * (w * 0.44), awningY - 0.16, front + 1.44),
    ];
    parts.push(tubePath(pts, [0.045, 0.045], 4, PAL.darkMetal));
  }

  // 招牌：底板 + 包边（牌面本身是独立实例化网格，跟随该店当前出品的菜）
  // 面片落在雨篷之上的墙面带里，骑行时不会被雨篷挡住。
  const awnTop = (trim ? 2.83 : 2.48) + 0.03;
  const face = signFace({ bottom: awnTop + 0.02, top: y1 - 0.04, maxW: w * 0.74 });
  parts.push(box(face.w + 0.22, face.h + 0.1, 0.12, 0, face.y, front + 0.07, PAL.woodDark));
  parts.push(box(face.w + 0.26, 0.1, 0.16, 0, face.y + face.h / 2 + 0.06, front + 0.08, PAL.terracottaDark));
  // 灯箱背板：夜里招牌四周透出暖光
  glow.push(box(face.w + 0.34, face.h + 0.24, 0.04, 0, face.y, front + 0.015, 0xffb765));
  // 招牌斜撑：把底板撑在墙上（贴到雨篷时省掉，避免穿模）
  if (face.y - face.h / 2 - 0.3 > awnTop + 0.05) {
    for (const sx of [-1, 1]) {
      const pts = [
        new THREE.Vector3(sx * face.w * 0.32, face.y - face.h / 2 - 0.3, front - 0.03),
        new THREE.Vector3(sx * face.w * 0.32, face.y - face.h / 2 - 0.07, front + 0.06),
      ];
      parts.push(tubePath(pts, [0.032, 0.032], 4, PAL.darkMetal));
    }
  }
  // 檐口下的束带（比一排齿饰省面数，轮廓同样有层次）
  parts.push(box(w + 0.16, 0.09, 0.1, 0, y1 - 0.045, front + 0.02, trim?.base ?? v.accent));
  // 落水管：从檐口接到勒脚
  const dsx = w / 2 - 0.13;
  const pipeH = y1 - 0.7;
  parts.push(cyl(0.05, 0.05, pipeH, 5, dsx, 0.66 + pipeH / 2, front + 0.06, PAL.darkMetal));
  parts.push(box(0.17, 0.12, 0.2, dsx, y1 - 0.04, front + 0.1, PAL.darkMetal));

  // 露台：桌子、椅子、遮阳伞、花箱
  const tz = front + 0.95;
  table(parts, -w * 0.24, tz, PAL.cream);
  chair(parts, -w * 0.24 - 0.7, tz, Math.PI * 0.5, PAL.teal);
  chair(parts, -w * 0.24 + 0.7, tz, -Math.PI * 0.5, PAL.teal);
  parasol(parts, w * 0.26, tz + 0.05, v.accent);
  parts.push(box(0.78, 0.42, 0.4, w / 2 - 0.5, 0.21, front + 0.28, PAL.wood));
  parts.push(ico(0.3, 0, w / 2 - 0.5, 0.56, front + 0.28, PAL.deepGreen));

  // 串灯：电线 + 灯泡位置（灯泡用发光材质单独实例化）
  const bulbs = [];
  const poleX = w / 2 + 0.95;
  const poleZ = front + 1.7;
  parts.push(cyl(0.05, 0.06, 2.95, 5, poleX, 1.47, poleZ, PAL.darkMetal));
  const anchorL = new THREE.Vector3(-w / 2 - 0.15, 2.85, front + 0.15);
  const anchorR = new THREE.Vector3(poleX, 2.82, poleZ);
  const wirePts = [];
  const nW = 5;
  for (let i = 0; i <= nW; i++) {
    const t = i / nW;
    const sag = Math.sin(Math.PI * t) * 0.42;
    wirePts.push(new THREE.Vector3(
      anchorL.x + (anchorR.x - anchorL.x) * t,
      anchorL.y + (anchorR.y - anchorL.y) * t - sag,
      anchorL.z + (anchorR.z - anchorL.z) * t,
    ));
  }
  parts.push(tubePath(wirePts, wirePts.map(() => 0.018), 3, PAL.darkMetal));
  for (let i = 1; i < nW; i++) {
    const p = wirePts[i];
    bulbs.push([p.x, p.y - 0.09, p.z]);
  }

  // 按顶点色归类材质：墙 / 石基 / 瓦顶 / 木百叶 / 玻璃各走各自的质感分支
  const solid = tagGlow(merge(facadeEnsure(parts)), 0);
  const lit = glow.length ? tagGlow(merge(facadeEnsure(glow, 'glass', 0.18, 0)), 1) : null;
  return {
    geo: lit ? merge([solid, lit]) : solid,
    bulbs,
    signW: face.w,
    signH: face.h,
    signY: face.y,
    signZ: front + 0.14,
  };
}


/** 民居构件的材质归类：读顶点色反推这是抹灰 / 石 / 瓦 / 木 / 玻璃。 */
function houseMaterialKind(geo) {
  const c = geo.attributes.color;
  if (!c || c.count === 0) return 'plain';
  const hex = ((c.getX(0) * 255) << 16) | ((c.getY(0) * 255) << 8) | (c.getZ(0) * 255);
  if (hex === PAL.glass) return 'glass';
  if (hex === PAL.roofTile || hex === PAL.terracottaDark || hex === PAL.terracotta) return 'tile';
  if (hex === PAL.stone || hex === PAL.stoneDark) return 'stone';
  if (hex === PAL.wood || hex === PAL.woodLight) return 'wood';
  return 'plaster';
}

function houseRoughness(geo) {
  const kind = houseMaterialKind(geo);
  return kind === 'glass' ? 0.16 : kind === 'tile' ? 0.66 : kind === 'stone' ? 0.82 : kind === 'wood' ? 0.74 : 0.92;
}

function houseGrain(geo) {
  const kind = houseMaterialKind(geo);
  return kind === 'glass' ? 0 : kind === 'tile' ? 0.45 : kind === 'stone' ? 0.85 : kind === 'wood' ? 0.55 : 1;
}

/** 山坡小别墅 */
export function houseGeometry(v) {
  const parts = [];
  const { w, d, h } = v;
  parts.push(box(w + 0.6, 1.8, d + 0.6, 0, -0.75, 0, PAL.stone));
  parts.push(box(w + 0.16, 0.5, d + 0.16, 0, 0.4, 0, PAL.stoneDark));
  parts.push(box(w, h, d, 0, h / 2 + 0.15, 0, v.wall));
  for (const sx of [-1, 1]) {
    parts.push(box(0.22, h, 0.22, sx * (w / 2 - 0.11), h / 2 + 0.15, d / 2 - 0.11, v.trim));
  }
  // 正面窗与百叶
  const winY = h * 0.55;
  const wx = -w * 0.26;
  parts.push(box(0.78, 1.0, 0.06, wx, winY, d / 2 - 0.02, PAL.glass));
  parts.push(box(0.9, 0.09, 0.1, wx, winY + 0.54, d / 2 + 0.01, v.trim));
  parts.push(box(0.9, 0.09, 0.1, wx, winY - 0.54, d / 2 + 0.01, v.trim));
  for (const s of [-1, 1]) {
    parts.push(box(0.36, 1.02, 0.05, wx + s * 0.58, winY, d / 2 + 0.05, v.shutter));
  }
  // 窗台花箱
  parts.push(box(0.86, 0.17, 0.22, wx, winY - 0.68, d / 2 + 0.09, v.trim));
  // 门
  parts.push(box(0.86, 1.9, 0.08, 0, 1.1, d / 2 + 0.02, v.door));
  parts.push(box(1.0, 0.12, 0.14, 0, 2.12, d / 2 + 0.04, v.trim));
  // 檐口与屋顶
  parts.push(box(w + 0.26, 0.16, d + 0.26, 0, h + 0.23, 0, v.trim));
  // 檐沟与落水管
  parts.push(box(w + 0.5, 0.07, 0.13, 0, h + 0.12, d / 2 + 0.17, v.trim));
  const pipeH = h - 0.05;
  parts.push(cyl(0.045, 0.045, pipeH, 5, w / 2 - 0.3, 0.15 + pipeH / 2, d / 2 + 0.16, v.trim));
  // 落水管抱箍：管子是用箍固定在墙上的，不是凭空贴着
  for (const by of [0.7, 1.8]) {
    parts.push(box(0.12, 0.05, 0.13, w / 2 - 0.3, by, d / 2 + 0.15, v.trim));
  }
  const rise = pitchedRoof(parts, w, d, h + 0.31, 30, PAL.roofTile, PAL.terracottaDark, 0.36, 4);
  parts.push(box(0.44, 1.2, 0.44, w * 0.3, h + rise * 0.6 + 0.5, d * 0.08, v.wall));
  parts.push(box(0.56, 0.12, 0.56, w * 0.3, h + rise * 0.6 + 1.14, d * 0.08, PAL.terracottaDark));
  // 屋檐椽尾：参考图里屋檐下露出的那排木椽，是最有辨识度的形体细节
  const rafterCount = Math.max(4, Math.round(w / 0.62));
  for (let i = 0; i < rafterCount; i++) {
    const rx = -w / 2 + 0.14 + (i + 0.5) * ((w - 0.28) / rafterCount);
    parts.push(box(0.10, 0.13, 0.40, rx, h + 0.12, d / 2 + 0.30, v.trim));
    parts.push(box(0.09, 0.10, 0.26, rx, h + 0.06, d / 2 + 0.20, v.trim));
  }
  // 门廊与台阶
  parts.push(box(1.6, 0.12, 0.9, 0, 2.3, d / 2 + 0.4, v.trim));
  for (const sx of [-1, 1]) {
    parts.push(cyl(0.06, 0.07, 2.1, 5, sx * 0.66, 1.2, d / 2 + 0.75, v.trim));
    // 柱础与柱头：光柱子是玩具，柱础柱头才像建筑
    parts.push(box(0.17, 0.12, 0.17, sx * 0.66, 0.22, d / 2 + 0.75, PAL.stone));
    parts.push(box(0.15, 0.09, 0.15, sx * 0.66, 2.26, d / 2 + 0.75, v.trim));
  }
  // 门廊栏杆：一排细铁艺立柱与横档
  for (let i = 0; i < 5; i++) {
    const bx = -0.72 + i * 0.36;
    parts.push(cyl(0.016, 0.016, 0.44, 4, bx, 0.62, d / 2 + 0.83, PAL.darkMetal));
  }
  parts.push(box(1.66, 0.035, 0.035, 0, 0.83, d / 2 + 0.83, PAL.darkMetal));
  parts.push(box(1.2, 0.16, 0.4, 0, 0.16, d / 2 + 0.2, PAL.stone));
  parts.push(box(1.5, 0.16, 0.4, 0, 0.0, d / 2 + 0.55, PAL.stone));
  // 花箱
  parts.push(box(0.7, 0.34, 0.34, w * 0.42, 0.32, d / 2 + 0.16, PAL.wood));
  parts.push(ico(0.26, 0, w * 0.42, 0.6, d / 2 + 0.16, PAL.sage));
  // 按构件颜色归类材质：墙走抹灰、瓦走瓦面、窗走玻璃、柱与檐走木材
  // 已经打过标签的（例如屋面瓦）保留原标签，其余按构件材质补
  return merge(parts.map((g) => (g.attributes.aFacade ? g
    : facadeTag(g, houseMaterialKind(g), houseRoughness(g), houseGrain(g)))));
}

export const HOUSE_VARIANTS = [
  { w: 6.2, d: 5.2, h: 3.3, wall: 0xf6f1e6, trim: 0xe8dcc6, shutter: 0x2f6f6a, door: 0x9a5a3c },
  { w: 5.6, d: 4.8, h: 3.6, wall: 0xfbf6ec, trim: 0xe3d3b8, shutter: 0x4a6f9c, door: 0x7a4b63 },
];

/* ─────────────────────────────────────────────────────────────
 * 共享立面质感：给所有 Stage 的建筑墙体一套真实世界的表面反应。
 *
 * 这一层只改着色器，不增加任何三角面 —— 在 t=100 的峰值帧里，
 * 几何预算只剩不到五万面，质感必须靠像素而不是靠面数来买。
 *
 * aFacade 三通道按顶点携带“这块面是什么材质”：
 *   x = 粗糙度基准（0.2 玻璃 … 0.95 抹灰）
 *   y = 表面颗粒强度（0 = 光滑，1 = 粗糙石材）
 *   z = 类别码：0 普通 / 1 抹灰 / 2 石材 / 3 瓦面 / 4 木材 / 5 玻璃 / 6 布料
 * 类别决定噪声频率与明暗节奏，避免玻璃和石头用同一套颗粒。
 * ───────────────────────────────────────────────────────────── */

const FACADE_KIND = {
  plain: 0, plaster: 1, stone: 2, tile: 3, wood: 4, glass: 5, cloth: 6,
};

/**
 * 给一批几何体补默认立面标签：已经打过标签的原样保留。
 * 合并几何体要求所有输入的属性集一致，缺 aFacade 会让 mergeGeometries 失败。
 */
export function facadeEnsure(parts, kind = null, roughness = 0.85, grain = 0.4, kindMap = null) {
  // 先滤掉空项：merge 内部也会过滤，若这里保留 null 会让属性集错位
  return parts.filter(Boolean).map((g) => {
    if (g.attributes.aFacade) return g;
    if (kind) return facadeTag(g, kind, roughness, grain);
    if (kindMap) {
      const spec = kindMap[geoHex(g)];
      if (spec) return facadeTag(g, spec[0], spec[1], spec[2]);
    }
    const guessed = guessFacadeKind(g);
    return facadeTag(g, guessed.kind, guessed.roughness, guessed.grain);
  });
}

/**
 * 顶点色存的是线性值（three 的颜色管理会把 sRGB 转到工作空间），
 * 比对调色板前要还原成 sRGB，否则永远对不上。
 */
function toSrgb255(v) {
  const x = Math.max(0, Math.min(1, v));
  const s = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

/** 取几何体第一个顶点的 sRGB 颜色（十六进制） */
function geoHex(geo) {
  const c = geo.attributes.color;
  if (!c || c.count === 0) return 0;
  return (toSrgb255(c.getX(0)) << 16) | (toSrgb255(c.getY(0)) << 8) | toSrgb255(c.getZ(0));
}

/** 按顶点色猜一个构件的材质类别：窗是玻璃、瓦是陶、木是木、其余按亮度分抹灰与石。 */
function guessFacadeKind(geo) {
  const c = geo.attributes.color;
  if (!c || c.count === 0) return { kind: 'plain', roughness: 0.85, grain: 0.35 };
  const r = toSrgb255(c.getX(0)) / 255, g = toSrgb255(c.getY(0)) / 255, b = toSrgb255(c.getZ(0)) / 255;
  const hex = (toSrgb255(c.getX(0)) << 16) | (toSrgb255(c.getY(0)) << 8) | toSrgb255(c.getZ(0));
  if (hex === PAL.glass) return { kind: 'glass', roughness: 0.16, grain: 0 };
  if (hex === PAL.roofTile || hex === PAL.terracottaDark || hex === PAL.terracotta) {
    return { kind: 'tile', roughness: 0.66, grain: 0.45 };
  }
  if (hex === PAL.wood || hex === PAL.woodLight || hex === PAL.darkMetal) {
    return { kind: 'wood', roughness: 0.74, grain: 0.5 };
  }
  if (hex === PAL.stone || hex === PAL.stoneDark) {
    return { kind: 'stone', roughness: 0.82, grain: 0.8 };
  }
  // 中等亮度的偏灰构件当石材，浅色的当抹灰
  const lum = r * 0.3 + g * 0.6 + b * 0.1;
  if (lum < 0.34) return { kind: 'stone', roughness: 0.84, grain: 0.7 };
  return { kind: 'plaster', roughness: 0.92, grain: 1 };
}

/** 给几何体打上立面类别标签（写 aFacade 属性）。 */
export function facadeTag(geo, kind, roughness, grain) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  const k = FACADE_KIND[kind] ?? 0;
  for (let i = 0; i < n; i++) {
    arr[i * 3] = roughness;
    arr[i * 3 + 1] = grain;
    arr[i * 3 + 2] = k;
  }
  geo.setAttribute('aFacade', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/**
 * 建筑立面材质：顶点色打底，叠加真实世界的表面反应。
 *   - 大尺度色差与污渍（墙不是一块均匀的色卡）
 *   - 墙脚返潮：越贴近地面越脏、越偏灰绿
 *   - 顺墙流下的雨痕
 *   - 抹灰剥落露出底下的砖
 *   - 石材的块缝与明暗、瓦面的单片起伏、木百叶的板条、玻璃的镜面反射
 * 用法：facadeMaterial(mats.body, shared) 之后再叠加各自的几何专属逻辑。
 */
export function facadeMaterial(base, shared = null) {
  const mat = base.clone();
  mat.onBeforeCompile = (shader) => facadeSurface(shader, shared);
  mat.customProgramCacheKey = () => 'facade-surface';
  return mat;
}

/**
 * 把立面质感注入一个已有的着色器（供在别的材质逻辑之上叠加）。
 * shared 为 null 时夜里不发光。
 */
export function facadeSurface(shader, shared = null) {
  {
    shader.uniforms.uFacadeNight = shared ? shared.uNight : { value: 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aFacade;\nvarying vec3 vFacade;\nvarying vec3 vFacadePoint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = aFacade;\nvFacadePoint = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFacade;\nvarying vec3 vFacadePoint;\nuniform float uFacadeNight;\n'
        // 噪声函数可能已由 surfaceFinish 注入过，重复定义会编译失败
        + (shader.fragmentShader.includes('float vnoise') ? '' : NOISE_GLSL))
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // 立面坐标：把 z 折进 x，让同一面墙上的纹理沿宽度连续
        vec2 fuv = vec2(vFacadePoint.x + vFacadePoint.z * 0.86, vFacadePoint.y);
        float fkind = vFacade.z;
        float fgrain = vFacade.y;
        float frough = vFacade.x;
        // 近景才看得出细颗粒：远处退回纯色，避免闪烁
        float near = 1.0 - smoothstep(0.05, 0.24, length(fwidth(fuv)));

        // 大尺度色差：墙是一块块抹上去的，不是均匀喷漆
        float macro = vnoise(fuv * vec2(0.31, 0.19));
        float macro2 = vnoise(fuv * vec2(0.83, 0.52) + 11.3);
        // 中尺度污渍：雨水把灰泥冲出深浅不匀的斑
        float blot = vnoise(fuv * vec2(1.7, 0.62) + 4.7);
        // 细颗粒：抹灰面的砂粒
        float grit = vnoise(fuv * 14.0) * near;
        // 竖向雨痕：只出现在朝墙面上，檐下顺墙流
        float streak = smoothstep(0.55, 0.97, vnoise(vec2(fuv.x * 7.4, fuv.y * 0.34)));
        streak *= smoothstep(4.2, 1.2, vFacadePoint.y) * (1.0 - smoothstep(0.5, 0.9, fgrain));

        // 墙脚返潮：贴地的一段发暗、发绿
        float damp = (1.0 - smoothstep(0.22, 1.35, vFacadePoint.y)) * (0.35 + 0.65 * blot);

        // 抹灰剥落：露出下面的砖
        float isPlaster = step(0.5, fkind) * step(fkind, 1.5);
        float flake = smoothstep(0.60, 0.79, 0.55 * macro2 + 0.45 * blot);
        flake *= isPlaster * (0.35 + 0.65 * damp);

        float fValue = 1.0
          + (macro - 0.5) * 0.17 * fgrain
          + (macro2 - 0.5) * 0.10 * fgrain
          + (blot - 0.5) * 0.13 * fgrain
          + (grit - 0.5) * 0.15 * near * fgrain
          - damp * 0.24 * fgrain
          - streak * 0.13 * fgrain;
        diffuseColor.rgb *= fValue;

        // 剥落处变成砖色，并带上砖缝
        vec3 brick = vec3(0.46, 0.22, 0.15);
        float course = abs(fract(fuv.y * 13.0) - 0.5);
        float perpend = abs(fract(fuv.x * 5.2 + floor(fuv.y * 13.0) * 0.5) - 0.5);
        float joint = smoothstep(0.06, 0.16, min(course, perpend));
        vec3 bare = brick * (0.80 + 0.40 * vnoise(fuv * 22.0)) * (0.62 + 0.38 * joint);
        diffuseColor.rgb = mix(diffuseColor.rgb, bare, flake * 0.55 * fgrain);

        // 石材块缝：横向砌层 + 竖向错缝
        float isStone = step(1.5, fkind) * step(fkind, 2.5);
        if (isStone > 0.5) {
          float row = floor(fuv.y * 6.2);
          float seam = abs(fract(fuv.y * 6.2) - 0.5);
          float vseam = abs(fract(fuv.x * 2.6 + row * 0.37) - 0.5);
          float groove = smoothstep(0.40, 0.49, max(seam, vseam));
          diffuseColor.rgb *= 1.0 - groove * 0.34;
          diffuseColor.rgb *= 0.90 + 0.20 * vnoise(vec2(row, floor(fuv.x * 2.6 + row * 0.37)));
        }

        // 瓦面：单片起伏 + 瓦垄阴影
        float isTile = step(2.5, fkind) * step(fkind, 3.5);
        if (isTile > 0.5) {
          float pan = abs(fract(fuv.x * 3.1) - 0.5) * 2.0;
          float lap = abs(fract(fuv.y * 2.2) - 0.5) * 2.0;
          diffuseColor.rgb *= 0.80 + 0.30 * pan;
          diffuseColor.rgb *= 1.0 - smoothstep(0.62, 0.98, lap) * 0.26;
          diffuseColor.rgb *= 0.92 + 0.16 * vnoise(fuv * 9.0);
        }

        // 木百叶：板条横向间隔 + 漆面磨损
        float isWood = step(3.5, fkind) * step(fkind, 4.5);
        if (isWood > 0.5) {
          float slat = abs(fract(fuv.y * 9.5) - 0.5) * 2.0;
          diffuseColor.rgb *= 0.82 + 0.26 * slat;
          float wear = smoothstep(0.66, 0.86, vnoise(fuv * 5.5 + 2.1));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.35 + 0.05, wear * 0.5);
        }

        // 玻璃：夜里室内透出暖光（菲涅耳反射在法线就绪之后再叠）
        float isGlass = step(4.5, fkind) * step(fkind, 5.5);
        if (isGlass > 0.5) {
          diffuseColor.rgb *= 0.80 + 0.34 * vnoise(fuv * 3.0);
          totalEmissiveRadiance += vec3(0.86, 0.52, 0.26) * uFacadeNight * 0.55;
        }

        roughnessFactor = clamp(frough + (grit - 0.5) * 0.20 * near * fgrain
          + damp * 0.10 + streak * 0.06, 0.08, 1.0);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // 凹凸：抹灰的浅起伏 + 石缝与板条的深槽
        float fBumpH = (vnoise(fuv * 16.0) - 0.5) * 0.020 * vFacade.y * near;
        float isStoneN = step(1.5, vFacade.z) * step(vFacade.z, 2.5);
        if (isStoneN > 0.5) {
          float rowN = floor(fuv.y * 6.2);
          float sN = abs(fract(fuv.y * 6.2) - 0.5);
          float vN = abs(fract(fuv.x * 2.6 + rowN * 0.37) - 0.5);
          fBumpH -= smoothstep(0.40, 0.49, max(sN, vN)) * 0.075;
        }
        float isWoodN = step(3.5, vFacade.z) * step(vFacade.z, 4.5);
        if (isWoodN > 0.5) fBumpH -= (1.0 - abs(fract(fuv.y * 9.5) - 0.5) * 2.0) * 0.030;
        vec3 bxSurface = dFdx(-vViewPosition);
        vec3 bySurface = dFdy(-vViewPosition);
        vec3 tanX = cross(bySurface, normal);
        vec3 tanY = cross(normal, bxSurface);
        float vol = dot(bxSurface, tanX);
        vec3 bumps = sign(vol) * (dFdx(fBumpH) * tanX + dFdy(fBumpH) * tanY);
        normal = normalize(max(abs(vol), 1e-7) * normal - bumps);
        // 玻璃的菲涅耳反射：法线就绪后才能算，斜看时天空更亮
        if (isGlass > 0.5) {
          vec3 fvdir = normalize(vViewPosition);
          float ffres = pow(1.0 - clamp(dot(normalize(normal), fvdir), 0.0, 1.0), 3.2);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.52, 0.60), ffres * 0.62);
        }`);
  }
}
