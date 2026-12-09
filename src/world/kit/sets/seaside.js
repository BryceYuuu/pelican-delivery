// 海边公路布景（Stage 0）：棕榈、海滨栏杆、沙滩设施、帆船、栈桥、露台餐厅与山坡小村。
// 坐标都是“槽位内坐标”：x ∈ [0, 240)，由 StageKit 按槽位平移到世界 x。
import * as THREE from 'three';
import { mulberry32, TAU } from '../../../core/math.js';
import { SEA_LEVEL, PERIOD, PIZZERIA_ENTRY_HALF } from '../../layout.js';
import {
  PAL, merge, box, cyl, ico, tubePath, setInst, instanced, jitter, move, place, paint, canopyGeometry, HOUSE_SPOTS,
} from '../kitlib.js';
import {
  sailGeometry, palmGeometry, cypressGeometry, pineGeometry, bushGeometry, tuftGeometry, loungerGeometry,
  litBox, benchProp, planterProp, pottedPlantProp, bollardProp, bikeRackProp, bikeProp,
  binProp, signPostProp, postBoxProp, hedgeProp, cafeSetProp, fenceProp, awningProp, clotheslineProp,
} from '../props.js';
import {
  REST_X, PIZZERIA_X, HOUSE_VARIANTS, houseGeometry, facadeEnsure,
} from '../buildings.js';
import { groundY } from '../stageKit.js';
import { placeRestaurants } from './restaurants.js';
import { attachBotany, foliageDepth, treeWind } from '../botany.js';


/* ─────────────────────────────────────────────────────────────
 * 海边渔屋：木桩架起的木屋，波纹屋面 + 门廊 + 渔网浮球。
 * 全部并进已有的 seaside-beach 批次，不新增 draw call。
 * ───────────────────────────────────────────────────────────── */

/** 波纹屋面板：正弦起伏的薄板，正反两套顶点避免从下方看穿 */
function corrugatedSheet(w, d, waves, amp, hex) {
  const cols = waves * 4;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= cols; i++) {
    const u = i / cols;
    const x = (u - 0.5) * w;
    const y = Math.sin(u * waves * Math.PI * 2) * amp;
    pos.push(x, y, -d / 2, x, y, d / 2);
  }
  const n = pos.length / 3;
  for (let i = 0; i < n; i++) pos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  for (let i = 0; i < cols; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    const b = n + a;
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return paint(geo, hex);
}

