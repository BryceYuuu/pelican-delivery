// 局部建模与程序化枝叶纹理共用图集。树干保留真实曲面，空气能透过枝叶。
import * as THREE from 'three';
import { mulberry32, smoothstep, TAU } from '../../core/math.js';
import { merge, tubePath, paint } from './kitlib.js';

// 单格提高到 512px：近看的叶片不再糊成一片；整张图集仍然只有 1 张贴图。
const CELL = 512;
const PADDING = 10;        // 格内留白：防止 mipmap 把相邻格子的颜色渗进来
const COLS = 4;
const ROWS = 4;
const ATLAS_WIDTH = CELL * COLS;
const ATLAS_HEIGHT = CELL * ROWS;
const DESIGN = 256;        // 绘制用的设计分辨率，落笔时整体放大到 CELL
const SAFE = 10;           // 设计分辨率下的安全边距（格边留白，防止裁出硬边）
// 单叶贴片表：4×4 片独立的圆叶，灌木 / 绿篱的叶面片直接贴其中一片，
// alpha 裁切之后就是一片带叶脉的真叶子（几何只负责位置与朝向）。
const LEAF_TILE_CELL = 12;
const LEAF_TILE_COLS = 4;
const LEAF_TILE_ROWS = 4;
const LEAF_TILE_PAD = 8;
const DRAW_SCALE = CELL / DESIGN;
const point = (x, y, z) => new THREE.Vector3(x, y, z);
let atlas;

function branchStroke(ctx, color, width, x0, y0, x1, y1, bend) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo((x0 + x1) * 0.5 + bend, (y0 + y1) * 0.5, x1, y1);
  ctx.stroke();
}

/* ───────────── 颜色工具：同种叶片之间的色差靠 HSL 抖动 ───────────── */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 颜色既可以是数字也可以是 '#rrggbb'，统一成数字方便做 HSL 运算。 */
function hexNumber(hex) {
  return typeof hex === 'string' ? parseInt(hex.replace('#', ''), 16) : hex;
}

/**
 * 由卡片位置推出的稳定种子：同一张叶卡每次刷新都拿到同样的色差，
 * 换一批树也不会让同一棵树的配色乱跳。
 */
function positionSeed(v) {
  const s = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

function hexHsl(hex) {
  const hv = hexNumber(hex);
  const r = ((hv >> 16) & 255) / 255;
  const g = ((hv >> 8) & 255) / 255;
  const b = (hv & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

function hslHex(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = ((((h % 360) + 360) % 360) / 60);
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; } else if (hp < 2) { r = x; g = c; }
  else if (hp < 3) { g = c; b = x; } else if (hp < 4) { g = x; b = c; }
  else if (hp < 5) { r = x; b = c; } else { r = c; b = x; }
  const m = l - c / 2;
  const to = (v) => Math.max(0, Math.min(255, Math.round((v + m) * 255))).toString(16).padStart(2, '0');
  return '#' + to(r) + to(g) + to(b);
}

/** 同种叶片之间的色差：色相/饱和/明度各自轻抖，避免整棵树一个颜色。 */
function jitterHex(hex, rnd, dh = 9, ds = 0.09, dl = 0.07) {
  const [h, s, l] = hexHsl(hex);
  return hslHex(h + (rnd() * 2 - 1) * dh,
    clamp01(s + (rnd() * 2 - 1) * ds),
    clamp01(l + (rnd() * 2 - 1) * dl));
}

/**
 * 一片叶子的完整画法：外形轮廓 + 主脉 + 侧脉 + 蜡质高光。
 * 先用暗色画一遍背光面，再叠亮色，叶片才有厚度而不是一片平色。
 */
function leafBlade(ctx, x0, y0, x1, y1, breadth, fill, rnd, opt = {}) {
  const { veins = 4, serrate = 0, rib = true, gloss = 0, lobe = 0, flat = 0 } = opt;
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const nx = -uy, ny = ux;
  const half = breadth * 0.5;
  const steps = 12;
  const edge = (side) => {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const prof = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.78)), 0.9);
      let w = half * prof;
      if (serrate) w *= 1 + serrate * 0.5 * Math.sin(t * 38 + rnd() * 0.4);
      // 裂叶（橡）：边缘起伏成几个大瓣，不再是一枚光滑的椭圆
      if (lobe) w *= 1 + lobe * 0.32 * Math.sin(t * Math.PI * 2.9 + 0.7);
      pts.push([x0 + dx * t + nx * w * side, y0 + dy * t + ny * w * side]);
    }
    return pts;
  };
  const a = edge(1), b = edge(-1);
  ctx.beginPath();
  ctx.moveTo(a[0][0], a[0][1]);
  for (let i = 1; i < a.length; i++) ctx.lineTo(a[i][0], a[i][1]);
  for (let i = b.length - 1; i >= 0; i--) ctx.lineTo(b[i][0], b[i][1]);
  ctx.closePath();
  if (flat) {
    ctx.fillStyle = fill;
    ctx.fill();
  } else {
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, darken(fill, 0.50));
    grad.addColorStop(0.42, fill);
    grad.addColorStop(1, lighten(fill, 0.09));
    ctx.fillStyle = grad;
    ctx.fill();
  }
  if (rib && !flat) {
    // 中脉：偏暖的亮线，不是一层白霜
    ctx.strokeStyle = 'rgba(255,255,246,0.36)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  if (veins > 0 && !flat) {
    ctx.strokeStyle = 'rgba(120,126,94,0.15)';
    ctx.lineWidth = 0.7;
    for (let i = 1; i <= veins; i++) {
      const t = 0.14 + (i / (veins + 1)) * 0.76;
      const px = x0 + dx * t, py = y0 + dy * t;
      const reach = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.78)), 0.9) * half;
      for (const s of [1, -1]) {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo(
          px + ux * reach * 0.32 + nx * reach * s * 0.55,
          py + uy * reach * 0.32 + ny * reach * s * 0.55,
          px + ux * reach * 0.52 + nx * reach * s * 0.94,
          py + uy * reach * 0.52 + ny * reach * s * 0.94,
        );
        ctx.stroke();
      }
    }
  }
  if (gloss > 0 && !flat) {
    ctx.strokeStyle = 'rgba(255,255,236,' + gloss.toFixed(3) + ')';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(x0 + dx * 0.14 + nx * half * 0.26, y0 + dy * 0.14 + ny * half * 0.26);
    ctx.lineTo(x0 + dx * 0.70 + nx * half * 0.16, y0 + dy * 0.70 + ny * half * 0.16);
    ctx.stroke();
  }
}

function leaflet(ctx, x0, y0, x1, y1, breadth, shade) {
  const dx = x1 - x0, dy = y1 - y0, length = Math.hypot(dx, dy);
  const nx = -dy * breadth / length, ny = dx * breadth / length;
  const mx = x0 + dx * 0.39, my = y0 + dy * 0.39;
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(mx + nx, my + ny, x1, y1);
  ctx.quadraticCurveTo(mx - nx, my - ny, x0, y0);
  ctx.fill();
}

const darken = (hex, k) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
const lighten = (hex, k) => '#' + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) + (255 - parseInt(hex.slice(i, i + 2), 16)) * k)).toString(16).padStart(2, '0')).join('');

