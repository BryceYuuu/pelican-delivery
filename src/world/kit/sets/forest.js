import { windowRoom } from '../windowRooms.js';
// 森林公路布景（Stage 3 · 午后）：两侧密林、树冠压路、木构设施与斑驳光影。
//
// 坐标是“槽位内坐标”：x ∈ [0, 240)，z 就是世界 z，y 向上。
//   车道 |z| < 4.5；路面走廊 |z| < 4.6 在 y < 8 m 内必须净空（跨路地标净空 ≥ 5.5 m）。
//   靠山侧 z > 6.8 是上坡地形（物件用 ground:'terrain' 跟随）；海堤 z = -6.9，海滨平台 z ∈ [-13.2, -6.9]。
//   已被占用：路灯 x = 6 + 24i / z = ±5.9；送达目标环 z = 5.5；取餐区 z = -3.4；餐厅 x = [30,62,94,126]。
//
// 预算：本文件 6 次 kit.add（placeRestaurants 内部另有 6 次）。
import * as THREE from 'three';
import { mulberry32, TAU } from '../../../core/math.js';
import {
  PAL, merge, box, cyl, ico, tubePath, place, move, jitter, frond, paint,
} from '../kitlib.js';
import { tuftGeometry } from '../props.js';
import { attachBotany, foliageDepth, paintLeafUv, pineTree, treeWind, woodlandOak, broadleafTree } from '../botany.js';
import { REST_X, wallPanels, facadeEnsure, facadeTag, facadeSurface } from '../buildings.js';
import { placeRestaurants } from './restaurants.js';

/* 森林专用配色 */
const C = {
  bark: 0x5a4430,
  barkDark: 0x3f2f1e,
  cut: 0xc9a473,
  moss: 0x5c7a41,
  fern: 0x729a52,
  fernLit: 0xa5ac5d,
  cap: 0xb2593f,
  stem: 0xe7ddc4,
  rock: 0x8d8474,
  woodDark: 0x6d4a2a,
};

/* ───────────────────────── 立面材质类别 ─────────────────────────
 * 原木小屋的石基走"砌块缝隙"，叠木墙走"木纹"，木瓦顶走"瓦垄"；
 * 跨路拱门本身是原木构件，保持素面。 */
const F_STONE = ['stone', 0.86, 0.72];
const F_WOOD = ['wood', 0.78, 0.32];
const F_TILE = ['tile', 0.66, 0.45];
const F_RAW = ['plain', 0.94, 0.0];

const FOREST_FACADE = {
  0x777266: F_STONE, 0x918a7a: F_STONE, 0xa39a89: F_STONE, 0x807a6b: F_STONE,
  0x928673: F_STONE, 0x988b77: F_STONE, 0x5f574e: F_STONE,
  0x624634: F_WOOD, 0x79523a: F_WOOD, 0x835a43: F_WOOD, 0x6e4935: F_WOOD, 0x95684a: F_WOOD,
  0x6d4a2a: F_WOOD, 0x514133: F_WOOD, 0xb88b5d: F_WOOD, 0x8c6345: F_WOOD,
  0x352c26: F_WOOD, 0x604a37: F_WOOD, 0x64503a: F_WOOD, 0x8d7d66: F_WOOD, 0x70675b: F_WOOD,
  0x554c45: F_TILE, 0x776b5e: F_TILE, 0x61584f: F_TILE,
};

/* ───────────────────────── 局部几何 ───────────────────────── */

/** 蕨类：几片弓形羽叶 */
function fernGeometry(rnd) {
  const parts = [];
  const n = 8;
  for (let i = 0; i < n; i++) {
    const leaf = frond({
      length: .92 + rnd() * .53, azimuth: i / n * TAU + rnd() * .44,
      pitch0: 1.08 + rnd() * .35, droop: 1.57 + rnd() * .50,
      width: .46 + rnd() * .16, fold: .045, segments: 4,
      hex: [0x69814c, 0x81975a, 0x657e53, 0x93a467][i % 4],
    });
    parts.push(paintLeafUv(leaf, 10, true));
  }
  return merge(parts);
}

/** 蘑菇：菌柄 + 扁圆菌盖 */
function mushroomGeometry(rnd) {
  const parts = [];
  const h = 0.1 + rnd() * 0.1;
  parts.push(cyl(0.022, 0.032, h, 5, 0, h / 2, 0, C.stem));
  const cap = ico(0.075 + rnd() * 0.035, 0, 0, 0, 0, 0, C.cap);
  cap.scale(1, 0.6, 1);
  cap.translate(0, h + 0.03, 0);
  parts.push(cap);
  return merge(parts);
}