/** 木桩渔屋：桩基 + 木板墙 + 波纹屋面 + 门廊 + 渔网浮球 */
function fishingHutGeometry(rnd, accent) {
  const parts = [];
  const w = 2.35;
  const d = 2.15;
  const deckY = 0.4;
  const wallH = 1.5;
  const rows = 6;
  const tone = [accent, 0xefe4cd, 0xdfd0b2];

  // 木桩基础：四根桩斜插进沙里
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * (w / 2 - 0.17);
      const pz = sz * (d / 2 - 0.17);
      parts.push(cyl(0.075, 0.1, 1.1, 6, px, deckY - 0.55, pz, PAL.woodDark));
      parts.push(box(0.19, 0.07, 0.19, px, deckY - 0.02, pz, PAL.woodDark));
      parts.push(box(0.07, 0.9, 0.07, px + sx * 0.06, deckY - 0.52, pz, PAL.woodDark));
    }
  }
  for (const sz of [-1, 1]) {
    parts.push(box(w - 0.24, 0.055, 0.055, 0, deckY - 0.36, sz * (d / 2 - 0.17), PAL.wood));
  }

  // 木板地板
  for (let i = 0; i < 5; i++) {
    parts.push(box(w + 0.14, 0.07, d / 5 - 0.025, 0, deckY - 0.035, -d / 2 + (i + 0.5) * d / 5,
      i % 2 ? PAL.woodLight : PAL.wood));
  }

  // 木板墙：一块一块拼，板缝留出阴影
  for (const sz of [-1, 1]) {
    for (let i = 0; i < rows; i++) {
      parts.push(box(w, wallH / rows - 0.02, 0.07, 0, deckY + (i + 0.5) * (wallH / rows),
        sz * (d / 2 - 0.035), tone[i % 3]));
    }
  }
  for (const sx of [-1, 1]) {
    for (let i = 0; i < rows; i++) {
      parts.push(box(0.07, wallH / rows - 0.02, d, sx * (w / 2 - 0.035),
        deckY + (i + 0.5) * (wallH / rows), 0, tone[(i + 1) % 3]));
    }
  }
  // 角柱与腰线
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(box(0.1, wallH + 0.06, 0.1, sx * (w / 2 - 0.05), deckY + wallH / 2,
        sz * (d / 2 - 0.05), PAL.woodDark));
    }
  }
  parts.push(box(w + 0.06, 0.07, d + 0.06, 0, deckY + wallH - 0.02, 0, PAL.woodDark));

  // 门与窗
  parts.push(box(0.62, 1.28, 0.06, -0.45, deckY + 0.64, d / 2 + 0.02, PAL.woodDark));
  parts.push(box(0.5, 0.44, 0.05, 0.52, deckY + 0.98, d / 2 + 0.02, PAL.glass));
  parts.push(box(0.6, 0.06, 0.1, 0.52, deckY + 1.23, d / 2 + 0.03, PAL.cream));
  parts.push(box(0.06, 0.5, 0.1, 0.52, deckY + 0.98, d / 2 + 0.03, PAL.cream));

  // 波纹屋面：两坡 + 屋脊压条
  const rise = 0.62;
  const eave = deckY + wallH + 0.06;
  for (const sz of [-1, 1]) {
    const sheet = corrugatedSheet(w + 0.4, d * 0.72, 7, 0.035, sz > 0 ? 0xb4543c : 0x9c4634);
    sheet.rotateX(sz * Math.atan2(rise, d * 0.5));
    sheet.translate(0, eave + rise * 0.5, sz * d * 0.27);
    parts.push(sheet);
  }
  parts.push(box(w + 0.46, 0.1, 0.2, 0, eave + rise + 0.02, 0, 0x8f3f2f));

  // 门廊：平台 + 两根柱 + 遮阳篷
  const porchZ = d / 2 + 0.34;
  parts.push(box(1.34, 0.07, 0.72, -0.36, deckY - 0.05, porchZ, PAL.woodLight));
  for (const sx of [-0.92, 0.2]) {
    parts.push(cyl(0.055, 0.065, 1.35, 5, sx, deckY + 0.64, porchZ + 0.28, PAL.wood));
  }
  // 遮阳篷：五条条纹布板斜搭在门廊上
  for (let i = 0; i < 5; i++) {
    const slat = box(0.32, 0.04, 0.94, 0, 0, 0, i % 2 ? 0xf2e6cd : accent);
    slat.rotateX(-0.24);
    slat.translate(-0.36 + (i - 2) * 0.33, deckY + 1.34, porchZ + 0.14);
    parts.push(slat);
  }
  parts.push(box(1.74, 0.05, 0.06, -0.36, deckY + 1.22, porchZ + 0.56, PAL.woodDark));

  // 渔网：挂在门边的墙上的一小片网格
  for (let i = 0; i < 3; i++) {
    parts.push(box(0.016, 0.62, 0.016, -1.03 + i * 0.1, deckY + 0.62, d / 2 + 0.035, 0xd9c9a4));
  }
  for (let i = 0; i < 4; i++) {
    parts.push(box(0.26, 0.016, 0.016, -0.98, deckY + 0.37 + i * 0.17, d / 2 + 0.035, 0xd9c9a4));
  }
  // 浮球：一串系在檐下的小球
  parts.push(box(0.014, 0.014, 0.66, 0.94, deckY + wallH - 0.1, d / 2 + 0.06, 0xbfae8a));
  for (let i = 0; i < 4; i++) {
    parts.push(ico(0.078, 0, 0.94, deckY + wallH - 0.19 - i * 0.13,
      d / 2 + 0.06 + (i % 2 ? 0.045 : -0.045), i % 2 ? 0xe0663f : 0xf2e2bb));
  }

  // 门口的渔箱与水桶
  parts.push(box(0.42, 0.3, 0.34, 0.62, deckY + 0.15, d / 2 - 0.12, PAL.wood));
  parts.push(cyl(0.15, 0.13, 0.3, 8, 0.62, deckY + 0.15, d / 2 - 0.12, 0x4a5a5c));
  return merge(parts);
}