// 五种叶簇：圆叶 / 尖叶 / 小叶 / 细长叶（柳、橄榄）/ 裂叶（橡）。
// 尺寸按「格」给：一张 256 见方的格子里要装下上百片叶，
// 叶片才够大、够密，卡片贴上去才是一树叶子而不是一张贴图。
const BROADLEAF_SETS = [
  {
    tone: ['#e6e4c8', '#dbe3c0', '#e4e7c9', '#efebcb', '#d0dcb8', '#e0e5c5'],
    len: [19, 28], breadth: [12, 17], veins: 5, serrate: 0.07, gloss: 0.10, lobe: 0,
  },
  {
    tone: ['#e1e3c3', '#d2dcb8', '#dce1c1', '#ebeac8', '#cbd8b2', '#d9e0bc'],
    len: [18, 26], breadth: [9, 14], veins: 6, serrate: 0.20, gloss: 0.12, lobe: 0,
  },
  {
    tone: ['#ecead0', '#dee5c4', '#d5dfbb', '#f1eecc', '#d1dcb7', '#e2e6c3'],
    len: [13, 20], breadth: [7, 11], veins: 4, serrate: 0.26, gloss: 0.09, lobe: 0,
  },
  {
    tone: ['#dde1c1', '#cedab6', '#d6e0be', '#e8ebca', '#c6d6af', '#dbe1bd'],
    len: [22, 32], breadth: [5, 9], veins: 6, serrate: 0.05, gloss: 0.11, lobe: 0,
  },
  {
    tone: ['#e2e1bf', '#d3dcb3', '#dde0ba', '#eae9c3', '#cad5ac', '#dee1b9'],
    len: [20, 29], breadth: [13, 19], veins: 5, serrate: 0.04, gloss: 0.10, lobe: 0.30,
  },
];

/**
 * 把叶片长度收进格子的安全区。
 * 越界的叶片会被隔壁格子采样到（或者在格边切出一条笔直的硬边），
 * 所以每一片叶都要先算一次还能伸多长。
 */
function clampLeaf(px, py, a, want, lw) {
  // 叶缘的锯齿与裂瓣还会再长出去一点，留 30% 余量
  const half = lw * 0.65;
  const cx = Math.min(252 - half, Math.max(4 + half, px));
  const cy = Math.min(252 - half, Math.max(4 + half, py));
  const ca = Math.cos(a), sa = Math.sin(a);
  const limX = Math.abs(ca) < 1e-4 ? 1e9 : (ca > 0 ? (252 - cx) / ca : (cx - 4) / -ca);
  const limY = Math.abs(sa) < 1e-4 ? 1e9 : (sa > 0 ? (252 - cy) / sa : (cy - 4) / -sa);
  const allow = Math.min(limX, limY);
  return { x: cx, y: cy, len: Math.max(4, Math.min(want, allow)) };
}

/**
 * 单叶贴片表：一格 4×4 片独立的圆叶。
 * 每片叶自己带中脉与侧脉；贴到灌木 / 绿篱的叶面片上之后，
 * 那些四边形会变成一片片有轮廓、有叶脉的叶子。
 */
function leafTileSheet(ctx, rnd) {
  const span = (DESIGN - LEAF_TILE_PAD * 2) / LEAF_TILE_COLS;
  for (let r = 0; r < LEAF_TILE_ROWS; r++) {
    for (let c = 0; c < LEAF_TILE_COLS; c++) {
      const x0 = LEAF_TILE_PAD + c * span;
      const y0 = LEAF_TILE_PAD + r * span;
      const cx = x0 + span * 0.5;
      const cy = y0 + span * 0.5;
      const len = span * 0.94;
      const wide = span * 0.76;
      const tone = jitterHex('#e4e6c6', rnd, 13, 0.07, 0.055);
      leafBlade(ctx, cx - len * 0.5, cy, cx + len * 0.5, cy, wide, tone, rnd,
        { veins: 4, serrate: 0.09, gloss: 0.10 });
    }
  }
}

/**
 * 一格叶簇：三层叶片叠成一丛。
 *   底层压暗、中层本色、上层带蜡质高光；三层叶形相同、大小略不同，
 *   轮廓被叶尖切碎，中间不会透光。
 * 叶丛是斜着的一条带 —— 读起来是一根长满叶子的枝，而不是一个球。
 */
