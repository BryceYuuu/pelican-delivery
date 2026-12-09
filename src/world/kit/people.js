// 行人：程序化角色、布料材质和顶点着色器骨骼动画。
//
// 一个合并几何体（每人约 3900 三角面），靠每顶点属性驱动：
//   aVert.x 骨骼编号与相邻关节的蒙皮权重
//   aVert.y 变体掩码位（发型 / 帽子 / 背包 … 不匹配时在着色器里折叠掉）
//   aVert.z 配色槽（肤色 / 上衣 / 下装 / 鞋 / 发 / 配饰 …）
// 每实例属性：步态相位、踱步区间与角频率、变体掩码、服装位、配色（打包成 6 个 vec4）。
// 位置漂移、朝向翻转、步态全部在顶点着色器里算，骑行时只提交镜头附近的实例，seek(t) 可复现。
import * as THREE from 'three';
import { mulberry32, TAU } from '../../core/math.js';
import { merge, cyl, sph, box, tubePath } from './kitlib.js';
import { CUSTOMER_X, CUSTOMER_Z, CUSTOMER_DX } from './deliveryLayout.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/* ── 骨骼编号 ── */
const B_PELVIS = 0, B_CHEST = 1, B_HEAD = 2;
const B_UARM_L = 3, B_FARM_L = 4, B_HAND_L = 5;
const B_UARM_R = 6, B_FARM_R = 7, B_HAND_R = 8;
const B_THIGH_L = 9, B_SHIN_L = 10, B_FOOT_L = 11;
const B_THIGH_R = 12, B_SHIN_R = 13, B_FOOT_R = 14;

/* ── 变体位（aVert.y 的位） ── */
const P_LONG = 1, P_BUN = 2, P_HAT = 4, P_PACK = 8, P_BAG = 16, P_SCARF = 32, P_JACKET = 64, P_SKIRT = 128;

/* ── 配色槽（aVert.z） ── */
const C_SKIN = 0, C_TOP = 1, C_BOT = 2, C_SHOE = 3, C_HAIR = 4, C_ACC = 5;
const C_DARK = 6, C_LIGHT = 7, C_UARM = 8, C_FARM = 9, C_LEG = 10, C_ACC2 = 11, C_LIP = 12, C_IRIS = 13, C_EAR = 14, C_STITCH = 15;

/* ── 姿态常量 ── */
const HIP_Y = 0.92;        // 骨盆基准高度
const ANKLE_Y = 0.09;      // 踝关节离地
const LEG_REACH = 0.83;    // 髋到踝的腿长
const STRIDE = 1.29;       // 一个完整步态周期走过的距离（两个步长 ≈ 0.645 m）

/* ───────────────────────── 几何工具 ───────────────────────── */

/**
 * 给几何体写入骨骼 / 变体 / 配色槽（打包成一个 vec3，省下顶点属性槽位）。
 * 布料坐标不占顶点属性槽位：它由物体的空间位置在片元里现算
 * （见 PEOPLE_SURFACE 里的 fabU / fabV），顶点属性已经到 WebGL2 的 16 个上限。
 */
function tag(geo, bone, vmask, col) {
  const n = geo.attributes.position.count;
  const a = new Float32Array(n * 3);
  const pos = geo.attributes.position;
  for (let i = 0; i < n; i++) {
    a[i * 3] = typeof bone === 'function' ? bone(pos.getY(i), pos.getZ(i)) : bone;
    a[i * 3 + 1] = vmask;
    a[i * 3 + 2] = typeof col === 'function' ? col(pos.getX(i), pos.getY(i), pos.getZ(i)) : col;
  }
  geo.setAttribute('aVert', new THREE.BufferAttribute(a, 3));
  return geo;
}

/** 沿 Y 轴的锥形管（躯干 / 颈） */
function seg(ys, rs, radial, sx, sz, hex) {
  const g = tubePath(ys.map((y) => V3(0, y, 0)), rs, Math.max(3, Math.round(radial * 0.75)), hex);
  g.scale(sx, 1, sz);
  return g;
}

/** 任意折线管（四肢） */
function limb(pts, radii, radial, hex) {
  return tubePath(pts.map((p) => V3(p[0], p[1], p[2])), radii, Math.max(3, Math.round(radial * 0.75)), hex);
}

