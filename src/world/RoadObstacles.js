import * as THREE from 'three';
import { WORLD_PERIOD, RIDE_MIN_X, PERIOD, SLOT_X0, ROAD_HALF, roadHeight, roadSlope, SIDEWALK_TOP } from './layout.js';
import { TAU, mulberry32, clamp } from '../core/math.js';
import { easeOutBack } from './kit/kitlib.js';
import { wildlifeGeometry, animateWildlife } from './kit/roadWildlife.js';
import { SportsTraffic } from './SportsTraffic.js';
import { crossingPeople } from './kit/people.js';
import { EVENT_OFFSETS } from './kit/deliveryLayout.js';
import { HERO_X0, STAGES, stageOfSlot } from './stages.js';

/** 每个 480 m 周期的障碍物数量 */
export const OBSTACLE_COUNT = 10;
/** 鹈鹕身后多远之后不再绘制（米） */
const BEHIND = 75;
/** 鹈鹕前方多远开始出现（米） */
const AHEAD = 190;
/** 开局安全区：从起点前 8 m 到起点后 60 m 不放障碍（保证起步公平） */
const SAFE_X0 = HERO_X0 - 8;
const SAFE_X1 = HERO_X0 + 60;
const Z_MIN = -1.6;
const Z_MAX = 1.6;
/**
 * 行人走在车道外沿与路沿之间的路肩上，沿路前后踱步：
 * 横向占位是肩宽（身体朝向行进方向），纵向占位是身体厚度 + 迈步。
 */
const WALKER_HALF_Z = 0.30;
const WALKER_HALF_X = 0.55;
/** 行人与车流、路沿之间保留的净空（米） */
const LANE_GAP = 0.06;
/** 行人沿路肩踱步的半幅（米）与峰值步速（米/秒） */
const WALK_L_MIN = 1.0;
const WALK_L_MAX = 1.6;
const WALKER_SPEED = 0.6;
/** 行人的踱步范围要比取餐点 / 送餐点多让出这么远（骑手得先绕过行人再进车道） */
const WALKER_EVENT_EXTRA = 2.0;
/** 同一周期内两个障碍物的最小纵向间距（米） */
const MIN_GAP = 12;
/** 障碍物与取餐点 / 送餐点的最小距离（米）：不挡住取餐与送餐的车道 */
const EVENT_CLEAR = 5;
/** 可见窗口（265 m）最多同时覆盖两个周期 */
const CAPACITY = OBSTACLE_COUNT * 2;

const COMPOSITION = [0, 0, 0, 1, 1, 2, 2, 2, 4, 4];
/** 动物的三种行为：横穿到路边 / 在路边前后走 / 在路边自由活动 */
const MODE_CROSS = 0, MODE_STROLL = 1, MODE_WANDER = 2;
/** 路边动物占全部动物的比例（其余的留在路上，鹈鹕靠近时跑开） */
const ROADSIDE_SHARE = 0.45;
/** 路边动物的站位：靠山一侧路肩，避开路灯与客人（z = 5.9）和花箱（z = 6.15） */
const ROADSIDE_Z = 4.85;

/** 五种外形：半径与高度都是“缩放 = 1”时的米数。汽车与行人的高度高于跳跃高度（1.1 m），跳不过去 */
const KINDS = [
  { name: 'hare', radius: 0.52, height: 0.46, scale: [0.68, 1.05] },
  { name: 'fox', radius: 0.72, height: 0.26, scale: [0.8, 1.15] },
  { name: 'mallard', radius: 0.42, height: 0.52, scale: [0.8, 1.1] },
  { name: 'car', radius: 1.05, height: 1.45, scale: [0.94, 1.02] },
  { name: 'walker', radius: 0.42, height: 1.7, scale: [0.96, 1.06] },
];

/* ── 路肩带家具占位 ───────────────────────────────────────────────
 *
 * 路边动物必须和长椅、花箱、自行车架、滑板车、路灯、客人、咖啡桌椅完全分开。
 * 占位表的数据来源是 StageKit：每个条目（set / items / 每槽位的几何体）都是
 * 沿路布景，条目的几何体常常是整段布景合并而成（seaside-beach、city-promenade…），
 * 所以不能用整体包围盒，必须把「低处顶点」按网格聚类，再按实例变换摆到世界坐标里。
 * 行人的踱步范围（it.anim[1]）也算占位。
 */

