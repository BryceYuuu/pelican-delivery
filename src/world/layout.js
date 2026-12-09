// 世界布局常量与地形函数。所有程序化摆放（道路、道具、人物）都以这里为基准。
//
// 世界沿 X 方向以 WORLD_PERIOD（480 m）为周期严格重复：鹈鹕的 x 在 [RIDE_MIN_X, RIDE_MAX_X) 内回绕，
// 回绕前后看到的世界完全一致，因此可以无限骑行。路面在每个周期末尾翻过一道缓坡，
// 坡顶之后的景物被坡身挡住，而回绕恰好发生在坡顶上（第一人称下坡顶在身后），所以回绕不可见。
// 沿路的景物按 Stage 铺设（每个 Stage 240 m），Stage 的类型由累计骑行距离决定（见 stages.js）。
import { fbm2, smoothstep } from '../core/math.js';

export const PERIOD = 240;                                   // 一个 Stage 的长度（米）
export const WORLD_PERIOD = 480;                             // 世界回绕周期（米）= 2 个 Stage
export const RIDE_MIN_X = -160;                              // 骑行回绕区间
export const RIDE_MAX_X = RIDE_MIN_X + WORLD_PERIOD;         // 320
export const STAGE_X0 = RIDE_MIN_X;                          // Stage 边界：x ≡ -160 (mod 240)
export const SLOT_X0 = -400;                                 // 套件铺设窗口起点（覆盖 SLOTS 个 Stage 槽位）
export const SLOTS = 5;                                      // 窗口 = [-400, 800)
export const WORLD_X0 = -1040;                               // 地形 / 道路两端
export const WORLD_X1 = 800;                                 // 恰在坡顶：远端被坡身挡住
export const ROAD_HALF = 4.5;                                // 车道半宽
export const LANE_Z = 1.75;                                  // 鹈鹕所在车道中心
export const SIDEWALK_TOP = 0.15;
export const LAND_EDGE = 6.8;                                // 靠山一侧路肩起点
export const PIZZERIA_ENTRY_HALF = 3.92;                    // 披萨店海堤开口半宽
export const WALL_Z = -6.9;                                  // 海堤线
export const TERRACE_Z = -13.2;                              // 海滨平台 / 沙滩分界
export const SEA_LEVEL = -1.3;
export const CREST_X = 320;                                  // 坡顶位置（≡ RIDE_MAX_X）
export const CREST_HALF = 120;                               // 坡的半宽（米）
export const CREST_H = 7;                                    // 坡顶高度（米）

const wrapSigned = (v, p) => {
  const m = ((v % p) + p) % p;
  return m > p / 2 ? m - p : m;
};

/**
 * 路面起伏：周期性缓坡 + 远端封口。
 * 坡顶在 x ≡ 320 (mod 480)，半宽 120 m、高 7 m（最大坡度约 9%）。
 * 远端封口只在 x < -640 生效（世界背面，鹈鹕永远骑不到），用来给开场的回望镜头收边。
 */
export function crestRise(x) {
  const d = Math.abs(wrapSigned(x - CREST_X, WORLD_PERIOD));
  if (d >= CREST_HALF) return 0;
  return CREST_H * 0.5 * (1 + Math.cos((Math.PI * d) / CREST_HALF));
}

export function groundRise(x) {
  return crestRise(x) + 34 * smoothstep(-640, -1000, x);
}

export const roadHeight = groundRise;

/** 路面坡度 dh/dx */
export function roadSlope(x) {
  const e = 0.5;
  return (groundRise(x + e) - groundRise(x - e)) / (2 * e);
}

/** 海岸线（z 坐标）随 x 缓慢变化，周期 240 m */
export function shorelineZ(x) {
  const u = (x / PERIOD) * Math.PI * 2;
  return -34 + Math.sin(u + 0.6) * 5.0 + Math.sin(u * 2 + 2.1) * 2.2 + Math.sin(u * 5 + 0.3) * 0.8;
}

/** 地形高度（米）。噪声在 x 方向按 WORLD_PERIOD 周期循环。 */
export function terrainHeight(x, z) {
  const e = groundRise(x);
  if (z >= LAND_EDGE) {
    const d = z - LAND_EDGE;
    const rise = 0.05 * d + 0.0019 * d * d * smoothstep(2, 50, d);
    const n1 = fbm2(x / 120, z / 120, 3, 4);
    const n2 = fbm2(x / 30 + 7.3, z / 30, 2, 16);
    // 中景可见坡面由河沟和交错的山肩塑形，路边布景继续使用原高度。
    const folds = smoothstep(39, 157, d);
    const shoulder = fbm2(x / 120 + d * 0.004, d / 142 - 4.2, 4, 4);
    const basin = Math.abs(fbm2(x / 80 + Math.sin(d * 0.015) * 0.58, d / 185 + 12.1, 3, 6));
    const escarpment = fbm2(x / 48 - d * 0.0062, d / 47 + 5.7, 3, 10);
    const relief = folds * (shoulder * 91 + escarpment * 22 - basin * 45);
    return e + rise * (1 + 0.42 * n1) + n2 * (0.22 + 0.02 * d) * smoothstep(0, 10, d) + relief;
  }
  if (z >= WALL_Z) return e - 0.04;      // 道路走廊，路面与步道盖在上面
  if (z >= TERRACE_Z) return e + 0.08;   // 海滨平台
  const s = shorelineZ(x);
  const span = Math.max(1, TERRACE_Z - s);
  const t = (TERRACE_Z - z) / span;
  if (t <= 1) {
    const dune = fbm2(x / 24, z / 24, 2, 20) * 0.4 * Math.sin(Math.PI * Math.min(1, t * 1.2));
    return e + 0.08 - 1.38 * Math.pow(Math.max(t, 0), 1.15) + dune * (1 - t);
  }
  return Math.max(-9, e + SEA_LEVEL - 0.085 * (s - z));
}

/** 海床高度（供海水着色器复算水深用，与 terrainHeight 的海侧保持一致） */
export function seabedHeight(x, z) {
  const e = crestRise(x);
  const s = shorelineZ(x);
  const span = Math.max(1, TERRACE_Z - s);
  const t = (TERRACE_Z - z) / span;
  if (t <= 1) return e + 0.08 - 1.38 * Math.pow(Math.max(t, 0), 1.15);
  return Math.max(-9, e + SEA_LEVEL - 0.085 * (s - z));
}
