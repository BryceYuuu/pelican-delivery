import { windowRoom } from '../windowRooms.js';
// 欧洲小镇布景（Stage 2，正午）：
//   海侧（z < -6.9）—— 石板广场 + 喷泉 + 市集摊位 + 教堂钟楼 + 码头渔舟 + 粉彩滨水民居；
//   靠山侧（z > 6.8）—— 梯田式联排小楼 + 石阶小巷 + 葡萄架 + 橄榄树与柏树；
//   跨路 —— 石拱门（路面净空 ≥ 8 m），是沿路节奏的地标。
// 坐标均为“槽位内坐标”：x ∈ [0, 240)，z 即世界 z，y 向上。
import * as THREE from 'three';
import { mulberry32, TAU } from '../../../core/math.js';
import {
  PAL, merge, box, cyl, ico, oct, tubePath, place, move, paint, canopyGeometry, surfaceFinish,
} from '../kitlib.js';
import { pitchedRoof, facadeEnsure, facadeMaterial, facadeSurface } from '../buildings.js';
import { archSpandrel, archedPanel, facing, stoneArch } from '../masonry.js';
import {
  cypressGeometry, sailGeometry, benchProp, planterProp, pottedPlantProp, bollardProp,
  binProp, signPostProp, cafeSetProp,
} from '../props.js';
import { placeRestaurants } from './restaurants.js';
import { attachBotany, foliageDepth, broadleafTree } from '../botany.js';

/* ───────────────────────── 基础件 ───────────────────────── */

/** 沿 z 挤出的多边形棱柱（pts 为 [x,y] 逆时针序列） */
function prism(pts, d, x, y, z, hex) {
  const n = pts.length;
  const hd = d / 2;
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
  return paint(g, hex).translate(x, y, z);
}

/** 山墙棱柱：轮廓与 pitchedRoof 的屋面底面对齐，两端不留缝 */
function gable(w, d, h, pitchDeg, overhang, x, hex, thick = 0.32) {
  const pitch = (pitchDeg * Math.PI) / 180;
  const half = d / 2 + overhang;
  const rise = half * Math.tan(pitch);
  const hw = d / 2;
  const under = (z) => h + (half - Math.abs(z)) * Math.tan(pitch) - 0.05;
  const pts = [
    [-hw, h - 0.5], [hw, h - 0.5], [hw, under(hw)], [0, h + rise + 0.02], [-hw, under(hw)],
  ];
  // 转到 zy 平面：山墙位于建筑端面，宽度沿进深（z）方向
  return place(prism(pts, thick, 0, 0, 0, hex), 0, Math.PI / 2, 0, x, 0, 0);
}

/** 可按实例换色的墙面材质：纯白墙面（顶点色 = 1）被实例色替换 */
function tintedBody() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aTint;\nvarying vec3 vTint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vTint = aTint;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTint;')
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'if ( min( min( vColor.r, vColor.g ), vColor.b ) > 0.995 ) diffuseColor.rgb = vTint;',
        ].join('\n'),
      );
    surfaceFinish(shader, true);
    // 叠加共享立面质感：粉彩墙面上也要有灰泥的斑驳、返潮与雨痕
    facadeSurface(shader);
  };
  mat.customProgramCacheKey = () => 'town-tint-finish-facade';
  return mat;
}

function tintOf(hex) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

// 以交叠的瓦面和错落的陶瓦颜色组成完整的坡屋顶。
function clayCourses(parts, w, d, y, steepness, eave, seed) {
  const rnd = mulberry32(seed);
  const cols = Math.ceil(w / 0.69);
  const rows = 3;
  const half = d / 2 + eave;
  const colors = [0xa35a3a, 0xa96140, 0xb8704d, 0xa45e45, 0xc47c55, 0xa76347, 0xb46c45];
  const positions = [];
  const shades = [];
  const indices = [];
  const tint = new THREE.Color();
  for (const side of [-1, 1]) {
    for (let j = 0; j < rows; j++) {
      const near = j * half / rows;
      const far = (j + 1) * half / rows;
      for (let col = 0; col < cols; col++) {
        const step = (w + eave * 2) / cols;
        const left = -w / 2 - eave + col * step;
        const a = positions.length / 3;
        tint.setHex(colors[Math.floor(rnd() * colors.length)]);
        for (const [dx, run, lift] of [[0, near, 0.014], [step - 0.014, near, 0.014],
          [step - 0.014, far + 0.027, 0.061], [0, far + 0.027, 0.061]]) {
          positions.push(left + dx, y + (half - run) * steepness + lift, side * run);
          shades.push(tint.r, tint.g, tint.b);
        }
        if (side > 0) indices.push(a, a + 2, a + 1, a, a + 3, a + 2);
        else indices.push(a, a + 1, a + 2, a, a + 2, a + 3);
      }
    }
  }
  const tiles = new THREE.BufferGeometry();
  tiles.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  tiles.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  tiles.setIndex(indices);
  tiles.computeVertexNormals();
  parts.push(tiles);
}

function windowedWall(parts, width, bottom, top, front, door, windows, wall) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, bottom);
  shape.lineTo(door.x0, bottom);
  shape.lineTo(door.x0, door.y1);
  shape.lineTo(door.x1, door.y1);
  shape.lineTo(door.x1, bottom);
  shape.lineTo(width / 2, bottom);
  shape.lineTo(width / 2, top);
  shape.lineTo(-width / 2, top);
  shape.closePath();
  for (const { x0, x1, y0, y1 } of windows) {
    const hole = new THREE.Path();
    hole.moveTo(x0, y0);
    hole.lineTo(x0, y1);
    hole.lineTo(x1, y1);
    hole.lineTo(x1, y0);
    hole.closePath();
    shape.holes.push(hole);
  }
  parts.push(paint(new THREE.ShapeGeometry(shape), wall).translate(0, 0, front));

  const p = [];
  const add = (a, b, c, d) => p.push(...a, ...c, ...b, ...a, ...d, ...c);
  const back = front - 0.26;
  for (const { x0, x1, y0, y1 } of [door, ...windows]) {
    add([x0,y0,front], [x0,y1,front], [x0,y1,back], [x0,y0,back]);
    add([x1,y0,back], [x1,y1,back], [x1,y1,front], [x1,y0,front]);
    add([x0,y1,front], [x1,y1,front], [x1,y1,back], [x0,y1,back]);
    if (y0 > bottom) add([x0,y0,back], [x1,y0,back], [x1,y0,front], [x0,y0,front]);
  }
  const trim = new THREE.BufferGeometry();
  trim.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  trim.computeVertexNormals();
  parts.push(paint(trim, 0x97866d));
}

/* ───────────────────────── 立面细节件 ─────────────────────────
 * 这些小构件全部并进已有的房屋几何体，不新增 draw call。
 * 局部坐标：+Z 为临街正面，X 为面宽方向，Y 向上。
 * ──────────────────────────────────────────────────────────── */

