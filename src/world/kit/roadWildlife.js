// Local +X is the nose. Mark articulating vertices before merging each species
// so a whole flock shares a draw call, including its animated shadow.
//
// 造型分工：
//  · 躯干 / 颈 / 头：沿脊柱放样的椭圆截面壳体（拱背、收腹、颈肩过渡都由截面序列决定）
//  · 四肢 / 尾巴 / 耳朵 / 喙 / 翅膀：沿折线的「连续椭圆截面管」(chain)。
//    旧写法把腿拆成几段锥体再对接，关节处会被锥尖夹断，看起来就是一块块分离的石头；
//    chain 在折点上共用同一圈截面，接缝连续，后腿因此读成「大腿团 + 飞节 + 脚掌」的整体。
//  · 毛色分区写进顶点色（背深腹浅、狐尾白尖、鸭绿头白颈环），再由 animateWildlife() 的
//    毛流噪声着色器叠上绒毛明暗与微法线。
import * as THREE from 'three';
import { merge, paint, tubePath, jitter } from './kitlib.js';

const TAU = Math.PI * 2;
const v = (x, y, z) => new THREE.Vector3(x, y, z);

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const _c1 = new THREE.Color();
const _c2 = new THREE.Color();
/** 两色插值 */
function mixHex(a, b, t) {
  _c1.set(a); _c2.set(b);
  _c1.lerp(_c2, clamp01(t));
  return _c1.getHex();
}
/**
 * 毛色分区：th = 截面上的角度，0 在背、PI 在腹。
 * down = 0（背）→ 1（腹），三段渐变给出背深腹浅的典型配色。
 */
function coat(th, dark, mid, light) {
  const down = 0.5 - 0.5 * Math.cos(th);
  const c = mixHex(dark, mid, sstep(0.04, 0.46, down));
  return mixHex(c, light, sstep(0.56, 0.94, down));
}

/**
 * 沿脊柱放样一个闭合壳体。
 * ring = { x, y, z, ry, rz, roll }：环中心 + 截面竖直半高 ry / 水平半宽 rz + 截面绕轴旋转
 * color(u, theta, ring) → 十六进制颜色（u = 沿脊柱的归一化位置）
 */