function broadleafSpray(ctx, rnd, variant = 0) {
  const set = BROADLEAF_SETS[variant % BROADLEAF_SETS.length];
  const span = set.len[1] - set.len[0];
  const bspan = set.breadth[1] - set.breadth[0];
  const tilt = -0.62;           // 叶丛长轴的方向
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const layers = [
    { n: 88, k: 1.22, tone: 0.74, vein: 0 },
    { n: 96, k: 1.00, tone: 0.97, vein: set.veins },
    { n: 70, k: 0.84, tone: 1.12, vein: set.veins },
  ];
  for (const layer of layers) {
    for (let i = 0; i < layer.n; i++) {
      // 位置：中密外疏的斜椭圆
      const a = rnd() * TAU;
      const rr = Math.pow(rnd(), 0.55);
      const ex = Math.cos(a) * rr * 116;
      const ey = Math.sin(a) * rr * 66;
      const px = 128 + ex * ct - ey * st;
      const py = 128 + ex * st + ey * ct;
      // 叶向：顺着叶丛长轴往外，再随机拧一下
      const dir = tilt + (rnd() - 0.5) * 2.0 + (ex < 0 ? Math.PI : 0);
      const lw = (set.breadth[0] + rnd() * bspan) * layer.k;
      const cl = clampLeaf(px, py, dir, (set.len[0] + rnd() * span) * layer.k, lw);
      const ll = cl.len;
      const base = set.tone[Math.floor(rnd() * set.tone.length)];
      const shade = layer.tone;
      leafBlade(ctx, cl.x, cl.y, cl.x + Math.cos(dir) * ll, cl.y + Math.sin(dir) * ll, lw,
        shade > 1 ? lighten(base, (shade - 1) * 0.5) : darken(base, 1 - shade), rnd,
        {
          veins: layer.vein,
          serrate: set.serrate,
          gloss: shade > 1 ? set.gloss : 0,
          lobe: set.lobe,
          flat: shade < 0.5 ? 1 : 0,
        });
    }
  }
}
// 棕榈的一枚小叶（pinna）。整张图集单元只画一片羽片，
// 羽状缺刻的轮廓交给实体几何（小叶条带），贴图只负责颜色、主脉与叶尖。
function palmSpray(ctx, rnd, variant = 0) {
  const deep = ['#cbd8ac', '#d2dcb4', '#c4d4a6'];
  const mid = ['#e4eac6', '#e8edcb', '#dfe7c0'];
  const tipC = ['#f0f2da', '#f4f5de', '#ecf0d2'];
  const root = deep[variant % deep.length];
  const midC = mid[variant % mid.length];
  const tip = tipC[variant % tipC.length];
  const yMid = 128;
  // 满格底色：羽片的轮廓由实体条带给出，贴图只负责颜色、叶脉与叶尖。
  // 贴着条带的一整格必须是不透明的，否则羽片边缘会被 alpha 裁掉一条白线。
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, root);
  grad.addColorStop(0.26, midC);
  grad.addColorStop(0.68, tip);
  grad.addColorStop(1, '#f6f7e2');
  ctx.fillStyle = grad;
  ctx.fillRect(1, 1, 254, 254);
  // 横向折光：羽片中脉两侧的受光差，边缘压暗、中间提亮
  const across = ctx.createLinearGradient(0, 0, 0, 256);
  across.addColorStop(0, 'rgba(96,108,72,0.42)');
  across.addColorStop(0.30, 'rgba(255,255,214,0.05)');
  across.addColorStop(0.5, 'rgba(255,255,230,0.18)');
  across.addColorStop(0.70, 'rgba(255,255,214,0.05)');
  across.addColorStop(1, 'rgba(96,108,72,0.42)');
  ctx.fillStyle = across;
  ctx.fillRect(1, 1, 254, 254);
  // 中脉：亮脊 + 一侧的暗影，羽片因此有折起来的厚度
  ctx.strokeStyle = 'rgba(40,54,24,0.42)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(0, yMid + 4);
  ctx.lineTo(256, yMid + 4);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,240,0.72)';
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(0, yMid - 2);
  ctx.lineTo(256, yMid - 2);
  ctx.stroke();
  // 侧脉：从中脉成对扇出，羽片有方向感
  for (let i = 1; i < 30; i++) {
    const t = i / 30;
    const x = 4 + t * 248;
    const reach = 122 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.80)), 0.52);
    for (const s of [-1, 1]) {
      ctx.strokeStyle = s > 0 ? 'rgba(126,136,92,0.30)' : 'rgba(255,255,242,0.30)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, yMid);
      ctx.quadraticCurveTo(x + 9, yMid + s * reach * 0.55, x + 19, yMid + s * reach * 0.93);
      ctx.stroke();
    }
  }
  // 叶面细斑与边缘破损：羽片不是一张干净的塑料片
  ctx.fillStyle = 'rgba(150,158,116,0.24)';
  for (let i = 0; i < 30; i++) {
    const t = rnd();
    const x = 4 + t * 248;
    const s = rnd() > 0.5 ? 1 : -1;
    ctx.beginPath();
    ctx.arc(x, yMid + s * (26 + rnd() * 92), 2.0 + rnd() * 3.0, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(176,158,108,0.30)';
  for (let i = 0; i < 12; i++) {
    const t = 0.55 + rnd() * 0.45;
    const x = 4 + t * 248;
    const s = rnd() > 0.5 ? 1 : -1;
    ctx.beginPath();
    ctx.ellipse(x, yMid + s * (40 + rnd() * 78), 3.4 + rnd() * 5.2, 1.6 + rnd() * 2.0, 0, 0, TAU);
    ctx.fill();
  }
}

/** 短针叶束。密枝的末端错位展开，能看到冠层厚度和细针轮廓。 */
function terminalNeedles(ctx, rnd) {
  const colors = ['#e4e6c8', '#cbdcc0', '#dbe2c9', '#d3e0b8', '#c2d6b4', '#e0e4c2'];
  branchStroke(ctx, '#8c8e66', 3.4, 12, 127, 244, 121, -22);
  for (let stem = 0; stem < 31; stem++) {
    const along = 18 + stem * 6.6;
    const t = along / 239;
    const center = 125 + Math.sin(t * 6.1) * 12;
    const radius = Math.pow(Math.sin(Math.PI * t), 0.6) * (47 + rnd() * 55);
    for (const side of [-1, 1]) {
      const tipX = along + (17 + rnd() * 27) * (1.0 - 0.49 * t);
      const tipY = center + side * radius;
      branchStroke(ctx, '#949677', 1.35, along, center, tipX, tipY, -4.6);
      for (let i = 0; i < 12; i++) {
        const u = (i + 1) / 12;
        const x = along + (tipX - along) * u;
        const y = center + (tipY - center) * u;
        const l = (9 + rnd() * 23) * (1.0 - u * 0.42);
        const c = colors[Math.floor(rnd() * colors.length)];
        branchStroke(ctx, c, 1.25 + rnd() * 1.0, x, y, x + l, y + side * (2.7 + rnd() * 12), 2.5);
        branchStroke(ctx, colors[(stem + i) % colors.length], 1.1 + rnd() * 0.9,
          x, y, x - 0.44 * l, y + side * (7 + rnd() * 10), -3.5);
      }
    }
  }
}

// A whole fern frond occupies one atlas cell, including the gaps between pinnae.
function fernSpray(ctx, rnd) {
  const center = x => 137 - Math.sin(x / 240 * 2.4) * 15;
  branchStroke(ctx, '#a6a780', 3, 12, center(12), 244, center(244), -4);
  const colors = ['#dbe4c0', '#e8ecd2', '#d2e0b8', '#c2d6ab'];
  for (let i = 0; i < 22; i++) {
    const x = 28 + i * 9.5;
    const t = i / 22;
    for (const side of [-1, 1]) {
      const length = 95 * Math.pow(1 - t, .64) * (.88 + .12 * rnd());
      const tipX = x + 14 + 19 * (1 - t);
      const tipY = center(x) + side * length;
      branchStroke(ctx, '#a8b38a', 1.7, x, center(x), tipX, tipY, 2);
      for (let j = 0; j < 9; j++) {
        const k = (j + 1) / 10;
        const px = x + (tipX - x) * k, py = center(x) + side * length * k;
        const wing = (3 + 8 * (1 - k)) * (1 - t * .55);
        for (const dir of [-1, 1]) {
          leaflet(ctx, px, py, px + dir * wing + 3, py + side * (5 + wing * .48),
            2.2 + 1.2 * (1 - k), colors[(i + j + (dir + 1)) % colors.length]);
        }
      }
    }
  }
}

// 橡树的叶簇：叶缘带裂瓣，一格里的叶片又大又密，
// 贴到叶卡上才读得出「一树叶子」而不是几张卡片。
function woodlandSpray(ctx, rnd) {
  broadleafSpray(ctx, rnd, 4);
}

/**
 * 颜色外扩：透明像素继承最近的不透明邻居颜色。
 * 叶片是 alpha 裁切的，mipmap 一缩小，未写入的 RGB 会变成白边或黑边；
 * 外扩之后边界颜色连续，远景不再出现闪烁的白框。
 */
function dilateCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const w = canvas.width, h = canvas.height;
  const copy = (dst, src) => { d[dst] = d[src]; d[dst + 1] = d[src + 1]; d[dst + 2] = d[src + 2]; };
  // 横向：左右各扫一遍
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 1; x < w; x++) {
      const i = row + x * 4;
      if (d[i + 3] === 0 && d[i - 4 + 3] !== 0) copy(i, i - 4);
    }
    for (let x = w - 2; x >= 0; x--) {
      const i = row + x * 4;
      if (d[i + 3] === 0 && d[i + 4 + 3] !== 0) copy(i, i + 4);
    }
  }
  // 纵向：上下各扫一遍
  for (let x = 0; x < w; x++) {
    for (let y = 1; y < h; y++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] === 0 && d[i - w * 4 + 3] !== 0) copy(i, i - w * 4);
    }
    for (let y = h - 2; y >= 0; y--) {
      const i = (y * w + x) * 4;
      if (d[i + 3] === 0 && d[i + w * 4 + 3] !== 0) copy(i, i + w * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function botanicalAtlas() {
  if (atlas) return atlas;
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_WIDTH;
  canvas.height = ATLAS_HEIGHT;
  const ctx = canvas.getContext('2d');
  ctx.lineCap = 'round';
  // 0–1 密叶簇 / 2–3、6–7 阔叶 / 4 棕榈 / 5 细长叶 / 8–9 短针叶 / 10 蕨 / 11 裂叶
  // 第三项：是否留安全边距（棕榈必须满格，羽片边缘才不会被 alpha 裁掉）
  const cells = [
    [broadleafSpray, 2, 1], [broadleafSpray, 4, 1],
    [broadleafSpray, 0, 1], [broadleafSpray, 1, 1],
    [palmSpray, 0, 0], [broadleafSpray, 3, 1],
    [broadleafSpray, 0, 1], [broadleafSpray, 2, 1],
    [terminalNeedles, 0, 1], [terminalNeedles, 1, 1], [fernSpray, 0, 1], [woodlandSpray, 0, 1],
    // 第 12 格：单叶贴片表（满格，不能内缩，贴片的格子要严格对齐）
    [leafTileSheet, 0, 0],
  ];
  for (let i = 0; i < cells.length; i++) {
    ctx.save();
    ctx.translate((i % 4) * CELL, Math.floor(i / 4) * CELL);
    // 绘制按 256 的设计分辨率书写，落笔时整体放大到 512：边缘是真正重绘的，不是位图放大
    ctx.scale(DRAW_SCALE, DRAW_SCALE);
    // 留安全边距：内容缩进格子一圈，alpha 裁切就不会在格边切出一条笔直的硬边
    if (cells[i][2]) {
      ctx.translate(SAFE, SAFE);
      const s = (DESIGN - SAFE * 2) / DESIGN;
      ctx.scale(s, s);
    }
    cells[i][0](ctx, mulberry32(4240 + i * 27), cells[i][1]);
    ctx.restore();
    // 清掉格子最外圈：任何越界的内容都不会跑到隔壁格子去
    ctx.save();
    ctx.translate((i % 4) * CELL, Math.floor(i / 4) * CELL);
    ctx.clearRect(0, 0, CELL, 6);
    ctx.clearRect(0, CELL - 6, CELL, 6);
    ctx.clearRect(0, 0, 6, CELL);
    ctx.clearRect(CELL - 6, 0, 6, CELL);
    ctx.restore();
  }
  // 把不透明像素的颜色渗进透明邻域：mipmap 缩小后不会出现白边/黑边
  dilateCanvas(canvas);
  atlas = new THREE.CanvasTexture(canvas);
  atlas.name = 'procedural-tree-leaves';
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 16;
  return atlas;
}

function atlasUv(u, v, index) {
  const cellX = (index % 4) * CELL;
  const cellY = Math.floor(index / 4) * CELL;
  const range = CELL - PADDING * 2;
  return [2 + (cellX + PADDING + u * range) / ATLAS_WIDTH, 1 - (cellY + PADDING + (1 - v) * range) / ATLAS_HEIGHT];
}

/**
 * 单叶贴片表里第 n 片的 uv 矩形。
 * 返回 { x0, x1, y0, y1 }：x 沿叶长，y 跨叶宽。
 * uv.x 仍然落在叶区间（1.5–3.1）内，着色器照样走叶片分支。
 */
export function leafTileUv(index) {
  const tile = ((index % (LEAF_TILE_COLS * LEAF_TILE_ROWS)) + LEAF_TILE_COLS * LEAF_TILE_ROWS)
    % (LEAF_TILE_COLS * LEAF_TILE_ROWS);
  const col = tile % LEAF_TILE_COLS;
  const row = Math.floor(tile / LEAF_TILE_COLS);
  const cellX = (LEAF_TILE_CELL % COLS) * CELL;
  const cellY = Math.floor(LEAF_TILE_CELL / COLS) * CELL;
  const span = (DESIGN - LEAF_TILE_PAD * 2) / LEAF_TILE_COLS;
  const range = CELL - PADDING * 2;
  const dx = LEAF_TILE_PAD + col * span;
  const dy = LEAF_TILE_PAD + row * span;
  return {
    x0: 2 + (cellX + PADDING + (dx * 2 / range) * range) / ATLAS_WIDTH,
    x1: 2 + (cellX + PADDING + ((dx + span) * 2 / range) * range) / ATLAS_WIDTH,
    y0: 1 - (cellY + PADDING + (dy * 2 / range) * range) / ATLAS_HEIGHT,
    y1: 1 - (cellY + PADDING + ((dy + span) * 2 / range) * range) / ATLAS_HEIGHT,
  };
}

export function paintLeafUv(geo, index, swizzle = false) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    uv.setXY(i, ...atlasUv(swizzle ? v : u, swizzle ? u : v, index));
  }
  return geo;
}