/** 转角隅石：正立面与侧立面长短交错地包住墙角 */
function cornerQuoins(parts, w, front, floor, top) {
  const rows = Math.max(5, Math.round((top - floor) / 0.62));
  const step = (top - floor) / rows;
  for (const sx of [-1, 1]) {
    for (let i = 0; i < rows; i++) {
      const y = floor + step * (i + 0.5);
      // 长短交错的窄石链贴着墙角排，外沿略微出挑
      const len = i % 2 === 0 ? 0.38 : 0.22;
      const tone = i % 2 === 0 ? 0xd9caa9 : 0xc3b391;
      parts.push(box(len, step * 0.86, 0.13, sx * (w / 2 + 0.04 - len / 2), y, front + 0.02, tone));
      // 每三行补一块侧墙转角石，墙角才有厚度
      if (i % 4 === 0) {
        parts.push(box(0.13, step * 0.86, 0.34, sx * (w / 2 + 0.025), y, front - 0.15, tone));
      }
    }
  }
}

/** 檐口线：墙顶一圈出挑线脚 */
function corniceBand(parts, w, d, top, trim) {
  parts.push(box(w + 0.40, 0.14, d + 0.40, 0, top - 0.03, 0, trim));
  parts.push(box(w + 0.26, 0.09, d + 0.26, 0, top - 0.15, 0, 0xdfd2b6));
}

/** 落水管：从檐口沿墙角一直落到地面 */
function downspout(parts, w, front, top) {
  const px = w / 2 - 0.62;
  parts.push(cyl(0.05, 0.05, top - 0.42, 5, px, 0.3 + (top - 0.42) / 2, front + 0.11, PAL.darkMetal));
  parts.push(box(0.16, 0.09, 0.16, px, top - 0.1, front + 0.11, PAL.darkMetal));
}

/** 阳台栏杆：四角立柱 + 上下横杆 + 细栏杆 + 两侧侧栏 */
function balconyRail(parts, bx, by, front) {
  const zf = front + 0.74;
  const zb = front + 0.12;
  const h = 0.74;
  for (const sx of [-1, 1]) {
    parts.push(box(0.062, h, 0.062, bx + sx * 0.94, by + h / 2, zf, PAL.darkMetal));
    parts.push(box(0.062, h, 0.062, bx + sx * 0.94, by + h / 2, zb, PAL.darkMetal));
  }
  parts.push(box(1.96, 0.055, 0.075, bx, by + h, zf, PAL.darkMetal));
  parts.push(box(1.94, 0.045, 0.055, bx, by + 0.12, zf, PAL.darkMetal));
  for (let i = 0; i < 5; i++) {
    parts.push(box(0.032, h - 0.16, 0.032, bx - 0.78 + i * 0.39, by + (h + 0.12) / 2, zf, PAL.darkMetal));
  }
  for (const sx of [-1, 1]) {
    const x = bx + sx * 0.94;
    parts.push(box(0.07, 0.05, 0.66, x, by + h, front + 0.42, PAL.darkMetal));
    parts.push(box(0.055, 0.045, 0.66, x, by + 0.12, front + 0.42, PAL.darkMetal));
    parts.push(box(0.03, h - 0.16, 0.03, x, by + (h + 0.12) / 2, front + 0.3, PAL.darkMetal));
  }
}

/** 挂式招牌：墙上铁艺挑臂 + 吊环 + 木牌面 */
function hangingSign(parts, px, y, front, board, accent) {
  parts.push(box(0.09, 0.26, 0.09, px, y, front + 0.045, PAL.darkMetal));
  parts.push(box(0.05, 0.05, 0.52, px, y + 0.11, front + 0.3, PAL.darkMetal));
  const brace = box(0.036, 0.036, 0.54, 0, 0, 0, PAL.darkMetal);
  brace.rotateX(-0.44);
  brace.translate(px, y - 0.02, front + 0.24);
  parts.push(brace);
  parts.push(box(0.08, 0.1, 0.05, px, y + 0.03, front + 0.53, PAL.darkMetal));
  parts.push(box(0.48, 0.38, 0.05, px, y - 0.22, front + 0.53, board));
  parts.push(box(0.38, 0.27, 0.02, px, y - 0.22, front + 0.56, PAL.cream));
  parts.push(oct(0.07, px, y - 0.22, front + 0.575, accent));
}

/** 墙面盆栽：铁托架 + 陶盆 + 观叶植物 */
function wallPlanter(parts, px, y, front, pot) {
  parts.push(box(0.34, 0.055, 0.26, px, y, front + 0.13, PAL.woodLight));
  parts.push(box(0.06, 0.18, 0.2, px, y - 0.1, front + 0.06, PAL.darkMetal));
  parts.push(cyl(0.135, 0.105, 0.19, 7, px, y + 0.12, front + 0.15, pot));
  parts.push(cyl(0.15, 0.135, 0.045, 7, px, y + 0.23, front + 0.15, PAL.terracottaDark));
  parts.push(ico(0.18, 0, px, y + 0.34, front + 0.15, PAL.sage));
}

/** 窗台花箱：木箱 + 花球 */
function windowFlowerBox(parts, wx, y0, width, front, accent) {
  const w = width * 0.9;
  parts.push(box(w, 0.18, 0.21, wx, y0 + 0.125, front + 0.05, PAL.wood));
  parts.push(ico(0.16, 0, wx - w * 0.1, y0 + 0.29, front + 0.05, PAL.sage));
  parts.push(oct(0.06, wx + w * 0.22, y0 + 0.38, front + 0.05, accent));
}

/** 陶罐：红陶花盆（带口沿，可选一株植物） */
function clayPot(parts, px, py, pz, r, h, plant) {
  parts.push(cyl(r * 0.8, r, h, 6, px, py + h / 2, pz, PAL.terracotta));
  parts.push(cyl(r * 0.95, r * 0.88, 0.05, 6, px, py + h, pz, PAL.terracottaDark));
  if (plant) parts.push(ico(r * 1.05, 0, px, py + h + r * 0.72, pz, plant));
}

/** 屋顶老虎窗：嵌在坡屋顶上的小阁楼（窗 + 小山墙 + 双坡顶） */
function roofDormer(parts, d, eave, rise, pitchDeg, dx, wall, trim) {
  const tan = Math.tan((pitchDeg * Math.PI) / 180);
  const half = d / 2 + 0.37;
  const dz = half * 0.6;
  const dw = 1.2;
  const dd = 0.85;
  const dh = 0.95;
  const dp = 36;
  const zf = dz + dd / 2;
  const base = eave + rise - zf * tan - 0.35;
  // 三面墙
  parts.push(box(dw, dh, 0.16, dx, base + dh / 2, zf - 0.08, wall));
  for (const s of [-1, 1]) {
    parts.push(box(0.14, dh, dd, dx + s * (dw / 2 - 0.07), base + dh / 2, dz, wall));
  }
  // 小山墙与双坡顶
  const dr = (dd / 2 + 0.14) * Math.tan((dp * Math.PI) / 180);
  for (const s of [-1, 1]) {
    parts.push(gable(dw - 0.1, dd, base + dh, dp, 0.14, dx + s * (dw - 0.1) / 2, wall, 0.14));
    const slab = box(dw + 0.1, 0.1, (dd / 2 + 0.14) / Math.cos((dp * Math.PI) / 180), 0, 0, 0, 0x744032);
    slab.rotateX(s * dp * Math.PI / 180);
    slab.translate(dx, base + dh + dr / 2, s * (dd / 2 + 0.14) / 2);
    parts.push(slab);
  }
  parts.push(box(dw + 0.12, 0.12, 0.2, dx, base + dh + dr + 0.04, 0, PAL.terracottaDark));
  // 阁楼窗：玻璃 + 上下窗框条 + 中挺
  parts.push(box(0.58, 0.52, 0.05, dx, base + 0.48, zf + 0.02, 0x33454e));
  parts.push(box(0.72, 0.09, 0.1, dx, base + 0.78, zf + 0.05, trim));
  parts.push(box(0.72, 0.09, 0.1, dx, base + 0.18, zf + 0.05, trim));
  parts.push(box(0.05, 0.52, 0.05, dx, base + 0.48, zf + 0.055, trim));
}