/** 靠山侧步道：内侧是路沿 4.5，外侧是矮墙 6.6 */
const WALK_LAND = [4.5, 6.6];
/** 海侧步道：内侧是路沿 -4.5，外侧是海堤 -6.9 */
const WALK_SEA = [-6.9, -4.5];
/** 动物与家具之间的最小间隙（米） */
const GAP = 0.25;
/** 动物在最坏朝向下允许的最大横向半宽（米） */
const ROAD_HALF_EXTENT = 0.34;
/** 高于此高度的构件（灯球、树冠、屋檐）不构成地面障碍 */
const LOW_Y = 1.30;
/** 贴地薄片（路灯光斑、草皮）不算障碍 */
const FLAT_Y = 0.06;
/** 聚类网格与同一件家具的合并间距（米） */
const CLUSTER_CELL = 0.5;
const CLUSTER_MERGE = 1.4;

/**
 * 路肩带家具占位表。
 * 每个条目给出「槽内局部 x → 世界 z」的占位盒，槽位与套景名一起做缓存键。
 */
class RoadsideMap {
  constructor(kit) {
    this.kit = kit;
    this._clusters = new Map();
    this._boxes = new Map();
  }

  /** 几何体的低处顶点聚类（局部 xz 盒） */
  _cluster(geo) {
    let r = this._clusters.get(geo);
    if (r) return r;
    const pos = geo.attributes.position;
    const cells = new Map();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y > LOW_Y) continue;
      const x = pos.getX(i), z = pos.getZ(i);
      const k = Math.round(x / CLUSTER_CELL) + '|' + Math.round(z / CLUSTER_CELL);
      let c = cells.get(k);
      if (!c) { c = { x0: x, x1: x, z0: z, z1: z, y0: y, y1: y }; cells.set(k, c); }
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x;
      if (z < c.z0) c.z0 = z; if (z > c.z1) c.z1 = z;
      if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
    }
    const list = [...cells.values()].sort((a, b) => a.x0 - b.x0);
    const groups = [];
    for (const c of list) {
      const last = groups[groups.length - 1];
      if (last && c.x0 <= last.x1 + CLUSTER_MERGE && c.z0 <= last.z1 + CLUSTER_MERGE && c.z1 >= last.z0 - CLUSTER_MERGE) {
        last.x0 = Math.min(last.x0, c.x0); last.x1 = Math.max(last.x1, c.x1);
        last.z0 = Math.min(last.z0, c.z0); last.z1 = Math.max(last.z1, c.z1);
        last.y0 = Math.min(last.y0, c.y0); last.y1 = Math.max(last.y1, c.y1);
      } else groups.push({ x0: c.x0, x1: c.x1, z0: c.z0, z1: c.z1, y0: c.y0, y1: c.y1 });
    }
    r = groups.filter(g => g.y1 - g.y0 > FLAT_Y);
    this._clusters.set(geo, r);
    return r;
  }

  /** 条目实例的占位盒（局部坐标 → 槽内局部 x / 世界 z） */
  _instanceBoxes(entry, slot) {
    const geo = entry.meshes[slot].geometry;
    const groups = this._cluster(geo);
    const out = [];
    for (const it of entry.items) {
      const s = it.s === undefined ? 1 : it.s;
      const ry = it.ry || 0;
      const c = Math.cos(ry), sn = Math.sin(ry);
      const sx = it.w === undefined ? s : s * it.w;
      for (const g of groups) {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const px of [g.x0, g.x1]) for (const pz of [g.z0, g.z1]) {
          const X = px * sx, Z = pz * s;
          const wx = X * c + Z * sn + (it.x || 0);
          const wz = -X * sn + Z * c + (it.z || 0);
          if (wx < x0) x0 = wx; if (wx > x1) x1 = wx;
          if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
        }
        out.push({ x0, x1, z0, z1 });
      }
      // 行人踱步的扫掠范围
      if (it.anim) {
        const L = it.anim[1] || 0;
        if (L > 0.01) out.push({ x0: it.x - L - 0.22, x1: it.x + L + 0.22, z0: it.z - 0.22, z1: it.z + 0.22 });
      }
    }
    return out;
  }

  /** 某槽位 + 某套景下的全部占位盒 */
  boxes(slot, setName) {
    const key = slot + '|' + setName;
    let r = this._boxes.get(key);
    if (r) return r;
    r = [];
    for (const e of this.kit.entries) {
      const sets = e.set === '*' ? null : (Array.isArray(e.set) ? e.set : [e.set]);
      if (sets && !sets.includes(setName)) continue;
      for (const b of this._instanceBoxes(e, slot)) {
        const land = b.z1 >= 4.3 && b.z0 <= 6.8;
        const sea = b.z1 >= -7.1 && b.z0 <= -4.3;
        if (!land && !sea) continue;
        r.push(b);
      }
    }
    this._boxes.set(key, r);
    return r;
  }
}

