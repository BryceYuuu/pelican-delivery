// 海边临街建筑样板。局部 +Z 朝街，三栋建筑各自贴合沿路标高。
import * as THREE from 'three';
import { mulberry32, TAU } from '../../core/math.js';
import { NOISE_GLSL } from '../glsl.js';
import { terrainHeight, WALL_Z, groundRise, SIDEWALK_TOP } from '../layout.js';
import { createPizzeriaFinish, createPizzeriaPlaque } from './pizzeriaFinish.js';
import { FRONT_Z, wallPanels, signFace, scallopValance } from './buildings.js';
import { box, cyl, ico, merge, move, paint, place, sph, tubePath } from './kitlib.js';
import { SIGN_ASPECT } from './signs.js';

/** 海滨披萨店的招牌：门前挑出的木牌（牌面是独立实例化网格，跟随当前菜品） */
// 海滨披萨店的招牌：门前挑出的木牌（牌面是独立实例化网格，跟随当前菜品）。
// 牌面要避开门拱的拱心石（拱顶在 y ≈ 3.09），所以抬到拱顶之上、檐口之下。
const PIZZA_SIGN = { x: -2.06, y: 3.36, w: 2.24, h: 2.24 / SIGN_ASPECT, z: 0.62 };

const FINISH = {
  plaster: [0.91, 1, 0],
  stone: [0.79, 0.72, 0],
  tile: [0.65, 0.42, 0],
  wood: [0.61, 0.26, 0],
  cloth: [0.93, 0.2, 0],
  metal: [0.39, 0.07, 0],
  glass: [0.23, 0, 1],
  lamp: [0.42, 0, 2],
  leaf: [0.83, 0, 0],
  plaque: [0.76, 0, 3],
  glow: [0.5, 0, 4],   // 夜里透出暖光的窗内景 / 灯箱背板
};

const C = {
  wood: 0x634430, edge: 0x493524, door: 0x825c40, stone: 0xd5b994, mortar: 0x9b8973,
  cream: 0xe6ccb0, teal: 0x426c65, glass: 0x445657, iron: 0x313736,
  clay: 0xc78262, light: 0xd88a4a, leaf: 0x647445,
};
const STONES = [0xb6a182, 0xc6af8e, 0xc1a688, 0xd1b99a, 0xb79c80, 0xccb594];
const PIZZERIA_TILES = [0xa65b43, 0xb46d51, 0xba6e50, 0xb97658, 0xab634a, 0xbb7658];
const TILES = [0xaa5038, 0xb6593c, 0xc47551, 0xb66247, 0xa9503a, 0xc06a47, 0xc17a55];

function finish(geo, kind) {
  const n = geo.attributes.position.count;
  const values = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) values.set(FINISH[kind], i * 3);
  geo.setAttribute('aFacadeFinish', new THREE.BufferAttribute(values, 3));
  return geo;
}

function piece(parts, kind, w, h, d, x, y, z, color) {
  parts.push(finish(box(w, h, d, x, y, z, color), kind));
}

// 多边形正面有一圈窄倒角，用侧光勾出门拱石与墙脚石的边缘。
function extruded(points, depth, z, color, kind, bevel = 0) {
  const shape = new THREE.Shape();
  shape.moveTo(...points[0]);
  for (const pt of points.slice(1)) shape.lineTo(...pt);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel,
    bevelSegments: 1, steps: 1,
  });
  geo.translate(0, 0, z);
  return finish(paint(geo, color), kind);
}

function cutStone(w, h, x, y, z, hex) {
  const cut = Math.min(w, h) * 0.13;
  const xx = w / 2;
  const yy = h / 2;
  const outline = [
    [-xx + cut, -yy], [xx - cut, -yy], [xx, -yy + cut], [xx, yy - cut],
    [xx - cut, yy], [-xx + cut, yy], [-xx, yy - cut], [-xx, -yy + cut],
  ];
  // 石块贴在砂浆芯材上，背面由芯材遮住，只建正面和向后收的倒角。
  const points = outline.flatMap(([px, py]) => [x + px, y + py, z]);
  for (const [px, py] of outline) points.push(x + px * 0.89, y + py * 0.83, z + 0.063);
  const faces = [];
  const n = outline.length;
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    faces.push(i, next, i + n, next, next + n, i + n);
  }
  for (let i = 1; i < n - 1; i++) faces.push(n, n + i, n + i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  return finish(paint(g, hex), 'stone');
}

/* ─────────────────────────────────────────────────────────────
 * 立面细部套件：只在 70 m 以内绘制，补齐人眼高度上最要紧的层次
 * （角隅石、拱心石、百叶窗、窗台、檐口线脚、落水管箍、开花藤、陶盆）。
 * 全部由低面数盒体拼出，单店控制在 2500 面以内。
 * ───────────────────────────────────────────────────────────── */

/** 一扇百叶窗：门板 + 一排斜叶片 */
function shutterLeaf(parts, x, y, w, h, z, hex) {
  piece(parts, 'wood', w, h, 0.05, x, y, z, hex);
  for (let i = 0; i < 6; i++) {
    parts.push(finish(place(box(w * 0.84, 0.042, 0.028, 0, 0, 0, i % 2 ? 0x6b8a7d : 0x4c7367),
      0.4, 0, 0, x, y - h / 2 + (i + 1) * h / 7, z + 0.034), 'wood'));
  }
}

/** 立面两角的交错角隅石 */
function quoins(parts, w, front, y0, count, hexes) {
  for (const s of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const bw = i % 2 ? 0.19 : 0.33;
      piece(parts, 'stone', bw, 0.27, 0.12, s * (w / 2 - bw / 2 + 0.02), y0 + i * 0.30, front + 0.04,
        hexes[(i + (s > 0 ? 2 : 0)) % hexes.length]);
    }
  }
}

/** 檐下线脚：一道挑出的线脚 + 一排小齿饰 */
function cornice(parts, w, front, y, hex) {
  piece(parts, 'stone', w + 0.10, 0.13, 0.17, 0, y, front + 0.055, hex);
  piece(parts, 'stone', w + 0.22, 0.07, 0.11, 0, y - 0.12, front + 0.035, 0xe4d3b2);
  const n = Math.max(5, Math.round(w / 0.62));
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (i + 0.5) * (w / n);
    piece(parts, 'stone', 0.10, 0.11, 0.10, x, y - 0.21, front + 0.02, 0xd8c6a4);
  }
}

/** 墙上的开花藤：木架 + 叶片 + 少量花苞 */
function floweringVine(parts, x, z, rnd, height = 2.3) {
  for (const s of [-1, 1]) piece(parts, 'wood', 0.036, height, 0.042, x + s * 0.30, height / 2, z, C.wood);
  for (let i = 0; i < 4; i++) piece(parts, 'wood', 0.62, 0.036, 0.034, x, 0.42 + i * (height / 4.6), z, C.door);
  for (let i = 0; i < 9; i++) {
    const y = 0.5 + rnd() * (height - 0.7);
    const dx = (rnd() - 0.5) * 0.55;
    const leaf = ico(0.055 + rnd() * 0.03, 0, 0, 0, 0, i % 2 ? 0x718845 : 0x47683f);
    leaf.scale(0.72, 1.2, 0.34).rotateZ((rnd() - 0.5) * 2.6).translate(x + dx, y, z + 0.05);
    parts.push(finish(leaf, 'leaf'));
    if (i % 3) continue;
    for (let p = 0; p < 2; p++) {
      const flower = ico(0.042 + rnd() * 0.022, 0, 0, 0, 0, p ? 0xc55679 : 0xe58e9c);
      flower.scale(1, 0.85, 0.5).translate(x + dx + (rnd() - 0.5) * 0.1, y + 0.04, z + 0.08);
      parts.push(finish(flower, 'leaf'));
    }
  }
}

