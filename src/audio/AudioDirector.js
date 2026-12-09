// 音频总监：负责搭建主链路、按时间线触发一次性事件、每帧驱动各声层。
//
// 用法：
//   const audio = new AudioDirector();
//   await audio.start();            // 必须在用户手势里调用
//   audio.update({ time, simTime, dt, speed, speed01, timeScale,
//                  camDist, camHeight, flat, introActive });
//   audio.cue('begin');             // 'begin' | 'skip' | 'replay' | 'jump' | 'land' | 'honk'
//                                   // 玩法：'pickup' | 'deliver' | 'hit' | 'miss' | 'over'
//   audio.setStage({ id, index, next, blend, night, rain });  // 换景时调用（blend: 0..1）
//   audio.setCozy(true);            // 治愈 / 看风景模式：音乐更柔和
//
// cue('honk', opts) 的 opts：
//   gain     音量缩放，默认 1
//   side     声像 -1..1（左负右正），默认 0
//   distance 与车辆的距离：>1 视为米（默认 18），<=1 视为贴近度 0..1（1 = 最近）
//
// 全部为程序化合成，不加载任何外部音频文件。

import { clamp, num, makeImpulseResponse, softClipCurve } from './dsp.js';
import { AmbienceBed } from './ambience.js';
import { BicycleLayer } from './bicycle.js';
import { Score } from './score.js';
import { normalizeStage } from './stages.js';

// 开场时间线上的声音事件（用上一帧与当前帧的时间比较触发，暂停/跳转不会重复触发）
// 开场 16 秒（src/camera/introKeys.js 的 INTRO_DURATION）：远景铺垫 → 鹈鹕从镜头旁掠过 →
// 贴着车轮环绕 → 绕到身后落到骑行机位；原来的“升空 / 世界平面化 / 天空俯视”整段已去掉，
// 所以 launch（升空冲击）与 shimmer（平面化闪烁）两个事件也不再触发。
const TIMELINE_EVENTS = [
  { id: 'passby', t: 10.95 },  // 鹈鹕从镜头旁掠过
  { id: 'rising', t: 11.0 },   // 隐约的上行音
  { id: 'riser', t: 13.1 },    // 速度坡度上的 riser
  { id: 'popwave', t: 14.6 },  // 沙盘弹出的马林巴音阶
  { id: 'resolve', t: 15.4 },  // 收束和弦 + 柔和铃声
  { id: 'gamebed', t: 16.0 },  // 进入游戏后的循环律动床
];

const EVENT_TOLERANCE = 0.02; // 触发容差（秒）
const CATCHUP_WINDOW = 0.45; // 首帧迟到时，一次性声音的补触发窗口（秒）

export class AudioDirector {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.masterVolume = 0.9;

    this.bus = null;
    this.master = null;
    this.program = null;
    this.compPre = null;
    this.compPost = null;
    this.compressor = null;
    this.limiter = null;
    this.analyser = null;
    this.reverb = null;
    this.reverbSend = null;
    this.reverbReturn = null;

    // 分层探针（各自带一个分析器，方便测量某一层）
    this.bgmTap = null;
    this.sfxTap = null;
    this.ambTap = null;
    this.bgmAnalyser = null;
    this.sfxAnalyser = null;
    this.ambAnalyser = null;
    this._bgmLevels = null;
    this._sfxLevels = null;
    this._ambLevels = null;

    this.ambience = null;
    this.bicycle = null;
    this.score = null;

    this._levels = null;
    this._fired = new Set();
    this._prevTime = null;
    this._gullsAt = undefined;
    this._errors = 0;
    this._disposed = false;

    // 当前 Stage 与连击数
    this._stage = normalizeStage(null);
    this._combo = 0;

    // 治愈 / 看风景模式
    this._cozy = false;

