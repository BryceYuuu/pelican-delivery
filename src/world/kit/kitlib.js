// 道具套件公共层：调色板、共享材质、程序化贴图与几何助手。
// 所有几何都由这里的基础件拼装，保证套件风格统一、draw call 可控。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NOISE_GLSL } from '../glsl.js';
import { makeCanvas, canvasTexture, woodTexture } from '../textures.js';
import { TAU, clamp, mulberry32 } from '../../core/math.js';

export const PAL = {
  sand: 0xecd9a8,
  stucco: 0xf3ead8,
  stuccoWarm: 0xf7e7d0,
  cream: 0xfaf4e8,
  terracotta: 0xc96a4a,
  terracottaDark: 0xa4503a,
  roofTile: 0xb4553a,
  teal: 0x12a096,
  tealDark: 0x0b7c74,
  coral: 0xf2704a,
  deepGreen: 0x4f7d4a,
  sage: 0x86a35c,
  olive: 0x6f8f4e,
  grassDark: 0x4a6b3f,
  stone: 0xa59b8a,
  stoneDark: 0x847a6c,
  darkMetal: 0x2a2d33,
  wood: 0x8d5f36,
  woodLight: 0xb88450,
  glass: 0x23323c,
  trunk: 0x8a6a48,
  trunkDark: 0x6d523a,
  navy: 0x35506b,
  mustard: 0xe0a33c,
  plum: 0x7a4b63,
  sandPale: 0xf2e2bb,
};

/* ───────────────────────── 几何助手 ───────────────────────── */

const _c = new THREE.Color();

