// 音频基础工具：噪声缓冲、卷积混响脉冲、软限幅曲线、平滑参数。
// 全部为程序化合成，不依赖任何外部音频文件。

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** 有限数兜底，避免 NaN 进入音频图 */
export const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** MIDI 音高 → 频率（Hz） */
export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** 可复现随机数 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 生成可循环的噪声缓冲。
 * type: 'white' | 'pink' | 'brown'
 */
export function makeNoiseBuffer(ctx, { seconds = 4, type = 'pink', seed = 1234 } = {}) {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * seconds));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = mulberry32(seed);

  if (type === 'white') {
    for (let i = 0; i < len; i++) d[i] = rnd() * 2 - 1;
  } else if (type === 'brown') {
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = rnd() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.4;
    }
  } else {
    // 粉噪声（Paul Kellet 经济型滤波器）
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = rnd() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  }

  // 首尾交叉淡化：尾部淡出并混入头部，保证循环点连续、无爆音
  const fade = Math.min(4096, Math.floor(len / 8));
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    const tail = d[len - fade + i];
    d[len - fade + i] = tail * k;
    d[i] = d[i] * (1 - k) + tail * k;
  }
  return buf;
}

/**
 * 生成卷积混响的脉冲响应（立体声、指数衰减尾巴 + 几个早期反射）。
 */
export function makeImpulseResponse(ctx, { seconds = 2.6, decay = 3.4, seed = 99, bright = 0.32, gain = 0.85 } = {}) {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * seconds));
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    const rnd = mulberry32(seed + ch * 977);
    let lp = 0;
    let max = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.pow(1 - i / len, decay) * Math.exp(-1.05 * t);
      const w = rnd() * 2 - 1;
      lp += (w - lp) * bright; // 单极点低通，让混响尾巴偏暗
      const v = lp * env;
      d[i] = v;
      const av = v < 0 ? -v : v;
      if (av > max) max = av;
    }
    // 早期反射
    const taps = [0.011, 0.019, 0.031, 0.047, 0.071, 0.103];
    for (let k = 0; k < taps.length; k++) {
      const idx = Math.floor(taps[k] * sr) + (ch ? 41 : 0);
      if (idx < len) {
        d[idx] += (ch ? -1 : 1) * (0.5 - k * 0.06) * 0.6;
        const av = d[idx] < 0 ? -d[idx] : d[idx];
        if (av > max) max = av;
      }
    }
    // 按能量归一化：卷积的能量增益 = Σh²，必须接近 1，
    // 否则混响返回会远大于干声（几倍）导致总线过响。
    let energy = 0;
    for (let i = 0; i < len; i++) energy += d[i] * d[i];
    const gNorm = energy > 0 ? gain / Math.sqrt(energy) : 0;
    const gPeak = max > 0 ? 0.95 / max : 0;
    const g = Math.min(gNorm, gPeak);
    if (g > 0) {
      for (let i = 0; i < len; i++) d[i] *= g;
    }
  }
  return buf;
}

/**
 * 软限幅曲线：WaveShaper 会把输入 [-1, 1] 映射到整条曲线，
 * 因此曲线必须按 x ∈ [-1, 1] 采样。
 * |x| <= knee 时完全线性（单位增益），之后平滑压缩并收敛到 ceiling，
 * 保证总线峰值永不超过 ceiling，且输入再大也只是被限幅而不会削波。
 */
export function softClipCurve(ceiling = 0.87, knee = 0.6, n = 4096) {
  const curve = new Float32Array(n);
  const span = ceiling - knee;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = x < 0 ? -x : x;
    let y;
    if (a <= knee) y = a;
    else y = knee + span * Math.tanh((a - knee) / span);
    curve[i] = x < 0 ? -y : y;
  }
  return curve;
}

/**
 * 平滑参数：只在目标值变化超过阈值时才写入 setTargetAtTime，
 * 避免每帧堆积自动化事件（update 需要廉价、无分配）。
 */
export class Smooth {
  constructor(param, tc = 0.1, eps = 1e-3) {
    this.param = param;
    this.tc = tc;
    this.eps = eps;
    this.target = param.value;
  }
  set(v, now) {
    if (!Number.isFinite(v)) return;
    if (Math.abs(v - this.target) <= this.eps) return;
    this.target = v;
    this.param.setTargetAtTime(v, now, this.tc);
  }
  jump(v, now) {
    this.target = v;
    this.param.setValueAtTime(v, now);
  }
}

/** 指数包络：attack / decay 两段，避免使用 0 作为指数节点 */
export function percEnv(param, t0, { peak = 1, attack = 0.004, decay = 0.2 } = {}) {
  param.setValueAtTime(0.0001, t0);
  param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
  param.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
}

/** AD 包络：起音 → 保持 → 释放 */
export function adEnv(param, t0, { peak = 1, attack = 0.02, hold = 0.1, release = 0.6 } = {}) {
  param.setValueAtTime(0.0001, t0);
  param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
  param.setValueAtTime(Math.max(0.0002, peak), t0 + attack + hold);
  param.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + release);
}