    // “时间不再前进”的检测：time 被钳在开场长度上，开场结束后不再变化
    this._lastT = null;
    this._stallFrames = 0;
  }

  /** 在用户手势里创建 / 恢复 AudioContext 并搭建音频图 */
  async start() {
    if (this._disposed) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch (e) {
          /* 某些浏览器需要再次手势，交给下次 start() */
        }
      }
      this.ready = this.ctx.state === 'running';
      return;
    }

    const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!AC) {
      this.error = 'web-audio-unavailable';
      return;
    }

    let ctx;
    try {
      ctx = new AC({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this._build();
      // 必须在手势的同步路径里调用 resume()
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (err) {
      this.error = err && err.message ? err.message : 'audio-init-failed';
      this.ctx = null;
      return;
    }

    try {
      await ctx.resume();
    } catch (e) {
      /* 忽略：下一次 start() 会再试 */
    }
    this.ready = ctx.state === 'running';
  }

  /** 构建主链路与各声层 */
  _build() {
    const ctx = this.ctx;

    // 总线 → 主音量 → 节目增益 → 限幅链 → 分析器 → 输出
    this.bus = ctx.createGain();
    this.bus.gain.value = 1;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.masterVolume;

    // 节目增益：把混合推到接近满刻度，限幅链之后仍有 -7dB 左右的余量
    this.program = ctx.createGain();
    this.program.gain.value = 1.5;

    // 限幅链：Chromium 的 DynamicsCompressor 会按 threshold 施加补偿增益，
    // 因此把 threshold 设为 0dB（补偿为零、实测单位增益），
    // 用前置增益决定起限点，后置增益还原净增益为 1。
    this.compPre = ctx.createGain();
    this.compPre.gain.value = 2;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = 0;
    this.compressor.knee.value = 0;
    this.compressor.ratio.value = 20;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.18;
    this.compPost = ctx.createGain();
    this.compPost.gain.value = 0.5;

    // 软限幅：最终安全上限（≈ -1.5 dBFS），永不削波
    this.limiter = ctx.createWaveShaper();
    this.limiter.curve = softClipCurve(0.87, 0.6);
    this.limiter.oversample = '2x';

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0;
    this._levels = new Float32Array(this.analyser.fftSize);

    // 生成式混响
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeImpulseResponse(ctx, { seconds: 2.6, decay: 3.4, seed: 4242 });
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 1;
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = 0.38;

    this.bus.connect(this.master);
    this.master.connect(this.program);
    this.program.connect(this.compPre);
    this.compPre.connect(this.compressor);
    this.compressor.connect(this.compPost);
    this.compPost.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(ctx.destination);
    this.reverbSend.connect(this.reverb);
    this.reverb.connect(this.reverbReturn);
    this.reverbReturn.connect(this.master);

    // 分层探针：每一层各自一个分析器，既能单独测量也不影响信号路径
    const tap = (key) => {
      const g = ctx.createGain();
      g.gain.value = 1;
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      an.smoothingTimeConstant = 0;
      g.connect(an);
      an.connect(this.bus);
      return { g, an, buf: new Float32Array(an.fftSize) };
    };
    const bgm = tap('bgm');
    const sfx = tap('sfx');
    const amb = tap('amb');
    this.bgmTap = bgm.g;
    this.sfxTap = sfx.g;
    this.ambTap = amb.g;
    this.bgmAnalyser = bgm.an;
    this.sfxAnalyser = sfx.an;
    this.ambAnalyser = amb.an;
    this._bgmLevels = bgm.buf;
    this._sfxLevels = sfx.buf;
    this._ambLevels = amb.buf;

    // 各声层
    this.ambience = new AmbienceBed(ctx, this.ambTap, this.reverbSend);
    this.bicycle = new BicycleLayer(ctx, this.bus, this.reverbSend);
    this.score = new Score(ctx, this.bgmTap, this.sfxTap, this.reverbSend);

    // 让两层立刻拿到当前的 Stage 信息
    this.score.setStage(this._stage);
    this.ambience.setStage(this._stage);
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  setMasterVolume(v) {
    this.masterVolume = clamp(num(v, this.masterVolume));
    if (this.master && this.ctx && !this.muted) {
      this.master.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.04);
    }
    return this.masterVolume;
  }

  /**
   * 设置当前 Stage（换景时由 App 每帧调用）。
   *
   * @param {Object} info
   * @param {string} info.id     当前 Stage 的 id（seaside/city/town/forest/valley/dusk/neon/rain）
   * @param {number} info.index  当前 Stage 序号 0..7
   * @param {number} info.next   下一个 Stage 序号 0..7
   * @param {number} info.blend  向 next 过渡的进度 0..1（0 = 完全是当前 Stage，1 = 完全是下一个）
   * @param {number} info.night  夜色程度 0..1
   * @param {number} info.rain   雨量 0..1
   * @returns {Object} 归一化后的 Stage 信息
   */
  setStage(info) {
    const s = normalizeStage(info, this._stage);
    if (this.score) this.score.setStage(s);
    if (this.ambience) this.ambience.setStage(s);
    return s;
  }

  /** 当前 Stage 信息（只读） */
  stageInfo() {
    return { ...this._stage };
  }

  /**
   * 治愈 / 看风景模式：音乐整体更柔和。
   * · 循环床整体降一点
   * · 撞击音更轻
   * · 撞车时几乎不闪避（只做很浅的 duck）
   * @param {boolean} on
   * @returns {boolean} 切换后的状态
   */
  setCozy(on) {
    this._cozy = !!on;
    if (this.score) this.score.setCozy(this._cozy);
    if (this.bicycle && this.bicycle.setCozy) this.bicycle.setCozy(this._cozy);
    return this._cozy;
  }

  /** 当前是否处于治愈模式 */
  isCozy() {
    return this._cozy;
  }

  /**
   * 每帧调用。未 start() 或页面隐藏时为安全的空操作；
   * 内部捕获所有异常，绝不向外抛出。
   */
  update(state) {
    if (!this.ready || !this.ctx || this._disposed) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const t = num(state && state.time, 0);
      // simTime 是持续增长的模拟时间：所有“随时间变化”的逻辑都用它，
      // 不要用被钳到开场长度的 time（开场结束后 time 恒等于 INTRO_DURATION）。
      const simTime = num(state && state.simTime, t);
      const dt = clamp(num(state && state.dt, 1 / 60), 0, 0.1);
      const speed = clamp(num(state && state.speed, 8), 0, 60);
      const speed01 = clamp(num(state && state.speed01, speed / 12));
      const timeScale = clamp(num(state && state.timeScale, 1), 0.05, 4);
      const camDist = Math.max(0, num(state && state.camDist, 50));
      const camHeight = num(state && state.camHeight, 2);
      const flat = clamp(num(state && state.flat, 0));
      const introActive = !!(state && state.introActive);

      // 也允许把 Stage 信息塞在 update 里（可选，setStage 是主入口）
      if (state && state.stage) this.setStage(state.stage);

      this._fireEvents(t);
      // 保险：时间线没走到（跳过开场、seek、时间被钳住）时也保证游戏里有 BGM
      this._ensureBed(t, introActive);

      this.ambience.setState(simTime, camDist, camHeight, flat, introActive);
      this.bicycle.setState(simTime, dt, speed, speed01, timeScale, camDist, introActive);
      this.score.setState(simTime, camDist, introActive);
      this._lastT = t;
    } catch (err) {
      this._errors++;
    }
  }

  /**
   * 保险：循环床还没启动时直接启动。
   * 判定条件：开场已经结束（introActive 变 false），或 time 连续几帧不再前进
   * （time 被钳在 INTRO_DURATION 上，说明开场已经走完）。
   */
  _ensureBed(t, introActive) {
    if (!this.score) return;
    if (this._fired.has('gamebed') || this.score._bedOn) return;
    if (this._lastT === null || t > this._lastT + 1e-6) this._stallFrames = 0;
    else this._stallFrames++;
    if (!introActive || this._stallFrames >= 5) {
      this._fired.add('gamebed');
      this.score.gameBed();
    }
  }

  /**
   * 触发时间线事件。
   *
   * 常规做法是“与上一帧比较，跨过事件时刻才触发”。
   * 但音频就绪后的第一帧可能迟到（例如 AudioContext 启动慢、或首帧要编译
   * 着色器），此时 app.time 可能一步跳到 1s 以上——如果只是把 _prevTime
   * 设成当前 t 当基准，跳过的那个事件就被当成“已经过去”吞掉了。
   * 因此这里额外做一次补触发：
   *   · gamebed（循环床）永远补触发——游戏里没有 BGM 是不可接受的
   *   · 一次性声音只补最近的一个（避免几个声音同时堆在一起），
   *     且要落在 CATCHUP_WINDOW 之内才算数
   * 补触发时 off 传 0（立刻播），起音干净，不会出现咔哒声。
   */
  _fireEvents(t) {
    const prev = this._prevTime;
    this._prevTime = t;
    // 时间倒退（seek / 暂停）：只记基准
    if (prev !== null && t < prev) return;

    const missed = [];
    for (let i = 0; i < TIMELINE_EVENTS.length; i++) {
      const e = TIMELINE_EVENTS[i];
      if (this._fired.has(e.id)) continue;
      if (prev !== null && prev < e.t - EVENT_TOLERANCE && t >= e.t - EVENT_TOLERANCE) {
        // 正常跨过事件时刻
        this._fired.add(e.id);
        this._onEvent(e.id, t - e.t);
      } else if (e.t <= t + EVENT_TOLERANCE) {
        // 已经错过、还没触发
        missed.push(e);
      }
    }

    if (missed.length === 0) return;

    // 循环床必须补
    for (const e of missed) {
      if (e.id !== 'gamebed') continue;
      this._fired.add(e.id);
      this._onEvent(e.id, 0);
    }

    // 一次性声音只补最近的一个
    let recent = null;
    for (const e of missed) {
      if (e.id === 'gamebed') continue;
      if (!recent || e.t > recent.t) recent = e;
    }
    if (recent && t - recent.t <= CATCHUP_WINDOW) {
      this._fired.add(recent.id);
      this._onEvent(recent.id, 0);
    }
  }

  _onEvent(id, offset) {
    const s = this.score;
    if (!s) return;
    if (id === 'passby') s.passBy(offset);
    else if (id === 'rising') s.risingTone(offset);
    else if (id === 'riser') s.riser(offset);
    else if (id === 'launch') s.launch(offset);
    else if (id === 'shimmer') s.shimmer(offset);
    else if (id === 'popwave') s.popWave(offset);
    else if (id === 'resolve') s.resolve(offset);
    else if (id === 'gamebed') s.gameBed();
  }

  /** 一次性提示音 */
  cue(name, opts = {}) {
    if (!this.ready || !this.ctx || this._disposed) return false;
    try {
      if (name === 'begin') {
        this._fired.clear();
        this._prevTime = null;
        this._scheduleGulls();
        this.score.cueBegin(opts);
      } else if (name === 'skip') {
        this.score.cueSkip(opts);
        this.score.gameBed();
        this._fired.add('gamebed');
        for (const e of TIMELINE_EVENTS) this._fired.add(e.id);
      } else if (name === 'replay') {
        this._fired.clear();
        this._prevTime = null;
        this._scheduleGulls();
        // 重播开场：先把循环床收掉，开场结束（16s）再重新起
        this.score.resetBed();
        this.score.cueReplay(opts);
      } else if (name === 'jump') {
        this.score.cueJump(opts);
      } else if (name === 'land') {
        this.score.cueLand(opts);
      } else if (name === 'honk') {
        // 车辆靠近的友好提示（双音、柔和、在调内）
        this.score.cueHonk(opts);
      } else if (name === 'pickup') {
        this.score.cuePickup(opts);
      } else if (name === 'stowed' || name === 'served') {
        this.score.cueHandoff(name === 'served');
      } else if (name === 'deliver') {
        // 连击数：≥3 时音乐叠加一层轻琶音
        this._combo = Math.max(1, Math.min(8, Math.round(num(opts.combo, 1))));
        this.score.setCombo(this._combo);
        this.score.cueDeliver(opts);
      } else if (name === 'hit') {
        // 撞车：连击清零，音乐轻微闪避
        this._combo = 0;
        this.score.setCombo(0);
        this.score.cueHit(opts);
        this.score.duck(0.26, 0.45);
      } else if (name === 'miss') {
        if (!opts.grace) {
          this._combo = 0;
          this.score.setCombo(0);
          this.score.cueMiss(opts);
        }
      } else if (name === 'over') {
        this._combo = 0;
        this.score.setCombo(0);
        this.score.cueGameOver(opts);
      } else {
        return false;
      }
      return true;
    } catch (err) {
      this._errors++;
      return false;
    }
  }

  /** 排布开场前 12 秒的远处海鸥；短时间内重复调用不会叠加 */
  _scheduleGulls() {
    const now = this.ctx.currentTime;
    if (this._gullsAt !== undefined && now - this._gullsAt < 5) return;
    this._gullsAt = now;
    this.ambience.scheduleGulls(now);
  }

  /** 主总线电平（峰值 / 均方根），供测试与调试使用 */
  debugLevels() {
    return this._read(this.analyser, this._levels);
  }

  /** 读取某个分析器的电平 */
  _read(analyser, buf) {
    if (!analyser || !buf) return { peak: 0, rms: 0 };
    try {
      analyser.getFloatTimeDomainData(buf);
      let peak = 0;
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = buf[i];
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
        sum += v * v;
      }
      return { peak, rms: Math.sqrt(sum / buf.length) };
    } catch (err) {
      return { peak: 0, rms: 0 };
    }
  }

  /**
   * 分层电平（峰值 / 均方根），供测试与调试使用。
   * bgm = 循环床，sfx = 事件音，amb = 环境声，master = 总输出
   */
  debugLayers() {
    return {
      bgm: this._read(this.bgmAnalyser, this._bgmLevels),
      sfx: this._read(this.sfxAnalyser, this._sfxLevels),
      amb: this._read(this.ambAnalyser, this._ambLevels),
      master: this.debugLevels(),
    };
  }

  /** 停止所有声音并释放资源 */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.ready = false;
    try {
      if (this.ambience) this.ambience.dispose();
      if (this.bicycle) this.bicycle.dispose();
      if (this.score) this.score.dispose();
    } catch (err) {
      /* 忽略 */
    }
    const nodes = [
      this.bus,
      this.master,
      this.program,
      this.compPre,
      this.compressor,
      this.compPost,
      this.limiter,
      this.analyser,
      this.reverb,
      this.reverbSend,
      this.reverbReturn,
      this.bgmTap,
      this.sfxTap,
      this.ambTap,
    ];
    for (const n of nodes) {
      try {
        n && n.disconnect();
      } catch (err) {
        /* 忽略 */
      }
    }
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }
  }
}