/** 岩石：低面数球体扰动 */
function rockGeometry(rnd, r) {
  const g = jitter(ico(r, 0, 0, 0, 0, 0, C.rock), r * 0.45, 30 + Math.floor(rnd() * 90));
  g.scale(1 + rnd() * 0.4, 0.55 + rnd() * 0.35, 0.85 + rnd() * 0.4);
  return g;
}

/** 树桩：断口 + 露出的板根 */
function stumpGeometry(rnd) {
  const parts = [];
  const r = 0.24 + rnd() * 0.12;
  const h = 0.38 + rnd() * 0.3;
  parts.push(cyl(r * 0.9, r, h, 7, 0, h / 2, 0, C.bark));
  parts.push(cyl(r * 0.93, r * 0.93, 0.05, 7, 0, h + 0.02, 0, C.cut));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + rnd() * 1.2;
    const g = cyl(0.045, 0.1, 0.5, 4, 0, 0, 0, C.barkDark);
    parts.push(place(g, 0, a, Math.PI / 2 - 0.3, Math.cos(a) * r * 0.7, 0.08, Math.sin(a) * r * 0.7));
  }
  return merge(parts);
}

/** 伐木堆：三层原木 */
function logPileGeometry(rnd) {
  const parts = [];
  for (const [n, y] of [[3, 0], [2, 0.4], [1, 0.8]]) {
    for (let i = 0; i < n; i++) {
      const r = 0.18 + rnd() * 0.05;
      const len = 1.5 + rnd() * 0.5;
      const dz = (i - (n - 1) / 2) * r * 2.05;
      const g = cyl(r * 0.9, r, len, 7, 0, 0, 0, C.bark);
      g.rotateZ(Math.PI / 2);
      g.translate(0, y + r, dz);
      parts.push(g);
      const c = cyl(r * 0.9, r * 0.9, 0.05, 7, 0, 0, 0, C.cut);
      c.rotateZ(Math.PI / 2);
      c.translate(len / 2 + 0.02, y + r, dz);
      parts.push(c);
    }
  }
  return merge(parts);
}

/** 木牌路标：立柱 + 两块指示牌 */
function signpostGeometry(rnd) {
  const parts = [];
  parts.push(cyl(0.07, 0.09, 2.3, 6, 0, 1.15, 0, C.bark));
  parts.push(box(1.15, 0.26, 0.06, 0.5, 1.85, 0, PAL.woodLight));
  parts.push(box(0.24, 0.26, 0.05, 1.16, 1.85, 0, PAL.woodLight));
  parts.push(box(0.95, 0.22, 0.06, -0.4, 1.5, 0, PAL.wood));
  parts.push(box(0.22, 0.22, 0.05, -0.96, 1.5, 0, PAL.wood));
  return merge(parts);
}

