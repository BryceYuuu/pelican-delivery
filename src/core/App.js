import { trafficClearance } from '../world/SportsTraffic.js';
// 应用入口：装配渲染器、世界、主角、镜头、时间线、音频与界面，并提供可确定性跳转的播放控制。
// 阶段：gate（等待 BEGIN）→ intro（16 秒电影开场：远景 → 鹈鹕特写 → 绕到身后落到骑行机位）→ game（全景骑行，天色与场景随距离变化）。
import * as THREE from 'three';
import { Clock } from './Clock.js';
import { PostPipeline } from '../render/PostPipeline.js';
import { World } from '../world/World.js';
import { Hero, STEER } from '../actors/Hero.js';
import { CameraDirector } from '../camera/CameraDirector.js';
import { GameCamera, CAMERA_LABELS } from '../camera/GameCamera.js';
import { buildIntroTimeline } from '../camera/introTimeline.js';
import { INTRO_DURATION } from '../camera/introKeys.js';
import { stageLabel, HERO_X0 } from '../world/stages.js';
import { WORLD_PERIOD } from '../world/layout.js';
import { RoadObstacles } from '../world/RoadObstacles.js';
import { DeliveryGame } from '../game/DeliveryGame.js';
import { clamp, damp, lerp, smoothstep } from './math.js';

/** 开场骑行位置：右侧车道中心（镜头从海侧绕过来时，海侧路灯不会挡住主角）。
 *  开场全程直行、不换道；第一单由玩法层在开局直接取到（见 DeliveryGame 的 firstPickup）。 */
const INTRO_LATERAL = 0;
/** 进入游戏的转场时长（秒）：镜头落到骑行机位的这段时间里鹈鹕保持直行，不做自动转向 */
const HANDOFF = 1.25;

export const QUALITY = {
  high: { dpr: 2, samples: 4, taps: 24, shadow: 2048 },
  medium: { dpr: 1.5, samples: 4, taps: 16, shadow: 2048 },
  low: { dpr: 1, samples: 0, taps: 10, shadow: 1024 },
};

