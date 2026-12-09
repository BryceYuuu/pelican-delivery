// 所有 Stage 共有的布景：路灯（两侧）、夜间路面光斑、街道家具、取餐区与送达标记。
import * as THREE from 'three';
import { mulberry32 } from '../../../core/math.js';
import { makeCanvas, canvasTexture } from '../../textures.js';
import { PAL, merge, box, cyl, sph, ico, tubePath, place } from '../kitlib.js';
import { benchProp, planterProp, bikeRackProp, litBox } from '../props.js';
import { REST_X } from '../buildings.js';

/**
 * 路灯：铸铁灯柱 + 鹅颈弯臂 + 灯笼灯头（灯球单独用发光材质）。
 * 灯杆顶端插进柱头套环、弯臂从柱心起弧、弯臂末端插进灯帽——三处连接都不留缝。
 */
function lampGeometries() {
  const parts = [];
  const M = PAL.darkMetal;
  // 基座：底盘 + 收腰的柱础 + 柱础环
  parts.push(cyl(0.2, 0.24, 0.12, 8, 0, 0.06, 0, M));
  parts.push(cyl(0.12, 0.19, 0.46, 8, 0, 0.35, 0, M));
  parts.push(cyl(0.14, 0.14, 0.07, 8, 0, 0.615, 0, M));
  // 灯杆：下粗上细（0.62 → 4.92），顶端插进柱头套环；朝向马路的一面有检修门
  parts.push(cyl(0.056, 0.09, 4.3, 8, 0, 2.77, 0, M));
  parts.push(box(0.1, 0.2, 0.02, 0, 1.05, 0.09, M));
  // 柱头套环（4.84 → 5.00）+ 鹅颈弯臂：起点在柱心，末端（y 5.42）插进灯帽
  parts.push(cyl(0.088, 0.075, 0.16, 8, 0, 4.92, 0, M));
  const armPts = [];
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    armPts.push(new THREE.Vector3(0, 4.92 + Math.sin(t * 1.5) * 0.5, t * 1.3));
  }
  parts.push(tubePath(armPts, armPts.map((_, i) => 0.052 - (i / 7) * 0.014), 5, M));
  // 卷草撑：灯杆 → 弯臂中段，两端都埋进构件里
  parts.push(tubePath([
    new THREE.Vector3(0, 4.36, 0.05),
    new THREE.Vector3(0, 4.56, 0.27),
    new THREE.Vector3(0, 4.9, 0.43),
    new THREE.Vector3(0, 5.19, 0.52),
  ], [0.02, 0.018, 0.018, 0.02], 5, M));
  // 灯头：灯帽（5.35 → 5.45，接住弯臂末端）+ 灯罩 + 顶饰
  parts.push(cyl(0.07, 0.1, 0.1, 8, 0, 5.4, 1.3, M));
  parts.push(cyl(0.1, 0.19, 0.16, 10, 0, 5.26, 1.3, M));
  parts.push(ico(0.05, 0, 0, 5.5, 1.3, M));
  return {
    post: merge(parts),
    globe: merge([ico(0.18, 1, 0, 5.12, 1.3, 0xfff0d2)]),
  };
}

/** 夜间路灯光斑：柔和的径向渐变，叠加在路面上 */
function poolTexture() {
  const s = 128;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,214,150,0.85)');
  g.addColorStop(0.35, 'rgba(255,190,120,0.38)');
  g.addColorStop(0.75, 'rgba(255,170,100,0.08)');
  g.addColorStop(1, 'rgba(255,160,90,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return canvasTexture(c, { aniso: 4 });
}

function benchGeometry() {
  return benchProp(mulberry32(3101), { len: 1.6 });
}

function planterGeometry() {
  return planterProp(mulberry32(3103), { w: 0.76, d: 0.46, h: 0.48 });
}



function scooterGeometry() {
  return merge([
    box(0.3, 0.22, 0.9, 0, 0.42, 0, PAL.coral),
    cyl(0.21, 0.21, 0.09, 6, 0, 0.21, 0.55, PAL.darkMetal),
    cyl(0.19, 0.19, 0.09, 6, 0, 0.2, -0.52, PAL.darkMetal),
    cyl(0.05, 0.06, 0.62, 5, 0, 0.62, 0.44, PAL.darkMetal),
    box(0.52, 0.05, 0.05, 0, 0.93, 0.44, PAL.darkMetal),
    box(0.16, 0.14, 0.16, 0, 0.62, 0.5, PAL.glass),
  ]);
}