/** 椭球（先缩放再平移） */
function ell(r, wSeg, hSeg, sx, sy, sz, x, y, z, hex) {
  // 眼球 / 耳廓 / 鼻孔这类部件在画面里只有几个像素，分段数统一降一档
  const g = sph(r, Math.max(3, Math.round(wSeg * 0.7)), Math.max(2, Math.round(hSeg * 0.7)), 0, 0, 0, hex);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

/** 闭合的轮廓环，x 为前后深度，z 为宽度。 */
function profile(rings, sides = 8, deform = (x) => x) {
  sides = Math.max(6, Math.round(sides * 0.75));   // 行人离镜头 5～60 m，轮廓分段降一档看不出差别
  const vertices = [];
  const indices = [];
  for (const [y, xCenter, zCenter, depth, width] of rings) {
    for (let i = 0; i < sides; i++) {
      const theta = i * TAU / sides;
      const x = xCenter + depth * Math.cos(theta);
      const z = zCenter + width * Math.sin(theta);
      vertices.push(deform(x, y, z, Math.cos(theta)), y, z);
    }
  }
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < sides; i++) {
      const a = j * sides + i;
      const b = j * sides + (i + 1) % sides;
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  for (let i = 1; i < sides - 1; i++) {
    const top = (rings.length - 1) * sides;
    indices.push(0, i, i + 1, top, top + i + 1, top + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function faceGeometry() {
  return profile([
    [1.472, 0.023, 0, 0.021, 0.032],
    [1.482, 0.022, 0, 0.045, 0.047],
    [1.498, 0.016, 0, 0.062, 0.060],
    [1.516, 0.002, 0, 0.087, 0.071],
    [1.538, -0.007, 0, 0.105, 0.077],
    [1.552, -0.009, 0, 0.108, 0.081],
    [1.567, -0.011, 0, 0.109, 0.084],
    [1.585, -0.012, 0, 0.109, 0.084],
    [1.609, -0.013, 0, 0.108, 0.083],
    [1.636, -0.015, 0, 0.103, 0.080],
    [1.661, -0.016, 0, 0.089, 0.078],
    [1.685, -0.018, 0, 0.068, 0.069],
    [1.711, -0.021, 0, 0.020, 0.030],
  ], 20, (x, y, z, forward) => {
    const at = (v, center, width) => Math.exp(-((v - center) ** 2) / (width * width));
    const middle = at(z, 0, 0.019);
    const tip = 0.031 * at(y, 1.553, 0.012);
    const bridge = 0.022 * at(y, 1.575, 0.028);
    const cheeks = 0.010 * at(Math.abs(z), 0.057, 0.022) * at(y, 1.559, 0.021);
    const sockets = 0.013 * at(Math.abs(z), 0.040, 0.028) * at(y, 1.587, 0.018);
    const muzzle = 0.010 * at(z, 0, 0.032) * at(y, 1.521, 0.011);
    const chin = 0.011 * at(y, 1.494, 0.020) * at(z, 0, 0.030);
    const browRidge = 0.008 * at(y, 1.600, 0.013) * at(z, 0, 0.048);
    return x + Math.max(0, forward) * (middle * (tip + bridge) + cheeks - sockets + muzzle
      + chin + browRidge);
  });
}

/** 在肘和膝周围将蒙皮连续过渡。整个袖子和裤腿各用一张连续网格。 */
function bendWeight(y, joint, width, upper, lower) {
  const distance = Math.abs(y - joint) / width;
  const onset = Math.max(0, 1 - distance);
  return (y >= joint ? upper : lower) + 0.245 * onset * onset;
}

function shoeGeometry(side) {
  const z = 0.1 * side;
  // 鞋底 / 鞋面 / 鞋头分三段断面：前端多一圈做出圆头，鞋头与鞋底在着色器里分色
  return profile([
    [0.012, 0.042, z, 0.124, 0.052],
    [0.034, 0.045, z, 0.131, 0.054],
    [0.060, 0.049, z, 0.127, 0.052],
    [0.090, 0.036, z, 0.116, 0.049],
    [0.112, 0.020, z, 0.096, 0.043],
    [0.126, -0.006, z, 0.056, 0.033],
  ]);
}

/** 腰、臀、裆和两条裤腿共用网格。裆线上的索引也由左右腿共用。 */
function trousersGeometry() {
  const sides = 12;
  const positions = [];
  const indices = [];
  const tags = [];
  const angle = i => i * TAU / sides;
  const vertex = (x, y, z, bone, color) => {
    const index = positions.length / 3;
    positions.push(x, y, z);
    tags.push(bone, 0, color);
    return index;
  };
  const connect = (lower, upper) => {
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      indices.push(lower[i], upper[i], lower[next], lower[next], upper[i], upper[next]);
    }
  };

  const seam = Array.from({length: sides / 2 + 1}, (_, i) => {
    const cosine = Math.cos(angle(i));
    // 内裆稍低，前后中心线连到裤腰，让臀部保持完整的体积。
    return vertex(-0.012 + cosine * (cosine > 0 ? 0.104 : 0.116),
      0.790 + Math.abs(cosine) ** 1.28 * 0.075, 0, B_PELVIS, C_BOT);
  });
  const upperLegs = new Map();
  for (const side of [1, -1]) {
    const thigh = side > 0 ? B_THIGH_L : B_THIGH_R;
    const shin = side > 0 ? B_SHIN_L : B_SHIN_R;
    // 断面按真人比例加粗：裤脚一档翻边、小腿肚鼓起来、膝略收、大腿最粗
    const sections = [
      [0.092, 0.008, 0.102, 0.046, 0.042],
      [0.126, 0.004, 0.102, 0.051, 0.046],
      [0.196, -0.006, 0.101, 0.053, 0.048],
      [0.330, -0.013, 0.100, 0.063, 0.054],
      [0.492, 0.011, 0.103, 0.067, 0.058],
      [0.655, -0.006, 0.099, 0.082, 0.070],
      [0.729, -0.012, 0.091, 0.090, 0.074],
      [0.768, -0.014, 0.089, 0.096, 0.075],
    ];
    let last = null;
    for (const [y, x, z, depth, width] of sections) {
      const hipBlend = Math.max(0, Math.min(1, (y - 0.681) / 0.117));
      const bone = y >= 0.682
        ? thigh + 0.49 * hipBlend * hipBlend * (3 - 2 * hipBlend)
        : bendWeight(y, 0.49, 0.144, thigh, shin);
      const ring = Array.from({length:sides}, (_, i) => {
        const a = angle(i);
        const forward = Math.cos(a);
        const fold = Math.sin(y * 57 + Math.sin(a) * 2.2) * 0.003 * forward;
        return vertex(x + forward * depth + fold, y, z * side + Math.sin(a) * width,
          bone, y < 0.67 ? C_LEG : C_BOT);
      });
      if (last) connect(last, ring);
      else for (let i = 1; i < sides - 1; i++) indices.push(ring[0], ring[i], ring[i + 1]);
      last = ring;
    }

    const outer = Array.from({length:sides}, (_, i) => {
      const a = angle(i);
      const cosine = Math.cos(a);
      const sine = Math.sin(a) * side;
      if (sine <= 0.001) return seam[Math.min(i, sides - i)];
      return vertex(-0.012 + cosine * (cosine > 0 ? 0.104 : 0.116),
        0.865 + sine * 0.023, side * sine * 0.168, B_PELVIS, C_BOT);
    });
    connect(last, outer);
    upperLegs.set(side, outer);
  }

  let perimeter = Array.from({length:sides}, (_, i) => upperLegs.get(i <= sides / 2 ? 1 : -1)[i]);
  for (const [y, center, front, back, width] of [
    [0.926, -0.016, 0.109, 0.126, 0.176],
    [0.980, -0.009, 0.104, 0.113, 0.161],
    [1.043, 0.005, 0.089, 0.090, 0.146],
    [1.084, 0.003, 0.081, 0.087, 0.135],
  ]) {
    const ring = Array.from({length:sides}, (_, i) => {
      const a = angle(i);
      const cosine = Math.cos(a);
      return vertex(center + cosine * (cosine > 0 ? front : back), y,
        Math.sin(a) * width, B_PELVIS, C_BOT);
    });
    connect(perimeter, ring);
    perimeter = ring;
  }
  for (let i = 1; i < sides - 1; i++) indices.push(perimeter[0], perimeter[i + 1], perimeter[i]);
  const pants = new THREE.BufferGeometry();
  pants.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  pants.setAttribute('aVert', new THREE.Float32BufferAttribute(tags, 3));
  pants.setIndex(indices);
  pants.computeVertexNormals();
  return pants;
}

/* ───────────────────────── 角色几何 ───────────────────────── */

function buildPersonGeometry() {
  const parts = [];
  const add = (g, bone, mask, col) => parts.push(tag(g, bone, mask, col));

  parts.push(trousersGeometry());
  // 躯干：肩宽到 0.21（半宽），胸腔 0.123，下摆外张并卷一道厚边
  add(profile([
    [1.000, 0.002, 0, 0.095, 0.154], [1.024, 0.008, 0, 0.089, 0.145],
    [1.060, 0.014, 0, 0.094, 0.151], [1.104, 0.004, 0, 0.094, 0.153],
    [1.186, 0.016, 0, 0.097, 0.148], [1.270, 0.016, 0, 0.109, 0.163],
    [1.352, 0.012, 0, 0.123, 0.188], [1.412, 0.001, 0, 0.111, 0.208],
    [1.452, -0.008, 0, 0.078, 0.164], [1.478, 0.003, 0, 0.058, 0.081],
    [1.498, 0.009, 0, 0.044, 0.046],
  ], 12, (x, y, z, forward) => x + Math.sin(y * 43 + z * 20) * 0.003 * forward),
  y => B_CHEST + 0.20 * Math.max(0, 1 - Math.abs(y - 1.016) / 0.12), -P_JACKET, C_TOP);

  add(seg([1.448, 1.497, 1.556], [0.049, 0.042, 0.044], 9, 0.96, 1, 0xffffff),
    B_CHEST, 0, C_SKIN);
  add(profile([
    [1.453, 0.008, 0, 0.057, 0.062], [1.469, 0.009, 0, 0.056, 0.059],
    [1.485, 0.008, 0, 0.050, 0.053], [1.497, 0.009, 0, 0.045, 0.048],
  ], 12), B_CHEST, -P_JACKET, C_STITCH);
  add(faceGeometry(), B_HEAD, 0, C_SKIN);

  for (const side of [-1, 1]) {
    const eyeZ = 0.039 * side;
    // 眼球是嵌进眼窝的球：中心退到 x = 0.0635，正好与眼窝曲面齐平，
    // 不会像贴片一样鼓出脸外。
    const eye = ell(1, 8, 4, 0.0110, 0.0059, 0.0138, 0.0635, 1.5835, eyeZ, 0xffffff);
    add(eye, B_HEAD, 0, C_LIGHT);
    add(ell(1, 7, 4, 0.0090, 0.0064, 0.0082, 0.0655, 1.5833, eyeZ - 0.0016 * side, 0xffffff),
      B_HEAD, 0, C_IRIS);
    add(ell(1, 5, 3, 0.0060, 0.0040, 0.0042, 0.0680, 1.5834, eyeZ - 0.0017 * side, 0xffffff),
      B_HEAD, 0, C_DARK);
    // 睫毛线：贴着眼球上缘，比眼白更暗
    add(limb([[0.0720, 1.5896, 0.0235 * side], [0.0728, 1.5938, 0.0390 * side],
      [0.0690, 1.5890, 0.0542 * side]],
    [0.0011, 0.0016, 0.0009], 4, 0xffffff), B_HEAD, 0, C_DARK);
    // 眉毛：加粗成一道有弧度的发色带，压在眉骨上
    add(limb([[0.0810, 1.6010, 0.0225 * side], [0.0830, 1.6075, 0.0380 * side],
      [0.0760, 1.6025, 0.0560 * side]],
    [0.0026, 0.0036, 0.0022], 6, 0xffffff), B_HEAD, 0, C_HAIR);
    const ear = ell(1, 7, 4, 0.0145, 0.024, 0.011, 0, 0, 0, 0xffffff);
    ear.rotateZ(-0.19).rotateY(side * 0.30).translate(-0.018, 1.550, 0.084 * side);
    add(ear, B_HEAD, 0, C_SKIN);
    add(ell(1, 5, 3, 0.0082, 0.013, 0.0050, -0.014, 1.552, 0.091 * side, 0xffffff), B_HEAD, 0, C_EAR);
    add(ell(1, 6, 4, 0.0090, 0.0068, 0.0082, 0.104, 1.547, 0.010 * side, 0xffffff), B_HEAD, 0, C_SKIN);
  }
  add(limb([[0.0740, 1.512, -0.020], [0.0805, 1.516, -0.010], [0.0845, 1.513, 0],
    [0.0805, 1.516, 0.010], [0.0740, 1.512, 0.020]], [0.0014, 0.0032, 0.0028, 0.0032, 0.0014], 4, 0xffffff),
  B_HEAD, 0, C_LIP);

  // 不对称的发际线和分缝。顶部发束和鬓角与发帽共用颜色。
  const cap = new THREE.SphereGeometry(1, 14, 6, 0, TAU, 0, 1);
  const capPositions = cap.attributes.position;
  for (let i = 0; i < capPositions.count; i++) {
    const x = capPositions.getX(i);
    const y = capPositions.getY(i);
    const z = capPositions.getZ(i);
    const side = Math.atan2(z, x);
    const t = Math.acos(Math.min(1, y));
    const fringe = (0.102 * Math.sin(side * 2.6 + 0.7) + 0.043 * Math.sin(side * 9.2))
      * Math.max(0, Math.cos(side));
    const edge = 1.18 + (1 - Math.cos(side)) * 0.46 + fringe;
    const wave = 1 + Math.sin(side * 7.0 + t * 3.8) * Math.sin(t) * 0.042;
    capPositions.setXYZ(i, -0.014 + Math.cos(side) * 0.124 * Math.sin(t * edge) * wave,
      1.586 + 0.146 * Math.cos(t * edge) + 0.010 * Math.sin(side * 2.0) * Math.sin(t),
      Math.sin(side) * 0.102 * Math.sin(t * edge) * wave);
  }
  cap.computeVertexNormals();
  add(cap, B_HEAD, 0, C_HAIR);

  // 长发在肩部收成两束，避免形成一整块直筒。
  for (const side of [-1, 1]) {
    add(limb([[-0.072, 1.687, 0.029 * side], [-0.105, 1.594, 0.052 * side],
      [-0.133, 1.469, 0.062 * side], [-0.118, 1.328, 0.066 * side], [-0.124, 1.259, 0.071 * side]],
    [0.057, 0.055, 0.049, 0.039, 0.013], 7, 0xffffff), B_HEAD, P_LONG, C_HAIR);
  }
  add(ell(0.059, 9, 6, 0.88, 0.94, 0.93, -0.078, 1.694, 0.012, 0xffffff), B_HEAD, P_BUN, C_HAIR);
  /* 变体：帽子（帽筒 + 帽檐） */
  add(profile([
    [1.65, -0.013, 0, 0.127, 0.109], [1.682, -0.017, 0, 0.124, 0.107],
    [1.752, -0.021, 0, 0.107, 0.090], [1.770, -0.021, 0, 0.086, 0.075],
  ], 10), B_HEAD, P_HAT, C_ACC);
  add(profile([
    [1.647, -0.008, 0, 0.194, 0.165], [1.661, -0.008, 0, 0.191, 0.165],
  ], 12), B_HEAD, P_HAT, C_ACC);
  add(cyl(0.120, 0.124, 0.022, 10, -0.016, 1.676, 0, 0xffffff).scale(1, 1, 0.91), B_HEAD, P_HAT, C_ACC2);

  for (const s of [1, -1]) {
    const uB = s > 0 ? B_UARM_L : B_UARM_R;
    const fB = s > 0 ? B_FARM_L : B_FARM_R;
    const hB = s > 0 ? B_HAND_L : B_HAND_R;
    // 手臂：上臂与前臂加粗到真人比例，腕部留一道袖口，袖子略离开身体
    const arm = profile([
      [0.846, 0.013, 0.225 * s, 0.025, 0.027], [0.868, 0.013, 0.224 * s, 0.029, 0.031],
      [0.892, 0.014, 0.222 * s, 0.026, 0.028], [0.932, 0.017, 0.218 * s, 0.030, 0.032],
      [1.010, 0.015, 0.214 * s, 0.040, 0.037], [1.092, 0.009, 0.212 * s, 0.044, 0.043],
      [1.132, 0.004, 0.209 * s, 0.042, 0.042], [1.184, 0.002, 0.207 * s, 0.046, 0.045],
      [1.264, -0.007, 0.202 * s, 0.052, 0.050], [1.322, -0.004, 0.198 * s, 0.055, 0.054],
      [1.408, -0.004, 0.184 * s, 0.070, 0.064], [1.450, -0.006, 0.168 * s, 0.044, 0.052],
    ], 8, (x,y,z,forward) => x + Math.sin(y * 59.0 + z * 35.0) * 0.003 * forward);
    const armWeights = y => y > 1.36 ? uB + Math.min(0.326, (y - 1.36) * 4.1) : bendWeight(y, 1.13, 0.096, uB, fB);
    add(arm, armWeights, 0, (x, y) => y >= 1.26 ? C_UARM : C_FARM);

    const hand = profile([
      [0.776, 0.027, 0.228 * s, 0.013, 0.011], [0.800, 0.025, 0.228 * s, 0.028, 0.017],
      [0.833, 0.026, 0.226 * s, 0.033, 0.022], [0.860, 0.016, 0.222 * s, 0.028, 0.025],
      [0.888, 0.013, 0.221 * s, 0.023, 0.022],
    ], 7);
    add(hand, hB, 0, C_SKIN);
    add(ell(1, 6, 4, 0.014, 0.029, 0.013, 0.048, 0.836, 0.214 * s, 0xffffff), hB, 0, C_SKIN);
  }

  for (const s of [1, -1]) {
    const fB = s > 0 ? B_FOOT_L : B_FOOT_R;
    add(shoeGeometry(s), fB, 0, (x, y) => y < 0.036 ? C_DARK : C_SHOE);
    // 鞋带改由着色器画出，省下的面数留给鞋头分片
  }

  /* 外套的下摆、立领和小袋。 */
  add(profile([
    [1.039, -0.003, 0, 0.096, 0.154], [1.068, 0.008, 0, 0.105, 0.166],
    [1.188, 0.011, 0, 0.102, 0.149], [1.300, 0.011, 0, 0.122, 0.169],
    [1.403, 0.001, 0, 0.118, 0.192], [1.453, 0, 0, 0.091, 0.150],
    [1.480, 0.006, 0, 0.057, 0.073],
  ], 10), B_CHEST, P_JACKET, C_ACC2);
  add(limb([[0.065, 1.466, 0], [0.110, 1.395, 0], [0.135, 1.290, 0], [0.114, 1.065, 0]],
    [0.004, 0.005, 0.006, 0.004], 4, 0xffffff), B_CHEST, P_JACKET, C_DARK);
  for (const side of [-1, 1]) {
    const lapel = box(0.012, 0.11, 0.048, 0, 0, 0, 0xffffff);
    lapel.rotateZ(-0.27).rotateX(side * 0.30).translate(0.080, 1.441, side * 0.044);
    add(lapel, B_CHEST, P_JACKET, C_ACC2);
    add(limb([[0.101, 1.132, side * 0.073], [0.111, 1.164, side * 0.105], [0.104, 1.191, side * 0.129]],
      [0.003, 0.004, 0.003], 4, 0xffffff), B_CHEST, P_JACKET, C_DARK);
  }
  /* 变体：背包 */
  add(ell(0.5, 6, 5, 0.085, 0.185, 0.125, -0.155, 1.21, 0, 0xffffff), B_CHEST, P_PACK, C_ACC);
  /* 变体：挎包 + 斜挎带 */
  add(ell(0.5, 5, 4, 0.072, 0.113, 0.110, 0.061, 1.017, 0.161, 0xffffff), B_CHEST, P_BAG, C_ACC);
  add(limb([[0.073, 1.449, -0.136], [0.144, 1.362, -0.097], [0.148, 1.220, 0.061], [0.113, 1.063, 0.153]],
    [0.018, 0.016, 0.018, 0.017], 4, 0xffffff), B_CHEST, P_BAG, C_ACC);
  /* 变体：围巾 */
  add(cyl(0.105, 0.118, 0.075, 8, 0, 1.47, 0, 0xffffff), B_CHEST, P_SCARF, C_ACC);
  add(box(0.055, 0.24, 0.07, 0.055, 1.31, 0.075, 0xffffff), B_CHEST, P_SCARF, C_ACC);
  /* 变体：裙 */
  add(profile([
    [0.771, -0.009, 0, 0.179, 0.208],
    [0.814, -0.012, 0, 0.161, 0.195],
    [0.881, -0.020, 0, 0.139, 0.177],
    [0.946, -0.012, 0, 0.127, 0.169],
    [1.053, 0.000, 0, 0.091, 0.141],
  ], 12, (x,y,z,facing) => x + 0.005 * Math.sin(z * 63) * facing),
  (y,z) => y < 0.86 ? (z > 0 ? B_THIGH_L : B_THIGH_R) + 0.49 * (0.78 + 0.19 * (y - 0.771) / 0.089) : B_PELVIS,
  P_SKIRT, C_BOT);

  return merge(parts);
}

/* ───────────────────────── 着色器 ───────────────────────── */

const PEOPLE_DECL = `
attribute vec3 aVert;       // x: 骨骼编号  y: 变体掩码  z: 配色槽
attribute vec4 aAnim;       // x: 相位初值  y: 踱步半幅 L  z: 角频率 ω  w: 步态 / 待机相位
attribute vec4 aMeta;       // x: 变体位掩码  y: 服装位  z: 体型  w: 脸型
attribute vec4 aCol0;       // 肤色 rgb + 上衣 r
attribute vec4 aCol1;       // 上衣 gb + 下装 rg
attribute vec4 aCol2;       // 下装 b + 鞋 rgb
attribute vec4 aCol3;       // 发色 rgb + 配饰 r
attribute vec4 aCol4;       // 配饰 gb + 配饰2 rg
attribute vec4 aCol5;       // 配饰2 b
uniform float uTime;
uniform vec3 uHeroPos;

const float PI_ = 3.141592653589793;
const float TWO_PI_ = 6.283185307179586;

mat3 pRotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }
mat3 pRotY(float a){ float c = cos(a), s = sin(a); return mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c); }
mat3 pRotZ(float a){ float c = cos(a), s = sin(a); return mat3(c,s,0.0, -s,c,0.0, 0.0,0.0,1.0); }
`;

const PEOPLE_ANIM = `
  /* ── 走位与步态相位 ── */
  float theta = aAnim.x + aAnim.z * uTime;
  float L = aAnim.y;
  float su = sin(theta);
  float amp = abs(su);
  float walkX = 0.0;
  float yaw = 0.0;
  float g = 0.0;

  float thL = 0.0, thR = 0.0;      // 大腿角（向前为正）
  float knL = 0.0, knR = 0.0;      // 膝屈
  float ankL = 0.0, ankR = 0.0;    // 踝角
  float armL = 0.0, armR = 0.0;    // 肩摆
  float elbL = 0.0, elbR = 0.0;    // 肘屈
  float lean = 0.0, twP = 0.0, pelvisTilt = 0.0, twT = 0.0, roll = 0.0;
  float hdYaw = 0.0, hdPitch = 0.0;
  float hipY = ${HIP_Y.toFixed(3)};
  float sway = 0.0;

  if (L > 0.001) {
    /* 走过的距离 → 步态相位：相位随距离推进，脚不打滑 */
    float th = mod(theta, TWO_PI_);
    float hf = floor(th / PI_);
    float dist = L * (4.0 * floor(theta / TWO_PI_) + 2.0 * hf + (1.0 - cos(th - PI_ * hf)));
    g = dist * (TWO_PI_ / ${STRIDE.toFixed(3)}) + PI_ * 0.5 + aAnim.w;
    walkX = L * cos(theta);
    /* 朝向随 sin 的符号翻转，两端平滑转身 */
    float a = smoothstep(0.0, 0.22, amp);
    yaw = PI_ * 0.5 * (1.0 + sign(su) * a);

    float gp = mod(g, TWO_PI_);
    float pL = gp;
    float pR = mod(gp + PI_, TWO_PI_);
    float ampA = 0.15 + 0.85 * amp;          // 越慢摆动幅度越小
    /* 站姿段：大腿角沿正弦线性推进 → 支撑脚在世界里贴地不滑
       摆动段：余弦回摆 → 腿向前甩出（与站姿段在端点处连续） */
    float uL = 1.0 - 2.0 * pL / PI_;
    float uR = 1.0 - 2.0 * pR / PI_;
    thL = (pL <= PI_) ? asin(clamp(0.389 * uL, -1.0, 1.0)) : (-0.40 * cos(pL - PI_));
    thR = (pR <= PI_) ? asin(clamp(0.389 * uR, -1.0, 1.0)) : (-0.40 * cos(pR - PI_));
    float swL = clamp((pL - PI_) / PI_, 0.0, 1.0);
    float swR = clamp((pR - PI_) / PI_, 0.0, 1.0);
    knL = (pL > PI_) ? 0.92 * pow(sin(PI_ * swL), 1.25) * ampA : 0.0;
    knR = (pR > PI_) ? 0.92 * pow(sin(PI_ * swR), 1.25) * ampA : 0.0;
    armL = -0.38 * cos(gp) * ampA;
    armR = 0.38 * cos(gp) * ampA;
    elbL = 0.18 + 0.16 * (0.5 - 0.5 * cos(gp));
    elbR = 0.18 + 0.16 * (0.5 + 0.5 * cos(gp));
    /* 脚掌：站姿时贴地，摆动期勾脚 */
    float dorsL = (pL > PI_) ? 0.30 * sin(PI_ * swL) : 0.0;
    float dorsR = (pR > PI_) ? 0.30 * sin(PI_ * swR) : 0.0;
    ankL = -thL + knL + dorsL;
    ankR = -thR + knR + dorsR;
    lean = 0.075 * ampA;
    twP = 0.10 * cos(gp) * ampA;
    twT = -0.14 * cos(gp) * ampA;
    // 支撑脚一侧承重，骨盆、裤腰和两腿的根部同时移动。
    pelvisTilt = -0.034 * sin(gp) * ampA;
    sway = 0.027 * sin(gp) * ampA;
    roll = 0.029 * sin(gp) * ampA;
    hdYaw = -0.05 * cos(gp) * ampA;
    hdPitch = 0.03 * sin(gp) * ampA;
    /* 髋高由支撑腿决定 → 脚底始终贴地 */
    float pS = (pL <= PI_) ? pL : pR;
    float uS = 1.0 - 2.0 * pS / PI_;   // 支撑腿的相位，必落在 [0, PI]
    float supportSide = pL <= PI_ ? 1.0 : -1.0;
    hipY = ${LEG_REACH.toFixed(3)} * sqrt(max(0.0, 1.0 - 0.1513 * uS * uS)) + ${ANKLE_Y.toFixed(3)}
      + supportSide * 0.10 * sin(pelvisTilt);
  } else {
    /* ── 待机（等待外卖的客人）── */
    float tt = uTime;
    float ip = aAnim.x;
    g = aAnim.w;
    hipY = 0.916 + 0.005 * sin(tt * 1.5 + ip);
    thL = 0.055; thR = -0.045;
    knL = 0.05; knR = 0.03;
    ankL = -thL + knL; ankR = -thR + knR;
    armL = 0.04; armR = 0.02;
    elbL = 0.26; elbR = 0.22;
    lean = 0.02 + 0.01 * sin(tt * 0.4 + ip);
    twP = 0.03 * sin(tt * 0.45 + ip);
    twT = -0.05 * sin(tt * 0.45 + ip);
    roll = 0.022 * sin(tt * 0.31 + ip);
    sway = 0.014 * sin(tt * 0.45 + ip);
    hdYaw = 0.34 * sin(tt * 0.27 + ip * 2.0);
    hdPitch = 0.05 * sin(tt * 0.23 + ip);
    /* 有人整理衣袖，也有人在骑手经过时抬起手打招呼。 */
    float waveClock = fract(tt * 0.11 + ip * 0.41);
    float wave = smoothstep(0.0, 0.08, waveClock) * (1.0 - smoothstep(0.23, 0.43, waveClock));
    float raised = step(0.53, fract(ip * 2.19));
    armR += wave * mix(0.44, 1.47, raised);
    elbR += wave * mix(0.45, 0.51 + 0.13 * sin(tt * 6.7), raised);
  }

  // 经过时短暂转头看骑手。走路的人继续按自己的节奏迈步。
  vec2 feet = instanceMatrix[3].xz + instanceMatrix[0].xz * walkX;
  vec2 rider = uHeroPos.xz - feet;
  float glance = 1.0 - smoothstep(3.7, 9.5, length(rider));
  float orientation = atan(instanceMatrix[0].z, instanceMatrix[0].x) - yaw;
  float facing = atan(rider.y, rider.x);
  float turn = sin(facing - orientation);
  hdYaw -= glance * turn * mix(0.51, 0.35, step(0.001, L));
  hdPitch -= glance * 0.085;

  /* ── 关节枢轴（模型空间，原点在脚底） ── */
  const vec3 P0 = vec3(0.0, 0.92, 0.0);
  const vec3 P1 = vec3(0.0, 1.06, 0.0);
  const vec3 P2 = vec3(0.0, 1.47, 0.0);
  const vec3 P3 = vec3(0.0, 1.42, 0.19);
  const vec3 P4 = vec3(0.0, 1.13, 0.205);
  const vec3 P5 = vec3(0.0, 0.87, 0.215);
  const vec3 P6 = vec3(0.0, 1.42, -0.19);
  const vec3 P7 = vec3(0.0, 1.13, -0.205);
  const vec3 P8 = vec3(0.0, 0.87, -0.215);
  const vec3 P9 = vec3(0.0, 0.92, 0.10);
  const vec3 P10 = vec3(0.0, 0.49, 0.10);
  const vec3 P11 = vec3(0.0, 0.09, 0.10);
  const vec3 P12 = vec3(0.0, 0.92, -0.10);
  const vec3 P13 = vec3(0.0, 0.49, -0.10);
  const vec3 P14 = vec3(0.0, 0.09, -0.10);

  /* ── 正向运动学 ── */
  mat3 M0 = pRotY(twP) * pRotX(pelvisTilt);
  vec3 O0 = vec3(0.0, hipY, sway);
  mat3 M1 = M0 * pRotZ(-lean) * pRotY(twT) * pRotX(roll);
  vec3 O1 = O0 + M0 * (P1 - P0);
  mat3 M2 = M1 * pRotY(hdYaw) * pRotZ(hdPitch);
  vec3 O2 = O1 + M1 * (P2 - P1);
  mat3 M3 = M1 * pRotZ(armL);
  vec3 O3 = O1 + M1 * (P3 - P1);
  mat3 M4 = M3 * pRotZ(elbL);
  vec3 O4 = O3 + M3 * (P4 - P3);
  mat3 M5 = M4;
  vec3 O5 = O4 + M4 * (P5 - P4);
  mat3 M6 = M1 * pRotZ(armR);
  vec3 O6 = O1 + M1 * (P6 - P1);
  mat3 M7 = M6 * pRotZ(elbR);
  vec3 O7 = O6 + M6 * (P7 - P6);
  mat3 M8 = M7;
  vec3 O8 = O7 + M7 * (P8 - P7);
  mat3 M9 = pRotY(twP) * pRotZ(thL);
  vec3 O9 = O0 + M0 * (P9 - P0);
  mat3 M10 = M9 * pRotZ(-knL);
  vec3 O10 = O9 + M9 * (P10 - P9);
  mat3 M11 = M10 * pRotZ(ankL);
  vec3 O11 = O10 + M10 * (P11 - P10);
  mat3 M12 = pRotY(twP) * pRotZ(thR);
  vec3 O12 = O0 + M0 * (P12 - P0);
  mat3 M13 = M12 * pRotZ(-knR);
  vec3 O13 = O12 + M12 * (P13 - P12);
  mat3 M14 = M13 * pRotZ(ankR);
  vec3 O14 = O13 + M13 * (P14 - P13);

  int b = int(aVert.x + 0.5);
  vec3 Pv = P0;
  vec3 Ob = O0;
  mat3 Mb = M0;
  if (b == 1) { Pv = P1; Ob = O1; Mb = M1; }
  else if (b == 2) { Pv = P2; Ob = O2; Mb = M2; }
  else if (b == 3) { Pv = P3; Ob = O3; Mb = M3; }
  else if (b == 4) { Pv = P4; Ob = O4; Mb = M4; }
  else if (b == 5) { Pv = P5; Ob = O5; Mb = M5; }
  else if (b == 6) { Pv = P6; Ob = O6; Mb = M6; }
  else if (b == 7) { Pv = P7; Ob = O7; Mb = M7; }
  else if (b == 8) { Pv = P8; Ob = O8; Mb = M8; }
  else if (b == 9) { Pv = P9; Ob = O9; Mb = M9; }
  else if (b == 10) { Pv = P10; Ob = O10; Mb = M10; }
  else if (b == 11) { Pv = P11; Ob = O11; Mb = M11; }
  else if (b == 12) { Pv = P12; Ob = O12; Mb = M12; }
  else if (b == 13) { Pv = P13; Ob = O13; Mb = M13; }
  else if (b == 14) { Pv = P14; Ob = O14; Mb = M14; }

  /* 正掩码显示配饰，负掩码在穿外套等情况下收起里面的衣层。 */
  float mask = abs(aVert.y);
  float selectedBit = mask < 0.5 ? step(0.0, aVert.y) : mod(floor(aMeta.x / mask), 2.0);
  bool visiblePart = abs(selectedBit - step(0.0, aVert.y)) < 0.5;
  vec3 pp = visiblePart ? position : Pv;
  if (b == 2 && visiblePart) {
    // 头部器官和配饰使用同一比例，五官随人物变化而不会分离。
    float width = 1.0 + (aMeta.w - 0.5) * 0.22;
    pp.z *= width;
    pp.x *= 1.0 + (0.5 - aMeta.w) * 0.12;
    pp.y = Pv.y + (pp.y - Pv.y) * (1.0 + (0.5 - aMeta.w) * 0.075);
  }
  vec3 vPos = Ob + Mb * (pp - Pv);
  float blend = fract(aVert.x) / 0.49;
  if (visiblePart && blend > 0.001) {
    vec3 otherPivot = P0;
    vec3 otherOrigin = O0;
    mat3 otherRotation = M0;
    if (b == 3) {
      if (position.y > 1.35) { otherPivot = P1; otherOrigin = O1; otherRotation = M1; }
      else { otherPivot = P4; otherOrigin = O4; otherRotation = M4; }
    } else if (b == 4) { otherPivot = P3; otherOrigin = O3; otherRotation = M3; }
    else if (b == 6) {
      if (position.y > 1.35) { otherPivot = P1; otherOrigin = O1; otherRotation = M1; }
      else { otherPivot = P7; otherOrigin = O7; otherRotation = M7; }
    } else if (b == 7) { otherPivot = P6; otherOrigin = O6; otherRotation = M6; }
    else if (b == 9 && position.y < 0.68) { otherPivot = P10; otherOrigin = O10; otherRotation = M10; }
    else if (b == 10) { otherPivot = P9; otherOrigin = O9; otherRotation = M9; }
    else if (b == 12 && position.y < 0.68) { otherPivot = P13; otherOrigin = O13; otherRotation = M13; }
    else if (b == 13) { otherPivot = P12; otherOrigin = O12; otherRotation = M12; }
    vPos = mix(vPos, otherOrigin + otherRotation * (pp - otherPivot), blend);
    Mb = (1.0 - blend) * Mb + blend * otherRotation;
  }
  // 未穿戴的衣片全部折叠至同一点，避免跨骨骼衣片留下残余面片。
  if (!visiblePart) vPos = O0;
  float bodyWidth = 0.91 + 0.19 * aMeta.z;
  vPos.z *= mix(bodyWidth, 1.0, smoothstep(1.44, 1.54, visiblePart ? position.y : P0.y));
  mat3 vRot = pRotY(yaw) * Mb;
  vPos = pRotY(yaw) * vPos;
  vPos.x += walkX;
`;

const PEOPLE_COLOR = `
  vec3 cSkin = aCol0.rgb;
  // 降饱和：橙味太重的肤色在特写里像塑料，压一点饱和再补一点冷调
  float skinLum = dot(cSkin, vec3(0.2126, 0.7152, 0.0722));
  cSkin = mix(vec3(skinLum), cSkin, 0.60) * vec3(0.99, 0.985, 0.995);
  vec3 cTop = vec3(aCol0.w, aCol1.x, aCol1.y);
  vec3 cBot = vec3(aCol1.z, aCol1.w, aCol2.x);
  vec3 cShoe = aCol2.yzw;
  vec3 cHair = aCol3.rgb;
  vec3 cAcc = vec3(aCol3.w, aCol4.x, aCol4.y);
  vec3 cAcc2 = vec3(aCol4.z, aCol4.w, aCol5.x);
  float oL = mod(floor(aMeta.y / 2.0), 2.0);
  float oS = mod(floor(aMeta.y / 4.0), 2.0);
  float oP = mod(floor(aMeta.y), 2.0);
  float coat = mod(floor(aMeta.x / 64.0), 2.0);
  vec3 sleeve = mix(cTop, cAcc2, coat);
  vec3 pcol;
  if (aVert.z < 0.5) pcol = cSkin;
  else if (aVert.z < 1.5) pcol = cTop;
  else if (aVert.z < 2.5) pcol = cBot;
  else if (aVert.z < 3.5) pcol = cShoe;
  else if (aVert.z < 4.5) pcol = cHair;
  else if (aVert.z < 5.5) pcol = cAcc;
  else if (aVert.z < 6.5) pcol = vec3(0.042, 0.035, 0.035);
  else if (aVert.z < 7.5) pcol = vec3(0.76, 0.75, 0.72);
  else if (aVert.z < 8.5) pcol = (oL > 0.5 || oS > 0.5 || coat > 0.5) ? sleeve : cSkin;
  else if (aVert.z < 9.5) pcol = (oL > 0.5 || coat > 0.5) ? sleeve : cSkin;
  else if (aVert.z < 10.5) pcol = (oP > 0.5) ? cBot : cSkin;
  else if (aVert.z < 11.5) pcol = cAcc2;
  else if (aVert.z < 12.5) pcol = mix(cSkin, vec3(0.46, 0.19, 0.17), 0.78);
  else if (aVert.z < 13.5) pcol = mix(vec3(0.13, 0.075, 0.035), vec3(0.17, 0.21, 0.14), aMeta.w * aMeta.w);
  else if (aVert.z < 14.5) pcol = cSkin * vec3(0.80, 0.62, 0.57);
  else pcol = cTop * 0.86;
  vPeopleCol = pcol;
`;

/* 顶点 / 片元的公共 varying 与浮雕工具 */
const PEOPLE_VARY = `
varying vec3 vPeopleCol;
varying vec3 vCloth;
varying float vWardrobe;
varying vec4 vWeave;      // x: 上衣织纹  y: 下装织纹  zw: 各自的随机种子
varying vec3 vHairT;
varying vec4 vOutfit;      // x: 长袖  y: 短袖  z: 长裤  w: 外套
`;

/* 片元专用：高度场 → 法线浮雕。用屏幕空间导数把布料褶皱与织纹做成真正的凹凸。
   与树皮的浮雕写法一致：先在屏幕空间求出高度梯度，再按雅可比还原成视空间梯度。 */
const PEOPLE_FRAG_HELPERS = `
vec3 peopleRelief(vec3 n, vec3 vx, vec3 vy, float h, float cov) {
  vec3 gx = cross(vy, n);
  vec3 gy = cross(n, vx);
  float jac = dot(vx, gx);
  vec3 agg = gx * dFdx(h) + gy * dFdy(h);
  float k = 1.0 / max(abs(jac), 1e-4);
  vec3 d = -sign(jac) * agg * k;
  float m = length(d);
  if (m > 0.7) d *= 0.7 / m;              // 限幅到 35°，图案接近一个像素时不会炸开
  return normalize(n + d * cov);
}
`;

/* 布料 / 皮肤 / 头发 / 鞋的全部表面处理 */
const PEOPLE_SURFACE = `
  vec3 p = vCloth;
  float slot = vWardrobe;
  /* 布料坐标：绕身体竖直轴的弧长（米）与高度（米）。
     椭圆修正让正面和侧面的纹样密度一致；角度在正后方断开，读成衣服的后中缝。 */
  float fabU = atan(p.z * 5.0, p.x * 9.0) * 0.155;
  float fabV = p.y;
  float oL = vOutfit.x;
  float oS = vOutfit.y;
  float oP = vOutfit.z;
  float coat = vOutfit.w;

  bool mSkin = slot < 0.5;
  bool mTop = abs(slot - 1.0) < 0.5;
  bool mBot = abs(slot - 2.0) < 0.5;
  bool mShoe = abs(slot - 3.0) < 0.5;
  bool mHair = abs(slot - 4.0) < 0.5;
  bool mDark = abs(slot - 6.0) < 0.5;
  bool mLight = abs(slot - 7.0) < 0.5;
  bool mUarm = abs(slot - 8.0) < 0.5;
  bool mFarm = abs(slot - 9.0) < 0.5;
  bool mLeg = abs(slot - 10.0) < 0.5;
  bool mLip = abs(slot - 12.0) < 0.5;
  bool mIris = abs(slot - 13.0) < 0.5;
  bool mEar = abs(slot - 14.0) < 0.5;
  bool mStitch = abs(slot - 15.0) < 0.5;

  /* 袖子与裤腿共用躯干的配色槽，穿不穿由服装位决定，这里要重新判一次 */
  bool clothTop = mTop || mStitch
    || (mUarm && (oL > 0.5 || oS > 0.5 || coat > 0.5))
    || (mFarm && (oL > 0.5 || coat > 0.5));
  bool clothBot = mBot || (mLeg && oP > 0.5);

  /* 一个像素覆盖多少布料（米）：织纹细过一个像素就淡出，避免摩尔纹 */
  float fpx = length(fwidth(vec2(fabU, fabV)));

  float hFold = 0.0;         // 大褶高度（米）
  float hWeave = 0.0;        // 织纹浮雕（米）
  float weaveTint = 1.0;     // 织纹对反照率的调制
  float foldShade = 1.0;     // 大褶对反照率的明暗
  float clothRough = 0.83;   // 布料粗糙度
  float coverWeave = 0.0;    // 织纹可见度
  float coverFold = 1.0 - smoothstep(0.014, 0.050, fpx);

  if (clothTop) {
    float seed = vWeave.z * 6.2831853;
    /* 斜向长褶 + 腰间堆褶：布不再是块平板 */
    float f1 = sin(fabU * 58.0 + fabV * 24.0 + seed);
    float f2 = sin(fabU * 121.0 - fabV * 47.0 + seed * 2.3);
    float f3 = sin(fabU * 13.0 + fabV * 88.0 + seed * 0.7);
    hFold += (0.0022 * f1 + 0.0009 * f2 + 0.0011 * f3) * (mStitch ? 0.22 : 1.0);
    foldShade = 1.0 + 0.085 * f1 + 0.045 * f2;
    float w = mStitch ? 0.0 : vWeave.x;
    float pitch = 0.012;
    if (w < 0.5) {                 // 针织罗纹
      float rib = cos(fabU * 523.6);
      hWeave += 0.00026 * rib;
      weaveTint = 1.0 + 0.13 * rib;
      clothRough = 0.92;
    } else if (w < 1.5) {          // 斜纹牛仔
      float tw = cos((fabU + fabV) * 897.6);
      hWeave += 0.00014 * tw;
      weaveTint = 1.0 + 0.115 * tw;
      clothRough = 0.84;
    } else if (w < 2.5) {          // 细条纹
      float st = cos(fabU * 698.1);
      hWeave += 0.00008 * st;
      weaveTint = 1.0 + 0.15 * st;
      clothRough = 0.78;
    } else if (w < 3.5) {          // 格子
      float gx = cos(fabU * 349.1);
      float gy = cos(fabV * 349.1);
      float band = max(smoothstep(0.55, 0.95, gx), smoothstep(0.55, 0.95, gy));
      hWeave += 0.00020 * band;
      weaveTint = 1.0 + 0.20 * band;
      clothRough = 0.86;
    } else {                       // 平纹棉
      hWeave += 0.00006 * (cos(fabU * 2416.6) + cos(fabV * 2416.6));
      weaveTint = 1.0 + 0.09 * cos(fabU * 2416.6) * cos(fabV * 2416.6);
      clothRough = 0.90;
    }
    coverWeave = 1.0 - smoothstep(pitch * 0.5, pitch * 1.8, fpx);
  } else if (clothBot) {
    float seed = vWeave.w * 6.2831853;
    /* 裤腿的纵向长褶 */
    float f1 = sin(fabU * 64.0 + fabV * 12.0 + seed);
    float f2 = sin(fabU * 133.0 - fabV * 9.0 + seed * 1.9);
    hFold += 0.0020 * f1 + 0.0008 * f2;
    foldShade = 1.0 + 0.075 * f1 + 0.04 * f2;
    float w = vWeave.y;
    float pitch = 0.006;
    if (w < 0.5) {                 // 牛仔
      float tw = cos((fabU + fabV) * 1047.2);
      hWeave += 0.00013 * tw;
      weaveTint = 1.0 + 0.15 * tw;
      weaveTint += 0.07 * smoothstep(0.2, 0.9, sin(fabU * 18.0 + fabV * 6.0));
      clothRough = 0.86;
    } else if (w < 1.5) {          // 卡其
      float tw = cos((fabU + fabV) * 1396.3);
      hWeave += 0.00010 * tw;
      weaveTint = 1.0 + 0.11 * tw;
      clothRough = 0.80;
    } else {                       // 西裤：细斜纹 + 一道硬裤线
      float tw = cos((fabU + fabV) * 2094.4);
      hWeave += 0.00008 * tw;
      weaveTint = 1.0 + 0.08 * tw;
      clothRough = 0.66;
      float cd = (p.x - 0.068) / 0.017;
      float crease = exp(-cd * cd) * (1.0 - smoothstep(0.030, 0.078, abs(abs(p.z) - 0.098)));
      hFold -= 0.0017 * crease;
      weaveTint -= 0.12 * crease;
    }
    coverWeave = 1.0 - smoothstep(pitch * 0.5, pitch * 1.8, fpx);
  } else if (mHair) {
    /* 发丝：环向的高频沟槽 + 一道大范围的分缝，头发不再是一坨 */
    float ang = atan(p.z, p.x + 0.06);
    float sweep = 0.45 + 0.55 * (sin(ang * 3.1 + 1.2) * 0.5 + 0.5);
    float strand = cos(ang * 46.0 + sin(ang * 2.6) * 1.4 + p.y * 16.0);
    hWeave += 0.0013 * strand * sweep;
    weaveTint = 1.0 + 0.30 * strand;
    clothRough = 0.30;
    // 布料的布料坐标在头顶有奇点，所以这里改用物体空间的像素尺度判断发丝是否还看得清
    coverWeave = 1.0 - smoothstep(0.005, 0.020, length(fwidth(p)));
  }

  /* ── 面部细节 ── */
  float front = smoothstep(-0.008, 0.083, p.x);
  float faceMask = (1.0 - smoothstep(0.18, 0.47, abs(slot))) * smoothstep(1.464, 1.500, p.y);
  vec2 socketOffset = vec2((p.y - 1.588) / 0.017, (abs(p.z) - 0.040) / 0.021);
  vec2 cheekOffset = vec2((p.y - 1.552) / 0.030, (abs(p.z) - 0.060) / 0.028);
  vec2 noseOffset = vec2((p.y - 1.556) / 0.019, p.z / 0.020);
  vec2 nostrilOffset = vec2((p.y - 1.528) / 0.0038, (abs(p.z) - 0.012) / 0.0036);
  float eyeSocket = exp(-dot(socketOffset, socketOffset));
  float cheek = exp(-dot(cheekOffset, cheekOffset));
  float nose = exp(-dot(noseOffset, noseOffset));
  float nostril = exp(-dot(nostrilOffset, nostrilOffset));
  vec3 faceTint = vec3(1.0);
  faceTint.r += cheek * 0.038 + nose * 0.022;     // 颧骨与鼻头微红
  faceTint.gb -= cheek * 0.034;
  faceTint *= 1.0 - eyeSocket * 0.22;             // 眼窝压暗
  faceTint *= 1.0 - nostril * 0.38;               // 鼻孔
  /* 眼球：瞳孔上的一枚高光点 */
  float eyeZone = (1.0 - smoothstep(0.007, 0.014, abs(p.y - 1.5835)))
    * smoothstep(0.055, 0.070, p.x) * (1.0 - smoothstep(0.012, 0.024, abs(abs(p.z) - 0.039)));
  vec2 glintOffset = vec2((p.y - 1.5868) / 0.0034, (abs(p.z) - 0.0352) / 0.0030);
  float glint = exp(-dot(glintOffset, glintOffset)) * eyeZone;

  /* 下摆与袖口：边缘压暗并微微起棱，读出布料的厚度 */
  float hem = (1.0 - smoothstep(0.004, 0.015, abs(p.y - 1.006))) * (mTop ? 1.0 : 0.0);
  float cuff = (1.0 - smoothstep(0.006, 0.019, abs(p.y - 0.867)))
    * ((mUarm || mFarm) && (oL > 0.5 || coat > 0.5) ? 1.0 : 0.0);
  hFold += 0.0015 * hem + 0.0012 * cuff;
  weaveTint *= 1.0 - hem * 0.14 - cuff * 0.10;

  /* 裤兜开口 */
  float pocket = (1.0 - smoothstep(0.0025, 0.008, abs(p.y + abs(p.z) * 0.32 - 0.994)))
    * smoothstep(0.034, 0.065, abs(p.z)) * (1.0 - smoothstep(0.109, 0.145, abs(p.z)))
    * front * (clothBot ? 1.0 : 0.0);

  /* 鞋底是橡胶，比鞋面更哑 */
  float sole = mDark ? (1.0 - smoothstep(0.030, 0.046, p.y)) : 0.0;

  /* ── 反照率合成 ── */
  diffuseColor.rgb *= vPeopleCol * weaveTint * foldShade
    * mix(vec3(1.0), faceTint, faceMask * front)
    * (1.0 - pocket * 0.22);

  /* 鞋头包胶、鞋面分片与鞋带 */
  if (mShoe) {
    float toe = smoothstep(0.100, 0.126, p.x);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.62 + vec3(0.012), toe * 0.80);
    float seam = 1.0 - smoothstep(0.0016, 0.0042, abs(p.x - 0.104 + p.y * 0.10));
    diffuseColor.rgb *= 1.0 - seam * 0.32;
    float laceArea = smoothstep(0.040, 0.055, p.x) * (1.0 - smoothstep(0.098, 0.112, p.x))
      * smoothstep(0.080, 0.096, p.y);
    float lace = 0.0;
    for (int i = 0; i < 2; i++) {
      float ld = (p.x - (0.058 + float(i) * 0.026)) / 0.0040;
      lace = max(lace, exp(-ld * ld));
    }
    lace *= laceArea * (1.0 - smoothstep(0.014, 0.026, abs(abs(p.z) - 0.1015)));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.68, 0.64), lace * 0.75);
  }
`;

function injectPeople(shader, shared, withNormals) {
  shader.uniforms.uTime = shared.uTime;
  shader.uniforms.uHeroPos = shared.uHeroPos;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + PEOPLE_VARY + '\n' + PEOPLE_DECL);
  if (withNormals) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <color_vertex>', PEOPLE_COLOR + `
  vCloth = position;
  vWardrobe = aVert.z;
  vOutfit = vec4(mod(floor(aMeta.y / 2.0), 2.0), mod(floor(aMeta.y / 4.0), 2.0),
    mod(floor(aMeta.y), 2.0), mod(floor(aMeta.x / 64.0), 2.0));
  /* 织纹由这个人的配色哈希出来：省下一个实例属性槽位（顶点属性已经到上限） */
  float wHash = fract(sin(dot(aCol0.rgb + aCol1.rgb * 1.7 + aCol2.rgb * 2.9,
    vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float wHash2 = fract(sin(dot(aCol2.rgb + aCol3.rgb * 3.1,
    vec3(39.3468, 11.135, 83.155))) * 24634.6345);
  vWeave = vec4(floor(wHash * 5.0), floor(wHash2 * 3.0), wHash, wHash2);
  /* 发丝走向：从头顶向下梳，转到视空间后用来做各向异性高光带 */
  vec3 hairFlow = normalize(vec3(position.x * 0.30, -1.0, position.z * 0.30));
  #ifdef USE_INSTANCING
    vHairT = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * hairFlow);
  #else
    vHairT = normalize(mat3(modelViewMatrix) * hairFlow);
  #endif`)
      .replace('#include <beginnormal_vertex>', PEOPLE_ANIM + '\n  vec3 objectNormal = normalize(vRot * normal);')
      .replace('#include <begin_vertex>', 'vec3 transformed = vPos;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PEOPLE_VARY + '\n' + PEOPLE_FRAG_HELPERS)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + PEOPLE_SURFACE)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float rTarget = 0.83;
        if (mSkin || mEar || mLip) rTarget = 0.60;
        else if (mHair) rTarget = 0.34;
        else if (mShoe) rTarget = 0.44;
        else if (mLight || mIris) rTarget = 0.12;
        else if (clothTop) rTarget = clothRough;
        else if (clothBot) rTarget = clothRough;
        rTarget = mix(rTarget, 0.76, sole);
        rTarget = mix(rTarget, 0.10, eyeZone);
        roughnessFactor = rTarget;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        /* 浮雕：褶皱与织纹真的扰动法线，不只是改反照率 */
        vec3 peopleVX = -dFdx(vViewPosition);
        vec3 peopleVY = -dFdy(vViewPosition);
        normal = peopleRelief(normal, peopleVX, peopleVY, hFold, coverFold);
        normal = peopleRelief(normal, peopleVX, peopleVY, hWeave, coverWeave);`)
      .replace('#include <opaque_fragment>', `
        /* 皮肤：次表面散射式的暖色透光与暖色明暗交界 */
        if (mSkin || mEar || mLip) {
          #if NUM_DIR_LIGHTS > 0
          for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
            vec3 L = directionalLights[i].direction;
            float wrap = clamp((dot(normal, L) + 0.45) / 1.45, 0.0, 1.0);
            float back = max(dot(-normal, L), 0.0);
            outgoingLight += diffuseColor.rgb * directionalLights[i].color
              * (back * 0.20 + wrap * wrap * 0.07) * vec3(1.0, 0.40, 0.26);
            float term = 1.0 - clamp(dot(normal, L), 0.0, 1.0);
            outgoingLight += diffuseColor.rgb * directionalLights[i].color
              * term * term * vec3(0.24, 0.13, 0.10) * 0.40;
          }
          #endif
        }
        /* 头发：沿发丝方向的各向异性高光带 */
        if (mHair) {
          vec3 hairV = normalize(vViewPosition);
          #if NUM_DIR_LIGHTS > 0
          for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
            vec3 L = directionalLights[i].direction;
            vec3 H = normalize(L + hairV);
            float tdh = dot(vHairT, H);
            float tdl = dot(vHairT, L);
            float aniso = pow(max(sqrt(max(0.0, 1.0 - tdh * tdh))
              * sqrt(max(0.0, 1.0 - tdl * tdl)), 0.0), 24.0);
            outgoingLight += directionalLights[i].color * aniso
              * mix(vec3(1.0), diffuseColor.rgb, 0.35) * 0.85;
          }
          #endif
        }
        /* 瞳孔上的高光点：亮度跟随场景光照，夜里不会像在发光 */
        float glintLight = dot(reflectedLight.indirectDiffuse + reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722));
        outgoingLight += vec3(1.0, 0.99, 0.96) * glint * 0.85 * smoothstep(0.02, 0.28, glintLight);
        #include <opaque_fragment>`);
  } else {
    shader.vertexShader = shader.vertexShader
      .replace('#include <begin_vertex>', PEOPLE_ANIM + '\n  vec3 transformed = vPos;');
  }
}

/* ───────────────────────── 配色 ───────────────────────── */

// 肤色档位：饱和度整体压低（着色器里还会再降一档），避免橙得像塑料
const SKIN = [0xefd0b6, 0xe2c0a4, 0xcfa886, 0xb28563, 0x8f6446, 0x6f4a31, 0xf4ddc8, 0x5f4130, 0xc29878];
const HAIR = [0x241d1b, 0x3b2a20, 0x5a3c26, 0x7b5636, 0xa88350, 0xc6a870, 0x8b8884, 0x4b302a, 0xd7c39c, 0x6b4b3a];
const TOP = [0xdfd5c3, 0xa9b39b, 0x6f9b93, 0x9d6c84, 0xc98a6a, 0xd8b05b, 0x4e6580, 0xc6b8a0, 0x56565d, 0xd7aba2, 0x7d8c64, 0xa9a39b, 0x6f8790];
const BOT = [0x36455a, 0x3f3f47, 0xb0a488, 0x4f6d85, 0x606c48, 0x2d2d33, 0x6d4559, 0xc6b294, 0x7b7064, 0x8d9384];
const SHOE = [0x2b2b30, 0x6b4a33, 0xe6e1d7, 0x37455c, 0xbe9766, 0x8a4f3d, 0x4a4f45];
const ACC = [0xc96a4a, 0x1d9c92, 0xd9a441, 0x35506b, 0x7a4b63, 0x8a9c5b, 0xb5573f, 0x4d7f74, 0xcf7a4e];

const pick = (arr, rnd) => arr[Math.floor(rnd() * arr.length) % arr.length];

function hexVec(hex) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

/* ───────────────────────── 站位 ───────────────────────── */

const Z_LAND = 4.85;      // 靠山侧步道
const Z_LAND2 = 6.55;     // 靠山侧步道（更靠里，避开花箱）
const Z_SEA = -6.5;       // 海侧步道
const Z_TERRACE = -8.05;  // 海侧平台

/* 踱步区间：L 取 0.645 的整数倍，保证转身处姿态回到中立 */
const WALKERS = [
  { x: 22, z: Z_LAND, L: 6.45, v: 1.15, kid: true },
  { x: 100, z: Z_LAND, L: 7.10, v: 1.00 },
  { x: 166, z: Z_LAND, L: 5.16, v: 1.28 },
  { x: 44, z: Z_LAND2, L: 5.16, v: 0.95 },
  { x: 196, z: Z_LAND2, L: 8.39, v: 1.10 },
  { x: 16, z: Z_SEA, L: 7.74, v: 1.22 },
  { x: 58, z: Z_SEA, L: 4.52, v: 0.95, kid: true },
  { x: 104, z: Z_SEA, L: 9.03, v: 1.15 },
  { x: 148, z: Z_SEA, L: 5.81, v: 1.30 },
  { x: 228, z: Z_TERRACE, L: 6.45, v: 1.00 },
];

/* 等待外卖的客人：站在送达区旁（送达区在靠山侧车道 z = DELIVERY_Z，客人站在人行道上） */
const CUSTOMERS = CUSTOMER_X;

/* ───────────────────────── 装配 ───────────────────────── */

function personFactory(rnd, demographics) {
  const outfitFor = (r) => {
    let o = 0;
    if (r() < 0.62) o |= 1;                       // 长裤
    const sl = r();
    if (sl < 0.45) o |= 2;                        // 长袖
    else if (sl < 0.72) o |= 4;                   // 短袖
    return o;
  };

  return (base) => {
    const skin = hexVec(pick(SKIN, rnd));
    const hair = hexVec(pick(HAIR, rnd));
    const top = hexVec(pick(TOP, rnd));
    const bottom = hexVec(pick(BOT, rnd));
    const shoe = hexVec(pick(SHOE, rnd));
    const acc = hexVec(pick(ACC, rnd));
    const acc2 = hexVec(pick(ACC, rnd));
    let outfit = outfitFor(rnd);
    let mask = 0;
    if (rnd() < 0.26) mask |= P_LONG;
    if (rnd() < 0.16) mask |= P_BUN;
    if (rnd() < 0.18) mask = (mask & ~P_BUN) | P_HAT;
    if (rnd() < 0.22) mask |= P_PACK;
    if (rnd() < 0.18) mask |= P_BAG;
    if (rnd() < 0.16) mask |= P_SCARF;
    if (rnd() < 0.24) mask |= P_JACKET;
    if ((outfit & 1) === 0) {
      outfit &= ~1;
      if (rnd() < 0.65) mask |= P_SKIRT;
    }
    const it = Object.assign({}, base);
    const build = demographics();
    const face = demographics();
    it.meta = [mask, outfit, build, face];
    it.c = [
      [skin[0], skin[1], skin[2], top[0]],
      [top[1], top[2], bottom[0], bottom[1]],
      [bottom[2], shoe[0], shoe[1], shoe[2]],
      [hair[0], hair[1], hair[2], acc[0]],
      [acc[1], acc[2], acc2[0], acc2[1]],
      [acc2[2], 0, 0, 0],
    ];
    return it;
  };

}

// Crossing pedestrians use the same skinned garment mesh, gait and animated
// shadow as the promenade. Their local +X walking path is turned across the road.
export function crossingPeople(shared, capacity) {
  const geometry = buildPersonGeometry();
  const mat = new THREE.MeshStandardMaterial({roughness: 0.83});
  const depth = new THREE.MeshDepthMaterial({depthPacking: THREE.RGBADepthPacking});
  mat.onBeforeCompile = shader => injectPeople(shader, shared, true);
  depth.onBeforeCompile = shader => injectPeople(shader, shared, false);
  mat.customProgramCacheKey = () => 'street-crossing-person';
  depth.customProgramCacheKey = () => 'street-crossing-shadow';
  const mesh = new THREE.InstancedMesh(geometry, mat, capacity);
  mesh.customDepthMaterial = depth;
  const names = ['aAnim','aMeta','aCol0','aCol1','aCol2','aCol3','aCol4','aCol5'];
  const attrs = names.map(name => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4);
    geometry.setAttribute(name,a.setUsage(THREE.DynamicDrawUsage));
    return a;
  });
  const ids = [];
  function write(index, item) {
    if (ids[index] === item.id) return;
    ids[index] = item.id;
    const seed = Math.imul(item.id + 193, 2654435761);
    const look = personFactory(mulberry32(seed),mulberry32(seed ^ 53255))({});
    const vectors = [[item.phase,item.amp/item.s,item.omega,0],look.meta,...look.c];
    attrs.forEach((a,i) => {
      a.setXYZW(index,...vectors[i]);
      a.needsUpdate = true;
    });
  }
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return {mesh,write};
}