export function barkGeometry(path, radii, sides, hex, palm = false) {
  const geo = tubePath(path, radii, sides, hex);
  const uv = geo.attributes.uv;
  const pos = geo.attributes.position;
  const colors = geo.attributes.color;
  for (let i = 0; i < uv.count; i++) {
    const y = pos.getY(i);
    const u = uv.getX(i);
    uv.setXY(i, u + (palm ? 6 : 4), y);
    // 树皮一面更易受光，根部与缝隙带低饱和的褐色。
    const value = 0.81 + Math.sin(u * TAU * 3.0 + y * 0.63) * 0.13 + Math.min(0.13, Math.max(0, y) * 0.10);
    colors.setXYZ(i, colors.getX(i) * value, colors.getY(i) * value, colors.getZ(i) * value);
  }
  return geo;
}

/**
 * 树冠着色：把叶片的法线朝树冠外侧混合（整棵树按一个体积受光，而不是每张卡片各自明暗），
 * 同时按离树冠中心的距离压暗内部的叶片（自遮挡）。就地修改并返回几何体。
 * @param geo    叶片几何体
 * @param crown  树冠中心（局部坐标）
 * @param radius 树冠半径
 * @param blend  法线朝外混合的比例（0 = 保留卡片自身法线）
 */
export function crownShade(geo, crown, radius, blend = 0.7, aoStrength = 1) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const col = geo.attributes.color;
  for (let i = 0; i < pos.count; i++) {
    const ox = pos.getX(i) - crown.x;
    const oy = pos.getY(i) - crown.y;
    const oz = pos.getZ(i) - crown.z;
    const d = Math.hypot(ox, oy, oz);
    const k = d > 1e-5 ? 1 / d : 0;
    const ux = ox * k, uy = oy * k, uz = oz * k;
    if (nrm) {
      const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
      // 卡片法线可能朝内：先翻到朝外的一侧，再混合
      const s = nx * ux + ny * uy + nz * uz < 0 ? -1 : 1;
      const b = 1 - blend;
      nrm.setXYZ(i, nx * s * b + ux * blend, ny * s * b + uy * blend, nz * s * b + uz * blend);
    }
    if (col) {
      // 自遮挡：树冠内部与底部的叶片更暗，外缘与顶部更亮
      const t = Math.min(1, d / Math.max(1e-5, radius));
      const ao = 0.34 + 0.62 * smoothstep(0.10, 0.92, t)
        + 0.17 * (uy > 0 ? uy * uy : uy * 1.5);
      const k2 = 1 + (ao - 1) * aoStrength;
      col.setXYZ(i, col.getX(i) * k2, col.getY(i) * k2, col.getZ(i) * k2);
    }
  }
  if (nrm) nrm.needsUpdate = true;
  if (col) col.needsUpdate = true;
  return geo;
}

/** 只做外法线混合：把整团树冠当成一个体积来受光，不改动顶点色。 */
export function crownNormals(geo, crown, blend = 0.6) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  if (!nrm) return geo;
  for (let i = 0; i < pos.count; i++) {
    const ox = pos.getX(i) - crown.x;
    const oy = pos.getY(i) - crown.y;
    const oz = pos.getZ(i) - crown.z;
    const d = Math.hypot(ox, oy, oz);
    const k = d > 1e-5 ? 1 / d : 0;
    const ux = ox * k, uy = oy * k, uz = oz * k;
    const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
    const s = nx * ux + ny * uy + nz * uz < 0 ? -1 : 1;
    const b = 1 - blend;
    nrm.setXYZ(i, nx * s * b + ux * blend, ny * s * b + uy * blend, nz * s * b + uz * blend);
  }
  nrm.needsUpdate = true;
  return geo;
}

