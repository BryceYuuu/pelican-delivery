// 环境声床：按 Stage 变化的细微环境声（海浪 / 风 / 鸟鸣 / 城市底噪 / 树叶 / 雨声 / 夜虫）。
//
// 六个持续层各自是一段循环噪声 + 滤波，音量权重由当前 Stage 与下一个 Stage 的
// 权重按 blend 插值得到，因此换景时环境声是缓慢换气的，不会突然出现或消失。
// 另有三种偶发音（鸟鸣 / 虫鸣 / 滴水）按权重随机触发。
import { clamp, lerp, smoothstep, makeNoiseBuffer, mulberry32, Smooth } from './dsp.js';
import { STAGE_AMBIENCE, STAGE_IDS, normalizeStage } from './stages.js';

export class AmbienceBed {
  constructor(ctx, dest, reverbSend, seed = 20240) {
    this.ctx = ctx;
    this.dest = dest;
    this.send = reverbSend;
    this.rnd = mulberry32(seed);
    this.sources = [];
    this.time = 0;

    // ---- 输出 ----
    // 整体压到 0.32：环境声只做底衬，和 BGM 保持平衡（不至于盖过音乐）
    this.out = ctx.createGain();
    this.out.gain.value = 0.32;
    this.out.connect(dest);
    this.sendGain = ctx.createGain();
    this.sendGain.gain.value = 0.45;
    this.out.connect(this.sendGain).connect(reverbSend);

    // ---- 风：粉噪声 → 高通 → 低通 ----
    const windBuf = makeNoiseBuffer(ctx, { seconds: 6, type: 'pink', seed: seed + 1 });
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = windBuf;
    windSrc.loop = true;
    this.windHP = ctx.createBiquadFilter();
    this.windHP.type = 'highpass';
    this.windHP.frequency.value = 150;
    this.windLP = ctx.createBiquadFilter();
    this.windLP.type = 'lowpass';
    this.windLP.frequency.value = 720;
    this.windLP.Q.value = 0.5;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windHP).connect(this.windLP).connect(this.windGain).connect(this.out);
    windSrc.start();
    this.sources.push(windSrc);
    this._windCut = new Smooth(this.windLP.frequency, 0.45, 6);
    this._windLevel = new Smooth(this.windGain.gain, 0.4, 0.0015);

    // ---- 海浪：褐噪声 → 低通（被慢速 LFO 扫动） ----
    const seaBuf = makeNoiseBuffer(ctx, { seconds: 7, type: 'brown', seed: seed + 2 });
    const seaSrc = ctx.createBufferSource();
    seaSrc.buffer = seaBuf;
    seaSrc.loop = true;
    this.seaLP = ctx.createBiquadFilter();
    this.seaLP.type = 'lowpass';
    this.seaLP.frequency.value = 430;
    this.seaLP.Q.value = 0.9;
    this.seaGain = ctx.createGain();
    this.seaGain.gain.value = 0;
    seaSrc.connect(this.seaLP).connect(this.seaGain).connect(this.out);
    seaSrc.start();
    this.sources.push(seaSrc);

    // 涌动感：两个不同频率的慢速 LFO 调制滤波频率与音量
    const lfoA = ctx.createOscillator();
    lfoA.type = 'sine';
    lfoA.frequency.value = 0.085;
    const lfoAGain = ctx.createGain();
    lfoAGain.gain.value = 150;
    lfoA.connect(lfoAGain).connect(this.seaLP.frequency);
    lfoA.start();
    const lfoB = ctx.createOscillator();
    lfoB.type = 'sine';
    lfoB.frequency.value = 0.037;
    const lfoBGain = ctx.createGain();
    lfoBGain.gain.value = 0.32;
    lfoB.connect(lfoBGain).connect(this.seaGain.gain);
    lfoB.start();
    this.lfos = [lfoA, lfoB];
    this.sources.push(lfoA, lfoB);
    this._seaLevel = new Smooth(this.seaGain.gain, 0.4, 0.0015);

    // ---- 城市底噪：褐噪声 → 低通（远处的车流 / 人声闷响） ----
    const cityBuf = makeNoiseBuffer(ctx, { seconds: 8, type: 'brown', seed: seed + 3 });
    const citySrc = ctx.createBufferSource();
    citySrc.buffer = cityBuf;
    citySrc.loop = true;
    this.cityLP = ctx.createBiquadFilter();
    this.cityLP.type = 'lowpass';
    this.cityLP.frequency.value = 260;
    this.cityLP.Q.value = 0.8;
    this.cityGain = ctx.createGain();
    this.cityGain.gain.value = 0;
    citySrc.connect(this.cityLP).connect(this.cityGain).connect(this.out);
    citySrc.start();
    this.sources.push(citySrc);
    this._cityLevel = new Smooth(this.cityGain.gain, 0.5, 0.0015);