function loft(rings, sides, color) {
  const n = rings.length;
  const pos = [];
  const idx = [];
  const cols = [];
  const c = new THREE.Color();
  const uOf = (i) => (n > 1 ? i / (n - 1) : 0);
  for (let i = 0; i < n; i++) {
    const r = rings[i];
    const roll = r.roll || 0;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    for (let j = 0; j < sides; j++) {
      const th = (j / sides) * TAU;
      let ly = r.ry * Math.cos(th), lz = r.rz * Math.sin(th);
      if (roll) { const ny = ly * cr - lz * sr; lz = ly * sr + lz * cr; ly = ny; }
      pos.push(r.x, r.y + ly, r.z + lz);
      c.set(typeof color === 'function' ? color(uOf(i), th, r) : color);
      cols.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j, b = i * sides + (j + 1) % sides;
      idx.push(a, b, b + sides, a, b + sides, a + sides);
    }
  }
  // 两端封口（顶点收成一个锥尖）
  const cap = (ri, flip) => {
    const r = rings[ri];
    const base = pos.length / 3;
    pos.push(r.x, r.y, r.z);
    c.set(typeof color === 'function' ? color(uOf(ri), 0, r) : color);
    cols.push(c.r, c.g, c.b);
    for (let j = 0; j < sides; j++) {
      const a = ri * sides + j, b = ri * sides + (j + 1) % sides;
      if (flip) idx.push(base, b, a); else idx.push(base, a, b);
    }
  };
  cap(0, true);
  cap(n - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * 沿折线生成「连续」的椭圆截面管：四肢、尾巴、耳朵、喙、翅羽都用它。
 * 相比一串各自封口的锥体，chain 在折点处共用截面，关节不会夹出锥尖、也不会露出硬接缝。
 *
 * pts   折线上的点（Vector3 数组）
 * secs  每个点的截面 { a, b }：a = 沿 n 轴的半长，b = 沿 b 轴的半长（可给不同的 b 做扁片）
 * color 颜色函数 (u, theta, i) → 十六进制颜色；u = 沿折线的归一化位置
 * sides 截面边数
 * ref   初始截面参考轴，决定 a / b 的朝向（默认 +Z）
 */
function chain(pts, secs, color, sides = 10, ref = v(0, 0, 1)) {
  const n = pts.length;
  // 切线（中心差分）
  const tan = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(b, a);
    if (t.lengthSq() < 1e-12) t.set(1, 0, 0);
    tan.push(t.normalize());
  }
  // 平行传输标架：n 轴贴着 ref 所在方向走
  const nor = [];
  let nv = ref.clone().sub(tan[0].clone().multiplyScalar(ref.dot(tan[0])));
  if (nv.lengthSq() < 1e-8) nv.set(0, 1, 0).sub(tan[0].clone().multiplyScalar(tan[0].y));
  nor.push(nv.normalize());
  for (let i = 1; i < n; i++) {
    const prev = nor[i - 1].clone();
    const axis = new THREE.Vector3().crossVectors(tan[i - 1], tan[i]);
    if (axis.lengthSq() > 1e-12) {
      axis.normalize();
      const ang = Math.acos(Math.max(-1, Math.min(1, tan[i - 1].dot(tan[i]))));
      prev.applyAxisAngle(axis, ang);
    }
    prev.sub(tan[i].clone().multiplyScalar(prev.dot(tan[i])));
    if (prev.lengthSq() < 1e-10) prev.set(0, 1, 0);
    nor.push(prev.normalize());
  }
  const pos = [];
  const idx = [];
  const cols = [];
  const c = new THREE.Color();
  const uOf = (i) => (n > 1 ? i / (n - 1) : 0);
  for (let i = 0; i < n; i++) {
    const t = tan[i], nn = nor[i];
    const bv = new THREE.Vector3().crossVectors(t, nn).normalize();
    const s = secs[i];
    const roll = s.roll || 0;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    for (let j = 0; j < sides; j++) {
      const th = (j / sides) * TAU;
      let la = Math.cos(th) * s.a, lb = Math.sin(th) * s.b;
      if (roll) { const na = la * cr - lb * sr; lb = la * sr + lb * cr; la = na; }
      pos.push(
        pts[i].x + nn.x * la + bv.x * lb,
        pts[i].y + nn.y * la + bv.y * lb,
        pts[i].z + nn.z * la + bv.z * lb,
      );
      c.set(typeof color === 'function' ? color(uOf(i), th, i) : color);
      cols.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < sides; j++) {
      const j2 = (j + 1) % sides;
      const a = i * sides + j, b = i * sides + j2, c2 = (i + 1) * sides + j, d = (i + 1) * sides + j2;
      idx.push(a, c2, b, b, c2, d);
    }
  }
  // 端盖：收成一个很小的锥尖（截面本身就很小，看不出夹断）
  const cap = (ri, flip) => {
    const base = pos.length / 3;
    pos.push(pts[ri].x, pts[ri].y, pts[ri].z);
    c.set(typeof color === 'function' ? color(uOf(ri), 0, ri) : color);
    cols.push(c.r, c.g, c.b);
    for (let j = 0; j < sides; j++) {
      const a = ri * sides + j, b = ri * sides + (j + 1) % sides;
      if (flip) idx.push(base, b, a); else idx.push(base, a, b);
    }
  };
  cap(0, true);
  cap(n - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 标记可动部件：aLimb.x = 步幅权重（离地越远摆动越大），aLimb.y = 侧向摆动 */
function mark(geometry, limb = 0, lift = 0, hinge = 0.28) {
  const pos = geometry.attributes.position;
  const motion = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    motion[i * 2] = limb * Math.max(0, hinge - pos.getY(i));
    motion[i * 2 + 1] = lift;
  }
  geometry.setAttribute('aLimb', new THREE.BufferAttribute(motion, 2));
  return geometry;
}

/**
 * 记下这个构件属于哪条腿（之后统一打 aLimb 标记）。
 * limb：正负号决定抬起方向；hinge：高于这个高度的顶点不参与摆动（避免躯干被拉动）。
 */
function limbOf(geo, limb, hinge) {
  geo.userData.limb = { limb, hinge };
  return geo;
}

/** 眼睛：深色眼球 + 高光点。z 是眼球中心到头中轴的距离（决定眼球是否嵌进头里） */
function eyes(parts, x, y, z, size, iris = 0x1d1815) {
  for (const s of [-1, 1]) {
    parts.push(paint(new THREE.SphereGeometry(size, 8, 6).scale(0.92, 1, 0.76).translate(x, y, s * z), iris));
    parts.push(paint(new THREE.SphereGeometry(size * 0.34, 5, 4).translate(x + size * 0.46, y + size * 0.40, s * (z + size * 0.52)), 0xfff6e2));
  }
}
/** 胡须 */
function whiskers(parts, x, y, z, length, color) {
  for (const side of [-1, 1]) for (let row = 0; row < 3; row++) {
    const rise = (row - 1) * 0.014;
    parts.push(tubePath([
      v(x, y + rise * 0.3, side * z),
      v(x - 0.016, y + rise, side * (z + length * 0.55)),
      v(x - 0.048, y + rise * 1.35 - 0.007, side * (z + length)),
    ], [0.0022, 0.0014, 0.0006], 3, color));
  }
}

/** 一撮毛尖：鬃毛 / 颊毛这种尖刺状的软毛 */
function tuft(base, dir, len, w, color, bend = 0.3) {
  const d = dir.clone().normalize();
  const p0 = base.clone();
  const p1 = base.clone().addScaledVector(d, len * 0.5);
  const p2 = base.clone().addScaledVector(d, len * 0.9).add(v(0, -len * bend, 0));
  return chain([p0, p1, p2], [
    { a: w, b: w * 0.5 },
    { a: w * 0.62, b: w * 0.32 },
    { a: w * 0.1, b: w * 0.06 },
  ], color, 6, v(0, 1, 0));
}

/* ───────────────────────── 野兔 ───────────────────────── */
function hare() {
  const fur = 0xa88a63, dark = 0x6f5539, cream = 0xefe4cd, inner = 0xd9a89b, earTip = 0x33261d;
  const parts = [];
  // 躯干 + 颈 + 头：一条连续的放样壳体。髋部最高（拱背）、腰部收紧（收腹）、胸口最深。
  parts.push(loft([
    { x: -0.216, y: 0.196, z: 0, ry: 0.030, rz: 0.026 },
    { x: -0.188, y: 0.204, z: 0, ry: 0.070, rz: 0.058 },
    { x: -0.150, y: 0.210, z: 0, ry: 0.096, rz: 0.080 },
    { x: -0.105, y: 0.204, z: 0, ry: 0.094, rz: 0.082 },
    { x: -0.058, y: 0.196, z: 0, ry: 0.086, rz: 0.076 },
    { x: -0.012, y: 0.192, z: 0, ry: 0.090, rz: 0.078 },
    { x: 0.032, y: 0.192, z: 0, ry: 0.096, rz: 0.080 },
    { x: 0.072, y: 0.202, z: 0, ry: 0.088, rz: 0.072 },
    { x: 0.110, y: 0.224, z: 0, ry: 0.072, rz: 0.059 },
    { x: 0.145, y: 0.256, z: 0, ry: 0.058, rz: 0.048 },
    { x: 0.180, y: 0.282, z: 0, ry: 0.051, rz: 0.043 },
    { x: 0.220, y: 0.296, z: 0, ry: 0.048, rz: 0.040 },
    { x: 0.262, y: 0.296, z: 0, ry: 0.043, rz: 0.035 },
    { x: 0.300, y: 0.288, z: 0, ry: 0.033, rz: 0.027 },
    { x: 0.334, y: 0.278, z: 0, ry: 0.020, rz: 0.017 },
    { x: 0.356, y: 0.272, z: 0, ry: 0.009, rz: 0.009 },
  ], 16, (u, th) => coat(th, dark, fur, cream)));

  for (const s of [-1, 1]) {
    // 后腿：一条连续的管 —— 大腿团 → 膝 → 飞节 → 踝 → 长脚掌。
    // 上端埋进臀部，下端脚掌压到地面，关节不再断开。
    parts.push(limbOf(chain([
      v(-0.078, 0.170, s * 0.060),
      v(-0.040, 0.146, s * 0.076),
      v(0.000, 0.112, s * 0.088),
      v(-0.018, 0.082, s * 0.090),
      v(-0.048, 0.056, s * 0.088),
      v(-0.040, 0.024, s * 0.086),
      v(0.012, 0.010, s * 0.084),
      v(0.052, 0.007, s * 0.082),
    ], [
      { a: 0.046, b: 0.068 },
      { a: 0.044, b: 0.064 },
      { a: 0.036, b: 0.048 },
      { a: 0.029, b: 0.036 },
      { a: 0.024, b: 0.029 },
      { a: 0.021, b: 0.022 },
      { a: 0.026, b: 0.011 },
      { a: 0.016, b: 0.006 },
    ], (u) => {
      // 小腿比大腿深，脚掌浅
      const c = mixHex(fur, 0x8a6f4d, sstep(0.12, 0.66, u));
      return mixHex(c, cream, sstep(0.80, 1.0, u));
    }, 10), s, 0.135));
    // 前腿：细而直的小腿 + 落在地上的小前爪
    parts.push(limbOf(chain([
      v(0.078, 0.168, s * 0.044),
      v(0.072, 0.112, s * 0.048),
      v(0.084, 0.064, s * 0.050),
      v(0.090, 0.026, s * 0.050),
      v(0.108, 0.010, s * 0.050),
      v(0.134, 0.008, s * 0.050),
    ], [
      { a: 0.030, b: 0.034 },
      { a: 0.024, b: 0.026 },
      { a: 0.019, b: 0.020 },
      { a: 0.017, b: 0.017 },
      { a: 0.022, b: 0.010 },
      { a: 0.013, b: 0.006 },
    ], (u) => {
      const c = mixHex(fur, 0x8a6f4d, sstep(0.12, 0.66, u));
      return mixHex(c, cream, sstep(0.78, 1.0, u));
    }, 10), -s, 0.125));
    // 长耳：略带弧度，外张所以两只都看得见；内耳粉色、耳尖深色
    parts.push(chain([
      v(0.222, 0.326, s * 0.030),
      v(0.230, 0.362, s * 0.036),
      v(0.232, 0.398, s * 0.044),
      v(0.226, 0.424, s * 0.052),
      v(0.214, 0.442, s * 0.058),
    ], [
      { a: 0.030, b: 0.013 },
      { a: 0.031, b: 0.012 },
      { a: 0.028, b: 0.010 },
      { a: 0.019, b: 0.007 },
      { a: 0.008, b: 0.004 },
    ], (u, th) => {
      const innerFace = sstep(0.10, 0.72, -s * Math.cos(th));
      const c = mixHex(fur, inner, innerFace);
      return mixHex(c, earTip, sstep(0.72, 0.96, u));
    }, 12));
    // 颊侧的浅色毛
    parts.push(paint(new THREE.SphereGeometry(0.021, 7, 5).scale(1.25, 0.85, 0.62).translate(0.256, 0.278, s * 0.029), cream));
  }
  // 贴在臀部上的小绒球尾（不是浮在屁股后的白片）
  parts.push(paint(jitter(new THREE.SphereGeometry(0.030, 10, 7).scale(1.12, 1.0, 0.98), 0.005, 17).translate(-0.206, 0.196, 0), cream));
  // 鼻头
  parts.push(paint(new THREE.SphereGeometry(0.010, 7, 5).scale(0.9, 0.8, 0.9).translate(0.360, 0.270, 0), 0x2b2320));
  eyes(parts, 0.226, 0.306, 0.034, 0.015);
  whiskers(parts, 0.322, 0.282, 0.026, 0.080, 0xb8a892);
  return parts;
}

/* ───────────────────────── 赤狐 ───────────────────────── */
function fox() {
  const russet = 0xc06634, deep = 0x8c4526, white = 0xf6e7cd, sock = 0x3b2d27, earTip = 0x241b17;
  const parts = [];
  const legs = [];
  // 躯干 + 颈 + 头：背线平直、腰身收细、胸口深，颈部拉长，头比身体比例更大一些。
  parts.push(loft([
    { x: -0.248, y: 0.302, z: 0, ry: 0.026, rz: 0.024 },
    { x: -0.214, y: 0.308, z: 0, ry: 0.072, rz: 0.058 },
    { x: -0.170, y: 0.310, z: 0, ry: 0.092, rz: 0.068 },
    { x: -0.122, y: 0.302, z: 0, ry: 0.078, rz: 0.058 },
    { x: -0.072, y: 0.298, z: 0, ry: 0.080, rz: 0.058 },
    { x: -0.022, y: 0.302, z: 0, ry: 0.092, rz: 0.066 },
    { x: 0.030, y: 0.318, z: 0, ry: 0.096, rz: 0.068 },
    { x: 0.076, y: 0.344, z: 0, ry: 0.082, rz: 0.060 },
    { x: 0.116, y: 0.378, z: 0, ry: 0.070, rz: 0.052 },
    { x: 0.156, y: 0.410, z: 0, ry: 0.068, rz: 0.052 },
    { x: 0.200, y: 0.428, z: 0, ry: 0.062, rz: 0.048 },
    { x: 0.248, y: 0.432, z: 0, ry: 0.056, rz: 0.044 },
    { x: 0.296, y: 0.422, z: 0, ry: 0.046, rz: 0.037 },
    { x: 0.334, y: 0.406, z: 0, ry: 0.028, rz: 0.023 },
    { x: 0.360, y: 0.395, z: 0, ry: 0.009, rz: 0.009 },
  ], 16, (u, th) => {
    const down = 0.5 - 0.5 * Math.cos(th);
    const c = mixHex(deep, russet, sstep(0.05, 0.5, down));
    const w = mixHex(c, white, sstep(0.64, 0.97, down));
    // 胸口白毛更靠前、更满
    return u > 0.32 && u < 0.58 ? mixHex(w, white, 0.35 * sstep(0.3, 0.45, u)) : w;
  }));

  for (const s of [-1, 1]) {
    // 后腿：大腿 → 膝 → 飞节 → 跖 → 脚掌
    legs.push(limbOf(chain([
      v(-0.140, 0.268, s * 0.050),
      v(-0.104, 0.200, s * 0.060),
      v(-0.064, 0.144, s * 0.066),
      v(-0.094, 0.090, s * 0.064),
      v(-0.074, 0.044, s * 0.062),
      v(-0.046, 0.015, s * 0.062),
      v(-0.010, 0.011, s * 0.062),
    ], [
      { a: 0.044, b: 0.060 },
      { a: 0.040, b: 0.054 },
      { a: 0.033, b: 0.042 },
      { a: 0.025, b: 0.030 },
      { a: 0.021, b: 0.023 },
      { a: 0.028, b: 0.012 },
      { a: 0.015, b: 0.007 },
    ], (u) => mixHex(russet, sock, sstep(0.34, 0.62, u)), 10), s, 0.165));
    // 前腿：肩 → 上臂 → 肘 → 前臂 → 脚掌
    legs.push(limbOf(chain([
      v(0.052, 0.272, s * 0.042),
      v(0.028, 0.194, s * 0.046),
      v(0.032, 0.130, s * 0.048),
      v(0.046, 0.068, s * 0.048),
      v(0.056, 0.018, s * 0.048),
      v(0.088, 0.011, s * 0.048),
    ], [
      { a: 0.034, b: 0.042 },
      { a: 0.028, b: 0.034 },
      { a: 0.024, b: 0.027 },
      { a: 0.020, b: 0.022 },
      { a: 0.026, b: 0.012 },
      { a: 0.015, b: 0.007 },
    ], (u) => mixHex(russet, sock, sstep(0.36, 0.64, u)), 10), -s, 0.145));
    // 三角耳：外张，背面与耳尖偏黑，内侧暗色毛
    parts.push(chain([
      v(0.182, 0.468, s * 0.042),
      v(0.194, 0.508, s * 0.048),
      v(0.202, 0.544, s * 0.054),
      v(0.200, 0.570, s * 0.058),
      v(0.194, 0.588, s * 0.060),
    ], [
      { a: 0.044, b: 0.017 },
      { a: 0.039, b: 0.015 },
      { a: 0.029, b: 0.011 },
      { a: 0.016, b: 0.007 },
      { a: 0.005, b: 0.003 },
    ], (u, th) => {
      const back = sstep(-0.10, 0.55, -Math.sin(th));
      const c = mixHex(russet, 0x9c6440, 1 - back);
      return mixHex(c, earTip, Math.max(back * 0.92, sstep(0.55, 0.90, u)));
    }, 12));
    // 颊侧白毛
    parts.push(paint(new THREE.SphereGeometry(0.026, 8, 6).scale(1.5, 0.70, 0.40).rotateY(s * 0.25).translate(0.272, 0.418, s * 0.034), white));
  }
  // 蓬松的刷状尾：尾根埋进臀部 → 中段最粗 → 末端收成刷锋，尾尖一截白色。
  // 最粗处直径约 0.11 m（旧版 0.17 m，和身体一样粗，读成一根肥香肠），背深腹浅。
  parts.push(jitter(chain([
    v(-0.196, 0.304, 0.000),
    v(-0.236, 0.300, 0.004),
    v(-0.276, 0.290, 0.009),
    v(-0.316, 0.276, 0.014),
    v(-0.356, 0.260, 0.019),
    v(-0.394, 0.244, 0.023),
    v(-0.428, 0.230, 0.026),
    v(-0.458, 0.221, 0.028),
    v(-0.482, 0.218, 0.029),
    v(-0.498, 0.222, 0.029),
  ], [
    { a: 0.030, b: 0.030 },
    { a: 0.040, b: 0.038 },
    { a: 0.050, b: 0.047 },
    { a: 0.056, b: 0.052 },
    { a: 0.056, b: 0.052 },
    { a: 0.050, b: 0.046 },
    { a: 0.040, b: 0.037 },
    { a: 0.027, b: 0.025 },
    { a: 0.014, b: 0.013 },
    { a: 0.004, b: 0.004 },
  ], (u, th) => {
    const base = mixHex(russet, deep, sstep(0.35, 1.0, Math.sin(th)) * 0.7);
    return mixHex(base, white, sstep(0.60, 0.84, u));
  }, 12), 0.003, 31));
  // 黑色鼻头
  parts.push(paint(new THREE.SphereGeometry(0.013, 8, 6).scale(1.0, 0.9, 0.85).translate(0.352, 0.393, 0), 0x20191a));
  eyes(parts, 0.218, 0.448, 0.041, 0.016);
  whiskers(parts, 0.312, 0.420, 0.028, 0.076, 0x7d6f62);
  // 躯干整体下沉一点、四肢纵向拉长一点：让狐狸的腿看起来更长，而不是一截香肠
  for (const g of parts) g.translate(0, -0.016, 0);
  for (const g of legs) g.scale(1, 0.94, 1);
  return parts.concat(legs);
}

/* ───────────────────────── 绿头鸭 ───────────────────────── */
function mallard() {
  const green = 0x27695a, greenDark = 0x16463c, white = 0xf3ead6, breast = 0x6f4129;
  const bodyTop = 0x6b6659, bodyLow = 0xa39c8c, wing = 0x544e41, speculum = 0x2f5a86;
  const billYellow = 0xd9a63f, leg = 0xc46a26, foot = 0xd07f2e;
  const parts = [];
  // 躯干 + 颈 + 头：身体压成船形（旧版是一颗灰蛋，脖子被身体吞掉），颈部拉长收细，
  // 头是独立的圆球，喙单独放样。整只鸭压低到腹底离地约 9 cm，腿只露出一小截。
  const bodyRings = [
    { x: -0.250, y: 0.196, z: 0, ry: 0.010, rz: 0.010 },
    { x: -0.226, y: 0.196, z: 0, ry: 0.034, rz: 0.030 },
    { x: -0.186, y: 0.194, z: 0, ry: 0.056, rz: 0.050 },
    { x: -0.138, y: 0.190, z: 0, ry: 0.072, rz: 0.063 },
    { x: -0.084, y: 0.184, z: 0, ry: 0.082, rz: 0.071 },
    { x: -0.028, y: 0.178, z: 0, ry: 0.086, rz: 0.075 },
    { x: 0.026, y: 0.178, z: 0, ry: 0.082, rz: 0.071 },
    { x: 0.070, y: 0.186, z: 0, ry: 0.070, rz: 0.060 },
    { x: 0.102, y: 0.204, z: 0, ry: 0.054, rz: 0.045 },
    { x: 0.124, y: 0.230, z: 0, ry: 0.040, rz: 0.034 },
    { x: 0.138, y: 0.260, z: 0, ry: 0.033, rz: 0.030 },
    { x: 0.150, y: 0.290, z: 0, ry: 0.031, rz: 0.029 },
    { x: 0.164, y: 0.316, z: 0, ry: 0.033, rz: 0.031 },
    { x: 0.182, y: 0.336, z: 0, ry: 0.037, rz: 0.034 },
    { x: 0.204, y: 0.346, z: 0, ry: 0.039, rz: 0.036 },
    { x: 0.226, y: 0.342, z: 0, ry: 0.035, rz: 0.033 },
    { x: 0.244, y: 0.332, z: 0, ry: 0.026, rz: 0.027 },
    { x: 0.258, y: 0.324, z: 0, ry: 0.015, rz: 0.018 },
  ];
  parts.push(loft(bodyRings, 16, (u, th, r) => {
    const down = 0.5 - 0.5 * Math.cos(th);
    // 绿头：头顶最亮，颈后偏暗
    if (r.x > 0.170) return mixHex(greenDark, green, sstep(0.170, 0.210, r.x) * (0.45 + 0.55 * sstep(0.0, 0.6, down)));
    // 白色颈环
    if (r.x > 0.156) return white;
    const c = mixHex(bodyTop, bodyLow, sstep(0.08, 0.66, down));
    // 栗色胸脯：只在前半身、朝下的一面
    return mixHex(c, breast, sstep(0.020, 0.110, r.x) * sstep(0.12, 0.50, down));
  }));

  /** 给定 x 处的环参数（线性插值） */
  const ringAt = (x) => {
    const r = bodyRings;
    for (let i = 0; i < r.length - 1; i++) {
      if (x >= r[i].x && x <= r[i + 1].x) {
        const t = (x - r[i].x) / (r[i + 1].x - r[i].x);
        return {
          y: r[i].y + (r[i + 1].y - r[i].y) * t,
          ry: r[i].ry + (r[i + 1].ry - r[i].ry) * t,
          rz: r[i].rz + (r[i + 1].rz - r[i].rz) * t,
        };
      }
    }
    const e = x < r[0].x ? r[0] : r[r.length - 1];
    return { y: e.y, ry: e.ry, rz: e.rz };
  };
  /** 体侧表面上的点：dy = 相对环中心的高度偏移，out = 额外外扩 */
  const flank = (x, dy, out) => {
    const g = ringAt(x);
    const k = Math.sqrt(Math.max(0, 1 - (dy / g.ry) ** 2));
    return v(x, g.y + dy, g.rz * k + out);
  };

  for (const s of [-1, 1]) {
    // 折叠的翅膀：贴着体侧的一整片，微微鼓起
    const wx = [0.088, 0.032, -0.032, -0.096, -0.158, -0.198];
    const WA = [0.014, 0.026, 0.030, 0.028, 0.020, 0.008];
    const WB = [0.014, 0.022, 0.022, 0.020, 0.015, 0.008];
    parts.push(chain(wx.map((x) => {
      const p = flank(x, 0.014, -0.008);
      return v(p.x, p.y, s * p.z);
    }), WA.map((a, i) => ({ a, b: WB[i] })), mixHex(bodyTop, wing, 0.6), 10, v(0, 1, 0)));
    /** 翅膀外表面上的点：e = 相对翅膀中线的竖直偏移，out = 额外外扩 */
    const wingAt = (x) => {
      let i = 0;
      while (i < wx.length - 2 && x < wx[i + 1]) i++;
      const t = Math.max(0, Math.min(1, (wx[i] - x) / (wx[i] - wx[i + 1])));
      return { a: WA[i] + (WA[i + 1] - WA[i]) * t, b: WB[i] + (WB[i + 1] - WB[i]) * t };
    };
    const wingPt = (x, e, out) => {
      const c = flank(x, 0.014, -0.008);
      const w = wingAt(x);
      const k = Math.sqrt(Math.max(0, 1 - (e / w.a) ** 2));
      return v(x, c.y + e, s * (c.z + w.b * k + out));
    };
    // 翼镜：贴在翅膀外表面上的一条窄蓝带，上白下黑两条细边
    parts.push(chain([-0.004, -0.060, -0.118].map((x) => wingPt(x, -0.008, 0.001)), [
      { a: 0.009, b: 0.004 }, { a: 0.009, b: 0.004 }, { a: 0.006, b: 0.003 },
    ], speculum, 8, v(0, 1, 0)));
    parts.push(chain([-0.002, -0.058, -0.112].map((x) => wingPt(x, 0.002, 0.001)), [
      { a: 0.002, b: 0.002 }, { a: 0.002, b: 0.002 }, { a: 0.0015, b: 0.0015 },
    ], white, 6, v(0, 1, 0)));
    parts.push(chain([-0.006, -0.062, -0.120].map((x) => wingPt(x, -0.018, 0.001)), [
      { a: 0.002, b: 0.002 }, { a: 0.002, b: 0.002 }, { a: 0.0015, b: 0.0015 },
    ], 0x2a241c, 6, v(0, 1, 0)));
    // 小腿（跗跖）：上端埋进腹下，只露出一小截
    parts.push(limbOf(chain([
      v(-0.032, 0.130, s * 0.040),
      v(-0.028, 0.086, s * 0.040),
      v(-0.024, 0.046, s * 0.040),
      v(-0.022, 0.022, s * 0.040),
    ], [
      { a: 0.013, b: 0.012 },
      { a: 0.010, b: 0.009 },
      { a: 0.009, b: 0.008 },
      { a: 0.011, b: 0.009 },
    ], leg, 8), s, 0.078));
    // 蹼掌：贴着地面的橙色扁掌
    parts.push(chain([
      v(-0.026, 0.024, s * 0.040),
      v(-0.002, 0.014, s * 0.040),
      v(0.030, 0.009, s * 0.040),
      v(0.056, 0.008, s * 0.040),
    ], [
      { a: 0.014, b: 0.011 },
      { a: 0.026, b: 0.009 },
      { a: 0.030, b: 0.008 },
      { a: 0.020, b: 0.006 },
    ], foot, 10));
    // 三根前趾
    for (const off of [-0.018, 0.002, 0.020]) {
      parts.push(chain([
        v(0.048, 0.010, s * 0.040 + off * 0.9),
        v(0.064, 0.008, s * 0.040 + off * 1.1),
        v(0.074, 0.007, s * 0.040 + off * 1.25),
      ], [
        { a: 0.008, b: 0.006 },
        { a: 0.006, b: 0.004 },
        { a: 0.003, b: 0.002 },
      ], foot, 6));
    }
  }
  // 尾羽：两缘发白、中间灰的扁扇
  parts.push(chain([
    v(-0.236, 0.198, 0.000),
    v(-0.266, 0.204, 0.000),
    v(-0.290, 0.212, 0.000),
  ], [
    { a: 0.026, b: 0.013 },
    { a: 0.018, b: 0.010 },
    { a: 0.006, b: 0.004 },
  ], (u, th) => mixHex(white, bodyTop, sstep(0.15, 0.75, Math.abs(Math.sin(th)))), 8));
  // 雄鸭中央那两根卷曲的黑尾羽
  for (const s of [-1, 1]) {
    parts.push(chain([
      v(-0.242, 0.208, s * 0.008),
      v(-0.264, 0.232, s * 0.010),
      v(-0.256, 0.254, s * 0.011),
      v(-0.236, 0.260, s * 0.012),
      v(-0.220, 0.246, s * 0.012),
    ], [
      { a: 0.011, b: 0.010 },
      { a: 0.010, b: 0.009 },
      { a: 0.008, b: 0.007 },
      { a: 0.006, b: 0.005 },
      { a: 0.003, b: 0.003 },
    ], 0x241f1a, 8));
  }
  // 黄喙：扁平带钩，尖端深色（比旧版窄一半）
  parts.push(chain([
    v(0.250, 0.322, 0.000),
    v(0.274, 0.316, 0.000),
    v(0.296, 0.310, 0.000),
    v(0.312, 0.305, 0.000),
  ], [
    { a: 0.017, b: 0.011 },
    { a: 0.016, b: 0.008 },
    { a: 0.013, b: 0.006 },
    { a: 0.007, b: 0.004 },
  ], (u) => (u > 0.72 ? 0x2b241d : billYellow), 10));
  parts.push(paint(new THREE.SphereGeometry(0.004, 4, 3).translate(0.268, 0.326, 0.008), 0x2b241d));
  parts.push(paint(new THREE.SphereGeometry(0.004, 4, 3).translate(0.268, 0.326, -0.008), 0x2b241d));
  eyes(parts, 0.214, 0.352, 0.033, 0.011);
  return parts;
}

/**
 * 组装三种动物的最终几何。
 * 顺序固定为 [hare, fox, mallard]；每个 geometry 必须带 position / normal / color / aLimb。
 * aLimb.x = 腿部摆动幅度（符号决定抬起方向），aLimb.y = 横向晃动。
 */
export function wildlifeGeometry() {
  return [hare, fox, mallard].map(build => {
    const parts = build();
    // 先把整只动物落到「脚踩 y = 0」，再按 hinge 打腿部标记，保证 aLimb 与最终坐标一致
    let minY = Infinity;
    for (const g of parts) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) minY = Math.min(minY, p.getY(i));
    }
    const dy = Number.isFinite(minY) ? minY : 0;
    for (const g of parts) {
      if (dy) g.translate(0, -dy, 0);
      const spec = g.userData.limb;
      mark(g, spec ? spec.limb : 0, 0, spec ? spec.hinge : 0.28);
    }
    return merge(parts);
  });
}