/** 原木小屋：叠木墙 + 单坡顶 + 石基（基座深 3 m，整栋嵌进坡里） */
function logCabinGeometry(rnd) {
  const parts = [];
  const w = 6.5, d = 4.0, h = 3.05, floor = 0.44;
  const front = d / 2;
  const wood = [0x624634, 0x79523a, 0x835a43, 0x6e4935, 0x95684a];
  const holes = [
    { x0: -2.78, x1: -1.10, y0: 1.15, y1: 2.54 },
    { x0: -0.67, x1: 0.65, y0: floor, y1: 2.54 },
    { x0: 1.08, x1: 2.73, y0: 1.15, y1: 2.54 },
  ];
  const roof = 0x554c45;
  parts.push(box(w + 0.34, 3.1, d + 0.40, 0, -1.15, 0, 0x777266));
  for (let course = 0; course < 4; course++) {
    const step = w / 9;
    for (let i = 0; i < 9; i++) {
      parts.push(box(step * (0.89 + rnd() * 0.075), 0.174, 0.21, -w / 2 + (i + 0.5) * step,
        floor - 0.12 - course * 0.19, front + 0.18, [0x918a7a, 0xa39a89, 0x807a6b][(i + course * 2) % 3]));
    }
  }
  parts.push(box(w, h - floor, 0.16, 0, (h + floor) / 2, -front + 0.07, C.woodDark));
  for (let row = 0; row < 11; row++) {
    const y0 = floor + row * (h - floor) / 11;
    const y1 = floor + (row + 1) * (h - floor) / 11;
    const openings = holes.filter((hole) => hole.y0 < y1 && hole.y1 > y0)
      .map((hole) => ({ ...hole, y0: Math.max(hole.y0, y0), y1: Math.min(hole.y1, y1) }));
    for (const panel of wallPanels(w, y0 + 0.009, y1, openings, 0.18, wood[row % wood.length])) {
      parts.push(panel.translate(0, 0, front - 0.07));
    }
    for (const side of [-1, 1]) {
      parts.push(box(0.16, y1 - y0 - 0.009, d + (row % 2 ? 0.39 : 0.22), side * (w / 2 - 0.04), (y1 + y0) / 2, 0,
        wood[(row + 2) % wood.length]));
    }
  }
  for (const hole of holes) {
    const width = hole.x1 - hole.x0;
    const height = hole.y1 - hole.y0;
    const x = (hole.x0 + hole.x1) / 2;
    const y = (hole.y0 + hole.y1) / 2;
    const door = hole.y0 === floor;
    if (door) {
      parts.push(box(width,height,.05,x,y,front-.15,0x352c26),
        box(width-.15,height-.14,.04,x,y,front-.12,0x604a37));
    } else windowRoom(parts,x,y,front-.04,width,height,'home');
    parts.push(box(0.06, height, 0.10, x, y, front - 0.098, 0x514133));
    parts.push(box(width, 0.068, 0.095, x, y + 0.25, front - 0.09, 0x514133));
    for (const side of [-1, 1]) {
      parts.push(box(0.13, height + 0.21, 0.21, x + side * width / 2, y, front, 0xb88b5d));
      parts.push(box(width + 0.27, 0.13, 0.29, x, y + side * height / 2, front + 0.01, 0x8c6345));
    }
  }
  const half = d / 2 + 0.51;
  const pitch = 0.66;
  const slope = half / Math.cos(pitch);
  for (const side of [-1, 1]) {
    parts.push(place(box(w + 0.84, 0.16, slope, 0, 0, 0, roof), side * pitch, 0, 0,
      0, h + half * Math.tan(pitch) / 2, side * half / 2));
    for (let k = 0; k < 5; k++) {
      const distance = half * (k + 0.57) / 5;
      parts.push(box(w + 0.83, 0.061, 0.10, 0, h + (half - distance) * Math.tan(pitch) + 0.104,
        side * distance, k % 2 ? 0x776b5e : 0x61584f));
    }
    const panel = new THREE.Shape([new THREE.Vector2(-front, h - 0.15), new THREE.Vector2(front, h - 0.15),
      new THREE.Vector2(0, h + half * Math.tan(pitch) - 0.04)]);
    const gable = new THREE.ExtrudeGeometry(panel, { depth: 0.22, bevelEnabled: false });
    parts.push(paint(gable, wood[2]).rotateY(Math.PI / 2).translate(side * w / 2 - 0.11, 0, 0));
  }
  const porchZ = front + 0.54;
  parts.push(box(w + 0.15, 0.17, 1.41, 0, floor - 0.10, porchZ, 0x8d7d66));
  parts.push(box(w + 0.28, 0.24, 1.79, 0, 0.14, porchZ + 0.14, 0x70675b));
  parts.push(place(box(w + 0.54, 0.13, 1.63, 0, 0, 0, roof), 0.17, 0, 0, 0, 2.84, porchZ + 0.12));
  for (const x of [-2.98, -0.86, 0.86, 2.98]) {
    parts.push(box(0.18, 2.32, 0.19, x, 1.59, porchZ + 0.52, 0x64503a));
    parts.push(box(0.28, 0.24, 0.26, x, 0.56, porchZ + 0.52, 0x988b77));
  }
  parts.push(box(0.55, 1.8, 0.56, 2.24, 3.80, -0.65, 0x928673));
  parts.push(box(0.72, 0.14, 0.70, 2.24, 4.73, -0.65, 0x5f574e));
  // 小屋按构件材质打标签：石基、叠木墙、木瓦顶各走各的表面反应
  return merge(facadeEnsure(parts, null, 0.85, 0.4, FOREST_FACADE)).rotateY(Math.PI + 0.13).translate(6.8, 0.21, 12.9);
}