/** 砌石门套、内凹窗洞、木百叶、外挑窗台，以及一整套立面细节。 */
function townHouse(parts, o) {
  const { x, z, w, d, h, wall, trim, shutter, door, floors = 2, balcony = false, dir = -1 } = o;
  const front = d / 2;
  const floor = 0.36;
  const top = floor + h;
  const archRadius = 0.56;
  const spring = 1.84;
  const wallDepth = 0.25;
  const windowBottom = floors === 2 ? 1.21 : 1.04;
  const floorHeight = (h - 0.26) / floors;
  const accent = shutter;
  facing(parts, x, z, dir, (house) => {
    house.push(box(w + 0.36, 2.96, d + 0.36, 0, -1.17, 0, PAL.stoneDark));
    house.push(box(w, h, wallDepth, 0, floor + h / 2, -front + wallDepth / 2, wall));
    for (const side of [-1, 1]) {
      const sx = side * (w / 2 - wallDepth / 2);
      house.push(box(wallDepth, h, d - wallDepth, sx, floor + h / 2, -wallDepth / 2, wall));
    }
    // 转角隅石、檐口线、落水管
    cornerQuoins(house, w, front, floor, top);
    corniceBand(house, w, d, top, trim);
    downspout(house, w, front, top);

    const holes = [{ x0: -archRadius, x1: archRadius, y0: floor, y1: spring + archRadius + 0.12 }];
    for (let f = 0; f < floors; f++) {
      const y0 = windowBottom + f * floorHeight;
      for (const side of [-1, 1]) {
        const wx = side * w * 0.258;
        const width = balcony && f === 1 ? 0.84 : 0.73;
        const height = balcony && f === 1 ? 1.46 : 1.12;
        holes.push({ x0: wx - width / 2, x1: wx + width / 2, y0, y1: y0 + height });
        const wy = y0 + height / 2;
        windowRoom(house,wx,wy,front-.045,width,height,'home');
        house.push(box(0.043, height - 0.11, 0.031, wx, wy, front - 0.173, 0x4e4436));
        house.push(box(width + 0.26, 0.12, 0.23, wx, y0 - 0.028, front + 0.042, trim));
        house.push(box(width + 0.24, 0.16, 0.19, wx, y0 + height + 0.055, front + 0.026, trim));
        for (const s of [-1, 1]) {
          const leaf = box(0.25, height * 0.96, 0.044, 0, 0, 0, shutter);
          leaf.rotateY(0.28 * s).translate(wx + s * (width / 2 + 0.14), wy, front + 0.054);
          house.push(leaf);
        }
        // 窗台花箱（只挂底层窗，省面数也更像临街住户的做法）
        if (f === 0) windowFlowerBox(house, wx, y0, width, front, accent);
      }
    }
    windowedWall(house, w, floor, top, front, holes[0], holes.slice(1), wall);
    const arch = [];
    archSpandrel(arch, archRadius, spring, holes[0].y1, wallDepth, wall);
    stoneArch(arch, archRadius, spring, floor, 0.17, [trim, 0xd0ba9b, 0xecdbc2], 5);
    arch.push(archedPanel(archRadius, spring, floor, -0.23, door));
    arch.push(box(0.058, spring - floor, 0.048, 0, (spring + floor) / 2, -0.207, PAL.woodDark));
    // 门廊台阶：三级石阶逐级降到街面
    arch.push(box(1.34, 0.17, 0.40, 0, 0.225, 0.36, trim));
    arch.push(box(1.52, 0.17, 0.40, 0, 0.055, 0.68, PAL.stoneDark));
    arch.push(box(1.70, 0.16, 0.40, 0, -0.11, 1.00, PAL.stone));
    for (const geo of arch) house.push(geo.translate(0, 0, front));

    // 门头：出挑小雨篷 + 门楣石 + 门侧的挂式招牌与盆栽
    house.push(box(1.86, 0.14, 0.46, 0, 2.68, front + 0.2, trim));
    house.push(box(0.24, 0.3, 0.2, 0, 2.46, front + 0.1, 0xd0ba9b));
    hangingSign(house, -0.84, 3.25, front, PAL.woodDark, accent);
    wallPlanter(house, 0.84, 1.68, front, PAL.terracotta);
    clayPot(house, -1.02, 0, front + 1.06, 0.17, 0.28, PAL.sage);

    if (balcony) {
      const by = windowBottom + floorHeight - 0.08;
      const bx = -w * 0.258;
      house.push(box(1.97, 0.18, 0.90, bx, by, front + 0.34, trim));
      balconyRail(house, bx, by + 0.09, front);
      for (const s of [-1, 1]) {
        house.push(box(0.14, 0.33, 0.41, bx + s * 0.64, by - 0.20, front + 0.23, trim));
      }
      house.push(box(0.48, 0.21, 0.28, bx - 0.53, by + 0.43, front + 0.71, PAL.terracottaDark));
      house.push(ico(0.25, 0, bx - 0.53, by + 0.62, front + 0.71, PAL.olive));
    }

    const eave = top + 0.14;
    const pitch = Math.abs(x) < 1 ? 28 : 31 + (floors % 2) * 3;
    const rise = pitchedRoof(house, w, d, eave, pitch, 0x744032, PAL.terracottaDark, 0.37, 0);
    clayCourses(house, w, d, eave + 0.052, Math.tan(pitch * Math.PI / 180), 0.37, Math.floor((100 + x) * 41));
    for (const side of [-1, 1]) {
      house.push(gable(w, d, eave, pitch, 0.37, side * (w / 2 + 0.02), wall));
    }
    // 屋顶老虎窗
    roofDormer(house, d, eave, rise, pitch, -w * 0.2, wall, trim);
    const streetEnd = -dir;
    const endX = streetEnd * w / 2;
    for (let f = 0; f < floors; f++) {
      const y = windowBottom + f * floorHeight + 0.56;
      house.push(box(0.07, 1.00, 0.73, endX + streetEnd * 0.026, y, 0.15, 0x605a4b));
      house.push(box(0.13, 1.07, 0.24, endX + streetEnd * 0.05, y, -0.38, shutter));
      house.push(box(0.24, 0.12, 0.97, endX + streetEnd * 0.073, y - 0.56, 0.15, trim));
    }
    // 烟囱 + 陶罐
    const chx = w * 0.3;
    const chz = -d * 0.16;
    house.push(box(0.49, 1.26, 0.48, chx, eave + rise * 0.53, chz, trim));
    house.push(box(0.63, 0.15, 0.59, chx, eave + rise * 0.53 + 0.62, chz, PAL.terracottaDark));
    clayPot(house, chx, eave + rise * 0.53 + 0.7, chz, 0.19, 0.32, null);
    const roofY = eave + rise - Math.abs(chz) * Math.tan(pitch * Math.PI / 180);
    clayPot(house, chx - 0.52, roofY, chz, 0.14, 0.22, null);
    clayPot(house, chx + 0.5, roofY, chz, 0.12, 0.19, null);
  });
}