/** 给几何体写入顶点色 */
export function paint(geo, hex) {
  _c.set(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = _c.r;
    arr[i * 3 + 1] = _c.g;
    arr[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function ensureIndexed(geo) {
  if (geo.index) return geo;
  const n = geo.attributes.position.count;
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

/** 合并一组几何体（自动补齐 uv / color / index） */
export function merge(parts) {
  const list = parts.filter(Boolean);
  for (const g of list) {
    if (!g.attributes.uv) {
      const n = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    if (!g.attributes.color) paint(g, 0xffffff);
    ensureIndexed(g);
  }
  const m = mergeGeometries(list, false);
  m.computeBoundingSphere();
  return m;
}

export function box(w, h, d, x = 0, y = 0, z = 0, hex = 0xffffff) {
  return paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
}

export function cyl(rTop, rBot, h, seg, x = 0, y = 0, z = 0, hex = 0xffffff) {
  return paint(new THREE.CylinderGeometry(rTop, rBot, h, seg).translate(x, y, z), hex);
}

export function sph(r, wSeg, hSeg, x = 0, y = 0, z = 0, hex = 0xffffff) {
  return paint(new THREE.SphereGeometry(r, wSeg, hSeg).translate(x, y, z), hex);
}

export function ico(r, detail, x = 0, y = 0, z = 0, hex = 0xffffff) {
  return paint(new THREE.IcosahedronGeometry(r, detail).translate(x, y, z), hex);
}

export function oct(r, x = 0, y = 0, z = 0, hex = 0xffffff) {
  return paint(new THREE.OctahedronGeometry(r, 0).translate(x, y, z), hex);
}

/** 沙盘元素的弹出 / 流式缩放 */
export function popScale(pop, originX, x, heroX) {
  if (pop <= 0.001) return 0;
  const delay = clamp(Math.abs(x - originX) / 110, 0, 1) * 0.6;
  const t = clamp((pop * 1.6 - delay) / 0.5, 0, 1);
  const s = easeOutBack(t);
  const d = x - heroX;
  let v = 1;
  if (d > 165) v = Math.min(v, (190 - d) / 25);
  if (d < -70) v = Math.min(v, (d + 90) / 20);
  return s * clamp(v);
}

/**
 * 绕自身原点旋转后再平移到位。
 * 注意：BoxGeometry.translate() 之后再 rotateX() 会绕世界原点旋转，
 * 必须用这个顺序，否则构件会被甩到墙里。
 */
export function place(geo, rx = 0, ry = 0, rz = 0, x = 0, y = 0, z = 0) {
  if (rx) geo.rotateX(rx);
  if (ry) geo.rotateY(ry);
  if (rz) geo.rotateZ(rz);
  geo.translate(x, y, z);
  return geo;
}

/** 绕 Y 轴旋转一个几何体 */
export function spinY(geo, a) {
  geo.rotateY(a);
  return geo;
}

/** 绕 X 轴旋转一个几何体 */
export function spinX(geo, a) {
  geo.rotateX(a);
  return geo;
}

/** 绕 Z 轴旋转一个几何体 */
export function spinZ(geo, a) {
  geo.rotateZ(a);
  return geo;
}

/** 平行移动 */
export function move(geo, x, y, z) {
  geo.translate(x, y, z);
  return geo;
}

/** 顶点噪声扰动（岩石、灌木等有机形体） */
export function jitter(geo, amount, seed = 1) {
  const pos = geo.attributes.position;
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const seen = new Map();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = x.toFixed(3) + ',' + y.toFixed(3) + ',' + z.toFixed(3);
    let d = seen.get(key);
    if (!d) {
      d = [(rnd() - 0.5) * amount, (rnd() - 0.5) * amount, (rnd() - 0.5) * amount];
      seen.set(key, d);
    }
    pos.setXYZ(i, x + d[0], y + d[1], z + d[2]);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** 平行传输标架 */
function makeFrames(pts) {
  const n = pts.length;
  const tan = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(b, a);
    if (t.lengthSq() < 1e-12) t.set(0, 1, 0);
    tan.push(t.normalize());
  }
  let nrm = new THREE.Vector3(0, 0, 1);
  if (Math.abs(nrm.dot(tan[0])) > 0.9) nrm.set(1, 0, 0);
  nrm.sub(tan[0].clone().multiplyScalar(nrm.dot(tan[0]))).normalize();
  const nor = [nrm.clone()];
  for (let i = 1; i < n; i++) {
    const prev = nor[i - 1].clone();
    const axis = new THREE.Vector3().crossVectors(tan[i - 1], tan[i]);
    if (axis.lengthSq() > 1e-12) {
      axis.normalize();
      const ang = Math.acos(clamp(tan[i - 1].dot(tan[i]), -1, 1));
      prev.applyAxisAngle(axis, ang);
    }
    prev.sub(tan[i].clone().multiplyScalar(prev.dot(tan[i]))).normalize();
    nor.push(prev);
  }
  return { tan, nor };
}

/** 沿折线生成带锥度的管（树干、灯臂、链条、扶手） */
export function tubePath(pts, radii, radial = 6, hex = 0xffffff) {
  const { tan, nor } = makeFrames(pts);
  const n = pts.length;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i < n; i++) {
    const bi = new THREE.Vector3().crossVectors(tan[i], nor[i]).normalize();
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * TAU;
      const c = Math.cos(a) * radii[i];
      const s = Math.sin(a) * radii[i];
      pos.push(
        pts[i].x + nor[i].x * c + bi.x * s,
        pts[i].y + nor[i].y * c + bi.y * s,
        pts[i].z + nor[i].z * c + bi.z * s,
      );
      uv.push(j / radial, i / (n - 1));
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const j2 = (j + 1) % radial;
      const a = i * radial + j;
      const b = i * radial + j2;
      const c = (i + 1) * radial + j;
      const d = (i + 1) * radial + j2;
      idx.push(a, c, b, b, c, d);
    }
  }
  // 端盖
  for (const end of [0, n - 1]) {
    const base = pos.length / 3;
    pos.push(pts[end].x, pts[end].y, pts[end].z);
    uv.push(0.5, end === 0 ? 0 : 1);
    const ring = end * radial;
    for (let j = 0; j < radial; j++) {
      const j2 = (j + 1) % radial;
      if (end === 0) idx.push(base, ring + j2, ring + j);
      else idx.push(base, ring + j, ring + j2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return paint(g, hex);
}

/**
 * 棕榈叶：沿弧线展开的叶片条带，中间有一道真实的折脊（不是平面三角形）。
 * 返回的几何以叶柄为原点，沿 +X 方向展开。
 */
export function frond({ length = 2.6, azimuth = 0, pitch0 = 0.8, droop = 1.6, width = 0.32, fold = 0.09, segments = 5, hex = 0x4f7d4a }) {
  const pts = [];
  const step = length / segments;
  let hd = 0;
  let vy = 0;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    if (i > 0) {
      const p = pitch0 - droop * Math.pow(t, 1.5);
      hd += Math.cos(p) * step;
      vy += Math.sin(p) * step;
    }
    pts.push(new THREE.Vector3(Math.cos(azimuth) * hd, vy, Math.sin(azimuth) * hd));
  }
  const side = new THREE.Vector3(-Math.sin(azimuth), 0, Math.cos(azimuth));
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const w = width * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.9);
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(segments, i + 1)];
    const tan = new THREE.Vector3().subVectors(next, prev).normalize();
    const nrm = new THREE.Vector3().crossVectors(tan, side).normalize();
    const f = fold * Math.sin(Math.PI * t);
    const c = p.clone().addScaledVector(nrm, f);
    const l = p.clone().addScaledVector(side, -w * 0.5);
    const r = p.clone().addScaledVector(side, w * 0.5);
    pos.push(l.x, l.y, l.z, c.x, c.y, c.z, r.x, r.y, r.z);
    uv.push(0, t, 0.5, t, 1, t);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
    idx.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return paint(g, hex);
}

/* ───────────────────────── 贴图 ───────────────────────── */

export const SIGN_WORDS = ['BURGER', 'PIZZA', 'RAMEN', 'COFFEE', 'CAKE', 'GELATO'];
const SIGN_COLS = 2;
const SIGN_ROWS = 3;

function signIcon(ctx, kind, cx, cy, r, accent) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = accent;
  ctx.strokeStyle = accent;
  ctx.lineWidth = r * 0.16;
  ctx.lineCap = 'round';
  if (kind === 'BURGER') {
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.45);
    ctx.quadraticCurveTo(0, -r * 1.15, r, -r * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.rect(-r, -r * 0.35, 2 * r, r * 0.42);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-r * 0.85, r * 0.2);
    ctx.quadraticCurveTo(0, -r * 0.25, r * 0.85, r * 0.2);
    ctx.quadraticCurveTo(0, r * 0.95, -r * 0.85, r * 0.2);
    ctx.fill();
  } else if (kind === 'PIZZA') {
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.9, r * 0.75);
    ctx.lineTo(-r * 0.9, r * 0.75);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f7f1e3';
    for (const [dx, dy, rr] of [[-0.3, 0.2, 0.13], [0.3, 0.3, 0.11], [0, -0.2, 0.1]]) {
      ctx.beginPath();
      ctx.arc(dx * r, dy * r, rr * r, 0, TAU);
      ctx.fill();
    }
  } else if (kind === 'RAMEN') {
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.2);
    ctx.quadraticCurveTo(0, r * 1.1, r, -r * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = r * 0.13;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(i * r * 0.4, -r * 0.35);
      ctx.quadraticCurveTo(i * r * 0.5 + r * 0.2, -r * 0.95, i * r * 0.55 + r * 0.35, -r * 0.55);
      ctx.stroke();
    }
  } else if (kind === 'COFFEE') {
    ctx.beginPath();
    ctx.rect(-r * 0.7, -r * 0.5, r * 1.25, r * 1.15);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r * 0.72, 0.0, r * 0.42, -1.1, 1.1);
    ctx.stroke();
    ctx.lineWidth = r * 0.12;
    ctx.beginPath();
    ctx.moveTo(-r * 0.3, -r * 0.72);
    ctx.quadraticCurveTo(-r * 0.1, -r * 1.1, -r * 0.4, -r * 1.3);
    ctx.stroke();
  } else if (kind === 'CAKE') {
    ctx.beginPath();
    ctx.moveTo(-r * 0.85, r * 0.75);
    ctx.lineTo(-r * 0.85, -r * 0.15);
    ctx.quadraticCurveTo(-r * 0.4, -r * 0.9, 0, -r * 0.15);
    ctx.lineTo(0, r * 0.75);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r * 0.45, r * 0.05, r * 0.38, 0, TAU);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, -r * 0.1);
    ctx.lineTo(r * 0.42, -r * 0.1);
    ctx.lineTo(0, r);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -r * 0.42, r * 0.42, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/** 招牌图集：2 列 3 行，全部文字共用这一张贴图 */