/** 垂直方向的自遮挡：树冠底部压暗、顶部提亮（针叶树用得多）。 */
export function heightShade(geo, y0, y1, dark = 0.42, warm = 0) {
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  if (!col) return geo;
  for (let i = 0; i < pos.count; i++) {
    const t = smoothstep(y0, y1, pos.getY(i));
    const k = dark + (1 - dark) * t;
    let r = col.getX(i) * k, g = col.getY(i) * k, b = col.getZ(i) * k;
    if (warm) {
      // 树冠顶部偏暖偏黄，迎光面更像被照透
      r += r * warm * t * 0.7;
      g += g * warm * t * 0.5;
      b += b * warm * t * 0.1;
    }
    col.setXYZ(i, r, g, b);
  }
  col.needsUpdate = true;
  return geo;
}

function leafCard(start, end, width, tilt, index, tint, arch = 0.16, crown = null, radius = 1, blend = 0.7) {
  const axis = end.clone().sub(start);
  const side = point(-axis.z, 0, axis.x).normalize();
  side.applyAxisAngle(axis.clone().normalize(), tilt).multiplyScalar(width * 0.5);
  const mid = start.clone().lerp(end, 0.53);
  mid.y += arch;
  const positions = [];
  const texcoords = [];
  for (const [u, center, scale] of [[0, start, 0.77], [0.53, mid, 1], [1, end, 0.70]]) {
    for (const v of [0, 1]) {
      positions.push(...center.clone().addScaledVector(side, (v * 2 - 1) * scale).toArray());
      texcoords.push(...atlasUv(u, v, index));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(texcoords, 2));
  geometry.setIndex([0, 3, 2, 0, 1, 3, 2, 5, 4, 2, 3, 5]);
  geometry.computeVertexNormals();
  // 同一棵树上每张叶卡的色相/饱和度都不一样：靠卡片位置推出的稳定种子抖动，
  // 整棵树不再是同一个绿色，颜色过渡更像真实叶片。
  const seed = positionSeed(start.clone().lerp(end, 0.5));
  const varied = jitterHex('#' + hexNumber(tint).toString(16).padStart(6, '0'),
    mulberry32(Math.floor(seed * 65535) + 17), 14, 0.13, 0.055);
  const painted = paint(geometry, varied);
  return crown ? crownShade(painted, crown, radius, blend) : painted;
}

function needleFan(parts, rnd, start, end, girth, accent, count, mainAngle, dress) {
  const spine = end.clone().sub(start);
  const horizontal = Math.max(0.15, Math.hypot(spine.x, spine.z));
  let last = null;
  for (let tip = 0; tip < count; tip++) {
    const angle = mainAngle + (tip - (count - 1) * 0.5) * 0.82 + (rnd() - 0.5) * 0.32;
    const origin = start.clone().lerp(end, 0.08 + 0.58 * tip / Math.max(1, count - 1));
    const reach = horizontal * (0.76 - tip * (0.22 / count)) * (0.73 + rnd() * 0.55);
    const next = origin.clone().add(point(Math.cos(angle) * reach,
      reach * (0.28 + (rnd() - 0.5) * 0.80), Math.sin(angle) * reach));
    const twist = (tip % 2 ? 1 : -1) * (0.52 + rnd() * 0.66);
    // 宽度里已经抽过一次随机数，这里复用它：不额外消耗随机数，树的形状不变
    const w = girth * (0.63 + rnd() * 0.50);
    const card = leafCard(origin, next, w, twist, 8 + tip % 2, accent, reach * 0.16, null, 0, 0);
    parts.push(dress ? dress(card) : card);
    last = { origin, next, angle, reach, girth: w };
  }
  // 松树的针叶簇靠「每束更大更密」取胜，不再额外加卡片：
  // 峰值帧的面数预算已经没有余量（见 t=111 的实测）。
}

/** 稠密的冷杉、老海松和带低枝的山地松。主枝有体积，小针叶簇按不同方向重叠。 */
export function pineTree(rnd, { h = 6.0, spread = 1.72, coastal = false, arched = false, columnar = false } = {}) {
  const lean = (rnd() - 0.45) * (coastal ? 1.65 : 0.72);
  const trunk = t => point(lean * t * t + 0.14 * Math.sin(t * 5.9),
    h * t, arched ? -3.14 * Math.min(1, Math.pow(Math.max(0, t) * 1.59, 1.9)) : 0.29 * t + 0.17 * Math.sin(t * 5));
  const radius = arched ? 0.46 : coastal ? 0.24 : 0.22;
  const ring = arched ? [-0.05, 0.015, 0.09, 0.24, 0.43, 0.60, 0.78, 0.99] : [-0.051, 0.025, 0.12, 0.36, 0.62, 0.97];
  const widths = ring.map(t => Math.max(0.011, radius * (1 - Math.max(0, t) * 0.965)
    + (t < 0.04 ? radius * 0.28 : 0)));
  const bark = coastal ? 0x76634d : arched ? 0x625147 : 0x655647;
  const parts = [barkGeometry(ring.map(trunk), widths, arched ? 9 : 6, bark)];
  if (arched) {
    for (let i = 0; i < 4; i++) {
      const a = i * TAU / 4 + rnd() * 0.54;
      const end = point(Math.cos(a) * (0.63 + rnd() * 0.44), -0.11, Math.sin(a) * (0.64 + rnd() * 0.45));
      parts.push(barkGeometry([trunk(0.030), end.clone().multiplyScalar(0.58).add(point(0,0.12,0)), end],
        [0.175, 0.117, 0.025], 4, 0x574839));
    }
  }

  const colors = coastal ? [0x637850, 0x809257, 0x506548, 0x758651]
    : columnar ? [0x48634b, 0x597349, 0x61794f] : [0x49664e, 0x75915f, 0x5a7757, 0x405e4d];
  const first = arched ? 0.617 : coastal ? 0.465 : columnar ? 0.14 : 0.25;
  const last = coastal ? 0.86 : 0.975;
  // 树冠按轮生层排布：同层的枝条高度接近，层与层之间留出清晰的台阶
  const whorls = arched ? 3 : coastal ? 4 : columnar ? 5 : 5;
  const perWhorl = arched ? 4 : columnar ? 2 : 2;
  const crown = trunk(0.66);
  // 整棵树按一个体积受光，底部更暗、顶部更亮
  const dress = (g) => {
    crownNormals(g, crown, 0.44);
    heightShade(g, h * 0.14, h * 0.96, 0.38, 0.12);
    return g;
  };
  let arm = 0;
  for (let w = 0; w < whorls; w++) {
    const wt = whorls === 1 ? 0 : w / (whorls - 1);
    const count = perWhorl + (w === whorls - 1 ? 1 : 0) + (w === 0 && !coastal && !columnar ? 1 : 0);
    for (let j = 0; j < count; j++) {
      const i = arm++;
      const t = wt;
      const where = first + (last - first) * Math.pow(t, coastal ? 0.82 : 0.87)
        + (rnd() - 0.47) * 0.057;
      const root = trunk(where);
      const angle = i * 2.399963 + (rnd() - 0.5) * 1.0;
      const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
      const length = spread * (coastal
        ? (0.94 + 0.44 * Math.sin(t * 2.88))
        : (1.42 - 1.16 * Math.pow(t, 0.79))) * (0.77 + rnd() * 0.37);
      // 越靠近树顶，枝条越平举；越靠下，枝条越下垂
      const lift = coastal ? length * (0.71 - t * 0.45) : length * (0.04 + t * 0.30);
      const bend = root.clone().add(point(dx * length * 0.57 - dz * length * 0.093, lift * 0.13, dz * length * 0.57 + dx * length * 0.093));
      const tip = root.clone().add(point(dx * length, lift, dz * length));
      if (i < (arched ? 8 : coastal ? 5 : 7)) {
        const base = radius * (arched ? 0.34 : 0.35) * (1 - 0.52 * t);
        // 枝条改成两点直线：省下的一半面数换成针叶簇
        parts.push(barkGeometry([root, tip], [base, 0.010], arched ? 5 : 4, bark));
      }

      const color = colors[Math.floor(rnd() * colors.length)];
      const tuftWidth = length * (coastal ? 1.43 : columnar ? 1.85 : 1.54);
      const bunchCount = arched ? 5 : coastal ? 4 : t < 0.55 ? 4 : 3;
      needleFan(parts, rnd, root.clone().lerp(bend, coastal ? 0.63 : 0.18), tip, tuftWidth,
        color, bunchCount, angle + (i % 2 ? -0.15 : 0.15), dress);

      if (arched && i < 5 || coastal && i < 3) {
        const forkAngle = angle + (i % 2 ? 0.83 : -0.91);
        const fork = bend.clone().add(point(Math.cos(forkAngle) * length * 0.53,
          lift * 0.71 + 0.19, Math.sin(forkAngle) * length * 0.53));
        parts.push(barkGeometry([bend, fork], [radius * 0.16, 0.013], 4, bark));
        needleFan(parts, rnd, bend, fork, tuftWidth * 0.49, colors[i % colors.length],
          arched ? 3 : 2, forkAngle, dress);
      }
    }
  }
  // 顶部收成尖梢：几片逐渐变小的针叶卡片叠成锥形，而不是空秃的树干
  const spire = arched ? 3 : coastal ? 4 : 5;
  for (let i = 0; i < spire; i++) {
    const t0 = (arched ? 0.84 : coastal ? 0.80 : 0.86) + i * 0.052;
    const start = trunk(t0);
    const end = trunk(t0 + 0.085).add(point((rnd() - 0.5) * spread * 0.20, spread * 0.12, (rnd() - 0.5) * spread * 0.20));
    const card = leafCard(start, end, spread * (0.50 - i * 0.055), i * 1.05, 8 + i % 2,
      colors[i % colors.length], 0.10, null, 0, 0);
    parts.push(dress(card));
  }
  return merge(parts);
}

/** 阔叶树用粗细不等的双主干和长有向外分叉的枝梢，形成不规则的立体树冠。 */
export function broadleafTree(rnd, { h = 4.3, spread = 1.7, olive = false } = {}) {
  const parts = [];
  const stalk = [point(0,-0.22,0), point(-0.07,h*0.05,0.02), point(0.08,h*0.28,-0.09), point(-0.13,h*0.52,0.09)];
  const colors = olive ? [0x8c9a72, 0x657953, 0x9ca582, 0x677d61]
    : [0x759253, 0x516d42, 0x899c59, 0x587548, 0x7f9b61];
  const bark = olive ? 0x84755e : 0x837467;
  parts.push(barkGeometry(stalk, [0.25, 0.218, 0.138, 0.079], 7, bark));
  // 树冠整体当成一个体积受光：法线朝外，内部压暗、外缘与顶部提亮
  const crown = point(-0.05, h * 0.74, 0);
  const leafIndex = olive ? [7, 6] : [2, 3, 6, 3];
  const branches = 5;
  for (let branch = 0; branch < branches; branch++) {
    const angle = TAU * branch / branches + (rnd() - 0.5) * 0.62;
    const d = point(Math.cos(angle), 0, Math.sin(angle));
    const start = stalk[2].clone().lerp(stalk[3], rnd());
    const r = spread * (0.52 + rnd() * 0.36);
    const tip = d.clone().multiplyScalar(r);
    tip.y = h * (0.60 + rnd() * 0.28);
    const mid = start.clone().lerp(tip, 0.49);
    mid.y -= h * 0.055;
    parts.push(barkGeometry([start, mid, tip], [0.080, 0.040, 0.010], 4, bark));
    // 每根主枝再分出两支细枝，分叉在树冠缝隙里看得见
    for (let fork = 0; fork < 2; fork++) {
      const fa = angle + (fork ? 0.66 : -0.60) + (rnd() - 0.5) * 0.30;
      const origin = mid.clone().lerp(tip, fork ? 0.24 : 0.60);
      const flen = r * (0.44 + rnd() * 0.26);
      const forkTip = origin.clone().add(point(Math.cos(fa) * flen,
        h * (0.15 + rnd() * 0.13), Math.sin(fa) * flen));
      // 细枝改成两点直线：省下的一半面数全部换成叶卡
      parts.push(barkGeometry([origin, forkTip], [0.030, 0.005], 4, bark));
      // 细枝上挂更多更小的叶簇
      const clusters = 3;
      for (let c = 0; c < clusters; c++) {
        // 沿枝错开、越靠梢越细越垂，簇与簇之间不再整齐
        const along = 0.08 + (c + rnd() * 0.58) * 0.86 / clusters;
        const from = origin.clone().lerp(forkTip, along);
        const a = fa + (c - (clusters - 1) * 0.5) * 0.82 + (rnd() - 0.5) * 0.52;
        const len = r * (0.30 + rnd() * 0.22) * (1 - along * 0.30);
        const end = from.clone().add(point(Math.cos(a) * len,
          (rnd() - 0.34) * len * 0.85 - r * 0.10 * along, Math.sin(a) * len));
        parts.push(leafCard(from, end, len * (1.20 + rnd() * 0.42), (rnd() - 0.5) * 2.5,
          leafIndex[(branch + fork + c) % leafIndex.length], colors[(branch + c) % colors.length],
          len * 0.16, crown, spread * 1.32, 0.70));
        // 簇边补一张更小的叶卡，轮廓更碎、不再是整齐的团块
        const a2 = a + (rnd() - 0.5) * 1.35;
        const end2 = from.clone().add(point(Math.cos(a2) * len * 0.72,
          (rnd() - 0.24) * len * 0.70 - r * 0.08 * along, Math.sin(a2) * len * 0.72));
        const wide2 = len * (0.86 + rnd() * 0.30);
        const tilt2 = (rnd() - 0.5) * 2.5;
        parts.push(leafCard(from, end2, wide2, tilt2,
          leafIndex[(branch + c) % leafIndex.length], colors[(branch + fork + 1) % colors.length],
          len * 0.13, crown, spread * 1.32, 0.70));
        // 簇心再补一张中等叶卡：不消耗随机数，轮廓不变而冠层更厚
        const a3 = a + (a2 > a ? 0.44 : -0.44);
        const l3 = len * 0.62;
        const end3 = from.clone().add(point(Math.cos(a3) * l3,
          (0.26 - 0.34) * l3 * 0.85 - r * 0.05 * along, Math.sin(a3) * l3));
        parts.push(leafCard(from, end3, l3 * 1.05, a3 > a ? 0.8 : -0.8,
          leafIndex[(branch + fork + 2) % leafIndex.length], colors[(branch + c + 1) % colors.length],
          l3 * 0.14, crown, spread * 1.32, 0.70));
      }
    }
  }
  // 树冠顶部补一簇，避免中央出现空洞
  for (let i = 0; i < 4; i++) {
    const a = i * 2.399963 + rnd() * 0.6;
    const from = stalk[3].clone().lerp(crown, 0.28 + i * 0.19 + rnd() * 0.08);
    const len = spread * (0.22 + rnd() * 0.26);
    const end = from.clone().add(point(Math.cos(a) * len * 0.72,
      h * (0.04 + rnd() * 0.09), Math.sin(a) * len * 0.72));
    parts.push(leafCard(from, end, len * (1.05 + rnd() * 0.40), (rnd() - 0.5) * 2.3,
      leafIndex[i % leafIndex.length], colors[i % colors.length],
      len * 0.14, crown, spread * 1.32, 0.70));
  }
  return merge(parts);
}

// Spreading hillside oaks have broad horizontal limbs with foliage at their
// tips, so openings in the crown reveal branches and sky from underneath.
export function woodlandOak(rnd, height, radius) {
  const foot = point(0, -.32, 0);
  const hip = point(-.27, height * .37, .16);
  const fork = point(.13, height * .57, -.12);
  // 树干与枝条的三角形换成叶卡：面数不变，冠层密度上去了
  const parts = [barkGeometry([foot, point(-.09,.55,.04), hip, fork], [.48,.38,.245,.14], 8, 0x796c5e)];
  const palette = [0x6f8c4f, 0x7d9861, 0x557042, 0x648355, 0x94a467];
  // 树冠中心：外法线混合让整团树冠像体积一样受光
  const crown = point(0, height * .60, 0);
  const limbs = 9;
  for (let i = 0; i < limbs; i++) {
    const az = i * 2.39996 + rnd() * .5;
    const reach = radius * (.65 + .35 * rnd()) * (i > limbs - 3 ? .62 : 1);
    const root = hip.clone().lerp(fork, i / limbs);
    const dir = point(Math.cos(az), 0, Math.sin(az));
    const elbow = root.clone().addScaledVector(dir, reach * .49);
    elbow.y += height * (.09 + .08 * rnd());
    const tip = root.clone().addScaledVector(dir, reach);
    tip.y = height * (.70 + .21 * rnd() + (i > limbs - 3 ? .16 : 0));
    parts.push(barkGeometry([root, elbow, tip], [.15 - i * .006,.08,.025], 4, 0x7b7062));
    // 每条主枝再分出三支细枝，枝杈在树冠下看得见
    for (let j = 0; j < 3; j++) {
      const origin = elbow.clone().lerp(tip, .10 + .32 * j);
      const a = az + (j - 1) * .82;
      const end = origin.clone().add(point(Math.cos(a) * radius * .42,
        radius * (.14 + .20 * rnd()), Math.sin(a) * radius * .42));
      // 细枝改成两点直线：省下的一半面数全部换成叶卡
      parts.push(barkGeometry([origin, end], [.042,.008], 4, 0x827464));
      // 更多更小的叶簇：轮廓碎开，透出枝干
      for (let k = 0; k < 4; k++) {
        // 沿枝错开：越靠枝梢卡片越小、越下垂，碎的是外缘而不是整团
        const along = .13 + .25 * k + rnd() * .15;
        const from = origin.clone().lerp(end, along);
        const leafAngle = a + (k - 1.5) * .92 + rnd() * .44;
        const length = radius * (.16 + .30 * (1 - along * .45)) * (.78 + rnd() * .46);
        const droop = -radius * (.10 + .26 * along);
        const to = from.clone().add(point(Math.cos(leafAngle) * length,
          length * (rnd() * .70 - .30) + droop, Math.sin(leafAngle) * length));
        const tilt = (k % 2 ? 1 : -1) * (.28 + rnd() * .94);
        const wide = length * (1.02 + rnd() * .34);
        parts.push(leafCard(from, to, wide, tilt,
          11, palette[(i + j + k) % palette.length], length * .15, crown, radius * 1.12, .66));
        // 同一处再补一张略小的叶卡：不再消耗随机数，树的轮廓因此完全不变
        for (const off of [.30]) {
          const a3 = leafAngle + off;
          const l3 = length * .44;
          const to3 = from.clone().add(point(Math.cos(a3) * l3,
            l3 * 0.10 - radius * .05 * along, Math.sin(a3) * l3));
          parts.push(leafCard(from, to3, l3 * 1.12, off > 0 ? .7 : -.7,
            11, palette[(i + j + k + 1) % palette.length], l3 * .15, crown, radius * 1.12, .66));
        }
      }
    }
  }
  return merge(parts);
}

function foliageShader(shader, color) {
  shader.uniforms.uFoliageAtlas = { value: botanicalAtlas() };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vBotanyUv;\nvarying vec3 vBotanyView;' + (color ? '\nvarying vec3 vLeafNormal;' : ''))
    .replace('#include <uv_vertex>', '#include <uv_vertex>\n vBotanyUv = uv;')
    // 自己带一份视空间坐标：树皮浮雕的法线扰动不依赖具体材质类型
    .replace('#include <project_vertex>', '#include <project_vertex>\n vBotanyView = -mvPosition.xyz;');
  if (color) {
    // 叶片用树冠外法线（见 crownShade），在片元里覆盖双面材质的正反翻转
    shader.vertexShader = shader.vertexShader
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n vLeafNormal = transformedNormal;');
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec2 vBotanyUv;
      varying vec3 vBotanyView;
      ${color ? 'varying vec3 vLeafNormal;' : ''}
      uniform sampler2D uFoliageAtlas;
      ${color ? `
      float barkHash(vec2 s) {
        vec3 q = fract(vec3(s.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float barkNoise(vec2 s) {
        vec2 i = floor(s), f = fract(s);
        vec2 w = f * f * (3.0 - 2.0 * f);
        return mix(mix(barkHash(i), barkHash(i + vec2(1,0)), w.x),
          mix(barkHash(i + vec2(0,1)), barkHash(i + 1.0), w.x), w.y);
      }` : ''}`)
    .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
      // uv.x 用于在同一个网格中区分树皮、针叶和其他布景表面。
      bool isLeaf = vBotanyUv.x > 1.5 && vBotanyUv.x < 3.1;
      // 叶片的亮度场：中脉与侧脉因此有真实的凹凸
      float leafHeight = 0.0;
      if (isLeaf) {
        vec4 leaf = texture2D(uFoliageAtlas, vec2(vBotanyUv.x - 2.0, vBotanyUv.y));
        if (leaf.a < ${color ? '0.28' : '0.38'}) discard;
        leafHeight = dot(leaf.rgb, vec3(0.32, 0.52, 0.16));
        ${color ? `
        // 图集是浅色细节层：明暗由它给出，颜色由顶点色给出，
        // 两个绿色直接相乘会把叶子乘成灰褐色。
        // 叶片自己的冷暖（奶油色 ↔ 淡青绿）在这里被放大成黄绿 ↔ 深绿的差异。
        float leafWarm = clamp((leaf.r - leaf.b) * 3.2, -0.8, 0.8);
        diffuseColor.rgb *= (0.50 + leaf.rgb * 0.66)
          * vec3(1.0 + leafWarm * 0.075, 1.0 + leafWarm * 0.015, 1.0 - leafWarm * 0.065);` : ''}
      }
      ${color ? `
      // ── 树皮：沟槽、细裂片、苔藓与地衣 ──
      float barkMask = step(3.9, vBotanyUv.x);
      bool barkPalm = vBotanyUv.x > 5.8;
      float barkU = fract(vBotanyUv.x) * 6.2831853;
      float barkY = vBotanyUv.y;
      vec2 barkP = vec2(cos(barkU) * 2.6 + sin(barkU) * 1.37, barkY);
      float barkGrain = barkNoise(barkP * vec2(9.0, 0.72));
      float barkFine = barkNoise(barkP * vec2(31.0, 6.25));
      float barkRing = sin(barkY * 21.0 + sin(2.0 * barkU) * 0.78 + barkGrain * 0.83);
      float barkGroove = barkPalm ? smoothstep(0.42, 0.94, barkRing) : smoothstep(0.58, 0.85, barkGrain);
      // 浮雕高度场：沟槽压深、细裂片起伏；棕榈改用干净的环纹
      float barkRingClean = sin(barkY * 21.0 + sin(2.0 * barkU) * 0.78);
      float barkHeight = barkPalm
        ? (barkRingClean * 0.42 + barkFine * 0.10) * barkMask
        : (barkGroove * 0.62 + barkFine * 0.20) * barkMask;
      float barkMoss = smoothstep(0.60, 0.93, barkNoise(barkP * vec2(3.1, 0.95) + 11.3)) * barkMask;
      float barkLichen = smoothstep(0.72, 0.97, barkNoise(barkP * vec2(6.4, 2.1) - 4.7)) * barkMask;
      if (barkMask > 0.5) {
        diffuseColor.rgb *= vec3(0.89 + barkFine * 0.23 - barkGroove * 0.29);
      }` : ''}`);
  if (color) {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        // 叶片用树冠外法线：整棵树按一个体积受光，而不是每张卡片各自明暗
        if (isLeaf) normal = normalize(vLeafNormal);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // 屏幕空间导数放在统一控制流里算，避免在分支内取导数
        vec3 barkViewX = -dFdx(vBotanyView);
        vec3 barkViewY = -dFdy(vBotanyView);
        float barkDx = dFdx(barkHeight);
        float barkDy = dFdy(barkHeight);
        float leafDx = dFdx(leafHeight);
        float leafDy = dFdy(leafHeight);
        // 树皮图案细过一个像素时把浮雕淡出：否则圆柱绕序处的导数会炸成编织纹
        float barkFoot = length(fwidth(barkP * vec2(9.0, 0.72)));
        float barkRelief = 1.0 - smoothstep(0.10, 0.55, barkFoot);
        if (isLeaf) {
          // 叶脉浮雕：按叶片的亮度场扰动法线，中脉与侧脉才不是画上去的线
          float leafFoot = length(fwidth(vBotanyUv * vec2(512.0, 384.0)));
          float leafRelief = 1.0 - smoothstep(0.35, 1.6, leafFoot);
          if (leafRelief > 0.01) {
            vec3 lx = -dFdx(vBotanyView);
            vec3 ly = -dFdy(vBotanyView);
            vec3 gx = cross(ly, normal);
            vec3 gy = cross(normal, lx);
            float jac = dot(lx, gx);
            vec3 agg = gx * leafDx + gy * leafDy;
            normal = normalize(normal - sign(jac) * agg / max(abs(jac), 0.0001) * 0.22 * leafRelief);
          }
        }
        if (barkMask > 0.5) {
          // 树皮浮雕：按高度场的梯度扰动法线，沟槽才有真正的凹凸
          vec3 gradientX = cross(barkViewY, normal);
          vec3 gradientY = cross(normal, barkViewX);
          float jacobian = dot(barkViewX, gradientX);
          vec3 aggregate = gradientX * barkDx + gradientY * barkDy;
          normal = normalize(normal - sign(jacobian) * aggregate / max(abs(jacobian), 0.0001) * 1.05 * barkRelief);
          // 苔藓只长在背光面与低处，地衣更耐晒、铺得更广
          float sunFace = 0.0;
          #if NUM_DIR_LIGHTS > 0
            sunFace = max(dot(normal, directionalLights[0].direction), 0.0);
          #endif
          float damp = 1.0 - smoothstep(0.05, 0.55, sunFace);
          float low = 1.0 - smoothstep(1.0, 4.6, barkY);
          float moss = clamp(barkMoss * damp * (0.28 + 0.72 * low), 0.0, 1.0);
          float lichen = clamp(barkLichen * (0.26 + 0.74 * damp), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.30, 0.19), moss * 0.42);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.72, 0.63), lichen * 0.24);
        }`)
      .replace('#include <opaque_fragment>', `
        // 叶片透光：太阳在叶片背面时透出偏亮的黄绿色，逆光下树冠边缘会发亮
        if (isLeaf) {
          vec3 through = vec3(0.0);
          vec3 wax = vec3(0.0);
          #if NUM_DIR_LIGHTS > 0
          for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
            vec3 L = directionalLights[i].direction;
            float back = max(dot(-normal, L), 0.0);
            // 叶片很薄：太阳斜切过来时也会透出一部分，而不是只有正背面才亮
            float wrap = clamp((dot(-normal, L) + 0.45) / 1.45, 0.0, 1.0);
            float graze = pow(max(dot(-geometryViewDir, L), 0.0), 3.0);
            through += directionalLights[i].color * (0.72 * back + 0.15 * wrap * wrap + 0.34 * graze);
            // 蜡质高光：叶面朝光的一侧有一道窄而亮的反光
            vec3 halfVec = normalize(L + geometryViewDir);
            wax += directionalLights[i].color * pow(max(dot(normal, halfVec), 0.0), 44.0);
          }
          #endif
          outgoingLight += diffuseColor.rgb * through * vec3(1.0, 1.06, 0.50) * 0.27;
          // 反光只落在叶面上，冷白色，不把整片叶子提亮
          outgoingLight += vec3(0.88, 0.95, 0.82) * wax * (0.10 + 0.14 * length(diffuseColor.rgb));
        }
        #include <opaque_fragment>`);
  }
}

