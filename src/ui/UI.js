// 界面层：BEGIN 入口、片头标题、电影遮幅收放、HUD（分数 / 生命 / 车篮 / 连击 / 下一站小票 / Stage 胶囊）、
// 飘字、结算面板、控制条与轻提示。
// 视觉状态全部由 app.time 与 app.phase 推导（而不是独立计时器），所以确定性跳转时同样正确；
// 玩法数值来自 app.game（DeliveryGame），每帧同步。
import gsap from 'gsap';
import * as THREE from 'three';
import { dishSVG } from '../game/menuArt.js';
import { ICONS } from './icons.js';
import { FOOD_LABEL } from '../world/kit/deliveryLayout.js';
import { RULES } from '../game/DeliveryGame.js';
import { INTRO_DURATION } from '../camera/introKeys.js';
import { STAGE_COUNT } from '../world/stages.js';

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 结束原因：语气尽量温和（治愈系） */
const OVER_REASON = {
  hearts: '小磕碰有点多，先歇口气',
  streak: '连着错过几单，慢慢来',
  penalty: '今天扣分有点多，先收工',
};

const HTML = `
<div class="cut" data-el="cut"></div>

<div class="gate" data-el="gate">
  <div class="gate-inner">
    <div class="mark"><span class="mark-a">PELican</span><span class="mark-b">Delivery</span></div>
    <div class="mark-sub">鹈鹕外卖 · CINEMATIC DEMO</div>
    <button class="begin" type="button" data-act="begin">
      <span class="begin-icon">${ICONS.play}</span>
      <span class="begin-label">BEGIN</span>
      <span class="begin-ring"></span>
    </button>
    <div class="gate-keys">
      <span class="gkey"><b>A / D</b>换道</span>
      <span class="gkey"><b>SPACE</b>跳跃</span>
      <span class="gkey"><b>C</b>治愈模式</span>
      <span class="gkey"><b>H</b>隐藏界面</span>
    </div>
    <div class="gate-hint">CLICK TO START · SOUND ON</div>
  </div>
</div>

<div class="title" data-el="title">
  <div class="title-mark"><span class="mark-a">PELican</span><span class="mark-b">Delivery</span></div>
  <div class="title-rule"></div>
  <div class="title-sub">鹈鹕外卖</div>
</div>

<div class="hud" data-el="hud">
  <div class="card card-score">
    <div class="card-head"><span class="card-label">SCORE</span><span class="card-tag" data-el="cozyTag">治愈模式</span></div>
    <div class="card-value" data-el="score">000000</div>
    <div class="hud-hearts" data-el="hearts"></div>
  </div>
  <div class="card card-order">
    <div class="card-head"><span class="card-label">ORDERS</span></div>
    <div class="card-value" data-el="order">00</div>
    <div class="hud-basket" data-el="basket"></div>
  </div>
  <div class="hud-combo" data-el="combo"><span class="combo-label">COMBO</span><span class="combo-n">×2</span></div>
  <div class="ticket hud-next" data-el="next">
    <span class="ticket-arrow" data-el="nextArrow"></span>
    <span class="ticket-icon" data-el="nextIcon"></span>
    <span class="ticket-main"><b data-el="nextText"></b><i data-el="nextSub"></i></span>
    <span class="ticket-dist" data-el="nextDist"></span>
  </div>
  <div class="stage hud-stage" data-el="stage">
    <span class="stage-no" data-el="stageNo">STAGE 01</span><span class="stage-dot"></span>
    <span class="stage-name" data-el="stageName">海边公路</span><span class="stage-sub" data-el="stageSub">破晓</span>
    <span class="stage-dots" data-el="stageDots"></span>
  </div>
</div>

<div class="banner" data-el="banner"><span class="banner-no" data-el="bannerNo"></span><b class="banner-name" data-el="bannerName"></b><span class="banner-rule"></span><i class="banner-sub" data-el="bannerSub"></i></div>
<div class="floats" data-el="floats"></div>
<div class="flash" data-el="flash"></div>
<div class="toast" data-el="toast"></div>

<div class="over" data-el="over">
  <div class="over-card">
    <div class="over-title">SHIFT OVER · 今日收工</div>
    <div class="over-score" data-el="overScore">000000</div>
    <div class="over-reason" data-el="overReason"></div>
    <div class="over-stats">
      <div class="over-stat"><b data-el="overDelivered">0</b><span>DELIVERED</span></div>
      <div class="over-stat"><b data-el="overCombo">×0</b><span>BEST COMBO</span></div>
      <div class="over-stat"><b data-el="overDistance">0 m</b><span>DISTANCE</span></div>
    </div>
    <button class="begin over-retry" type="button" data-act="retry">
      <span class="begin-icon">${ICONS.play}</span>
      <span class="begin-label">再来一单</span>
    </button>
    <div class="over-hint">R / ENTER · 也可以按 C 打开治愈模式</div>
  </div>
</div>

<div class="controls" data-el="controls">
  <div class="chip chip-hint" data-el="steerHint">STEER<span class="chip-key">A / D · ← →</span></div>
  <div class="chip chip-hint" data-el="jumpHint">JUMP<span class="chip-key">SPACE / W / ↑</span></div>
  <button class="chip" type="button" data-act="skip">SKIP<span class="chip-key">SPACE</span></button>
  <button class="chip" type="button" data-act="replay">REPLAY<span class="chip-key">R</span></button>
  <button class="chip" type="button" data-act="view"><span data-el="viewLabel">骑手视角</span><span class="chip-key">V</span></button>
  <button class="chip" type="button" data-act="sound"><span class="chip-ico" data-el="soundIco">${ICONS.soundOn}</span><span data-el="soundLabel">SOUND</span><span class="chip-key">M</span></button>
  <button class="chip chip-toggle" type="button" data-act="cozy" data-el="cozyChip"><span>治愈</span><span class="chip-key">C</span></button>
  <button class="chip chip-toggle" type="button" data-act="hud" data-el="hudChip"><span>界面</span><span class="chip-key">H</span></button>
</div>
`;