/**
 * [x0,x1] 这一段路上、某条步道里没被家具占住的 z 区间。
 *
 * 动物不是一个点，而是一团有体积的身体：它最宽时（转过身横过来）的外接圆半径是
 * halfExtent。所以占位盒按半径 rr = 间隙 + 身体半径 + 游走余量 做圆角外扩，
 * 盒子在 x 方向离窗口越远，需要让开的 z 就越少（dx ≥ rr 时完全不影响）。
 */
function freeBands(boxes, x0, x1, lo, hi, rr) {
  const blocked = [];
  for (const b of boxes) {
    const dx = Math.max(b.x0 - x1, 0, x0 - b.x1);
    if (dx >= rr) continue;
    const dz = Math.sqrt(rr * rr - dx * dx);
    blocked.push([b.z0 - dz, b.z1 + dz]);
  }
  blocked.sort((p, q) => p[0] - q[0]);
  const free = [];
  let cur = lo;
  for (const [a, z] of blocked) {
    if (a > cur) {
      const top = Math.min(a, hi);
      if (top > cur) free.push([cur, top]);
    }
    if (z > cur) cur = z;
  }
  if (cur < hi) free.push([cur, hi]);
  return free;
}

const _tint = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3(0, 0, 1);

/** 沙盘弹出波纹（与 StageKit.waveScale 一致） */
function waveScale(pop, originX, x, reach = 110) {
  if (pop <= 0.001) return 0;
  const delay = clamp(Math.abs(x - originX) / reach, 0, 1) * 0.6;
  const t = clamp((pop * 1.6 - delay) / 0.5, 0, 1);
  return easeOutBack(t);
}

/** 槽位内的 x 是否离某个取餐点 / 送餐点太近 */
function nearEvent(u, extra = 0) {
  const m = ((u % PERIOD) + PERIOD) % PERIOD;
  const clear = EVENT_CLEAR + extra;
  for (const o of EVENT_OFFSETS) {
    const d = Math.abs(m - o);
    if (d < clear || PERIOD - d < clear) return true;
  }
  return false;
}