export function signAtlasTexture() {
  const cw = 512;
  const ch = 256;
  const c = makeCanvas(cw * SIGN_COLS, ch * SIGN_ROWS);
  const ctx = c.getContext('2d');
  const accents = ['#c96a4a', '#12a096', '#e0a33c', '#35506b', '#7a4b63', '#0b7c74'];
  for (let i = 0; i < SIGN_WORDS.length; i++) {
    const col = i % SIGN_COLS;
    const row = Math.floor(i / SIGN_COLS);
    const x = col * cw;
    const y = row * ch;
    const word = SIGN_WORDS[i];
    const accent = accents[i];
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#f7f1e3';
    ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, cw, ch * 0.09);
    ctx.fillRect(0, ch * 0.91, cw, ch * 0.09);
    ctx.strokeStyle = accent;
    ctx.lineWidth = ch * 0.035;
    ctx.strokeRect(ch * 0.06, ch * 0.15, cw - ch * 0.12, ch * 0.7);
    signIcon(ctx, word, cw * 0.155, ch * 0.5, ch * 0.24, accent);
    ctx.fillStyle = '#2a2d33';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 ' + Math.round(ch * 0.4) + 'px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText(word, cw * 0.62, ch * 0.53);
    ctx.restore();
  }
  const t = canvasTexture(c, { aniso: 8 });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.repeat.set(1 / SIGN_COLS, 1 / SIGN_ROWS);
  t.offset.set(0, 0);
  return t;
}