/** 海侧木栈道 + 观景台 + 长凳 + 原木堆 */
function boardwalkGeometry(rnd) {
  const parts = [];
  // 甲板：20 块横向木板（10 m × 3.2 m）
  for (let i = 0; i < 20; i++) {
    parts.push(box(0.45, 0.09, 3.2, -4.78 + i * 0.5, 0.38, 0, i % 2 ? PAL.wood : PAL.woodLight));
  }
  parts.push(box(10.2, 0.16, 0.22, 0, 0.26, -1.32, C.woodDark));
  parts.push(box(10.2, 0.16, 0.22, 0, 0.26, 1.32, C.woodDark));
  for (let i = 0; i < 5; i++) {
    for (const zz of [-1.32, 1.32]) {
      parts.push(cyl(0.1, 0.12, 1.7, 6, -4.6 + i * 2.3, -0.44, zz, C.woodDark));
    }
  }
  // 海侧护栏
  for (let i = 0; i < 6; i++) {
    parts.push(cyl(0.07, 0.08, 1.0, 5, -4.7 + i * 1.88, 0.92, -1.56, PAL.wood));
  }
  parts.push(box(9.9, 0.1, 0.08, 0, 1.34, -1.56, PAL.woodLight));
  parts.push(box(9.9, 0.08, 0.06, 0, 0.88, -1.56, PAL.wood));
  // 观景台（向海一侧伸出）
  for (let i = 0; i < 8; i++) {
    parts.push(box(0.48, 0.09, 2.6, 0.8 + i * 0.5, 0.38, -2.9, i % 2 ? PAL.woodLight : PAL.wood));
  }
  parts.push(box(4.1, 0.16, 0.2, 2.8, 0.26, -4.14, C.woodDark));
  for (const zz of [-4.16, -1.64]) {
    parts.push(cyl(0.09, 0.11, 1.7, 6, 1.1, -0.44, zz, C.woodDark));
    parts.push(cyl(0.09, 0.11, 1.7, 6, 4.5, -0.44, zz, C.woodDark));
  }
  for (let i = 0; i < 4; i++) {
    parts.push(cyl(0.07, 0.08, 1.0, 5, 1.0 + i * 1.2, 0.92, -4.18, PAL.wood));
  }
  parts.push(box(3.8, 0.1, 0.08, 2.5, 1.34, -4.18, PAL.woodLight));
  parts.push(box(3.8, 0.08, 0.06, 2.5, 0.88, -4.18, PAL.wood));
  parts.push(box(0.08, 0.1, 2.6, 4.76, 1.34, -2.9, PAL.woodLight));
  parts.push(box(0.08, 0.08, 2.6, 4.76, 0.88, -2.9, PAL.wood));
  // 长凳
  parts.push(box(1.9, 0.1, 0.44, -2.6, 1.28, 0.6, PAL.woodLight));
  for (const sx of [-0.75, 0.75]) {
    parts.push(cyl(0.16, 0.18, 0.56, 6, -2.6 + sx, 0.98, 0.6, C.bark));
  }
  // 原木堆
  for (let i = 0; i < 4; i++) {
    const r = 0.16 + rnd() * 0.04;
    const g = cyl(r * 0.9, r, 1.4, 7, 0, 0, 0, C.bark);
    g.rotateZ(Math.PI / 2);
    g.translate(2.9, 0.62 + (i > 1 ? 0.34 : 0), 0.7 + (i % 2) * 0.36);
    parts.push(g);
  }
  // 路标（立在栈道陆侧端头）
  parts.push(move(signpostGeometry(rnd), 4.1, 0.42, 1.05));
  // 小径家具（并入本几何体，不新增 draw call）
  parts.push(trailFurnitureGeometry(rnd));
  return merge(parts);
}

