// 通用数学工具：插值、阻尼、噪声、随机数。
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const saturate = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const remap = (x, a, b, c, d) => c + (d - c) * saturate((x - a) / (b - a));
export const smoothstep = (a, b, x) => {
  const t = saturate((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const smootherstep = (a, b, x) => {
  const t = saturate((x - a) / (b - a));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** 帧率无关的指数阻尼 */
export const damp = (cur, target, lambda, dt) => target + (cur - target) * Math.exp(-lambda * dt);
export const fract = (x) => x - Math.floor(x);
const mod = (n, m) => ((n % m) + m) % m;

/** 可复现随机数 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(ix, iy) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 2D value noise，px>0 时在 x 方向按整数周期循环 */
export function vnoise2(x, y, px = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = px ? mod(ix, px) : ix;
  const x1 = px ? mod(ix + 1, px) : ix + 1;
  const a = hash2(x0, iy);
  const b = hash2(x1, iy);
  const c = hash2(x0, iy + 1);
  const d = hash2(x1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy) * 2 - 1;
}

/** 分形噪声，返回约 [-1,1] */
export function fbm2(x, y, oct = 4, px = 0, gain = 0.5, lac = 2) {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let p = px;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise2(x, y, p);
    norm += amp;
    x *= lac;
    y *= lac;
    amp *= gain;
    p *= lac;
  }
  return sum / norm;
}

/** 脊状噪声，返回 [0,1] */
export function ridged2(x, y, oct = 4, px = 0) {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let p = px;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(vnoise2(x, y, p));
    sum += amp * n * n;
    norm += amp;
    x *= 2;
    y *= 2;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

/** 临界阻尼弹簧，用于次级运动（脖子、外卖篮、围巾） */
export class Spring {
  constructor(stiffness = 60, damping = 10, value = 0) {
    this.k = stiffness;
    this.c = damping;
    this.x = value;
    this.v = 0;
    this.target = value;
  }
  step(dt) {
    // 半隐式欧拉，分两步保证稳定
    const h = dt * 0.5;
    for (let i = 0; i < 2; i++) {
      const a = -this.k * (this.x - this.target) - this.c * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  reset(value = 0) {
    this.x = value;
    this.v = 0;
    this.target = value;
  }
}