/** 第 i 个招牌在图集中的 uv 偏移 */
export function signCellOffset(i) {
  const col = i % SIGN_COLS;
  const row = Math.floor(i / SIGN_COLS);
  return [col / SIGN_COLS, (SIGN_ROWS - 1 - row) / SIGN_ROWS];
}

/** 取货区：圆角矩形描边 + 柔光 */
export function pickupTexture() {
  const w = 256;
  const h = 160;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const pad = 16;
  const r = 34;
  const draw = (inset, width, alpha, color) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.roundRect(pad + inset, pad + inset * 0.6, w - (pad + inset) * 2, h - (pad + inset) * 1.2, r);
    ctx.stroke();
    ctx.restore();
  };
  draw(10, 16, 0.18, '#12a096');
  draw(4, 8, 0.4, '#12a096');
  draw(0, 4, 0.95, '#19c4b6');
  // 四角标记
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = '#8ff0e6';
  const s = 20;
  const corners = [[pad, pad], [w - pad - s, pad], [pad, h - pad - s], [w - pad - s, h - pad - s]];
  for (const [cx, cy] of corners) {
    ctx.fillRect(cx, cy, s, s * 0.34);
    ctx.fillRect(cx, cy, s * 0.34, s);
  }
  ctx.globalAlpha = 1;
  const t = canvasTexture(c, { aniso: 8 });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 送达目标：珊瑚色圆环 + 柔光 */