/** 市集摊位：条纹遮阳棚 + 木柜台 + 货品 */
function marketStall(parts, x, z, ry, stripe) {
  const g = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.push(box(0.1, 2.25, 0.1, sx * 1.55, 1.12, sz * 1.05, PAL.wood));
    }
  }
  g.push(box(3.3, 0.12, 0.12, 0, 2.2, -1.05, PAL.wood));
  g.push(box(3.3, 0.12, 0.12, 0, 2.2, 1.05, PAL.wood));
  g.push(box(0.12, 0.12, 2.3, -1.55, 2.26, 0, PAL.wood));
  g.push(box(0.12, 0.12, 2.3, 1.55, 2.26, 0, PAL.wood));
  g.push(box(2.9, 0.82, 0.85, 0, 0.41, 0.15, PAL.woodLight));
  g.push(box(3.05, 0.1, 1.0, 0, 0.87, 0.15, PAL.cream));
  // A tensioned striped canvas with a scalloped hem, over a stand of fruit crates.
  for(let i=0;i<8;i++){
    const col=i%2?PAL.cream:stripe;
    const x0=-1.76+i*.44;
    const cloth=new THREE.PlaneGeometry(.44,2.64,4,8);
    const pos=cloth.attributes.position,uv=cloth.attributes.uv;
    for(let k=0;k<pos.count;k++){
      const u=uv.getX(k),v=uv.getY(k);
      const drop=v>.875?(v-.875)*8:0;
      pos.setXYZ(k,x0+u*.44,2.72-.39*Math.min(1,v/.875)-.10*Math.sin(Math.PI*v)
        -drop*(.105+.09*Math.sin(Math.PI*u)), -1.27+2.55*Math.min(1,v/.875));
    }
    cloth.computeVertexNormals();g.push(paint(cloth,col));
    const lining=cloth.clone(),indices=lining.index.array;
    for(let k=0;k<indices.length;k+=3)[indices[k+1],indices[k+2]]=[indices[k+2],indices[k+1]];
    lining.computeVertexNormals();g.push(lining.translate(0,.009,0));
  }
  const fruit=[0xd97e42,0xdeaf4e,0x9bad5a];
  for(let crate=0;crate<3;crate++){
    const cx=(crate-1)*.91;
    g.push(box(.84,.15,.62,cx,.99,.16,0x8b6448),box(.84,.07,.045,cx,1.11,.46,0xc39568));
    for(let row=0;row<2;row++)for(let k=0;k<4;k++){
      const apple=ico(.103,0,cx+(k-1.5)*.186+row*.025,1.124,.05+row*.21,fruit[crate]);
      g.push(apple);
    }
  }
  for (const gg of g) {
    gg.rotateY(ry);
    gg.translate(x, 0, z);
    parts.push(gg);
  }
}

/* ───────────────────────── 1. 跨路石拱门 ───────────────────────── */

function gateGeometry() {
  const parts = [];
  const SPAN = 5.35;        // 洞口半宽
  const SPRING = 6.75;       // 起拱高
  const RISE = 3.6;         // 拱矢高
  const R = (SPAN * SPAN + RISE * RISE) / (2 * RISE);
  const YC = SPRING + RISE - R;
  const OUT = 6.8;          // 墙体外皮
  const TOP = 11.15;
  const TH = 2.0;           // 墙厚
  // 拱券：按 z 分段的墙体，段底即拱洞内缘
  const N = 16;
  for (let i = 0; i < N; i++) {
    const z0 = -SPAN + (2 * SPAN * i) / N;
    const z1 = -SPAN + (2 * SPAN * (i + 1)) / N;
    const zz = Math.max(Math.abs(z0), Math.abs(z1));
    const bottom = YC + Math.sqrt(Math.max(0, R * R - zz * zz));
    parts.push(box(TH, TOP - bottom, z1 - z0, 0, (TOP + bottom) / 2, (z0 + z1) / 2, PAL.stone));
  }
  // 两侧桥墩
  for (const s of [-1, 1]) {
    const zc = s * (SPAN + (OUT - SPAN) / 2);
    parts.push(box(TH, TOP + 0.54, OUT - SPAN, 0, TOP / 2 - 0.27, zc, PAL.stone));
    // 交错的墙缝与少量凸出的石块，朝来车方向能看到明暗层次。
    for (let row = 0; row < 9; row++) {
      const y = 0.91 + row * 0.62;
      const z = zc + (row % 2 ? 0.26 : -0.22);
      parts.push(box(0.045, 0.53, 0.83, -TH / 2, y, z, row % 3 ? PAL.stone : PAL.stoneDark));
    }
    parts.push(box(TH + 0.4, 0.6, OUT - SPAN + 0.2, 0, 0.3, zc, PAL.stoneDark));
    parts.push(box(TH + 0.16, 0.28, OUT - SPAN + 0.1, 0, SPRING, zc, PAL.stoneDark));
  }
  // 檐口 + 顶层钟阁 + 瓦顶
  parts.push(box(TH + 0.55, 0.55, 2 * OUT + 0.55, 0, TOP + 0.28, 0, PAL.stoneDark));
  parts.push(box(TH + 0.4, 1.7, 4.4, 0, TOP + 1.4, 0, PAL.stuccoWarm));
  parts.push(place(prism([
    [-0.85, TOP + 2.25], [0.85, TOP + 2.25], [0, TOP + 3.1],
  ], 0.3, 0, 0, 0, PAL.stoneDark), 0, Math.PI / 2, 0, -TH / 2 - 0.2, 0, 0));
  parts.push(box(TH + 0.55, 0.18, 4.7, 0, TOP + 2.32, 0, PAL.terracottaDark));
  parts.push(place(cyl(0, 2.35, 1.6, 4, 0, 0, 0, PAL.roofTile), 0, Math.PI / 4, 0, 0, TOP + 3.2, 0));
  // 钟面（朝来车方向）
  parts.push(place(cyl(0.55, 0.55, 0.12, 16, 0, 0, 0, PAL.cream), 0, 0, Math.PI / 2, -TH / 2 - 0.26, TOP + 1.35, 0));
  parts.push(place(box(0.05, 0.36, 0.07, 0, 0, 0, PAL.darkMetal), 0, 0, Math.PI / 2, -TH / 2 - 0.34, TOP + 1.52, 0));
  parts.push(place(box(0.05, 0.26, 0.07, 0, 0, 0, PAL.darkMetal), 0, 0, Math.PI / 2, -TH / 2 - 0.34, TOP + 1.35, -0.13));
  return merge(parts);
}

