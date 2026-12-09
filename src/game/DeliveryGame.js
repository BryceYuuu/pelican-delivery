import { CargoBags } from './CargoBags.js';
// 外卖玩法：取餐 → 送餐 → 躲避障碍 → 积分与连击。
//
// 事件坐标一律用“展开世界 x”（u = HERO_X0 + travel，单调递增），与 RoadObstacles 一致：
//   槽位 j（从 1 起）覆盖 u ∈ [-160 + 240(j-1), -160 + 240j)
//   取餐点 = 4 家餐厅（海侧判定带），送餐点 = 5 位客人（靠山侧判定带）
//   世界坐标 = heroX + (事件 u − 鹈鹕 u)，所以回绕前后看到的事件完全一致。
// 判定用“骑进方框”：车身（前后轮 + 车把宽度）与地面上的取餐区 / 送达区方框相交才算到达，
// 骑过方框后缘仍未进入才算错过（见 RULES.reachX / RULES.reachZ）。
// 治愈模式（cozy）：不计失误、不扣血、不会结束；玩家松手时鹈鹕会自己靠向下一站的车道并让开障碍。
import * as THREE from 'three';
import { STEER } from '../actors/Hero.js';
import { roadHeight, roadSlope } from '../world/layout.js';
import { REST_X, FRONT_Z } from '../world/kit/buildings.js';
import {
  shopDish, CUSTOMER_X, customerDish, PICKUP_Z, DELIVERY_Z, CUSTOMER_Z, CUSTOMER_DX,
  ZONE_WIDTH, ZONE_LENGTH, slotBase, slotOfAbsX,
} from '../world/kit/deliveryLayout.js';
import { waveScale } from '../world/kit/stageKit.js';
import { easeOutBack } from '../world/kit/kitlib.js';
import { clamp, damp } from '../core/math.js';
import { Badges } from './Badges.js';
import { buildFoodAtlas, CELLS } from './foodIcons.js';

/** 玩法数值（整体保持简单：取餐少量加分，送餐按连击加分，失误扣分并清空连击） */
export const RULES = {
  pickupPoints: 20,
  deliverPoints: 100,
  comboBonus: 25,
  comboBonusMax: 8,
  hitPenalty: 25,
  missPickupPenalty: 10,
  missDeliverPenalty: 20,
  maxHearts: 3,
  /** 每送达这么多单回一颗心 */
  heartRegenEvery: 2,
  missStreakLimit: 6,
  penaltyLimit: 400,
  /** 车身外廓（米）：车身中心到车头、车把半宽。车身碰到方框就算“到方框” */
  bikeHalfLength: 0.9,
  bikeHalfWidth: 0.3,
  graceDistance: 110,
  iconHeight: 5.6,
  iconZ: FRONT_Z + 0.6,
};