export function targetTexture() {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, s, s);
  const cx = s / 2;
  const cy = s / 2;
  const glow = ctx.createRadialGradient(cx, cy, s * 0.12, cx, cy, s * 0.5);
  glow.addColorStop(0, 'rgba(242,112,74,0.34)');
  glow.addColorStop(0.55, 'rgba(242,112,74,0.16)');
  glow.addColorStop(1, 'rgba(242,112,74,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = 'rgba(255,150,110,0.95)';
  ctx.lineWidth = s * 0.045;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.3, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,225,200,0.85)';
  ctx.lineWidth = s * 0.012;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.3, 0, TAU);
  ctx.stroke();
  // 中心小三角
  ctx.fillStyle = 'rgba(255,235,215,0.9)';
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.1);
  ctx.lineTo(cx + s * 0.085, cy + s * 0.07);
  ctx.lineTo(cx - s * 0.085, cy + s * 0.07);
  ctx.closePath();
  ctx.fill();
  const t = canvasTexture(c, { aniso: 8 });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/* ───────────────────────── 材质 ───────────────────────── */

/**
 * 建筑外墙的窗格贴图（漫反射 + 自发光两张）。
 * 约定：1 个 UV 单位 = 8 列 × 8 层窗，对应 12 m 宽 × 24 m 高（每扇窗约 1.5 m × 3 m 层高）。
 * 墙面底色来自顶点色，贴图只负责玻璃与窗框；自发光贴图里亮灯的窗会在夜里发光。
 */
export function windowTextures() {
  const S = 256;
  const cols = 8;
  const rows = 8;
  const cw = S / cols;
  const ch = S / rows;
  const rnd = mulberry32(4711);
  const diff = makeCanvas(S, S);
  const emis = makeCanvas(S, S);
  const d = diff.getContext('2d');
  const e = emis.getContext('2d');
  d.fillStyle = '#ffffff';
  d.fillRect(0, 0, S, S);
  e.fillStyle = '#000000';
  e.fillRect(0, 0, S, S);
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const x = q * cw + cw * 0.18;
      const y = r * ch + ch * 0.2;
      const w = cw * 0.64;
      const h = ch * 0.56;
      const tint = (r * 7 + q * 11) % 4;
      const glaze = d.createLinearGradient(x, y, x + w * 0.48, y + h);
      glaze.addColorStop(0, ['#435f71', '#4d5f69', '#576c78', '#455b70'][tint]);
      glaze.addColorStop(0.42, ['#829eaf', '#87969d', '#8d9cb0', '#7f98a8'][tint]);
      glaze.addColorStop(1, '#4c5962');
      d.fillStyle = '#bdc6c7';
      d.fillRect(x - 1, y - 1, w + 2, h + 2);
      d.fillStyle = glaze;
      d.fillRect(x, y, w, h);
      d.fillStyle = 'rgba(229,241,242,0.40)';
      d.fillRect(x, y + 1, w, 1.2);
      d.fillStyle = 'rgba(25,36,45,0.52)';
      d.fillRect(x + w * 0.50, y, 0.9, h);
      if (tint === 1 || tint === 3) {
        d.fillStyle = 'rgba(230,211,183,0.26)';
        d.fillRect(x + 1, y + 2.2, w - 2, h * (tint === 1 ? 0.34 : 0.52));
      }
      const lit = rnd();
      if (lit < 0.5) {
        const warm = rnd() < 0.72;
        e.fillStyle = warm ? (rnd() < 0.5 ? '#ffd08a' : '#ffe6b8') : '#bfe2ff';
        e.globalAlpha = 0.55 + rnd() * 0.45;
        e.fillRect(x, y, w, h);
        e.fillStyle = warm ? '#b38563' : '#7bafbe';
        e.fillRect(x + w * 0.5, y, 1.2, h);
        e.globalAlpha = 1;
      }
    }
  }
  const map = canvasTexture(diff, { aniso: 4 });
  const emissive = canvasTexture(emis, { aniso: 4 });
  for (const t of [map, emissive]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  return { map, emissive };
}