/* ───────────────────────── 2. 教堂 + 钟楼 ───────────────────────── */

function churchGeometry() {
  const parts = [];
  const w = 13;
  const d = 6.2;
  const wallH = 7.4;
  parts.push(box(w + 0.9, 2.8, d + 0.9, 0, -1.4, 0, PAL.stone));
  parts.push(box(w + 0.3, 0.5, d + 0.3, 0, 0.2, 0, PAL.stoneDark));
  parts.push(box(w, wallH, d, 0, 0.45 + wallH / 2, 0, PAL.cream));
  parts.push(box(w + 0.26, 0.2, d + 0.26, 0, 0.55 + wallH, 0, PAL.cream));
  const eave = 0.65 + wallH;
  pitchedRoof(parts, w, d, eave, 34, PAL.roofTile, PAL.terracottaDark, 0.45, 5);
  parts.push(gable(w, d, eave, 34, 0.45, -w / 2 - 0.02, PAL.cream));
  parts.push(gable(w, d, eave, 34, 0.45, w / 2 + 0.02, PAL.cream));
  // 拱窗（朝马路一侧）
  for (let i = 0; i < 4; i++) {
    const wx = -4.4 + i * 2.9;
    parts.push(box(1.0, 2.3, 0.1, wx, 3.5, d / 2 + 0.02, PAL.glass));
    parts.push(box(1.35, 0.22, 0.22, wx, 4.78, d / 2 + 0.03, PAL.stone));
    parts.push(box(0.22, 2.5, 0.22, wx - 0.62, 3.5, d / 2 + 0.03, PAL.stone));
    parts.push(box(0.22, 2.5, 0.22, wx + 0.62, 3.5, d / 2 + 0.03, PAL.stone));
  }
  for (const bx of [-5.2, -1.6, 2.0, 5.4]) {
    parts.push(box(0.5, 5.2, 0.75, bx, 3.0, d / 2 + 0.25, PAL.stone));
  }
  // 正面（-x）玫瑰窗 + 门廊
  parts.push(place(cyl(0.95, 0.95, 0.12, 14, 0, 0, 0, PAL.glass), 0, 0, Math.PI / 2, -w / 2 - 0.04, 5.6, 0));
  parts.push(place(cyl(1.12, 1.12, 0.1, 14, 0, 0, 0, PAL.stone), 0, 0, Math.PI / 2, -w / 2 - 0.02, 5.6, 0));
  parts.push(box(1.9, 3.1, 0.16, -w / 2 - 0.05, 2.0, 0, PAL.wood));
  parts.push(place(prism([
    [-1.15, 3.55], [1.15, 3.55], [0, 4.75],
  ], 0.2, 0, 0, 0, PAL.stone), 0, Math.PI / 2, 0, -w / 2 - 0.05, 0, 0));
  parts.push(box(2.5, 0.22, 0.9, -w / 2 - 0.35, 3.95, 0, PAL.stoneDark));
  parts.push(box(2.7, 0.2, 1.1, -w / 2 - 0.45, 0.1, 0, PAL.stone));
  // 钟楼（+x 端）
  const tx = w / 2 + 1.5;
  parts.push(box(3.6, 2.8, 3.6, tx, -1.4, 0, PAL.stone));
  parts.push(box(3.4, 8.6, 3.4, tx, 4.5, 0, PAL.stuccoWarm));
  parts.push(box(3.7, 0.4, 3.7, tx, 8.95, 0, PAL.stoneDark));
  for (const oz of [-0.85, 0.85]) {
    parts.push(box(0.14, 1.9, 0.62, tx - 1.72, 7.5, oz, PAL.darkMetal));
  }
  parts.push(place(prism([
    [-1.05, 8.4], [1.05, 8.4], [0, 9.3],
  ], 0.18, 0, 0, 0, PAL.stuccoWarm), 0, Math.PI / 2, 0, tx - 1.72, 0, 0));
  parts.push(place(cyl(0.62, 0.62, 0.12, 16, 0, 0, 0, PAL.cream), 0, 0, Math.PI / 2, tx - 1.76, 5.9, 0));
  parts.push(place(box(0.05, 0.4, 0.07, 0, 0, 0, PAL.darkMetal), 0, 0, Math.PI / 2, tx - 1.84, 6.05, 0));
  parts.push(place(box(0.05, 0.3, 0.07, 0, 0, 0, PAL.darkMetal), 0, 0, Math.PI / 2, tx - 1.84, 5.9, -0.15));
  parts.push(place(cyl(0, 2.3, 4.0, 4, 0, 0, 0, PAL.roofTile), 0, Math.PI / 4, 0, tx, 11.15, 0));
  parts.push(cyl(0.06, 0.06, 1.0, 5, tx, 13.6, 0, PAL.darkMetal));
  parts.push(box(0.5, 0.3, 0.05, tx + 0.22, 13.9, 0, PAL.terracotta));
  parts.push(box(w + 0.4, 0.6, 0.5, 0, 0.3, -d / 2 - 0.35, PAL.stoneDark));
  // 教堂门前的花箱与长椅
  parts.push(churchFurniture(mulberry32(8805)));
  return merge(facadeEnsure(parts));
}

/* ───────────────────────── 3. 石板广场 + 喷泉 + 市集 ───────────────────────── */

