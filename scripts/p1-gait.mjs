// p1 步态自检：用 JS 复算着色器里的行走数学，检查脚不打滑 / 膝弯曲 / 转身姿态。
// 用法：node scripts/p1-gait.mjs
const PI = Math.PI;
const TWO_PI = Math.PI * 2;
const STRIDE = 1.29;          // 一个完整步态周期身体前进的距离
const THIGH = 0.43, SHIN = 0.40, ANKLE = 0.09;

const rotZ = (a) => [Math.cos(a), -Math.sin(a), Math.sin(a), Math.cos(a)];   // 行主序 Rz
const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
];
const ap = (m, x, y) => [m[0] * x + m[1] * y, m[2] * x + m[3] * y];

function pose(gp, amp) {
  const ampA = 0.15 + 0.85 * amp;
  const pL = gp;
  const pR = (gp + PI) % TWO_PI;
  const uL = 1 - (2 * pL) / PI;
  const uR = 1 - (2 * pR) / PI;
  const thL = pL <= PI ? Math.asin(Math.max(-1, Math.min(1, 0.389 * uL))) : -0.40 * Math.cos(pL - PI);
  const thR = pR <= PI ? Math.asin(Math.max(-1, Math.min(1, 0.389 * uR))) : -0.40 * Math.cos(pR - PI);
  const swL = Math.max(0, Math.min(1, (pL - PI) / PI));
  const swR = Math.max(0, Math.min(1, (pR - PI) / PI));
  const knL = pL > PI ? 0.92 * Math.pow(Math.sin(PI * swL), 1.25) * ampA : 0;
  const knR = pR > PI ? 0.92 * Math.pow(Math.sin(PI * swR), 1.25) * ampA : 0;
  const dorsL = pL > PI ? 0.30 * Math.sin(PI * swL) : 0;
  const dorsR = pR > PI ? 0.30 * Math.sin(PI * swR) : 0;
  const ankL = -thL + knL + dorsL;
  const ankR = -thR + knR + dorsR;
  const pS = pL <= PI ? pL : pR;
  const uS = 1 - (2 * pS) / PI;
  const hipY = 0.83 * Math.sqrt(Math.max(0, 1 - 0.1513 * uS * uS)) + ANKLE;

  const M9 = rotZ(thL), M10 = mul(M9, rotZ(-knL)), M11 = mul(M10, rotZ(ankL));
  const O9 = [0, hipY];
  const k = ap(M9, 0, -THIGH);
  const O10 = [O9[0] + k[0], O9[1] + k[1]];
  const a = ap(M10, 0, -SHIN);
  const O11 = [O10[0] + a[0], O10[1] + a[1]];
  const heel = ap(M11, 0, -ANKLE);
  const toe = ap(M11, 0.16, -ANKLE);
  // 髋在世界里的前进量：相位推进 2π = 前进 STRIDE
  const hipX = (gp / TWO_PI) * STRIDE;
  return {
    thL, knL, ankL, thR, knR, ankR, hipY,
    heelX: O11[0] + heel[0] + hipX, heelY: O11[1] + heel[1],
    toeX: O11[0] + toe[0] + hipX, toeY: O11[1] + toe[1],
    kneeY: O10[1], kneeX: O10[0] + hipX,
  };
}

/* 1) 支撑腿不打滑：站姿段脚跟 / 脚尖的世界坐标应保持不变 */
let hMin = 1e9, hMax = -1e9, tMin = 1e9, tMax = -1e9, low = 1e9, lowToe = 1e9;
for (let i = 0; i <= 400; i++) {
  const gp = (i / 400) * TWO_PI;
  const p = pose(gp, 1);
  if (gp <= PI + 1e-9) {
    hMin = Math.min(hMin, p.heelX); hMax = Math.max(hMax, p.heelX);
    tMin = Math.min(tMin, p.toeX); tMax = Math.max(tMax, p.toeX);
    low = Math.min(low, p.heelY);
  }
}
console.log('[stance] 脚跟世界位移 (m):', (hMax - hMin).toFixed(4));
console.log('[stance] 脚尖世界位移 (m):', (tMax - tMin).toFixed(4));
console.log('[stance] 脚底最低点 (m):', low.toFixed(4));

/* 2) 摆动期抬脚与膝弯曲 */
let clear = 1e9, maxKnee = 0, maxKneeLift = 0;
for (let i = 0; i <= 400; i++) {
  const gp = (i / 400) * TWO_PI;
  const p = pose(gp, 1);
  if (gp > PI) {
    clear = Math.min(clear, p.toeY);
    maxKneeLift = Math.max(maxKneeLift, p.kneeY);
  }
  maxKnee = Math.max(maxKnee, p.knL);
}
console.log('[swing] 摆动期脚尖最低 (m):', clear.toFixed(4), '（>0 即不拖地）');
console.log('[swing] 最大膝屈 (°):', (maxKnee * 180 / PI).toFixed(0), ' 膝最高点 (m):', maxKneeLift.toFixed(3));

/* 3) 转身时的中立姿态（速度=0） */
const n = pose(PI / 2, 0);
console.log('[turn] 大腿 L/R (°):', (n.thL * 180 / PI).toFixed(1), (n.thR * 180 / PI).toFixed(1));
console.log('[turn] 膝   L/R (°):', (n.knL * 180 / PI).toFixed(1), (n.knR * 180 / PI).toFixed(1));
console.log('[turn] 脚底高度 (m):', n.heelY.toFixed(4));

/* 4) 步长 */
console.log('[gait] 一个周期前进', STRIDE, 'm → 步长', (STRIDE / 2).toFixed(3), 'm');