/** 墙面漫反射与粗糙度使用同一层细颗粒，近景能读出石材与抹灰的变化。 */
export function surfaceFinish(shader, relief = false) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vFinishPoint;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinishPoint = position;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vFinishPoint;\n' + NOISE_GLSL)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      vec2 finishUV = vec2(vFinishPoint.x + vFinishPoint.z * 0.77, vFinishPoint.y);
      float seen = 1.0 - smoothstep(0.07, 0.46, length(fwidth(finishUV)));
      float small = vnoise(finishUV * 13.0);
      float stains = vnoise(finishUV * vec2(2.6, 0.72));
      float plasterTone = vnoise(finishUV * 0.36 + 6.7);
      float aged = smoothstep(0.28, 0.78, 0.73 * stains + 0.27 * plasterTone);
      float value = 1.0 + (plasterTone - 0.5) * 0.15 + (small - 0.48) * seen * 0.17 - aged * 0.16;
      diffuseColor.rgb *= vec3(value + aged * 0.023, value, value - aged * 0.036);
      roughnessFactor = clamp(roughnessFactor + (small - 0.5) * seen * 0.22 + aged * 0.08, 0.10, 1.0);`);
  if (relief) {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec3 stonePoint = vFinishPoint * 11.0;
      vec2 stoneUv = vec2(stonePoint.x + 0.58 * stonePoint.z, stonePoint.y - 0.22 * stonePoint.z);
      float coverage = 1.0 - smoothstep(0.19, 0.68, length(fwidth(stoneUv)));
      float grainHeight = (vnoise(stoneUv) + vnoise(stoneUv * 2.4) * 0.27) * 0.018;
      vec3 viewX = -dFdx(vViewPosition);
      vec3 viewY = -dFdy(vViewPosition);
      vec3 gradientX = cross(viewY, normal);
      vec3 gradientY = cross(normal, viewX);
      float jacobian = dot(viewX, gradientX);
      vec3 aggregate = gradientX * dFdx(grainHeight) + gradientY * dFdy(grainHeight);
      normal = normalize(normal - sign(jacobian) * aggregate * coverage / max(abs(jacobian), 0.0001));`);
  }

}

