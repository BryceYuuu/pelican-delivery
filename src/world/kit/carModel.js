// 程序化汽车模型：6 款轮廓一眼可辨的复古车型 × 每款 2 种车漆。
//
// 结构（全部由放样壳体 + 程序化细节件拼成，无任何外部素材）：
//   下车体：一串横截面沿车长放样，截面语义固定（底盘 → 侧裙 → 轮拱凹槽 → 腰线 → 引擎盖 / 行李厢盖）
//   座舱：另一条放样壳（风挡 → 车顶 → 后风挡），表面按顶点色区分车漆 / 玻璃 / 双色顶
//   造型件：按车型追加的独立构件（老爷车翼子板 + 踏板 / 50 年代尾鳍 / 甲壳虫鼓包 /
//            厢式车腰线与分体风挡 / 皮卡货斗 / 肌肉车进气鼓包）——每款车的侧面剪影互不相同
//   车轮：轮胎 + 轮辋 + 辐条 + 轮毂盖 + 刹车盘（轮辋面在 +Z，实例化时左轮绕 Y 翻 180° 让两侧轮辋都朝外）
//
// 顶点色承担材质分类（车漆 / 玻璃 / 镀铬 / 哑光黑 / 灯组 / 车牌），着色器据此切换粗糙度、金属度与自发光。
import * as THREE from 'three';
import { merge, box, cyl, paint } from './kitlib.js';

/* ── 材质分类用的保留色 ────────────────────────────── */
export const GLASS_HEX = 0x16232b;   // 深色反光玻璃
export const TRIM_HEX = 0x22262b;    // 哑光黑塑料：轮拱内衬 / 格栅 / 保险杠下沿
export const CHROME_HEX = 0xb9c2c8; // 镀铬：门把手 / 窗框饰条 / 排气口
export const TAIL_HEX = 0xfd3a2e;    // 尾灯（红，夜间自发光）
export const HEAD_HEX = 0xffd98f;    // 大灯（暖白，夜间自发光）
export const AMBER_HEX = 0xff9a1f;   // 转向灯
export const PLATE_HEX = 0xb6b1a4;   // 车牌底色
export const RUBBER_HEX = 0x1b1e21;  // 轮胎
export const RIM_HEX = 0xb6bcc0;     // 轮辋
export const TIREWALL_HEX = 0xd6d0c2; // 胎侧白边（复古白胎）
export const HUB_HEX = 0x9aa4aa;      // 轮毂盖

/* ── 车轮与轴距（全部车型共用一套车轮几何，保证车轮实例可共享） ── */
export const WHEEL_R = 0.32;         // 车轮半径 → 直径 0.64 m
export const WHEEL_W = 0.225;
export const AXLE_F = 1.30;          // 轴距 2.60 m
export const AXLE_R = -1.30;
export const TRACK_HALF = 0.775;     // 轮距 1.55 m

/* ── 放样工具 ──────────────────────────────────────── */

const _c = new THREE.Color();

/** 车身附加数据 aCar 的四通道：x=腔隙遮蔽(AO) y=棱边高光 z=路尘 w=金属闪片种子 */
const CAR_ZERO = [0, 0, 0, 0];

/** 简易几何缓冲（位置 / 法线 / 顶点色 / aCar） */
function newBuf() {
  return { pos: [], nor: [], col: [], car: [] };
}

/** 三角形（按给定法线输出顶点色） */
function pushTri(out, a, b, c, n, hex, car) {
  _c.set(hex);
  const k = car || CAR_ZERO;
  for (const p of [a, b, c]) {
    out.pos.push(p[0], p[1], p[2]);
    out.nor.push(n[0], n[1], n[2]);
    out.col.push(_c.r, _c.g, _c.b);
    out.car.push(k[0], k[1], k[2], k[3]);
  }
}

/** 四边形：按法线自动纠正绕序，避免背面剔除把面吃掉 */
function pushQuad(out, a, b, c, d, n, hex, car) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const s = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0;
  if (s) { pushTri(out, a, b, c, n, hex, car); pushTri(out, a, c, d, n, hex, car); }
  else { pushTri(out, a, c, b, n, hex, car); pushTri(out, a, d, c, n, hex, car); }
}

/** 缓冲 → BufferGeometry */
function bufGeo(out) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  g.setAttribute('aCar', new THREE.Float32BufferAttribute(out.car, 4));
  return g;
}

/** 位置哈希：给每个顶点一个稳定的伪随机种子（金属闪片用） */
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * 给几何体补上 aCar 顶点属性（材质分类仍只靠顶点色，aCar 只是追加的表面数据）。
 * ao=腔隙遮蔽 edge=棱边高光 dust=路尘 seed=闪片种子（<0 表示按位置自动生成）
 */
function withCar(geo, ao = 0, edge = 0, dust = 0, seed = -1) {
  const n = geo.attributes.position.count;
  const pos = geo.attributes.position;
  const arr = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    arr[i * 4] = ao;
    arr[i * 4 + 1] = edge;
    arr[i * 4 + 2] = dust;
    arr[i * 4 + 3] = seed >= 0 ? seed : hash3(pos.getX(i), pos.getY(i), pos.getZ(i));
  }
  geo.setAttribute('aCar', new THREE.BufferAttribute(arr, 4));
  return geo;
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * 把 (站 × 环) 网格展开成非索引几何体。
 * colorFor(站序号, 环段序号) → 颜色；offsetFor(站序号, 环段序号) → 沿法线外移量。
 */