/** 生成第 k 个周期（展开 x ∈ [RIDE_MIN_X + 480k, RIDE_MIN_X + 480(k+1))）的障碍物列表 */
function buildPeriod(k, maxRoadScale, lane) {
  const rnd = mulberry32((0x9e3779b9 ^ Math.imul(k + 1, 2654435761)) >>> 0);
  const base = RIDE_MIN_X + k * WORLD_PERIOD;
  const kinds = COMPOSITION.slice();
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = kinds[i];
    kinds[i] = kinds[j];
    kinds[j] = t;
  }
  const items = [];
  let guard = 0;
  while (items.length < OBSTACLE_COUNT && guard++ < 6000) {
    const kind = kinds[items.length];
    // 行人沿路肩前后踱步：先定下半幅，整段踱步范围都要让开取餐点 / 送餐点
    const walkL = kind === 4 ? WALK_L_MIN + rnd() * (WALK_L_MAX - WALK_L_MIN) : 0;
    const u = rnd() * WORLD_PERIOD;
    const ax = base + u;
    if (ax >= SAFE_X0 && ax <= SAFE_X1) continue;
    if (nearEvent(u, kind === 4 ? walkL + WALKER_EVENT_EXTRA : 0)) continue;
    if (items.some((o) => Math.abs(o.u - u) < MIN_GAP)) continue;
    let z;
    let mode = MODE_CROSS;
    if (kind === 4) {
      // 行人：走在车道外沿与路沿之间的路肩上，不与车流共用路面
      const side = rnd() < 0.5 ? 1 : -1;
      z = side * (lane.shoulderIn + rnd() * (lane.shoulderOut - lane.shoulderIn));
    } else if (rnd() < ROADSIDE_SHARE) {
      // 路边动物：本来就站在靠山一侧的路肩上，前后走或原地自由活动（鹈鹕够不到）
      mode = rnd() < 0.5 ? MODE_STROLL : MODE_WANDER;
      z = ROADSIDE_Z + rnd() * 0.3 + (kind === 1 ? 0.1 : 0);
    } else {
      // 路上动物：鹈鹕靠近时斜着跑向路边；站位收进两条车道之间的中央带，身体不压进车道
      const limit = lane.inner - ROAD_HALF_EXTENT - LANE_GAP;
      z = clamp(Z_MIN + rnd() * (Z_MAX - Z_MIN), -limit, limit);
    }
    const range = KINDS[kind].scale;
    const item = {
      id: k * OBSTACLE_COUNT + items.length,
      period: k,
      u,
      ax,
      z,
      kind,
      mode,
      s: Math.min(range[0] + rnd() * (range[1] - range[0]), maxRoadScale[kind]),
      ry: rnd() * TAU,
      tint: 0.84 + rnd() * 0.3,
      hit: false,
    };
    if (kind === 4) {
      item.amp = walkL;                    // 沿路肩前后踱步的半幅
      item.omega = WALKER_SPEED / walkL;   // 步速不变：步态相位跟着走过的距离推进，不会变成小碎步
      item.phase = rnd() * TAU;
    } else if (mode === MODE_CROSS) {
      item.dashFrom = 18 + rnd() * 14;   // 从多远开始跑（原来固定 30 m）
      item.diag = (rnd() - 0.3) * 4.2;   // 逃跑时的前后位移：多数向前斜跑，少数向后退
    } else {
      // 路边：体型收小一点，免得压到路沿或路灯
      item.s = Math.min(item.s, maxRoadScale[kind], 0.88);
      const stroll = mode === MODE_STROLL;
      item.amp = stroll ? 1.8 + rnd() * 1.6 : 0.6 + rnd() * 0.8;      // 沿路来回走的幅度（米）
      item.omega = stroll ? 0.32 + rnd() * 0.2 : 0.42 + rnd() * 0.3;
      item.phase = rnd() * TAU;
      item.ampZ = stroll ? 0.05 + rnd() * 0.08 : 0.08 + rnd() * 0.12;  // 横向的小幅游走
      item.omegaZ = 0.4 + rnd() * 0.5;
      item.phaseZ = rnd() * TAU;
    }
    items.push(item);
  }
  items.sort((a, b) => a.u - b.u);
  return items;
}

export class RoadObstacles {
  constructor(shared, kit) {
    this.group = new THREE.Group();
    this.group.name = 'roadObstacles';
    this.group.visible = false;
    this.material = animateWildlife(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    this.traffic = new SportsTraffic(this.group,shared);
    this.crossing = crossingPeople(shared, CAPACITY);
    const geos = wildlifeGeometry();
    const animalDepth = animateWildlife(new THREE.MeshDepthMaterial({depthPacking: THREE.RGBADepthPacking}));
    this.meshes = geos.map((geo, i) => {
      const mesh = new THREE.InstancedMesh(geo, this.material, CAPACITY);
      mesh.name = 'obstacle-' + KINDS[i].name;
      geo.setAttribute('aGait', new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2).setUsage(THREE.DynamicDrawUsage));
      mesh.customDepthMaterial = animalDepth;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.visible = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // 逐实例色调：让同一种外形在不同位置略有深浅
      for (let n = 0; n < CAPACITY; n++) mesh.setColorAt(n, _tint.setRGB(1, 1, 1));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
      return mesh;
    });
    this.meshes[4] = this.crossing.mesh;
    this.crossing.mesh.name = "obstacle-walker";
    this.group.add(this.crossing.mesh);
    this.periods = new Map();
    /** 本帧可见的障碍物（碰撞判定用） */
    this.live = [];
    /* ── 车道几何：按车流真实外廓划出中央带与路肩的可用范围 ── */
    const env = this.traffic.envelope;
    this.lane = {
      inner: this.traffic.laneCenter - env.halfWidth,   // 车道内沿：中央带里的身体不得越过它
      outer: this.traffic.laneCenter + env.halfWidth,   // 车道外沿：路肩从这条线往外
      shoulderIn: this.traffic.laneCenter + env.halfWidth + WALKER_HALF_Z + LANE_GAP,
      shoulderOut: ROAD_HALF - WALKER_HALF_Z - LANE_GAP,
    };
    /* ── 路肩带家具占位 ── */
    this.kit = kit || null;
    this.map = kit ? new RoadsideMap(kit) : null;
    // 动物在最坏朝向下（横过来）的横向半宽：决定要给它留多少间隙
    this.halfExtent = geos.map((g) => {
      g.computeBoundingBox();
      const bb = g.boundingBox;
      return Math.max(Math.abs(bb.min.x), bb.max.x, Math.abs(bb.min.z), bb.max.z);
    });
    // 路边动物的缩放上限：保证横向半宽不超过 ROAD_HALF_EXTENT
    // 注意：geos 只有 3 种动物，行人（kind 4）没有横向半宽数据，必须给 Infinity。
    // 否则 buildPeriod 里的 Math.min(x, undefined) 会得到 NaN，行人半径变 NaN，
    // 自动驾驶的避让计算随之 NaN，相机被带成 NaN 后整场景都会被画出来（约 190 万面）。
    this.maxRoadScale = KINDS.map((_, i) => (i < this.halfExtent.length
      ? Math.min(0.95, ROAD_HALF_EXTENT / Math.max(0.01, this.halfExtent[i]))
      : Infinity));
  }