    // ---- 雨声：白噪声 → 带通（雨点打在路面上的细碎感） ----
    const rainBuf = makeNoiseBuffer(ctx, { seconds: 5, type: 'white', seed: seed + 4 });
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = rainBuf;
    rainSrc.loop = true;
    this.rainBP = ctx.createBiquadFilter();
    this.rainBP.type = 'bandpass';
    this.rainBP.frequency.value = 2600;
    this.rainBP.Q.value = 0.7;
    this.rainHP = ctx.createBiquadFilter();
    this.rainHP.type = 'highpass';
    this.rainHP.frequency.value = 700;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rainSrc.connect(this.rainHP).connect(this.rainBP).connect(this.rainGain).connect(this.out);
    rainSrc.start();
    this.sources.push(rainSrc);
    this._rainLevel = new Smooth(this.rainGain.gain, 0.5, 0.0015);

    // ---- 树叶沙沙：粉噪声 → 高频带通 ----
    const leafBuf = makeNoiseBuffer(ctx, { seconds: 6, type: 'pink', seed: seed + 5 });
    const leafSrc = ctx.createBufferSource();
    leafSrc.buffer = leafBuf;
    leafSrc.loop = true;
    this.leafBP = ctx.createBiquadFilter();
    this.leafBP.type = 'bandpass';
    this.leafBP.frequency.value = 3200;
    this.leafBP.Q.value = 1.1;
    this.leafGain = ctx.createGain();
    this.leafGain.gain.value = 0;
    leafSrc.connect(this.leafBP).connect(this.leafGain).connect(this.out);
    leafSrc.start();
    this.sources.push(leafSrc);
    this._leafLevel = new Smooth(this.leafGain.gain, 0.5, 0.0015);

    // ---- 夜间嗡鸣：两个极低的正弦（霓虹 / 夜虫的底噪） ----
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    this.humGain.connect(this.out);
    for (const f of [55, 82.5]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = f === 55 ? 0.7 : 0.3;
      osc.connect(g).connect(this.humGain);
      osc.start();
      this.sources.push(osc);
    }
    this._humLevel = new Smooth(this.humGain.gain, 0.6, 0.0015);

    // ---- Stage 状态 ----
    this._stage = normalizeStage(null);
    this._cur = STAGE_AMBIENCE.seaside;
    this._next = STAGE_AMBIENCE.city;
    this._blend = 0;
    this._night = 0;
    this._rain = 0;