function squareGeometry() {
  const parts = [];
  const rnd = mulberry32(97);
  const cols = 9;
  const rows = 6;
  const sx = 1.45;
  const sz = 0.9;
  const tones = [PAL.stone, PAL.stoneDark, PAL.cream, PAL.sandPale];
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const px = (i - (cols - 1) / 2) * sx + (rnd() - 0.5) * 0.05;
      const pz = (j - (rows - 1) / 2) * sz + (rnd() - 0.5) * 0.05;
      parts.push(box(sx * 0.94, 0.2, sz * 0.93, px, -0.05, pz, tones[Math.floor(rnd() * tones.length)]));
    }
  }
  parts.push(box(cols * sx + 0.3, 0.34, 0.42, 0, 0.12, rows * sz * 0.5 + 0.1, PAL.stoneDark));
  parts.push(box(cols * sx + 0.3, 0.3, 0.4, 0, 0.1, -rows * sz * 0.5 - 0.05, PAL.stoneDark));
  // 喷泉：矮胖水池 + 中柱 + 上盆 + 金色尖顶
  parts.push(cyl(2.3, 2.45, 0.82, 18, 0, 0.41, 0, PAL.stone));
  parts.push(cyl(2.44, 2.44, 0.16, 18, 0, 0.9, 0, PAL.cream));
  parts.push(cyl(2.14, 2.14, 0.06, 18, 0, 0.85, 0, 0x9fd3cc));
  parts.push(cyl(0.3, 0.46, 0.95, 12, 0, 1.33, 0, PAL.stone));
  parts.push(cyl(1.15, 0.34, 0.38, 14, 0, 1.93, 0, PAL.cream));
  parts.push(cyl(1.2, 1.2, 0.1, 14, 0, 2.15, 0, 0x9fd3cc));
  parts.push(cyl(0.12, 0.16, 0.5, 8, 0, 2.42, 0, PAL.stoneDark));
  parts.push(oct(0.22, 0, 2.72, 0, PAL.mustard));
  // 广场两侧的石瓮
  for (const sx of [-3.6, 3.6]) {
    parts.push(cyl(0.42, 0.3, 0.85, 10, sx, 0.42, 2.1, PAL.stone));
    parts.push(cyl(0.52, 0.42, 0.22, 10, sx, 0.95, 2.1, PAL.cream));
    parts.push(ico(0.3, 0, sx, 1.16, 2.1, PAL.sage));
  }
  // 市集摊位
  marketStall(parts, -4.5, -0.9, 0.12, PAL.coral);
  marketStall(parts, 4.4, -1.1, -0.16, PAL.teal);
  // 晾衣绳
  const lz = 1.9;
  for (const sx2 of [-2.6, 2.6]) {
    parts.push(cyl(0.08, 0.1, 2.9, 6, sx2, 1.45, lz, PAL.wood));
  }
  const rope = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    rope.push(new THREE.Vector3(-2.6 + 5.2 * t, 2.85 - Math.sin(Math.PI * t) * 0.45, lz));
  }
  parts.push(tubePath(rope, rope.map(() => 0.022), 4, 0x6d523a));
  const cloth = [0xf7f1e3, 0x9fc6e0, 0xf2704a, 0xf7f1e3, 0xb9d3a0];
  for (let i = 0; i < 5; i++) {
    const t = 0.16 + i * 0.17;
    const p = rope[Math.round(t * 6)];
    parts.push(box(0.46, 0.66, 0.04, p.x, p.y - 0.4, lz, cloth[i]));
  }
  // 广场两角的柏树
  const cypA = cypressGeometry(mulberry32(5));
  cypA.translate(-6.5, 0.05, 1.4);
  parts.push(cypA);
  const cypB = cypressGeometry(mulberry32(11));
  cypB.translate(6.6, 0.05, 1.1);
  cypB.scale(0.86, 0.9, 0.86);
  parts.push(cypB);
  // 花箱
  for (const bx of [-3.2, 3.2]) {
    parts.push(box(0.9, 0.34, 0.36, bx, 0.22, rows * sz * 0.5 - 0.25, PAL.wood));
    parts.push(ico(0.26, 0, bx, 0.5, rows * sz * 0.5 - 0.25, PAL.sage));
    parts.push(ico(0.18, 0, bx + 0.2, 0.46, rows * sz * 0.5 - 0.3, PAL.coral));
  }
  // 广场边的街具
  parts.push(squareFurniture(mulberry32(8804)));
  return merge(parts);
}

/* ───────────────────────── 4. 码头 + 渔舟 ───────────────────────── */

function pierGeometry(ox) {
  const parts = [];
  const deck = 0.5;
  for (let i = 0; i < 10; i++) {
    const pz = -0.35 - i * 0.82;
    parts.push(box(2.8, 0.14, 0.74, ox, deck, pz, i % 2 ? PAL.wood : PAL.woodLight));
  }
  for (let i = 0; i <= 4; i++) {
    const pz = -0.5 - i * 1.9;
    for (const sx of [-1.15, 1.15]) {
      parts.push(cyl(0.15, 0.18, 4.2, 6, ox + sx, deck - 2.1, pz, PAL.trunkDark));
    }
  }
  // 栈桥尽头的木吊架
  {
    const gz = -8.1;
    for (const sx of [-1.1, 1.1]) {
      parts.push(box(0.18, 3.1, 0.18, ox + sx, deck + 1.55, gz, PAL.wood));
    }
    parts.push(box(2.7, 0.18, 0.18, ox, deck + 3.02, gz, PAL.woodLight));
    parts.push(box(0.1, 1.5, 0.1, ox, deck + 2.25, gz, PAL.darkMetal));
    parts.push(box(0.34, 0.4, 0.34, ox, deck + 1.4, gz, PAL.stoneDark));
  }
  for (const sx of [-1.25, 1.25]) {
    parts.push(cyl(0.11, 0.14, 0.72, 6, ox + sx, deck + 0.36, -0.35, PAL.trunkDark));
  }
  const rail = [];
  for (let i = 0; i <= 4; i++) {
    const pz = -1.2 - i * 1.6;
    parts.push(cyl(0.07, 0.09, 0.95, 5, ox + 1.28, deck + 0.48, pz, PAL.wood));
    rail.push(new THREE.Vector3(ox + 1.28, deck + 0.86, pz));
  }
  parts.push(tubePath(rail, rail.map(() => 0.03), 4, PAL.cream));
  // 小渔船（带桅杆与帆）
  const hullA = new THREE.SphereGeometry(1, 10, 6);
  hullA.scale(2.2, 0.62, 0.92);
  {
    const c = new THREE.Color(PAL.coral);
    const cnt = hullA.attributes.position.count;
    const arr = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) {
      arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
    }
    hullA.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  }
  const boatA = merge([
    hullA,
    box(2.8, 0.1, 1.2, 0, 0.5, 0, PAL.cream),
    box(0.55, 0.45, 0.95, -1.1, 0.75, 0, PAL.wood),
    cyl(0.055, 0.07, 3.4, 6, 0.2, 2.1, 0, PAL.woodLight),
    move(sailGeometry(2.4, 1.15, 0xfaf3e4), 0, 1.0, 0),
    box(0.06, 0.06, 1.3, 0.2, 1.05, 0, PAL.woodLight),
  ]);
  boatA.translate(ox + 4.2, 0.55, -2.2);
  parts.push(boatA);
  // 小艇（带船棚）
  const hullB = new THREE.SphereGeometry(1, 9, 5);
  hullB.scale(1.9, 0.55, 0.8);
  {
    const c = new THREE.Color(PAL.teal);
    const cnt = hullB.attributes.position.count;
    const arr = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) {
      arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
    }
    hullB.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  }
  const boatB = merge([
    hullB,
    box(2.3, 0.09, 1.0, 0, 0.46, 0, PAL.woodLight),
    box(1.1, 0.6, 1.1, -0.25, 0.75, 0, PAL.cream),
    box(1.2, 0.12, 1.2, -0.25, 1.09, 0, PAL.terracotta),
    cyl(0.035, 0.045, 2.2, 5, 0.6, 0.5, 0.3, PAL.wood),
  ]);
  boatB.translate(ox - 4.2, 0.48, -1.5);
  parts.push(boatB);
  // 渔具：木箱、渔网堆、浮球
  parts.push(box(0.8, 0.55, 0.6, ox + 1.75, 0.28, 2.5, PAL.wood));
  parts.push(box(0.7, 0.5, 0.55, ox + 1.8, 0.8, 2.5, PAL.woodLight));
  parts.push(ico(0.45, 0, ox - 1.6, 0.25, 2.6, PAL.sage));
  parts.push(ico(0.3, 0, ox - 1.4, 0.42, 2.5, PAL.olive));
  parts.push(ico(0.16, 0, ox + 0.9, 0.16, 2.8, PAL.coral));
  parts.push(ico(0.14, 0, ox + 1.2, 0.14, 2.7, PAL.cream));
  return merge(parts);
}