  /**
   * 给一只动物找落点。
   * 结果只依赖这只动物自己（周期号、站位、缩放）与布景占位表，与当前帧无关，
   * 所以算一次就能缓存下来：seek 回放时结果完全一致，运动也不会跳。
   */
  _fit(o, near) {
    o.fitted = true;
    o.crossZ = o.z;
    o.crossDx = 0;
    if (!this.map || !this.kit) return;
    // 这只动物在自己周期里的世界 x（世界坐标恒在 [-160, 320)）
    const worldX = o.ax - WORLD_PERIOD * o.period;
    const slot = Math.floor((worldX - SLOT_X0) / PERIOD);
    const localX = worldX - this.kit.slotX0(slot);
    // 套景名与圈数无关：同一个周期里的动物永远对着同一套布景
    const setName = STAGES[stageOfSlot(slot + 2 * o.period)].set;
    const boxes = this.map.boxes(slot, setName);
    const half = this.halfExtent[o.kind] * o.s;
    if (o.mode === MODE_CROSS) {
      const side = o.z < 0 ? -1 : 1;
      const band = side > 0
        ? [WALK_LAND[0] + half, WALK_LAND[1] - half - GAP]
        : [WALK_SEA[0] + half + GAP, WALK_SEA[1] - half];
      const res = this._fitCross(boxes, localX, o, side, half, band, near);
      // 兜底：路边没有空位，或那段时间车道上一直有车，就不出场
      // （留在路面上会原地空跑、还可能被骑手穿过）
      if (res) { o.crossZ = res.z; o.crossDx = res.dx; }
      else o.skip = true;
    } else {
      const band = o.z >= 0
        ? [WALK_LAND[0] + half, WALK_LAND[1] - half - GAP]
        : [WALK_SEA[0] + half + GAP, WALK_SEA[1] - half];
      const res = this._fitRoadside(boxes, localX, o, band, half);
      if (res) { o.z = res.z; o.amp = res.amp; o.oxShift = res.shift; }
      else o.skip = true;   // 兜底：步道里实在没有空位就不出场（原先退到路面上，会压进车道）
    }
  }

  /** 路边动物：在步道里找一条站得住的空档带，并把活动幅度收到它承受得起的宽度 */
  _fitRoadside(boxes, localX, o, band, half) {
    const rr = GAP + half + o.ampZ;
    const prefer = o.z;
    const maxAmp = o.amp;
    for (let dx = 0; dx <= 8.001; dx += 0.5) {
      for (const sg of (dx === 0 ? [0] : [1, -1])) {
        const cx = localX + sg * dx;
        if (cx < 1.5 || cx > 238.5) continue;
        for (let amp = maxAmp; amp >= 0.6 - 1e-6; amp -= 0.4) {
          const inter = freeBands(boxes, cx - amp, cx + amp, band[0], band[1], rr);
          let best = null, bestD = Infinity;
          for (const [a, z] of inter) {
            if (z - a < 0.12) continue;
            const mid = (a + z) / 2;
            const d = Math.abs(mid - prefer);
            if (d < bestD) { bestD = d; best = mid; }
          }
          if (best !== null) return { z: best, amp, shift: cx - localX };
        }
      }
    }
    return null;
  }