/** 林间小径家具：原木长凳 + 木箱垃圾桶 + 木牌路标 + 柴火堆（并入栈道几何体） */
function trailFurnitureGeometry(rnd) {
  const parts = [];
  // 原木长凳：圆木座板 + 两个树桩做腿
  const seat = cyl(0.27, 0.29, 1.9, 8, 0, 0.5, 0, C.bark);
  seat.rotateZ(Math.PI / 2);
  parts.push(seat);
  for (const sx of [-0.7, 0.7]) {
    parts.push(cyl(0.19, 0.22, 0.5, 7, sx, 0.25, 0, C.barkDark));
  }
  // 木箱垃圾桶（带盖与两道铁箍）
  parts.push(box(0.64, 0.76, 0.56, 1.85, 0.38, 0.15, C.woodDark));
  parts.push(box(0.7, 0.08, 0.62, 1.85, 0.79, 0.15, C.wood));
  for (const sz of [-0.2, 0.2]) {
    parts.push(box(0.66, 0.05, 0.05, 1.85, 0.58, 0.15 + sz, PAL.darkMetal));
  }
  // 木牌路标
  parts.push(cyl(0.08, 0.1, 1.9, 6, -1.95, 0.95, 0.3, C.barkDark));
  const board = box(0.95, 0.24, 0.06, -1.72, 1.68, 0.3, C.wood);
  board.rotateZ(-0.05);
  parts.push(board);
  // 柴火堆
  for (let i = 0; i < 5; i++) {
    const g = cyl(0.11, 0.12, 0.9, 6, 0, 0, 0, i % 2 ? C.bark : C.barkDark);
    g.rotateZ(Math.PI / 2);
    g.translate(3.3, 0.13 + Math.floor(i / 3) * 0.23, 0.35 + (i % 3) * 0.2);
    parts.push(g);
  }
  return merge(parts);
}

/** 林道节点家具：石里程碑 + 倒木座 + 树桩矮桌 */
function waypointFurniture(rnd) {
  const parts = [];
  parts.push(box(0.44, 0.82, 0.28, 0, 0.41, 7.1, PAL.stone));
  parts.push(box(0.46, 0.15, 0.3, 0, 0.7, 7.1, PAL.stoneDark));
  const log = cyl(0.24, 0.26, 1.6, 8, 0, 0, 0, C.bark);
  log.rotateZ(Math.PI / 2).translate(-3.2,0.46,7.6);
  parts.push(log);
  for (const sx of [-0.62, 0.62]) {
    parts.push(cyl(0.18, 0.2, 0.46, 7, -3.2 + sx, 0.23, 7.6, C.barkDark));
  }
  parts.push(cyl(0.34, 0.36, 0.48, 8, 3.0, 0.24, 7.4, C.barkDark));
  return merge(parts);
}

/** 跨路原木拱门 + 伐木堆 + 路标 + 林中小屋（跨路净空 8 m 以上） */
function gatewayGeometry(rnd) {
  const parts = [];
  // 两根原木立柱（埋入地下 1.4 m）
  for (const pz of [-7.6, 7.6]) {
    parts.push(cyl(0.42, 0.52, 10.8, 8, 0, 4.0, pz, C.bark));
    parts.push(cyl(0.56, 0.62, 0.5, 8, 0, -1.0, pz, C.barkDark));
  }
  // 横梁（沿 z 跨过路面，下缘 8.2 m）——先在原点建好再旋转平移
  const beam = cyl(0.4, 0.47, 17.6, 8, 0, 0, 0, C.bark);
  beam.rotateX(Math.PI / 2);
  beam.translate(0, 8.6, 0);
  parts.push(beam);
  // 斜撑
  for (const s of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      const g = cyl(0.15, 0.19, 3.2, 6, 0, 0, 0, C.barkDark);
      g.rotateX(s2 * 0.776);
      g.translate(0, 7.3, s * 6.5);
      parts.push(g);
    }
  }
  // 挂在靠山侧柱子上的木匾
  parts.push(box(1.9, 0.7, 0.1, 0, 5.5, 8.5, PAL.woodLight));
  parts.push(box(1.98, 0.1, 0.14, 0, 5.86, 8.5, PAL.wood));
  parts.push(box(0.08, 0.9, 0.08, -0.7, 6.2, 8.5, C.barkDark));
  parts.push(box(0.08, 0.9, 0.08, 0.7, 6.2, 8.5, C.barkDark));
  // 伐木堆与路标
  parts.push(move(logPileGeometry(rnd), -4.2, 0, 9.4));
  parts.push(move(signpostGeometry(rnd), 2.8, 0, 7.4));
  // Foxglove bells climb one side of a bent stem in the light at the clearing.
  for(const bank of [-1,1])for(let n=0;n<8;n++){
    const x=bank*2.7+(rnd()-.5)*3.7,z=bank*(7.55+rnd()*1.25),h=.65+rnd()*.49;
    const stem=[new THREE.Vector3(x,0,z),new THREE.Vector3(x+.03,h*.65,z),new THREE.Vector3(x+.14,h,z+.04)];
    parts.push(tubePath(stem,[.017,.012,.007],4,0x617548));
    for(let j=0;j<5;j++){
      const bell=cyl(.026+.003*j,.065-.005*j,.108,6,0,0,0,j%2?0xb78baa:0xe1bace);
      bell.rotateZ((j%2?1:-1)*.50).translate(x+.04+j*.019+(j%2?.046:-.047),h*(.50+j*.095),z+.026);
      parts.push(bell);
    }
  }
  parts.push(move(stumpGeometry(rnd), -4.5, 0, 8.6));
  // 林中小屋（已按构件材质打好标签）
  parts.push(logCabinGeometry(rnd));
  // 拱门脚下的林道节点家具
  parts.push(waypointFurniture(rnd));
  // 原木构件保持素面：不该有砌缝或板条纹
  return merge(parts.map((g) => (g.attributes.aFacade ? g : facadeTag(g, 'plain', 0.94, 0))));
}