export function buildPeople(ctx) {
  const { kit, mats, shared } = ctx;
  const geo = buildPersonGeometry();

  const mat = mats.body.clone();
  mat.roughness = 0.83;
  mat.vertexColors = false;                 // 配色走自定义 varying，省下属性槽位
  mat.onBeforeCompile = (shader) => injectPeople(shader, shared, true);
  mat.customProgramCacheKey = () => 'kit-people';

  const rnd = mulberry32(20261205);
  const demographics = mulberry32(25691);
  const items = [];

  const makePerson = personFactory(rnd, demographics);

  /* 踱步的行人 */
  for (const w of WALKERS) {
    const omega = (Math.PI * w.v) / (2 * w.L);      // 半程平均速度 → 角频率
    const it = makePerson({
      x: w.x,
      z: w.z,
      ry: 0,
      s: w.kid ? 0.63 + rnd() * 0.06 : 0.98 + rnd() * 0.07,
      ground: w.z < -6.8 ? 'terrain' : 'sidewalk',
    });
    it.anim = [rnd() * TAU, w.L, omega, 0];
    items.push(it);
  }

  /* 等待外卖的客人：站在环旁面向马路，待机小动作 */
  for (const x of CUSTOMERS) {
    const it = makePerson({
      x: x + CUSTOMER_DX,
      z: CUSTOMER_Z,
      ry: Math.PI * 0.5 + (rnd() - 0.5) * 0.5,
      s: 0.97 + rnd() * 0.07,
      ground: 'sidewalk',
    });
    it.anim = [rnd() * TAU, 0, 0, rnd() * TAU];
    // 几位近路客人使用固定服装，经过不同街区时仍有可辨认的轮廓。
    if (x === 78) {
      it.meta[0] = (it.meta[0] | P_JACKET) & ~P_HAT;
      it.meta[1] |= 3;
      const [r, g, b] = hexVec(0x6f7865);
      it.c[4][2] = r;
      it.c[4][3] = g;
      it.c[5][0] = b;
    }
    if (x === 110) {
      it.meta[0] = (it.meta[0] | P_BAG | P_LONG) & ~(P_BUN | P_HAT);
      const [r, g, b] = hexVec(0xabb091);
      it.c[0][3] = r;
      it.c[1][0] = g;
      it.c[1][1] = b;
    }
    items.push(it);
  }

  const entry = kit.add('*', geo, mat, items, {
    shadow: true,
    receive: true,
    name: 'people',
    gate: 'pop',
    // CPU 只掌握步行中点，包围球要涵盖顶点着色器里的往返范围与步态。
    boundsPadding: Math.max(...WALKERS.map((walker) => walker.L)) + 1,
    viewRange: 63,
    attrs: {
      aAnim: { size: 4, get: (it) => it.anim },
      aMeta: { size: 4, get: (it) => it.meta },
      aCol0: { size: 4, get: (it) => it.c[0] },
      aCol1: { size: 4, get: (it) => it.c[1] },
      aCol2: { size: 4, get: (it) => it.c[2] },
      aCol3: { size: 4, get: (it) => it.c[3] },
      aCol4: { size: 4, get: (it) => it.c[4] },
      aCol5: { size: 4, get: (it) => it.c[5] },
    },
  });

  /* 阴影必须跟随动画：给深度材质同一套顶点动画 */
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (shader) => injectPeople(shader, shared, false);
  depth.customProgramCacheKey = () => 'kit-people-depth';
  for (const m of entry.meshes) m.customDepthMaterial = depth;

  return entry;
}