export function buildSeaside(ctx) {
  const { kit, mats, shared } = ctx;
  const waterfrontWood = [];
  const beachObjects = [];
  const groundCover = [];
  const hillside = [];

  // 每个槽位按自身起伏烘焙静态小件，保留摆放高度与朝向。
  // 合并几何体要求所有输入的属性集一致：民居带 aFacade 标签，
  // 树与街具没有，这里统一补上默认标签再合并。
  const batch = (parts) => (slotX) => merge(facadeEnsure(parts.flatMap(([geometry, items]) => items.map((item) => {
    const scale = item.s ?? 1;
    const local = geometry.clone().scale(scale, scale, scale);
    const y = groundY(item.ground, slotX + item.x, item.z, item.y);
    return place(local, 0, item.ry ?? 0, 0, item.x, y, item.z);
  }))));

  /* ── 海滨木栏杆（避开餐厅门脸） ── */
  const RAIL_LEN = 12;
  function createRailSegment(length) {
    const parts = [];
    for (const px of [0.5, length - 0.5]) {
      parts.push(box(0.11, 1.25, 0.11, px, 0.34, 0, PAL.wood));
      parts.push(box(0.17, 0.17, 0.17, px, 0.08, 0, PAL.woodDark));
      parts.push(box(0.14, 0.08, 0.14, px, 0.98, 0, PAL.woodLight));
    }
    for (const y of [0.86, 0.52]) {
      parts.push(box(length, 0.07, 0.06, length * 0.5, y, 0, PAL.woodLight));
    }
    return merge(parts);
  }
  const fullRail = createRailSegment(RAIL_LEN);
  const entranceLeft = PIZZERIA_X - PIZZERIA_ENTRY_HALF;
  const entranceRight = PIZZERIA_X + PIZZERIA_ENTRY_HALF;
  const railSpots = [];
  for (let i = 0; i < 20; i++) {
    const x = i * RAIL_LEN;
    if (REST_X.some((stop) => Math.abs(x + RAIL_LEN * 0.5 - stop) < 5)) continue;
    const end = x + RAIL_LEN;
    if (end <= entranceLeft || x >= entranceRight) {
      railSpots.push({ x, z: -7.5 });
    } else if (x < entranceLeft) {
      waterfrontWood.push([createRailSegment(entranceLeft - x), [{ x, z: -7.5 }]]);
    } else if (end > entranceRight) {
      waterfrontWood.push([createRailSegment(end - entranceRight), [{ x: entranceRight, z: -7.5 }]]);
    }
  }
  waterfrontWood.push([fullRail, railSpots]);

  /* ── 棕榈（顶点着色器里随风摇摆） ── */
  const palmVariants = [palmGeometry(mulberry32(11), 4.9, 8), palmGeometry(mulberry32(37), 5.6, 9)];
  const palmH = [5.6, 6.3];
  const palmClusters = [14, 48, 80, 112];
  const palmSlots = [[], []];
  const prnd = mulberry32(4242);
  for (let ci = 0; ci < palmClusters.length; ci++) {
    for (let i = 0; i < 2; i++) {
      const v = Math.floor(prnd() * 2);
      palmSlots[v].push({
        x: palmClusters[ci] + (prnd() - 0.5) * 5.5,
        z: -8.8 - prnd() * 3.2,
        s: 0.88 + prnd() * 0.22,
        ry: prnd() * TAU,
        phase: prnd() * TAU,
      });
    }
  }
  palmVariants.forEach((geo, vi) => {
    const mat = mats.foliage.clone();
    const wind = treeWind(shared, palmH[vi], 0.19);
    mat.onBeforeCompile = wind;
    mat.customProgramCacheKey = () => 'coastal-palm-wind';
    const entry = kit.add('seaside', geo, attachBotany(mat), palmSlots[vi], {
      shadow: true,
      receive: true,
      name: 'palm-' + vi,
      attrs: { aPhase: { size: 1, get: (it) => [it.phase] } },
    });
    const depth = foliageDepth(wind);
    for (const mesh of entry.meshes) mesh.customDepthMaterial = depth;
  });

  /* ── 靠山一侧的柏树与松树（z ≥ 23，在开场横版镜头的相机身后） ── */
  const treeSpots = { cypress: [], pine: [] };
  const trnd = mulberry32(909);
  for (let i = 0; i < 6; i++) {
    treeSpots.cypress.push({ x: trnd() * PERIOD, z: 23 + trnd() * 40, s: 0.8 + trnd() * 0.5, ry: trnd() * TAU });
  }
  for (let i = 0; i < 5; i++) {
    treeSpots.pine.push({ x: trnd() * PERIOD, z: 27 + trnd() * 56, s: 0.85 + trnd() * 0.45, ry: trnd() * TAU });
  }
  for (const items of Object.values(treeSpots)) {
    for (const item of items) item.y = -0.32;
  }
  hillside.push([cypressGeometry(mulberry32(5)), treeSpots.cypress]);
  hillside.push([pineGeometry(mulberry32(15)), treeSpots.pine]);

  /* ── 灌木：路肩低矮（<0.9 m）+ 山坡较高 ── */
  const brnd = mulberry32(707);
  const bushSpots = [];
  for (let i = 0; i < 15; i++) {
    const low = i < 7;
    bushSpots.push({
      x: brnd() * PERIOD,
      z: low ? 7.6 + brnd() * 12.5 : 23 + brnd() * 78,
      s: low ? 0.62 + brnd() * 0.26 : 0.95 + brnd() * 0.5,
      ry: brnd() * TAU,
    });
  }
  groundCover.push([bushGeometry(mulberry32(31)), bushSpots]);

  /* ── 草与野花 ── */
  const grnd = mulberry32(313);
  const grassSpots = [];
  for (let i = 0; i < 42; i++) grassSpots.push({ x: grnd() * PERIOD, z: -13.6 - grnd() * 11, s: 0.8 + grnd() * 0.6, ry: grnd() * TAU });
  const vergeSpots = [];
  for (let i = 0; i < 18; i++) vergeSpots.push({ x: grnd() * PERIOD, z: 7.4 + grnd() * 13, s: 0.8 + grnd() * 0.6, ry: grnd() * TAU });
  groundCover.push([tuftGeometry(mulberry32(3), false), grassSpots]);
  groundCover.push([tuftGeometry(mulberry32(8), true), vergeSpots]);

  /* ── 礁石 ── */
  const rockGeo = jitter(ico(0.55, 0, 0, 0, 0, PAL.stone), 0.13, 77);
  rockGeo.scale(1.15, 0.72, 0.95);
  const rrnd = mulberry32(505);
  const rockSpots = [];
  for (let i = 0; i < 9; i++) {
    const beach = rrnd() > 0.45;
    rockSpots.push({
      x: rrnd() * PERIOD,
      z: beach ? -14 - rrnd() * 16 : 24 + rrnd() * 80,
      s: (0.5 + rrnd() * 1.1) * (beach ? 0.55 : 1),
      ry: rrnd() * TAU,
      y: 0.05,
    });
  }
  for (const [x, z] of [[24, -17.6], [45, 9.4], [88, -20], [142, 10.4], [163, -22], [206, 8.9]]) {
    rockSpots.push({ x, z, y: -0.1, s: 1.05 + rrnd() * 0.42, ry: rrnd() * TAU });
  }
  beachObjects.push([rockGeo, rockSpots]);

  // 三处坡脚观景段：散落的砌石、滨海灌木与盐生野花从步道抬升到中景。
  const stoneRow = [];
  const shrubs = [];
  const flowers = [];
  const vrnd = mulberry32(1747);
  for (const [x, z] of [[42, 8.65], [105, 9.3], [177, 9.05]]) {
    for (let i = -3; i <= 3; i++) {
      const wx = x + i * 1.48;
      const wz = z + i * i * 0.074;
      stoneRow.push({ x: wx, z: wz, s: 0.78 + vrnd() * 0.5, ry: (vrnd() - 0.5) * 0.5 });
      shrubs.push({ x: wx + 0.4, z: wz + 1.3 + vrnd() * 2.5, y: -0.08, s: 0.61 + vrnd() * 0.4 });
      flowers.push({ x: wx + 0.7, z: wz - 0.5 + vrnd() * 0.2, s: 0.8 + vrnd() * 0.6, ry: vrnd() * TAU });
    }
  }
  const stoneBlock = merge([
    box(1.32, 0.65, 0.65, 0, 0, 0, PAL.stoneDark),
    box(1.42, 0.12, 0.75, 0, 0.36, 0, PAL.stone),
    box(0.53, 0.15, 0.055, -0.27, 0.12, -0.33, PAL.stone),
  ]);
  beachObjects.push([stoneBlock, stoneRow]);
  groundCover.push([bushGeometry(mulberry32(1748)), shrubs], [tuftGeometry(mulberry32(1749), true), flowers]);

  // 海湾的白石信号塔与朱红灯室，沿路越过餐厅屋顶仍能辨认。
  const beacon = [
    cyl(1.36, 1.55, 2.25, 12, 0, -0.74, 0, 0x93867a),
    cyl(0.91, 1.21, 5.5, 12, 0, 2.90, 0, 0xe8dfc8),
    cyl(1.16, 1.16, 0.26, 12, 0, 1.96, 0, 0xc26344),
    cyl(1.38, 1.14, 0.22, 12, 0, 5.65, 0, 0xe0c9ab),
    cyl(1.38, 1.38, 0.12, 12, 0, 5.81, 0, 0xe9d9bd),
    cyl(0.71, 0.76, 0.86, 10, 0, 6.32, 0, 0xb9aa86),
    cyl(0.14, 0.92, 0.66, 12, 0, 7.04, 0, 0xab4939),
    box(0.52, 1.18, 0.12, 0, 0.80, 1.14, 0x34515b),
    box(0.76, 0.16, 0.2, 0, 1.46, 1.13, 0xcab59a),
  ];
  const rail = [];
  for (let i = 0; i <= 12; i++) {
    const angle = i / 12 * TAU;
    const x = 1.27 * Math.cos(angle);
    const z = 1.27 * Math.sin(angle);
    rail.push(new THREE.Vector3(x, 6.31, z));
    if (i < 12) beacon.push(box(0.045, 0.50, 0.045, x, 6.06, z, 0x455356));
    if (i < 10) {
      const frame = i / 10 * TAU;
      beacon.push(box(0.055, 0.86, 0.055, Math.cos(frame) * 0.73, 6.32,
        Math.sin(frame) * 0.73, 0x593b37));
    }
  }
  beacon.push(tubePath(rail, rail.map(() => 0.035), 4, 0x455356));
  beachObjects.push([merge(beacon), [{ x: 51, z: -30.7, ry: 0.8, s: 1.18 }]]);

  /* ── 沙滩遮阳伞 + 躺椅 ── */
  const umbrellaGeoA = merge([
    cyl(0.045, 0.055, 2.35, 6, 0, 1.17, 0, PAL.woodLight),
    move(canopyGeometry(1.28, 0.52, [PAL.teal, PAL.cream, PAL.teal, PAL.cream, PAL.teal, PAL.cream, PAL.teal, PAL.cream]), 0, 2.3, 0),
    cyl(0.2, 0.24, 0.08, 6, 0, 0.04, 0, PAL.stoneDark),
  ]);
  const umbrellaGeoB = merge([
    cyl(0.045, 0.055, 2.35, 6, 0, 1.17, 0, PAL.woodLight),
    move(canopyGeometry(1.28, 0.52, [PAL.coral, PAL.cream, PAL.coral, PAL.cream, PAL.coral, PAL.cream, PAL.coral, PAL.cream]), 0, 2.3, 0),
    cyl(0.2, 0.24, 0.08, 6, 0, 0.04, 0, PAL.stoneDark),
  ]);
  const urnd = mulberry32(1213);
  const uSpots = [];
  for (let i = 0; i < 8; i++) uSpots.push({ x: urnd() * PERIOD, z: -15.0 - urnd() * 5.2, s: 0.9 + urnd() * 0.25, ry: urnd() * TAU, b: urnd() > 0.5 });
  const loungerItems = [];
  for (const u of uSpots) {
    const la = u.ry + 1.9;
    loungerItems.push({ x: u.x + Math.cos(la) * 1.75, z: u.z + Math.sin(la) * 1.75, ry: la + Math.PI * 0.5, s: u.s });
  }
  beachObjects.push([umbrellaGeoA, uSpots.filter((u) => u.b)]);
  beachObjects.push([umbrellaGeoB, uSpots.filter((u) => !u.b)]);
  beachObjects.push([loungerGeometry(), loungerItems]);

  /* ── 沙滩小屋 ── */
  const hrnd = mulberry32(191);
  const hSpots = [];
  for (let i = 0; i < 2; i++) hSpots.push({ x: 38 + i * 5.5 + hrnd() * 2, z: -17.5 - hrnd() * 3, s: 0.9 + hrnd() * 0.2, ry: hrnd() * 0.4 - 0.2, a: true });
  for (let i = 0; i < 2; i++) hSpots.push({ x: 156 + i * 5.5 + hrnd() * 2, z: -18 - hrnd() * 3, s: 0.9 + hrnd() * 0.2, ry: hrnd() * 0.4 - 0.2, a: false });
  for (const h of hSpots) h.y = 0.22;   // 架在木桩上，桩头露在沙面
  beachObjects.push([fishingHutGeometry(mulberry32(61), PAL.teal), hSpots.filter((h) => h.a)]);
  beachObjects.push([fishingHutGeometry(mulberry32(83), PAL.coral), hSpots.filter((h) => !h.a)]);

  /* ── 木栈桥（桩柱伸进沙里，坡顶处也不会悬空） ── */
  {
    const pierLen = 12;
    const parts = [];
    for (let i = 0; i < 10; i++) {
      const z = -(i / 9) * pierLen;
      parts.push(box(2.3, 0.09, 0.78, 0, 0, z, i % 2 ? PAL.wood : PAL.woodLight));
    }
    for (let i = 0; i <= 5; i++) {
      const z = -(i / 5) * pierLen;
      const hgt = 3.6;
      parts.push(cyl(0.12, 0.15, hgt, 5, -0.92, -hgt * 0.5 - 0.05, z, PAL.woodDark));
      parts.push(cyl(0.12, 0.15, hgt, 5, 0.92, -hgt * 0.5 - 0.05, z, PAL.woodDark));
    }
    for (let i = 0; i <= 8; i++) {
      const z = -(i / 8) * pierLen;
      parts.push(box(0.07, 0.8, 0.07, -1.06, 0.44, z, PAL.woodLight));
    }
    parts.push(box(0.08, 0.08, pierLen + 0.6, -1.06, 0.82, -pierLen * 0.5, PAL.woodLight));
    parts.push(box(2.6, 0.1, 2.2, 0, 0, -pierLen - 0.9, PAL.woodLight));
    waterfrontWood.push([merge(parts), [{ x: 150, z: -13.4, y: 0.62 }]]);
  }

  /* ── 帆船（动态：随波轻摇） ── */
  const hull = (() => {
    const g = new THREE.SphereGeometry(1, 9, 5);
    g.scale(1.75, 0.58, 0.66);
    const c = new THREE.Color(PAL.terracotta);
    const cnt = g.attributes.position.count;
    const arr = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) {
      arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  })();
  const boatGeo = merge([
    hull,
    box(2.1, 0.09, 0.9, -0.1, 0.34, 0, PAL.cream),
    cyl(0.045, 0.06, 3.1, 6, 0.15, 1.9, 0, PAL.woodLight),
    sailGeometry(2.85, 1.35, 0xfaf3e4),
    box(0.06, 0.06, 1.5, 0, 0, 0, PAL.woodLight),
  ]);
  const brnd2 = mulberry32(333);
  const boatSpots = [];
  // 帆船放在离岸较远的深水区：坡顶处陆地会向海侧延伸，浅水区会被地形盖住
  for (let i = 0; i < 3; i++) {
    boatSpots.push({ x: brnd2() * PERIOD, z: -140 - brnd2() * 75, ry: brnd2() * TAU, s: 0.85 + brnd2() * 0.5, phase: brnd2() * TAU });
  }
  const boats = instanced(boatGeo, mats.body, boatSpots.length * kit.slots, { name: 'sailboat' });
  boats.count = 0;
  boats.visible = false;
  boats.boundingSphere = new THREE.Sphere(new THREE.Vector3(200, 0, -180), 900);
  kit.group.add(boats);
  kit.addDynamic(({ time }) => {
    let n = 0;
    for (let i = 0; i < kit.slots; i++) {
      if (kit.slotSet(i) !== 'seaside') continue;
      const x0 = kit.slotX0(i);
      for (const b of boatSpots) {
        const bob = Math.sin(time * 0.62 + b.phase) * 0.16;
        const yaw = b.ry + Math.sin(time * 0.3 + b.phase) * 0.03;
        setInst(boats, n++, x0 + b.x, SEA_LEVEL + bob - 0.2, b.z, yaw, b.s);
      }
    }
    boats.count = n;
    boats.visible = n > 0;
    boats.instanceMatrix.needsUpdate = true;
  });

  /* ─────────────────────────────────────────────────────────────
   * 路边细节：海崖步道（靠山一侧）与山坡梯田。
   * 全部并入已有的 4 个批次（boardwalk / beach / ground-cover / hillside），
   * 不新增 kit.add，因此 draw call 不变。
   * ───────────────────────────────────────────────────────────── */

  // 客人站位（CUSTOMER_Z = 5.9）附近不放落地家具
  const CR_SPOTS = [10, 78, 110, 150, 210];
  const freeOfCustomer = (x, gap = 4.0) => !CR_SPOTS.some((cx) => Math.abs(x - cx) < gap);
  const drnd = mulberry32(20260605);

  /* 步道灯柱：成对出现，组与组之间留白 */
  {
    const bollardSpots = [];
    for (const bx of [2, 21, 42, 62, 83, 104, 125, 146, 167, 188, 209, 230]) {
      const pair = drnd() > 0.4;
      for (let i = 0; i < (pair ? 2 : 1); i++) {
        const x = bx + i * 4.8 + (drnd() - 0.5) * 0.9;
        if (!freeOfCustomer(x, 3.6)) continue;
        bollardSpots.push({
          x, z: 7.9 + (drnd() - 0.5) * 0.5, ground: 'terrain',
          s: 0.92 + drnd() * 0.16, ry: drnd() * TAU,
        });
      }
    }
    beachObjects.push([bollardProp(mulberry32(8801)), bollardSpots]);
    beachObjects.push([bollardProp(mulberry32(8802), { body: 0x3d4650 }), bollardSpots
      .filter((_, i) => i % 3 === 0)
      .map((b) => ({ ...b, x: b.x + 2.6, z: b.z + 0.9 }))]);
  }

  /* 步道长椅：面向公路，两种木色交替 */
  {
    const benchSpots = [];
    const spots = [12, 34, 56, 96, 130, 174, 214];
    for (const bx of spots) {
      if (!freeOfCustomer(bx, 3.6)) continue;
      benchSpots.push({
        x: bx, z: 10.2 + (drnd() - 0.5) * 0.7, ground: 'terrain',
        ry: Math.PI + (drnd() - 0.5) * 0.45, s: 0.95 + drnd() * 0.12,
      });
    }
    beachObjects.push([benchProp(mulberry32(8803)), benchSpots]);
    beachObjects.push([benchProp(mulberry32(8804), { wood: 0x9a6b3c, wood2: 0xc79a63 }),
      benchSpots.map((b, i) => (i % 2 ? { ...b, x: b.x + 6.2, z: b.z + 1.4, ry: b.ry + 0.25 } : null))
        .filter(Boolean)]);
  }

  /* 路牌 / 垃圾桶 / 邮筒 / 花箱：落在步道节点上 */
  {
    const signSpots = [18, 70, 118, 166, 218]
      .filter((x) => freeOfCustomer(x, 3.6))
      .map((x) => ({ x, z: 9.0 + (drnd() - 0.5) * 0.6, ground: 'terrain', ry: (drnd() - 0.5) * 0.9 }));
    beachObjects.push([signPostProp(mulberry32(8805)), signSpots]);
    beachObjects.push([signPostProp(mulberry32(8806), { a: PAL.tealDark, b: PAL.mustard }),
      signSpots.map((s, i) => (i % 2 ? { ...s, x: s.x + 24, z: s.z - 0.8 } : null)).filter(Boolean)]);

    const binSpots = [34, 96, 174]
      .map((x) => ({ x: x + 1.8, z: 9.9, ground: 'terrain', ry: drnd() * TAU }));
    beachObjects.push([binProp(mulberry32(8807)), binSpots]);

    beachObjects.push([postBoxProp(mulberry32(8808)), [
      { x: 52, z: 9.5, ground: 'terrain', ry: 0.35 },
      { x: 188, z: 9.7, ground: 'terrain', ry: -0.45 },
    ]]);

    const planterSpots = [];
    for (const px of [24, 64, 104, 158, 200]) {
      if (!freeOfCustomer(px, 3.6)) continue;
      planterSpots.push({ x: px, z: 8.4 + (drnd() - 0.5) * 0.5, ground: 'terrain', ry: drnd() * TAU, s: 0.9 + drnd() * 0.2 });
    }
    beachObjects.push([planterProp(mulberry32(8809)), planterSpots]);
    beachObjects.push([planterProp(mulberry32(8810), { box: PAL.stoneDark, rim: PAL.stone, green: PAL.sage }),
      planterSpots.filter((_, i) => i % 2 === 0)
        .map((p) => ({ ...p, x: p.x + 3.4, z: p.z + 1.5 }))]);
  }

  /* 绿篱：沿着路肩成组出现，组间留出空档 */
  {
    const hedgeSpots = [];
    const groups = [[4, 6.6], [21, 23.6], [42], [62, 64.6], [84], [104, 106.6],
      [126], [148], [169, 171.6], [191], [212], [230]];
    for (const pair of groups) {
      for (const hx of pair) {
        hedgeSpots.push({
          x: hx, z: 8.65 + (drnd() - 0.5) * 0.7, ground: 'terrain',
          ry: (drnd() - 0.5) * 0.3, s: 0.86 + drnd() * 0.28,
        });
      }
    }
    groundCover.push([hedgeProp(mulberry32(8811)), hedgeSpots]);
    groundCover.push([hedgeProp(mulberry32(8812), { greens: [PAL.olive, PAL.sage, PAL.grassDark] }),
      hedgeSpots.filter((_, i) => i % 2 === 1)
        .map((h) => ({ ...h, x: h.x + 11.4, z: h.z + 2.6 }))]);
  }

  /* 自行车停放点 */
  {
    const rackSpots = [
      { x: 22, z: 8.5, ground: 'terrain', ry: 0.22 },
      { x: 124, z: 8.5, ground: 'terrain', ry: -0.3 },
    ];
    beachObjects.push([bikeRackProp(mulberry32(8813)), rackSpots]);
    beachObjects.push([bikeProp(mulberry32(8814)), [
      { x: 22.7, z: 8.8, ground: 'terrain', ry: 1.52 },
      { x: 124.8, z: 8.9, ground: 'terrain', ry: 1.18 },
    ]]);
  }

  /* 崖上咖啡座 + 遮阳篷：成对的小型停留点（属于高景物，走 popB 批次） */
  {
    const cafeSpots = [];
    for (const cx of [30, 82, 145]) {
      cafeSpots.push({ x: cx, z: 12.6, ground: 'terrain', ry: drnd() * TAU, s: 0.95 + drnd() * 0.12 });
    }
    hillside.push([cafeSetProp(mulberry32(8815)), cafeSpots]);
    hillside.push([awningProp(mulberry32(8816)), [
      { x: 32.2, z: 13.6, ground: 'terrain', ry: 0.12 },
      { x: 147.2, z: 13.4, ground: 'terrain', ry: -0.08 },
    ]]);
    hillside.push([fenceProp(mulberry32(8817), { len: 4.2 }), [
      { x: 26.5, z: 14.2, ground: 'terrain', ry: 0.06 },
      { x: 88.5, z: 13.6, ground: 'terrain', ry: -0.1 },
      { x: 176, z: 14.4, ground: 'terrain', ry: 0.14 },
    ]]);
  }

  /* 海滨小屋之间的晾衣绳 */
  beachObjects.push([clotheslineProp(mulberry32(8818)), [
    { x: 44.5, z: -16.4, ground: 'terrain', ry: 0.07 },
    { x: 151.5, z: -16.8, ground: 'terrain', ry: -0.05 },
  ]]);

  /* 山坡梯田：挡土墙勾出等高线，石阶连到村庄 */
  {
    const wallSpots = [];
    let x = 3;
    let i = 0;
    while (x < 236) {
      if (!(x > 22 && x < 34) && !(x > 88 && x < 96)) {
        wallSpots.push({ x, z: 22.4 + (i % 2) * 0.35, ground: 'terrain', ry: 0, s: 0.88 + drnd() * 0.26 });
      }
      x += 9.4 + drnd() * 1.4;
      i++;
    }
    const wallGeo = merge([
      litBox(5.0, 0.46, 0.55, 0, 0.23, 0, PAL.stoneDark, { top: 0.2, bottom: 0.22 }),
      litBox(5.06, 0.42, 0.5, 0, 0.67, 0.02, PAL.stone, { top: 0.22, bottom: 0.2 }),
      litBox(5.14, 0.14, 0.68, 0, 0.95, 0.04, PAL.sandPale, { top: 0.26 }),
    ]);
    hillside.push([wallGeo, wallSpots]);

    const upperSpots = [];
    x = 8;
    i = 0;
    while (x < 230) {
      if (!(x > 60 && x < 70)) {
        upperSpots.push({ x, z: 34.2 + (i % 2) * 0.4, ground: 'terrain', ry: 0, s: 0.86 + drnd() * 0.24 });
      }
      x += 13.5 + drnd() * 2.2;
      i++;
    }
    hillside.push([wallGeo, upperSpots]);

    const stairs = merge([
      ...Array.from({ length: 7 }, (_, k) => litBox(1.72, 0.2, 0.74, 0, 0.04 + k * 0.2, -k * 0.72,
        k % 2 ? PAL.stone : PAL.stoneDark, { top: 0.24, bottom: 0.2 })),
      litBox(0.22, 0.92, 5.1, -0.96, 0.24, -2.3, PAL.stoneDark, { top: 0.22, bottom: 0.2 }),
      litBox(0.22, 0.92, 5.1, 0.96, 0.24, -2.3, PAL.stoneDark, { top: 0.22, bottom: 0.2 }),
    ]);
    hillside.push([stairs, [
      { x: 26, z: 23.6, ground: 'terrain', ry: 0 },
      { x: 92, z: 23.4, ground: 'terrain', ry: 0 },
      { x: 168, z: 23.8, ground: 'terrain', ry: 0 },
    ]]);
  }

  /* 山坡观景亭 */
  {
    const roof = new THREE.ConeGeometry(2.05, 0.88, 8);
    roof.translate(0, 2.92, 0);
    const gazebo = merge([
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) =>
        cyl(0.09, 0.11, 2.42, 6, sx * 1.28, 1.21, sz * 1.05, PAL.wood))),
      paint(roof, PAL.roofTile),
      litBox(2.95, 0.12, 2.42, 0, 2.44, 0, PAL.woodLight, { top: 0.24 }),
      litBox(2.4, 0.1, 0.52, 0, 0.52, -0.92, PAL.wood, { top: 0.2 }),
      cyl(0.09, 0.11, 0.52, 5, -0.95, 0.26, -0.92, PAL.wood),
      cyl(0.09, 0.11, 0.52, 5, 0.95, 0.26, -0.92, PAL.wood),
    ]);
    hillside.push([gazebo, [
      { x: 36, z: 24.6, ground: 'terrain', ry: 0.24 },
      { x: 140, z: 26.4, ground: 'terrain', ry: -0.3 },
    ]]);
  }

  /* 坡面补充：更多树与灌木，把草坡切成有层次的坡地 */
  {
    const trnd2 = mulberry32(7717);
    for (const items of Object.values(treeSpots)) {
      for (let i = 0; i < 3; i++) {
        items.push({
          x: 4 + trnd2() * 232,
          z: 23 + trnd2() * 34,
          s: 0.85 + trnd2() * 0.55,
          ry: trnd2() * TAU,
          y: -0.32,
        });
      }
    }
    const extraBush = [];
    for (let i = 0; i < 12; i++) {
      extraBush.push({
        x: 3 + trnd2() * 234,
        z: 10 + trnd2() * 12,
        s: 0.6 + trnd2() * 0.42,
        ry: trnd2() * TAU,
      });
    }
    groundCover.push([bushGeometry(mulberry32(7718)), extraBush]);
    for (let i = 0; i < 12; i++) {
      bushSpots.push({
        x: 3 + trnd2() * 234,
        z: 24 + trnd2() * 30,
        s: 0.9 + trnd2() * 0.55,
        ry: trnd2() * TAU,
      });
    }
    for (let i = 0; i < 14; i++) {
      vergeSpots.push({
        x: 3 + trnd2() * 234,
        z: 8.2 + trnd2() * 11,
        s: 0.8 + trnd2() * 0.6,
        ry: trnd2() * TAU,
      });
    }
    for (let i = 0; i < 10; i++) {
      grassSpots.push({
        x: trnd2() * PERIOD,
        z: -13.8 - trnd2() * 10,
        s: 0.8 + trnd2() * 0.6,
        ry: trnd2() * TAU,
      });
    }
  }

  placeRestaurants(ctx, 'seaside');

  /* ── 山坡小村 ── */
  HOUSE_VARIANTS.forEach((v, vi) => {
    const geo = houseGeometry(v, mulberry32(200 + vi * 11));
    const items = HOUSE_SPOTS.filter((s) => s.v === vi).map((s) => ({ x: s.x, z: s.z, ry: Math.PI + s.ry, s: s.s }));
    hillside.push([geo, items]);
  });

  // 山坡批以槽位中心为缩放支点，避免弹出时整排景物向槽位起点聚拢。
  const origin = { x: 0, z: 0, ground: 'none' };
  const hillOrigin = { x: PERIOD / 2, z: 22, ground: 'none' };
  kit.add('seaside', batch(waterfrontWood), mats.wood, [origin], { name: 'seaside-boardwalk' });
  kit.add('seaside', batch(beachObjects), mats.body, [origin], { name: 'seaside-beach', receive: true });
  kit.add('seaside', batch(groundCover), mats.foliage, [origin], { name: 'seaside-ground-cover' });
  const hillsideMaterial = mats.body.clone();
  hillsideMaterial.onBeforeCompile = mats.body.onBeforeCompile;
  hillsideMaterial.side = THREE.DoubleSide;
  kit.add('seaside', (x0) => batch(hillside)(x0).translate(-hillOrigin.x, 0, -hillOrigin.z),
    attachBotany(hillsideMaterial), [hillOrigin], { gate: 'popB', name: 'seaside-village', receive: true });
}
