// 山谷布景（Stage 4 · 黄金时刻）：石灰岩断崖、稀疏松柏、石砌梯田挡墙，
// 海侧的溪流与卵石滩、干草草甸、跨河石拱桥、巨石拱门、孤立石柱与山崖小教堂。
//
// 坐标是"槽位内坐标"：x ∈ [0, 240)，z 就是世界 z，y 向上。
//   车道 |z| < 4.5；路面走廊 |z| < 4.6 在 y < 8 m 内必须净空（本布景没有跨路构筑物，
//   巨石拱门立在 z ≈ 12.4 的坡上，开口朝路，骑行时依次掠过）。
//   靠山侧 z > 6.8 是上坡地形（约 5% 起坡，槽位后半段还有一道 7 m 缓坡），
//   物件用 ground:'terrain' 跟随地形，落在坡上的东西一律自带向下的基座。
//   海侧 z = -6.9 是 0.98 m 高的海堤；z ∈ [-13.2, -6.9] 是海滨平台（4 家餐厅在这条带上）。
//   地形过了 z ≈ -16 就落到视线以下：溪流水面（z ≈ -15.2，宽 2.6 m）在全景骑行视角
//   （相机高 2.9 m、偏山侧）下能越过海堤看到一条反光水带；在第一人称（相机高 1.9 m）下
//   则被 0.98 m 的海堤完全挡住，只能靠两岸 1.6–2.4 m 的高芦苇越堤露头。
//   卵石滩在 -14.2 / -17.0，草甸在 -19.6（越堤只露围栏、草卷与野花的高杆部分）。
//
// 预算：本文件 6 次 kit.add（placeRestaurants 内部另有 6 次），合计 12 次。
//   1 cliff   连续岩脊：层理崖面 + 崖顶巨石 + 崖后山岩 + 碎石坡 + 梯田挡墙 + 松柏  popB
//   2 water   沿路的溪流水面                                                     pop
//   3 bank    河岸卵石滩 + 芦苇                                                  pop
//   4 meadow  干草草甸 + 木牧场围栏 + 野花                                       pop
//   5 bridge  跨河石拱桥                                                         pop
//   6 arch    巨石拱门 + 孤立石柱 + 山崖小教堂                                    popB
import * as THREE from 'three';
import { mulberry32, TAU } from '../../../core/math.js';
import { terrainHeight } from '../../layout.js';
import { merge, box, cyl, ico, oct, jitter, paint, surfaceFinish } from '../kitlib.js';
import { placeRestaurants } from './restaurants.js';
import { wallPanels, pitchedRoof, facadeEnsure, facadeTag, facadeSurface } from '../buildings.js';
import { attachBotany, foliageDepth, pineTree } from '../botany.js';
import { archSpandrel, archedPanel, stoneArch } from '../masonry.js';

/* ───────────────────────── 黄金时刻配色 ───────────────────────── */
const V = {
  rock: 0x8f8878,
  rockLight: 0xada593,
  rockDark: 0x5d574d,
  rockWarm: 0x9c8d72,
  scree: 0x847c6e,
  stone: 0x8f8878,
  stoneDark: 0x645d52,
  stoneLight: 0xa79e8c,
  chapel: 0xcfc2a5,
  chapelTrim: 0xac9c80,
  roof: 0xa0402c,
  roofDark: 0x762d20,
  grass: 0xc0a459,
  grassLight: 0xd9bf7a,
  grassDry: 0xa98c4d,
  reed: 0x9d8b52,
  straw: 0xcdb071,
  strawDark: 0xac8f4f,
  wood: 0x8a6a45,
  woodDark: 0x6c5236,
  woodLight: 0xa2814f,
  waterDeep: 0x1d4551,
  waterShallow: 0x3c7a7c,
  flowerWarm: 0xf2704a,
  flowerGold: 0xf0cf6a,
  flowerPale: 0xf3e7e0,
};

/* 关键布局常量（槽位内坐标） */
const CLIFF_Z = 22.0;        // 崖面所在的 z（地形在这里约 0.9 m，崖体再往上堆 11 m）
const CLIFF_XS = [18, 58, 98, 138, 178, 218];  // 岩脊分段（每段 42 m，首尾相接）
const CLIFF_W = 1.4;          // 岩脊沿 x 的拉伸（几何体 30 m 宽 → 实际 42 m）
const STREAM_Z = -15.2;       // 溪流中心（越过海堤与露台后缘，正好在视线可及处）
const STREAM_W = 2.6;         // 溪流宽
const STREAM_STEP = 0.95;     // 溪流分段长度（短段拼合，接缝落差最小）
const STREAM_END = 110;       // 溪流在坡顶前收尾
const BANK_IN = -14.2;        // 内岸（紧贴水面，芦苇从水里长出来）
const BANK_OUT = -17.0;       // 外岸卵石滩
const MEADOW_Z = -19.6;       // 草甸中心
const BRIDGE_X = [22, 78];    // 跨河石拱桥
const FLAT_END = 112;         // 槽位前半段是平地（后半段有 7 m 缓坡）
const X_PROXY = 80;           // 槽位世界 x ≡ 80 (mod 240)，用来估计沙坡的横剖面
const MONO_Z = 12.4;           // 巨石拱门那一批的 z（实例原点），农庄按它算相对标高
const FARM_WORLD_X = -79;       // 农庄的世界 x 基准（与巨石拱门同一段地形）
const MONO_WORLD_X = -72;       // 巨石拱门的世界 x 基准

/* ───────────────────────── 立面材质类别 ─────────────────────────
 * 山谷的构件颜色不在通用调色板里（石灰岩、抹灰农舍、陶瓦、木构各有各的色），
 * 这里按色值给出立面材质类别：切石与砌体走"砌块缝隙"，陶瓦走"瓦垄"，
 * 木构走"板条"，彩窗走"玻璃"，自然岩体保持素面（岩体不该有砌缝）。 */

const F_RAW = ['plain', 0.94, 0.0];        // 自然岩体 / 草垛：不吃墙面纹理
const F_STONE = ['stone', 0.86, 0.78];     // 干砌石与毛石墙
const F_PLASTER = ['plaster', 0.93, 0.95]; // 农舍抹灰墙
const F_WOOD = ['wood', 0.76, 0.45];       // 木构架与板门
const F_TILE = ['tile', 0.66, 0.45];       // 陶瓦坡顶
const F_GLASS = ['glass', 0.16, 0.12];     // 窗玻璃

/** 给几何体打立面标签 */
function ftag(g, spec) {
  return facadeTag(g, spec[0], spec[1], spec[2]);
}

/** 按色值映射给单个几何体打标签 */
function tagWith(g, map) {
  return facadeEnsure([g], null, 0.85, 0.4, map)[0];
}

/** 农庄构件的色值映射：切石、抹灰、木构、玻璃 */
const FARM_FACADE = {
  0x8f8878: F_STONE, 0x645d52: F_STONE, 0xa79e8c: F_STONE, 0x9c8d72: F_STONE, 0xa2957c: F_STONE,
  0xd6c49f: F_PLASTER,
  0x8a6a45: F_WOOD, 0x6c5236: F_WOOD, 0xa2814f: F_WOOD, 0x7d5f3f: F_WOOD, 0x96754c: F_WOOD,
  0x39434a: F_GLASS,
  0xa0402c: F_TILE, 0x762d20: F_TILE,
  0xcdb071: F_RAW, 0xac8f4f: F_RAW,
  0x2a2d33: F_RAW, 0xf6c274: F_RAW, 0x55504a: F_RAW, 0x4c4a44: F_RAW, 0x3a3229: F_RAW,
  0x8d9096: F_RAW, 0x6e7176: F_RAW,
};

/** 小教堂构件的色值映射：石墙、瓦顶、彩窗 */
const CHAPEL_FACADE = {
  0xcfc2a5: F_STONE, 0x645d52: F_STONE, 0xa79e8c: F_STONE,
  0xc2ad8b: F_STONE, 0xdad0b4: F_STONE, 0xa89577: F_STONE, 0xbba88c: F_STONE, 0xe2d0a9: F_STONE,
  0x762d20: F_TILE, 0x95604b: F_TILE, 0xa66d55: F_TILE,
  0x59676b: F_GLASS, 0x694d38: F_GLASS,
  0x564633: F_RAW, 0x594835: F_RAW, 0x675c4e: F_RAW,
};