/** 陶盆 + 小灌木 */
function shrubPot(parts, x, z, rnd, radius = 0.24) {
  parts.push(finish(cyl(radius, radius * 0.72, 0.40, 9, x, 0.20, z, C.clay), 'tile'));
  parts.push(finish(cyl(radius * 1.05, radius, 0.055, 9, x, 0.39, z, 0xbe7559), 'tile'));
  for (let i = 0; i < 6; i++) {
    const a = rnd() * TAU;
    const rr = radius * (0.2 + rnd() * 0.6);
    parts.push(finish(ico(0.085 + rnd() * 0.05, 0, x + rr * Math.cos(a), 0.55 + rnd() * 0.3,
      z + rr * Math.sin(a), i % 2 ? C.leaf : 0x84955a), 'leaf'));
  }
}

/**
 * 立面细部套件。spec：
 *   w/front     立面宽度与正面 z（局部坐标）
 *   door        { x, w, y0, y1 } 门洞，拱券用 arch: true
 *   windows     [{ x, w, y0, y1 }] 窗洞
 *   shutters    'both' 或 [{ x, w, y0, y1 }] 百叶窗位置
 *   corniceY    檐下线脚的高度（null 表示不做）
 *   vineX       开花藤的位置（不填则不做）
 *   pot         [x, z, r] 陶盆位置
 */
function facadeDetail(parts, spec) {
  const { w, front, rnd, door = null, windows = [], corniceY = null, vineX = null,
    pot = null, pipe = true, shutters = null } = spec;
  quoins(parts, w, front, 0.52, 6, STONES);
  if (corniceY !== null) cornice(parts, w, front, corniceY, 0xe8d8b8);
  for (const win of windows) {
    piece(parts, 'stone', win.w + 0.30, 0.06, 0.12, win.x, win.y0 - 0.125, front + 0.035, 0xeadcbb);
    if (!spec.flowerBox) continue;
    // 窗下的花箱
    piece(parts, 'wood', win.w + 0.12, 0.18, 0.24, win.x, win.y0 - 0.33, front + 0.16, C.wood);
    for (let i = 0; i < 5; i++) {
      const dx = (rnd() - 0.5) * (win.w - 0.2);
      parts.push(finish(ico(0.085 + rnd() * 0.05, 0, win.x + dx, win.y0 - 0.22 + rnd() * 0.08,
        front + 0.18 + rnd() * 0.12, i % 2 ? 0x839447 : 0x5e753d), 'leaf'));
    }
  }
  const leaves = Array.isArray(shutters) ? shutters : (shutters === 'both'
    ? windows.flatMap((win) => [-1, 1].map((s) => ({
      x: win.x + s * (win.w / 2 + 0.08), w: 0.32, y0: win.y0, y1: win.y1,
    }))) : []);
  for (const leaf of leaves) {
    shutterLeaf(parts, leaf.x, (leaf.y0 + leaf.y1) / 2, leaf.w, leaf.y1 - leaf.y0 - 0.02, front + 0.028, C.teal);
  }
  if (door) {
    if (spec.arch) {
      piece(parts, 'stone', 0.30, 0.34, 0.22, door.x, door.y1 + 0.10, front + 0.03, 0xe8d8b8);
      for (const s of [-1, 1]) {
        piece(parts, 'stone', 0.22, 0.16, 0.20, door.x + s * (door.w / 2 + 0.10), door.y1 - 0.44, front + 0.025, 0xdcc9a6);
      }
    } else {
      for (const s of [-1, 1]) {
        piece(parts, 'stone', 0.17, door.y1 - door.y0 + 0.12, 0.16, door.x + s * (door.w / 2 + 0.09),
          (door.y0 + door.y1) / 2, front + 0.035, 0xe0cdab);
      }
      piece(parts, 'stone', door.w + 0.44, 0.16, 0.20, door.x, door.y1 + 0.04, front + 0.05, 0xe8d8b8);
    }
  }
  if (pot) shrubPot(parts, pot[0], pot[1], rnd, pot[2] ?? 0.24);
  if (vineX !== null) floweringVine(parts, vineX, front + 0.10, rnd);
  if (pipe) {
    for (const y of [0.9, 1.9, 2.9]) {
      piece(parts, 'metal', 0.16, 0.05, 0.13, w / 2 - 0.36, y, front + 0.07, C.iron);
    }
  }
}