/** 逐实例染色（线性空间）：取餐青 / 送餐珊瑚 / 奶油白 */
const TEAL = [0.3, 1.0, 0.9];
const CORAL = [1.0, 0.6, 0.46];
/** 判定半径：|dx| ≤ reachX 且 |z − 方框中心| ≤ reachZ 才算骑进方框；dx < −reachX 记为错过 */
RULES.reachX = ZONE_LENGTH / 2 + RULES.bikeHalfLength;
RULES.reachZ = ZONE_WIDTH / 2 + RULES.bikeHalfWidth;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export class DeliveryGame {
  constructor({ scene, hero, obstacles, onEvent = null }) {
    this.hero = hero;
    this.obstacles = obstacles;
    this.onEvent = onEvent;
    this.cargo = new CargoBags(hero);
    this.badges = new Badges(buildFoodAtlas(), 192);
    scene.add(this.badges.mesh);
    /** 展示片里整体关闭 */
    this.enabled = true;
    /** 自动驾驶（验证与演示用）：自动换到下一个事件所在的车道并躲开障碍 */
    this.autopilot = false;
    /** 治愈模式：不计失误、不扣血、不会结束（跨局保留） */
    this.cozy = false;
    /** 治愈模式下的辅助转向：玩家不按方向键时，鹈鹕自己靠向下一站的车道并让开障碍 */
    this.assist = true;
    /** 看风景模式（界面隐藏时由 App 打开）：与治愈模式一样不计失误，并且不显示路上的标记 */
    this.relaxed = false;
    this.markersVisible = true;
    this.steer = 0;
    this.slots = new Map();
    this._hx = 0;
    this._ax = 0;
    this.reset();
  }

  reset() {
    this.started = false;
    this.firstPickup = true;   // 开局第一单直接取到（开场直行，鹈鹕不在取餐车道）
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.hearts = RULES.maxHearts;
    this.delivered = 0;
    this.picked = 0;
    this.misses = 0;
    this.hits = 0;
    this.streak = 0;
    this.penalty = 0;
    this.over = false;
    this.overReason = '';
    this.basket = [];
    this.inflight = 0;
    this.flights = [];
    this.bursts = [];
    this.sparks = [];
    this.focus = 0;        // 镜头聚焦量（0..1），取餐 / 送餐瞬间轻轻推近一下
    this.focusPulse = 0;
    this.hint = null;
    this.hintEvent = null;
    this.distance = 0;
    this.startAbsX = 0;
    this.graceUntil = 0;
    this.steer = 0;
    this.slots.clear();
    this.badges.clear();
    this.cargo.update([],0);
  }

  _slot(j) {
    let list = this.slots.get(j);
    if (!list) {
      list = [];
      REST_X.forEach((x, i) => list.push({
        type: 'pickup', slot: j, index: i, ax: slotBase(j) + x, food: shopDish(j, i), state: 'pending', age: 0,
      }));
      CUSTOMER_X.forEach((x, i) => list.push({
        type: 'deliver', slot: j, index: i, ax: slotBase(j) + x, food: customerDish(j, i), state: 'pending', age: 0,
      }));
      list.sort((p, q) => p.ax - q.ax);
      this.slots.set(j, list);
    }
    return list;
  }

  /** 进入游戏阶段：开局前已经过去的事件不算错过 */
  start(absX) {
    this.started = true;
    this.startAbsX = absX;
    this.graceUntil = absX + RULES.graceDistance;
    const j0 = slotOfAbsX(absX);
    for (let j = j0 - 2; j <= j0; j++) {
      for (const e of this._slot(j)) if (e.ax < absX - RULES.reachX) e.state = 'skipped';
    }
  }

  _emit(event) {
    if (this.onEvent) this.onEvent(event);
  }

  /** 宽松状态：治愈模式或看风景模式（不计失误、不扣血、不会结束） */
  _soft() {
    return this.cozy || this.relaxed;
  }

  _wx(e) {
    return this._hx + (e.ax - this._ax);
  }

  /** 餐厅上方的食物 icon */
  _iconPos(e, out) {
    const wx = this._wx(e);
    return out.set(wx, roadHeight(wx) + RULES.iconHeight, RULES.iconZ);
  }

  /** 客人头顶的对话气泡 */
  _customerPos(e, out) {
    const wx = this._wx(e);
    return out.set(wx + CUSTOMER_DX, roadHeight(wx) + 2.55, CUSTOMER_Z);
  }

  /** 路面标记（取餐区 / 送达区） */
  _zonePos(e, out) {
    const wx = this._wx(e);
    return out.set(wx, roadHeight(wx) + 0.045, e.type === 'pickup' ? PICKUP_Z : DELIVERY_Z);
  }

  /** 车后外卖篮的世界坐标 */
  _basketPos(out) {
    const g = this.hero.group;
    return out.copy(this.hero.model.anchors.rearBasket).applyEuler(g.rotation).add(g.position);
  }

  /** 餐品飞行时间：取餐从招牌飞进车篮要看得清抛物线；送餐要赶在客人滑出画面之前落地 */
  _flightTime(kind) {
    return kind === 'pickup' ? 0.4 : 0.26;
  }

  /** 取餐 / 送餐瞬间的镜头轻推 */
  _kick(amount) {
    this.focusPulse = Math.max(this.focusPulse, amount);
  }

  /**
   * 落点爆散：取餐是一圈柔光，送餐是一圈爱心。
   * 两种都跟着车篮走（follow）——客人站在靠山侧的人行道上，鹈鹕一转眼就骑过去了，
   * 爆散如果留在原地会落在画面之外；跟着车篮就永远在画面中心。
   */
  _burst(pos, kind, seed) {
    const deliver = kind === 'deliver';
    const n = deliver ? 7 : 5;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + seed;
      const spread = deliver ? 1.25 : 0.8;
      this.sparks.push({
        kind,
        follow: true,
        x: pos.x, y: pos.y, z: pos.z,
        vx: Math.cos(a) * spread * (0.75 + 0.25 * Math.sin(i * 3.1 + seed)),
        vz: Math.sin(a) * spread * (0.75 + 0.25 * Math.cos(i * 2.3 + seed)),
        vy: deliver ? 2.1 + 0.5 * Math.sin(i * 1.7) : 1.1 + 0.3 * Math.sin(i * 1.3),
        t: 0,
        dur: deliver ? 1.0 : 0.55,
        size: deliver ? 0.36 + 0.08 * (i % 3) : 0.34,
      });
    }
  }

  _pickup(e, dx = 3) {
    e.state = 'done';
    e.age = 0;
    this.basket.push(e.food);
    this.inflight++;
    this.picked++;
    this.score += RULES.pickupPoints;
    this.streak = 0;
    this._kick(0.45);
    const from = this._iconPos(e, _a);
    this.flights.push({ kind: 'pickup', e, food: e.food, dur: this._flightTime('pickup'), t: 0, arc: 1.2 + dx * 0.05, seed: e.index * 1.7 });
    this._emit({ type: 'pickup', food: e.food, points: RULES.pickupPoints, world: from.clone() });
  }

  _deliver(e, k, dx = 3) {
    e.state = 'done';
    e.age = 0;
    this.basket.splice(k, 1);
    this.delivered++;
    this.combo++;
    if (this.combo > this.bestCombo) this.bestCombo = this.combo;
    const points = RULES.deliverPoints + RULES.comboBonus * Math.min(this.combo - 1, RULES.comboBonusMax);
    this.score += points;
    this.streak = 0;
    this._kick(0.7);
    // 每送达 heartRegenEvery 单回一颗心
    let healed = false;
    if (!this._soft() && this.hearts < RULES.maxHearts && this.delivered % RULES.heartRegenEvery === 0) {
      this.hearts++;
      healed = true;
    }
    const to = this._customerPos(e, _b);
    this.flights.push({ kind: 'deliver', e, food: e.food, dur: this._flightTime('deliver'), t: 0, arc: 1.0 + dx * 0.06, seed: e.index * 2.3 + 0.6 });
    this._emit({ type: 'deliver', food: e.food, points, combo: this.combo, healed, world: to.clone() });
  }

  _miss(e) {
    // 没带对应订单路过客人：不算错过（只是送不了）
    if (e.type === 'deliver' && !this.basket.includes(e.food)) {
      e.state = 'skipped';
      return;
    }
    e.state = 'missed';
    e.age = 0;
    const world = this._zonePos(e, _a).clone();
    if (this._soft() || e.ax < this.graceUntil) {
      // 治愈模式 / 开局后的熟悉阶段：只提示，不扣分
      this._emit({ type: 'miss', what: e.type, food: e.food, penalty: 0, grace: true, world });
      return;
    }
    const penalty = e.type === 'pickup' ? RULES.missPickupPenalty : RULES.missDeliverPenalty;
    this.misses++;
    this.streak++;
    this.penalty += penalty;
    this.score = Math.max(0, this.score - penalty);
    this.combo = 0;
    this._emit({ type: 'miss', what: e.type, food: e.food, penalty, grace: false, world });
    this._checkOver();
  }

  /** 撞上障碍物（由 App 在碰撞判定后调用） */
  hit(o) {
    if (!this.enabled || !this.started || this.over) return;
    this.hits++;
    const world = new THREE.Vector3(o.wx, roadHeight(o.wx) + 1.1, o.z);
    if (this._soft()) {
      // 治愈 / 看风景模式：撞到也只是晃一下，不扣血、不扣分、不断连击
      this._emit({ type: 'hit', kind: o.kind, penalty: 0, hearts: this.hearts, cozy: true, world });
      return;
    }
    this.hearts = Math.max(0, this.hearts - 1);
    this.streak++;
    this.penalty += RULES.hitPenalty;
    this.score = Math.max(0, this.score - RULES.hitPenalty);
    this.combo = 0;
    this._emit({ type: 'hit', kind: o.kind, penalty: RULES.hitPenalty, hearts: this.hearts, world });
    this._checkOver();
  }

  _checkOver() {
    if (this.over || this._soft()) return;
    const reason = this.hearts <= 0
      ? 'hearts'
      : this.streak >= RULES.missStreakLimit
        ? 'streak'
        : this.penalty >= RULES.penaltyLimit
          ? 'penalty'
          : '';
    if (!reason) return;
    this.over = true;
    this.overReason = reason;
    this._emit({
      type: 'over',
      reason,
      score: this.score,
      delivered: this.delivered,
      bestCombo: this.bestCombo,
      distance: this.distance,
    });
  }

  _updateHint(absX, heroZ, j0, j1) {
    let hint = null;
    let target = null;
    for (let j = j0; j <= j1 && !hint; j++) {
      for (const e of this._slot(j)) {
        if (e.state !== 'pending' || e.ax < absX - RULES.reachX) continue;
        if (e.type === 'deliver' && !this.basket.includes(e.food)) continue;
        const zoneZ = e.type === 'pickup' ? PICKUP_Z : DELIVERY_Z;
        const aligned = Math.abs(heroZ - zoneZ) <= RULES.reachZ;
        hint = { type: e.type, food: e.food, distance: Math.max(0, e.ax - absX), aligned };
        target = e;
        break;
      }
    }
    this.hint = hint;
    this.hintEvent = target;
  }

  /** 自动驾驶 / 治愈辅助：换到下一个事件所在的车道，并让开前方的障碍物（行人按到达时刻预测位置） */
  _autopilot(heroZ, sim, speed) {
    let target = 0;
    if (this.hint) target = this.hint.type === 'pickup' ? PICKUP_Z : DELIVERY_Z;
    for (const o of this.obstacles.live) {
      const item = o.item;
      let dx = o.wx - this.hero.x;
      if (item.kind === 4) {
        // 行人沿路肩前后踱步：按到达时刻预测它前后走到哪
        const t = Math.max(0, dx) / Math.max(1, speed);
        dx += item.amp * (Math.cos(item.omega * (sim + t) + item.phase) - Math.cos(item.omega * sim + item.phase));
      }
      const closing = speed - (item.speed ?? 0);
      const arrival = dx / (Math.abs(closing) < 0.1 ? 0.1 : closing);
      if (Math.abs(dx) > (0.85 + (o.halfLength ?? o.radius)) && (arrival < 0 || arrival > 2.6)) continue;
      const z = o.z;
      const clear = 0.42 + (o.halfWidth ?? 0.6 * o.radius) + 0.45;
      const sameSide = (heroZ - z) * (target - z) >= 0;
      const timeToClear = (clear + Math.abs(heroZ - z)) / STEER.speed + 0.26;
      const encounter = Math.max(0, arrival - (0.85 + (o.halfLength ?? o.radius)) / Math.max(0.1, Math.abs(closing)));
      if (Math.abs(z - target) >= clear && (sameSide || encounter > timeToClear)) continue;
      const side = encounter < timeToClear && Math.abs(heroZ - z) > 0.15
        ? Math.sign(heroZ - z) : Math.sign(target - z) || 1;
      target = z + clear * side;
    }
    target = clamp(target, -STEER.limit + .08, STEER.limit - .08);
    const d = target - heroZ;
    return Math.abs(d) < 0.1 ? 0 : Math.sign(d);
  }

  /**
   * @param o.absX     鹈鹕的展开世界 x
   * @param o.heroX    鹈鹕的世界 x
   * @param o.heroZ    鹈鹕的 z
   * @param o.dt       模拟时间步长
   * @param o.sim      模拟时间
   * @param o.pop      沙盘弹出进度
   * @param o.originX  弹出波纹中心
   */
  update({ absX, heroX, heroZ, dt = 0, sim = 0, pop = 1, originX = 0 }) {
    if (!this.enabled) return;
    if (!this.started) this.start(absX);
    this._hx = heroX;
    this._ax = absX;
    this.distance = absX - this.startAbsX;
    const j0 = slotOfAbsX(absX - 70);
    const j1 = slotOfAbsX(absX + 150);
    if (this.slots.size > 6) {
      for (const k of this.slots.keys()) if (k < j0 - 1 || k > j1 + 1) this.slots.delete(k);
    }

    // 1) 判定：车身骑进方框（前后 + 横向都在方框范围内）才触发，骑过方框后缘即错过
    if (!this.over) {
      for (let j = j0; j <= j1; j++) {
        for (const e of this._slot(j)) {
          if (e.state !== 'pending') continue;
          const dx = e.ax - absX;
          if (dx > RULES.reachX) continue;      // 还没到方框
          if (dx < -RULES.reachX) {              // 已经骑过方框
            this._miss(e);
            continue;
          }
          const zoneZ = e.type === 'pickup' ? PICKUP_Z : DELIVERY_Z;
          // 开局第一单：开场直行后鹈鹕在右侧车道，离取餐方框太远，
          // 所以遇到的第一家餐厅直接取餐（只此一次，后面的判定不变）
          if (e.type === 'pickup' && this.firstPickup) {
            this.firstPickup = false;
            this._pickup(e, dx);
            continue;
          }
          if (Math.abs(heroZ - zoneZ) > RULES.reachZ) continue;  // 横向没进方框
          if (e.type === 'pickup') {
            this._pickup(e, dx);
          } else {
            const k = this.basket.indexOf(e.food);
            if (k >= 0) this._deliver(e, k, dx);
          }
        }
      }
    }

    // 2) 下一站提示与自动驾驶
    this._updateHint(absX, heroZ, j0, j1);
    const assisted = this.autopilot || (this._soft() && this.assist);
    this.steer = assisted && !this.over ? this._autopilot(heroZ, sim, this.hero.speed) : 0;

    // 3) 镜头聚焦量：取餐 / 送餐瞬间推近一下，随后缓缓松开
    this.focusPulse = Math.max(0, this.focusPulse - dt / 0.85);
    this.focus = this.over ? damp(this.focus, 0, 4, dt) : damp(this.focus, this.focusPulse, 14, dt);

    // 4) 标记与动画
    this._animate(dt, sim, absX, heroX, pop, originX, j0, j1);
  }

  _animate(dt, sim, absX, heroX, pop, originX, j0, j1) {
    const B = this.badges;
    B.begin();
    B.muted = !this.markersVisible;
    const hint = this.hintEvent;
    for (let j = j0; j <= j1; j++) {
      for (const e of this._slot(j)) {
        const dx = e.ax - absX;
        if (dx > 150 || dx < -40) continue;
        if (e.state !== 'pending') e.age += dt;
        const wx = this._wx(e);
        const popS = waveScale(pop, originX, wx);
        if (popS <= 0.01) continue;
        const far = clamp(dx / 70, 0, 1);
        const fade = clamp((150 - dx) / 30) * clamp((dx + 40) / 12);
        const isNext = e === hint;
        const done = e.state === 'done';
        const dead = e.state === 'missed' || e.state === 'skipped';
        const zoneZ = e.type === 'pickup' ? PICKUP_Z : DELIVERY_Z;
        const zoneCell = e.type === 'pickup' ? CELLS.pickup : CELLS.delivery;
        const markOpacity = fade * (done ? clamp(1-e.age/.75) : dead ? .36 : 1);
        B.flat(wx, roadHeight(wx)+.036, zoneZ, ZONE_LENGTH*popS, ZONE_WIDTH*popS,
          zoneCell, markOpacity, roadSlope(wx));

        if (e.type === 'pickup') {
          // 餐厅上方的食物 icon
          const y = roadHeight(wx) + RULES.iconHeight + Math.sin(sim * 1.7 + e.index * 1.9) * 0.12;
          const size = (1.5 + far * 2.2) * popS * (isNext ? 1.12 + 0.06 * Math.sin(sim * 6) : 1);
          let opacity = fade;
          if (done) opacity *= clamp(1 - e.age / 0.45);
          else if (dead) opacity *= 0.3;
          B.bill(wx, y, RULES.iconZ, size, CELLS.badge[e.food], opacity, 0);
          // 完成 / 错过印章：只停留一秒多，鹈鹕靠近后图标会滑到左上角 HUD 下面
          if (done && e.age < 1.2) {
            B.bill(wx, y, RULES.iconZ, 1.5 * easeOutBack(clamp(e.age / 0.35)), CELLS.check, clamp((1.2 - e.age) / 0.4), 0);
          } else if (e.state === 'missed' && e.age < 1.2) {
            B.bill(wx, y, RULES.iconZ, 1.5 * easeOutBack(clamp(e.age / 0.35)), CELLS.miss, clamp((1.2 - e.age) / 0.4), 0);
          }
        } else {
          // 客人头顶的对话气泡：带着对应订单时放大并闪动
          const carrying = e.state === 'pending' && this.basket.includes(e.food);
          const y = roadHeight(wx) + 2.55 + Math.sin(sim * 2.1 + e.index * 1.3) * 0.05;
          const size = (1.3 + far * 1.2) * popS * (carrying ? 1.14 + 0.07 * Math.sin(sim * 7) : 1);
          let opacity = fade * (carrying ? 1 : 0.72);
          if (done) opacity *= clamp(1 - (e.age - 2.2) / 0.6);
          else if (dead) opacity *= 0.4;
          B.bill(wx + CUSTOMER_DX, y, CUSTOMER_Z, size, done ? CELLS.thanks : CELLS.bubble[e.food], opacity, 0);
        }
      }
    }

    // 飞行中的食物：沿抛物线飞进车篮 / 飞向客人，身后拖一串柔光
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      f.t += dt;
      const u = clamp(f.t / f.dur, 0, 1);
      // 起点与终点每帧重算：取餐从餐厅招牌（世界坐标，回绕后仍然正确）飞进车篮，
      // 送餐从车篮（跟着鹈鹕）飞向客人。
      const from = f.kind === 'pickup' ? this._iconPos(f.e, _a) : this._basketPos(_a);
      const to = f.kind === 'pickup' ? this._basketPos(_b) : this._customerPos(f.e, _b);
      const tint = f.kind === 'pickup' ? TEAL : CORAL;
      for (let s = 3; s >= 1; s--) {
        const us = u - s * 0.075;
        if (us <= 0) continue;
        const ks = 1 - (1 - us) * (1 - us);
        _c.lerpVectors(from, to, ks);
        _c.y += Math.sin(Math.PI * ks) * f.arc;
        B.bill(_c.x, _c.y, _c.z, 0.75 - s * 0.14, CELLS.glow, 0.6 - s * 0.14, 0, tint);
      }
      const k = 1 - (1 - u) * (1 - u);
      _c.lerpVectors(from, to, k);
      _c.y += Math.sin(Math.PI * k) * f.arc;
      const size = f.kind === 'pickup' ? 1.3 - 0.72 * k : 0.6 + 0.8 * k;
      B.bill(_c.x, _c.y, _c.z, size, CELLS.badge[f.food], 1, (1 - k) * (f.kind === 'pickup' ? 0.7 : -0.7));
      if (u >= 1) {
        const pos = to.clone();
        this.bursts.push({
          follow: f.kind === 'pickup',
          pos,
          t: 0,
          dur: 0.46,
          size: f.kind === 'pickup' ? 1.5 : 2.2,
          cell: CELLS.ring,
        });
        this._burst(pos, f.kind, f.seed);
        if (f.kind === 'pickup') this.inflight = Math.max(0, this.inflight - 1);
        this._emit({ type: f.kind === 'pickup' ? 'stowed' : 'served', food: f.food });
        this.flights.splice(i, 1);
      }
    }

    // 落点的扩散光环
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.t += dt;
      const u = clamp(b.t / b.dur, 0, 1);
      if (u >= 1) {
        this.bursts.splice(i, 1);
        continue;
      }
      const p = b.follow ? this._basketPos(_b) : b.pos;
      B.bill(p.x, p.y, p.z, b.size * (0.35 + 1.3 * u), b.cell, (1 - u) * 0.9, 0);
    }

    // 爆散：送餐是一圈爱心，取餐是一圈柔光
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.t += dt;
      const u = s.t / s.dur;
      if (u >= 1) {
        this.sparks.splice(i, 1);
        continue;
      }
      const k = 1 - (1 - u) * (1 - u);
      const base = s.follow ? this._basketPos(_b) : s;
      const grow = easeOutBack(clamp(u * 2.6, 0, 1));
      const opacity = u < 0.55 ? 1 : 1 - (u - 0.55) / 0.45;
      B.bill(
        base.x + s.vx * k,
        base.y + s.vy * k - 0.9 * u * u,
        base.z + s.vz * k,
        s.size * (0.4 + 0.6 * grow),
        s.kind === 'deliver' ? CELLS.heart : CELLS.glow,
        opacity,
        0,
        s.kind === 'deliver' ? null : TEAL,
      );
    }

    this.cargo.update(this.basket, this.basket.length - this.inflight);
    B.end();
  }
}