export class UI {
  constructor(root, app) {
    this.root = root;
    this.app = app;
    root.innerHTML = HTML;
    this.el = {};
    for (const n of root.querySelectorAll('[data-el]')) this.el[n.dataset.el] = n;
    this.bars = [...document.querySelectorAll('.bar')];
    this.capture = !!app.opts.capture;
    this.hudHidden = false;
    this._state = {};
    this._v = new THREE.Vector3();
    this.el.viewLabel.textContent = app.cameraLabel();
    this.el.stageDots.innerHTML = '<i></i>'.repeat(STAGE_COUNT);
    this._dots = [...this.el.stageDots.children];
    this._bind();
    app.onPhase = (p) => this._onPhase(p);
    app.onFrame = () => this._onFrame();
    app.onGame = (e) => this._onGame(e);
    this._onPhase(app.phase);
    if (this.capture) this.el.gate.style.display = 'none';
    else if (app.phase === 'gate') this._introGate();
    else this.el.gate.style.display = 'none'; // ?autostart=1：应用已直接开始，标题页不再显示
  }

  _bind() {
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      this._act(b.dataset.act);
    });
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (this.app.phase === 'gate') {
        if (k === ' ' || k === 'enter') {
          e.preventDefault();
          this._act('begin');
        }
        return;
      }
      if (k === 'c') {
        this._act('cozy');
        return;
      }
      if (k === 'h' && this.app.phase === 'game') {
        this._act('hud');
        return;
      }
      // 游戏结束后：R / 回车 / 空格 = 再来一单
      const g = this.app.game;
      if (g && g.enabled && g.over) {
        if (k === 'r' || k === 'enter' || k === ' ') {
          e.preventDefault();
          this._act('retry');
        }
        return;
      }
      // 空格：开场阶段是跳过；游戏阶段交给 App 做起跳（这里不能再触发黑场过渡）
      if (k === ' ') {
        if (this.app.phase === 'intro') {
          e.preventDefault();
          this._act('skip');
        }
      } else if (k === 'r') this._act('replay');
      else if (k === 'm') this._act('sound');
      else if (k === 'v') this._act('view');
    });
  }

  _act(name) {
    const app = this.app;
    if (name === 'begin' && app.phase === 'gate') {
      app.begin();
      gsap.to(this.el.gate, { opacity: 0, duration: 0.9, ease: 'power2.inOut', onComplete: () => (this.el.gate.style.display = 'none') });
    } else if (name === 'skip') {
      this._cut(() => app.skip());
    } else if (name === 'replay') {
      this._cut(() => app.replay());
    } else if (name === 'retry') {
      this._cut(() => app.restart());
    } else if (name === 'view') {
      this.el.viewLabel.textContent = app.cycleCamera();
    } else if (name === 'sound') {
      const muted = app.toggleMute();
      this.el.soundIco.innerHTML = muted ? ICONS.soundOff : ICONS.soundOn;
      this.el.soundLabel.textContent = muted ? 'MUTED' : 'SOUND';
    } else if (name === 'cozy') {
      this._setCozy(app.toggleCozy());
    } else if (name === 'hud') {
      this._toggleHud();
    }
  }

  /** 跳转时用一层极短的黑场过渡（用户主动操作，不属于开场流程本身） */
  _cut(fn) {
    if (this._cutting) return;
    this._cutting = true;
    gsap.to(this.el.cut, {
      opacity: 1,
      duration: 0.22,
      ease: 'power2.in',
      onComplete: () => {
        fn();
        gsap.to(this.el.cut, { opacity: 0, duration: 0.55, ease: 'power2.out', onComplete: () => (this._cutting = false) });
      },
    });
  }

  _introGate() {
    const g = this.el.gate;
    gsap.fromTo(g.querySelector('.mark'), { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 1.1, ease: 'power3.out' });
    gsap.fromTo(g.querySelector('.mark-sub'), { opacity: 0 }, { opacity: 1, duration: 0.9, delay: 0.35, ease: 'power2.out' });
    gsap.fromTo(g.querySelector('.begin'), { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.8, delay: 0.7, ease: 'power3.out' });
    gsap.fromTo(g.querySelector('.gate-keys'), { opacity: 0 }, { opacity: 1, duration: 0.8, delay: 0.95, ease: 'power2.out' });
    gsap.fromTo(g.querySelector('.gate-hint'), { opacity: 0 }, { opacity: 1, duration: 0.8, delay: 1.15, ease: 'power2.out' });
  }

  _onPhase(phase) {
    this.root.dataset.phase = phase;
  }

  /** 治愈模式开关的界面反馈 */
  _setCozy(on) {
    this.root.classList.toggle('is-cozy', on);
    this.el.cozyChip.classList.toggle('is-on', on);
    this._toast(on ? '治愈模式 · 不计失误，慢慢骑' : '常规模式 · 失误会扣分');
  }

  /** 隐藏 / 显示界面（看风景） */
  _toggleHud() {
    this.hudHidden = !this.hudHidden;
    this.root.classList.toggle('is-bare', this.hudHidden);
    this.el.hudChip.classList.toggle('is-on', this.hudHidden);
    if (this.app.setScenery) this.app.setScenery(this.hudHidden); // 看风景：隐藏标记、鹈鹕自己骑、不计失误
    if (this.hudHidden) this._toast('界面已隐藏 · 按 H 恢复');
  }

  _toast(text) {
    const el = this.el.toast;
    el.textContent = text;
    gsap.killTweensOf(el);
    gsap.fromTo(el, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' });
    gsap.to(el, { opacity: 0, duration: 0.6, delay: 1.9, ease: 'power2.in' });
  }

  /** 立即同步一次界面状态（初始化 / 确定性跳转后调用） */
  refresh() {
    this.el.floats.innerHTML = '';
    this._state = {};
    this._score = undefined;
    this._onFrame();
  }

  /** 每帧：把时间线状态与玩法数值映射到界面 */
  _onFrame() {
    const app = this.app;
    const t = app.time;
    const s = this._state;
    const set = (key, el, prop, v) => {
      if (s[key] !== v) {
        s[key] = v;
        el.style[prop] = v;
      }
    };

    // 片头标题：远景阶段浮现，镜头推近之前淡出，把画面还给风景
    const ta = app.phase === 'gate' ? 0 : smooth(0.4, 1.4, t) * (1 - smooth(4.4, 5.4, t));
    set('titleO', this.el.title, 'opacity', ta.toFixed(3));
    set('titleT', this.el.title, 'transform', `translate(-50%, ${((1 - ta) * 8).toFixed(2)}px)`);

    // 电影遮幅：镜头落到骑行机位时收起（开场共 INTRO_DURATION 秒）
    const barH = (11.5 * (1 - smooth(INTRO_DURATION - 1.8, INTRO_DURATION - 0.6, t))).toFixed(3) + '%';
    if (s.bar !== barH) {
      s.bar = barH;
      this.bars[0].style.height = barH;
      this.bars[1].style.height = barH;
    }

    // HUD
    const ha = app.phase === 'gate' ? 0 : smooth(INTRO_DURATION - 0.1, INTRO_DURATION + 0.6, t);
    set('hudO', this.el.hud, 'opacity', ha.toFixed(3));
    set('hudT', this.el.hud, 'transform', `translateY(${((1 - ha) * -6).toFixed(2)}px)`);
    const sa = app.phase === 'gate' ? 0 : smooth(INTRO_DURATION + 0.4, INTRO_DURATION + 1.2, t) * (1 - 0.3 * smooth(INTRO_DURATION + 5, INTRO_DURATION + 6.5, t));
    set('stageO', this.el.stage, 'opacity', sa.toFixed(3));

    // 控制条
    const intro = app.phase === 'intro';
    const game = app.phase === 'game';
    const showCtl = !this.capture && app.phase !== 'gate';
    set('ctlO', this.el.controls, 'opacity', showCtl ? '1' : '0');
    set('ctlP', this.el.controls, 'pointerEvents', showCtl ? 'auto' : 'none');
    const chip = (key, el, on, clickable = true) => {
      set(key + 'O', el, 'opacity', on ? '1' : '0');
      set(key + 'P', el, 'pointerEvents', on && clickable ? 'auto' : 'none');
    };
    chip('skip', this.root.querySelector('[data-act="skip"]'), intro && t > 0.5);
    chip('rep', this.root.querySelector('[data-act="replay"]'), game);
    chip('view', this.root.querySelector('[data-act="view"]'), game);
    chip('sound', this.root.querySelector('[data-act="sound"]'), showCtl);
    chip('cozy', this.el.cozyChip, game);
    chip('hud', this.el.hudChip, game);
    // 操作提示：开局十几秒后淡出，不长期占着画面
    chip('steer', this.el.steerHint, game && t < INTRO_DURATION + 12, false);
    chip('jump', this.el.jumpHint, game && t < INTRO_DURATION + 12, false);

    // 当前 Stage（天色 / 场景）
    const st = app.stage;
    if (st && s.stageKey !== st.index + st.name) {
      // 进入新场景：实时播放时给一段居中的地点字幕（截图 / 跳转模式下不触发）
      const changed = s.stageIndex !== undefined && s.stageIndex !== st.index;
      s.stageKey = st.index + st.name;
      s.stageIndex = st.index;
      this.el.stageNo.textContent = 'STAGE ' + String(st.index + 1).padStart(2, '0');
      this.el.stageName.textContent = st.name;
      this.el.stageSub.textContent = st.sub;
      this._dots.forEach((d, i) => {
        d.classList.toggle('is-on', i === st.index);
        d.classList.toggle('is-done', i < st.index);
      });
      if (changed && app.playing && game && !this.hudHidden) this._banner(st);
    }

    // 玩法数值
    const g = app.game;
    if (!g || !g.enabled) return;
    const cozy = !!g.cozy;
    if (s.cozy !== cozy) {
      s.cozy = cozy;
      this.root.classList.toggle('is-cozy', cozy);
      this.el.cozyChip.classList.toggle('is-on', cozy);
    }
    // 分数：实时播放时滚动逼近，暂停 / 跳转时直接对齐
    if (!app.playing || this._score === undefined || Math.abs(g.score - this._score) < 1) this._score = g.score;
    else this._score += (g.score - this._score) * 0.16;
    const scoreText = String(Math.max(0, Math.round(this._score))).padStart(6, '0');
    if (s.scoreText !== scoreText) {
      s.scoreText = scoreText;
      this.el.score.textContent = scoreText;
    }
    const orderText = String(g.delivered).padStart(2, '0');
    if (s.orderText !== orderText) {
      s.orderText = orderText;
      this.el.order.textContent = orderText;
    }
    const heartsKey = g.hearts + '/' + RULES.maxHearts;
    if (s.hearts !== heartsKey) {
      const gained = s.hearts !== undefined && g.hearts > Number(String(s.hearts).split('/')[0]);
      s.hearts = heartsKey;
      this._renderHearts(g.hearts, gained);
    }
    const basketKey = g.basket.join(',');
    if (s.basket !== basketKey) {
      s.basket = basketKey;
      this._renderBasket(g.basket);
    }
    this.setCombo(g.combo);
    const hint = g.over ? null : g.hint;
    const hintKey = hint ? hint.type + ':' + hint.food : '';
    if (s.hint !== hintKey) {
      s.hint = hintKey;
      this._renderHint(hint);
    }
    if (hint) {
      const aligned = !!hint.aligned;
      if (s.hintAligned !== aligned) {
        s.hintAligned = aligned;
        const pickup = hint.type === 'pickup';
        this.el.next.classList.toggle('is-aligned', aligned);
        this.el.nextArrow.innerHTML = aligned ? ICONS.check : pickup ? ICONS.arrowLeft : ICONS.arrowRight;
        this.el.nextText.textContent = aligned ? '已对齐 · 骑进方框' : pickup ? '靠左 · 骑进方框' : '靠右 · 骑进方框';
      }
      const dist = Math.round(hint.distance / 5) * 5;
      const distText = dist <= 0 ? '就在这里' : dist + ' m';
      if (s.hintDist !== distText) {
        s.hintDist = distText;
        this.el.nextDist.textContent = distText;
      }
    }
    if (s.over !== g.over) {
      s.over = g.over;
      this._renderOver(g);
    }
  }

  /** Stage 切换横幅：地名 + 时段，像风景片的地点字幕 */
  _banner(st) {
    this.el.bannerNo.textContent = 'STAGE ' + String(st.index + 1).padStart(2, '0');
    this.el.bannerName.textContent = st.name;
    this.el.bannerSub.textContent = st.sub;
    const el = this.el.banner;
    gsap.killTweensOf(el);
    gsap.fromTo(el, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out' });
    gsap.to(el, { opacity: 0, y: -8, duration: 0.9, delay: 2.4, ease: 'power2.in' });
  }

  _renderHearts(n, gained = false) {
    let html = '';
    for (let i = 0; i < RULES.maxHearts; i++) {
      html += '<span class="heart' + (i < n ? ' is-on' : '') + (gained && i === n - 1 ? ' heal' : '') + '">' + ICONS.heart + '</span>';
    }
    this.el.hearts.innerHTML = html;
  }

  _renderBasket(list) {
    let html = '';
    for (let i = 0; i < 4; i++) {
      const food = list[i];
      html += '<span class="basket-slot' + (food ? ' is-on' : '') + '">' + (food ? dishSVG(food) : '') + '</span>';
    }
    this.el.basket.innerHTML = html;
  }

  _renderHint(hint) {
    const el = this.el.next;
    if (!hint) {
      el.classList.remove('is-on');
      return;
    }
    this.el.nextIcon.innerHTML = dishSVG(hint.food);
    this.el.nextSub.textContent = FOOD_LABEL[hint.food] || '';
    el.classList.toggle('is-deliver', hint.type !== 'pickup');
    el.classList.add('is-on');
    // 文本 / 箭头 / 距离由每帧的状态同步接管
    this._state.hintAligned = undefined;
    this._state.hintDist = undefined;
  }

  _renderOver(g) {
    this.el.over.classList.toggle('is-on', g.over);
    if (!g.over) return;
    this.el.overReason.textContent = OVER_REASON[g.overReason] || '';
    this.el.overScore.textContent = String(g.score).padStart(6, '0');
    this.el.overDelivered.textContent = String(g.delivered);
    this.el.overCombo.textContent = '×' + g.bestCombo;
    this.el.overDistance.textContent = Math.round(g.distance) + ' m';
  }

  /** 玩法事件：飘字、红闪、心形抖动 */
  _onGame(e) {
    if (e.type === 'pickup') this._float(e.world, '+' + e.points, 'teal');
    else if (e.type === 'deliver') {
      this._float(e.world, '+' + e.points, 'gold');
      if (e.healed) this._float(e.world, '生命 +1', 'heal', 30);
    } else if (e.type === 'miss') this._float(e.world, e.grace ? '错过' : '-' + e.penalty, e.grace ? 'dim' : 'bad');
    else if (e.type === 'hit') {
      if (e.cozy) {
        this._float(e.world, '小磕碰', 'dim');
        return;
      }
      this._float(e.world, '-' + e.penalty, 'bad');
      this._pulse(this.el.hearts, 'hit');
      gsap.fromTo(this.el.flash, { opacity: 0.6 }, { opacity: 0, duration: 0.55, ease: 'power2.out', overwrite: true });
    } else if (e.type === 'stowed') this._pulse(this.el.basket, 'bump');
  }

  /** 在世界坐标处弹出一段飘字（dy = 额外的向下偏移，避免与另一条飘字重叠） */
  _float(world, text, kind, dy = 0) {
    if (!world) return;
    const v = this._v.copy(world).project(this.app.camera);
    if (v.z > 1 || v.z < -1) return;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    const el = document.createElement('div');
    el.className = 'float float-' + kind;
    el.textContent = text;
    el.style.left = ((v.x * 0.5 + 0.5) * w).toFixed(1) + 'px';
    el.style.top = ((1 - (v.y * 0.5 + 0.5)) * h + dy).toFixed(1) + 'px';
    this.el.floats.appendChild(el);
    gsap.fromTo(el, { opacity: 0, y: 10, scale: 0.6 }, { opacity: 1, y: -24, scale: 1, duration: 0.36, ease: 'back.out(2.2)' });
    gsap.to(el, { opacity: 0, y: -66, duration: 0.8, delay: 0.6, ease: 'power1.in', onComplete: () => el.remove() });
  }

  _pulse(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth; // 强制重排，让动画可以重新触发
    el.classList.add(cls);
  }

  setCombo(n) {
    const el = this.el.combo;
    const on = n >= 2;
    el.classList.toggle('is-on', on);
    if (on) el.querySelector('.combo-n').textContent = '×' + n;
    if (on && n > (this._combo || 0)) this._pulse(el, 'bump');
    this._combo = n;
  }
}