/* ───────────────────────── 5. 滨水民居排（海侧） ───────────────────────── */

function quayRowGeometry() {
  const parts = [];
  const z = 0;
  const specs = [
    { x: -5.4, w: 5.2, d: 4.0, h: 7.6, wall: 0xffffff, trim: 0xe8dcc6, shutter: 0x2f6f6a, door: 0x9a5a3c, floors: 3, balcony: true, dir: 1, base: PAL.tealDark },
    { x: 0.2, w: 5.4, d: 4.2, h: 6.4, wall: 0xe4b382, trim: 0xf3ead8, shutter: PAL.coral, door: 0x35506b, floors: 2, balcony: false, dir: 1, base: PAL.terracottaDark },
    { x: 5.8, w: 5.0, d: 4.0, h: 8.2, wall: 0xffffff, trim: 0xe3d3b8, shutter: PAL.terracottaDark, door: 0x7a4b63, floors: 3, balcony: true, dir: 1, base: PAL.plum },
  ];
  for (const s of specs) townHouse(parts, { ...s, z });
  // 街沿石与门阶
  parts.push(box(17.5, 0.3, 0.5, 0.3, 0.12, z + 2.2, PAL.stoneDark));
  // 沿街家具（并入本几何体，不新增 draw call）
  parts.push(quayFurniture(mulberry32(8801)));
  return merge(facadeEnsure(parts));
}

/* ───────────────────────── 6. 山坡梯田式联排小楼 ───────────────────────── */

function hillRowGeometry() {
  const parts = [];
  const z = 2.6;
  const specs = [
    { x: -8.6, w: 5.4, d: 5.2, h: 6.2, wall: 0xffffff, trim: 0xe8dcc6, shutter: 0x2f6f6a, door: 0x9a5a3c, floors: 2, balcony: true, dir: -1, base: PAL.terracottaDark },
    { x: -2.8, w: 5.0, d: 5.0, h: 7.6, wall: 0xd8ad81, trim: 0xe3d3b8, shutter: PAL.coral, door: 0x7a4b63, floors: 3, balcony: false, dir: -1, base: PAL.tealDark },
    { x: 3.2, w: 5.6, d: 5.4, h: 6.0, wall: 0xffffff, trim: 0xefe3cc, shutter: PAL.terracottaDark, door: 0x35506b, floors: 2, balcony: true, dir: -1, base: PAL.coral },
    { x: 9.2, w: 5.2, d: 5.0, h: 8.0, wall: 0xd9c9b6, trim: 0xe6cfa6, shutter: PAL.tealDark, door: 0x8d5f36, floors: 3, balcony: false, dir: -1, base: PAL.plum },
  ];
  for (const s of specs) townHouse(parts, { ...s, z });
  // 联排两端的柏树
  const cypC = cypressGeometry(mulberry32(23));
  cypC.translate(-12.6, 0, z - 2.2);
  parts.push(cypC);
  // 房屋前的石砌梯台挡墙
  parts.push(box(24.0, 0.75, 0.55, 0.4, 0.36, z - 3.05, PAL.stoneDark));
  parts.push(box(24.2, 0.18, 0.7, 0.4, 0.8, z - 3.05, PAL.stone));
  for (const bx of [-4.2, 0.8, 5.6]) {
    parts.push(box(0.85, 0.3, 0.32, bx, 1.0, z - 3.15, PAL.wood));
    parts.push(ico(0.24, 0, bx, 1.22, z - 3.15, PAL.sage));
  }
  // 山坡一侧的露台街具
  parts.push(hillFurniture(mulberry32(8802)));
  return merge(facadeEnsure(parts));
}

/* ───────────────────────── 7. 石阶小巷 + 葡萄架 + 橄榄树 ───────────────────────── */

function alleyGeometry() {
  const parts = [];
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const pz = 0.3 + i * 0.78;
    const top = 0.1 + i * 0.085;
    parts.push(box(3.4, 2.4, 0.8, 0, top - 1.2, pz, PAL.stone));
    parts.push(box(3.5, 0.12, 0.82, 0, top - 0.02, pz, PAL.stoneDark));
  }
  for (const sx of [-1.95, 1.95]) {
    for (let i = 0; i < 5; i++) {
      const pz = 0.1 + i * 1.1;
      parts.push(box(0.55, 2.1 + i * 0.09, 1.15, sx, 0.85 + i * 0.09, pz, PAL.stone));
      parts.push(box(0.68, 0.16, 1.2, sx, 1.95 + i * 0.09, pz, PAL.stoneDark));
    }
  }
  // 巷口门洞（石拱）
  parts.push(box(6.6, 3.4, 0.9, 0, 1.2, 5.9, PAL.stuccoWarm));
  parts.push(box(2.0, 2.5, 1.05, 0, 1.25, 5.9, PAL.darkMetal));
  parts.push(prism([
    [-1.25, 2.5], [1.25, 2.5], [0, 3.55],
  ], 1.05, 0, 0, 5.9, PAL.stuccoWarm));
  // 葡萄架
  const gz = 4.6;
  for (const sx of [-2.3, 2.3]) {
    for (const sz of [-1.1, 1.1]) {
      parts.push(box(0.16, 2.5, 0.16, sx, 1.25, gz + sz, PAL.wood));
    }
  }
  for (let i = 0; i < 4; i++) {
    parts.push(box(5.0, 0.14, 0.14, 0, 2.5, gz - 1.1 + i * 0.73, PAL.woodLight));
  }
  for (let i = 0; i < 5; i++) {
    parts.push(box(0.12, 0.12, 2.4, -2.0 + i * 1.0, 2.62, gz, PAL.woodLight));
  }
  const vine = [PAL.deepGreen, PAL.sage, PAL.olive];
  for (let i = 0; i < 9; i++) {
    const vx = -2.1 + (i % 5) * 1.05 + (i % 2) * 0.2;
    const vz = gz - 1.0 + Math.floor(i / 5) * 1.0;
    parts.push(ico(0.42 + (i % 3) * 0.08, 0, vx, 2.85, vz, vine[i % 3]));
  }
  for (let i = 0; i < 4; i++) {
    parts.push(ico(0.16, 0, -1.4 + i * 1.0, 2.35, gz - 0.4, PAL.plum));
  }
  // 橄榄树有弯曲主枝、细长叶片和树冠之间的空气。
  const olive = broadleafTree(mulberry32(19371), { h: 2.65, spread: 1.04, olive: true });
  parts.push(olive.clone().translate(-3.4, 0, 1.6));
  parts.push(olive.scale(0.85, 0.85, 0.85).rotateY(1.43).translate(3.6, 0, 2.4));
  // 巷口的街具
  parts.push(alleyFurniture(mulberry32(8803)));
  return merge(parts);
}


