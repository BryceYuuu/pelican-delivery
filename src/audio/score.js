// 配乐层：开场电影音 + 随 Stage 变化的治愈系循环床 + 与音乐同调的事件音。
//
// 结构：
//   · bedBus：循环床（pad / 低音 / 铃音 / 心跳 / 空气感 / 连击琶音）
//   · sfxBus：一次性事件音（pickup / deliver / hit / miss / over / jump / land / honk）
// 事件音的音高全部取自当前 Stage 的调式与和弦，起点尽量落在十六分音符网格上。
//
// 全部为程序化合成，不加载任何外部音频文件。
import { clamp, lerp, makeNoiseBuffer, midiToFreq, mulberry32, num, Smooth } from './dsp.js';
import { STAGE_IDS, STAGE_MUSIC, normalizeStage } from './stages.js';

const CHORD_SLOTS = 4; // 每个 Stage 的和弦数
const STEPS_PER_CHORD = 16; // 一个和弦 = 16 个八分音符（两小节）
const STEPS_PER_BAR = 8; // 八分音符网格：8 步 = 一小节

// 事件音在网格上的对齐容差：超过这个延迟就直接播，避免手感变钝
const GRID_TOLERANCE = 0.12;

// 开场时 pad 演奏的主和弦（D 大调）；进入骑行后 pad 滑向当前 Stage 的和弦
const INTRO_CHORD = { bass: 38, tones: [50, 54, 57, 62] };

export class Score {
  constructor(ctx, bedDest, sfxDest, reverbSend, seed = 5050) {
    this.ctx = ctx;
    this.bedDest = bedDest;
    this.sfxDest = sfxDest;
    this.send = reverbSend;
    this.rnd = mulberry32(seed);
    this.sources = [];

    // ---- 总线 ----
    // 循环床：床电平（淡入） → 闪避（撞车） → 床总线
    this.bedLevel = ctx.createGain();
    this.bedLevel.gain.value = 1;
    this.bedDuck = ctx.createGain();
    this.bedDuck.gain.value = 1;
    this.bedBus = ctx.createGain();
    this.bedBus.gain.value = 1;
    this.bedLevel.connect(this.bedDuck).connect(this.bedBus);
    this.bedBus.connect(bedDest);
    this.bedSend = ctx.createGain();
    this.bedSend.gain.value = 0.4;
    this.bedBus.connect(this.bedSend).connect(reverbSend);

    // 事件音
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 1;
    this.sfxBus.connect(sfxDest);
    this.sfxSend = ctx.createGain();
    this.sfxSend.gain.value = 0.45;
    this.sfxBus.connect(this.sfxSend).connect(reverbSend);

    this.noiseBuf = makeNoiseBuffer(ctx, { seconds: 4, type: 'white', seed: seed + 7 });

    // ---- Stage 状态 ----
    this._stage = normalizeStage(null);
    this._cur = STAGE_MUSIC.seaside;
    this._next = STAGE_MUSIC.city;
    this._blend = 0;
    this._live = {
      bpm: 66,
      wave: 0.16,
      padCut: 780,
      padGain: 0.9,
      bellGain: 0.9,
      bellDecay: 2.0,
      bellPartial: 0.3,
      bassGain: 0.9,
      airGain: 0.55,
      arpGain: 0.55,
    };

    this._combo = 0;
    this._comboMix = 0;

    // 治愈 / 看风景模式：循环床更轻、撞击更柔、撞车几乎不闪避
    this._cozy = false;

    // ---- pad：4 个声部（正弦 + 三角，配比随 Stage 变化） ----
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 780;
    this.padFilter.Q.value = 0.6;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    this.padFilter.connect(this.padGain).connect(this.bedLevel);

    this.padVoices = [];
    for (let i = 0; i < 4; i++) {
      const vg = ctx.createGain();
      vg.gain.value = 0.1;
      vg.connect(this.padFilter);
      const oscS = ctx.createOscillator();
      oscS.type = 'sine';
      oscS.frequency.value = midiToFreq(INTRO_CHORD.tones[i]);
      const gS = ctx.createGain();
      gS.gain.value = 1;
      oscS.connect(gS).connect(vg);
      oscS.start();
      this.sources.push(oscS);

      const oscT = ctx.createOscillator();
      oscT.type = 'triangle';
      oscT.frequency.value = midiToFreq(INTRO_CHORD.tones[i]);
      oscT.detune.value = 6;
      const gT = ctx.createGain();
      gT.gain.value = 0.16;
      oscT.connect(gT).connect(vg);
      oscT.start();
      this.sources.push(oscT);

      this.padVoices.push({ vg, gS, gT, oscS, oscT });
    }

    // pad 的缓慢呼吸（LFO 直接加到增益上）
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.004;
    lfo.connect(lfoGain).connect(this.padGain.gain);
    lfo.start();
    this.sources.push(lfo);

    this._padLevel = new Smooth(this.padGain.gain, 0.5, 0.001);
    this._padCut = new Smooth(this.padFilter.frequency, 0.6, 6);

    // ---- 高频微光：三支高音正弦，各自被不同速率的慢速 LFO 调制 ----
    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0;
    const airHP = ctx.createBiquadFilter();
    airHP.type = 'highpass';
    airHP.frequency.value = 620;
    airHP.connect(this.airGain).connect(this.bedLevel);
    const air = [880.0, 1174.66, 1479.98];
    for (let i = 0; i < air.length; i++) {
      const og = ctx.createGain();
      og.gain.value = 0.5;
      og.connect(airHP);
      const alfo = ctx.createOscillator();
      alfo.type = 'sine';
      alfo.frequency.value = 0.045 + i * 0.037;
      const alg = ctx.createGain();
      alg.gain.value = 0.5;
      alfo.connect(alg).connect(og.gain);
      alfo.start();
      this.sources.push(alfo);
      for (const s of [-1, 1]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = air[i];
        osc.detune.value = 5 * s;
        osc.connect(og);
        osc.start();
        this.sources.push(osc);
      }
    }
    this._airLevel = new Smooth(this.airGain.gain, 0.8, 0.0002);

    // ---- 调度状态 ----
    this._bedOn = false;
    this._bedStart = 0;
    this._bedCurve = 0;
    this._stepNext = 0;
    this._stepIndex = 0;
    this._chordIndex = 0;
    this._chord = INTRO_CHORD;
    this._musicStage = this._cur;
    this._introActive = true;
  }