/** 林间地被：灌木 + 蕨 + 草 + 蘑菇 + 岩石 + 树桩 */
function forestFloorGeometry(rnd) {
  const parts = [];
  parts.push(move(fernGeometry(rnd), -.60, -.04, .1));
  parts.push(move(fernGeometry(rnd).scale(.73,.83,.75), .62, -.02, -.28));
  parts.push(move(tuftGeometry(rnd, false), .88, -.04, .45));
  parts.push(move(mushroomGeometry(rnd), .40, -.02, .37));
  const stone = rockGeometry(rnd, .51).scale(1.32, .69, .77);
  const colors = stone.attributes.color;
  const positions = stone.attributes.position;
  const moss = new THREE.Color(0x73805a);
  const color = new THREE.Color();
  for (let i = 0; i < colors.count; i++) {
    color.fromBufferAttribute(colors, i).lerp(moss, THREE.MathUtils.smoothstep(positions.getY(i), -.04, .16));
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  parts.push(move(stone, .19, .02, .40));
  return merge(parts);
}

function forestTrees(kit, mats, shared, name, geometry, items, height, gate, viewRange = 135) {
  const wind = treeWind(shared, height);
  const material = mats.foliage.clone();
  material.onBeforeCompile = wind;
  material.customProgramCacheKey = () => 'forest-wind';
  const depth = foliageDepth(wind);
  const entry = kit.add('forest', geometry, attachBotany(material), items, {
    shadow: true,
    receive: true,
    gate,
    viewRange,
    name,
    attrs: { aPhase: { size: 1, get: (it) => [it.phase] } },
  });
  for (const mesh of entry.meshes) mesh.customDepthMaterial = depth;
}

/* ───────────────────────── 布景 ───────────────────────── */

export function buildForest(ctx) {
  const { kit, mats, shared } = ctx;

  /* ── 1. 拱形松树：树冠越过路面（冠底 ≥ 9 m，路面走廊保持净空） ── */
  const archGeo = pineTree(mulberry32(1301), { h: 11.5, spread: 2.32, arched: true });
  const archItems = [];
  const arnd = mulberry32(5501);
  for (const ax of [14, 42, 69, 92, 118, 145, 176, 205, 228]) {
    archItems.push({
      x: ax,
      z: 10.4 + arnd() * 1.4,
      ground: 'terrain',
      s: 1.6 + arnd() * 0.2,
      ry: (arnd() - 0.5) * 0.7,
      phase: arnd() * TAU,
    });
  }
  forestTrees(kit, mats, shared, 'forest-arch-pine', archGeo, archItems, 11.7, 'popB');

  /* ── 2. 靠山侧密林：挺直的多层松树，三层密度带（近路密、坡上更高） ── */
  const pineGeo = pineTree(mulberry32(2402), { h: 7.03, spread: 1.75 });
  const pineItems = [];
  const prnd = mulberry32(6602);
  const bands = [
    { n: 30, z0: 9.18, z1: 14.8, s0: 1.05, s1: 1.55 },
    { n: 12, z0: 15.0, z1: 20.0, s0: 1.25, s1: 1.8 },
    { n: 6, z0: 23.0, z1: 42.0, s0: 1.5, s1: 2.3 },
    { n: 3, z0: 29.0, z1: 48.0, s0: 1.9, s1: 2.8 },
  ];
  const clearing = (x) => (x > 40 && x < 62) || (x > 96 && x < 120) || (x > 178 && x < 204);
  for (const b of bands) {
    for (let i = 0; i < b.n; i++) {
      let x = 3 + prnd() * 234;
      if (clearing(x) && prnd() < 0.6) x = (x + 42 + prnd() * 34) % 234 + 3;
      // 偶尔冒出一株更高的大树，打破等平的树冠线
      const emergent = prnd() < 0.13 ? 1.26 + prnd() * 0.18 : 1;
      pineItems.push({
        x,
        z: b.z0 + prnd() * (b.z1 - b.z0),
        ground: 'terrain',
        s: (b.s0 + prnd() * (b.s1 - b.s0)) * emergent,
        ry: prnd() * TAU,
        phase: prnd() * TAU,
      });
    }
  }
  forestTrees(kit, mats, shared, 'forest-pine', pineGeo, pineItems, 7.6, 'popB');

  /* ── 3. 海侧松林：台地上的高松（树影落在路面上）+ 沙丘上的密林 ── */
  const seaPineGeo = pineTree(mulberry32(3703), { h: 7.2, spread: 1.31, coastal: true });
  const seaItems = [];
  const srnd = mulberry32(7703);
  const blocked = (x) => REST_X.some((r) => x > r - 6.2 && x < r + 6.2);
  const LAMP_X = [6, 30, 54, 78, 102, 126, 150, 174, 198, 222];
  const nearLamp = (x, r) => LAMP_X.some((lx) => Math.abs(x - lx) < r);
  for (let i = 0; i < 28; i++) {
    const x = 7 + i * 8.3 + srnd() * 1.8;
    if (x > 236) break;
    if (blocked(x) || nearLamp(x, 2.2)) continue;
    seaItems.push({
      x,
      z: -9.65 - srnd() * 2.1,
      ground: 'terrain',
      s: 1.5 + srnd() * 0.34,
      ry: srnd() * TAU,
      rx: 0.05 + srnd() * 0.1,
      phase: srnd() * TAU,
    });
  }
  for (let i = 0; i < 6; i++) {
    seaItems.push({
      x: 6 + srnd() * 228,
      z: -15.5 - srnd() * 7.5,
      ground: 'terrain',
      s: 1.05 + srnd() * 0.65,
      ry: srnd() * TAU,
      phase: srnd() * TAU,
    });
  }
  forestTrees(kit, mats, shared, 'forest-pine-sea', seaPineGeo, seaItems, 7.7, 'pop');

  // Behind the service windows the canopy continues across the coast-facing
  // bank. Gaps alongside the shop fronts preserve the sightline to each pickup.
  const mixed = mulberry32(71314);
  const oaks = [], saplings = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 22; i++) {
      const x = 3 + (i + mixed() * .74) * 10.55;
      const behindCabin = side > 0 && [103, 197].some(center => Math.abs(x - center) < 5.8);
      const setback = (side < 0 && blocked(x)) || behindCabin;
      const z = side * ((setback ? 19.8 : 9.9) + mixed() * (setback ? 3.2 : 3.8));
      // 同样的树高与尺度都会让山坡像一堵墙，这里让高矮错落
      oaks.push({x, z, ground:'terrain', s:(.90 + mixed() * .52) * (mixed() < .16 ? 1.26 : 1), ry:mixed() * TAU, phase:mixed() * TAU});
    }
    for (let i = 0; i < 34; i++) {
      const x = 3 + (i + mixed() * .76) * 6.91;
      const back = i % 3 === 0 || (side < 0 && blocked(x));
      const z = side * ((back ? 18.8 : 8.8) + mixed() * (back ? 4.6 : 2.7));
      if (side > 0 && [103, 197].some(center => Math.abs(x - center) < 6.0)) continue;
      saplings.push({x, z, ground:'terrain', s:(.55 + mixed() * 1.25) * (back ? 1.12 : .82), ry:mixed() * TAU, phase:mixed() * TAU});
    }
    // 紧贴路肩的一层小树：填掉路面与密林之间的空档，路景才有前景层次
    if (side > 0) {
      for (let i = 0; i < 16; i++) {
        const x = 4 + (i + mixed() * .8) * 14.6;
        if (blocked(x) || nearLamp(x, 2.3)) continue;
        saplings.push({
          x, z: 7.35 + mixed() * 1.45, ground: 'terrain',
          s: .44 + mixed() * .40, ry: mixed() * TAU, phase: mixed() * TAU,
        });
      }
    }
  }
  forestTrees(kit, mats, shared, 'forest-oak', woodlandOak(mulberry32(701), 8.4, 3.65), oaks, 9, 'popB');
  forestTrees(kit, mats, shared, 'forest-hazel', broadleafTree(mulberry32(126), {h:2.8, spread:1.54}), saplings, 3.2, 'pop', 78);

  /* ── 4. 林间地被：灌木 / 蕨 / 草 / 蘑菇 / 岩石 / 树桩 ── */
  const floorGeo = forestFloorGeometry(mulberry32(4804));
  const floorItems = [];
  const frnd = mulberry32(8804);
  for (let i = 0; i < 19; i++) {
    let fx = 3 + frnd() * 234;
    if (nearLamp(fx, 1.9)) fx += 4;
    floorItems.push({
      x: fx,
      z: 8.15 + frnd() * 2.3,
      ground: 'terrain',
      s: 0.65 + frnd() * 0.75,
      ry: frnd() * TAU,
    });
  }
  // 紧贴路肩的一层地被：把空旷的坡肩填满
  for (let i = 0; i < 11; i++) {
    let fx = 3 + frnd() * 234;
    if (nearLamp(fx, 1.7)) fx += 3.4;
    if (blocked(fx)) fx += 6;
    floorItems.push({
      x: fx,
      z: 7.4 + frnd() * 1.5,
      ground: 'terrain',
      s: 0.55 + frnd() * 0.62,
      ry: frnd() * TAU,
    });
  }
  for (let i = 0; i < 7; i++) {
    floorItems.push({
      x: 3 + frnd() * 234,
      z: 10.5 + frnd() * 13,
      ground: 'terrain',
      s: 0.75 + frnd() * 0.8,
      ry: frnd() * TAU,
    });
  }
  for (let i = 0; i < 8; i++) {
    let x = 6 + frnd() * 228;
    if (blocked(x)) x += 15;
    if (x > 232) x -= 226;
    floorItems.push({
      x,
      z: -12.4 - frnd() * 1.2,
      ground: 'terrain',
      s: 0.55 + frnd() * 0.6,
      ry: frnd() * TAU,
    });
  }
  for (let i = 0; i < 2; i++) {
    floorItems.push({
      x: 6 + frnd() * 228,
      z: -19.0 - frnd() * 4.0,
      ground: 'terrain',
      s: 0.6 + frnd() * 0.6,
      ry: frnd() * TAU,
    });
  }
  for (let i = 0; i < 90; i++) {
    const side = i % 3 === 0 ? -1 : 1;
    const x = 3 + frnd() * 233;
    if (side < 0 && blocked(x) || side > 0 && [103,197].some(center => Math.abs(x-center)<5)) continue;
    floorItems.push({x, z:side * (7.9 + frnd() * 4.9), ground:'terrain', s:.76 + frnd() * .84, ry:frnd() * TAU});
  }
  kit.add('forest', floorGeo, attachBotany(mats.foliage.clone()), floorItems, {
    receive: true,
    viewRange: 55,
    gate: 'pop',
    name: 'forest-floor',
  });

  /* ── 5. 海侧木栈道 + 观景台（餐厅背后的林中小驿） ── */
  const boardGeo = boardwalkGeometry(mulberry32(5905));
  const boardItems = REST_X.map((rx) => ({
    x: rx - 2,
    z: -14.9,
    ground: 'terrain',
    ry: 0,
  }));
  boardItems.push({ x: 168, z: -16.9, ground: 'terrain', ry: Math.PI * 0.94 });
  kit.add('forest', boardGeo, mats.wood, boardItems, {
    shadow: true,
    receive: true,
    gate: 'pop',
    name: 'forest-boardwalk',
  });

  /* ── 6. 跨路原木拱门 + 林中小屋（跨路净空 8 m 以上） ── */
  const gateGeo = gatewayGeometry(mulberry32(6906));
  // 林中小屋与拱门：叠上共享立面质感（木纹、瓦垄、石基砌缝）
  const gateMat = mats.wood.clone();
  gateMat.onBeforeCompile = (shader) => facadeSurface(shader);
  gateMat.customProgramCacheKey = () => 'forest-gateway-facade';
  kit.add('forest', gateGeo, gateMat, [
    { x: 96, z: 0, y: 0.3, ground: 'terrain', ry: 0 },
    { x: 190, z: 0, y: 0.3, ground: 'terrain', ry: 0.05 },
  ], {
    shadow: true,
    receive: true,
    gate: 'popB',
    name: 'forest-gateway',
  });

  /* ── 餐厅（4 家，与取餐区对齐） ── */
  placeRestaurants(ctx, 'forest');
}