/* ───────────────────────── 沿街家具组 ─────────────────────────
 * 每一组并入已有的布景几何体（draw call 不变），
 * 摆放位置按各几何体的局部坐标约定，紧贴街道一侧。
 * ──────────────────────────────────────────────────────────── */

/** 滨水民居前的街具：长椅、花箱、垃圾桶、车架、路牌、咖啡座 */
function quayFurniture(rnd) {
  const parts = [];
  parts.push(move(benchProp(rnd), -7.0, 0, 3.3));
  parts.push(move(planterProp(rnd), -4.4, 0, 3.2));
  parts.push(move(signPostProp(rnd), 3.6, 0, 3.2));
  parts.push(move(cafeSetProp(rnd), 6.4, 0, 3.6));

  return merge(parts);
}

/** 山坡联排小楼前的街具：挡土墙上的花盆 + 露台长椅 */
function hillFurniture(rnd) {
  const parts = [];
  parts.push(place(benchProp(rnd, { len: 1.42 }), 0, Math.PI, 0, -9.2, 0, -1.6));
  parts.push(move(planterProp(rnd), -5.6, 0.89, -0.5));
  parts.push(move(planterProp(rnd, { box: PAL.stoneDark }), 5.2, 0.89, -0.5));
  return merge(parts);
}

/** 石阶小巷口：长椅、花盆、盆栽与灯柱 */
function alleyFurniture(rnd) {
  const parts = [];
  parts.push(place(benchProp(rnd, { len: 1.32 }), 0, Math.PI, 0, -3.4, 0, -0.9));
  parts.push(move(planterProp(rnd), 3.2, 0, -1.0));
  parts.push(move(pottedPlantProp(rnd), 4.8, 0, -1.1));
  parts.push(move(bollardProp(rnd), 0, 0, -1.35));
  return merge(parts);
}

/** 石板广场边的街具 */
function squareFurniture(rnd) {
  const parts = [];
  parts.push(move(benchProp(rnd, { len: 1.5 }), -6.9, 0, 1.6));
  parts.push(move(planterProp(rnd), -7.8, 0, 3.1));
  parts.push(move(planterProp(rnd), 7.9, 0, 3.0));
  parts.push(move(binProp(rnd), 4.6, 0, 3.25));
  parts.push(move(signPostProp(rnd), -3.2, 0, 3.35));
  parts.push(move(cafeSetProp(rnd), 0.4, 0, 3.6));
  return merge(parts);
}

/** 教堂门前的花箱与长椅 */
function churchFurniture(rnd) {
  const parts = [];
  parts.push(move(benchProp(rnd, { len: 1.5 }), -4.2, 0, 4.15));
  parts.push(move(planterProp(rnd), -1.6, 0, 4.2));
  parts.push(move(binProp(rnd), 4.4, 0, 4.05));
  parts.push(move(pottedPlantProp(rnd), 6.4, 0, 4.15));
  return merge(parts);
}

/* ───────────────────────── 组装 ───────────────────────── */

// 粉彩墙面（每实例可换色）
const PASTELS = [
  0xf3ead8, 0xf7e7d0, 0xfaf4e8, 0xf1e3c6,
  0xe9c9a3, 0xd9c9b6, 0xc9d6cc, 0xe8c2b0,
  0xdcd2e2, 0xefd9b0, 0xd2dee4, 0xe4cfa8,
];

export function buildTown(ctx) {
  const { kit, mats } = ctx;
  const treeDepth = foliageDepth();
  const receiveFoliageShadow = entry => {
    for (const mesh of entry.meshes) mesh.customDepthMaterial = treeDepth;
  };

  // 餐厅（与取餐区对齐，必需）
  placeRestaurants(ctx, 'town');

  // 跨路石拱门：路沿内保留至少 8 米净空，整座石拱门按实尺寸摆放。
  kit.add('town', gateGeometry(), mats.body, [{ x: 134, z: 0, ground: 'sidewalk' }], {
    shadow: true, gate: 'none', name: 'town-gate',
  });

  // 教堂 + 钟楼（海侧地标）：石墙要走砌块缝隙
  kit.add('town', churchGeometry(), facadeMaterial(mats.body, ctx.shared), [{ x: 108, z: -10.2, ground: 'terrain' }], {
    shadow: true, receive: true, gate: 'pop', name: 'town-church',
  });

  // 石板广场 + 喷泉 + 市集摊位 + 晾衣绳 + 柏树（码头渔舟并入同一几何体）
  const plazaGeo = merge([squareGeometry(), pierGeometry(-30)]);
  const plazaMaterial = attachBotany(mats.foliage.clone());
  const plaza = kit.add('town', plazaGeo, plazaMaterial, [{ x: 78, z: -10.1, ground: 'terrain' }], {
    shadow: true, receive: true, gate: 'pop', name: 'town-square',
  });
  receiveFoliageShadow(plaza);

  // 滨水民居排（海侧，朝马路）：粉彩墙面按实例换色
  const quayMat = tintedBody();
  const quayItems = [];
  const quayX = [17, 138, 158, 181, 205, 229];
  for (let i = 0; i < quayX.length; i++) {
    quayItems.push({
      x: quayX[i], z: -10.6, ground: 'terrain',
      tint: tintOf(PASTELS[(i * 3 + 1) % PASTELS.length]),
    });
  }
  kit.add('town', quayRowGeometry(), quayMat, quayItems, {
    shadow: true, receive: true, gate: 'pop', viewRange: 153, name: 'town-quay-houses',
    attrs: { aTint: { size: 3, get: (it) => it.tint } },
  });

  // 山坡梯田式联排小楼（靠山侧高景物 → popB）
  const hillMat = attachBotany(tintedBody());
  hillMat.side = THREE.DoubleSide;
  const hillItems = [];
  const hillX = [29, 67, 134, 189];
  for (let i = 0; i < hillX.length; i++) {
    hillItems.push({
      x: hillX[i], z: 9.4 + (i % 2) * 0.4, ground: 'terrain',
      tint: tintOf(PASTELS[(i * 2) % PASTELS.length]),
    });
  }
  const hill = kit.add('town', hillRowGeometry(), hillMat, hillItems, {
    shadow: true, receive: true, gate: 'popB', viewRange: 170, name: 'town-hill-houses',
    attrs: { aTint: { size: 3, get: (it) => it.tint } },
  });

  receiveFoliageShadow(hill);
  // 石阶小巷 + 葡萄架 + 橄榄树
  const alleyMaterial = mats.body.clone();
  alleyMaterial.onBeforeCompile = mats.body.onBeforeCompile;
  alleyMaterial.side = THREE.DoubleSide;
  const alley = kit.add('town', alleyGeometry(), attachBotany(alleyMaterial), [
    { x: 96, z: 7.0, ground: 'terrain', ry: 0.06 },
    { x: 233, z: 7.0, ground: 'terrain', ry: -0.05 },
  ], {
    shadow: true, gate: 'popB', name: 'town-alley',
  });
  receiveFoliageShadow(alley);
}