/** 条纹垂边：一排半圆，颜色随扇形交替（雨篷下沿） */
function stripedValance(width, count, depth, hexA, hexB) {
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
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const a = new THREE.Color(hexA), b = new THREE.Color(hexB);
  for (let i = 0; i < pos.count; i++) {
    const c = Math.floor((pos.getX(i) + half) / step) % 2 ? a : b;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function plinth(parts, w, d, front, rnd) {
  // 下端入地，砂浆心材把独立石块间的小缝接起来。
  piece(parts, 'stone', w + 0.08, 1.94, d + 0.07, 0, -0.58, 0, C.mortar);
  for (const side of [0, 1, 2]) {
    const span = side === 0 ? w : d - 0.06;
    for (let r = 0; r < 2; r++) {
      let x = -span / 2 + 0.075;
      const end = span / 2 - 0.075;
      while (end - x > 0.12) {
        const next = Math.min(end, x + (x === -span / 2 + 0.075 && r ? 0.3 : 0.51 + rnd() * 0.32));
        const y = 0.15 + r * 0.205 + rnd() * 0.018;
        const g = cutStone(next - x - 0.028, 0.187, (x + next) / 2, y, 0,
          STONES[Math.floor(rnd() * STONES.length)]);
        if (side === 0) g.translate(0, 0, front + 0.035);
        else {
          const s = side === 1 ? -1 : 1;
          g.rotateY(s * Math.PI / 2);
          g.translate(s * (w / 2 + 0.035), 0, 0);
        }
        parts.push(g);
        x = next;
      }
    }
  }
  piece(parts, 'stone', w + 0.22, 0.095, 0.21, 0, 0.47, front + 0.014, C.stone);
}

function walls(parts, w, d, h, openings, color, sideOpenings = [], farSideOpenings = []) {
  const front = d * 0.5;
  const thickness = 0.26;
  for (const g of wallPanels(w, 0.37, h, openings, thickness, color)) {
    parts.push(finish(move(g, 0, 0, front - thickness / 2), 'plaster'));
  }
  for (const g of wallPanels(d - thickness, 0.37, h, sideOpenings, thickness, color)) {
    g.rotateY(-Math.PI / 2);
    g.translate(-w / 2 + thickness / 2, 0, -thickness * 0.5);
    parts.push(finish(g, 'plaster'));
  }
  // +X 侧墙同样切成带洞口的墙板：侧面才不会是一整块素墙
  for (const g of wallPanels(d - thickness, 0.37, h, farSideOpenings, thickness, color)) {
    g.rotateY(Math.PI / 2);
    g.translate(w / 2 - thickness / 2, 0, -thickness * 0.5);
    parts.push(finish(g, 'plaster'));
  }
  piece(parts, 'plaster', w - 2 * thickness, h - 0.37, thickness, 0, (h + 0.37) / 2, -front + thickness / 2, color);
}

// 同一片屋面使用连续基层，瓦片独立铺设并在檐口露出厚度。
function tiledRoof(parts, w, d, h, pitch, rnd, wallColor, detailed = false) {
  const half = d / 2 + 0.32;
  const across = w + 0.68;
  const slope = Math.tan(pitch * Math.PI / 180);
  const riseAtWall = d / 2 * slope;
  const hip = detailed ? across / 2 - half : across / 2;
  const eave = h + riseAtWall - half * slope;
  const peak = h + riseAtWall;
  if (detailed) {
    const shell = new THREE.BufferGeometry();
    shell.setAttribute('position', new THREE.Float32BufferAttribute([
      -across / 2, eave, half, across / 2, eave, half,
      across / 2, eave, -half, -across / 2, eave, -half,
      -hip, peak, 0, hip, peak, 0,
    ], 3));
    shell.setIndex([0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 3, 5, 3, 4, 5, 3, 0, 4]);
    shell.computeVertexNormals();
    parts.push(finish(paint(shell, C.edge), 'wood'));
    // 屋面底板：屋面壳是单面片，从下面看必须补一层，否则筒瓦缝里会透出天空
    const soffit = new THREE.BufferGeometry();
    soffit.setAttribute('position', new THREE.Float32BufferAttribute([
      -across / 2, eave - 0.03, half, across / 2, eave - 0.03, half,
      across / 2, eave - 0.03, -half, -across / 2, eave - 0.03, -half,
      -hip, peak - 0.05, 0, hip, peak - 0.05, 0,
    ], 3));
    soffit.setIndex([0, 4, 1, 1, 4, 5, 1, 5, 2, 2, 5, 3, 3, 5, 4, 3, 4, 0]);
    soffit.computeVertexNormals();
    parts.push(finish(paint(soffit, 0x5a3a28), 'wood'));
    for (const s of [-1, 1]) {
      piece(parts, 'wood', across, 0.17, 0.14, 0, eave - 0.071, s * (half - 0.07), 0x603924);
      // 檐口封板：瓦端之间会直接看到天空，用一块板把缝堵住
      piece(parts, 'wood', across, 0.27, 0.10, 0, eave + 0.085, s * (half - 0.15), 0x4a3020);
      piece(parts, 'metal', across, 0.075, 0.11, 0, eave - 0.185, s * (half - 0.03), C.iron);
      piece(parts, 'wood', 0.13, 0.17, half * 2, s * (across / 2 - 0.078), eave - 0.071, 0, 0x603924);
      for (let z = -d / 2; z <= d / 2 + 0.02; z += 0.53) {
        piece(parts, 'wood', 0.42, 0.15, 0.14, s * (w / 2 + 0.105), eave - 0.108, z, C.wood);
      }
    }
  }
  for (const s of [-1, 1]) {
    if (!detailed) {
      const g = box(across, 0.13, half * Math.hypot(1, slope), 0, 0, 0, C.edge);
      g.rotateX(s * Math.atan(slope));
      g.translate(0, peak - half * slope * 0.5, s * half * 0.5);
      parts.push(finish(g, 'wood'));
      // 檐口封板：同上加檐的做法
      piece(parts, 'wood', across, 0.27, 0.10, 0, eave + 0.085, s * (half - 0.15), 0x4a3020);
      const cap = extruded([[-d / 2, h - 0.015], [d / 2, h - 0.015], [0, peak]], 0.20, -0.1, wallColor, 'plaster');
      cap.rotateY(Math.PI / 2);
      cap.translate(s * (w / 2 - 0.1), 0, 0);
      parts.push(cap);
    }
    for (let x = -w / 2; x < w / 2 + 0.06; x += 0.53) {
      if (detailed) {
        const bracket = [
          [-0.087, h - 0.13], [-0.087, h - 0.285], [-0.038, h - 0.32],
          [0.087, h - 0.295], [0.087, h - 0.13],
        ];
        const beam = extruded(bracket, 0.52, d / 2 - 0.14, x % 0.5 > 0.25 ? 0x76533a : C.wood, 'wood', 0.012);
        if (s < 0) beam.rotateY(Math.PI);
        beam.translate(x, 0, 0);
        parts.push(beam);
      } else {
        piece(parts, 'wood', 0.14, 0.15, 0.43, x, h - 0.12, s * (d / 2 + 0.11), C.wood);
      }
    }
  }

  const positions = [], colors = [], indices = [];
  const lengths = Math.ceil(half / 0.46);
  const widths = Math.ceil(across / 0.41);
  const tileWidth = across / widths;
  const rowDepth = half / lengths;
  const facets = detailed ? 7 : 5;
  const tone = new THREE.Color();
  function rowTile(x0, rowStart, span, side, ridge, endPitch = false, tint = null, skirt = 0.045) {
    const start = positions.length / 3;
    const palette = detailed ? PIZZERIA_TILES : TILES;
    const pick = tint === null ? palette[Math.floor(rnd() * palette.length)] : tint;
    tone.set(pick);
    const localLift = 0.006 + rnd() * 0.018;
    for (let j = 0; j <= 1; j++) {
      const t = j;
      for (let i = 0; i <= facets; i++) {
        const u = i / facets;
        const arch = Math.sin(Math.PI * u);
        const nominalX = ridge ? x0 + span * t : x0 + tileWidth * (u - 0.5);
        const run = Math.max(0, rowStart + span * t);
        const widthAtRun = (endPitch ? 0 : hip) + (detailed ? Math.min(run, half + 0.02) : 0);
        const x = !detailed || ridge ? nominalX : THREE.MathUtils.clamp(nominalX, -widthAtRun, widthAtRun);
        const z = ridge ? (u - 0.5) * 0.34 : side * run;
        const y = peak - Math.abs(z) * slope
          + (ridge ? 0.10 : 0.071) + arch * (ridge ? 0.082 : detailed ? 0.155 : 0.102)
          + localLift + (1 - t) * 0.016;
        const shade = detailed ? (0.74 + 0.29 * arch) * (j === 1 ? 0.89 : 1.03) : (0.85 + 0.16 * arch) * (j === 1 ? 0.89 : 1.06);
        if (endPitch) positions.push(side * hip + z, y, -x);
        else positions.push(x, y, z);
        colors.push(tone.r * shade, tone.g * shade, tone.b * shade);
      }
    }
    for (let i = 0; i < facets; i++) {
      const a = start + i;
      const b = a + facets + 1;
      if (side > 0 && !ridge) indices.push(a, b, a + 1, a + 1, b, b + 1);
      else indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
    if (!ridge) {
      const end = start + facets + 1;
      const skirtBase = positions.length / 3;   // 端面裙边的起点（别和形参 skirt 混名）
      for (let i = 0; i <= facets; i++) {
        const k = (end + i) * 3;
        positions.push(positions[k], positions[k + 1] - skirt, positions[k + 2]);
        colors.push(tone.r * 0.56, tone.g * 0.56, tone.b * 0.56);
      }
      for (let i = 0; i < facets; i++) {
        const a = end + i, b = skirtBase + i;
        if (side > 0) indices.push(a, b, a + 1, b, b + 1, a + 1);
        else indices.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  for (const side of [-1, 1]) {
    for (let row = 0; row < lengths; row++) {
      for (let i = 0; i < widths; i++) {
        const x = -across / 2 + (i + 0.5) * tileWidth;
        const rowEnd = (row + 1) * rowDepth + 0.02;
        const eaveSkirt = row === lengths - 1 ? 0.17 : 0.045;
        if (!detailed || Math.abs(x) - tileWidth * 0.5 < hip + rowEnd) {
          rowTile(x, row * rowDepth - 0.014, rowDepth + 0.025, side, false, false, null, eaveSkirt);
        }
        if (detailed && Math.abs(x) - tileWidth * 0.5 < rowEnd) {
          rowTile(x, row * rowDepth - 0.014, rowDepth + 0.025, side, false, true, null, eaveSkirt);
        }
      }
    }
  }
  // 脊梁：压住两坡瓦之间的缝，否则从街上能看穿到天空
  piece(parts, 'wood', hip * 2 + 0.06, 0.13, 0.42, 0, peak + 0.04, 0, 0x53351f);
  const ridgeWidth = hip * 2;
  const ridgeCount = Math.ceil(ridgeWidth / 0.43);
  for (let i = 0; i < ridgeCount; i++) {
    rowTile(-hip + i * ridgeWidth / ridgeCount, 0, ridgeWidth / ridgeCount + 0.075, 1, true);
  }
  if (detailed) {
    for (const xSide of [-1, 1]) for (const zSide of [-1, 1]) {
      const crest = Array.from({ length: 8 }, (_, i) => {
        const run = half * i / 7;
        return new THREE.Vector3(xSide * (hip + run), peak - run * slope + 0.16, zSide * run);
      });
      parts.push(finish(tubePath(crest, crest.map(() => 0.071), 7, 0xa66048), 'tile'));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  parts.push(finish(geo, 'tile'));
  return riseAtWall;
}

function opening(x, y, w, h) {
  return { x0: x - w / 2, x1: x + w / 2, y0: y, y1: y + h };
}

function windowAssembly(parts, hole, front, { shutter = false, open = false } = {}) {
  const { x0, x1, y0, y1 } = hole;
  const w = x1 - x0;
  const h = y1 - y0;
  const x = (x0 + x1) / 2;
  const y = (y0 + y1) / 2;
  const z = front - 0.24;
  piece(parts, 'stone', w + 0.23, 0.14, 0.33, x, y0 - 0.045, front - 0.045, C.cream);
  piece(parts, 'stone', w + 0.17, 0.12, 0.17, x, y1 + 0.035, front - 0.05, C.stone);
  for (const s of [-1, 1]) {
    piece(parts, 'wood', 0.075, h, 0.085, x + s * (w / 2 - 0.035), y, z, C.wood);
    piece(parts, 'wood', w - 0.12, 0.075, 0.085, x, y + s * (h / 2 - 0.035), z, C.wood);
    if (!shutter) continue;
    const fx = x + s * (w * 0.70);
    piece(parts, 'wood', w * 0.29, h * 0.94, 0.048, fx, y, front + 0.013, C.teal);
    for (let i = 0; i < 7; i++) {
      piece(parts, 'wood', w * 0.258, 0.038, 0.027, fx, y0 + (i + 1) * h / 8, front + 0.049,
        i % 2 ? 0x66857a : 0x4e776c);
    }
  }
  piece(parts, 'wood', 0.054, h - 0.10, 0.07, x, y, z + 0.007, C.door);
  piece(parts, 'wood', w - 0.10, 0.045, 0.07, x, y + h * 0.18, z + 0.007, C.wood);
  if (!open) piece(parts, 'glass', w, h, 0.047, x, y, z - 0.068, C.glass);
}

function chimney(parts, x, base, z, h, rnd) {
  piece(parts, 'stone', 0.82, h, 0.72, x, base + h / 2, z, C.mortar);
  for (let row = 0; row < 5; row++) {
    const y = base + h * (row + 0.53) / 5;
    const shift = row % 2 === 0 ? -0.06 : 0.07;
    for (const [cx, width] of [[x - 0.20 + shift / 2, 0.36 + shift], [x + 0.20 + shift / 2, 0.36 - shift]]) {
      parts.push(cutStone(width, h / 5 - 0.027, cx, y, z + 0.361, STONES[Math.floor(rnd() * STONES.length)]));
    }
    piece(parts, 'stone', 0.063, h / 5 - 0.023, 0.66, x - 0.43, y, z, STONES[row % STONES.length]);
  }
  const top = base + h;
  piece(parts, 'stone', 1.02, 0.12, 0.91, x, top + 0.04, z, C.cream);
  for (const u of [-1, 1]) for (const v of [-1, 1]) {
    piece(parts, 'tile', 0.12, 0.24, 0.12, x + u * 0.34, top + 0.21, z + v * 0.29, C.clay);
  }
  piece(parts, 'tile', 1.03, 0.11, 0.87, x, top + 0.36, z, C.clay);
}

function tiledEntrance(parts, x, front, color) {
  const spring = 2.08;
  const radius = 0.82;
  const outside = 1.01;
  const top = spring + radius;
  const steps = 9;

  // 把洞口顶部补成真实的半圆轮廓，拱石自己组成有厚度的门廊。
  for (let i = 0; i < steps; i++) {
    const a = Math.PI * i / steps;
    const b = Math.PI * (i + 1) / steps;
    const p = [x + radius * Math.cos(a), spring + radius * Math.sin(a)];
    const q = [x + radius * Math.cos(b), spring + radius * Math.sin(b)];
    parts.push(extruded([q, p, [p[0], top + 0.002], [q[0], top + 0.002]], 0.26, front - 0.26, color, 'plaster'));
    const at = a + 0.011;
    const bt = b - 0.011;
    const ring = [
      [x + radius * Math.cos(at), spring + radius * Math.sin(at)],
      [x + outside * Math.cos(at), spring + outside * Math.sin(at)],
      [x + outside * Math.cos(bt), spring + outside * Math.sin(bt)],
      [x + radius * Math.cos(bt), spring + radius * Math.sin(bt)],
    ];
    parts.push(extruded(ring, 0.22, front - 0.095, STONES[i % STONES.length], 'stone', 0.013));
  }
  for (const s of [-1, 1]) {
    const px = x + s * 0.91;
    for (let row = 0; row < 5; row++) {
      piece(parts, 'stone', 0.20, 0.318, 0.24, px, 0.535 + 0.33 * row, front + 0.025, STONES[(row + 2) % STONES.length]);
    }
    piece(parts, 'stone', 0.29, 0.13, 0.29, px, 2.06, front + 0.036, C.cream);
    piece(parts, 'stone', 0.30, 0.16, 0.28, px, 0.42, front + 0.02, C.stone);
    piece(parts, 'plaster', 0.12, 2.45, 0.64, x + s * 0.75, 1.56, front - 0.37, 0xac8a60);
  }
  piece(parts, 'plaster', 1.50, 0.16, 0.68, x, 2.55, front - 0.38, 0xab8358);
  const doorFront = front - 0.67;
  piece(parts, 'wood', 1.29, 2.13, 0.09, x, 1.40, doorFront - 0.035, C.wood);
  for (const s of [-1, 1]) {
    piece(parts, 'wood', 0.53, 0.68, 0.04, x + s * 0.30, 0.89, doorFront + 0.024, C.door);
    piece(parts, 'glass', 0.46, 0.88, 0.04, x + s * 0.30, 1.76, doorFront + 0.024, 0x645b49);
    piece(parts, 'wood', 0.037, 0.89, 0.046, x + s * 0.30, 1.76, doorFront + 0.04, C.edge);
    piece(parts, 'wood', 0.46, 0.038, 0.046, x + s * 0.30, 1.72, doorFront + 0.04, C.edge);
  }
  piece(parts, 'stone', 2.2, 0.24, 0.74, x, 0.06, front + 0.32, C.stone);
  piece(parts, 'stone', 2.0, 0.17, 0.57, x, 0.255, front + 0.16, C.cream);
}

function awning(parts, x, y, front, w) {
  const pos = [], color = [], index = [];
  const panels = 12;          // 条纹数
  const cols = panels * 4;    // 每条纹 4 列顶点，条纹边界才是硬的
  const dark = new THREE.Color(0x2f4f3a), light = new THREE.Color(0xded6b6);
  function strip(t, u, edge) {
    const wave = Math.cos(u * Math.PI * panels) * (0.006 + 0.019 * t);
    pos.push(x + (u - 0.5) * w, y - t * 0.58 - Math.sin(Math.PI * t) * 0.08 + wave - edge,
      front + 0.02 + t * 1.12);
    const band = Math.floor(u * panels) % 2;
    const tone = (band ? light : dark).clone().multiplyScalar(0.9 + 0.16 * (1 - t) + edge * 0.9);
    color.push(tone.r, tone.g, tone.b);
  }
  for (const [t, edge] of [[0, 0], [0.34, 0], [0.68, 0], [1, 0], [1, 0.15]]) {
    for (let i = 0; i <= cols; i++) strip(t, i / cols, edge);
  }
  for (let row = 0; row < 4; row++) for (let i = 0; i < cols; i++) {
    const a = row * (cols + 1) + i;
    const b = a + cols + 1;
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  parts.push(finish(geo, 'cloth'));
  for (const side of [-1, 1]) {
    const bx = x + side * w * 0.47;
    const pts = [[bx, y - 0.87, front + 0.02], [bx, y - 0.63, front + 0.66], [bx, y - 0.57, front + 1.12]];
    parts.push(finish(tubePath(pts.map(p => new THREE.Vector3(...p)), [0.031, 0.026, 0.026], 5, C.iron), 'metal'));
  }
  // 篷布前缘的扇形垂边：一排半圆挂在波浪布的下沿
  parts.push(finish(stripedValance(w * 0.96, 12, 0.045, 0xded6b6, 0x3d6047).translate(x, y - 0.71, front + 1.16), 'cloth'));
}

/** 露台上的 A 字菜单牌（斜板 + 黑板面 + 粉笔字） */
function coastalMenuBoard(parts, x, z, ry, hex) {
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
    parts.push(finish(gg, 'wood'));
  }
}

/** 侧墙上的空调外机：风扇格栅 + 支架 */
function coastalAcUnit(parts, x, y, z) {
  piece(parts, 'metal', 0.36, 0.3, 0.5, x, y, z, 0x8a857b);
  parts.push(finish(place(cyl(0.12, 0.12, 0.03, 8, 0, 0, 0, C.iron), 0, 0, Math.PI / 2, x - 0.19, y, z), 'metal'));
  for (let i = 0; i < 4; i++) {
    piece(parts, 'metal', 0.02, 0.2, 0.05, x - 0.2, y, z - 0.17 + i * 0.11, C.iron);
  }
  for (const sz of [-1, 1]) {
    piece(parts, 'metal', 0.05, 0.17, 0.04, x + 0.2, y - 0.08, z + sz * 0.18, C.iron);
  }
}

function lamp(parts, x, y, front) {
  // 墙上的挑臂 + 倒锥灯罩 + 露在罩下的灯泡
  const pts = [
    [x, y, front], [x, y + 0.19, front + 0.13],
    [x, y + 0.2, front + 0.25], [x, y + 0.13, front + 0.27],
  ];
  parts.push(finish(tubePath(pts.map(p => new THREE.Vector3(...p)), [0.028, 0.026, 0.024, 0.022], 5, C.iron), 'metal'));
  parts.push(finish(cyl(0.085, 0.185, 0.11, 9, x, y + 0.075, front + 0.27, 0x7b6f5c), 'metal'));
  parts.push(finish(sph(0.062, 8, 6, x, y + 0.005, front + 0.27, 0xffd09a), 'lamp'));
}

function planter(parts, x, z, radius, rnd, y = 0.07) {
  parts.push(finish(cyl(radius, radius * 0.69, 0.42, 9, x, y + 0.20, z, C.clay), 'tile'));
  parts.push(finish(cyl(radius * 1.06, radius, 0.06, 9, x, y + 0.40, z, 0xbe7559), 'tile'));
  for (let i = 0; i < 7; i++) {
    const a = rnd() * TAU;
    const rr = radius * (0.25 + rnd() * 0.66);
    const h = 0.19 + rnd() * 0.32;
    parts.push(finish(ico(0.10 + rnd() * 0.055, 0, x + rr * Math.cos(a), y + 0.45 + h,
      z + rr * Math.sin(a), i % 2 ? C.leaf : 0x84955a), 'leaf'));
  }
}

function floweringTrellis(parts, x, z, rnd) {
  for (const s of [-1, 1]) piece(parts, 'wood', 0.039, 2.47, 0.045, x + s * 0.33, 1.49, z, C.wood);
  for (let i = 0; i < 5; i++) piece(parts, 'wood', 0.72, 0.04, 0.037, x, 0.45 + i * 0.5, z, C.door);
  const stem = Array.from({ length: 6 }, (_, i) =>
    new THREE.Vector3(x - 0.18 + 0.15 * Math.sin(i * 1.08), 0.42 + 0.47 * i, z + 0.045));
  parts.push(finish(tubePath(stem, stem.map((_, i) => 0.043 - i * 0.005), 5, C.leaf), 'leaf'));
  for (let i = 0; i < 42; i++) {
    const y = 0.64 + rnd() * 2.2;
    const dx = (rnd() - 0.5) * (0.33 + y * 0.25);
    const z0 = z + 0.05 + rnd() * 0.16;
    const leaf = ico(0.056 + rnd() * 0.037, 0, 0, 0, 0, i % 2 ? 0x718845 : 0x47683f);
    leaf.scale(0.72, 1.25, 0.33).rotateZ((rnd() - 0.5) * 2.8).translate(x + dx, y, z0);
    parts.push(finish(leaf, 'leaf'));
    if (i % 2) continue;
    for (let petal = 0; petal < 3; petal++) {
      const angle = petal * TAU / 3 + i;
      const flower = ico(0.043 + rnd() * 0.026, 0, 0, 0, 0, (i + petal) % 3 ? 0xc55679 : 0xe58e9c);
      flower.scale(1, 0.85, 0.48).translate(x + dx + 0.05 * Math.cos(angle), y + 0.047 * Math.sin(angle), z0 + 0.033);
      parts.push(finish(flower, 'leaf'));
    }
  }
}

function pizzeria(w, d, h, rnd) {
  const parts = [];
  const front = d / 2;
  const entryX = -2.06;
  const wall = 0xe6bf84;
  const windows = [opening(0.53, 1.02, 1.44, 1.34), opening(2.21, 1.02, 1.44, 1.34)];
  const sides = [opening(-1.20, 1.02, 0.58, 1.08), opening(0.08, 1.02, 0.58, 1.08)];
  walls(parts, w, d, h, [opening(entryX, 0.38, 1.64, 2.52), ...windows], wall, sides);
  plinth(parts, w, d, front, rnd);
  tiledEntrance(parts, entryX, front, wall);
  for (const hole of windows) windowAssembly(parts, hole, front, { open: true });
  const glazing = [];
  for (const hole of sides) windowAssembly(glazing, hole, w / 2);
  for (const geo of glazing) {
    geo.rotateY(-Math.PI / 2);
    geo.translate(0, 0, -0.13);
    parts.push(geo);
  }

  // 橱窗后保留实物的前后层次，日光照进浅色内墙，灯下有餐桌与杯碟。
  // 内墙用 glow 饰面：白天是木色挡板，夜里透出暖黄的室内光。
  piece(parts, 'glow', 3.92, 1.90, 0.16, 1.43, 1.73, front - 1.21, 0x956945);
  piece(parts, 'wood', 3.88, 0.16, 0.11, 1.43, 1.35, front - 1.115, 0xa16c45);
  piece(parts, 'wood', 3.83, 0.052, 0.85, 1.43, 0.96, front - 0.71, 0x805439);
  for (const x of [0.55, 2.19]) {
    piece(parts, 'wood', 0.79, 0.086, 0.52, x, 1.15, front - 0.68, C.door);
    piece(parts, 'wood', 0.088, 0.43, 0.088, x, 0.95, front - 0.68, C.edge);
    for (const dx of [-0.25, 0.24]) {
      parts.push(finish(cyl(0.084, 0.074, 0.023, 8, x + dx, 1.21, front - 0.57, 0xe8ddd0), 'stone'));
      parts.push(finish(cyl(0.041, 0.033, 0.082, 8, x + dx * 0.81, 1.25, front - 0.68, 0xb07b55), 'tile'));
    }
    for (const dx of [-0.47, 0.48]) {
      piece(parts, 'wood', 0.055, 0.40, 0.043, x + dx, 1.31, front - 0.85, C.door);
      piece(parts, 'wood', 0.16, 0.04, 0.06, x + dx, 1.36, front - 0.85, C.door);
      piece(parts, 'wood', 0.16, 0.04, 0.06, x + dx, 1.46, front - 0.85, C.door);
    }
    piece(parts, 'glass', 1.38, 0.31, 0.023, x, 2.18, front - 0.315, 0x655c49);
    piece(parts, 'metal', 0.014, 0.37, 0.014, x, 2.26, front - 0.69, C.iron);
    parts.push(finish(cyl(0.061, 0.19, 0.097, 10, x, 2.07, front - 0.69, 0x4b3e32), 'metal'));
    parts.push(finish(cyl(0.122, 0.085, 0.033, 10, x, 2.003, front - 0.69, 0xffcb8c), 'lamp'));
  }
  for (const x of [0.52, 2.21]) {
    piece(parts, 'wood', 1.02, 0.19, 0.26, x, 0.87, front + 0.09, C.wood);
    for (let i = 0; i < 6; i++) {
      const dx = -0.46 + rnd() * 0.91;
      parts.push(finish(ico(0.09 + rnd() * 0.055, 0, x + dx, 0.99 + rnd() * 0.10,
        front + 0.15 + rnd() * 0.13, i % 2 ? 0x839447 : 0x5e753d), 'leaf'));
      if (i < 4) {
        const leaf = ico(0.15, 0, 0, 0, 0, i % 2 ? 0x6e8737 : 0x51753b);
        leaf.scale(0.45, 1.22, 0.38).rotateZ((rnd() - 0.5) * 1.2).translate(x + dx, 0.77 - rnd() * 0.08, front + 0.24);
        parts.push(finish(leaf, 'leaf'));
      }
    }
  }
  awning(parts, 1.43, 3.17, front, 3.46);
  lamp(parts, -0.73, 2.59, front);
  lamp(parts, entryX, 2.56, front - 0.39);
  // 招牌：门前挑出的木牌 + 铁斜撑（牌面由独立招牌网格绘制，跟随该店当前出品的菜）
  piece(parts, 'glow', PIZZA_SIGN.w + 0.34, PIZZA_SIGN.h + 0.3, 0.04,
    PIZZA_SIGN.x, PIZZA_SIGN.y, front + 0.52, 0xffb765);
  piece(parts, 'wood', PIZZA_SIGN.w + 0.12, PIZZA_SIGN.h + 0.09, 0.09,
    PIZZA_SIGN.x, PIZZA_SIGN.y, front + 0.56, C.wood);
  piece(parts, 'metal', PIZZA_SIGN.w + 0.18, 0.06, 0.1,
    PIZZA_SIGN.x, PIZZA_SIGN.y + PIZZA_SIGN.h / 2 + 0.08, front + 0.56, C.iron);
  for (const sx of [-1, 1]) {
    const bx = PIZZA_SIGN.x + sx * PIZZA_SIGN.w * 0.36;
    const brace = tubePath([
      new THREE.Vector3(bx, PIZZA_SIGN.y - 0.46, front + 0.06),
      new THREE.Vector3(bx, PIZZA_SIGN.y - PIZZA_SIGN.h / 2 - 0.03, front + 0.52),
    ], [0.03, 0.03], 4, C.iron);
    parts.push(finish(brace, 'metal'));
  }
  // 落水管
  piece(parts, 'metal', 0.1, h - 0.9, 0.1, w / 2 - 0.36, (h - 0.9) / 2 + 0.42, front + 0.07, C.iron);
  // 侧墙的空调外机
  coastalAcUnit(parts, -w / 2 - 0.19, h - 0.72, front - 0.45);
  // 门边的菜单牌
  coastalMenuBoard(parts, -0.62, front + 0.66, 0.3, C.wood);
  planter(parts, -3.10, front + 0.35, 0.25, rnd);
  planter(parts, 2.84, front + 0.38, 0.25, rnd);
  floweringTrellis(parts, -3.05, front + 0.11, rnd);

  const rise = tiledRoof(parts, w, d, h, 23, rnd, wall, true);
  chimney(parts, -w * 0.27, h + rise * 0.52, -0.48, 1.12, rnd);

  // 立面细部：只在 70 m 以内绘制（角隅石、拱心石、百叶、窗台、檐下线脚、陶盆）
  const detail = [];
  facadeDetail(detail, {
    w, front, rnd,
    door: { x: entryX, w: 1.64, y0: 0.38, y1: 2.90 },
    windows: [
      { x: 0.53, w: 1.44, y0: 1.02, y1: 2.36 },
      { x: 2.21, w: 1.44, y0: 1.02, y1: 2.36 },
    ],
    shutters: [
      { x: -0.27, w: 0.32, y0: 1.04, y1: 2.34 },
      { x: 3.01, w: 0.32, y0: 1.04, y1: 2.34 },
    ],
    arch: true,
    corniceY: h - 0.34,
    pot: [3.22, front + 0.52, 0.22],
  });
  return { geo: merge(parts), detail: merge(detail) };
}

function home({ w, d, h, wall, pitch, tall }, rnd) {
  const parts = [];
  const front = d / 2;
  const doorX = tall ? -w * 0.22 : w * 0.22;
  const door = opening(doorX, 0.40, 0.95, 1.97);
  const windows = [opening(-doorX, 1.05, 0.91, tall ? 1.25 : 1.03)];
  if (tall) {
    windows.push(opening(-w * 0.25, 3.29, 0.90, 1.20), opening(w * 0.25, 3.22, 0.90, 1.29));
  } else {
    windows.push(opening(-w * 0.17, 2.70, 0.64, 0.63));
  }
  // 侧墙开一扇小窗：骑过去时侧面不再是素墙
  const sideHole = opening(0, 1.42, 0.66, 0.86);
  walls(parts, w, d, h, [door, ...windows], wall, [sideHole], [sideHole]);
  plinth(parts, w, d, front, rnd);
  for (const win of windows) windowAssembly(parts, win, front, { shutter: win.y0 < 2 || tall });
  // 侧窗与侧墙落水管
  for (const s of [-1, 1]) {
    const sideWin = [];
    windowAssembly(sideWin, sideHole, w / 2, { shutter: true });
    for (const geo of sideWin) {
      geo.rotateY(s * Math.PI / 2);
      geo.translate(0, 0, -0.13);
      parts.push(geo);
    }
    piece(parts, 'metal', 0.1, h - 0.86, 0.1, s * (w / 2 + 0.05), (h - 0.86) / 2 + 0.40, -d * 0.30, C.iron);
    for (const y of [1.05, 2.15]) {
      piece(parts, 'metal', 0.16, 0.05, 0.13, s * (w / 2 + 0.06), y, -d * 0.30, C.iron);
    }
  }
  piece(parts, 'wood', 0.96, 1.97, 0.075, doorX, 1.38, front - 0.27, C.wood);
  piece(parts, 'wood', 0.68, 0.91, 0.04, doorX, 1.02, front - 0.219, C.door);
  piece(parts, 'glass', 0.62, 0.56, 0.04, doorX, 1.87, front - 0.219, C.glass);
  piece(parts, 'stone', 1.28, 0.19, 0.54, doorX, 0.263, front + 0.15, C.cream);
  lamp(parts, doorX + (tall ? 0.59 : -0.59), 2.51, front);
  planter(parts, doorX + (tall ? 0.80 : -0.80), front + 0.22, 0.20, rnd);
  const rise = tiledRoof(parts, w, d, h, pitch, rnd, wall);
  chimney(parts, w * 0.24, h + rise * 0.49, -0.31, tall ? 0.69 : 0.49, rnd);
  // 邻居小楼的细部：角隅石 + 檐下线脚
  const detail = [];
  facadeDetail(detail, { w, front, rnd, corniceY: h - 0.30, pipe: false });
  return { geo: merge(parts), detail: merge(detail) };
}

function markShop(geo, value) {
  geo.setAttribute('aPizzeria', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(value), 1));
  return geo;
}

function piazza(front, worldX, rnd) {
  const parts = [];
  const farEdge = front + (WALL_Z - FRONT_Z);
  const depth = farEdge - front - 0.018;
  const deck = SIDEWALK_TOP - terrainHeight(worldX, FRONT_Z) + groundRise(worldX);
  piece(parts, 'stone', 7.79, 0.99, depth, 0, deck - 0.48, front + depth / 2, C.mortar);
  const rowDepth = depth / 4;
  for (let row = 0; row < 4; row++) {
    const z = front + rowDepth * (row + 0.5);
    for (let left = -3.89; left < 3.8;) {
      const next = Math.min(3.89, left + (left === -3.89 && row % 2 ? 0.42 : 0.63 + rnd() * 0.22));
      piece(parts, 'stone', next - left - 0.009, 0.082, rowDepth - 0.014, (next + left) * 0.5,
        deck + 0.008, z, STONES[Math.floor(rnd() * STONES.length)]);
      left = next;
    }
  }
  const paving = merge(parts);
  const positions = paving.attributes.position;
  const base = groundRise(worldX);
  for (let i = 0; i < positions.count; i++) {
    positions.setY(i, positions.getY(i) + groundRise(worldX + positions.getX(i)) - base);
  }
  paving.computeVertexNormals();
  return markShop(paving, 1);
}

export function coastalRestaurantSample({ w, d, h }, localX) {
  const rnd = mulberry32(85323);
  const built = pizzeria(w, d, h, rnd);
  const shop = markShop(built.geo, 1);
  const shopDetail = markShop(built.detail, 1);
  const neighbors = [
    { dx: 6.42, dz: 0.17, geometry: home({ w: 4.64, d: 3.85, h: 5.26, wall: 0xdeccaf, pitch: 27, tall: true }, rnd) },
    { dx: 11.75, dz: -0.17, geometry: home({ w: 4.67, d: 3.95, h: 3.57, wall: 0xcc9a77, pitch: 24, tall: false }, rnd) },
  ];
  const z = FRONT_Z - d / 2;
  return {
    geo(slotX) {
      const x = slotX + localX;
      const y = terrainHeight(x, z);
      return merge([shop, piazza(d / 2, x, mulberry32(853)), ...neighbors.map(({ dx, dz, geometry }) =>
        markShop(move(geometry.geo.clone(), dx, terrainHeight(x + dx, z + dz) - y, dz), 0))]);
    },
    // 立面细部：与主体同一套局部坐标，只在 70 m 以内绘制
    detail(slotX) {
      const x = slotX + localX;
      const y = terrainHeight(x, z);
      return merge([shopDetail, ...neighbors.map(({ dx, dz, geometry }) =>
        markShop(move(geometry.detail.clone(), dx, terrainHeight(x + dx, z + dz) - y, dz), 0))]);
    },
    bulbs: [],
    signX: PIZZA_SIGN.x,
    signW: PIZZA_SIGN.w,
    signH: PIZZA_SIGN.h,
    signY: PIZZA_SIGN.y,
    signZ: d / 2 + PIZZA_SIGN.z,
  };
}

// 从样板复用石基、真窗洞和屋檐。店招仍走公共招牌图集（kit/signs.js，按当前菜品选格）。
// Split indigo linen over the doorway, and a pair of warm ribbed paper lamps.
function noodleFront(parts,w,front,doorX) {
  piece(parts,'wood',w+.34,.14,.84,0,3.02,front+.25,C.edge);
  for(let i=0;i<4;i++){
    const x=doorX+(i-1.5)*.35;
    const cloth=new THREE.PlaneGeometry(.337,.55,5,3);
    const p=cloth.attributes.position,uv=cloth.attributes.uv;
    for(let k=0;k<p.count;k++){
      const u=uv.getX(k),v=uv.getY(k);
      p.setZ(k,.035*Math.cos(6*u+i)+.068*(1-v)*(1-v));
      p.setY(k,p.getY(k)+.028*Math.sin(Math.PI*u+i)*(1-v));
    }
    cloth.computeVertexNormals();
    parts.push(finish(paint(cloth, i%2?0x354e61:0x425b69).translate(x,2.67,front+.51),'cloth'));
  }
  for(const x of [-w*.43,w*.424]){
    const z=front+.49;
    parts.push(finish(cyl(.015,.015,.15,6,x,2.88,z,C.iron),'metal'));
    const profile=[[.08,0],[.17,.05],[.205,.12],[.205,.32],[.17,.40],[.08,.45]];
    const paper=new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),14);
    parts.push(finish(paint(paper,0xe9ac72).translate(x,2.36,z),'lamp'));
    for(const y of [.035,.113,.20,.30,.418]){
      const rad=(y<.05||y>.40)?.151:.205;
      parts.push(finish(cyl(rad+.004,rad+.004,.016,14,x,2.36+y,z,0x86604a),'wood'));
    }
  }
  for(const x of [0.16,w*.33]){
    for(const off of [-.32,-.16,.16,.32]) piece(parts,'wood',.027,1.28,.06,x+off,1.635,front-.198,C.wood);
    parts.push(finish(cyl(.137,.070,.11,10,x,1.294,front-.44,0xc5c3a0),'tile'));
  }
}

export function coastalShopVariant({ id, w, d, h }, seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  const front = d / 2;
  const cafe = id === 'cafe';
  const noodles = id === 'ramen';
  const wall = noodles ? 0xd5c8af : cafe ? 0xddba94 : 0xe2d3b5;
  const trim = noodles ? 0x594435 : cafe ? 0x556d62 : 0x2d6462;
  const door = opening(-w * 0.25, 0.39, 1.08, 2.19);
  const windows = [opening(0.16, 0.94, 1.12, 1.39), opening(w * 0.33, 0.94, 1.07, 1.39)];
  // 侧墙开一扇小窗：骑过去时侧面不会再是一整块素墙
  const sideHole = opening(0, 1.28, 0.60, 0.82);
  walls(parts, w, d, h, [door, ...windows], wall, [sideHole], [sideHole]);
  plinth(parts, w, d, front, rnd);
  windows.forEach((hole) => windowAssembly(parts, hole, front, { shutter: cafe, open: true }));
  // 侧窗（两侧）与侧墙落水管
  for (const s of [-1, 1]) {
    const sideWin = [];
    windowAssembly(sideWin, sideHole, w / 2, { open: true });
    for (const geo of sideWin) {
      geo.rotateY(s * Math.PI / 2);
      geo.translate(0, 0, -0.13);
      parts.push(geo);
    }
    piece(parts, 'metal', 0.1, h - 0.7, 0.1, s * (w / 2 + 0.05), (h - 0.7) / 2 + 0.42, -d * 0.28, C.iron);
    for (const y of [1.05, 2.05]) {
      piece(parts, 'metal', 0.15, 0.05, 0.12, s * (w / 2 + 0.055), y, -d * 0.28, C.iron);
    }
  }
  const dx = (door.x0 + door.x1) * 0.5;
  piece(parts, 'stone', 1.39, 0.22, 0.51, dx, 0.235, front + 0.14, C.cream);
  piece(parts, 'stone', 1.32, 0.145, 0.18, dx, 2.66, front - 0.025, C.stone);
  piece(parts, 'wood', 1.10, 2.13, 0.075, dx, 1.47, front - 0.26, trim);
  piece(parts, 'glass', 0.76, 1.04, 0.045, dx, 1.83, front - 0.205, 0x615943);
  piece(parts, 'wood', 0.045, 1.06, 0.06, dx, 1.83, front - 0.169, trim);
  for (const hole of windows) {
    const x = (hole.x0 + hole.x1) / 2;
    // 窗内景：白天是木色挡板，夜里透出暖光
    piece(parts, 'glow', 1.24, 1.46, 0.12, x, 1.67, front - 0.82, 0x977153);
    piece(parts, 'wood', 0.73, 0.07, 0.48, x, 1.20, front - 0.48, C.wood);
    parts.push(finish(cyl(0.13, 0.095, 0.042, 8, x, 1.98, front - 0.58, 0xffd09a), 'lamp'));
  }
  // 招牌：木牌 + 面片（面片是独立实例化网格，跟随该店当前出品的菜）
  // 牌面露在雨篷 / 挂帘杆之上，骑行时整块牌子看得清。
  const signBottom = cafe ? 2.7 : (noodles ? 3.13 : 2.9);
  const face = signFace({ bottom: signBottom, top: h - 0.06, maxW: w * 0.6 });
  // 灯箱背板：夜里招牌四周透出暖光
  piece(parts, 'glow', face.w + 0.38, face.h + 0.3, 0.04, w * 0.13, face.y, front + 0.012, 0xffb765);
  piece(parts, 'wood', face.w + 0.22, face.h + 0.1, 0.10, w * 0.13, face.y, front + 0.038, trim);
  // 招牌斜撑 + 落水管
  for (const sx of [-1, 1]) {
    const bx = w * 0.13 + sx * face.w * 0.34;
    const brace = tubePath([
      new THREE.Vector3(bx, Math.max(signBottom, face.y - face.h / 2 - 0.26), front - 0.02),
      new THREE.Vector3(bx, face.y - face.h / 2 - 0.05, front + 0.05),
    ], [0.028, 0.028], 4, C.iron);
    parts.push(finish(brace, 'metal'));
  }
  piece(parts, 'metal', 0.1, h - 0.6, 0.1, w / 2 - 0.36, (h - 0.6) / 2 + 0.44, front + 0.07, C.iron);
  if (cafe) {
    tiledRoof(parts, w, d, h, 25, rnd, wall);
  } else {
    piece(parts, 'wood', w + 0.24, 0.16, d + 0.26, 0, h + 0.04, 0, trim);
    piece(parts, 'plaster', w, 0.34, 0.20, 0, h + 0.25, front - 0.095, wall);
    piece(parts, 'stone', w + 0.25, 0.10, 0.26, 0, h + 0.44, front - 0.075, C.cream);
    for (const x of [-w * 0.33, w * 0.33]) {
      piece(parts, 'plaster', 0.28, 0.40, d, x, h + 0.21, 0, wall);
    }
    if (noodles) noodleFront(parts,w,front,dx);
    else awning(parts, w * 0.17, 2.83, front, w * 0.49);
  }
  planter(parts, -w * 0.43, front + 0.22, 0.23, rnd);
  planter(parts, w * 0.41, front + 0.28, 0.23, rnd);
  lamp(parts, dx - 0.47, 2.82, front);
  lamp(parts, dx + 0.47, 2.82, front);
  // 侧墙的空调外机 + 屋檐天沟
  coastalAcUnit(parts, -w / 2 - 0.19, h - 0.72, front - 0.45);
  piece(parts, 'metal', w + 0.2, 0.07, 0.1, 0, h - 0.06, front + 0.06, C.iron);
  // 露台上的菜单牌
  coastalMenuBoard(parts, Math.min(w * 0.33 + 0.92, w / 2 - 0.36), front + 0.56, -0.26, trim);
  // 立面细部：只在 70 m 以内绘制
  const detail = [];
  facadeDetail(detail, {
    w, front, rnd,
    door: { x: dx, w: 1.08, y0: 0.39, y1: 2.58 },
    windows: windows.map((hole) => ({
      x: (hole.x0 + hole.x1) / 2, w: hole.x1 - hole.x0, y0: hole.y0, y1: hole.y1,
    })),
    shutters: cafe ? null : 'both',
    corniceY: cafe ? h - 0.30 : h - 0.12,
    flowerBox: true,
    pot: cafe ? null : [w / 2 - 0.58, front + 0.46, 0.23],
  });
  return {
    geo: markShop(merge(parts), 1), detail: () => markShop(merge(detail), 1), bulbs: [],
    signX: w * 0.13, signW: face.w, signH: face.h, signY: face.y, signZ: front + 0.097,
  };
}

export function coastalArchitectureMaterial(shared) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0 });
  const finishMap = createPizzeriaFinish();
  const plaque = createPizzeriaPlaque();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPizzeriaFinish = { value: finishMap };
    shader.uniforms.uPizzeriaPlaque = { value: plaque };
    shader.uniforms.uCoastalNight = shared.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aFacadeFinish;
        attribute float aPizzeria;
        varying vec3 vFacadeFinish, vFacadePoint;
        varying float vStreetFacing, vPizzeria;
        varying vec2 vPizzeriaUV;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vFacadeFinish = aFacadeFinish;
        vPizzeria = aPizzeria;
        vPizzeriaUV = uv;
        vFacadePoint = position;
        vStreetFacing = smoothstep(0.1, 0.92, normal.z);
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vFacadeFinish, vFacadePoint;
        varying float vStreetFacing, vPizzeria;
        varying vec2 vPizzeriaUV;
        uniform float uCoastalNight;
        uniform sampler2D uPizzeriaFinish, uPizzeriaPlaque;
        ${NOISE_GLSL}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec2 surface = vec2(vFacadePoint.x + vFacadePoint.z * 0.87, vFacadePoint.y + vFacadePoint.z * 0.32);
        float close = 1.0 - smoothstep(0.042, 0.19, length(fwidth(surface)));
        float coarse = vnoise(surface * vec2(1.5, 1.1));
        float trowel = vnoise(surface * vec2(3.4, 2.1));
        float fine = vnoise(surface * 22.0);
        float grain = vFacadeFinish.y;
        float flake = smoothstep(0.60, 0.77, 0.66 * vnoise(surface * 5.3) + 0.34 * coarse);
        float patina = smoothstep(0.36, 0.72, vnoise(surface * vec2(5.8, 1.12)));
        // 墙脚返潮：越贴近地面越脏、越偏灰绿
        float damp = (1.0 - smoothstep(0.30, 1.5, vFacadePoint.y)) * (0.42 + 0.58 * patina);
        // 檐下顺墙流下的雨痕
        float streak = smoothstep(0.58, 0.96, vnoise(vec2(surface.x * 8.0, surface.y * 0.45)))
          * smoothstep(4.0, 1.4, vFacadePoint.y);
        float tone = 1.0 + grain * ((coarse - 0.48) * 0.22 + (trowel - 0.5) * 0.13
          + (fine - 0.5) * 0.07 * close - 0.30 * damp - 0.12 * streak);
        diffuseColor.rgb *= tone;
        // 抹灰剥落处露出底下的砖：砖红 + 横向砖缝 + 竖向错缝
        float bcourse = abs(fract(surface.y * 12.0) - 0.5);
        float bperp = abs(fract(surface.x * 5.2 + floor(surface.y * 12.0) * 0.5) - 0.5);
        float bjoint = smoothstep(0.05, 0.18, min(bcourse, bperp));
        vec3 brick = vec3(0.50, 0.25, 0.16) * (0.76 + 0.42 * vnoise(surface * 17.0)) * (0.46 + 0.54 * bjoint);
        diffuseColor.rgb = mix(diffuseColor.rgb, brick, flake * grain * 0.46);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.80, 0.81, 0.72), damp * 0.5 * grain);
        roughnessFactor = clamp(vFacadeFinish.x + grain * (fine - 0.45) * close * 0.09, 0.14, 1.0);
        float relief = close * grain * (coarse * 0.0045 + trowel * 0.0030 + fine * 0.0007 + flake * 0.0012);
        if (vPizzeria > 0.5 && grain > 0.05) {
          vec4 finish = texture2D(uPizzeriaFinish, surface * vec2(0.58, 0.54) + vec2(0.13, 0.32));
          float plaster = smoothstep(0.82, 0.98, grain);
          float exposed = finish.g * (0.22 + 0.64 * damp + 0.18 * patina);
          float timber = 1.0 - smoothstep(0.07, 0.10, abs(grain - 0.26));
          float rough = (finish.r - 0.5) * 0.34 + (finish.a - 0.5) * 0.20;
          diffuseColor.rgb *= 1.0 + rough * (0.55 + grain * 0.58) + timber * (finish.b - 0.5) * 0.31;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.76, 0.67, 0.55), exposed * plaster);
          diffuseColor.rgb *= 1.0 - plaster * damp * 0.11;
          relief += close * ((finish.r - 0.48) * (0.018 + 0.028 * grain)
            - exposed * plaster * 0.016 + timber * finish.b * 0.010);
          roughnessFactor = clamp(roughnessFactor + (finish.a - 0.46) * 0.22 + exposed * 0.11, 0.12, 1.0);
        }
        if (vFacadeFinish.z > 2.5 && vFacadeFinish.z < 3.5) diffuseColor.rgb *= texture2D(uPizzeriaPlaque, vPizzeriaUV).rgb;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 dxSurface = dFdx(-vViewPosition);
        vec3 dySurface = dFdy(-vViewPosition);
        vec3 tangentX = cross(dySurface, normal);
        vec3 tangentY = cross(normal, dxSurface);
        float volume = dot(dxSurface, tangentX);
        vec3 bumps = sign(volume) * (dFdx(relief) * tangentX + dFdy(relief) * tangentY);
        normal = normalize(max(abs(volume), 1e-7) * normal - bumps);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // 朝街的灰泥和石材带一点来自浅色铺面的反弹光。
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.135, 0.110, 0.088)
          * smoothstep(0.56, 0.83, vFacadeFinish.y) * vStreetFacing * (1.0 - uCoastalNight);
        if (vFacadeFinish.z > 3.5) {
          // 窗内景 / 灯箱背板：夜里透出暖光，白天只是一块普通背板
          totalEmissiveRadiance += vec3(1.0, 0.66, 0.34) * uCoastalNight * 1.35
            * mix(0.35, 1.0, vStreetFacing);
        } else if (vFacadeFinish.z > 1.5 && vFacadeFinish.z < 2.5) {
          totalEmissiveRadiance += vec3(0.92, 0.49, 0.22) * mix(0.14, 1.25, uCoastalNight);
        } else if (vFacadeFinish.z > 0.5 && vFacadeFinish.z < 1.5) {
          float edge = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          float reflection = 0.38 + 0.6 * edge * edge;
          totalEmissiveRadiance += vec3(0.052, 0.072, 0.073) * reflection;
          // 夜里玻璃后面透出室内的灯光
          totalEmissiveRadiance += vec3(0.78, 0.47, 0.22) * uCoastalNight * 0.5
            * mix(0.3, 1.0, vStreetFacing);
        }`);
  };
  mat.customProgramCacheKey = () => 'coastal-street-architecture';
  return mat;
}