function bikeRackGeometry() {
  return bikeRackProp(mulberry32(3105));
}

function menuBoardGeometry() {
  const parts = [];
  // A 字立架 + 木框黑板 + 一角压住的纸牌
  for (const s of [-1, 1]) {
    parts.push(place(litBox(0.62, 0.78, 0.05, 0, 0, 0, PAL.darkMetal, { top: 0.22 }), s * 0.18, 0, 0, 0, 0.55, s * 0.14));
  }
  parts.push(litBox(0.68, 0.055, 0.36, 0, 0.98, 0, PAL.darkMetal, { top: 0.26 }));
  parts.push(litBox(0.54, 0.62, 0.02, 0, 0.55, -0.02, 0x2b3038, { top: 0.1 }));
  parts.push(litBox(0.5, 0.58, 0.015, 0, 0.55, -0.03, PAL.cream, { top: 0.16 }));
  parts.push(litBox(0.22, 0.16, 0.012, 0.12, 0.74, -0.042, PAL.coral, { top: 0.2 }));
  return merge(parts);
}

function flatPlane(w, h) {
  const g = new THREE.PlaneGeometry(w, h);
  g.rotateX(-Math.PI / 2);
  return g;
}

export function buildCommon(ctx) {
  const { kit, mats, shared } = ctx;
  const lamp = lampGeometries();
  const lampX = [];
  for (let i = 0; i < 10; i++) lampX.push(6 + i * 24);

  // 海侧路灯：常驻
  const seaLamps = lampX.map((x) => ({ x, z: -5.9, ground: 'sidewalk' }));
  kit.add('*', lamp.post, mats.metal, seaLamps, { shadow: true, viewRange: 168, name: 'lamp-post-sea' });
  kit.add('*', lamp.globe, mats.lamp, seaLamps, { viewRange: 168, name: 'lamp-globe-sea' });
  // 靠山一侧路灯：开场横版镜头下会挡住主角，所以随“靠山一侧揭示”一起出现
  const landLamps = lampX.map((x) => ({ x, z: 5.9, ground: 'sidewalk', ry: Math.PI }));
  kit.add('*', lamp.post, mats.metal, landLamps, { shadow: true, gate: 'popB', viewRange: 168, name: 'lamp-post-land' });
  kit.add('*', lamp.globe, mats.lamp, landLamps, { gate: 'popB', viewRange: 168, name: 'lamp-globe-land' });

  // 夜间路灯光斑
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  mats.pool = poolMat;
  const poolItems = [];
  for (const x of lampX) {
    poolItems.push({ x: x + 0.4, z: -3.9, ground: 'road', y: 0.03 });
    poolItems.push({ x: x - 0.4, z: 3.9, ground: 'road', y: 0.03 });
  }
  const pools = kit.add('*', flatPlane(8.5, 6.5), poolMat, poolItems, { name: 'lamp-pool' });
  pools.hide = true;
  kit.addDynamic(() => {
    const on = shared.uNight.value > 0.02;
    if (pools.hide === on) {
      pools.hide = !on;
      kit.relayout(pools);
    }
    poolMat.opacity = shared.uNight.value * 0.55;
  });

  /* ── 街道家具（海边 / 城市 / 小镇） ── */
  const FURN = ['seaside', 'city', 'town'];
  const benchSpots = [];
  const benchSpotsB = [];
  const planterSpots = [];
  const planterSpotsB = [];
  const scooterSpots = [];
  const rackSpots = [];
  const menuSpots = [];
  // 客人站位（CUSTOMER_Z = 5.9）靠山一侧要让开
  const CUSTOMER_X = [10, 78, 110, 150, 210];
  const clearOfCustomer = (x, gap = 3.4) => !CUSTOMER_X.some((cx) => Math.abs(x - cx) < gap);
  /** 同侧家具保持最小间距，避免叠在一起 */
  const pushSpot = (list, spot, gap = 2.6) => {
    for (const s of list) {
      if (Math.abs(s.x - spot.x) < gap && Math.abs(s.z - spot.z) < 1.5) return false;
    }
    list.push(spot);
    return true;
  };

  for (const rx of REST_X) {
    pushSpot(benchSpots, { x: rx - 6.2, z: -5.35, ground: 'sidewalk' });
    pushSpot(benchSpots, { x: rx + 6.4, z: -5.35, ground: 'sidewalk' });
    pushSpot(planterSpots, { x: rx + 9.4, z: -5.0, ground: 'sidewalk', ry: 0.2 });
    if (clearOfCustomer(rx - 9.6)) {
      pushSpot(planterSpots, { x: rx - 9.6, z: 6.15, ground: 'sidewalk', ry: 0.5 });
    }
    pushSpot(menuSpots, { x: rx - 3.6, z: -4.75, ground: 'sidewalk', ry: -0.25 });
    pushSpot(scooterSpots, { x: rx + 12.2, z: -5.7, ground: 'sidewalk', ry: Math.PI });
  }

  /* 中段（餐厅之间）补密度：成组出现，组间留白 */
  const midPlan = [
    { x: 9, kind: 'bench' }, { x: 15.5, kind: 'planter' }, { x: 21, kind: 'scooter' },
    { x: 45, kind: 'bench' }, { x: 50.5, kind: 'planter' },
    { x: 84, kind: 'bench' }, { x: 90, kind: 'scooter' },
    { x: 119, kind: 'planter' }, { x: 149, kind: 'scooter' },
    { x: 186, kind: 'planterB' },
  ];
  for (const m of midPlan) {
    if (m.kind === 'bench') pushSpot(benchSpots, { x: m.x, z: -5.4, ground: 'sidewalk', ry: (m.x % 2 ? 0.08 : -0.06) });
    else if (m.kind === 'benchB') pushSpot(benchSpotsB, { x: m.x, z: -5.4, ground: 'sidewalk', ry: (m.x % 2 ? 0.08 : -0.06) });
    else if (m.kind === 'planter') pushSpot(planterSpots, { x: m.x, z: -5.05, ground: 'sidewalk', ry: m.x * 0.7 });
    else if (m.kind === 'planterB') pushSpot(planterSpotsB, { x: m.x, z: -5.05, ground: 'sidewalk', ry: m.x * 0.7 });
    else pushSpot(scooterSpots, { x: m.x, z: -5.75, ground: 'sidewalk', ry: Math.PI + (m.x % 2 ? 0.12 : -0.1) });
  }

  /* 靠山一侧的路肩：花箱排成绿化带（避开客人站位） */
  for (const lx of [16, 88, 160, 232]) {
    if (!clearOfCustomer(lx)) continue;
    pushSpot(planterSpots, { x: lx, z: 6.2, ground: 'sidewalk', ry: lx * 0.9 }, 4.2);
  }

  for (const rx of [46, 110, 174, 24, 92]) {
    pushSpot(rackSpots, { x: rx, z: -5.05, ground: 'sidewalk' }, 3.4);
  }
  for (const rx of [30, 62, 94, 126]) {
    pushSpot(menuSpots, { x: rx - 3.6, z: -4.75, ground: 'sidewalk', ry: -0.25 });
  }

  for (const s of benchSpotsB) benchSpots.push(s);
  for (const s of planterSpotsB) planterSpots.push(s);
  kit.add(FURN, benchGeometry(), mats.body, benchSpots, { shadow: true, gate: 'pop', viewRange: 92, name: 'bench' });
  // 花箱等小件不投阴影：阴影通道会把它们的三角面再算一遍，收益却很低
  kit.add(FURN, planterGeometry(), mats.body, planterSpots, { gate: 'pop', viewRange: 85, name: 'planter' });
  kit.add(FURN, scooterGeometry(), mats.body, scooterSpots, { gate: 'pop', viewRange: 96, name: 'scooter' });
  kit.add(FURN, bikeRackGeometry(), mats.metal, rackSpots, { gate: 'pop', viewRange: 72, name: 'bike-rack' });
  kit.add(FURN, menuBoardGeometry(), mats.body, menuSpots, { gate: 'pop', viewRange: 82, name: 'menu-board' });

  /* 取餐区与送达环的路面标记由玩法层（src/game/DeliveryGame.js）统一绘制：
     它们需要按事件状态变色、闪烁，并贴合坡道，所以不走这里的静态实例。 */
}