/* ───────────────────────── 小工具 ───────────────────────── */

/** 一根弯曲的草叶（沿 +x 展开，根部在原点） */
function blade(rnd, len, hex, width = 0.03) {
  const steps = 3;
  const w = width * (0.8 + rnd() * 0.5);
  const bend = 0.16 + rnd() * 0.34;
  const pos = [];
  const idx = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const hw = w * (1 - t * 0.9);
    const off = bend * t * t;
    pos.push(off - hw, t * len, 0, off + hw, t * len, 0);
  }
  for (let s = 0; s < steps; s++) {
    const a = s * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((steps + 1) * 4), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const c = new THREE.Color(hex);
  const col = new Float32Array(pos.length);
  for (let i = 0; i < col.length; i += 3) {
    col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** 干草丛：几根向外弯的草叶 */
function tuft(rnd, hexes, n = 6, len = 0.72) {
  const parts = [];
  for (let i = 0; i < n; i++) {
    const a = rnd() * TAU;
    const g = blade(rnd, len * (0.6 + rnd() * 0.8), hexes[i % hexes.length]);
    g.rotateY(a);
    g.translate((rnd() - 0.5) * 0.18, 0, (rnd() - 0.5) * 0.18);
    parts.push(g);
  }
  return merge(parts);
}

/** 芦苇：细长叶片 + 穗头 */
function reed(rnd) {
  const parts = [];
  const n = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < n; i++) {
    const a = rnd() * TAU;
    const len = 0.95 + rnd() * 0.7;
    const g = blade(rnd, len, i % 2 ? V.reed : V.grass, 0.054);
    g.rotateY(a);
    g.rotateZ(-0.12 - rnd() * 0.12);
    g.translate((rnd() - 0.5) * 0.20, -0.14, (rnd() - 0.5) * 0.20);
    parts.push(g);
  }
  const stalk = 1.10 + rnd() * 0.2;
  parts.push(cyl(0.016, 0.028, stalk + 0.20, 4, 0, stalk * 0.5 - 0.1, 0, V.reed));
  parts.push(cyl(0.048, 0.036, 0.31, 5, 0, stalk + 0.07, 0, V.strawDark));
  return merge(parts);
}

/** 圆钝巨石：大块、有体积的岩体（阶数 1 → 80 面） */
function boulder(rnd, r, hex, seed) {
  const g = jitter(ico(r, 1, 0, 0, 0, hex), r * 0.24, seed);
  g.scale(0.9 + rnd() * 0.4, 0.62 + rnd() * 0.5, 0.85 + rnd() * 0.4);
  return g;
}

/** 棱角岩块：低面数多面体（阶数 0 → 20 面） */
function rock(rnd, r, hex, seed) {
  const g = jitter(ico(r, 0, 0, 0, 0, hex), r * 0.3, seed);
  g.scale(0.85 + rnd() * 0.5, 0.6 + rnd() * 0.55, 0.8 + rnd() * 0.45);
  return g;
}

/** 层理岩块：长条状、轻微起伏，保留"横向岩层"的感觉（不能看出是方块） */
function pebble(rnd, r, hex) {
  const g = jitter(ico(r, 0, 0, 0, 0, hex), r * 0.26, (rnd() * 9000) | 0);
  g.scale(1 + rnd() * 0.4, 0.6 + rnd() * 0.3, 0.9 + rnd() * 0.35);
  return g;
}

/** 干砌石墙：几层碎石块 + 压顶，基脚深埋进坡里 */
function dryWall(rnd, len = 5, height = 1.15, hexes = [V.stone, V.stoneDark, V.stoneLight]) {
  const parts = [];
  const courses = 3;
  for (let c = 0; c < courses; c++) {
    const y = 0.14 + c * (height / courses);
    const inset = c * 0.06;
    let x = -len / 2;
    while (x < len / 2 - 0.2) {
      const w = 0.5 + rnd() * 0.6;
      const hh = (height / courses) * (0.82 + rnd() * 0.22);
      const g = box(w, hh, 0.66 - inset * 2, x + w / 2, y, (rnd() - 0.5) * 0.05, hexes[(rnd() * hexes.length) | 0]);
      g.rotateY((rnd() - 0.5) * 0.16);
      parts.push(g);
      x += w * (0.94 + rnd() * 0.12);
    }
  }
  // 压顶石
  let x = -len / 2;
  while (x < len / 2 - 0.25) {
    const w = 0.55 + rnd() * 0.55;
    const g = box(w, 0.16, 0.8, x + w / 2, height + 0.08, 0, hexes[hexes.length - 1]);
    g.rotateY((rnd() - 0.5) * 0.12);
    parts.push(g);
    x += w * (0.95 + rnd() * 0.1);
  }
  // 埋进坡里的基脚
  parts.push(box(len + 0.2, 2.2, 0.9, 0, -1.1, 0, V.stoneDark));
  return merge(parts);
}

/* ───────────────────────── 1. 连续岩脊（崖面） ───────────────────────── */

/** 相对地面高度：地形在 z 方向相对 CLIFF_Z 的落差（用于把山岩放到坡上） */
function relGround(lz) {
  const g0 = terrainHeight(X_PROXY, CLIFF_Z);
  return terrainHeight(X_PROXY, CLIFF_Z + lz) - g0;
}

// 石灰岩各层共用边界，突出岩层的折皱与斜向断缝。
function limestoneFace(rnd, half) {
  const cols = 31;
  const heights = [-5.7, -2.4, -0.8, 0.45, 0.70, 2.0, 3.05, 3.27, 4.2, 5.38, 5.59, 6.64, 8.18, 8.42, 9.62, 10.62];
  const shelves = [0.2, 0.1, -0.40, -0.54, 0.06, -0.08, -0.28, 0.36, 0.25, 0.32, 1.01, 0.79, 0.97, 1.55, 1.52, 3.70];
  const palette = [0x928470, 0x978b79, 0xb1a18a, 0x594f46, 0xa89b86, 0x948876, 0x645c51,
    0xa79a82, 0xaea28d, 0x736858, 0x99917f, 0xab9e85, 0x6a6150, 0xa99d88, 0x8c806b, 0x837960];
  const points = [];
  const colors = [];
  const breaklines = Array.from({ length: cols }, (_, i) => {
    const x = (i / (cols - 1) * 2 - 1) * half;
    return x + (i > 0 && i < cols - 1 ? (rnd() - 0.5) * 0.63 : 0);
  });
  for (let layer = 0; layer < heights.length; layer++) {
    const tint = new THREE.Color(palette[layer]);
    const u = layer / (heights.length - 1);
    for (let j = 0; j < cols; j++) {
      const x = breaklines[j];
      const fold = Math.sin(x * 0.29 + u * 0.9) * 1.03 + Math.sin(x * 0.49 - u * 1.3) * 0.55;
      const fault = Math.pow(Math.max(0, Math.cos((x + u * 3.2) * 0.83)), 7);
      const peak = 0.60 * Math.sin(x * 0.62) + Math.sin(x * 0.18 + 1) * 0.74;
      points.push(x + Math.sin(x * 0.91) * u * 0.62,
        heights[layer] + fold + x * 0.044 + peak * u * u * u,
        shelves[layer] + fault * 1.38 + 0.55 * Math.sin(x * 0.56 - u * 1.2) + 0.37 * Math.sin(x * 0.22 + u) + rnd() * 0.13);
      const tintFactor = 0.96 + rnd() * 0.20 - fault * 0.28;
      colors.push(tint.r * tintFactor, tint.g * tintFactor, tint.b * tintFactor);
    }
  }
  for (let i = 0; i < cols; i++) {
    const base = ((heights.length - 1) * cols + i) * 3;
    points.push(points[base], points[base + 1] - 2.5, 8.2);
    colors.push(0.20, 0.18, 0.13);
  }
  const indices = [];
  for (let a = 0; a < heights.length; a++) {
    for (let j = 0; j < cols - 1; j++) {
      const id = a * cols + j;
      indices.push(id, id + cols, id + 1, id + 1, id + cols, id + cols + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  const faceted = geo.toNonIndexed();
  faceted.computeVertexNormals();
  return faceted;
}

function cliffSegmentGeometry(rnd) {
  const parts = [];
  const tones = [V.rock, V.rockWarm, V.rockLight, V.rockDark];
  const HALF = 15;
  parts.push(limestoneFace(rnd, HALF + 0.55));

  for (let i = 0; i < 5; i++) {
    const g = boulder(rnd, 1.4 + rnd() * 1.15, tones[i % tones.length], 3000 + i * 29);
    g.scale(1.65, 0.71 + rnd() * 0.35, 1.1);
    g.translate(-HALF + (i + 0.5) * HALF * 2 / 5, 9.05 + rnd() * 1.85, 3.7 + rnd() * 2.3);
    parts.push(g);
  }

  /* 崖后更高的山岩：托住崖顶，也让剪影往山里去 */
  for (let i = 0; i < 6; i++) {
    const lz = 7.5 + rnd() * 6.5;
    const g = boulder(rnd, 2.0 + rnd() * 1.6, tones[(i + 2) % tones.length], 4000 + i * 31);
    g.scale(1.45, 1.0 + rnd() * 0.5, 1.1);
    g.translate(-HALF + 2.0 + rnd() * (HALF * 2 - 4.0), relGround(lz) + 1.4 + rnd() * 2.2, lz);
    parts.push(g);
  }

  /* 崖脚碎石坡 */
  for (let i = 0; i < 26; i++) {
    const r = 0.18 + rnd() * 0.5;
    const lz = -5.6 + rnd() * 6.0;
    const g = rock(rnd, r, i % 3 ? V.scree : V.rockDark, 5000 + i * 17);
    g.translate((rnd() - 0.5) * HALF * 2, relGround(lz) + r * 0.25 - 0.3 - rnd() * 0.3, lz);
    parts.push(g);
  }

  /* 崖前的干砌梯田挡墙 */
  const wall = dryWall(rnd, 8.0, 1.25);
  wall.translate(-4.6, relGround(-4.2) - 0.55, -4.2);
  parts.push(wall);
  const wall2 = dryWall(rnd, 6.0, 1.05, [V.rock, V.stoneDark, V.rockWarm]);
  wall2.translate(6.2, relGround(-6.0) - 0.35, -6.0);
  parts.push(wall2);
  for (let i = 0; i < 5; i++) {
    const r = 0.22 + rnd() * 0.32;
    const lz = -6.6 - rnd() * 1.4;
    const g = rock(rnd, r, V.stoneDark, 5500 + i * 23);
    g.translate((rnd() - 0.5) * 6.0, relGround(lz) + r * 0.3 - 0.28, lz);
    parts.push(g);
  }

  /* 崖顶的两棵松柏（稀疏，不成林） */
  const p1 = pineTree(rnd, { h: 5.2 + rnd() * 1.6, spread: 1.21 });
  p1.translate(-3.0 + rnd() * 1.4, 8.6, 3.0 + rnd() * 1.6);
  parts.push(p1);
  const p2 = pineTree(rnd, { h: 4.0 + rnd() * 1.6, spread: 1.08 });
  p2.translate(3.4 + rnd() * 1.6, 8.0, 4.0 + rnd() * 1.8);
  parts.push(p2);

  /* 墙根的干草 */
  const t1 = tuft(rnd, [V.grass, V.grassDry, V.grassLight], 6, 0.62);
  t1.translate(-4.0, relGround(-5.0) - 0.1, -5.0);
  parts.push(t1);
  const t2 = tuft(rnd, [V.grass, V.grassDry], 5, 0.52);
  t2.translate(5.2, relGround(-6.6) - 0.1, -6.6);
  parts.push(t2);

  return merge(parts);
}

/* ───────────────────────── 2. 溪流水面 ───────────────────────── */

/**
 * 一段溪流：横跨河床的水面（沿 x 延伸，z 从 -STREAM_W/2 到 +STREAM_W/2）。
 * 做成有厚度的水板：分段拼合时接缝被侧壁与端面挡住；
 * 横向的坡度由每段的 rx 修正（沙坡是斜的，水要跟着斜）。
 * 注意绕序：水面三角形必须朝上、侧壁必须朝外，否则单面材质下整条溪流会被背面剔除。
 */
function streamSegmentGeometry(len) {
  const SEG = 3;
  const pos = [];
  const col = [];
  const uv = [];
  const idx = [];
  const cDeep = new THREE.Color(V.waterDeep);
  const cShallow = new THREE.Color(V.waterShallow);
  const c = new THREE.Color();
  const push = (x, y, z, cc) => {
    pos.push(x, y, z);
    col.push(cc.r, cc.g, cc.b);
    uv.push(x * 0.5 + 0.5, (z + 2) * 0.5);
  };
  // 水面：三列顶点，两岸浅、中间深；三角形一律朝上（绕序反了会被背面剔除）
  const COLS = 3;
  for (let i = 0; i <= SEG; i++) {
    const t = i / SEG;
    const x = -len / 2 + t * len;
    for (let j = 0; j < COLS; j++) {
      const z = -STREAM_W / 2 + (j / (COLS - 1)) * STREAM_W;
      c.copy(cShallow).lerp(cDeep, j === 1 ? 1 : 0);
      push(x, 0, z, c);
    }
  }
  for (let i = 0; i < SEG; i++) {
    for (let j = 0; j < COLS - 1; j++) {
      const a = i * COLS + j;
      const b = a + COLS;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  // 两侧板壁：把水面做成厚板，接缝处不会露出破面
  for (const z of [-STREAM_W / 2, STREAM_W / 2]) {
    const base = pos.length / 3;
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG;
      const x = -len / 2 + t * len;
      push(x, 0, z, cShallow);
      push(x, -1.1, z, cDeep);
    }
    for (let i = 0; i < SEG; i++) {
      const a = base + i * 2;
      // 侧壁法线朝外（z < 0 的一侧朝 -z，另一侧朝 +z）
      if (z < 0) idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
      else idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  // 两端封口：分段之间的落差由它挡住
  for (const sx of [-1, 1]) {
    const base = pos.length / 3;
    const x = (sx * len) / 2;
    push(x, 0, -STREAM_W / 2, cShallow);
    push(x, 0, STREAM_W / 2, cShallow);
    push(x, -1.1, STREAM_W / 2, cDeep);
    push(x, -1.1, -STREAM_W / 2, cDeep);
    if (sx > 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 水色用河床顶点色保留深浅，细纹跨越短段接缝。 */
function waterMaterial(shared) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.39,
    metalness: 0,
    envMapIntensity: 0.33,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStreamSky=shared.uSkyHorizon;
    shader.uniforms.uStreamSun=shared.uSunDir;
    shader.uniforms.uTime = shared.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vStream;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vStream = (instanceMatrix * vec4(position, 1.0)).xyz;
        float phase = vStream.x * 5.0 + vStream.z * 2.4 - uTime * 1.8;
        transformed.y += sin(phase) * 0.008 * max(normal.y, 0.0);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec3 uStreamSky,uStreamSun;\nvarying vec3 vStream;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float stretch = vStream.z * 16.0 + vStream.x * 2.2 - uTime * 2.0;
        float current = vStream.x * 5.0 - vStream.z * 3.0 - uTime * 3.1;
        vec3 ripple = vec3(0.036 * sin(stretch), 0.0, 0.064 * cos(current));
        float detail = 1.0 - smoothstep(0.34, 1.48, max(fwidth(stretch), fwidth(current)));
        normal = normalize(normal + mat3(viewMatrix) * ripple * detail);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float streak = pow(max(0.0, sin(stretch + sin(current) * 0.75)), 8.0) * detail;
        vec3 reflected=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
        float skyRim=pow(1.-max(0.,dot(normalize(vViewPosition),normal)),3.);
        float sunlight=pow(max(0.,dot(reflected,uStreamSun)),68.);
        totalEmissiveRadiance+=uStreamSky*(.05+.27*skyRim)+vec3(1.,.65,.32)*sunlight*(.24+.76*streak);
        totalEmissiveRadiance+=vec3(.010,.033,.030)*(1.+streak);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // 低角度直射光压缩到细碎高光，保住浅溪的青绿色。
        vec3 glint = reflectedLight.directSpecular;
        float peak = max(glint.r, max(glint.g, glint.b));
        reflectedLight.directSpecular = glint * 0.24 / (0.48 + peak);
        reflectedLight.indirectSpecular *= 0.57;`);
  };
  mat.customProgramCacheKey = () => 'valley-water';
  return mat;
}

/** 沙坡在 z 方向的横坡（用来把水面摆平） */
function crossSlope(localX, z) {
  const e = 0.7;
  const x = localX + X_PROXY;
  return (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
}

/* ───────────────────────── 3. 河岸卵石滩 ───────────────────────── */

/**
 * 溪岸：卵石 + 巨石 + 高芦苇。
 * 海堤高 0.98 m，第一人称视线在 z ≈ -21 之前就被挡住，水面本身看不见；
 * 1.6–2.4 m 的芦苇丛能越堤露头，是第一人称下溪流唯一的标记
 * （全景骑行视角下水面本身也看得见，芦苇只是点缀）。
 */
function bankGeometry(rnd) {
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const r = 0.13 + rnd() * 0.26;
    const g = pebble(rnd, r, i % 3 ? V.scree : V.stoneLight);
    g.translate((rnd() - 0.5) * 5.4, r * 0.4 - 0.16, (rnd() - 0.5) * 2.6);
    parts.push(g);
  }
  for (let i = 0; i < 2; i++) {
    const r = 0.42 + rnd() * 0.3;
    const g = boulder(rnd, r, V.stone, 7000 + i * 31);
    g.translate((rnd() - 0.5) * 4.2, r * 0.4 - 0.26, (rnd() - 0.5) * 2.2);
    parts.push(g);
  }
  for (let i = 0; i < 6; i++) {
    const g = reed(rnd);
    g.scale(1, 1.4 + rnd() * 0.55, 1);
    g.translate((rnd() - 0.5) * 6.0, 0, (rnd() - 0.5) * 2.4);
    parts.push(g);
  }
  for (let i = 0; i < 2; i++) {
    const t = tuft(rnd, [V.grass, V.grassDry], 5, 0.6);
    t.translate((rnd() - 0.5) * 4.4, 0, (rnd() - 0.5) * 2.0);
    parts.push(t);
  }
  return merge(parts);
}

/* ───────────────────────── 4. 草甸：干草卷 + 木牧场围栏 + 野花 ───────────────────────── */

function meadowGeometry(rnd) {
  const parts = [];
  // 木栅栏：三根立柱 + 两道横杆（柱脚埋进坡里）
  for (let i = 0; i < 3; i++) {
    const px = -1.8 + i * 1.8;
    const post = box(0.13, 2.6, 0.13, px, 0.6, 0, i === 1 ? V.wood : V.woodDark);
    post.rotateZ((rnd() - 0.5) * 0.05);
    parts.push(post);
  }
  for (const ry of [0.85, 0.46]) {
    const rail = box(3.7, 0.1, 0.07, 0, ry, 0, V.woodLight);
    rail.rotateZ((rnd() - 0.5) * 0.02);
    parts.push(rail);
  }
  // 干草卷
  const bale = cyl(0.72, 0.72, 1.5, 12, 0, 0, 0, V.straw);
  bale.rotateZ(Math.PI / 2);
  bale.translate(1.4, 0.66, 1.9);
  parts.push(bale);
  const band = cyl(0.74, 0.74, 0.1, 12, 0, 0, 0, V.strawDark);
  band.rotateZ(Math.PI / 2);
  band.translate(1.4, 0.66, 1.9);
  parts.push(band);
  const bale2 = cyl(0.68, 0.68, 1.4, 12, 0, 0, 0, V.straw);
  bale2.rotateZ(Math.PI / 2);
  bale2.rotateY(0.24);
  bale2.translate(-1.2, 0.62, 2.4);
  parts.push(bale2);
  // 斜靠着的第三个草卷（草垛做成锥体会读成交通锥，改用横倒的草卷）
  const bale3 = cyl(0.6, 0.6, 1.3, 12, 0, 0, 0, V.straw);
  bale3.rotateZ(Math.PI / 2);
  bale3.rotateY(-0.5);
  bale3.translate(3.1, 0.56, 0.9);
  parts.push(bale3);
  const band3 = cyl(0.62, 0.62, 0.1, 12, 0, 0, 0, V.strawDark);
  band3.rotateZ(Math.PI / 2);
  band3.rotateY(-0.5);
  band3.translate(3.1, 0.56, 0.9);
  parts.push(band3);
  // 草与野花
  for (let i = 0; i < 6; i++) {
    const t = tuft(rnd, [V.grass, V.grassLight, V.grassDry], 6, 0.68);
    t.translate((rnd() - 0.5) * 4.6, 0, 0.5 + rnd() * 2.6);
    parts.push(t);
  }
  const tints = [V.flowerWarm, V.flowerGold, V.flowerPale];
  for (let i = 0; i < 5; i++) {
    const fx = (rnd() - 0.5) * 4.2;
    const fz = 0.6 + rnd() * 2.4;
    const fh = 0.3 + rnd() * 0.22;
    parts.push(cyl(0.014, 0.018, fh, 4, fx, fh / 2, fz, V.grassDry));
    parts.push(oct(0.055, fx, fh + 0.03, fz, tints[i % tints.length]));
  }
  return merge(parts);
}

/* ───────────────────────── 5. 跨河石拱桥 ───────────────────────── */

function bridgeGeometry(rnd) {
  const parts = [];
  const SPAN = 1.6;         // 拱半径（跨河方向）
  const SPRING = 0.4;       // 起拱高
  const RISE = 1.1;
  const R = (SPAN * SPAN + RISE * RISE) / (2 * RISE);
  const YC = SPRING + RISE - R;
  const CROWN = YC + R;     // 拱顶
  // 拱券：沿半圆排列的拱石
  const N = 9;
  for (let i = 0; i < N; i++) {
    const am = Math.PI * ((i + 0.5) / N);
    const zz = -Math.cos(am) * R;
    const yy = YC + Math.sin(am) * R;
    const g = box(1.9, 0.36, 0.4, 0, yy, zz, i % 2 ? V.stone : V.stoneDark);
    g.rotateX(Math.PI - am);
    parts.push(g);
  }
  // 两侧桥台
  for (const s of [-1, 1]) {
    parts.push(box(2.1, 2.8, 1.0, 0, 0.3, s * (SPAN + 0.45), V.stone));
    parts.push(box(2.3, 0.2, 1.2, 0, 1.74, s * (SPAN + 0.45), V.stoneLight));
  }
  // 桥面（高于拱顶）
  const deckY = CROWN + 0.28;
  parts.push(box(2.15, 0.24, 4.6, 0, deckY, 0, V.stoneLight));
  parts.push(box(1.85, 0.14, 4.3, 0, deckY + 0.17, 0, V.stone));
  // 栏墙
  for (const s of [-1, 1]) {
    parts.push(box(0.24, 0.44, 4.3, s * 0.96, deckY + 0.44, 0, V.stone));
    parts.push(box(0.32, 0.1, 4.5, s * 0.96, deckY + 0.7, 0, V.stoneLight));
  }
  // 两端踏步：从桥面降到河滩
  for (const s of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      parts.push(box(1.95, 0.2, 0.46, 0, deckY - 0.3 - i * 0.42, s * (2.5 + i * 0.48), V.stoneDark));
    }
  }
  // 桥头碎石与草
  for (let i = 0; i < 6; i++) {
    const r = 0.13 + rnd() * 0.2;
    const g = rock(rnd, r, V.scree, 9100 + i * 19);
    g.translate((rnd() - 0.5) * 2.8, r * 0.3, (rnd() > 0.5 ? 1 : -1) * (2.7 + rnd() * 1.1));
    parts.push(g);
  }
  const t = tuft(rnd, [V.grass, V.grassDry], 5, 0.5);
  t.translate(1.1, 0, -3.0);
  parts.push(t);
  return merge(parts);
}

/* ───────────────────────── 6. 巨石拱门 + 孤立石柱 + 山崖小教堂 ───────────────────────── */

function monolithGeometry(rnd) {
  const parts = [];
  const tones = [V.rock, V.rockWarm, V.rockDark];
  // 巨石拱门：两座内倾的岩体 + 一块横跨的巨岩。
  // 开口朝路（沿 x 看过去能穿过去），离小教堂足够远，骑行时依次出现。
  const AX = 14.0;
  for (const s of [-1, 1]) {
    const leg = boulder(rnd, 2.1, tones[s > 0 ? 0 : 2], 2200 + s * 41);
    leg.scale(0.85, 1.55, 0.62);
    leg.rotateX(-s * 0.16);
    leg.translate(AX, 2.2, s * 3.4);
    parts.push(leg);
    const foot = boulder(rnd, 1.5, V.rockDark, 2300 + s * 43);
    foot.scale(1.25, 0.7, 0.75);
    foot.translate(AX + 0.2, 0.3, s * 3.9);
    parts.push(foot);
    // 埋进坡里的基脚
    parts.push(box(2.3, 3.0, 1.9, AX, -1.5, s * 3.8, V.rockDark));
  }
  const lintel = boulder(rnd, 2.4, V.rockLight, 2400);
  lintel.scale(1.0, 0.55, 1.9);
  lintel.rotateX(0.07);
  lintel.translate(AX, 6.2, 0);
  parts.push(lintel);
  const cap = boulder(rnd, 1.5, V.rock, 2450);
  cap.scale(0.95, 0.5, 1.25);
  cap.rotateX(-0.12);
  cap.translate(AX + 0.2, 7.3, -0.3);
  parts.push(cap);
  // 拱脚碎石
  for (let i = 0; i < 7; i++) {
    const r = 0.18 + rnd() * 0.38;
    const g = rock(rnd, r, V.scree, 2500 + i * 13);
    g.translate(AX + (rnd() - 0.5) * 2.4, r * 0.35 - 0.18, (rnd() - 0.5) * 8.4);
    parts.push(g);
  }

  // 孤立石柱：微微倾斜的六棱岩柱
  const CX2 = AX + 7.0;
  const col = jitter(cyl(0.52, 0.82, 6.6, 6, 0, 0, 0, V.rockWarm), 0.16, 2550);
  col.rotateZ(0.09);
  col.translate(CX2, 2.1, 3.6);
  parts.push(col);
  const cap2 = boulder(rnd, 0.9, V.rockLight, 2600);
  cap2.scale(0.95, 0.55, 0.85);
  cap2.rotateZ(0.09);
  cap2.translate(CX2 - 0.3, 5.3, 3.6);
  parts.push(cap2);
  for (let i = 0; i < 5; i++) {
    const r = 0.15 + rnd() * 0.24;
    const g = rock(rnd, r, V.stoneDark, 2700 + i * 29);
    g.translate(CX2 + (rnd() - 0.5) * 3.0, r * 0.35 - 0.18, 3.6 + (rnd() - 0.5) * 2.4);
    parts.push(g);
  }

  // 山崖小教堂：石墙 + 红瓦坡顶 + 钟楼（基座埋进坡里 3.4 m）
  const rockEnd = parts.length;   // 到此为止都是自然岩体，保持素面
  const cx = -24.1;
  const cz = -2.2;
  const cw = 4.6;
  const cd = 5.9;
  const h = 4.28;
  const shell = [];
  const z = cd / 2;
  const stone = [0xc2ad8b, 0xdad0b4, 0xa89577, 0xbba88c, 0xe2d0a9];
  const arch = [
    { x: -1.12, radius: 0.42, spring: 2.55, bottom: 1.31, panel: 0x59676b },
    { x: 0.55, radius: 0.69, spring: 2.36, bottom: 0.31, panel: 0x694d38 },
  ];
  const holes = arch.map((a) => ({ x0: a.x - a.radius, x1: a.x + a.radius, y0: a.bottom, y1: a.spring + a.radius + 0.12 }));
  shell.push(box(cw + 0.35, 3.25, cd + 0.38, 0, -1.21, 0, V.stoneDark));
  shell.push(box(cw + 0.23, 0.38, cd + 0.26, 0, 0.18, 0, V.stoneLight));
  shell.push(box(cw, h, 0.25, 0, h / 2, -z, V.chapel));
  for (const side of [-1, 1]) {
    shell.push(box(0.26, h, cd, side * (cw / 2 - 0.12), h / 2, 0, V.chapel));
    for (let row = 0; row < 7; row++) {
      shell.push(box(row % 2 ? 0.57 : 0.38, 0.48, 0.27, side * (cw / 2 - 0.20), 0.52 + row * 0.54,
        z - 0.025, stone[row % stone.length]));
    }
  }
  for (const panel of wallPanels(cw, 0.30, h, holes, 0.28, V.chapel)) shell.push(panel.translate(0, 0, z - 0.135));
  for (const [idx, a] of arch.entries()) {
    const parts = [];
    archSpandrel(parts, a.radius, a.spring, holes[idx].y1, 0.23, V.chapel);
    stoneArch(parts, a.radius, a.spring, a.bottom, 0.24, stone, 7);
    parts.push(archedPanel(a.radius, a.spring, a.bottom, -0.247, a.panel));
    parts.push(box(0.065, a.spring - a.bottom, 0.08, 0, (a.spring + a.bottom) / 2, -0.21, 0x564633));
    if (idx === 1) {
      parts.push(box(1.71, 0.17, 0.77, 0, 0.26, 0.19, stone[0]));
      parts.push(box(1.82, 0.17, 0.97, 0, 0.10, 0.22, stone[3]));
    }
    for (const item of parts) shell.push(item.translate(a.x, 0, z));
  }

  for (const side of [-1, 1]) {
    for (const run of [-1.35, 0.80]) {
      const recess = [];
      const sill = 1.41;
      stoneArch(recess, 0.32, 2.33, sill, 0.17, stone, 5);
      recess.push(archedPanel(0.32, 2.33, sill, 0.016, 0x675e4a));
      recess.push(box(0.055, 0.95, 0.064, 0, 1.87, 0.04, 0x564b37));
      recess.push(box(0.92, 0.14, 0.29, 0, sill - 0.07, 0.08, stone[1]));
      for (const part of recess) shell.push(part.rotateY(side * Math.PI / 2).translate(side * cw / 2, 0, run));
    }
  }
  const roofAngle = 0.58;
  const span = cw / 2 + 0.33;
  const rise = Math.tan(roofAngle) * span;
  for (const side of [-1, 1]) {
    const slope = box(span / Math.cos(roofAngle), 0.17, cd + 0.72, 0, 0, 0, V.roofDark);
    shell.push(slope.rotateZ(-side * roofAngle).translate(side * span / 2, h + rise / 2, 0));
    for (let k = 0; k < 8; k++) {
      const x = span * (k + 0.56) / 8;
      shell.push(box(0.10, 0.092, cd + 0.70, side * x, h + (span - x) * Math.tan(roofAngle) + 0.11, 0,
        k % 3 ? 0x95604b : 0xa66d55));
    }
  }
  const triangle = new THREE.Shape([new THREE.Vector2(-cw / 2, h - 0.13), new THREE.Vector2(cw / 2, h - 0.13),
    new THREE.Vector2(0, h + rise - 0.05)]);
  for (const side of [-1, 1]) {
    const gable = new THREE.ExtrudeGeometry(triangle, { depth: 0.22, bevelEnabled: false });
    shell.push(paint(gable, V.chapel).translate(0, 0, side * z - 0.10));
  }
  shell.push(box(0.21, 0.19, cd + 0.80, 0, h + rise + 0.08, 0, V.roofDark));
  const towerX = -1.65, towerZ = -2.22;
  shell.push(box(1.37, 4.75, 1.31, towerX, 2.87, towerZ, stone[2]));
  shell.push(box(1.62, 0.21, 1.56, towerX, 5.18, towerZ, stone[0]));
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      shell.push(box(0.28, 1.06, 0.27, towerX + side * 0.56, 5.82, towerZ + end * 0.56, stone[0]));
    }
  }
  shell.push(cyl(0.16, 0.24, 0.34, 8, towerX, 5.66, towerZ, 0x594835));
  shell.push(cyl(0.04, 0.89, 0.94, 4, 0, 0, 0, V.roofDark).rotateY(Math.PI / 4).translate(towerX, 6.73, towerZ));
  shell.push(box(1.65, 0.15, 1.64, towerX, 6.24, towerZ, stone[1]));
  shell.push(box(0.10, 0.62, 0.10, towerX, 7.21, towerZ, 0x675c4e));
  shell.push(box(0.41, 0.10, 0.10, towerX, 7.28, towerZ, 0x675c4e));
  for (const item of shell) {
    const g = item.rotateY(Math.PI + 0.38).translate(cx, 0, cz);
    parts.push(tagWith(g, CHAPEL_FACADE));
  }
  // 农庄：同一批几何体里并进去，不新增 draw call
  const farm = farmsteadGeometry(rnd);
  for (const g of farm) {
    g.translate(-7, farmGround(-1.5), -1.5);
    parts.push(g);
  }
  // 自然岩体保持素面：石缝只属于砌出来的东西
  for (let i = 0; i < rockEnd; i++) ftag(parts[i], F_RAW);
  return merge(facadeEnsure(parts));
}


/* ───────────────────────── 7. 农庄：石基农舍 + 木板谷仓 ─────────────────────────
 * 农庄并进巨石拱门那一批几何体（popB，靠山侧），不新增 draw call。
 * 农庄自己的局部坐标：院子中心为原点，+X 沿路，+Z 往山上，-Z 朝马路。
 */

/** 沿 z 挤出的多边形棱柱（轮廓点为 [x,y]） */
function prismZ(pts, depth, hex) {
  const n = pts.length;
  const hd = depth / 2;
  const pos = [];
  const idx = [];
  for (const p of pts) pos.push(p[0], p[1], -hd);
  for (const p of pts) pos.push(p[0], p[1], hd);
  for (let i = 1; i < n - 1; i++) idx.push(0, i + 1, i);
  for (let i = 1; i < n - 1; i++) idx.push(n, n + i, n + i + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(i, j, n + i, j, n + j, n + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return paint(g, hex);
}

/** 山墙棱柱：轮廓与 pitchedRoof 的屋面对齐 */
function gableWall(w, d, h, pitchDeg, overhang, x, hex, thick = 0.3) {
  const pitch = (pitchDeg * Math.PI) / 180;
  const half = d / 2 + overhang;
  const rise = half * Math.tan(pitch);
  const hw = d / 2;
  const under = (z) => h + (half - Math.abs(z)) * Math.tan(pitch) - 0.05;
  const pts = [
    [-hw, h - 0.5], [hw, h - 0.5], [hw, under(hw)], [0, h + rise + 0.02], [-hw, under(hw)],
  ];
  const g = prismZ(pts, thick, hex);
  g.rotateY(Math.PI / 2);
  g.translate(x, 0, 0);
  return g;
}

/**
 * 农庄地面相对巨石拱门地面的高度差。
 * 山谷 Stage 会落在两种地形基准上（世界 x 相差 240 m，地形剖面不同），
 * 这里把两种基准的高差取平均，剩下的一半误差由深台地吸收。
 */
function farmGround(dz) {
  const a = terrainHeight(FARM_WORLD_X, MONO_Z + dz) - terrainHeight(MONO_WORLD_X, MONO_Z);
  const b = terrainHeight(FARM_WORLD_X + 240, MONO_Z + dz) - terrainHeight(MONO_WORLD_X + 240, MONO_Z);
  return (a + b) / 2;
}

/** 半木构农舍：干砌石墙基 + 抹灰墙 + 木构架 + 陶瓦坡顶 */
function farmhouseGeometry(rnd, cx, cy, cz) {
  const parts = [];
  const w = 6.2;
  const d = 5.0;
  const h = 4.4;
  const plaster = 0xd6c49f;
  const timber = V.woodDark;
  const beam = V.wood;
  const floor = cy + 0.95;      // 楼板标高（石基之上）
  const top = floor + h;
  // 石砌墙基 + 前面几块凸出的石块
  parts.push(box(w + 0.5, 1.5, d + 0.5, cx, cy + 0.45, cz, V.stoneDark));
  for (let i = 0; i < 7; i++) {
    const sx = cx - w / 2 + 0.25 + i * (w - 0.5) / 6;
    const g = box(0.46 + rnd() * 0.28, 0.34, 0.18, sx, cy + 0.12 + (i % 2) * 0.42,
      cz - d / 2 - 0.26, i % 2 ? V.stone : V.stoneLight);
    g.rotateY((rnd() - 0.5) * 0.22);
    parts.push(g);
  }
  // 抹灰墙体
  parts.push(box(w, h, 0.26, cx, floor + h / 2, cz - d / 2 + 0.13, plaster));
  parts.push(box(w, h, 0.26, cx, floor + h / 2, cz + d / 2 - 0.13, plaster));
  for (const s of [-1, 1]) {
    parts.push(box(0.26, h, d - 0.52, cx + s * (w / 2 - 0.13), floor + h / 2, cz, plaster));
  }
  // 木构架：角柱 + 中柱 + 上下横梁 + 斜撑
  for (const s of [-1, 1]) {
    parts.push(box(0.3, h, 0.3, cx + s * (w / 2 - 0.15), floor + h / 2, cz - d / 2 - 0.02, timber));
    parts.push(box(0.3, h, 0.3, cx + s * (w / 2 - 0.15), floor + h / 2, cz + d / 2 + 0.02, timber));
    parts.push(box(0.3, h, 0.3, cx + s * (w / 2 - 0.13), floor + h / 2, cz - d / 2 - 0.02, timber));
    parts.push(box(0.28, h, 0.28, cx + s * (w / 2 - 0.13), floor + h / 2, cz + d / 2 + 0.02, timber));
  }
  parts.push(box(w + 0.16, 0.3, 0.34, cx, top - 0.15, cz - d / 2 - 0.03, beam));
  parts.push(box(w + 0.16, 0.3, 0.34, cx, top - 0.15, cz + d / 2 + 0.03, beam));
  parts.push(box(0.24, h, 0.3, cx, floor + h / 2, cz - d / 2 - 0.03, timber));
  parts.push(box(w + 0.1, 0.22, 0.28, cx, floor + h * 0.52, cz - d / 2 - 0.03, beam));
  parts.push(box(w + 0.1, 0.22, 0.28, cx, floor + 0.14, cz - d / 2 - 0.03, beam));
  for (const s of [-1, 1]) {
    const brace = box(0.18, 1.85, 0.26, 0, 0, 0, timber);
    brace.rotateZ(s * 0.62);
    brace.translate(cx + s * (w / 4), floor + h * 0.78, cz - d / 2 - 0.04);
    parts.push(brace);
  }
  // 窗：深色玻璃 + 木框
  for (const s of [-1, 1]) {
    const wx = cx + s * 1.45;
    parts.push(box(0.86, 0.94, 0.06, wx, floor + h * 0.74, cz - d / 2 - 0.12, 0x39434a));
    parts.push(box(1.0, 0.1, 0.16, wx, floor + h * 0.74 + 0.52, cz - d / 2 - 0.06, beam));
    parts.push(box(1.0, 0.1, 0.16, wx, floor + h * 0.74 - 0.52, cz - d / 2 - 0.06, beam));
    parts.push(box(0.05, 0.94, 0.1, wx, floor + h * 0.74, cz - d / 2 - 0.14, beam));
    const sw = box(0.8, 0.9, 0.05, wx, floor + 1.45, cz - d / 2 - 0.12, 0x39434a);
    parts.push(sw);
    parts.push(box(0.96, 0.1, 0.16, wx, floor + 1.95, cz - d / 2 - 0.06, beam));
  }
  // 门 + 门前台阶
  parts.push(box(1.0, 2.1, 0.1, cx, floor + 1.05, cz - d / 2 - 0.08, timber));
  parts.push(box(1.14, 0.12, 0.18, cx, floor + 2.16, cz - d / 2 - 0.06, beam));
  parts.push(box(1.3, 0.22, 0.5, cx, cy + 0.72, cz - d / 2 - 0.3, V.stone));
  parts.push(box(1.5, 0.22, 0.5, cx, cy + 0.42, cz - d / 2 - 0.7, V.stoneLight));
  // 坡顶 + 山墙 + 烟囱
  const pitch = 38;
  const rise = pitchedRoof(parts, w, d, top, pitch, V.roof, V.roofDark, 0.42, 4);
  for (const s of [-1, 1]) {
    parts.push(gableWall(w, d, top, pitch, 0.42, cx + s * (w / 2 + 0.01), plaster));
  }
  parts.push(box(0.52, 1.7, 0.52, cx + w * 0.28, top + rise * 0.55 + 0.5, cz - d * 0.12, plaster));
  parts.push(box(0.64, 0.16, 0.64, cx + w * 0.28, top + rise * 0.55 + 1.38, cz - d * 0.12, V.roofDark));
  return parts;
}

/** 木板谷仓：石基 + 竖板墙 + 厚木大门 + 阁楼门 */
function barnGeometry(rnd, cx, cy, cz) {
  const parts = [];
  const w = 7.0;
  const d = 5.8;
  const h = 5.0;
  const floor = cy + 1.0;
  const top = floor + h;
  const plank = 0x8a6a45;
  parts.push(box(w + 0.5, 1.6, d + 0.5, cx, cy + 0.5, cz, V.stoneDark));
  // 墙身
  parts.push(box(w, h, d, cx, floor + h / 2, cz, plank));
  // 前脸的竖板条
  for (let i = 0; i < 11; i++) {
    const sx = cx - w / 2 + 0.3 + i * (w - 0.6) / 10;
    parts.push(box(0.18, h - 0.3, 0.08, sx, floor + h / 2, cz - d / 2 - 0.04,
      i % 2 ? 0x7d5f3f : 0x96754c));
  }
  // 大门：两扇厚木板 + 斜撑 + 铁件
  for (const s of [-1, 1]) {
    parts.push(box(1.5, 3.1, 0.14, cx + s * 0.78, floor + 1.55, cz - d / 2 - 0.12, V.woodDark));
    const brace = box(0.14, 2.5, 0.1, 0, 0, 0, V.wood);
    brace.rotateZ(s * 0.72);
    brace.translate(cx + s * 0.78, floor + 1.55, cz - d / 2 - 0.2);
    parts.push(brace);
    for (const hy of [0.6, 2.4]) {
      parts.push(box(0.22, 0.12, 0.1, cx + s * 0.78, floor + hy, cz - d / 2 - 0.2, 0x4c4a44));
    }
  }
  parts.push(box(3.3, 0.16, 0.14, cx, floor + 3.18, cz - d / 2 - 0.14, V.woodDark));
  // 阁楼门 + 两侧草叉口
  parts.push(box(0.92, 1.0, 0.1, cx, floor + h - 0.5, cz - d / 2 - 0.06, V.woodDark));
  parts.push(box(1.06, 0.12, 0.16, cx, floor + h + 0.02, cz - d / 2 - 0.06, V.wood));
  // 坡顶 + 山墙
  const pitch = 40;
  const rise = pitchedRoof(parts, w, d, top, pitch, V.roofDark, V.roof, 0.5, 4);
  for (const s of [-1, 1]) {
    parts.push(gableWall(w, d, top, pitch, 0.5, cx + s * (w / 2 + 0.01), plank));
  }
  // 侧墙上的草叉口
  parts.push(box(0.12, 1.0, 0.9, cx + w / 2 + 0.04, floor + 2.3, cz - 0.4, 0x3a3229));
  return parts;
}

/** 干草垛：三层草卷叠成的圆垛 + 圆顶 */
function haystackGeometry(rnd, cx, cy, cz) {
  const parts = [];
  let y = cy;
  for (let i = 0; i < 3; i++) {
    const r = 1.9 - i * 0.36;
    const hh = 1.0;
    const c = cyl(r, r + 0.07, hh, 12, cx, y + hh / 2, cz, i % 2 ? V.straw : V.strawDark);
    c.rotateY(rnd() * 0.8);
    parts.push(c);
    y += hh * 0.92;
  }
  const cap = new THREE.SphereGeometry(1.6, 12, 5, 0, TAU, 0, Math.PI * 0.5);
  cap.scale(1, 0.46, 1);
  parts.push(paint(cap, V.straw).translate(cx, y - 0.2, cz));
  // 垛顶几根散开的草秆
  for (let i = 0; i < 6; i++) {
    const a = rnd() * TAU;
    parts.push(cyl(0.025, 0.025, 0.9, 4, cx + Math.cos(a) * 0.5, y + 0.35, cz + Math.sin(a) * 0.5, V.straw));
  }
  return parts;
}

/** 木篱笆：竖条 + 两道横杆 */
function picketFence(parts, x0, z0, x1, z1, h, rnd) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const ang = Math.atan2(dx, dz);
  const n = Math.max(2, Math.round(len / 0.52));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = box(0.085, h * (0.93 + rnd() * 0.14), 0.07, x0 + dx * t, h / 2 - 0.12, z0 + dz * t,
      i % 3 ? V.wood : V.woodDark);
    p.rotateY(ang);
    parts.push(p);
  }
  for (const ry of [h * 0.34, h * 0.72]) {
    const r = box(0.055, 0.085, len, (x0 + x1) / 2, ry, (z0 + z1) / 2, V.woodLight);
    r.rotateY(ang);
    parts.push(r);
  }
}

/** 铁艺灯笼：挂钩 + 灯箱 + 四角框条 + 顶盖 */
function lanternGeometry(parts, px, py, pz) {
  parts.push(cyl(0.018, 0.018, 0.24, 4, px, py + 0.12, pz, 0x2a2d33));
  parts.push(box(0.2, 0.24, 0.2, px, py - 0.12, pz, 0xf6c274));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(box(0.028, 0.28, 0.028, px + sx * 0.095, py - 0.12, pz + sz * 0.095, 0x2a2d33));
    }
  }
  parts.push(box(0.25, 0.045, 0.25, px, py + 0.02, pz, 0x2a2d33));
  parts.push(cyl(0.02, 0.14, 0.11, 6, px, py - 0.3, pz, 0x2a2d33));
}

/** 晾晒的农具：梯子 + 耙子 + 草叉 + 奶桶 */
function farmTools(parts, rnd, cx, cy, cz) {
  // 梯子
  for (const sx of [-1, 1]) {
    parts.push(box(0.075, 3.3, 0.075, cx + sx * 0.26, cy + 1.65, cz, V.woodLight));
  }
  for (let i = 0; i < 5; i++) {
    parts.push(box(0.52, 0.06, 0.06, cx, cy + 0.42 + i * 0.62, cz, V.wood));
  }
  // 靠墙的耙子与草叉
  for (let k = 0; k < 2; k++) {
    const tx = cx + 0.9 + k * 0.5;
    const handle = cyl(0.03, 0.035, 2.3, 5, tx, cy + 1.15, cz + 0.14, V.woodLight);
    handle.rotateX(0.16);
    parts.push(handle);
    parts.push(box(0.62, 0.07, 0.07, tx, cy + 0.06, cz + 0.32, 0x55504a));
    for (let i = 0; i < 4; i++) {
      parts.push(box(0.04, 0.26, 0.04, tx - 0.24 + i * 0.16, cy - 0.1, cz + 0.33, 0x55504a));
    }
  }
  // 奶桶
  for (let i = 0; i < 2; i++) {
    parts.push(cyl(0.22, 0.26, 0.62, 8, cx + 1.9 + i * 0.56, cy + 0.31, cz + 0.36, 0x8d9096));
    parts.push(cyl(0.13, 0.2, 0.1, 8, cx + 1.9 + i * 0.56, cy + 0.66, cz + 0.36, 0x6e7176));
  }
}

/** 农庄整体：院子台地 + 农舍 + 谷仓 + 干草垛 + 篱笆 + 灯笼 + 农具 */
function farmsteadGeometry(rnd) {
  const parts = [];
  const ground = 0;
  // 院子台地：碎石地面 + 前沿干砌挡墙
  parts.push(box(18.0, 3.4, 8.4, 0.4, ground - 1.65, 1.2, V.stoneDark));
  parts.push(box(17.6, 0.14, 8.0, 0.4, ground + 0.07, 1.2, 0xa2957c));
  const wall = dryWall(rnd, 12.0, 1.15, [V.stone, V.stoneLight, V.rockWarm]);
  wall.translate(-1.5, ground - 0.5, -2.9);
  parts.push(wall);
  // 农舍 + 谷仓
  for (const g of farmhouseGeometry(rnd, -4.8, ground, 2.4)) parts.push(g);
  for (const g of barnGeometry(rnd, 3.4, ground, 2.6)) parts.push(g);
  // 干草垛
  for (const g of haystackGeometry(rnd, 8.6, ground, 1.4)) parts.push(g);
  // 篱笆：院子前沿 + 侧边
  picketFence(parts, -8.4, -2.6, 1.2, -2.6, 1.0, rnd);
  picketFence(parts, -8.4, -2.6, -8.4, 4.4, 1.0, rnd);
  // 灯笼：农舍檐下、谷仓檐下、院门口
  lanternGeometry(parts, -6.6, ground + 2.35, -0.35);
  lanternGeometry(parts, 6.0, ground + 2.9, -0.5);
  parts.push(cyl(0.06, 0.08, 2.4, 5, -8.4, ground + 1.2, -2.6, 0x2a2d33));
  lanternGeometry(parts, -8.4, ground + 2.3, -2.6);
  // 农具
  farmTools(parts, rnd, 1.2, ground, -0.1);
  // 院内的一棵树
  const pine = pineTree(rnd, { h: 5.4, spread: 1.2 });
  pine.translate(7.4, ground, 4.6);
  parts.push(ftag(pine, F_RAW));
  // 农庄整体按构件材质打标签（农舍 / 谷仓 / 草垛 / 篱笆 / 农具）
  return facadeEnsure(parts, null, 0.85, 0.4, FARM_FACADE);
}

/* ───────────────────────── 布景 ───────────────────────── */

export function buildValley(ctx) {
  const { kit, mats, shared } = ctx;

  const limestone = mats.body.clone();
  limestone.onBeforeCompile = (shader) => surfaceFinish(shader, true);
  limestone.customProgramCacheKey = () => 'valley-limestone';

  // 建筑石构件：叠上共享立面质感（砌块缝隙、抹灰斑驳、墙脚返潮、雨痕）
  const stonework = mats.body.clone();
  stonework.onBeforeCompile = (shader) => {
    surfaceFinish(shader, true);
    facadeSurface(shader, shared);
  };
  stonework.customProgramCacheKey = () => 'valley-stonework-facade';

  /* 1. 连续岩脊（popB：靠山侧 z > 6.8 且远高于 3 m） */
  const cliffGeo = cliffSegmentGeometry(mulberry32(8101));
  const cliffItems = [];
  const crn = mulberry32(8102);
  for (const cx of CLIFF_XS) {
    cliffItems.push({
      x: cx,
      z: CLIFF_Z,
      ground: 'terrain',
      ry: (crn() - 0.5) * 0.024,
      rz: (crn() - 0.5) * 0.03,
      s: 0.97 + crn() * 0.08,
      w: CLIFF_W,
      h: 0.9 + crn() * 0.26,
    });
  }
  const cliffMaterial = limestone.clone();
  cliffMaterial.onBeforeCompile = limestone.onBeforeCompile;
  cliffMaterial.customProgramCacheKey = limestone.customProgramCacheKey;
  cliffMaterial.side = THREE.DoubleSide;
  const cliff = kit.add('valley', cliffGeo, attachBotany(cliffMaterial), cliffItems, {
    shadow: true,
    receive: true,
    gate: 'popB',
    name: 'valley-cliff',
  });
  const depth = foliageDepth();
  for (const mesh of cliff.meshes) mesh.customDepthMaterial = depth;

  /* 2. 沿路的溪流（pop）：短段拼合，每段各自贴地并按沙坡横坡摆平；
        水面只比地形高 5 cm，全景骑行视角下越过海堤可见 */
  const waterGeo = streamSegmentGeometry(STREAM_STEP);
  const streamItems = [];
  for (let i = 0; i * STREAM_STEP < STREAM_END; i++) {
    const lx = i * STREAM_STEP + STREAM_STEP / 2;
    const slope = crossSlope(lx, STREAM_Z);
    streamItems.push({
      x: lx,
      z: STREAM_Z,
      ground: 'terrain',
      y: 0.05,
      rx: -Math.atan(slope),
    });
  }
  kit.add('valley', waterGeo, waterMaterial(shared), streamItems, {
    name: 'valley-stream',
    gate: 'pop',
  });

  /* 3. 溪岸卵石滩 + 高芦苇（pop）：沿溪两侧连续铺开，越堤可见 */
  const bankGeo = bankGeometry(mulberry32(8103));
  const bankItems = [];
  const brn = mulberry32(8104);
  for (let i = 0; i < 22; i++) {
    const bx = 5 + i * 5.4 + brn() * 2.1;
    if (BRIDGE_X.some((b) => Math.abs(bx - b) < 6)) continue;
    bankItems.push({
      x: bx,
      z: i % 2 ? BANK_IN : BANK_OUT,
      ground: 'terrain',
      ry: brn() * TAU,
      s: 0.86 + brn() * 0.36,
    });
  }
  kit.add('valley', bankGeo, mats.foliage, bankItems, {
    shadow: true,
    receive: true,
    gate: 'pop',
    name: 'valley-bank',
  });

  /* 4. 干草草甸 + 木牧场围栏（pop） */
  const meadowGeo = meadowGeometry(mulberry32(8105));
  const meadowItems = [];
  const mrn = mulberry32(8106);
  for (let i = 0; i < 8; i++) {
    const mx = 14 + i * 13.5 + mrn() * 5;
    if (BRIDGE_X.some((b) => Math.abs(mx - b) < 5.5)) continue;
    meadowItems.push({
      x: mx,
      z: MEADOW_Z - mrn() * 2.6,
      ground: 'terrain',
      ry: (mrn() - 0.5) * 0.45,
      s: 0.86 + mrn() * 0.32,
    });
  }
  // 靠山一侧的路旁牧场栅栏：沿路肩排成断续的木栅栏
  for (let i = 0; i < 12; i++) {
    const mx = 5 + i * 19.4 + mrn() * 5.5;
    if (BRIDGE_X.some((b) => Math.abs(mx - b) < 7)) continue;
    meadowItems.push({
      x: mx,
      z: 8.15 + mrn() * 0.55,
      ground: 'terrain',
      ry: (mrn() - 0.5) * 0.12,
      s: 0.9 + mrn() * 0.22,
    });
  }
  kit.add('valley', meadowGeo, mats.foliage, meadowItems, {
    shadow: true,
    receive: true,
    gate: 'pop',
    name: 'valley-meadow',
  });

  /* 5. 跨河石拱桥（pop）：在海侧，不占路面走廊 */
  const bridgeGeo = bridgeGeometry(mulberry32(8107));
  kit.add('valley', bridgeGeo, stonework, BRIDGE_X.map((bx) => ({
    x: bx,
    z: STREAM_Z,
    ground: 'terrain',
    ry: (bx % 7) * 0.03 - 0.05,
  })), {
    shadow: true,
    receive: true,
    gate: 'pop',
    name: 'valley-bridge',
  });

  /* 6. 巨石拱门 + 孤立石柱 + 山崖小教堂（popB：靠山侧且高于 3 m） */
  const monoGeo = monolithGeometry(mulberry32(8108));
  kit.add('valley', monoGeo, stonework, [
    { x: 88, z: 12.4, ground: 'terrain', ry: 0.02 },
  ], {
    shadow: true,
    receive: true,
    gate: 'popB',
    name: 'valley-monolith',
  });

  /* 餐厅（4 家，与取餐区标记对齐） */
  placeRestaurants(ctx, 'valley');
}
