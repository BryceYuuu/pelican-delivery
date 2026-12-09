// 自行车声层：轮胎嗡鸣、链条/飞轮齿声、柔和的脚踏吱呀声。
// 音量随相机距离衰减，音高与节奏随车速与时间变速变化。
import { clamp, lerp, makeNoiseBuffer, mulberry32, Smooth } from './dsp.js';

export class BicycleLayer {
  constructor(ctx, dest, reverbSend, seed = 7701) {
    this.ctx = ctx;
    this.dest = dest;
    this.send = reverbSend;
    this.rnd = mulberry32(seed);
    this.sources = [];

    // 总线输出（再经过一层低通，用于子弹时间的"水下"闷感）
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.water = ctx.createBiquadFilter();
    this.water.type = 'lowpass';
    this.water.frequency.value = 18000;
    this.water.Q.value = 0.4;
    this.out.connect(this.water).connect(dest);
    this.water.connect(reverbSend);

    // ---- 轮胎：粉噪声 → 低通 ----
    const tyreBuf = makeNoiseBuffer(ctx, { seconds: 4, type: 'pink', seed: seed + 1 });
    const tyreSrc = ctx.createBufferSource();
    tyreSrc.buffer = tyreBuf;
    tyreSrc.loop = true;
    this.tyreLP = ctx.createBiquadFilter();
    this.tyreLP.type = 'lowpass';
    this.tyreLP.frequency.value = 240;
    this.tyreLP.Q.value = 0.8;
    this.tyreGain = ctx.createGain();
    this.tyreGain.gain.value = 0.5;
    tyreSrc.connect(this.tyreLP).connect(this.tyreGain).connect(this.out);
    tyreSrc.start();
    this.sources.push(tyreSrc);

    // ---- 齿声 / 吱呀声的短噪声素材 ----
    this.tickBuf = makeNoiseBuffer(ctx, { seconds: 0.09, type: 'white', seed: seed + 2 });
    this.creakBuf = makeNoiseBuffer(ctx, { seconds: 0.35, type: 'pink', seed: seed + 3 });

    this.tickBus = ctx.createGain();
    this.tickBus.gain.value = 0.42;
    this.tickBus.connect(this.out);
    this.creakBus = ctx.createGain();
    this.creakBus.gain.value = 0.3;
    this.creakBus.connect(this.out);

    this._outLevel = new Smooth(this.out.gain, 0.12, 0.002);
    this._tyreCut = new Smooth(this.tyreLP.frequency, 0.15, 4);
    this._waterCut = new Smooth(this.water.frequency, 0.25, 40);

    this._tickNext = 0;
    this._creakNext = 0;
    this._tickRate = 0;
    this._creakRate = 0;

    // 治愈 / 看风景模式：整层压低一点
    this._cozy = false;
  }

  /** 治愈模式：轮胎与齿声整体降一点 */
  setCozy(on) {
    this._cozy = !!on;
    return this._cozy;
  }

  setState(simTime, dt, speed, speed01, timeScale, camDist, active) {
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 距离衰减：贴近时满音量，远处几乎听不见
    const prox = Math.pow(clamp(1 - (camDist - 3.3) / 90, 0, 1), 1.6);
    const speedFactor = 0.3 + 0.7 * clamp(speed01);
    this._outLevel.set(prox * speedFactor * 0.5 * (this._cozy ? 0.68 : 1), now);

    // 轮胎噪声的亮度跟随车速
    this._tyreCut.set(150 + speed * 26, now);

    // 子弹时间：整层压暗并降速
    const slow = timeScale < 0.5 ? clamp((0.5 - timeScale) / 0.45, 0, 1) : 0;
    this._waterCut.set(lerp(18000, 380, slow), now);

    // 齿声与吱呀声的节奏（随车速与时间变速）
    const tickRate = clamp(speed * 0.85 * timeScale, 0.4, 18);
    const creakRate = clamp(speed * 0.22 * timeScale, 0.08, 3);
    this._schedule(now, tickRate, creakRate, prox * speedFactor);
  }

  _schedule(now, tickRate, creakRate, level) {
    const ctx = this.ctx;
    // 齿声
    if (Math.abs(tickRate - this._tickRate) > 0.05) {
      this._tickRate = tickRate;
      this._tickNext = now + 1 / tickRate;
    }
    if (this._tickNext < now) this._tickNext = now;
    while (this._tickNext < now + 0.3) {
      this._tick(this._tickNext, level);
      this._tickNext += 1 / tickRate;
    }
    // 脚踏吱呀
    if (Math.abs(creakRate - this._creakRate) > 0.02) {
      this._creakRate = creakRate;
      this._creakNext = now + 1 / creakRate;
    }
    if (this._creakNext < now) this._creakNext = now;
    while (this._creakNext < now + 0.3) {
      this._creak(this._creakNext, level);
      this._creakNext += 1 / creakRate;
    }
  }

  /** 单个齿声：极短的带通噪声脉冲 */
  _tick(t, level) {
    const ctx = this.ctx;
    if (level < 0.02) return;
    const src = ctx.createBufferSource();
    src.buffer = this.tickBuf;
    src.playbackRate.value = 0.85 + this.rnd() * 0.4;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900 + this.rnd() * 1500;
    bp.Q.value = 4.5;
    const g = ctx.createGain();
    const peak = 0.5 * level * (0.7 + this.rnd() * 0.5);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.022);
    src.connect(bp).connect(g).connect(this.tickBus);
    src.start(t);
    src.stop(t + 0.06);
  }

  /** 脚踏吱呀：带共振峰的短噪声，带一点向下的音高滑动 */
  _creak(t, level) {
    const ctx = this.ctx;
    if (level < 0.02) return;
    const src = ctx.createBufferSource();
    src.buffer = this.creakBuf;
    src.playbackRate.value = 0.9 + this.rnd() * 0.25;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 9;
    const f0 = 480 + this.rnd() * 320;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(f0 * 0.72, t + 0.26);
    const g = ctx.createGain();
    const peak = 0.42 * level;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    src.connect(bp).connect(g).connect(this.creakBus);
    src.start(t);
    src.stop(t + 0.34);
  }

  dispose() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch (e) {
        /* noop */
      }
      try {
        s.disconnect();
      } catch (e) {
        /* noop */
      }
    }
    this.sources.length = 0;
  }
}