export function animateWildlife(material) {
  material.onBeforeCompile = shader => {
    const colorPass = !material.isMeshDepthMaterial;
    if (colorPass) {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCoat;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoat=position;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vCoat;
          float coatHash(vec2 p) {return fract(sin(dot(p,vec2(17.17,65.19)))*1783.31);}
          float coatNoise(vec2 p) {
            vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
            return mix(mix(coatHash(i),coatHash(i+vec2(1,0)),f.x),mix(coatHash(i+vec2(0,1)),coatHash(i+1.),f.x),f.y);
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          // 毛流：沿脊柱方向的细丝 + 低频斑驳 + 绒毛微光
          vec2 nap = vec2(vCoat.x + .27*vCoat.y + .41*vCoat.z, vCoat.y - .20*vCoat.x - .63*vCoat.z);
          float closeup = 1. - smoothstep(3., 15., length(vViewPosition));
          float nearK = 1. - smoothstep(2.5, 9., length(vViewPosition));
          float strand = (coatNoise(nap*vec2(280.,280.)) - .5) * .6 + (coatNoise(nap*vec2(130.,300.)) - .5) * .4;
          float clump  = coatNoise(nap*vec2(17.,29.)) - .5;
          float fine   = coatNoise(nap*vec2(240.,96.)) - .5;
          diffuseColor.rgb *= .95 + clump*.22 + strand*.20*nearK + fine*.07*nearK;
          // 绒边：轮廓处提亮，模拟透光的绒毛
          float rim = pow(1. - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.4);
          diffuseColor.rgb += rim * .09 * closeup;`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          float furN = coatNoise(vCoat.xy*vec2(150.,150.)) - .5;
          normal = normalize(normal + vec3(furN, furN*.6, furN*.4) * .22 * (1. - smoothstep(2.5, 8., length(vViewPosition))));`);
    }
    shader.vertexShader = shader.vertexShader.replace('#include <common>',
      '#include <common>\nattribute vec2 aLimb; attribute vec2 aGait;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.x += aLimb.x * aGait.x * .60;
        transformed.y += abs(aLimb.x) * max(0., sign(aLimb.x) * aGait.x) * .34;
        transformed.z += aLimb.y * aGait.y * .042;`);
  };
  return material;
}