export class App {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.opts = opts;
    const quality = QUALITY[opts.quality] || QUALITY.high;
    this.quality = opts.showcase
      ? { ...quality, dpr: 1, samples: Math.min(2, quality.samples), environment: 128 }
      : quality;
    this.clock = new Clock();
    this.time = 0;          // 开场时间线时间（秒），开场结束之后继续增长
    this.playing = false;
    this.phase = 'gate';
    this.audio = null;      // AudioDirector（可选）
    // 键盘输入：left / right 由 ←/→ 或 A/D 驱动；jump 由 空格 / W / ↑ 触发（只记一次按键）；
    // hold 是截图与调试用的固定方向（-1 / 0 / +1）
    this.input = { left: false, right: false, jump: false, hold: 0 };
    this._anchor = new THREE.Vector3();
    this.onPhase = null;
    this.onFrame = null;
    this.onGame = null;   // 玩法事件回调（界面层订阅）
    this.stage = { name: '海边公路', sub: '破晓', index: 0 };
    this._last = 0;
    this._honkAt = -10; // 上一次鸣笛的时间（限制频率）
  }

  init() {
    const r = (this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    }));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping; // 色调映射在最终合成里做
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.info.autoReset = false;

    this.world = new World(r, this.quality);
    this.scene = this.world.scene;
    this.hero = new Hero(this.world.shared);
    this.scene.add(this.hero.group);
    this.obstacles = new RoadObstacles(this.world.shared, this.world.kit.kit);
    this.scene.add(this.obstacles.group);
    // 外卖玩法：取餐 / 送餐 / 积分（展示片里关闭）
    this.game = new DeliveryGame({
      scene: this.scene,
      hero: this.hero,
      obstacles: this.obstacles,
      onEvent: (event) => this._onGame(event),
    });
    // 展示片里关闭；截图 / 预算验证默认也不跑玩法（除非显式打开自动驾驶），避免干扰既有的逐帧脚本
    this.game.enabled = !this.opts.showcase && (!this.opts.capture || !!this.opts.auto);
    if (this.opts.auto) this.game.autopilot = true;

    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 9000);
    this.director = new CameraDirector(this.camera);
    this.gameCam = new GameCamera();
    if (this.opts.cam) this.gameCam.setMode(this.opts.cam);

    this.post = new PostPipeline(r, this.quality);
    // slow：撞上障碍物后的减速程度（1 = 刚撞上，随时间衰减到 0）
    // timeScale / speed 的初值就是巡航状态：开场前 11 秒匀速骑行，11.2–13.1s 子弹时间，13s 起提速（都由开场时间线驱动）
    this.fx = { timeScale: 1, speed: 8, flat: 0, pop: 0, popB: 0, flare: 0, slow: 0 };
    this.popOriginX = HERO_X0; // 沙盘弹出波纹的起点（开场期间跟随鹈鹕）
    this.timeline = buildIntroTimeline({ fx: this.fx, post: this.post });

    this.resize();
    addEventListener('resize', () => this.resize());
    if (typeof this.opts.steer === 'number') this.input.hold = this.opts.steer;
    this._bindInput();

    window.__pelican = {
      ready: false,
      seek: (t) => this.seek(t),
      play: () => this.play(),
      pause: () => (this.playing = false),
      begin: () => this.begin(),
      skip: () => this.skip(),
      replay: () => this.replay(),
      camera: (mode) => this.setCamera(mode),
      restart: () => this.restart(),
      game: this.game,
      stats: () => this.stats(),
      input: this.input,
      app: this,
    };

    if (this.opts.capture) {
      this._setPhase('intro');
      this.seek(this.opts.seek ?? 0);
    } else if (this.opts.autostart) {
      this.begin({ audio: false });
    } else {
      this.seek(0); // 黑场，等待用户点击 BEGIN
    }
    window.__pelican.ready = true;
  }

  _setPhase(p) {
    if (this.phase === p) return;
    this.phase = p;
    if (this.onPhase) this.onPhase(p);
  }

  _reset() {
    this.time = 0;
    this.clock.reset();
    // 开场在右侧车道直行（镜头从海侧绕过来时不会被海侧路灯挡住），全程不换道
    this.hero.reset(INTRO_LATERAL);
    this.obstacles.reset();
    if (this.game) this.game.reset();
    this.fx.slow = 0;
    this._honkAt = -10;
    this.input.jump = false;
    this.timeline.time(0);
    this.gameCam.reset();
    this.director.shake = 0;
    this.post.hasPrev = false;
  }

  /** 用户点击 BEGIN：启动音频并从头播放开场 */
  begin({ audio = true } = {}) {
    if (this.phase !== 'gate') return;
    this._reset();
    this._setPhase('intro');
    if (audio && this.audio) {
      this.audio.start().then(() => {
        this.audio.cue('begin');
        this._syncCozyAudio(); // 音频图建好后再同步一次治愈 / 看风景的柔和程度
      });
    }
    this.play();
  }

  /** 跳过开场，直接进入第一人称骑行 */
  skip() {
    if (this.phase !== 'intro') return;
    // 先给音频发提示：seek 会一口气重放整段时间线，提示音先把开场事件标记为已触发
    if (this.audio) this.audio.cue('skip');
    this.seek(INTRO_DURATION);
    this._setPhase('game');
    this.play();
  }

  /** 重播开场 */
  replay() {
    if (this.phase === 'gate') return;
    this._reset();
    this._setPhase('intro');
    if (this.audio) this.audio.cue('replay');
    this.play();
  }

  /** 游戏结束后再来一单：跳过开场，直接回到骑行阶段 */
  restart() {
    if (this.phase === 'gate') return;
    if (this.audio) this.audio.cue('skip');
    this.seek(INTRO_DURATION, 1 / 30);
    this._setPhase('game');
    this.play();
  }

  /** 玩法事件：转发给音频与界面 */
  _onGame(event) {
    if (this.audio) this.audio.cue(event.type, event);
    if (this.onGame) this.onGame(event);
  }

  toggleMute() {
    return this.audio ? this.audio.toggleMute() : false;
  }

  /** 看风景模式（隐藏界面）：不显示路上的标记、不计失误，鹈鹕自己靠向下一站的车道并让开障碍 */
  setScenery(on) {
    this.scenery = !!on;
    this.game.relaxed = this.scenery;
    this.game.markersVisible = !this.scenery;
    this._syncCozyAudio();
  }

  /** 治愈 / 看风景模式下音乐更柔和（音频模块提供 setCozy 时才调用） */
  _syncCozyAudio() {
    if (this.audio && this.audio.setCozy) this.audio.setCozy(!!(this.game.cozy || this.game.relaxed));
  }

  /** 治愈模式开关：不计失误、不扣血、不会结束；玩家松手时鹈鹕自己靠向下一站的车道 */
  toggleCozy() {
    const on = !this.game.cozy;
    this.game.cozy = on;
    this.game.assist = on;
    this._syncCozyAudio();
    return on;
  }

  /** 切换骑行镜头预设（全景骑行 / 第一人称 / 追尾） */
  cycleCamera() {
    return CAMERA_LABELS[this.gameCam.cycle()];
  }

  /** 当前骑行镜头的名称（界面上的按钮文字） */
  cameraLabel() {
    return CAMERA_LABELS[this.gameCam.mode] || CAMERA_LABELS.rider;
  }

  setCamera(mode) {
    this.gameCam.setMode(mode);
    return CAMERA_LABELS[mode];
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, this.quality.dpr) * (this._dprScale || 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    const pw = Math.max(2, Math.round(w * dpr));
    const ph = Math.max(2, Math.round(h * dpr));
    this.post.setSize(pw, ph);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post.hasPrev = false;
  }

  play() {
    this.playing = true;
    this._last = performance.now();
    if (!this._raf) {
      const loop = (now) => {
        this._raf = requestAnimationFrame(loop);
        const raw = Math.max(0, (now - this._last) / 1000);
        const dt = Math.min(0.05, raw);
        this._last = Math.max(this._last, now);
        if (!this.playing) return;
        this.step(dt);
        this.render(dt);
        this._adaptQuality(raw);
      };
      this._raf = requestAnimationFrame(loop);
    }
  }

  /** 自适应分辨率：帧时间持续偏高时逐级降低渲染分辨率（只降不升，避免来回抖动） */
  _adaptQuality(rawDt) {
    if (this.opts.capture || this._adaptDone) return;
    this._adaptN = (this._adaptN || 0) + 1;
    if (this._adaptN < 30) return; // 跳过预热帧（着色器编译、贴图上传）
    this._adaptAcc = (this._adaptAcc || 0) + rawDt;
    this._adaptFrames = (this._adaptFrames || 0) + 1;
    if (this._adaptFrames < 45) return;
    const avg = this._adaptAcc / this._adaptFrames;
    this._adaptAcc = 0;
    this._adaptFrames = 0;
    if (avg > 0.03 && (this._dprScale || 1) > 0.7) {
      this._dprScale = (this._dprScale || 1) * 0.8;
      this.resize();
    } else if (avg < 0.014) {
      this._adaptDone = true;
    }
  }

  /** 键盘操控：←/→ 或 A/D 控制鹈鹕横移；空格 / W / ↑ 起跳（都只在游戏阶段生效） */
  _bindInput() {
    const JUMP_KEYS = new Set(['Space', 'KeyW', 'ArrowUp']);
    const set = (code, down) => {
      if (code === 'ArrowLeft' || code === 'KeyA') this.input.left = down;
      else if (code === 'ArrowRight' || code === 'KeyD') this.input.right = down;
      else return false;
      return true;
    };
    addEventListener('keydown', (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (JUMP_KEYS.has(e.code)) {
        e.preventDefault(); // 空格 / 方向键不要滚动页面
        if (this.phase === 'game') this.input.jump = true;
        return;
      }
      if (set(e.code, true)) e.preventDefault(); // 方向键不要滚动页面
    });
    addEventListener('keyup', (e) => set(e.code, false));
    addEventListener('blur', () => {
      this.input.left = false;
      this.input.right = false;
      this.input.jump = false;
    });
  }

  /** 当前横移方向：-1 海侧（左）、+1 靠山侧（右）、0 不动 */
  _steer() {
    if (this.opts.showcase) return 0; // 展示片不受键盘影响
    if (this.input.hold) return this.input.hold;
    return (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
  }

  /** 推进一帧（不渲染） */
  step(dt) {
    this.time += dt;
    const t = Math.min(this.time, INTRO_DURATION);
    const game = this.time >= INTRO_DURATION;
    this.timeline.time(t);
    this.director.flat = this.fx.flat;
    this.clock.timeScale = game ? 1 : this.fx.timeScale;
    this.clock.tick(dt);

    // 游戏阶段：每隔一段时间冲刺一下（镜头速度变焦与身体前倾的来源）；撞上障碍物会短暂减速
    const play = !!this.game && this.game.enabled;
    const over = play && this.game.over;
    if (game) {
      const gt = this.time - INTRO_DURATION;
      const surge = Math.max(0, Math.sin(gt * 0.42 - 0.6)) ** 3;
      this.fx.slow = Math.max(0, this.fx.slow - 1.5 * dt);
      // 游戏结束后缓缓刹停
      this.fx.speed = over ? damp(this.fx.speed, 0, 2.4, dt) : (8 + 2.1 * surge) * (1 - 0.45 * this.fx.slow);
      // 开场拖影平缓过渡到骑行强度，冲刺时稍微加强。
      const pp = this.post.params;
      const settle = smoothstep(0, 2, gt);
      pp.motion = 0.42 + (0.18 + 0.12 * surge - 0.42) * settle;
      pp.maxBlur = 21 + 7 * settle;
    }
    const prevSpeed = this.hero.speed;
    this.hero.speed = this.fx.speed;
    const accel = dt > 0 ? clamp((this.fx.speed - prevSpeed) / dt, -3.4, 3.4) : 0;
    this.hero.accel = damp(this.hero.accel, accel, 5.0, dt);
    const previousX = this.hero.x;
    const secondaryMotion = lerp(0.45, 1, smoothstep(INTRO_DURATION - 1, INTRO_DURATION + 2, this.time));
    // 起跳：只有真的离地才出声（空中再按不会二段跳）
    if (game && !over && this.input.jump && this.hero.jump() && this.audio) this.audio.cue('jump');
    this.input.jump = false;
    const input = this._steer();
    // 自动驾驶 / 治愈辅助：玩家没按方向键时，鹈鹕自己靠向下一站的车道并让开障碍
    const assisted = play && !over && (this.game.autopilot || ((this.game.cozy || this.game.relaxed) && this.game.assist && !input));
    // 开场与进入游戏的转场里鹈鹕一直直行；转场结束之后才交给自动驾驶 / 治愈辅助
    const settling = this.time - INTRO_DURATION < HANDOFF;
    const steer = !game || over || (assisted && settling) ? 0 : assisted ? this.game.steer : input;
    const nextAbsX = HERO_X0 + this.hero.travel + this.hero.speed * this.clock.dtSim;
    const clearance = game && !this.opts.showcase ? trafficClearance(nextAbsX, STEER.limit) : null;
    this.hero.update(this.clock.dtSim, this.clock.sim, this.clock.timeScale, secondaryMotion, steer, clearance);
    if (!game) this.popOriginX = this.hero.x; // 弹出波纹始终以鹈鹕为中心
    if (game && this.hero.justLanded && this.audio) this.audio.cue('land');
    if (this.hero.x < previousX - WORLD_PERIOD / 2) this.post.hasPrev = false;

    // 路面障碍物：跟随沙盘弹出波纹出现；只有游戏阶段才判定碰撞
    this.obstacles.update({
      heroX: this.hero.x,
      absX: HERO_X0 + this.hero.travel,
      speed: this.hero.speed,
      pop: this.fx.pop,
      originX: this.popOriginX,
      show: !this.opts.showcase,
      time: this.clock.sim,
    });
    if (game && !over) {
      const hit = this.obstacles.collide(this.hero.x, this.hero.z, this.hero.jumpY);
      if (hit) {
        // 治愈模式：撞到只是轻轻晃一下，不怎么减速
        const soft = play && (this.game.cozy || this.game.relaxed);
        this.hero.hit(soft ? 0.6 : 1);
        this.fx.slow = soft ? 0.4 : 1;
        this.director.addShake(soft ? 0.22 : 0.55);
        if (play) this.game.hit(hit);
      }
    }
    // 鹈鹕骑进汽车车道、前方有车靠近时，车子友好地轻鸣一声（只是提醒，不扣分）
    if (game && play && !over && this.audio && this.time - this._honkAt > 1.2) {
      const car = this.obstacles.approachingCar(this.hero.x, this.hero.z);
      if (car) {
        this._honkAt = this.time;
        this.audio.cue('honk', { gain: this.game.cozy || this.game.relaxed ? 0.7 : 1, side: car.side, distance: Math.max(0, car.dx) });
      }
    }
    if (game && play) {
      this.game.update({
        absX: HERO_X0 + this.hero.travel,
        heroX: this.hero.x,
        heroZ: this.hero.z,
        dt: this.clock.dtSim,
        sim: this.clock.sim,
        pop: this.fx.pop,
        originX: this.popOriginX,
      });
    }

    this.director.setTime(t);
    if (game) {
      const current = this.director.state;
      // 玩法层驱动的镜头钩子：取餐 / 送餐瞬间轻轻推近，结束后缓缓升高拉远
      this.gameCam.focus = play ? this.game.focus : 0;
      this.gameCam.pullBack = damp(this.gameCam.pullBack, over ? 1 : 0, 1.6, dt);
      const ride = this.gameCam.update(this.hero, this.clock.dtSim, clamp(this.hero.speed / 12));
      const blend = smoothstep(0, 1.25, this.time - INTRO_DURATION);
      for (const key of Object.keys(ride)) current[key] = lerp(current[key], ride[key], blend);
    }
    // 开场走稳定的轨道，在骑行接管后再缓缓恢复轻微的呼吸感。
    this.director.handheld = 0.1 * smoothstep(INTRO_DURATION, INTRO_DURATION + 1.25, this.time);
    // 镜头锚点：跳跃时只跟随一部分高度（第一人称完全跟随），第三人称下才看得出鹈鹕离地
    const lift = this.gameCam.mode === 'eye' ? 1 : 0.35;
    this._anchor.set(this.hero.position.x, this.hero.position.y - this.hero.jumpY * (1 - lift), this.hero.position.z);
    this.director.apply(this._anchor, this.clock.real, dt);

    const pal = this.world.update({
      camera: this.camera,
      hero: this.hero,
      travel: this.hero.travel,
      flat: this.fx.flat,
      time: this.clock.sim,
      dt: this.clock.dtSim,
      pop: this.fx.pop,
      popB: this.fx.popB,
      popOriginX: this.popOriginX,
      rideTime: this.time,
    });
    this.stage = stageLabel(pal);
    // 音乐随 Stage 变化（音频模块提供 setStage 时才调用）
    if (this.audio && this.audio.setStage) {
      this.audio.setStage({ id: pal.id, index: pal.index, next: pal.next, blend: pal.blend, night: pal.night, rain: pal.rain });
    }

    // 后期：曝光 / 调色 / 辉光 / 雨丝由 Stage 调色板驱动，光晕强度再乘以时间线的镜头光晕
    const p = this.post.params;
    p.exposure = pal.exposure;
    p.saturation = pal.saturation;
    p.contrast = pal.contrast;
    p.shadowTint.copy(pal.shadowTint);
    p.highlightTint.copy(pal.highlightTint);
    p.bloom = pal.bloom;
    p.bloomThreshold = pal.bloomThreshold;
    p.flare = this.fx.flare * pal.flare;
    p.rain = pal.rain;
    const sceneDepth = smoothstep(INTRO_DURATION - 0.2, INTRO_DURATION + 3.4, this.time);
    const palettePhase = pal.index + pal.q - Math.floor(pal.q);
    const valley = Math.exp(-4.2 * (palettePhase - 4) ** 2);
    p.aerial = sceneDepth * (0.22 + 0.13 * valley + 0.12 * pal.rain);
    p.airColor.copy(pal.haze).lerp(pal.sun, (valley * 0.23) * (1 - pal.night));

    this.post.params.focus = this.director.focusDistance;
    this.post.updateCamera(this.camera);
    if (game) this._setPhase('game');

    if (this.audio) {
      this.audio.update({
        time: t,
        simTime: this.clock.sim,
        dt,
        speed: this.hero.speed,
        speed01: clamp(this.hero.speed / 12),
        timeScale: this.clock.timeScale,
        camDist: this.director.focusDistance,
        camHeight: this.camera.position.y,
        flat: this.fx.flat,
        introActive: this.phase === 'intro',
        cozy: !!(this.game && this.game.cozy),
      });
    }
  }

  render(dt) {
    this.renderer.info.reset();
    this.post.render(this.scene, this.camera, this.clock.real, dt, {
      sunDir: this.world.shared.uSunDir.value,
    });
    if (this.onFrame) this.onFrame();
  }

  /** 确定性跳转：从 0 重新模拟到 t，再渲染一帧（截图验证用） */
  seek(t, step = 1 / 60) {
    this.playing = false;
    this._reset();
    const target = Math.max(0, t);
    const dt = step;
    while (this.time + dt < target - 1e-9) this.step(dt);
    const rest = Math.max(0, target - this.time);
    this.step(rest);
    this.render(rest);
  }

  stats() {
    const i = this.renderer.info;
    return {
      calls: i.render.calls,
      triangles: i.render.triangles,
      geometries: i.memory.geometries,
      textures: i.memory.textures,
      programs: i.programs?.length ?? 0,
      time: this.time,
      phase: this.phase,
      heroX: this.hero.x,
      travel: this.hero.travel,
      stage: this.stage,
      q: this.world.palette.q,
      camera: this.camera.position.toArray().map((v) => +v.toFixed(2)),
      camMode: this.gameCam.mode,
    };
  }
}