export function kitMaterials(shared) {
  const sign = signAtlasTexture();
  const signMat = new THREE.MeshStandardMaterial({
    map: sign,
    roughness: 0.62,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  signMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv += aCell;\n#endif');
  };
  signMat.customProgramCacheKey = () => 'kit-sign';

  const body = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
  body.onBeforeCompile = surfaceFinish;
  body.customProgramCacheKey = () => 'kit-body-finish';
  const foliage = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const metal = new THREE.MeshStandardMaterial({ color: PAL.darkMetal, roughness: 0.44, metalness: 0.62 });
  const wood = new THREE.MeshStandardMaterial({ map: woodTexture(), vertexColors: true, roughness: 0.74, metalness: 0 });
  const glass = new THREE.MeshStandardMaterial({ color: PAL.glass, roughness: 0.14, metalness: 0.3 });
  const lamp = new THREE.MeshStandardMaterial({
    color: 0xfff2d6,
    emissive: 0xffbe72,
    emissiveIntensity: 1.2,
    roughness: 0.35,
    metalness: 0,
  });
  const bulb = new THREE.MeshStandardMaterial({
    color: 0xfff6e2,
    emissive: 0xffd79a,
    emissiveIntensity: 1.9,
    roughness: 0.3,
    metalness: 0,
  });
  const markerPickup = new THREE.MeshBasicMaterial({
    map: pickupTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.92,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const markerTarget = new THREE.MeshBasicMaterial({
    map: targetTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  // 建筑外墙：白天是干净的墙面 + 玻璃，夜里亮灯的窗会发光（由 setNight 驱动）
  const wt = windowTextures();
  const windowMat = new THREE.MeshStandardMaterial({
    map: wt.map,
    emissiveMap: wt.emissive,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.05,
  });
  // 霓虹：不参与光照的纯色发光体（顶点色即灯色），夜里整体提亮到 HDR，交给辉光
  const neon = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  neon.color.setScalar(0.4);

  const mats = {
    body, foliage, metal, wood, glass, lamp, bulb, sign: signMat, markerPickup, markerTarget,
    window: windowMat, neon, shared,
  };
  /** 夜色强度 0..1：路灯、串灯、窗户、霓虹一起亮起来 */
  mats.setNight = (n) => {
    lamp.emissiveIntensity = 0.6 + n * 4.2;
    bulb.emissiveIntensity = 0.9 + n * 3.4;
    windowMat.emissiveIntensity = n * 2.6;
    neon.color.setScalar(0.4 + n * 2.4);
    glass.emissive.setRGB(0.05 * n, 0.06 * n, 0.09 * n);
  };
  mats.setNight(0);
  return mats;
}

/* ───────────────────────── 共用小件 ───────────────────────── */

/** 遮阳伞伞面：逐片三角面，颜色分明（条纹清晰） */
export function canopyGeometry(radius, height, colors) {
  const parts = [];
  const n = colors.length;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU;
    const a1 = ((i + 1) / n) * TAU;
    const am = (a0 + a1) * 0.5;
    const p0 = new THREE.Vector3(Math.cos(a0) * radius, -0.06, Math.sin(a0) * radius);
    const p1 = new THREE.Vector3(Math.cos(a1) * radius, -0.06, Math.sin(a1) * radius);
    const pm = new THREE.Vector3(Math.cos(am) * radius, -0.2, Math.sin(am) * radius);
    const apex = new THREE.Vector3(0, height, 0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      apex.x, apex.y, apex.z, p0.x, p0.y, p0.z, pm.x, pm.y, pm.z,
      apex.x, apex.y, apex.z, pm.x, pm.y, pm.z, p1.x, p1.y, p1.z,
    ], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(12), 2));
    // 绕序朝上（伞面从上方与侧面都能看到）
    g.setIndex([0, 2, 1, 3, 5, 4]);
    g.computeVertexNormals();
    const c = new THREE.Color(colors[i]);
    const col = new Float32Array(18);
    for (let k = 0; k < 6; k++) {
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  }
  return merge(parts);
}

/** 房屋地块：两排错落的小山村位置（树木避开这些位置） */
export const HOUSE_SPOTS = (() => {
  const r = mulberry32(6161);
  const base = [[16, 26], [52, 47], [88, 28], [124, 52], [160, 25], [200, 45]];
  return base.map(([x, z]) => ({
    x: x + (r() - 0.5) * 5,
    z: z + (r() - 0.5) * 4,
    ry: (r() - 0.5) * 0.6,
    s: 0.92 + r() * 0.24,
    v: Math.floor(r() * 2),
  }));
})();

/* ───────────────────────── 实例工具 ───────────────────────── */

const _m4 = new THREE.Matrix4();
const _q4 = new THREE.Quaternion();
const _v3 = new THREE.Vector3();
const _s3 = new THREE.Vector3();
const _axis = new THREE.Vector3(0, 1, 0);

/** 写一条实例矩阵 */
export function setInst(mesh, i, x, y, z, ry, sx = 1, sy = sx, sz = sx) {
  _q4.setFromAxisAngle(_axis, ry);
  _m4.compose(_v3.set(x, y, z), _q4, _s3.set(sx, sy, sz));
  mesh.setMatrixAt(i, _m4);
}

/** 批量实例网格：一次性写入并标记更新 */
export function instanced(geo, mat, count, { shadow = false, receive = false, name = '' } = {}) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
  mesh.count = count;
  mesh.frustumCulled = false;
  mesh.castShadow = shadow;
  mesh.receiveShadow = receive;
  mesh.name = name;
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  return mesh;
}

/** 顿挫感的 easeOutBack，最大过冲约 1.08 */
const BACK_S = 1.5;
export function easeOutBack(t) {
  const c1 = BACK_S;
  const c3 = BACK_S + 1;
  const u = t - 1;
  return 1 + c3 * u * u * u + c1 * u * u;
}