    // 偶发音的下一个触发时间
    this._nextBird = 0;
    this._nextCricket = 0;
    this._nextDrip = 0;
  }

  /**
   * 设置当前 Stage（由 AudioDirector.setStage 转交）。
   * @param {{id?:string,index?:number,next?:number,blend?:number,night?:number,rain?:number}} info
   */
  setStage(info) {
    const s = normalizeStage(info, this._stage);
    this._cur = STAGE_AMBIENCE[STAGE_IDS[s.index]] || STAGE_AMBIENCE.seaside;
    this._next = STAGE_AMBIENCE[STAGE_IDS[s.next]] || this._cur;
    this._blend = s.blend;
    this._night = s.night;
    this._rain = s.rain;
  }

  /**
   * @param simTime   持续增长的模拟时间（秒）；开场被钳住的 time 不能用
   * @param camDist   相机到鹈鹕的距离（米）
   * @param camHeight 相机离地高度（米）
   * @param flat      沙盘平面化程度 0..1
   * @param active    开场是否在进行
   */
  setState(simTime, camDist, camHeight, flat, active) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.time = simTime;

    // 0–3s 从静默淡入
    const fade = smoothstep(0.15, 3.0, simTime);

    // 当前 Stage 与下一个 Stage 的权重按 blend 插值（换景时环境声缓慢换气）
    const b = this._blend;
    const w = (k) => lerp(this._cur[k], this._next[k], b);

    // 风的阵风：几个不同步的正弦叠加，得到缓慢起伏的随机感
    const gust = clamp(
      0.5 +
        0.26 * Math.sin(simTime * 0.37) +
        0.15 * Math.sin(simTime * 0.83 + 1.7) +
        0.09 * Math.sin(simTime * 1.61 + 0.4),
      0,
      1.15,
    );
    this._windLevel.set(0.055 * fade * w('wind') * (0.5 + 0.5 * gust), now);
    this._windCut.set(540 + 460 * gust, now);

    // 海浪：相机越低越靠近岸边越响；高空俯视 / 沙盘化时收敛
    const high = smoothstep(4, 60, camHeight);
    const shore = 1 - 0.72 * high;
    const topDown = 1 - 0.35 * clamp(flat);
    this._seaLevel.set(0.062 * fade * w('sea') * shore * topDown, now);

    // 城市底噪
    this._cityLevel.set(0.05 * fade * w('city'), now);

    // 雨声（Stage 权重与 rain 参数取较大者）
    const rainAmt = Math.max(w('rain'), this._rain);
    this._rainLevel.set(0.05 * fade * rainAmt, now);

    // 树叶沙沙
    this._leafLevel.set(0.03 * fade * w('leaves'), now);

    // 夜间嗡鸣（Stage 权重与 night 参数取较大者）
    const nightAmt = Math.max(w('hum'), this._night * 0.5);
    this._humLevel.set(0.02 * fade * nightAmt, now);

    // 偶发音
    this._scheduleEvents(now, fade, w);
  }

  /** 偶发环境音：鸟鸣 / 虫鸣 / 滴水 */
  _scheduleEvents(now, fade, w) {
    const birdAmt = w('birds');
    if (birdAmt > 0.05 && now >= this._nextBird) {
      this.bird(now + 0.05, { gain: 0.012 + this.rnd() * 0.008 });
      this._nextBird = now + 1.6 + this.rnd() * (5.5 - 3.2 * birdAmt);
    }

    const cricketAmt = Math.max(w('crickets'), this._night * 0.35);
    if (cricketAmt > 0.05 && now >= this._nextCricket) {
      this.cricket(now + 0.05, { gain: 0.006 + this.rnd() * 0.004 });
      this._nextCricket = now + 0.5 + this.rnd() * (2.2 - 1.4 * cricketAmt);
    }

    const dripAmt = Math.max(w('drips'), this._rain * 0.5);
    if (dripAmt > 0.05 && now >= this._nextDrip) {
      this.drip(now + 0.05, { gain: 0.008 + this.rnd() * 0.006 });
      this._nextDrip = now + 0.25 + this.rnd() * (1.6 - 1.1 * dripAmt);
    }
  }

  /** 前 12 秒里偶尔飘来的远处海鸥 */
  scheduleGulls(startTime) {
    const ctx = this.ctx;
    const times = [1.7, 3.6, 5.4, 7.3, 8.9, 10.8];
    for (let i = 0; i < times.length; i++) {
      const jitter = this.rnd() * 0.6;
      this.gull(startTime + times[i] + jitter, {
        pan: this.rnd() * 1.4 - 0.7,
        base: 820 + this.rnd() * 260,
        gain: 0.014 + this.rnd() * 0.01,
      });
    }
  }

  /** 单声海鸥：2–4 声“咕—”的滑音，带明显的混响与左右声像 */
  gull(t0, { pan = 0, base = 900, gain = 0.03 } = {}) {
    const ctx = this.ctx;
    const notes = 2 + Math.floor(this.rnd() * 3);
    const out = ctx.createGain();
    out.gain.value = gain;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 3.2;
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    out.connect(bp).connect(panner);
    panner.connect(this.out);

    for (let i = 0; i < notes; i++) {
      const t = t0 + i * (0.15 + this.rnd() * 0.12);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const f0 = base * (0.92 + this.rnd() * 0.22);
      osc.frequency.setValueAtTime(f0 * 1.3, t);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.78, t + 0.24);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.9, t + 0.022);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.34);
    }
  }

  /** 鸟鸣：2–5 个短促的高音滑音，轻巧、不抢戏 */
  bird(t0, { pan = 0, gain = 0.014 } = {}) {
    const ctx = this.ctx;
    const notes = 2 + Math.floor(this.rnd() * 4);
    const base = 2100 + this.rnd() * 1500;
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    const out = ctx.createGain();
    out.gain.value = gain;
    out.connect(panner).connect(this.out);

    for (let i = 0; i < notes; i++) {
      const t = t0 + i * (0.07 + this.rnd() * 0.07);
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const f0 = base * (0.9 + this.rnd() * 0.3);
      osc.frequency.setValueAtTime(f0 * 1.18, t);
      osc.frequency.exponentialRampToValueAtTime(f0, t + 0.035);
      osc.frequency.exponentialRampToValueAtTime(f0 * 1.1, t + 0.085);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.85, t + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.13);
    }
  }

  /** 夜虫：几声极细的高频颤音 */
  cricket(t0, { pan = 0, gain = 0.008 } = {}) {
    const ctx = this.ctx;
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    const out = ctx.createGain();
    out.gain.value = gain;
    out.connect(panner).connect(this.out);

    const notes = 3 + Math.floor(this.rnd() * 4);
    const f = 3600 + this.rnd() * 900;
    for (let i = 0; i < notes; i++) {
      const t = t0 + i * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.04);
    }
  }

  /** 滴水：一声短促下滑的水滴 */
  drip(t0, { pan = 0, gain = 0.01 } = {}) {
    const ctx = this.ctx;
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    const out = ctx.createGain();
    out.gain.value = gain;
    out.connect(panner).connect(this.out);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const f0 = 1200 + this.rnd() * 900;
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.42, t0 + 0.07);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.9, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
    osc.connect(g).connect(out);
    osc.start(t0);
    osc.stop(t0 + 0.12);
  }

  dispose() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch (e) {
        /* 已停止的节点忽略 */
      }
      try {
        s.disconnect();
      } catch (e) {
        /* noop */
      }
    }
    this.sources.length = 0;
    const nodes = [this.out, this.sendGain];
    for (const n of nodes) {
      try {
        n && n.disconnect();
      } catch (e) {
        /* noop */
      }
    }
  }
}