  // ------------------------------------------------------------------
  // Stage / 参数
  // ------------------------------------------------------------------

  /**
   * 设置当前 Stage（由 AudioDirector.setStage 转交）。
   * @param {{id?:string,index?:number,next?:number,blend?:number,night?:number,rain?:number}} info
   */
  setStage(info) {
    const s = normalizeStage(info, this._stage);
    this._cur = STAGE_MUSIC[STAGE_IDS[s.index]] || STAGE_MUSIC.seaside;
    this._next = STAGE_MUSIC[STAGE_IDS[s.next]] || this._cur;
    this._blend = s.blend;
    this._refreshLive();
  }

  /** 连击数（≥3 时叠加一层轻量琶音） */
  setCombo(n) {
    this._combo = Math.max(0, Math.min(8, Math.round(n || 0)));
  }

  /**
   * 治愈 / 看风景模式：循环床整体降一点、撞击音更轻、撞车只做很浅的闪避。
   * @param {boolean} on
   * @returns {boolean} 切换后的状态
   */
  setCozy(on) {
    this._cozy = !!on;
    if (!this.ctx) return this._cozy;
    const now = this.ctx.currentTime;
    try {
      this.bedLevel.gain.setTargetAtTime(this._cozy ? 0.72 : 1, now, 0.5);
    } catch (e) {
      /* 忽略 */
    }
    return this._cozy;
  }

  /** 撞车时音乐轻微闪避（治愈模式下只做很浅的下沉） */
  duck(amount = 0.26, hold = 0.45) {
    if (!this.ctx) return;
    const amt = this._cozy ? Math.min(amount, 0.08) : amount;
    const now = this.ctx.currentTime;
    const g = this.bedDuck.gain;
    try {
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.setTargetAtTime(1 - amt, now, 0.02);
      g.setTargetAtTime(1, now + hold, 0.16);
    } catch (e) {
      /* 忽略 */
    }
  }

  /** 当前正在发声的 Stage（blend 过半时已经切到下一个） */
  _activeStage() {
    return this._blend >= 0.5 ? this._next : this._cur;
  }

  /** 混合两个 Stage 的连续参数（速度 / 音色 / 音量） */
  _refreshLive() {
    const a = this._cur;
    const b = this._next;
    const t = this._blend;
    const L = this._live;
    L.bpm = lerp(a.bpm, b.bpm, t);
    L.wave = lerp(a.wave, b.wave, t);
    L.padCut = lerp(a.padCut, b.padCut, t);
    L.padGain = lerp(a.padGain, b.padGain, t);
    L.bellGain = lerp(a.bellGain, b.bellGain, t);
    L.bellDecay = lerp(a.bellDecay, b.bellDecay, t);
    L.bellPartial = lerp(a.bellPartial, b.bellPartial, t);
    L.bassGain = lerp(a.bassGain, b.bassGain, t);
    L.airGain = lerp(a.airGain, b.airGain, t);
    L.arpGain = lerp(a.arpGain, b.arpGain, t);
  }

  /** 当前和弦（事件音从这里选音） */
  _currentChord() {
    return this._chord;
  }