export function attachBotany(material, color = true) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  // 固定已有材质键，避免克隆道路或植被材质时混用着色器。
  const previousKey = key();
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    foliageShader(shader, color);
  };
  material.customProgramCacheKey = () => previousKey + (color ? '-botany' : '-botany-depth');
  return material;
}

export function foliageDepth(compile) {
  const depth = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
    shadowSide: THREE.DoubleSide,
  });
  if (compile) depth.onBeforeCompile = compile;
  return attachBotany(depth, false);
}

// 同一套顶点位移应用于颜色和深度通道，树影随枝叶摆动。
export function treeWind(shared, height, strength = 0.24) {
  const maxHeight = { value: height };
  const windStrength = { value: strength };
  return shader => {
    shader.uniforms.uTreeTime = shared.uTime;
    shader.uniforms.uTreeWind = shared.uWind;
    shader.uniforms.uTreeHeight = maxHeight;
    shader.uniforms.uTreeStrength = windStrength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTreeTime, uTreeWind, uTreeHeight, uTreeStrength;
        attribute float aPhase;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float heightRatio = clamp(position.y / uTreeHeight, 0.0, 1.0);
        float crown = heightRatio * heightRatio * uTreeStrength * (0.49 + uTreeWind * 0.63);
        float phase = aPhase + uTreeTime * (0.82 + uTreeWind * 0.33);
        vec2 sway = vec2(sin(phase + position.z * 0.18), cos(phase * 0.74 + 1.34));
        transformed.xz += sway * crown;
        transformed.y += sin(phase * 2.4 + position.x * 0.43) * crown * 0.12;
        // 叶片各自轻颤：只作用在叶卡上（uv.x 落在叶区间），枝干不抖
        float leafCard = step(1.5, uv.x) * step(uv.x, 3.1);
        float flutter = sin(uTreeTime * 3.35 + position.y * 5.1 + position.x * 2.7)
          + 0.62 * sin(uTreeTime * 6.15 + position.z * 6.3 - position.x * 1.9);
        transformed.xz += flutter * leafCard * crown * 0.30;
        transformed.y += flutter * leafCard * crown * 0.05;`);
  };
}