function loft(stations, colorFor, offsetFor, carFor) {
  const m = stations[0].ring.length;
  const n = stations.length;
  const verts = new Float32Array(n * m * 3);
  for (let s = 0; s < n; s++) {
    const st = stations[s];
    for (let r = 0; r < m; r++) {
      const o = (s * m + r) * 3;
      verts[o] = st.x;
      verts[o + 1] = st.ring[r][1];
      verts[o + 2] = st.ring[r][0];
    }
  }
  // 面法线累加 → 平滑顶点法线
  const norms = new Float32Array(verts.length);
  const push = (a, b, c) => {
    const ux = verts[b * 3] - verts[a * 3], uy = verts[b * 3 + 1] - verts[a * 3 + 1], uz = verts[b * 3 + 2] - verts[a * 3 + 2];
    const vx = verts[c * 3] - verts[a * 3], vy = verts[c * 3 + 1] - verts[a * 3 + 1], vz = verts[c * 3 + 2] - verts[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      norms[k * 3] += nx; norms[k * 3 + 1] += ny; norms[k * 3 + 2] += nz;
    }
  };
  for (let s = 0; s < n - 1; s++) {
    for (let r = 0; r < m; r++) {
      const r2 = (r + 1) % m;
      const a = s * m + r, b = s * m + r2, c = (s + 1) * m + r, d = (s + 1) * m + r2;
      push(a, b, c);
      push(b, d, c);
    }
  }
  for (let i = 0; i < norms.length; i += 3) {
    const l = Math.hypot(norms[i], norms[i + 1], norms[i + 2]) || 1;
    norms[i] /= l; norms[i + 1] /= l; norms[i + 2] /= l;
  }
  // 展开成非索引（每面独立顶点，便于逐面上色与外移）
  const pos = [], nor = [], cols = [], cars = [];
  const tmp = new THREE.Color();
  const emit = (idx, hex, off, car) => {
    const o = idx * 3;
    let px = verts[o], py = verts[o + 1], pz = verts[o + 2];
    if (off) {
      px += norms[o] * off; py += norms[o + 1] * off; pz += norms[o + 2] * off;
    }
    pos.push(px, py, pz);
    nor.push(norms[o], norms[o + 1], norms[o + 2]);
    tmp.set(hex);
    cols.push(tmp.r, tmp.g, tmp.b);
    // 路尘随离地高度衰减；闪片种子按位置取，保证同一处永远一致
    const grime = car[2] * Math.max(0, Math.min(1, 1 - (py - 0.20) / 0.62));
    cars.push(car[0], car[1], grime, hash3(px, py, pz));
  };
  for (let s = 0; s < n - 1; s++) {
    for (let r = 0; r < m; r++) {
      const r2 = (r + 1) % m;
      const a = s * m + r, b = s * m + r2, c = (s + 1) * m + r, d = (s + 1) * m + r2;
      const hex = colorFor(s, r);
      const off = offsetFor ? offsetFor(s, r) : 0;
      const car = carFor ? carFor(s, r) : CAR_ZERO;
      emit(a, hex, off, car); emit(b, hex, off, car); emit(c, hex, off, car);
      emit(b, hex, off, car); emit(d, hex, off, car); emit(c, hex, off, car);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setAttribute('aCar', new THREE.Float32BufferAttribute(cars, 4));
  return g;
}

/** 端盖：把截面环收成三角扇（flip=true 为车头方向） */
function cap(station, flip, car) {
  const ring = station.ring;
  const m = ring.length;
  let cy = 0, cz = 0;
  for (const [z, y] of ring) { cy += y; cz += z; }
  cy /= m; cz /= m;
  const pos = [], nor = [], cols = [], cars = [];
  const hex = station.capColor ?? TRIM_HEX;
  const k = car || CAR_ZERO;
  for (let r = 0; r < m; r++) {
    const a = ring[r], b = ring[(r + 1) % m];
    // 截面点是 [z, y]，这里转成 (y, z)
    const tri = flip ? [[cy, cz], [b[1], b[0]], [a[1], a[0]]]
                     : [[cy, cz], [a[1], a[0]], [b[1], b[0]]];
    for (const [y, z] of tri) {
      pos.push(station.x, y, z);
      nor.push(flip ? 1 : -1, 0, 0);
      _c.set(hex);
      cols.push(_c.r, _c.g, _c.b);
      cars.push(k[0], k[1], k[2], k[3]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setAttribute('aCar', new THREE.Float32BufferAttribute(cars, 4));
  return g;
}

/** 网格采样：站 / 环可为小数，返回位置与法线 */
function sampleGrid(stations, s, r) {
  const m = stations[0].ring.length;
  const n = stations.length;
  const s0 = Math.min(n - 2, Math.max(0, Math.floor(s)));
  const r0 = Math.min(m - 1, Math.max(0, Math.floor(r)));
  const p = samplePos(stations, s, r);
  const nn = new THREE.Vector3();
  // 法线：有限差分
  const e = 0.35;
  const ps = samplePos(stations, Math.min(n - 1, s + e), r);
  const pm = samplePos(stations, Math.max(0, s - e), r);
  const pr = samplePos(stations, s, Math.min(m - 1, r + e));
  const pl = samplePos(stations, s, Math.max(0, r - e));
  nn.crossVectors(ps.clone().sub(pm), pr.clone().sub(pl)).normalize();
  if (nn.lengthSq() < 0.2) nn.set(0, 1, 0);
  return { p, n: nn };
}

function samplePos(stations, s, r) {
  const m = stations[0].ring.length;
  const n = stations.length;
  const s0 = Math.min(n - 2, Math.max(0, Math.floor(s)));
  const r0 = Math.min(m - 1, Math.max(0, Math.floor(r)));
  const fs = s - s0, fr = r - r0;
  const pts = [];
  for (const [si, ri] of [[s0, r0], [s0, r0 + 1], [s0 + 1, r0 + 1], [s0 + 1, r0]]) {
    const st = stations[si];
    const rr = Math.min(m - 1, ri);
    pts.push(new THREE.Vector3(st.x, st.ring[rr][1], st.ring[rr][0]));
  }
  return new THREE.Vector3()
    .addScaledVector(pts[0], (1 - fs) * (1 - fr))
    .addScaledVector(pts[1], (1 - fs) * fr)
    .addScaledVector(pts[2], fs * fr)
    .addScaledVector(pts[3], fs * (1 - fr));
}

/** 贴附在曲面上的一条窄带（门缝线 / 窗框饰条 / 轮眉 / 腰线色带） */
function ribbon(stations, path, width, offset, hex, car) {
  const samples = path.map(([s, r]) => sampleGrid(stations, s, r));
  const P = [], N = [], C = [], idx = [], CAR4 = [];
  const k = car || CAR_ZERO;
  _c.set(hex);
  for (let i = 0; i < samples.length; i++) {
    const cur = samples[i];
    const prev = samples[Math.max(0, i - 1)].p;
    const next = samples[Math.min(samples.length - 1, i + 1)].p;
    const tangent = next.clone().sub(prev);
    if (tangent.lengthSq() < 1e-9) tangent.set(1, 0, 0);
    tangent.normalize();
    const side = new THREE.Vector3().crossVectors(tangent, cur.n);
    if (side.lengthSq() < 1e-9) side.set(0, 0, 1);
    side.normalize().multiplyScalar(width * 0.5);
    const base = cur.p.clone().addScaledVector(cur.n, offset);
    for (const sgn of [-1, 1]) {
      const v = base.clone().addScaledVector(side, sgn);
      P.push(v.x, v.y, v.z);
      N.push(cur.n.x, cur.n.y, cur.n.z);
      C.push(_c.r, _c.g, _c.b);
      CAR4.push(k[0], k[1], k[2], k[3]);
    }
  }
  for (let i = 0; i < samples.length - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('aCar', new THREE.Float32BufferAttribute(CAR4, 4));
  g.setIndex(idx);
  return g;
}

/**
 * 沿圆弧扫掠一个闭合截面 —— 独立翼子板 / 鼓包翼子板。
 * profile: [[径向偏移, z 偏移], ...]，segs: 沿圆弧的分段数。
 */
function arcBand({ cx, cy, z, r, a0, a1, segs, profile, hex, car }) {
  const out = newBuf();
  const P = profile.length;
  let cr = 0, cz = 0;
  for (const p of profile) { cr += p[0]; cz += p[1]; }
  cr /= P; cz /= P;
  const pt = (i, k) => {
    const a = a0 + (a1 - a0) * (i / segs);
    const rad = r + profile[k][0];
    return [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, z + profile[k][1]];
  };
  for (let i = 0; i < segs; i++) {
    const am = a0 + (a1 - a0) * ((i + 0.5) / segs);
    const rad = [Math.cos(am), Math.sin(am), 0];
    const tan = [-Math.sin(am), Math.cos(am), 0];
    for (let k = 0; k < P; k++) {
      const k2 = (k + 1) % P;
      const er = profile[k2][0] - profile[k][0];
      const ez = profile[k2][1] - profile[k][1];
      const edge = [rad[0] * er, rad[1] * er, ez];
      let n = cross(tan, edge);
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      n = [n[0] / len, n[1] / len, n[2] / len];
      const mr = (profile[k][0] + profile[k2][0]) * 0.5 - cr;
      const mz = (profile[k][1] + profile[k2][1]) * 0.5 - cz;
      // 截面外法线必须背离截面形心
      if (n[0] * rad[0] * mr + n[1] * rad[1] * mr + n[2] * mz < 0) n = [-n[0], -n[1], -n[2]];
      pushQuad(out, pt(i, k), pt(i, k2), pt(i + 1, k2), pt(i + 1, k), n, hex, car);
    }
  }
  // 两端封盖
  for (const [i, sgn] of [[0, -1], [segs, 1]]) {
    const a = a0 + (a1 - a0) * (i / segs);
    const cen = [cx + Math.cos(a) * (r + cr), cy + Math.sin(a) * (r + cr), z + cz];
    const n = [-Math.sin(a) * sgn, Math.cos(a) * sgn, 0];
    for (let k = 0; k < P; k++) {
      const k2 = (k + 1) % P;
      const A = pt(i, k), B = pt(i, k2);
      const crv = cross([A[0] - cen[0], A[1] - cen[1], A[2] - cen[2]], [B[0] - cen[0], B[1] - cen[1], B[2] - cen[2]]);
      if (crv[0] * n[0] + crv[1] * n[1] + crv[2] * n[2] >= 0) pushTri(out, cen, A, B, n, hex, car);
      else pushTri(out, cen, B, A, n, hex, car);
    }
  }
  return bufGeo(out);
}

/** 由侧视多边形挤出的薄板（尾鳍） */
function blade(pts, depth, z0, hex, car) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, z0);
  paint(g, hex);
  return withCar(g, car ? car[0] : 0, car ? car[1] : 0, car ? car[2] : 0);
}

/* ── 截面构造 ─────────────────────────────────────── */

/** 下车体截面：底盘 → 侧裙 → 轮拱凹槽 → 肩线 → 顶面（16 点，环向闭合） */
/** 下车体表面数据：轮拱内衬压暗、肩线出棱边、底部挂路尘 */
function lowerCar(st, r) {
  const well = st.arch > 0.34;
  if (r <= 1 || r >= 15) return [0.85, 0.00, 0.50, 0];   // 底盘
  if (r === 2 || r === 14) return [0.45, 0.00, 1.00, 0];  // 侧裙下沿
  if (r === 3 || r === 13) return [well ? 0.80 : 0.24, 0.00, 0.85, 0];
  if (r === 4 || r === 12) return [0.05, 0.12, 0.55, 0];  // 侧壁
  if (r === 5 || r === 11) return [0.10, 0.95, 0.35, 0];  // 肩线（最宽处，转折最明显）
  if (r === 6 || r === 10) return [0.04, 0.30, 0.20, 0];
  if (r === 7 || r === 9) return [0.02, 0.45, 0.10, 0];   // 顶面转折
  return [0.02, 0.05, 0.05, 0];                          // 顶面中心
}

/** 座舱表面数据：玻璃不吃腔隙遮蔽，车顶转折出棱边 */
function cabinCar(st, r, mask) {
  if (mask(st, r)) return [0.02, 0.05, 0.05, 0];
  if (r === 0 || r === 1 || r === 17) return [0.70, 0.00, 0.40, 0];
  if (r === 2 || r === 16) return [0.16, 0.55, 0.30, 0];
  if (r === 3 || r === 15) return [0.06, 0.22, 0.20, 0];
  if (r === 4 || r === 14) return [0.03, 0.08, 0.10, 0];
  if (r === 5 || r === 13) return [0.02, 0.05, 0.05, 0];
  if (r === 6 || r === 12) return [0.03, 0.42, 0.05, 0];
  if (r === 7 || r === 11) return [0.05, 0.12, 0.03, 0];
  return [0.04, 0.04, 0.02, 0];
}

function lowerRing(st, T) {
  const { w, wt, yTop, yShoulder, yFloor, crown, arch } = st;
  const sill = T.sillFrac ?? 0.72;      // 底面宽度比例（厢式车接近 0.9）
  const side = T.sideFrac ?? 0.97;      // 侧面鼓出比例
  const mix = (p, q) => p + (q - p) * arch;
  const shoulder = yShoulder + (yTop - yShoulder) * 0.55;
  return [
    [0, yFloor],
    [w * sill, yFloor],
    [w * sill + 0.03, mix(T.sillY, T.wellY)],
    [w * (sill + 0.055), mix(T.sillY + 0.03, T.archTop - 0.05)],
    [w * side, mix(T.sillY + 0.13, T.archTop)],
    [w, yShoulder],
    [w * 0.99, shoulder],
    [wt, yTop],
    [0, yTop + crown],
    [-wt, yTop],
    [-w * 0.99, shoulder],
    [-w, yShoulder],
    [-w * side, mix(T.sillY + 0.13, T.archTop)],
    [-w * (sill + 0.055), mix(T.sillY + 0.03, T.archTop - 0.05)],
    [-w * sill - 0.03, mix(T.sillY, T.wellY)],
    [-w * sill, yFloor],
  ];
}

/** 座舱截面（圆弧顶）：底缘 → 侧壁（含侧倾） → 车顶（18 点，环向闭合） */
function cabinRing(st, baseW) {
  const { topY, topW, baseY, crown } = st;
  const h = Math.max(0.02, topY - baseY);
  const mid = Math.min(baseW * 0.99, topW * 1.06);
  return [
    [0, baseY],
    [baseW * 0.55, baseY],
    [baseW, baseY + 0.012],
    [baseW * 0.99, baseY + h * 0.28],
    [baseW * 0.94, baseY + h * 0.52],
    [mid, baseY + h * 0.74],
    [topW, baseY + h * 0.93],
    [topW * 0.78, baseY + h * 0.99],
    [topW * 0.45, baseY + h],
    [0, baseY + h + crown],
    [-topW * 0.45, baseY + h],
    [-topW * 0.78, baseY + h * 0.99],
    [-topW, baseY + h * 0.93],
    [-mid, baseY + h * 0.74],
    [-baseW * 0.94, baseY + h * 0.52],
    [-baseW * 0.99, baseY + h * 0.28],
    [-baseW, baseY + 0.012],
    [-baseW * 0.55, baseY],
  ];
}

/** 方盒座舱截面（厢式车 / 皮卡驾驶室）：近乎垂直的侧壁 + 平屋顶 */
function boxCabinRing(st, baseW) {
  const { topY, topW, baseY, crown } = st;
  const h = Math.max(0.02, topY - baseY);
  return [
    [0, baseY],
    [baseW * 0.55, baseY],
    [baseW, baseY + 0.012],
    [baseW, baseY + h * 0.70],
    [baseW * 0.998, baseY + h * 0.88],
    [topW * 1.01, baseY + h * 0.96],
    [topW, baseY + h * 0.995],
    [topW * 0.92, baseY + h],
    [topW * 0.5, baseY + h + crown * 0.6],
    [0, baseY + h + crown],
    [-topW * 0.5, baseY + h + crown * 0.6],
    [-topW * 0.92, baseY + h],
    [-topW, baseY + h * 0.99],
    [-topW * 1.01, baseY + h * 0.93],
    [-baseW * 0.998, baseY + h * 0.88],
    [-baseW, baseY + h * 0.70],
    [-baseW, baseY + 0.012],
    [-baseW * 0.55, baseY],
  ];
}

/** 轮拱高度系数：车轮处拱起，两轮之间与前后为 0 */
function archAmount(x, T) {
  let a = 0;
  for (const ax of [T.axleF, T.axleR]) {
    const d = Math.abs(x - ax);
    if (d < T.archR) {
      const t = 1 - (d / T.archR) * (d / T.archR);
      a = Math.max(a, Math.sqrt(t));
    }
  }
  return a;
}

/** 在关键帧表上线性插值出 [x] 处的参数 */
function sampleDeck(deck, x) {
  let prev = null, next = null;
  for (const k of deck) {
    if (k[0] <= x + 1e-6) { prev = k; break; }
  }
  for (let i = deck.length - 1; i >= 0; i--) {
    if (deck[i][0] >= x - 1e-6) { next = deck[i]; break; }
  }
  if (!prev) prev = deck[deck.length - 1];
  if (!next) next = deck[0];
  if (Math.abs(prev[0] - next[0]) < 1e-6) return prev.slice();
  const t = (x - prev[0]) / (next[0] - prev[0]);
  const out = [x];
  for (let i = 1; i < prev.length; i++) out.push(prev[i] + (next[i] - prev[i]) * t);
  return out;
}

/* ── 车身装配 ─────────────────────────────────────── */

function lowerStations(T, coarse) {
  const xs = new Set();
  if (coarse) {
    // 远景版：车身关键帧隔一取一，再补两个车轮站
    for (let i = 0; i < T.deck.length; i += 2) xs.add(+T.deck[i][0].toFixed(4));
    xs.add(T.axleF); xs.add(T.axleR);
  } else {
    for (const k of T.deck) xs.add(+k[0].toFixed(4));
    for (const ax of [T.axleF, T.axleR]) {
      for (const o of [-0.44, -0.30, -0.15, 0, 0.15, 0.30, 0.44]) xs.add(+(ax + o).toFixed(4));
    }
  }
  const list = [...xs].sort((a, b) => b - a);
  const kept = [];
  for (let i = 0; i < list.length; i++) {
    const p = sampleDeck(T.deck, list[i]);
    kept.push({
      x: p[0],
      yTop: p[1],
      wt: p[2],
      yShoulder: p[3],
      w: p[4],
      yFloor: T.floor,
      crown: T.crown,
      arch: archAmount(p[0], T),
    });
  }
  return kept.map((st) => ({ x: st.x, ring: lowerRing(st, T), arch: st.arch }));
}

function cabinStations(T, coarse) {
  const list = [];
  for (const [x, topY, topW, tag, glass] of T.cabin) {
    // 座舱底缘跟随下车体顶面，避免两者之间出现台阶
    const baseY = sampleDeck(T.deck, x)[1] - 0.02;
    list.push({ x, topY, topW, baseY, tag, glass, crown: T.crown * 0.8 });
  }
  const kept = [];
  const stride = coarse ? 3 : 1;
  for (let i = 0; i < list.length; i += stride) kept.push(list[i]);
  if (kept[kept.length - 1].x !== list[list.length - 1].x) kept.push(list[list.length - 1]);
  return kept.map((st) => ({
    x: st.x,
    tag: st.tag,
    glass: st.glass,
    ring: T.boxy ? boxCabinRing(st, T.cabinW) : cabinRing(st, T.cabinW),
  }));
}

/** 座舱上哪些面是玻璃（按站点标记 top=风挡/后窗，side=侧窗） */
function cabinGlassMask(T) {
  const top = T.boxy ? [6, 12] : [7, 10];
  const side = T.boxy ? [[2, 4], [13, 15]] : [[2, 5], [12, 16]];
  const inTop = (r) => r >= top[0] && r <= top[1];
  const inSide = (r) => side.some(([a, b]) => r >= a && r <= b);
  return (st, r) => {
    if (st.glass === 'top') return inTop(r);
    if (st.glass === 'side') return inSide(r);
    if (st.glass === 'both') return inTop(r) || inSide(r);
    return false;
  };
}

/** 指定车长位置处的车身最大半宽（保险杠要与车身同宽） */
function halfWidthAt(T, x) {
  return sampleDeck(T.deck, x)[4];
}

/** 车身外廓尺寸（碰撞盒用） */
export function carMetrics(spec) {
  const T = TYPES[spec.type];
  const halfLength = Math.min(2.35, Math.max(2.1, (T.extFront - T.extRear) / 2));
  return {
    halfLength: +halfLength.toFixed(3),
    halfWidth: 1.02,          // 含后视镜的实际外廓
    height: T.height,
    width: T.width,
    length: +(T.extFront - T.extRear).toFixed(3),
  };
}

/* ── 六款车型参数 ────────────────────────────────────
   deck : [x, 顶面高度, 顶面半宽, 肩线高度, 最大半宽]（车头 → 车尾）
   cabin: [x, 顶面高度, 顶面半宽, 站点标记, 玻璃标记]
          玻璃标记 none=无 / top=风挡或后窗 / side=侧窗 / both=两者都有
   wheelW: [前轮宽度系数, 后轮宽度系数]（相对 WHEEL_W）
   axleF / axleR: 该车型自己的前后轴位置（决定轴距与轮拱位置）
   extFront / extRear: 车身真实外廓（碰撞盒用）
*/
const TYPES = {
  /* ① 1930s 老爷车：独立翼子板 + 踏板 + 直立格栅 + 外挂圆大灯 + 尾部备胎 + 窄高轮胎 */
  classic30: {
    id: 'classic30', label: '1930s 老爷车',
    width: 1.68, height: 1.50, belt: 0.86, floor: 0.28, crown: 0.012,
    sillY: 0.40, wellY: 0.50, archTop: 0.72, archR: 0.44, cabinW: 0.700,
    sillFrac: 0.72, sideFrac: 0.96,
    axleF: 1.32, axleR: -1.40,
    extFront: 2.180, extRear: -2.330,
    accent: 0x53372a,               // 深棕：翼子板 + 踏板（双色）
    wheelW: [0.42, 0.42],
    deck: [
      [2.180, 0.640, 0.400, 0.560, 0.640],
      [2.080, 0.720, 0.470, 0.630, 0.710],
      [1.900, 0.775, 0.520, 0.680, 0.760],
      [1.560, 0.805, 0.550, 0.710, 0.790],
      [1.150, 0.825, 0.565, 0.740, 0.800],
      [0.780, 0.840, 0.575, 0.760, 0.805],
      [0.350, 0.848, 0.580, 0.772, 0.808],
      [-0.250, 0.848, 0.580, 0.772, 0.805],
      [-0.800, 0.840, 0.575, 0.762, 0.795],
      [-1.300, 0.822, 0.560, 0.742, 0.770],
      [-1.750, 0.795, 0.520, 0.712, 0.715],
      [-2.020, 0.762, 0.460, 0.678, 0.640],
      [-2.170, 0.710, 0.380, 0.630, 0.545],
    ],
    cabin: [
      [0.720, 0.900, 0.600, 'cowl', 'top'],
      [0.580, 1.080, 0.620, 'ws', 'top'],
      [0.450, 1.240, 0.625, 'ws', 'none'],
      [0.330, 1.380, 0.620, 'roofFront', 'side'],
      [0.150, 1.440, 0.605, 'roof', 'side'],
      [-0.300, 1.450, 0.600, 'roof', 'side'],
      [-0.520, 1.440, 0.590, 'roofRear', 'none'],
      [-0.680, 1.330, 0.575, 'bw', 'top'],
      [-0.820, 1.130, 0.545, 'bw', 'none'],
      [-0.930, 0.900, 0.480, 'deck', 'none'],
    ],
    details: {
      head: { x: 2.100, y: 0.860, z: 0.500, w: 0.00, h: 0.00, l: 0.00, round: 0.145, external: true, stalkY: 0.690 },
      tail: { x: -2.145, y: 0.810, z: 0.380, w: 0.00, h: 0.00, l: 0.00, round: 0.105 },
      amber: { x: 2.020, y: 0.540, z: 0.560, w: 0.00, h: 0.00, l: 0.00, round: 0.062 },
      grille: { x: 2.165, y: 0.680, z: 0.000, w: 0.075, h: 0.520, l: 0.640, bars: 7, vertical: true },
      bumperF: { x: 2.190, y: 0.450, z: 0.000, w: 0.090, h: 0.075, l: 1.020 },
      bumperR: { x: -2.190, y: 0.500, z: 0.000, w: 0.090, h: 0.075, l: 1.020 },
      plateF: { x: 2.205, y: 0.620, z: 0.000, w: 0.040, h: 0.110, l: 0.400 },
      plateR: { x: -2.205, y: 0.640, z: 0.000, w: 0.040, h: 0.110, l: 0.400 },
      exhaust: { x: -2.120, y: 0.290, z: 0.320, r: 0.035, h: 0.120, l: 0.130 },
      mirror: { x: 0.640, y: 1.020, z: 0.720, w: 0.105, h: 0.105, l: 0.105 },
      handles: [[-0.380, 0.855]],
      seams: [0.560, -0.640], hoodSeam: 0.720, trunkSeam: -0.930,
    },
  },

  /* ② 1950s 尾鳍轿车：夸张尾鳍 + 镀铬保险杠与格栅 + 双色车顶 + 圆尾灯 */
  fin50: {
    id: 'fin50', label: '1950s 尾鳍轿车',
    width: 1.90, height: 1.52, belt: 1.02, floor: 0.26, crown: 0.016,
    sillY: 0.42, wellY: 0.52, archTop: 0.74, archR: 0.45, cabinW: 0.775,
    axleF: 1.30, axleR: -1.35,
    extFront: 2.350, extRear: -2.350,
    accent: 0xe8e3d6,               // 象牙白双色顶
    twoTone: true,
    wheelW: [0.92, 0.92],
    deck: [
      [2.300, 0.880, 0.560, 0.740, 0.840],
      [2.200, 0.910, 0.600, 0.770, 0.870],
      [2.000, 0.945, 0.640, 0.805, 0.890],
      [1.600, 0.972, 0.680, 0.842, 0.902],
      [1.100, 0.995, 0.705, 0.862, 0.908],
      [0.600, 1.010, 0.715, 0.880, 0.912],
      [0.000, 1.015, 0.720, 0.885, 0.914],
      [-0.600, 1.015, 0.720, 0.885, 0.914],
      [-1.100, 1.005, 0.715, 0.878, 0.910],
      [-1.550, 0.985, 0.690, 0.858, 0.898],
      [-1.950, 0.955, 0.640, 0.826, 0.860],
      [-2.160, 0.915, 0.560, 0.790, 0.810],
      [-2.300, 0.870, 0.470, 0.755, 0.770],
    ],
    cabin: [
      [0.800, 1.040, 0.680, 'cowl', 'top'],
      [0.620, 1.185, 0.700, 'ws', 'top'],
      [0.420, 1.340, 0.710, 'ws', 'none'],
      [0.220, 1.460, 0.700, 'roofFront', 'side'],
      [0.000, 1.500, 0.680, 'roof', 'side'],
      [-0.400, 1.500, 0.670, 'roof', 'side'],
      [-0.620, 1.490, 0.660, 'roof', 'none'],
      [-1.050, 1.460, 0.640, 'roofRear', 'top'],
      [-1.300, 1.380, 0.620, 'bw', 'top'],
      [-1.550, 1.180, 0.590, 'bw', 'none'],
      [-1.800, 1.040, 0.540, 'bw', 'none'],
      [-1.950, 1.000, 0.480, 'deck', 'none'],
    ],
    details: {
      head: { x: 2.235, y: 0.810, z: 0.620, w: 0.00, h: 0.00, l: 0.00, round: 0.130 },
      tail: { x: -2.265, y: 0.830, z: 0.540, w: 0.00, h: 0.00, l: 0.00, round: 0.100 },
      amber: { x: 2.200, y: 0.560, z: 0.660, w: 0.060, h: 0.070, l: 0.130 },
      grille: { x: 2.270, y: 0.750, z: 0.000, w: 0.070, h: 0.300, l: 1.240, bars: 4, vertical: false },
      bumperF: { x: 2.290, y: 0.490, z: 0.000, w: 0.110, h: 0.160, l: 1.860 },
      bumperR: { x: -2.290, y: 0.550, z: 0.000, w: 0.110, h: 0.160, l: 1.860 },
      plateF: { x: 2.300, y: 0.650, z: 0.000, w: 0.040, h: 0.120, l: 0.420 },
      plateR: { x: -2.300, y: 0.660, z: 0.000, w: 0.040, h: 0.120, l: 0.420 },
      exhaust: null,
      mirror: { x: 0.700, y: 1.090, z: 0.900, w: 0.120, h: 0.085, l: 0.150 },
      handles: [[-0.120, 0.940], [-0.850, 0.940]],
      seams: [0.560, -0.300, -1.180], hoodSeam: 0.800, trunkSeam: -1.950,
    },
  },

  /* ③ 圆润甲壳虫风格小车：半圆车顶 + 鼓包翼子板 + 圆灯 + 短尾 */
  beetle: {
    id: 'beetle', label: '圆润甲壳虫小车',
    width: 1.70, height: 1.48, belt: 0.98, floor: 0.26, crown: 0.018,
    sillY: 0.40, wellY: 0.50, archTop: 0.72, archR: 0.44, cabinW: 0.720,
    axleF: 1.25, axleR: -1.28,
    extFront: 2.190, extRear: -2.160,
    accent: 0x1f2a33,               // 深海蓝：侧饰条
    wheelW: [0.80, 0.80],
    deck: [
      [2.150, 0.775, 0.420, 0.670, 0.690],
      [2.040, 0.828, 0.500, 0.710, 0.740],
      [1.800, 0.880, 0.560, 0.750, 0.780],
      [1.400, 0.930, 0.600, 0.788, 0.800],
      [0.900, 0.965, 0.620, 0.815, 0.812],
      [0.300, 0.985, 0.630, 0.835, 0.818],
      [-0.300, 0.985, 0.630, 0.835, 0.818],
      [-0.900, 0.965, 0.615, 0.815, 0.800],
      [-1.400, 0.920, 0.565, 0.780, 0.755],
      [-1.800, 0.855, 0.480, 0.725, 0.690],
      [-2.100, 0.780, 0.380, 0.665, 0.615],
    ],
    cabin: [
      [0.700, 0.995, 0.630, 'cowl', 'top'],
      [0.550, 1.135, 0.670, 'ws', 'top'],
      [0.380, 1.295, 0.690, 'ws', 'none'],
      [0.200, 1.400, 0.675, 'roofFront', 'side'],
      [0.000, 1.460, 0.640, 'roof', 'side'],
      [-0.450, 1.455, 0.615, 'roof', 'side'],
      [-0.800, 1.405, 0.575, 'roofRear', 'none'],
      [-1.060, 1.270, 0.530, 'bw', 'top'],
      [-1.320, 1.120, 0.480, 'bw', 'none'],
      [-1.560, 0.975, 0.405, 'deck', 'none'],
    ],
    details: {
      head: { x: 2.030, y: 0.830, z: 0.470, w: 0.00, h: 0.00, l: 0.00, round: 0.125 },
      tail: { x: -2.085, y: 0.785, z: 0.430, w: 0.00, h: 0.00, l: 0.00, round: 0.095 },
      amber: { x: 1.980, y: 0.620, z: 0.540, w: 0.055, h: 0.060, l: 0.120 },
      grille: { x: 2.120, y: 0.660, z: 0.000, w: 0.060, h: 0.190, l: 0.520, bars: 3, vertical: false },
      bumperF: { x: 2.130, y: 0.500, z: 0.000, w: 0.080, h: 0.080, l: 0.900 },
      bumperR: { x: -2.120, y: 0.540, z: 0.000, w: 0.080, h: 0.080, l: 0.900 },
      plateF: { x: 2.140, y: 0.640, z: 0.000, w: 0.040, h: 0.100, l: 0.380 },
      plateR: { x: -2.135, y: 0.670, z: 0.000, w: 0.040, h: 0.100, l: 0.380 },
      exhaust: { x: -2.060, y: 0.290, z: 0.250, r: 0.032, h: 0.110, l: 0.120 },
      mirror: { x: 0.600, y: 1.050, z: 0.800, w: 0.110, h: 0.080, l: 0.140 },
      handles: [[-0.250, 0.905]],
      seams: [0.480, -0.700], hoodSeam: 0.700, trunkSeam: -1.560,
    },
  },

  /* ④ 复古厢式面包车：方盒造型 + 双色腰线 + 圆灯 + 分体风挡 + 侧窗一排 */
  van: {
    id: 'van', label: '复古厢式面包车',
    width: 1.94, height: 2.08, belt: 1.12, floor: 0.26, crown: 0.012,
    sillY: 0.40, wellY: 0.48, archTop: 0.70, archR: 0.44, cabinW: 0.945,
    sillFrac: 0.82, sideFrac: 0.985, boxy: true,
    axleF: 1.25, axleR: -1.32,
    extFront: 2.300, extRear: -2.290,
    accent: 0xd9c27a,               // 奶油黄双色腰线
    wheelW: [0.88, 0.88],
    deck: [
      [2.250, 1.060, 0.740, 0.940, 0.900],
      [2.150, 1.080, 0.780, 0.960, 0.920],
      [1.900, 1.100, 0.810, 0.980, 0.935],
      [1.000, 1.115, 0.830, 1.000, 0.945],
      [0.000, 1.120, 0.830, 1.000, 0.945],
      [-1.000, 1.115, 0.830, 1.000, 0.945],
      [-1.900, 1.100, 0.810, 0.980, 0.935],
      [-2.100, 1.060, 0.760, 0.940, 0.920],
      [-2.200, 1.000, 0.670, 0.880, 0.860],
    ],
    cabin: [
      [1.980, 1.280, 0.900, 'cowl', 'top'],
      [1.920, 1.930, 0.900, 'ws', 'none'],
      [1.860, 2.020, 0.900, 'roofFront', 'none'],
      [0.000, 2.050, 0.900, 'roof', 'none'],
      [-1.550, 2.050, 0.900, 'roof', 'none'],
      [-1.950, 2.030, 0.880, 'roofRear', 'none'],
      [-2.150, 1.880, 0.800, 'deck', 'none'],
    ],
    details: {
      head: { x: 2.185, y: 0.890, z: 0.630, w: 0.00, h: 0.00, l: 0.00, round: 0.135 },
      tail: { x: -2.185, y: 0.830, z: 0.720, w: 0.00, h: 0.00, l: 0.00, round: 0.100 },
      amber: { x: 2.170, y: 0.640, z: 0.720, w: 0.060, h: 0.070, l: 0.130 },
      grille: { x: 2.215, y: 0.760, z: 0.000, w: 0.070, h: 0.280, l: 1.150, bars: 3, vertical: false },
      bumperF: { x: 2.240, y: 0.490, z: 0.000, w: 0.110, h: 0.150, l: 1.840 },
      bumperR: { x: -2.240, y: 0.540, z: 0.000, w: 0.100, h: 0.130, l: 1.840 },
      plateF: { x: 2.250, y: 0.650, z: 0.000, w: 0.040, h: 0.120, l: 0.420 },
      plateR: { x: -2.250, y: 0.660, z: 0.000, w: 0.040, h: 0.120, l: 0.420 },
      exhaust: null,
      mirror: { x: 1.980, y: 1.430, z: 0.960, w: 0.130, h: 0.200, l: 0.140 },
      handles: [[0.700, 1.160], [-0.700, 1.160]],
      seams: [0.750, -0.750], hoodSeam: 1.980, trunkSeam: -2.150,
    },
  },

  /* ⑤ 复古皮卡：驾驶室 + 敞口货斗 + 镀铬格栅 + 较高离地 */
  pickup: {
    id: 'pickup', label: '复古皮卡',
    width: 1.94, height: 1.82, belt: 1.26, floor: 0.34, crown: 0.012,
    sillY: 0.50, wellY: 0.60, archTop: 0.84, archR: 0.46, cabinW: 0.920,
    sillFrac: 0.84, sideFrac: 0.98, boxy: true,
    axleF: 1.32, axleR: -1.30,
    extFront: 2.350, extRear: -2.420,
    accent: 0x2f5d4a,               // 墨绿：货斗侧板嵌条
    wheelW: [0.92, 0.92],
    deck: [
      [2.300, 1.100, 0.740, 0.980, 0.900],
      [2.180, 1.150, 0.780, 1.030, 0.925],
      [1.950, 1.190, 0.810, 1.070, 0.945],
      [1.400, 1.235, 0.830, 1.115, 0.955],
      [0.800, 1.255, 0.840, 1.130, 0.960],
      [0.200, 1.260, 0.840, 1.130, 0.960],
      [-0.300, 1.260, 0.835, 1.130, 0.955],
      [-0.560, 1.255, 0.820, 1.130, 0.945],
      [-0.640, 1.010, 0.800, 0.930, 0.940],
      [-1.300, 1.005, 0.800, 0.930, 0.940],
      [-2.100, 1.000, 0.790, 0.925, 0.930],
      [-2.350, 0.985, 0.730, 0.905, 0.880],
    ],
    cabin: [
      [0.950, 1.300, 0.850, 'cowl', 'top'],
      [0.800, 1.460, 0.865, 'ws', 'top'],
      [0.620, 1.620, 0.865, 'ws', 'none'],
      [0.450, 1.730, 0.845, 'roofFront', 'side'],
      [0.200, 1.760, 0.825, 'roof', 'side'],
      [-0.200, 1.760, 0.825, 'roof', 'side'],
      [-0.350, 1.730, 0.815, 'roofRear', 'none'],
      [-0.480, 1.570, 0.780, 'bw', 'top'],
      [-0.580, 1.340, 0.720, 'bw', 'none'],
    ],
    details: {
      head: { x: 2.225, y: 0.930, z: 0.620, w: 0.00, h: 0.00, l: 0.00, round: 0.140 },
      tail: { x: -2.330, y: 0.840, z: 0.720, w: 0.00, h: 0.00, l: 0.00, round: 0.100 },
      amber: { x: 2.200, y: 0.680, z: 0.700, w: 0.060, h: 0.070, l: 0.130 },
      grille: { x: 2.260, y: 0.870, z: 0.000, w: 0.075, h: 0.440, l: 1.260, bars: 9, vertical: true },
      bumperF: { x: 2.290, y: 0.620, z: 0.000, w: 0.120, h: 0.170, l: 1.900 },
      bumperR: { x: -2.360, y: 0.740, z: 0.000, w: 0.110, h: 0.140, l: 1.900 },
      plateF: { x: 2.300, y: 0.780, z: 0.000, w: 0.040, h: 0.120, l: 0.420 },
      plateR: { x: -2.370, y: 0.780, z: 0.000, w: 0.040, h: 0.120, l: 0.420 },
      exhaust: { x: -2.330, y: 0.380, z: 0.520, r: 0.040, h: 0.140, l: 0.140 },
      mirror: { x: 0.960, y: 1.370, z: 0.960, w: 0.130, h: 0.180, l: 0.150 },
      handles: [[0.100, 1.230]],
      seams: [0.900, -0.520], hoodSeam: 0.950, trunkSeam: -0.640,
    },
  },

  /* ⑥ 肌肉车：长引擎盖 + 短尾溜背 + 宽后轮 + 进气鼓包 */
  muscle: {
    id: 'muscle', label: '肌肉车',
    width: 1.98, height: 1.46, belt: 1.07, floor: 0.24, crown: 0.016,
    sillY: 0.38, wellY: 0.48, archTop: 0.70, archR: 0.46, cabinW: 0.780,
    axleF: 1.45, axleR: -1.22,
    extFront: 2.390, extRear: -2.390,
    accent: 0x16181c,               // 哑光黑：进气格栅与鸭尾
    wheelW: [0.92, 1.42],           // 后轮明显更宽
    deck: [
      [2.350, 0.965, 0.580, 0.815, 0.870],
      [2.290, 0.975, 0.620, 0.830, 0.895],
      [2.050, 0.988, 0.660, 0.852, 0.925],
      [1.600, 0.996, 0.700, 0.872, 0.958],
      [1.100, 1.000, 0.715, 0.885, 0.975],
      [0.750, 1.005, 0.725, 0.895, 0.980],
      [0.200, 1.008, 0.730, 0.905, 0.985],
      [-0.300, 1.008, 0.730, 0.905, 0.985],
      [-1.200, 1.005, 0.735, 0.910, 1.000],
      [-1.700, 0.985, 0.715, 0.890, 0.990],
      [-2.050, 0.955, 0.665, 0.855, 0.950],
      [-2.350, 0.925, 0.580, 0.820, 0.890],
    ],
    cabin: [
      [0.750, 1.040, 0.720, 'cowl', 'top'],
      [0.560, 1.200, 0.740, 'ws', 'top'],
      [0.360, 1.330, 0.740, 'ws', 'none'],
      [0.160, 1.480, 0.720, 'roofFront', 'side'],
      [-0.450, 1.500, 0.700, 'roof', 'top'],
      [-0.850, 1.430, 0.660, 'roof', 'top'],
      [-1.300, 1.280, 0.600, 'roofRear', 'top'],
      [-1.750, 1.110, 0.540, 'bp', 'top'],
      [-2.100, 0.985, 0.460, 'bp', 'top'],
      [-2.300, 0.935, 0.400, 'deck', 'none'],
    ],
    details: {
      head: { x: 2.290, y: 0.830, z: 0.620, w: 0.075, h: 0.135, l: 0.370 },
      tail: { x: -2.320, y: 0.840, z: 0.620, w: 0.075, h: 0.130, l: 0.360 },
      amber: { x: 2.290, y: 0.560, z: 0.620, w: 0.060, h: 0.070, l: 0.130 },
      grille: { x: 2.320, y: 0.720, z: 0.000, w: 0.070, h: 0.280, l: 1.240, bars: 3, vertical: false },
      bumperF: { x: 2.330, y: 0.380, z: 0.000, w: 0.110, h: 0.110, l: 1.760 },
      bumperR: { x: -2.330, y: 0.440, z: 0.000, w: 0.110, h: 0.110, l: 1.760 },
      plateF: { x: 2.345, y: 0.560, z: 0.000, w: 0.040, h: 0.120, l: 0.420 },
      plateR: { x: -2.345, y: 0.580, z: 0.000, w: 0.040, h: 0.120, l: 0.420 },
      exhaust: { x: -2.320, y: 0.300, z: 0.400, r: 0.042, h: 0.140, l: 0.150 },
      mirror: { x: 0.480, y: 1.115, z: 0.900, w: 0.120, h: 0.085, l: 0.150 },
      handles: [[-0.150, 0.985], [-0.850, 0.985]],
      seams: [0.480, -0.320, -1.050], hoodSeam: 0.750, trunkSeam: -2.300,
    },
  },
};

/* ── 车型 × 车漆组合（确定性选择，同一辆车永远长一样） ── */
export const CAR_SPECS = [
  { type: 'classic30', paint: 0x2f6f4f },  // 松林绿
  { type: 'classic30', paint: 0x7a1f1f },  // 酒红
  { type: 'fin50', paint: 0x8c1f2b },      // 勃艮第红（配象牙白顶）
  { type: 'fin50', paint: 0x1b3a5c },      // 藏青（配象牙白顶）
  { type: 'beetle', paint: 0x2b2f36 },     // 曜石黑
  { type: 'beetle', paint: 0xd9a13a },     // 芥末黄
  { type: 'van', paint: 0xf0e4c8 },        // 奶油白
  { type: 'van', paint: 0x3f7f74 },        // 海沫绿
  { type: 'pickup', paint: 0x9c3b22 },     // 砖红
  { type: 'pickup', paint: 0x5a6b8c },     // 钢蓝
  { type: 'muscle', paint: 0xe2a01c },     // 赛车黄
  { type: 'muscle', paint: 0x111417 },     // 哑光黑
];
export const PAINT_COLORS = CAR_SPECS.map((s) => s.paint);

/** 各车型的第二色（双色车顶 / 腰线 / 装饰件），需要参与车漆材质分类 */
export const ACCENT_COLORS = Object.values(TYPES).map((t) => t.accent);

/** 各车型轮胎宽度系数（前 / 后） */
export const WHEEL_WIDTHS = Object.fromEntries(Object.values(TYPES).map((t) => [t.id, t.wheelW]));

/** 各车型自己的前后轴位置（前 / 后） */
export const AXLE_OFFSETS = Object.fromEntries(Object.values(TYPES).map((t) => [t.id, [t.axleF, t.axleR]]));

/**
 * 车身的分缝信息（供着色器绘制，不再增加面片）。
 * seams: 门缝的车长位置；hoodX / trunkX: 引擎盖线、后备箱线的车长位置；
 * fuel: 加油口盖中心的 (x, y, z)。
 */
export function carSurfaceHints(spec) {
  const T = TYPES[spec.type];
  const d = T.details;
  const rear = T.deck[T.deck.length - 1];
  const fx = rear[0] + (T.extFront - T.extRear) * 0.18;
  const p = sampleDeck(T.deck, fx);
  return {
    seams: d.seams.slice(0, 4),
    hoodX: d.hoodSeam,
    trunkX: d.trunkSeam,
    fuel: [fx, p[3], p[4]],
    fuelR: 0.072,
  };
}

/** 灯组位置（车身局部坐标），用于夜间光晕与路面投光 */
export function carLampOffsets(spec) {
  const T = TYPES[spec.type];
  const d = T.details;
  const h = d.head, t = d.tail;
  const deckF = T.deck[0], deckR = T.deck[T.deck.length - 1];
  const head = h.round
    ? { x: (h.external ? h.x : deckF[0] + 0.004) + 0.020, y: h.external ? h.y : deckF[1] - h.round * 1.15, z: h.z, r: h.round }
    : { x: deckF[0] - h.w * 0.5 + 0.036, y: h.y, z: h.z, r: Math.max(h.w, h.h) * 0.6 };
  const tail = t.round
    ? { x: deckR[0] - 0.020, y: deckR[1] - t.round * 1.15, z: t.z, r: t.round }
    : { x: deckR[0] + t.w * 0.5 - 0.036, y: t.y, z: t.z, r: Math.max(t.w, t.h) * 0.6 };
  return { head, tail, poolX: deckF[0] + 0.55, poolHalf: T.width * 0.5 };
}

/* ── 车型专属造型件 ─────────────────────────────────── */

/**
 * 嵌入式灯组：镀铬灯圈 + 反光碗 + 自发光灯罩。
 * 沿 +X 建模（灯罩朝 +X），dir=-1 时整体翻到车尾。
 * 灯碗向车体内延伸，所以灯是"嵌"在车身里而不是浮在表面。
 */
function lampParts(px, py, pz, dir, r, hex, segs = 8) {
  const parts = [];
  const flip = dir > 0 ? 0 : Math.PI;
  const add = (geo, color, lx) => {
    geo.translate(lx, 0, 0);
    geo.rotateY(flip);
    geo.translate(px, py, pz);
    parts.push(paint(geo, color));
  };
  // 镀铬灯圈（外圈管，卡在车身表面上）
  add(new THREE.CylinderGeometry(r, r, 0.044, segs, 1, true).rotateZ(-Math.PI / 2), CHROME_HEX, -0.008);
  // 反光碗：前端开口大、后端收拢，形成锥形反射面
  add(new THREE.CylinderGeometry(r * 0.86, r * 0.30, 0.095, segs, 1, true).rotateZ(-Math.PI / 2), CHROME_HEX, -0.048);
  // 灯罩：略微外凸的短圆台
  add(new THREE.CylinderGeometry(r * 0.50, r * 0.50, 0.050, segs, 1, false).rotateZ(-Math.PI / 2), hex, -0.004);
  return parts;
}

/** 矩形灯组：镀铬灯碗 + 镀铬灯圈 + 自发光灯罩 */
function rectLampParts(px, py, pz, dir, w, h, l, hex) {
  const parts = [];
  const d = dir * 0.5;
  parts.push(paint(box(w + 0.040, h + 0.040, l + 0.020, px - dir * 0.014, py, pz), CHROME_HEX));
  parts.push(paint(box(w + 0.018, h + 0.018, l + 0.036, px + dir * 0.004, py, pz), CHROME_HEX));
  parts.push(paint(box(w, h, l, px + dir * 0.016, py, pz), hex));
  return parts;
}

/** 沿下车体侧面的一条饰条（双色腰线 / 镀铬侧饰条） */
function sideBand(low, ringIndex, width, hex, offset = 0.005) {
  const path = [];
  for (let i = 0; i < low.length; i++) path.push([i + 0.001, ringIndex]);
  return ribbon(low, path, width, offset, hex);
}

const EXTRAS = {
  /* 老爷车：独立弧形翼子板 + 踏板 + 直立格栅框 + 尾部备胎 */
  classic30(T, spec, ctx) {
    const parts = [];
    const acc = T.accent;
    const prof = [[0.055, -0.115], [0.055, 0.115], [-0.026, 0.115], [-0.026, -0.115]];
    for (const ax of [T.axleF, T.axleR]) {
      for (const side of [-1, 1]) {
        parts.push(arcBand({
          cx: ax, cy: WHEEL_R, z: side * 0.720, r: 0.450,
          a0: -0.24, a1: Math.PI + 0.24, segs: 9, profile: prof, hex: acc,
        }));
        // 翼子板与车身的连接柱
        parts.push(paint(box(0.07, 0.12, 0.055, ax, 0.390, side * 0.720), TRIM_HEX));
      }
    }
    // 踏板（running board）
    for (const side of [-1, 1]) {
      parts.push(paint(box(1.56, 0.055, 0.190, -0.04, 0.380, side * 0.700), acc));
      parts.push(paint(box(1.56, 0.018, 0.202, -0.04, 0.412, side * 0.700), CHROME_HEX));
    }
    // 直立格栅的镀铬外框
    parts.push(paint(box(0.090, 0.070, 0.720, 2.140, 0.980, 0), CHROME_HEX));
    parts.push(paint(box(0.090, 0.070, 0.720, 2.140, 0.380, 0), CHROME_HEX));
    for (const side of [-1, 1]) parts.push(paint(box(0.090, 0.540, 0.070, 2.140, 0.680, side * 0.325), CHROME_HEX));
    // 尾部备胎（横置在车尾）
    const spare = new THREE.TorusGeometry(0.262, 0.056, 4, 10).rotateY(Math.PI / 2).translate(-2.255, 0.780, 0);
    parts.push(paint(spare, RUBBER_HEX));
    parts.push(paint(new THREE.CircleGeometry(0.115, 12).rotateY(-Math.PI / 2).translate(-2.255, 0.780, 0), RIM_HEX));
    parts.push(paint(box(0.10, 0.16, 0.10, -2.150, 0.780, 0), TRIM_HEX));
    return parts;
  },

  /* 50 年代：尾鳍 + 镀铬保险杠护杠 + 引擎盖饰品 */
  fin50(T, spec, ctx) {
    const parts = [];
    const fin = [
      [-0.950, 0.980], [-1.500, 0.985], [-2.050, 0.985], [-2.280, 0.955],
      [-2.280, 1.345], [-2.050, 1.235], [-1.500, 1.115], [-0.950, 1.085],
    ];
    for (const side of [-1, 1]) {
      parts.push(blade(fin, 0.090, side > 0 ? 0.790 : -0.880, spec.paint));
      // 尾鳍根部的镀铬饰条
      parts.push(paint(box(1.10, 0.030, 0.100, -1.560, 1.000, side * 0.832), CHROME_HEX));
    }
    // 引擎盖饰品
    parts.push(paint(new THREE.CylinderGeometry(0.030, 0.048, 0.110, 8).translate(2.140, 1.040, 0), CHROME_HEX));
    // 侧镀铬饰条
    parts.push(sideBand(ctx.low, 5, 0.035, CHROME_HEX, 0.006));
    return parts;
  },

  /* 甲壳虫：鼓包翼子板 + 侧饰条 */
  beetle(T, spec, ctx) {
    const parts = [];
    const prof = [[0.050, -0.150], [0.068, -0.082], [0.068, 0.082], [0.050, 0.150], [-0.032, 0.150], [-0.032, -0.150]];
    for (const ax of [T.axleF, T.axleR]) {
      for (const side of [-1, 1]) {
        parts.push(arcBand({
          cx: ax, cy: WHEEL_R, z: side * 0.720, r: 0.455,
          a0: -0.34, a1: Math.PI + 0.34, segs: 8, profile: prof, hex: spec.paint,
        }));
      }
    }
    // 侧饰条（第二色）
    parts.push(sideBand(ctx.low, 5, 0.045, T.accent, 0.006));
    return parts;
  },

  /* 厢式面包车：分体风挡立柱 + 一排侧窗 + 双色腰线 */
  van(T, spec, ctx) {
    const parts = [];
    // 分体风挡中间立柱
    parts.push(paint(box(0.070, 0.620, 0.075, 1.972, 1.610, 0), spec.paint));
    // 一排侧窗
    for (const side of [-1, 1]) {
      for (const wx of [1.250, 0.470, -0.310, -1.090]) {
        parts.push(paint(box(0.640, 0.520, 0.016, wx, 1.580, side * 0.948), GLASS_HEX));
      }
      // 腰线（双色）
      parts.push(sideBand(ctx.low, 5, 0.260, T.accent, 0.006));
    }
    // 车顶通风口
    parts.push(paint(box(0.420, 0.070, 0.360, -0.500, 2.065, 0), spec.paint));
    // 后门把手
    for (const side of [-1, 1]) parts.push(paint(box(0.040, 0.090, 0.140, -2.160, 1.150, side * 0.760), CHROME_HEX));
    return parts;
  },

  /* 皮卡：敞口货斗 + 镀铬货斗护条 + 侧板嵌条 */
  pickup(T, spec, ctx) {
    const parts = [];
    const floorY = 1.010, wallTop = 1.340, halfW = 0.900;
    const x0 = -0.640, x1 = -2.350, len = Math.abs(x1 - x0), mid = (x0 + x1) / 2;
    // 货斗底板
    parts.push(paint(box(len - 0.02, 0.060, halfW * 2 - 0.10, mid, floorY + 0.020, 0), TRIM_HEX));
    // 两侧板
    for (const side of [-1, 1]) {
      parts.push(paint(box(len, wallTop - floorY, 0.075, mid, (wallTop + floorY) / 2, side * (halfW - 0.037)), spec.paint));
      // 侧板嵌条（第二色）
      parts.push(paint(box(len - 0.16, 0.100, 0.016, mid, floorY + 0.150, side * (halfW + 0.003)), T.accent));
      // 镀铬护条
      parts.push(paint(box(len + 0.02, 0.045, 0.090, mid, wallTop + 0.012, side * (halfW - 0.030)), CHROME_HEX));
      // 侧板加强筋
      for (const rx of [-1.05, -1.75]) {
        parts.push(paint(box(0.060, wallTop - floorY - 0.06, 0.030, rx, (wallTop + floorY) / 2, side * (halfW + 0.006)), TRIM_HEX));
      }
    }
    // 尾门
    parts.push(paint(box(0.070, wallTop - floorY, halfW * 2 - 0.06, x1 + 0.040, (wallTop + floorY) / 2, 0), spec.paint));
    parts.push(paint(box(0.020, 0.070, 0.220, x1 - 0.002, floorY + 0.190, 0), CHROME_HEX));
    return parts;
  },

  /* 肌肉车：进气鼓包 + 鸭尾扰流 + 引擎盖黑条 + 双排气 */
  muscle(T, spec, ctx) {
    const parts = [];
    // 引擎盖进气鼓包
    parts.push(paint(box(0.580, 0.110, 0.440, 1.620, 1.040, 0), spec.paint));
    parts.push(paint(box(0.055, 0.090, 0.360, 1.350, 1.028, 0), TRIM_HEX));
    // 引擎盖中央黑条
    const hoodPath = [];
    for (let i = 0; i < ctx.low.length; i++) {
      if (ctx.low[i].x > 0.60) hoodPath.push([i + 0.001, 8]);
    }
    if (hoodPath.length > 2) parts.push(ribbon(ctx.low, hoodPath, 0.260, 0.004, T.accent));
    // 鸭尾扰流
    parts.push(paint(box(0.340, 0.060, 1.700, -2.250, 0.965, 0), spec.paint));
    // 前唇
    parts.push(paint(box(0.130, 0.110, 1.700, 2.330, 0.320, 0), TRIM_HEX));
    // 第二根排气
    parts.push(paint(cyl(0.042, 0.042, 0.150, 10).rotateX(Math.PI / 2).translate(-2.320, 0.300, -0.400), CHROME_HEX));
    return parts;
  },
};

/* ── 细节件 ───────────────────────────────────────── */

function detailParts(T, spec) {
  const enamel = spec.paint;
  const d = T.details;
  const parts = [];
  const push = (g, hex) => parts.push(paint(g, hex));

  // 前大灯：圆灯嵌进车头端面，高度由车顶线反推，保证灯碗沉在车身里
  const h = d.head;
  const deckF = T.deck[0], deckR = T.deck[T.deck.length - 1];
  if (h.round) {
    const hx = h.external ? h.x : deckF[0] + 0.004;
    const hy = h.external ? h.y : deckF[1] - h.round * 1.15;
    for (const side of [-1, 1]) {
      parts.push(...lampParts(hx, hy, side * h.z, 1, h.round, HEAD_HEX, 8));
      if (h.external) {
        // 外挂圆大灯（老爷车）：镀铬支杆把灯碗架在翼子板上方
        push(box(0.058, 0.130, 0.058, hx - 0.030, h.stalkY, side * h.z), CHROME_HEX);
      }
    }
  } else {
    // 矩形大灯：灯罩探出车头端面 3.6 cm，灯圈留在端面上
    const hx = deckF[0] - h.w * 0.5 + 0.012;
    for (const side of [-1, 1]) {
      parts.push(...rectLampParts(hx, h.y, side * h.z, 1, h.w, h.h, h.l, HEAD_HEX));
    }
  }
  // 尾灯：嵌进车尾端面
  const t = d.tail;
  if (t.round) {
    const tx = deckR[0] + 0.004;
    const ty = deckR[1] - t.round * 1.15;
    for (const side of [-1, 1]) parts.push(...lampParts(tx, ty, side * t.z, -1, t.round, TAIL_HEX, 8));
  } else {
    const tx = deckR[0] + t.w * 0.5 - 0.012;
    for (const side of [-1, 1]) {
      parts.push(...rectLampParts(tx, t.y, side * t.z, -1, t.w, t.h, t.l, TAIL_HEX));
    }
  }
  // 转向灯：贴在车头端面、位于大灯下方
  if (d.amber) {
    const a = d.amber;
    const rr = a.round ?? a.h * 0.5;
    const ax = deckF[0] + 0.004;
    const ay = deckF[1] - rr * 1.15 - 0.20;
    if (a.round) {
      for (const side of [-1, 1]) parts.push(...lampParts(ax, ay, side * a.z, 1, a.round, AMBER_HEX, 6));
    } else {
      for (const side of [-1, 1]) parts.push(...rectLampParts(ax - 0.014, ay, side * a.z, 1, a.w, a.h, a.l, AMBER_HEX));
    }
  }
  // 排气口
  if (d.exhaust) {
    const e = d.exhaust;
    push(cyl(e.r, e.r, e.l, 8, 0, 0, 0, CHROME_HEX).rotateX(Math.PI / 2).translate(e.x, e.y, e.z), CHROME_HEX);
  }
  // 后视镜：支臂 + 壳体 + 镜面
  const mi = d.mirror;
  for (const side of [-1, 1]) {
    push(box(0.050, 0.035, 0.100, mi.x - 0.050, mi.y + 0.010, side * (mi.z + 0.030)), TRIM_HEX);
    push(box(mi.w, mi.h, mi.l, mi.x, mi.y + 0.020, side * (mi.z + 0.085)), enamel);
    push(box(0.020, mi.h * 0.70, mi.l * 0.80, mi.x - mi.w * 0.52, mi.y + 0.020, side * (mi.z + 0.085)), GLASS_HEX);
  }
  // 门把手
  for (const side of [-1, 1]) {
    for (const [gx, gy] of d.handles) push(box(0.135, 0.032, 0.035, gx, gy, side * 0.900), CHROME_HEX);
  }
  // 前后保险杠：与车身同宽的镀铬横梁 + 防撞块 + 哑光黑下护板
  for (const [b, dir] of [[d.bumperF, 1], [d.bumperR, -1]]) {
    const len = Math.min(Math.max(b.l, 2 * halfWidthAt(T, b.x) + 0.04), T.width - 0.02);
    push(box(b.w, b.h, len, b.x, b.y, 0), CHROME_HEX);
    // 防撞块
    for (const side of [-1, 1]) {
      push(box(b.w * 1.6, b.h * 2.1, 0.085, b.x + dir * 0.034, b.y, side * 0.320), CHROME_HEX);
    }
    // 下护板
    push(box(b.w * 0.85, 0.055, len * 0.84, b.x - dir * 0.028, b.y - b.h * 1.05, 0), TRIM_HEX);
  }
  // 进气格栅 + 饰条
  const g = d.grille;
  push(box(g.w, g.h, g.l, g.x, g.y, g.z), TRIM_HEX);
  if (g.vertical) {
    for (let i = 0; i < g.bars; i++) {
      const t = (i + 0.5) / g.bars - 0.5;
      push(box(g.w * 0.60, g.h * 0.86, g.l * 0.045, g.x + g.w * 0.62, g.y, g.z + t * g.l * 0.92), CHROME_HEX);
    }
  } else {
    for (let i = 0; i < g.bars; i++) {
      const t = (i + 0.5) / g.bars - 0.5;
      push(box(g.w * 0.60, g.h * 0.10, g.l * 0.92, g.x + g.w * 0.62, g.y + t * g.h * 0.86, g.z), CHROME_HEX);
    }
  }
  // 车牌
  push(box(d.plateF.w, d.plateF.h, d.plateF.l, d.plateF.x, d.plateF.y, 0), PLATE_HEX);
  push(box(d.plateR.w, d.plateR.h, d.plateR.l, d.plateR.x, d.plateR.y, 0), PLATE_HEX);
  return parts;
}

/* ── 主构建 ───────────────────────────────────────── */

/**
 * 生成一辆完整车身（含玻璃与细节件）的几何体。
 * @param {object} spec   { type, paint }
 * @param {object} [opts] { distant: 远景简化版 }
 */
export function buildCarBody(spec, opts = {}) {
  const distant = !!opts.distant;
  const T = TYPES[spec.type];
  const enamel = spec.paint;
  const parts = [];

  // 下车体
  const low = lowerStations(T, distant);
  parts.push(loft(low, (s, r) => {
    const st = low[s];
    const well = st.arch > 0.34;
    if (r <= 2 || r >= 13) return TRIM_HEX;          // 底盘与侧裙下沿
    if (r === 3 || r === 12) return well ? TRIM_HEX : enamel;  // 轮拱内衬 / 侧裙上沿
    return enamel;
  }, null, (s, r) => lowerCar(low[s], r)));
  parts.push(cap({ ...low[0], capColor: enamel }, true, [0.30, 0.10, 0.40, 0]));
  parts.push(cap({ ...low[low.length - 1], capColor: enamel }, false, [0.30, 0.10, 0.40, 0]));

  // 座舱
  const cab = cabinStations(T, distant);
  const mask = cabinGlassMask(T);
  const roofBand = T.boxy ? [6, 12] : [6, 11];
  parts.push(loft(cab, (s, r) => {
    const st = cab[s];
    if (mask(st, r)) return GLASS_HEX;
    if (T.twoTone && st.tag !== 'cowl' && st.tag !== 'deck'
        && r >= roofBand[0] && r <= roofBand[1]) return T.accent;
    return enamel;
  }, (s, r) => (mask(cab[s], r) ? 0.006 : 0), (s, r) => cabinCar(cab[s], r, mask)));
  parts.push(cap({ ...cab[0], capColor: enamel }, true, [0.40, 0.05, 0.30, 0]));
  parts.push(cap({ ...cab[cab.length - 1], capColor: enamel }, false, [0.40, 0.05, 0.30, 0]));

  // 车顶饰条 / 窗框饰条 / 轮眉
  // （门缝、引擎盖线、后备箱线、加油口盖改由着色器按车身坐标绘制，不再增加面片）
  if (!distant) {
    for (const sign of [-1, 1]) {
      // 车顶侧边饰条（把车顶与侧窗分开；用车漆色，镀铬朝上会反射成暗带）
      const rail = [];
      for (let i = 0; i < cab.length; i++) rail.push([i + 0.001, sign > 0 ? 6 : 12]);
      parts.push(ribbon(cab, rail, 0.022, 0.005, enamel, [0.05, 0.55, 0.05, 0]));
      // 窗框下沿（镀铬饰条）
      const path = [];
      for (let i = 0; i < cab.length; i++) path.push([i + 0.001, sign > 0 ? 2 : 16]);
      parts.push(ribbon(cab, path, 0.030, 0.006, CHROME_HEX, [0.10, 0.60, 0.05, 0]));
    }
    // 轮眉：沿轮拱外缘的哑光黑窄带
    for (const sign of [-1, 1]) {
      for (const ax of [T.axleF, T.axleR]) {
        const path = [];
        for (let i = 0; i < low.length; i++) {
          if (low[i].arch > 0.12) path.push([i + 0.001, sign > 0 ? 4 : 12]);
        }
        if (path.length > 2) parts.push(ribbon(low, path, 0.055, 0.005, TRIM_HEX, [0.55, 0.15, 0.70, 0]));
      }
    }
  }

  // 远景版：低模车轮 + 前后灯带（夜间尾灯要发光）
  if (distant) {
    for (const x of [T.axleF, T.axleR]) for (const side of [-1, 1]) {
      parts.push(paint(box(0.30, 0.64, 0.22, x, WHEEL_R, side * TRACK_HALF), RUBBER_HEX));
    }
    const front = T.deck[0][0], rear = T.deck[T.deck.length - 1][0];
    parts.push(paint(box(0.10, 0.13, 0.46, front - 0.05, T.details.bumperF.y + 0.19, 0), HEAD_HEX));
    parts.push(paint(box(0.10, 0.13, 0.46, rear + 0.05, T.details.bumperR.y + 0.19, 0), TAIL_HEX));
  } else {
    // 车型专属造型件
    parts.push(...EXTRAS[T.id](T, spec, { low, cab }));
    parts.push(...detailParts(T, spec));
  }

  // 合并要求所有几何体属性一致：统一补齐 aCar
  for (const g of parts) if (!g.attributes.aCar) withCar(g, 0, 0, 0);
  const geo = merge(parts);
  geo.computeBoundingSphere();
  return geo;
}

function nearestStation(stations, x) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < stations.length; i++) {
    const d = Math.abs(stations[i].x - x);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/* ── 车轮 ─────────────────────────────────────────── */

/** 车轮几何：胎面 + 复古白胎侧壁 + 轮辋 + 六辐条 + 轮毂盖 + 刹车盘（轮辋面在 +Z 侧） */
export function buildWheel() {
  const parts = [];
  const R = WHEEL_R, HW = WHEEL_W * 0.5;
  // 胎面
  parts.push(paint(new THREE.CylinderGeometry(R, R, WHEEL_W, 20, 1, true).rotateX(Math.PI / 2), RUBBER_HEX));
  // 外侧胎壁：复古白胎
  parts.push(paint(new THREE.RingGeometry(0.222, 0.280, 20, 1).translate(0, 0, HW), TIREWALL_HEX));
  // 胎肩（黑色，压住白胎外沿）
  parts.push(paint(new THREE.RingGeometry(0.280, R, 20, 1).translate(0, 0, HW), RUBBER_HEX));
  // 内侧胎壁 + 内封板
  parts.push(paint(new THREE.RingGeometry(0.222, R, 20, 1).translate(0, 0, -HW), RUBBER_HEX));
  parts.push(paint(new THREE.CircleGeometry(0.222, 14).translate(0, 0, -HW), RUBBER_HEX));
  // 轮辋内筒
  parts.push(paint(new THREE.CylinderGeometry(0.222, 0.222, WHEEL_W * 0.92, 16, 1, true).rotateX(Math.PI / 2), RIM_HEX));
  // 刹车盘
  parts.push(paint(new THREE.CircleGeometry(0.185, 12).translate(0, 0, -HW * 0.35), 0x9aa3a9));
  // 六根带扭转角的铸造辐条
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.26;
    const spoke = new THREE.BoxGeometry(0.072, 0.180, 0.034);
    spoke.translate(0, 0.116, 0);
    spoke.rotateZ(a);
    spoke.rotateY(0.20);
    spoke.translate(0, 0, HW * 0.46);
    parts.push(paint(spoke, RIM_HEX));
  }
  // 轮毂盖 + 中心徽标
  parts.push(paint(new THREE.CylinderGeometry(0.082, 0.082, 0.080, 10).rotateX(Math.PI / 2).translate(0, 0, HW * 0.54), HUB_HEX));
  parts.push(paint(new THREE.CircleGeometry(0.064, 10).translate(0, 0, HW * 0.54 + 0.041), HUB_HEX));
  // 气门嘴
  parts.push(paint(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 5, 1, true).rotateX(Math.PI / 2).translate(0, 0.185, HW * 0.55), TRIM_HEX));
  return merge(parts);
}