  /**
   * 在当前调式的音阶内按“级”移动一个音。
   * 和弦音都取自同一音阶，因此结果一定落在调内。
   */
  _scaleStep(midi, steps) {
    const lad = this._musicStage.diatonic;
    let idx = -1;
    let best = 0;
    let bd = 1e9;
    for (let i = 0; i < lad.length; i++) {
      if (lad[i] === midi) {
        idx = i;
        break;
      }
      const d = Math.abs(lad[i] - midi);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (idx < 0) idx = best;
    return lad[Math.max(0, Math.min(lad.length - 1, idx + steps))];
  }

  // ------------------------------------------------------------------
  // 每帧驱动
  // ------------------------------------------------------------------

  /**
   * @param simTime     持续增长的模拟时间（秒）；开场被钳住的 time 不能用
   * @param camDist     相机到鹈鹕的距离（米）
   * @param introActive 开场是否还在进行（结束后由循环床接管）
   */
  setState(simTime, camDist, introActive = true) {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    this._introActive = !!introActive;

    // 循环床的淡入（从 gameBed() 开始算）
    this._bedCurve = this._bedOn ? clamp((now - this._bedStart) / 2.2, 0, 1) : 0;

    // 开场的 pad / 空气感：随镜头推近打开（淡入走 simTime，开场多长都不会卡住）
    const open = clamp(1 - (camDist - 20) / 80, 0, 1);
    const fade = clamp((simTime - 0.25) / 1.5, 0, 1);
    const introLevel = introActive ? 0.085 * open * fade * fade : 0;
    const bedLevel = this._bedCurve * 0.085 * this._live.padGain;

    // pad 的总电平：开场与循环床交叉，不留空洞
    this._padLevel.set(Math.max(introLevel, bedLevel), now);
    this._padCut.set(
      introActive ? 300 + 1500 * open : this._live.padCut,
      now,
    );
    this._airLevel.set(
      introActive
        ? 0.0018 * (1 + 0.9 * open) * fade * fade
        : 0.0022 * this._live.airGain * this._bedCurve,
      now,
    );

    if (this._bedOn) {
      const L = this._live;
      // pad 声部：波形配比随 Stage 连续变化
      const wave = clamp(L.wave, 0, 1);
      for (const v of this.padVoices) {
        v.gS.gain.setTargetAtTime(1 - wave, now, 0.4);
        v.gT.gain.setTargetAtTime(wave * 0.9, now, 0.4);
      }
      // 连击层：≥3 时淡入一层轻琶音
      const want = this._combo >= 3 ? clamp((this._combo - 2) / 4, 0.18, 1) : 0;
      this._comboMix += (want - this._comboMix) * 0.06;
      this._schedule(now);
    }
  }

  /** 前瞻式排布八分音符网格 */
  _schedule(now) {
    if (this._stepNext < now) this._stepNext = now + 0.05;
    while (this._stepNext < now + 0.5) {
      this._step(this._stepNext, this._stepIndex);
      this._stepIndex++;
      this._stepNext += this._stepDur();
    }
  }

  /** 一个八分音符的时长（随速度连续变化） */
  _stepDur() {
    return 30 / Math.max(30, this._live.bpm);
  }

  /**
   * 网格上的下一个可用起点：对齐到最近的十六分音符网格点，
   * 但等待超过容差就直接播，避免手感变钝。
   */
  _gridTime(minGap = 0.012, tol = GRID_TOLERANCE) {
    const now = this.ctx.currentTime;
    if (!this._bedOn) return now + minGap;
    const half = this._stepDur() * 0.5; // 十六分音符
    const base = this._stepNext;
    const k = Math.round((base - now) / half);
    let t = base - k * half;
    if (t < now) t += half;
    const delay = t - now;
    return delay <= tol ? t + minGap : now + minGap;
  }

  /** 网格上相邻两步之间的时间（用于琶音的时值） */
  _gridStepDur() {
    return this._stepDur();
  }

  /** 八分音符网格上的一步 */
  _step(t, i) {
    const L = this._live;
    const curve = this._bedCurve;

    // 和弦切换：每 16 步换一次；Stage 切换也锁在和弦边界上，不会半途换调
    if (i % STEPS_PER_CHORD === 0) {
      const idx = Math.floor(i / STEPS_PER_CHORD) % CHORD_SLOTS;
      const active = this._activeStage();
      if (active !== this._musicStage || idx !== this._chordIndex) {
        this._musicStage = active;
        this._chordIndex = idx;
        this._chord = active.chords[idx];
        this._applyChord(this._chord, t);
      }
    }

    // 低音：每小节一个
    if (i % STEPS_PER_BAR === 0) {
      this._bass(t, midiToFreq(this._chord.bass), this._stepDur() * STEPS_PER_BAR * 0.92);
    }

    // 心跳：每小节的第 1、3 拍
    if (i % 4 === 0) {
      this._pulse(t, i % STEPS_PER_BAR === 0);
    }

    // 旋律：八分音符网格上按 Stage 的旋律型走
    const st = this._musicStage;
    const deg = st.melody[i % st.melody.length];
    if (deg !== null && deg !== undefined) {
      const midi = st.melodyLadder[deg];
      const amp = (0.045 + 0.022 * L.bellGain) * curve * (i % 4 === 0 ? 1.15 : 0.85);
      this._bell(t, midiToFreq(midi), amp, L.bellDecay * (0.85 + this.rnd() * 0.3));
    }

    // A thumb-and-fingers nylon accompaniment leaves space for the bell melody.
    const finger = [0, -1, 2, -1, 1, 3, -1, -1, 0, -1, 2, 1, -1, 3, -1, -1][i % 16];
    if (finger >= 0) {
      const note = this._chord.tones[finger];
      this._nylon(t + (finger === 0 ? 0 : .018), midiToFreq(note),
        curve * (finger === 0 ? .052 : .035), this._stepDur() * (finger === 0 ? 3.8 : 2.8));
    }

    // 连击层：≥3 时叠一层轻琶音
    if (this._comboMix > 0.02 && i % 2 === 0) {
      const tones = this._chord.tones;
      const k = Math.floor(i / 2) % (tones.length * 2);
      const oct = k >= tones.length ? 12 : 0;
      const midi = tones[k % tones.length] + oct;
      this._pluck(t, midiToFreq(midi), 0.03 * this._comboMix * L.arpGain * curve);
    }
  }

  /** 把 pad 声部滑向新的和弦音（滑音，避免硬切） */
  _applyChord(chord, t) {
    for (let i = 0; i < this.padVoices.length; i++) {
      const v = this.padVoices[i];
      const f = midiToFreq(chord.tones[i]);
      try {
        v.oscS.frequency.setTargetAtTime(f, t, 0.45);
        v.oscT.frequency.setTargetAtTime(f, t, 0.45);
      } catch (e) {
        /* 忽略 */
      }
    }
  }

  // ------------------------------------------------------------------
  // 循环床的音色
  // ------------------------------------------------------------------

  /** 铃音：基音 + 2 倍泛音 + 5.4 倍非谐泛音（玻璃感） */
  _bell(t, f, amp, decay) {
    const ctx = this.ctx;
    const L = this._live;

    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.value = f;
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, t);
    g1.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.014);
    g1.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o1.connect(g1).connect(this.bedBus);
    o1.start(t);
    o1.stop(t + decay + 0.05);

    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f * 2;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t);
    g2.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp * 0.6 * L.bellPartial), t + 0.01);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + decay * 0.45);
    o2.connect(g2).connect(this.bedBus);
    o2.start(t);
    o2.stop(t + decay * 0.45 + 0.05);

    const o3 = ctx.createOscillator();
    o3.type = 'sine';
    o3.frequency.value = f * 5.4;
    const g3 = ctx.createGain();
    g3.gain.setValueAtTime(0.0001, t);
    g3.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp * 0.1), t + 0.006);
    g3.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o3.connect(g3).connect(this.bedBus);
    o3.start(t);
    o3.stop(t + 0.16);
  }

  _nylon(t, hz, level, duration) {
    const ctx=this.ctx, voice=ctx.createOscillator(), tone=ctx.createBiquadFilter(), env=ctx.createGain();
    this._stringWave ??= ctx.createPeriodicWave(new Float32Array(8),
      new Float32Array([0,1,.36,.17,.13,.035,.05,.018]));
    voice.setPeriodicWave(this._stringWave);
    voice.frequency.setValueAtTime(hz*1.002,t);
    voice.frequency.exponentialRampToValueAtTime(hz,t+.06);
    tone.type='lowpass'; tone.Q.value=.44;
    tone.frequency.setValueAtTime(hz*6.3,t);
    tone.frequency.exponentialRampToValueAtTime(hz*1.9,t+duration);
    env.gain.setValueAtTime(.0001,t);
    env.gain.exponentialRampToValueAtTime(Math.max(.0002,level),t+.012);
    env.gain.exponentialRampToValueAtTime(.0001,t+duration);
    voice.connect(tone).connect(env).connect(this.bedBus);
    voice.onended=()=>{voice.disconnect();tone.disconnect();env.disconnect();};
    voice.start(t);voice.stop(t+duration+.02);
  }

  cueHandoff(delivered) {
    const t=this.ctx.currentTime+.008;
    if(delivered){
      // A porcelain cup settling on its saucer, tuned to the active chord.
      this._cueTone(t,this._chordTone(2,1),.026,.53,this.sfxBus);
      this._cueTone(t+.046,this._chordTone(0,1),.014,.36,this.sfxBus);
      return;
    }
    // A paper bag settling into wicker: short filtered rustle and a wooden tap.
    const noise=this.ctx.createBufferSource(), filter=this.ctx.createBiquadFilter(), env=this.ctx.createGain();
    noise.buffer=this.noiseBuf;filter.type='bandpass';filter.Q.value=.66;
    filter.frequency.setValueAtTime(1850,t);filter.frequency.exponentialRampToValueAtTime(830,t+.16);
    env.gain.setValueAtTime(.0001,t);env.gain.exponentialRampToValueAtTime(.038,t+.027);
    env.gain.exponentialRampToValueAtTime(.0001,t+.18);
    noise.connect(filter).connect(env).connect(this.sfxBus);
    noise.onended=()=>{noise.disconnect();filter.disconnect();env.disconnect();};
    noise.start(t);noise.stop(t+.19);
    this._cueTone(t+.05,this._chordTone(0,0),.017,.16,this.sfxBus);
  }

  /** 轻琶音（连击层）：短促的木质拨弦 */
  _pluck(t, f, amp) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(this.bedBus);
    o.start(t);
    o.stop(t + 0.38);
  }

  /** 柔和的低音：慢起、保持、慢收 */
  _bass(t, f, dur) {
    const ctx = this.ctx;
    const amp = 0.085 * this._live.bassGain * this._bedCurve;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.32);
    g.gain.setValueAtTime(Math.max(0.0002, amp), t + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.bedBus);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /** 极轻的心跳（每小节的第 1、3 拍） */
  _pulse(t, accent) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 72 : 62, t);
    osc.frequency.exponentialRampToValueAtTime(accent ? 44 : 40, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.05 * this._live.bassGain * this._bedCurve), t + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    osc.connect(g).connect(this.bedBus);
    osc.start(t);
    osc.stop(t + 0.34);
  }

  // ------------------------------------------------------------------
  // 开场时间线的一次性事件
  // ------------------------------------------------------------------

  /** 7–11s：鹈鹕从镜头旁掠过时的气流 */
  passBy(off = 0) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime - off;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(380, t0);
    bp.frequency.exponentialRampToValueAtTime(1750, t0 + 0.2);
    bp.frequency.exponentialRampToValueAtTime(300, t0 + 0.62);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.13, t0 + 0.24);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.68);
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(-0.6, t0);
    pan.pan.linearRampToValueAtTime(0.6, t0 + 0.6);
    src.connect(bp).connect(g).connect(pan).connect(this.bedBus);
    src.start(t0);
    src.stop(t0 + 0.75);
  }

  /** 11s 起：隐约的上行音 */
  risingTone(off = 0) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime - off;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, t0);
    osc.frequency.exponentialRampToValueAtTime(430, t0 + 3.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.03, t0 + 1.1);
    g.gain.exponentialRampToValueAtTime(0.018, t0 + 2.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 4.6);
    osc.connect(g).connect(this.bedBus);
    osc.start(t0);
    osc.stop(t0 + 4.7);
  }

  /** 13.1–14.8s：riser（噪声扫频 + 上行音高） */
  riser(off = 0) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime - off;
    const dur = 1.7;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(280, t0);
    bp.frequency.exponentialRampToValueAtTime(5200, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.12, t0 + dur * 0.93);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.14);
    src.connect(bp).connect(g).connect(this.bedBus);
    src.start(t0);
    src.stop(t0 + dur + 0.2);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(92, t0);
    osc.frequency.exponentialRampToValueAtTime(520, t0 + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1300;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t0);
    g2.gain.exponentialRampToValueAtTime(0.05, t0 + dur * 0.9);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.1);
    osc.connect(lp).connect(g2).connect(this.bedBus);
    osc.start(t0);
    osc.stop(t0 + dur + 0.15);
  }

  /** 14.9s：升空瞬间——深沉柔和的冲击 + 空气感呼啸 */
  launch(off = 0) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime - off;

    const imp = ctx.createOscillator();
    imp.type = 'sine';
    imp.frequency.setValueAtTime(74, t0);
    imp.frequency.exponentialRampToValueAtTime(41, t0 + 0.55);
    const ig = ctx.createGain();
    ig.gain.setValueAtTime(0.0001, t0);
    ig.gain.exponentialRampToValueAtTime(0.34, t0 + 0.012);
    ig.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.95);
    imp.connect(ig).connect(this.bedBus);
    imp.start(t0);
    imp.stop(t0 + 1);

    const thump = ctx.createBufferSource();
    thump.buffer = this.noiseBuf;
    thump.loop = true;
    const tlp = ctx.createBiquadFilter();
    tlp.type = 'lowpass';
    tlp.frequency.value = 190;
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, t0);
    tg.gain.exponentialRampToValueAtTime(0.2, t0 + 0.01);
    tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.4);
    thump.connect(tlp).connect(tg).connect(this.bedBus);
    thump.start(t0);
    thump.stop(t0 + 0.45);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(260, t0);
    bp.frequency.exponentialRampToValueAtTime(3600, t0 + 0.5);
    bp.frequency.exponentialRampToValueAtTime(700, t0 + 1.25);
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.0001, t0);
    wg.gain.exponentialRampToValueAtTime(0.12, t0 + 0.34);
    wg.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.35);
    src.connect(bp).connect(wg).connect(this.bedBus);
    src.start(t0);
    src.stop(t0 + 1.4);
  }

  /** 15.2–18.2s：世界平面化时的闪烁空气纹理 */
  shimmer(off = 0) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime - off;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3200;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 6000;
    bp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.022, t0 + 1.3);
    g.gain.exponentialRampToValueAtTime(0.04, t0 + 2.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 3.1);
    src.connect(hp).connect(bp).connect(g).connect(this.bedBus);
    src.start(t0);
    src.stop(t0 + 3.2);

    const partials = [1568, 2093, 2637, 3136];
    for (let i = 0; i < partials.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = partials[i] * (1 + (this.rnd() - 0.5) * 0.004);
      const og = ctx.createGain();
      og.gain.value = 0;
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.28 + i * 0.11;
      const lg = ctx.createGain();
      lg.gain.value = 0.008;
      lfo.connect(lg).connect(og.gain);
      lfo.start(t0);
      osc.connect(og).connect(this.bedBus);
      osc.start(t0);
      const stopAt = t0 + 3.1;
      osc.stop(stopAt);
      lfo.stop(stopAt);
      og.gain.setValueAtTime(0.0001, t0);
      og.gain.exponentialRampToValueAtTime(0.009, t0 + 1.4);
      og.gain.exponentialRampToValueAtTime(0.0001, stopAt);
    }
  }

  /** 沙盘元素弹出的马林巴音阶（开场 1s 附近的短句） */
  popWave(off = 0) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime - off;
    const step = 0.11;
    const count = 9;
    for (let i = 0; i < count; i++) {
      const f = 293.66 * Math.pow(2, Math.floor(i / 5)) * [1, 1.125, 1.2, 1.5, 1.6875][i % 5];
      const t = t0 + i * step;
      const amp = 0.042 * (1 - i * 0.035);

      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.value = f;
      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.0001, t);
      g1.gain.exponentialRampToValueAtTime(amp, t + 0.008);
      g1.gain.exponentialRampToValueAtTime(0.0001, t + 0.46);
      o1.connect(g1).connect(this.bedBus);
      o1.start(t);
      o1.stop(t + 0.5);

      const o2 = ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = f * 4;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.exponentialRampToValueAtTime(amp * 0.3, t + 0.005);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      o2.connect(g2).connect(this.bedBus);
      o2.start(t);
      o2.stop(t + 0.18);

      // 弹出瞬间的一点“木质敲击”（软起音，避免咔哒声）
      const nz = ctx.createBufferSource();
      nz.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900 + this.rnd() * 500;
      bp.Q.value = 2.2;
      const g3 = ctx.createGain();
      g3.gain.setValueAtTime(0.0001, t);
      g3.gain.exponentialRampToValueAtTime(amp * 0.22, t + 0.006);
      g3.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      nz.connect(bp).connect(g3).connect(this.bedBus);
      nz.start(t);
      nz.stop(t + 0.07);
    }
  }

  /** 19.6s：收束的温暖和弦 + 柔和铃声 */
  resolve(off = 0) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime - off;

    const chord = [146.83, 220.0, 369.99, 587.33];
    for (let i = 0; i < chord.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 3 ? 'sine' : 'triangle';
      osc.frequency.value = chord[i];
      const g = ctx.createGain();
      const amp = 0.055 / (1 + i * 0.35);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(amp, t0 + 0.035);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.6);
      osc.connect(g).connect(this.bedBus);
      osc.start(t0);
      osc.stop(t0 + 2.7);
    }

    const bellF = 1174.66;
    const partials = [[1, 0.05, 2.4], [2.76, 0.016, 1.5], [5.4, 0.007, 0.9]];
    for (const [ratio, amp, decay] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = bellF * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(amp, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
      osc.connect(g).connect(this.bedBus);
      osc.start(t0);
      osc.stop(t0 + decay + 0.05);
    }
  }

  /** 开场结束后：进入 Stage 循环床 */
  gameBed() {
    if (this._bedOn) return;
    this._bedOn = true;
    this._bedStart = this.ctx.currentTime;
    this._bedCurve = 0;
    this._stepNext = this.ctx.currentTime + 0.08;
    this._stepIndex = 0;
    this._chordIndex = 0;
    this._musicStage = this._activeStage();
    this._chord = this._musicStage.chords[0];
    this._applyChord(this._chord, this.ctx.currentTime);
  }

  /** 回到开场（重播）：把循环床收掉，pad 滑回开场和弦 */
  resetBed() {
    this._bedOn = false;
    this._bedCurve = 0;
    this._musicStage = this._cur;
    this._chordIndex = 0;
    this._chord = INTRO_CHORD;
    this._applyChord(INTRO_CHORD, this.ctx.currentTime);
  }

  // ------------------------------------------------------------------
  // 交互提示音（全部落在当前调式与和弦上，并尽量对齐节拍网格）
  // ------------------------------------------------------------------

  /** 事件音：柔和的铃（带一点空气感） */
  _cueTone(t, midi, amp, decay, dest) {
    const ctx = this.ctx;
    const f = midiToFreq(midi);
    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.value = f;
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, t);
    g1.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.012);
    g1.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o1.connect(g1).connect(dest);
    o1.start(t);
    o1.stop(t + decay + 0.05);

    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f * 2;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t);
    g2.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp * 0.22), t + 0.008);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + decay * 0.4);
    o2.connect(g2).connect(dest);
    o2.start(t);
    o2.stop(t + decay * 0.4 + 0.05);
  }

  /** 当前和弦里的一个音（可整体升八度） */
  _chordTone(i, up = 0) {
    const tones = this._chord.tones;
    const base = tones[((i % tones.length) + tones.length) % tones.length];
    return base + 12 * up;
  }

  /** 首次点击 BEGIN：一记柔和的低频涌起 */
  cueBegin(opts = {}) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.01;
    const gain = opts.gain ?? 1;
    for (const f of [110, 165]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.05 * gain, t0 + 0.28);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.7);
      osc.connect(g).connect(this.bedBus);
      osc.start(t0);
      osc.stop(t0 + 1.8);
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(420, t0);
    bp.frequency.exponentialRampToValueAtTime(1400, t0 + 1.1);
    bp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.05 * gain, t0 + 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.6);
    src.connect(bp).connect(g).connect(this.bedBus);
    src.start(t0);
    src.stop(t0 + 1.7);
  }

  /** 跳过开场：一记干净的下行掠过 */
  cueSkip(opts = {}) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.01;
    const gain = opts.gain ?? 1;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(1500, t0);
    bp.frequency.exponentialRampToValueAtTime(300, t0 + 0.42);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.08 * gain, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
    src.connect(bp).connect(g).connect(this.sfxBus);
    src.start(t0);
    src.stop(t0 + 0.55);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(430, t0);
    osc.frequency.exponentialRampToValueAtTime(190, t0 + 0.4);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(0.035 * gain, t0 + 0.02);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
    osc.connect(og).connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + 0.5);
  }

  /** 重播开场：一记轻微的上行 */
  cueReplay(opts = {}) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.01;
    const gain = opts.gain ?? 1;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(300, t0);
    osc.frequency.exponentialRampToValueAtTime(620, t0 + 0.55);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.04 * gain, t0 + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.8);
    osc.connect(g).connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + 0.85);
  }

  /** 起跳：一声轻快上扬的“咻”+ 一点空气感（音高落在当前调内） */
  cueJump(opts = {}) {
    const ctx = this.ctx;
    const gain = opts.gain ?? 1;
    const t0 = this._gridTime();

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToFreq(this._chordTone(0)), t0);
    osc.frequency.exponentialRampToValueAtTime(midiToFreq(this._chordTone(2, 1)), t0 + 0.17);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.07 * gain, t0 + 0.016);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.26);
    osc.connect(g).connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + 0.3);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(700, t0);
    bp.frequency.exponentialRampToValueAtTime(2600, t0 + 0.2);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t0);
    ng.gain.exponentialRampToValueAtTime(0.04 * gain, t0 + 0.03);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
    src.connect(bp).connect(ng).connect(this.sfxBus);
    src.start(t0);
    src.stop(t0 + 0.28);
  }

  /** 落地：柔和的轮胎触地声（低音落在当前调内） */
  cueLand(opts = {}) {
    const ctx = this.ctx;
    const gain = opts.gain ?? 1;
    const t0 = this._gridTime(0.008);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(midiToFreq(this._chordTone(0) - 12), t0);
    osc.frequency.exponentialRampToValueAtTime(midiToFreq(this._chordTone(0) - 24), t0 + 0.13);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.09 * gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
    osc.connect(g).connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + 0.24);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(1400, t0);
    bp.frequency.exponentialRampToValueAtTime(520, t0 + 0.09);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t0);
    ng.gain.exponentialRampToValueAtTime(0.05 * gain, t0 + 0.008);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
    src.connect(bp).connect(ng).connect(this.sfxBus);
    src.start(t0);
    src.stop(t0 + 0.14);
  }

  /** 取餐：两声上行的小铃（当前和弦的音） */
  cuePickup(opts = {}) {
    const gain = opts.gain ?? 1;
    const t0 = this._gridTime();
    this._cueTone(t0, this._chordTone(1, 1), 0.05 * gain, 0.45, this.sfxBus);
    this._cueTone(t0 + this._gridStepDur() * 0.5, this._chordTone(2, 1), 0.042 * gain, 0.55, this.sfxBus);
  }

  /** 送餐：三音琶音，随连击逐级升高（仍在调内） */
  cueDeliver(opts = {}) {
    const gain = opts.gain ?? 1;
    const t0 = this._gridTime();
    const combo = Math.max(1, Math.min(8, Math.round(opts.combo || 1)));
    const steps = combo - 1; // 每次连击升一个调内音级
    const step = this._gridStepDur() * 0.5;
    const base = this._chordTone(1);
    for (let i = 0; i < 3; i++) {
      const midi = this._scaleStep(base, steps + i);
      this._cueTone(t0 + i * step, midi, (0.05 - i * 0.004) * gain, 0.62 + i * 0.08, this.sfxBus);
    }
  }

  /** 撞击：轻微的“噗”+ 一个被压住的小音（不刺耳） */
  cueHit(opts = {}) {
    const ctx = this.ctx;
    // 治愈模式下撞击音再轻一半
    const gain = (opts.gain ?? 1) * (this._cozy ? 0.5 : 1);
    const t0 = this._gridTime(0.006);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(midiToFreq(this._chordTone(0) - 12), t0);
    osc.frequency.exponentialRampToValueAtTime(midiToFreq(this._chordTone(0) - 24), t0 + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.1 * gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.26);
    osc.connect(g).connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + 0.3);

    // 轻微的碰撞质感：闷、低、软起音
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(620, t0);
    bp.frequency.exponentialRampToValueAtTime(240, t0 + 0.16);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t0);
    ng.gain.exponentialRampToValueAtTime(0.055 * gain, t0 + 0.008);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
    src.connect(bp).connect(ng).connect(this.sfxBus);
    src.start(t0);
    src.stop(t0 + 0.24);
  }

  /** 错过：温和的两声下行（在调内，像“没关系，下次再来”） */
  cueMiss(opts = {}) {
    const gain = opts.gain ?? 1;
    const t0 = this._gridTime();
    const step = this._gridStepDur() * 0.75;
    const a = this._scaleStep(this._chordTone(1), -2);
    const b = this._scaleStep(this._chordTone(0), -2);
    this._cueTone(t0, a, 0.038 * gain, 0.5, this.sfxBus);
    this._cueTone(t0 + step, b, 0.034 * gain, 0.7, this.sfxBus);
  }

  /**
   * 车辆靠近：友好的双音（短促、柔和、在调内）。
   * @param {Object} opts
   * @param {number} [opts.gain=1]     音量缩放
   * @param {number} [opts.side=0]     声像 -1..1（左负右正）
   * @param {number} [opts.distance=18] 与车辆的距离：>1 视为米，<=1 视为贴近度 0..1（1 = 最近）
   */
  cueHonk(opts = {}) {
    const ctx = this.ctx;
    const gain = num(opts.gain, 1);
    const side = clamp(num(opts.side, 0), -1, 1);
    const raw = num(opts.distance, 18);
    // distance：>1 视为米（6m 内满音量，40m 外只剩 0.15）；<=1 视为贴近度
    const near = raw > 1 ? clamp(1 - (raw - 6) / 34, 0.15, 1) : clamp(raw, 0.15, 1);

    // 提示音要跟得上：对齐网格的等待上限压到 60ms
    const t0 = this._gridTime(0.01, 0.06);
    const step = this._gridStepDur() * 0.5;

    // 距离越远越闷、越轻
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900 + near * 2200;
    lp.Q.value = 0.6;
    const pan = ctx.createStereoPanner();
    pan.pan.value = side;
    const out = ctx.createGain();
    out.gain.value = gain * (0.45 + 0.55 * near);
    lp.connect(pan).connect(out).connect(this.sfxBus);

    const a = this._chordTone(2, 1);
    const b = this._scaleStep(a, 2);
    this._cueTone(t0, a, 0.05, 0.22, out);
    this._cueTone(t0 + step, b, 0.042, 0.28, out);
  }

  /** 游戏结束：温柔收束（回到主和弦，缓慢淡出） */
  cueGameOver(opts = {}) {
    const ctx = this.ctx;
    const gain = opts.gain ?? 1;
    const t0 = this._gridTime();

    // 主和弦：当前调式的主和弦（三音），缓慢铺开
    const home = this._musicStage.scale === 'minor' ? [50, 53, 57] : [50, 54, 57];
    for (let i = 0; i < home.length; i++) {
      this._cueTone(t0 + i * 0.13, home[i] + 12, (0.05 - i * 0.008) * gain, 2.6, this.sfxBus);
    }
    // 收束的低音
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(midiToFreq(home[0] - 12), t0);
    osc.frequency.exponentialRampToValueAtTime(midiToFreq(home[0] - 24), t0 + 1.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.05 * gain, t0 + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.8);
    osc.connect(g).connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + 1.9);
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
    const nodes = [this.bedLevel, this.bedDuck, this.bedBus, this.bedSend, this.sfxBus, this.sfxSend];
    for (const n of nodes) {
      try {
        n && n.disconnect();
      } catch (e) {
        /* noop */
      }
    }
  }
}