  /**
   * 动物从路面跑到路边的整条路径上，是否全程既没有车、也没有路肩上的行人会与它重叠。
   * 路径是「鹈鹕展开位置 absX」的确定函数，车流位置同样只由 absX 决定，所以可以离线判定。
   */
  _crossingClear(o, crossZ, crossDx, dashFrom, near) {
    const half = this.halfExtent[o.kind] * o.s;
    const total = o.diag + crossDx;
    for (let dx0 = dashFrom; dx0 >= 6; dx0 -= 0.5) {
      const absX = o.ax - dx0;
      const retreat = 1 - THREE.MathUtils.smoothstep(dx0, 6, dashFrom);
      const x = o.ax + total * retreat;
      const z = o.z + (crossZ - o.z) * retreat;
      if (this.traffic.overlaps(absX, x, z, half, half)) return false;
      if (!near) continue;
      for (const w of near) {
        if (w.kind !== 4 || w === o) continue;
        if (Math.abs(z - w.z) >= half + WALKER_HALF_Z + LANE_GAP) continue;
        if (Math.abs(x - w.ax) < half + WALKER_HALF_X + w.amp + LANE_GAP) return false;
      }
    }
    return true;
  }

  /** 横穿动物：找逃跑终点，终点与整段逃跑路径都不能压到家具、汽车或路肩上的行人 */
  _fitCross(boxes, localX, o, side, half, band, near) {
    const rr = GAP + half;
    const preferZ = side * 5.25;
    // 先试原本的起跑距离；被车流或行人挡住时再换别的起跑时机（越早起跑越从容）
    const dashes = [o.dashFrom, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40];
    for (const dashFrom of dashes) {
      for (let dd = 0; dd <= 6.001; dd += 0.5) {
        for (const sg of (dd === 0 ? [0] : [1, -1])) {
          const dx = o.diag + sg * dd;
          const ex = localX + dx;
          if (ex < 1.5 || ex > 238.5) continue;
          const inter = freeBands(boxes, ex - 0.6, ex + 0.6, band[0], band[1], rr);
          let best = null, bestD = Infinity;
          for (const [a, z] of inter) {
            if (z - a < 0.12) continue;
            const mid = (a + z) / 2;
            const d = Math.abs(mid - preferZ);
            if (d < bestD) { bestD = d; best = mid; }
          }
          if (best === null) continue;
          // dx 是对原逃跑方向的额外修正（update 里总偏移 = o.diag + o.crossDx）
          if (!this._pathClear(boxes, localX, o.z, ex, best, rr)) continue;
          // 跑过车道的那段时间里不能有车，也不能撞上路肩上的行人
          if (!this._crossingClear(o, best, sg * dd, dashFrom, near)) continue;
          o.dashFrom = dashFrom;
          return { z: best, dx: sg * dd };
        }
      }
    }
    return null;
  }

  /** 线段上某个参数处的点到占位盒的距离 */
  _segDist(b, x0, z0, x1, z1, t) {
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    const dx = Math.max(b.x0 - x, 0, x - b.x1);
    const dz = Math.max(b.z0 - z, 0, z - b.z1);
    return Math.hypot(dx, dz);
  }

  /**
   * 从路面跑向路边的整条路径是否都离家具足够远。
   * 点到盒子的距离沿线段是凸的，用三分搜索求最小值，避免采样漏掉窄缝。
   */
  _pathClear(boxes, x0, z0, x1, z1, rr) {
    const lo = Math.min(x0, x1) - rr;
    const hi = Math.max(x0, x1) + rr;
    for (const b of boxes) {
      if (b.x1 < lo || b.x0 > hi) continue;
      let a = 0, c = 1;
      for (let k = 0; k < 30; k++) {
        const m1 = a + (c - a) / 3;
        const m2 = c - (c - a) / 3;
        if (this._segDist(b, x0, z0, x1, z1, m1) < this._segDist(b, x0, z0, x1, z1, m2)) c = m2;
        else a = m1;
      }
      const d = Math.min(this._segDist(b, x0, z0, x1, z1, (a + c) / 2), this._segDist(b, x0, z0, x1, z1, a));
      if (d < rr) return false;
    }
    return true;
  }

  _period(k) {
    let list = this.periods.get(k);
    if (!list) {
      list = buildPeriod(k, this.maxRoadScale, this.lane);
      this.periods.set(k, list);
    }
    return list;
  }

  /** 清空命中标记（确定性跳转 / 重播时调用） */
  reset() {
    this.traffic.reset();
    for (const list of this.periods.values()) for (const o of list) o.hit = false;
    this.live.length = 0;
  }

  /**
   * @param heroX   鹈鹕当前的世界 x
   * @param absX    鹈鹕的展开世界 x（HERO_X0 + travel）
   * @param pop     沙盘弹出进度（0..1）
   * @param originX 弹出波纹中心
   * @param show    是否显示（展示片里隐藏）
   * @param time    模拟时间（行人的走位是它的确定函数）
   */
  update({ heroX, absX, speed = 8, pop = 1, originX = 0, show = true, time = 0 }) {
    this.group.visible = show;
    const live = this.live;
    live.length = 0;
    const counts = [0, 0, 0, 0, 0];
    if (show && pop > 0.001) {
      const k0 = Math.floor((absX - BEHIND - RIDE_MIN_X) / WORLD_PERIOD);
      const k1 = Math.floor((absX + AHEAD - RIDE_MIN_X) / WORLD_PERIOD);
      for (let k = k0; k <= k1; k++) {
        const list = this._period(k);
        // 落点拟合要看到相邻周期里的行人（踱步范围可能跨到周期边界附近）
        let near = null;
        for (const o of list) {
          // 第一次出现时给这只动物找好落点（结果与当前帧无关，可缓存）
          // 只有三种动物（kind 0–2）需要避让家具与车流；行人走自己的路肩路线，不参与
          if (!o.fitted && o.kind < 3) {
            if (!near) near = [...this._period(k - 1), ...list, ...this._period(k + 1)];
            this._fit(o, near);
          }
          if (o.skip) continue;
          // 动物沿路方向的位移（自己的前后走动 / 斜向逃跑）：都是模拟时间的确定函数
          const dx0 = o.ax - absX;
          let ox = 0, retreat = 0, theta = 0;
          if (o.kind !== 4) {
            if (o.mode === MODE_CROSS) {
              retreat = 1 - THREE.MathUtils.smoothstep(dx0, 6, o.dashFrom);
              ox = (o.diag + o.crossDx) * retreat;
            } else {
              theta = o.omega * time + o.phase;
              // oxShift 是避让家具时沿路挪开的基准偏移
              ox = (o.oxShift || 0) + o.amp * Math.sin(theta);
            }
          }
          const dx = dx0 + ox;
          if (dx < -BEHIND || dx > AHEAD) continue;
          const wx = heroX + dx;
          // 远处与身后各自淡入 / 淡出，避免凭空出现
          const reach = o.kind === 4 ? 78 : 76;
          const behind = 36;
          const fade = clamp((reach - dx) / 20) * clamp((dx + behind) / 15);
          const s = waveScale(pop, originX, wx) * o.s * fade;
          if (s <= 0.002) continue;
          const n = counts[o.kind];
          if (n >= CAPACITY) continue;
          counts[o.kind] = n + 1;
          const kind = KINDS[o.kind];
          const mesh = this.meshes[o.kind];
          let z = o.z, drawZ = o.z, lift = 0, tilt = 0, ry = o.ry;
          let bodyX = wx;   // 身体实际位置：行人的踱步位移在着色器里沿局部 +X 叠加
          if (o.kind === 4) {
            this.crossing.write(n, o);
            ry = 0;   // 沿路肩前后走：局部 +X 就是世界 +x
            bodyX = wx + s * o.amp / o.s * Math.cos(o.phase + o.omega * time);
          } else if (o.mode === MODE_CROSS) {
            // 横穿：鹈鹕靠近时斜着跑向自己这一侧的路边
            const side = o.z < 0 ? -1 : 1;
            const effort = Math.sin(Math.PI * retreat);
            z += (o.crossZ - z) * retreat;
            drawZ = z;
            ry = -side * (Math.PI * .91 - retreat * 1.31);
            const phase = o.ry + retreat * Math.PI * (o.kind === 2 ? 12 : 8);
            const step = Math.sin(phase) * effort;
            const gait = mesh.geometry.attributes.aGait;
            gait.setXY(n, step, Math.sin(time * 2.6 + o.ry));
            gait.needsUpdate = true;
            lift = SIDEWALK_TOP * THREE.MathUtils.smoothstep(Math.abs(z), 4.3, 4.7)
              + (.035 + (o.kind === 0 ? .15 : 0)) * Math.abs(step)
              + .009 * (1 + Math.sin(time * 3 + o.ry));
            tilt = (o.kind === 2 ? .13 : .055) * step;
          } else {
            // 路边：沿路前后走（stroll），或在一小块地方里自由活动、停下来张望（wander）
            const cos = Math.cos(theta);
            const wander = o.mode === MODE_WANDER;
            const effort = wander
              ? THREE.MathUtils.smoothstep(Math.abs(cos), 0.18, 0.55)
              : THREE.MathUtils.smoothstep(Math.abs(cos), 0.02, 0.3);
            z += o.ampZ * Math.sin(o.omegaZ * time + o.phaseZ);
            drawZ = z;
            // 朝向跟着走的方向；掉头时（速度接近 0）平滑转身，背对马路
            ry = -Math.PI * (1 - THREE.MathUtils.smoothstep(cos, -0.2, 0.2))
              + (wander ? 0.45 * Math.sin(time * 0.8 + o.ry) : 0);
            const step = Math.sin(time * (o.kind === 2 ? 11 : 8.5) + o.ry) * effort;
            const gait = mesh.geometry.attributes.aGait;
            gait.setXY(n, step, Math.sin(time * 2.6 + o.ry));
            gait.needsUpdate = true;
            const hop = o.kind === 0 ? 0.16 * Math.max(0, Math.sin(time * 1.7 + o.ry)) ** 6 : 0;
            lift = SIDEWALK_TOP * THREE.MathUtils.smoothstep(Math.abs(z), 4.3, 4.7)
              + (.035 + (o.kind === 0 ? .15 : 0)) * Math.abs(step)
              + hop
              + .009 * (1 + Math.sin(time * 3 + o.ry));
            tilt = (o.kind === 2 ? .13 : .055) * step;
          }
          _q.setFromAxisAngle(_up, ry);
          _q2.setFromAxisAngle(_fwd, Math.atan(roadSlope(wx)));
          _q.premultiply(_q2);
          if (tilt) _q.multiply(_q2.setFromAxisAngle(_fwd, tilt));
          _m.compose(_v.set(wx, roadHeight(wx) + .006 + lift, drawZ), _q, _s.setScalar(s));
          mesh.setMatrixAt(n, _m);
          if (mesh.instanceColor) mesh.setColorAt(n, _tint.setScalar(o.tint));
          if (o.kind === 4) live.push({ item: o, kind: o.kind, wx: bodyX, z, radius: kind.radius * o.s, height: kind.height * o.s });
        }
      }
      // 缓存只保留附近的周期，避免无限骑行时无限增长
      if (this.periods.size > 6) {
        for (const key of this.periods.keys()) if (key < k0 - 1 || key > k1 + 1) this.periods.delete(key);
      }
    }
    this.traffic.update(live, heroX, absX, speed, wx => show ? waveScale(pop, originX, wx) : 0);
    for (let i = 0; i < this.meshes.length; i++) {
      const mesh = this.meshes[i];
      if (!mesh) continue;
      mesh.count = counts[i];
      mesh.visible = counts[i] > 0;
      if (counts[i] > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /**
   * 判定鹈鹕是否撞上障碍物。命中返回该障碍物（之后不会再判第二次），否则返回 null。
   * @param x     鹈鹕的世界 x
   * @param z     鹈鹕的 z
   * @param jumpY 离地高度（高于障碍物高度视为跳过）
   */
  collide(x, z, jumpY = 0) {
    for (const o of this.live) {
      if (o.item.hit) continue;
      if (Math.abs(o.wx - x) > 0.85 + (o.halfLength ?? o.radius)) continue;
      if (Math.abs(o.z - z) > 0.42 + (o.halfWidth ?? 0.6 * o.radius)) continue;
      if (jumpY > o.height) continue;
      o.item.hit = true;
      return o;
    }
    return null;
  }

  /**
   * 找一辆正在靠近鹈鹕的车（用于友好的鸣笛提示）。
   * 只有鹈鹕已经骑进这辆车的横向扫掠范围时才返回——路中间有路可走时不需要提醒；每辆车只提示一次。
   * @param x     鹈鹕的世界 x
   * @param z     鹈鹕的 z
   * @param reach 前方多近的车算「靠近」（米）
   * @returns {{dx:number, side:number}|null}
   */
  approachingCar(x, z, reach = 18) {
    let best = null;
    for (const o of this.live) {
      if (o.kind !== 3) continue;
      const item = o.item;
      if (item.honked) continue;
      if (z === 0 || Math.sign(o.z) !== Math.sign(z)) continue;
      // 鹈鹕的外沿必须越过车身的内沿（|z| + 0.42 > |车道 z| - 车身半宽）
      if (Math.abs(z) + 0.42 <= Math.abs(o.z) - o.halfWidth) continue;
      const dx = o.wx - x;
      if (dx < -1.5 || dx > reach) continue;
      if (!best || dx < best.dx) best = { dx, side: Math.sign(o.z), item };
    }
    if (best) best.item.honked = true;
    return best;
  }
}
