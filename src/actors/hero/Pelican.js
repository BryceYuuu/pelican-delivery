// 程序化鹈鹕：身体 / 脖子 / 头 / 巨大的喙与喉囊 / 翅膀 / 尾羽 / 腿脚 / 青绿条纹围巾。
// 所有部件都在“车架坐标系”里定义（原点=两轮中点地面，+X 前进），再换算到以髋部为枢轴的身体局部坐标。
import * as THREE from 'three';
import { FeatherSet, createFeatherMaterial } from './feather.js';
import { Loft, Spine, makeFrame, profile } from './loft.js';
import { fuse } from './fuse.js';
import { BIKE } from './Bicycle.js';
import { DEG, TAU, lerp, smoothstep, mulberry32, Spring, vnoise2 } from '../../core/math.js';
import { makeCanvas, canvasTexture, normalFromHeight, tileFbm } from '../../world/textures.js';

const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
export const HIP = V(-0.16, 0.93);
const B = (x, y, z = 0) => V(x - HIP.x, y - HIP.y, z);

const WHITE = 0xf8f5ef;
const CREAM = 0xf2e9d6;
const CHEST = 0xf5e9c0;
const GREY = 0x8f8c88;
const DARK = 0x242427;

const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _d = new THREE.Vector3();
const _b = new THREE.Vector3();
const _t = new THREE.Vector3();
const _u = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();

function barbNormalMap() {
  const S = 256;
  const h = new Float32Array(S * S);
  const n = tileFbm(S, 16, 3, 77);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      h[i] = Math.sin(((x + y * 0.75) / S) * TAU * 24) * 0.5 + 0.5 + n[i] * 0.8;
    }
  }
  const t = canvasTexture(normalFromHeight(h, S, 1.4), { srgb: false, aniso: 4 });
  t.repeat.set(14, 26);
  return t;
}

/** 喙的法线贴图：沿喙长方向的细沟 + 背中线一道隆起的脊 + 喙尖的角质横纹 */
function billNormalMap() {
  const S = 256;
  const h = new Float32Array(S * S);
  const n = tileFbm(S, 12, 3, 91);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    const d = Math.min(Math.abs(v - 0.25), 1 - Math.abs(v - 0.25));
    const ridge = Math.exp(-d * d * 900);
    const groove = Math.sin(v * TAU * 26) * 0.5 + 0.5;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const tip = smoothstep(0.86, 1, u) * (Math.sin(u * TAU * 30) * 0.5 + 0.5);
      h[y * S + x] = groove * 0.2 + ridge * 0.9 + tip * 0.25 + n[y * S + x] * 0.32;
    }
  }
  const t = canvasTexture(normalFromHeight(h, S, 2.2), { srgb: false, aniso: 4 });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function stripeTexture() {
  const c = makeCanvas(256, 32);
  const ctx = c.getContext('2d');
  for (let i = 0; i < 4; i++) {
    const x = i * 64;
    ctx.fillStyle = '#12a096';
    ctx.fillRect(x, 0, 38, 32);
    ctx.fillStyle = '#f4eee2';
    ctx.fillRect(x + 38, 0, 20, 32);
    ctx.fillStyle = '#f2704a';
    ctx.fillRect(x + 58, 0, 6, 32);
  }
  return canvasTexture(c, { aniso: 4 });
}

function footGeometry() {
  const sh = new THREE.Shape();
  sh.moveTo(-0.025, 0.012);
  sh.lineTo(0.135, 0.07);
  sh.quadraticCurveTo(0.13, 0.03, 0.17, 0.0);
  sh.quadraticCurveTo(0.13, -0.03, 0.135, -0.07);
  sh.lineTo(-0.025, -0.012);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 1, curveSegments: 6 });
  g.rotateX(-Math.PI / 2);
  return g;
}

/** 在一段沿 +Y 的锥形柱面上撒羽片（手臂、大腿） */
function scatterOnSegment(set, rnd, len, r0, r1, rows, perRow, opts) {
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < perRow; j++) {
      const s = (i + 0.5) / rows;
      const th = ((j + (i % 2) * 0.5 + (rnd() - 0.5) * 0.3) / perRow) * TAU;
      const r = lerp(r0, r1, s);
      _p.set(Math.cos(th) * r, s * len * 0.75, Math.sin(th) * r);
      _n.set(Math.cos(th), 0, Math.sin(th));
      _d.set(0, 1, 0);
      _b.copy(_p).addScaledVector(_n, 0.005);
      const k = (0.85 + rnd() * 0.3) * (1 - 0.3 * s);
      set.add(_b, _d, _n, opts.len * k, opts.wid * k, opts.lift + (rnd() - 0.5) * 0.1, {
        color: rnd() < 0.15 ? CREAM : WHITE,
        tip: WHITE,
        phase: rnd(),
        flutter: opts.flutter,
        liftWeight: opts.liftW,
        ao: opts.ao,
      });
    }
  }
}

export class Pelican {
  constructor(shared) {
    this.root = new THREE.Group();
    this.root.name = 'pelican';
    this.body = new THREE.Group();
    this.body.position.copy(HIP);
    this.root.add(this.body);

    const rnd = mulberry32(2024);
    const normalMap = barbNormalMap();
    this.featherMat = createFeatherMaterial(shared);
    this.bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0xf6f3ec,
      roughness: 0.9,
      metalness: 0,
      sheen: 1,
      sheenRoughness: 0.55,
      sheenColor: new THREE.Color(0xfff2dc),
      emissive: 0xfff1de,
      emissiveIntensity: 0.07,
      envMapIntensity: 1.25,
      normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
    });
    this.billMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.42,
      clearcoat: 0.4,
      clearcoatRoughness: 0.32,
      normalMap: billNormalMap(),
      normalScale: new THREE.Vector2(0.4, 0.4),
      emissive: 0x7a2c00,
      emissiveIntensity: 0.2,
    });
    this.pouchMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.5,
      emissive: 0x8a3200,
      emissiveIntensity: 0.3,
      sheen: 0.6,
      sheenColor: new THREE.Color(0xffc46a),
    });
    this.legMat = new THREE.MeshStandardMaterial({ color: 0xf08a1c, roughness: 0.55 });
    this.eyeMat = new THREE.MeshPhysicalMaterial({ color: 0x0a0a0c, roughness: 0.08, clearcoat: 1 });
    this.ringMat = new THREE.MeshStandardMaterial({ color: 0xf2c14e, roughness: 0.5 });
    this.skinMat = new THREE.MeshStandardMaterial({ color: 0xf6c56a, roughness: 0.6 });

    this.springs = {
      neck: new Spring(70, 9),
      nod: new Spring(110, 11),
      pouch: new Spring(160, 8),
      wing: new Spring(40, 6),
    };
    this._inv = new THREE.Matrix4();

    this._buildBody(rnd);
    this._buildNeck(rnd);
    this._buildHead(rnd);
    this._buildWings(rnd);
    this._buildTail(rnd);
    this._buildLegs(rnd);
    this._buildScarf(shared);

    this.root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = !o.userData.featherSet;   // 羽毛组默认不投影（模型整体遍历时保留它自己的开关）
        o.receiveShadow = true;
        o.frustumCulled = false;
      }
    });
    this.update(0, { crankAngle: 0, pedalR: V(0.065, 0.29, 0.135), pedalL: V(-0.265, 0.29, -0.135), speed01: 0, accel: 0, time: 0 });
  }

  // ---------------------------------------------------------------- 身体
  _buildBody(rnd) {
    const spine = (this.bodySpine = new Spine([B(-0.6, 1.03), B(-0.44, 1.04), B(-0.27, 1.11), B(-0.1, 1.21), B(0.05, 1.31), B(0.15, 1.4)], UP, 64));
    const RX = [[0, 0.004], [0.06, 0.05], [0.18, 0.118], [0.38, 0.188], [0.58, 0.216], [0.78, 0.206], [0.92, 0.168], [1, 0.128]];
    const RY = [[0, 0.004], [0.06, 0.045], [0.18, 0.108], [0.38, 0.178], [0.58, 0.208], [0.78, 0.202], [0.92, 0.168], [1, 0.128]];
    const F = (this._F = makeFrame());
    const bodyPoint = (this.bodyPoint = (s, th, outP, outN) => {
      spine.frame(s, F);
      const rx = profile(RX, s);
      const ry = profile(RY, s);
      const c = Math.cos(th);
      const sn = Math.sin(th);
      const drop = 0.03 * Math.sin(Math.PI * s); // 腹部略下垂
      outP.copy(F.C).addScaledVector(F.S, rx * c).addScaledVector(F.U, ry * sn - drop);
      outN.copy(F.S).multiplyScalar(c / rx).addScaledVector(F.U, sn / ry).normalize();
    });
    const loft = new Loft(40, 30);
    loft.rebuild(bodyPoint);
    this.body.add(new THREE.Mesh(loft.geometry, this.bodyMat));

    // 两层羽片：大而平的底层 + 小而翘的覆羽层
    const set = new FeatherSet(this.featherMat, 640, 'bodyFeathers', { castShadow: false });
    const layers = [
      { s0: 0.04, s1: 0.96, rows: 20, perRow: 16, len: 0.2, wid: 0.155, lift: 3.5 * DEG, ao: 0.9, flutter: 0.01, liftW: 0.03 },
      { s0: 0.1, s1: 0.98, rows: 16, perRow: 12, len: 0.14, wid: 0.115, lift: 8 * DEG, ao: 0.93, flutter: 0.016, liftW: 0.05 },
    ];
    for (const L of layers) {
      for (let i = 0; i < L.rows; i++) {
        for (let j = 0; j < L.perRow; j++) {
          const s = lerp(L.s0, L.s1, (i + 0.5) / L.rows) + (rnd() - 0.5) * 0.02;
          const th = ((j + (i % 2) * 0.5 + (rnd() - 0.5) * 0.3) / L.perRow) * TAU;
          bodyPoint(s, th, _p, _n);
          spine.frame(s, F);
          _d.copy(F.T).negate();
          const k = lerp(0.55, 1, smoothstep(0, 0.3, s)) * lerp(1, 0.72, smoothstep(0.8, 1, s)) * (0.9 + rnd() * 0.2);
          let color = rnd() < 0.15 ? CREAM : WHITE;
          if (s > 0.7 && Math.sin(th) > 0.2) color = CHEST; // 胸前淡黄
          _b.copy(_p).addScaledVector(_n, 0.008);
          set.add(_b, _d, _n, L.len * k, L.wid * k, L.lift + (rnd() - 0.5) * 0.08, {
            color,
            tip: WHITE,
            phase: rnd(),
            flutter: L.flutter,
            liftWeight: L.liftW,
            ao: L.ao,
          });
        }
      }
    }
    set.commit();
    this.body.add(set.mesh);
  }

  // ---------------------------------------------------------------- 脖子（每帧重建）
  _buildNeck(rnd) {
    this.neckBase = B(0.15, 1.4);
    this.neckLen = [0.17, 0.15, 0.1];
    this.neckAng = [18 * DEG, -14 * DEG, 34 * DEG];
    this.neckPts = [V(), V(), V(), V(), V()];
    this.neckCurve = new THREE.CatmullRomCurve3(this.neckPts, false, 'centripetal');
    this.neckLoft = new Loft(22, 16, { dynamic: true });
    this.neckMesh = new THREE.Mesh(this.neckLoft.geometry, this.bodyMat);
    this.body.add(this.neckMesh);
    this.neckR = [[0, 0.118], [0.25, 0.086], [0.6, 0.066], [1, 0.06]];

    const set = (this.neckSet = new FeatherSet(this.featherMat, 180, 'neckFeathers', { castShadow: false }));
    this.neckFeathers = [];
    const rows = 10;
    const perRow = 12;
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < perRow; j++) {
        const s = lerp(0.08, 0.97, (i + 0.5) / rows) + (rnd() - 0.5) * 0.07;
        const th = ((j + (i % 2) * 0.5 + (rnd() - 0.5) * 0.5) / perRow) * TAU;
        const k = lerp(1.15, 0.75, s) * (0.62 + rnd() * 0.7);
        const nape = Math.cos(th) < -0.3 && rnd() < 0.5; // 后颈偏奶黄
        const f = { s, th, len: 0.115 * k, wid: 0.085 * k, lift: (2 + rnd() * 4) * DEG };
        this.neckFeathers.push(f);
        set.add(V(), X_AXIS, UP, f.len, f.wid, f.lift, {
          color: nape ? CHEST : rnd() < 0.15 ? CREAM : WHITE,
          tip: WHITE,
          phase: rnd(),
          flutter: 0.014,
          liftWeight: 0.025,
          ao: 0.97,
        });
      }
    }
    set.commit();
    this.body.add(set.mesh);
    this.headEnd = V();
  }

  _updateNeck() {
    const [L0, L1, L2] = this.neckLen;
    const sway = this.springs.neck.x;
    const nod = this.springs.nod.x;
    const A0 = this.neckAng[0] + sway * 0.5;
    const A1 = this.neckAng[1] - sway;
    const A2 = this.neckAng[2] + sway * 0.6 + nod;
    const P = this.neckPts;
    P[1].copy(this.neckBase);
    P[2].set(P[1].x + Math.sin(A0) * L0, P[1].y + Math.cos(A0) * L0, 0);
    P[3].set(P[2].x + Math.sin(A1) * L1, P[2].y + Math.cos(A1) * L1, 0);
    P[4].set(P[3].x + Math.sin(A2) * L2, P[3].y + Math.cos(A2) * L2, 0);
    P[0].set(P[1].x - Math.sin(A0) * 0.09, P[1].y - Math.cos(A0) * 0.09, 0);
    this.headEnd.copy(P[4]);

    const curve = this.neckCurve;
    const R = this.neckR;
    const frameAt = (s) => {
      curve.getPoint(s, _p);
      curve.getTangent(s, _t).normalize();
      _u.copy(X_AXIS).addScaledVector(_t, -_t.x).normalize();
      _s.crossVectors(_t, _u);
      return profile(R, s);
    };
    this.neckLoft.rebuild((s, th, outP, outN) => {
      const r = frameAt(s);
      const c = Math.cos(th);
      const sn = Math.sin(th);
      outP.copy(_p).addScaledVector(_s, r * c).addScaledVector(_u, r * sn);
      outN.copy(_s).multiplyScalar(c).addScaledVector(_u, sn);
    });
    const set = this.neckSet;
    for (let i = 0; i < this.neckFeathers.length; i++) {
      const f = this.neckFeathers[i];
      const r = frameAt(f.s);
      const c = Math.cos(f.th);
      const sn = Math.sin(f.th);
      _n.copy(_s).multiplyScalar(c).addScaledVector(_u, sn);
      _b.copy(_p).addScaledVector(_n, r + 0.006);
      _d.copy(_t).negate();
      set.set(i, _b, _d, _n, f.len, f.wid, f.lift);
    }
    this.head.position.copy(P[4]);
    this.head.rotation.z = -(12 * DEG) + nod * 0.5 - sway * 0.25;
  }

  // ---------------------------------------------------------------- 头、喙、喉囊、眼睛、冠羽
  _buildHead(rnd) {
    const head = (this.head = new THREE.Group());
    this.body.add(head);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), this.bodyMat);
    skull.scale.set(0.098, 0.084, 0.076);
    skull.position.set(0.01, 0, 0);
    head.add(skull);

    // 头部小羽片：从喙根向后流
    const set = new FeatherSet(this.featherMat, 130, 'headFeathers', { castShadow: false });
    for (let i = 0; i < 11; i++) {
      for (let j = 0; j < 11; j++) {
        const u = (i + 0.5) / 11; // 沿前后
        const th = ((j + (i % 2) * 0.5) / 11) * TAU;
        const x = lerp(0.085, -0.085, u);
        const k = Math.sqrt(Math.max(0, 1 - (x / 0.098) * (x / 0.098)));
        _p.set(x + 0.01, Math.sin(th) * 0.084 * k, Math.cos(th) * 0.076 * k);
        _n.set(x / 0.098, (Math.sin(th) * k) / 0.084, (Math.cos(th) * k) / 0.076).normalize();
        _d.copy(X_AXIS).negate().addScaledVector(_n, _n.x).normalize();
        if (_d.lengthSq() < 0.2) continue;
        _b.copy(_p).addScaledVector(_n, 0.004);
        const s = 0.85 + rnd() * 0.3;
        set.add(_b, _d, _n, 0.056 * s, 0.046 * s, (4 + rnd() * 5) * DEG, {
          color: rnd() < 0.3 ? CREAM : WHITE,
          tip: WHITE,
          phase: rnd(),
          flutter: 0.012,
          liftWeight: 0.03,
          ao: 0.9,
        });
      }
    }
    // 冠羽
    for (let i = 0; i < 9; i++) {
      const z = (i - 4) * 0.011;
      _b.set(-0.06 - Math.abs(i - 4) * 0.003, 0.045 - Math.abs(i - 4) * 0.006, z);
      _d.set(-0.82, 0.5 + rnd() * 0.15, z * 2).normalize();
      _n.set(0.3, 0.9, 0).normalize();
      set.add(_b, _d, _n, 0.1 + rnd() * 0.06, 0.03, (4 + rnd() * 6) * DEG, {
        color: i % 2 ? CREAM : CHEST,
        tip: CREAM,
        phase: rnd(),
        flutter: 0.035,
        liftWeight: 0.06,
        ao: 0.85,
      });
    }
    set.commit();
    head.add(set.mesh);

    // 上喙：长而扁，背中线一道隆起的脊，尖端带钩（角质钩略微加宽并下垂）
    const UP_W = [[0, 0.046], [0.3, 0.04], [0.7, 0.042], [0.9, 0.04], [0.97, 0.03], [1, 0.012]];
    const UP_H = [[0, 0.04], [0.4, 0.026], [0.8, 0.018], [0.95, 0.016], [1, 0.008]];
    const POUCH_D = [[0, 0.07], [0.18, 0.098], [0.42, 0.08], [0.7, 0.045], [0.92, 0.016], [1, 0.004]];
    const upper = new Loft(28, 14);
    upper.rebuild((s, th, outP) => {
      const w = profile(UP_W, s);
      const h = profile(UP_H, s);
      const sn = Math.sin(th);
      const yc = 0.012 - 0.05 * s * s - 0.045 * Math.pow(smoothstep(0.88, 1, s), 2);
      const ridge = sn > 0 ? 0.22 * h * smoothstep(0.72, 1.0, sn) : 0;
      const groove = sn > 0 ? -0.1 * h * Math.exp(-Math.pow((sn - 0.72) / 0.12, 2)) : 0;
      const nail = smoothstep(0.9, 1, s) * 0.006;
      outP.set(0.07 + s * 0.6, yc + (sn > 0 ? h * sn + ridge + groove : h * 0.18 * sn), (w + nail) * Math.cos(th));
    });
    paintLoft(upper, (s, th) => {
      const sn = Math.sin(th);
      const c = new THREE.Color(0xf9c860)
        .lerp(new THREE.Color(0xf7b53c), smoothstep(0.0, 0.16, s))
        .lerp(new THREE.Color(0xf08a1e), smoothstep(0.2, 0.7, s))
        .lerp(new THREE.Color(0xe25a18), smoothstep(0.78, 0.94, s))
        .lerp(new THREE.Color(0xcf4a1c), smoothstep(0.93, 1.0, s));
      if (sn > 0) {
        const g = Math.exp(-Math.pow((sn - 0.72) / 0.12, 2));
        c.lerp(new THREE.Color(0xd9731a), 0.35 * g); // 脊线两侧的浅沟略深
        c.lerp(new THREE.Color(0xffd27a), 0.3 * smoothstep(0.9, 1.0, sn) * (1 - smoothstep(0.85, 1, s))); // 背脊略亮
      }
      return c;
    });
    head.add(new THREE.Mesh(upper.geometry, this.billMat));

    // 下喙 + 喉囊
    const lower = new Loft(28, 16);
    lower.rebuild((s, th, outP) => {
      const w = profile(UP_W, s) * 0.92;
      const d = profile(POUCH_D, s);
      const sn = Math.sin(th);
      outP.set(0.055 + s * 0.6, -0.004 - 0.05 * s * s + (sn > 0 ? 0.006 : d) * sn, w * Math.cos(th));
    });
    paintLoft(lower, (s, th) => {
      const edge = 1 - Math.abs(Math.sin(th)); // 两侧边缘更橙
      return new THREE.Color(0xffb42e).lerp(new THREE.Color(0xf27a1c), smoothstep(0.3, 1, edge));
    });
    this.pouch = new THREE.Mesh(lower.geometry, this.pouchMat);
    head.add(this.pouch);

    // 眼睛与眼周裸皮（左右各一，熔合成 3 个网格）
    const eyes = [];
    const rings = [];
    const skins = [];
    for (const s of [1, -1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0135, 16, 12), this.eyeMat);
      eye.position.set(0.047, 0.024, s * 0.064);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0175, 0.0042, 8, 20), this.ringMat);
      ring.position.set(0.047, 0.024, s * 0.0645);
      const skin = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), this.skinMat);
      skin.scale.set(0.05, 0.034, 0.012);
      skin.position.set(0.066, 0.014, s * 0.062);
      skin.rotation.y = -s * 0.35;
      head.add(eye, ring, skin);
      eyes.push(eye);
      rings.push(ring);
      skins.push(skin);
    }
    fuse(head, eyes, this.eyeMat);
    fuse(head, rings, this.ringMat);
    fuse(head, skins, this.skinMat);
  }

  // ---------------------------------------------------------------- 翅膀：手臂扶把 + 折叠的飞羽扇
  _buildWings(rnd) {
    this.wings = [];
    const L1 = 0.2;
    const L2 = 0.2;
    for (const side of [1, -1]) {
      const wing = { side, shoulder: B(0.05, 1.36, side * 0.185), grip: side > 0 ? BIKE.gripR : BIKE.gripL, elbow: V(), L1, L2 };

      // 上臂 / 前臂
      const upper = new THREE.Group();
      const upperParts = [
        new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.056, L1, 14).translate(0, L1 / 2, 0), this.bodyMat),
        new THREE.Mesh(new THREE.SphereGeometry(0.04, 14, 10).translate(0, L1, 0), this.bodyMat),
      ];
      for (const m of upperParts) upper.add(m);
      fuse(upper, upperParts, this.bodyMat); // 上臂与肩关节熔合
      const us = new FeatherSet(this.featherMat, 40, 'upperArmFeathers', { castShadow: false });
      scatterOnSegment(us, rnd, L1, 0.056, 0.04, 6, 6, { len: 0.095, wid: 0.078, lift: 6 * DEG, flutter: 0.015, liftW: 0.03, ao: 0.88 });
      us.commit();
      upper.add(us.mesh);

      const fore = new THREE.Group();
      fore.add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, L2, 14).translate(0, L2 / 2, 0), this.bodyMat));
      const fs = new FeatherSet(this.featherMat, 36, 'foreArmFeathers', { castShadow: false });
      scatterOnSegment(fs, rnd, L2, 0.04, 0.03, 6, 5, { len: 0.085, wid: 0.07, lift: 6 * DEG, flutter: 0.015, liftW: 0.03, ao: 0.88 });
      fs.commit();
      fore.add(fs.mesh);

      // 扶把的“手指”：几根黑色初级飞羽
      const hand = new THREE.Group();
      const hs = new FeatherSet(this.featherMat, 8, 'handFeathers');
      for (let i = 0; i < 4; i++) {
        const z = (i - 1.5) * 0.03;
        _b.set(-0.035, 0.02, z);
        _d.set(0.86, -0.5, z * 1.5).normalize();
        _n.set(0.45, 0.89, 0).normalize();
        hs.add(_b, _d, _n, 0.115 - i * 0.006, 0.032, 0, { color: WHITE, tip: DARK, phase: rnd(), flutter: 0.004, liftWeight: 0, ao: 0.85 });
      }
      hs.commit();
      hand.add(hs.mesh);

      // 折叠的飞羽扇：局部 X 向后、Y 向外、Z 为上下展开
      const fan = new THREE.Group();
      const xf = V(-0.93, -0.36, 0).normalize();
      const yf = V(0, 0, side);
      const zf = new THREE.Vector3().crossVectors(xf, yf).normalize();
      fan.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xf, yf, zf));
      const fanSet = new FeatherSet(this.featherMat, 48, 'wingFeathers');
      const put = (bx, by, bz, alpha, len, wid, lift, tip, flutter) => {
        const a = alpha * DEG * side;
        _b.set(bx, by, bz * side);
        _d.set(Math.cos(a), 0, Math.sin(a));
        _n.set(0, 1, 0);
        fanSet.add(_b, _d, _n, len, wid, lift, { color: WHITE, tip, phase: rnd(), flutter, liftWeight: 0.05, ao: 0.8 });
      };
      for (let i = 0; i < 4; i++) put(0.02, 0.004, -0.075 + i * 0.012, -12 + i * 2.5, 0.4 - i * 0.02, 0.056, 4 * DEG, DARK, 0.03); // 初级飞羽
      for (let i = 0; i < 8; i++) {
        const t = i / 7;
        put(0.0, 0.01, -0.04 + t * 0.115, lerp(-4, 15, t), lerp(0.34, 0.25, t), 0.076, (5 + (i % 2) * 4) * DEG, i < 4 ? GREY : WHITE, 0.03);
      }
      for (let i = 0; i < 8; i++) {
        const t = i / 7;
        put(0.03, 0.02, -0.045 + t * 0.12, lerp(-3, 14, t), lerp(0.18, 0.15, t), 0.086, 10 * DEG, WHITE, 0.02);
      }
      for (let i = 0; i < 7; i++) {
        const t = i / 6;
        put(0.065, 0.03, -0.04 + t * 0.11, lerp(-2, 13, t), 0.115, 0.078, 16 * DEG, WHITE, 0.02);
      }
      for (let i = 0; i < 6; i++) {
        const t = i / 5;
        put(0.095, 0.038, -0.03 + t * 0.09, lerp(0, 12, t), 0.075, 0.062, 22 * DEG, WHITE, 0.02);
      }
      fanSet.commit();
      fan.add(fanSet.mesh);
      Object.assign(wing, { upper, fore, hand, fan, fanBase: fan.quaternion.clone() });
      this.body.add(upper, fore, hand, fan);
      this.wings.push(wing);
    }
  }

  _updateWings(pose, dt) {
    this.body.updateMatrix();
    this._inv.copy(this.body.matrix).invert();
    const time = pose.time;
    const flutter = this.springs.wing.x;
    for (const w of this.wings) {
      // 握把在身体局部坐标中的位置
      _p.copy(w.grip).applyMatrix4(this._inv);
      _d.subVectors(_p, w.shoulder);
      const dist = Math.min(w.L1 + w.L2 - 0.002, Math.max(0.06, _d.length()));
      _d.normalize();
      const a = (w.L1 * w.L1 - w.L2 * w.L2 + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(0, w.L1 * w.L1 - a * a));
      // 肘部朝外后方
      _t.set(-0.55, -0.15, w.side * 0.82);
      _t.addScaledVector(_d, -_t.dot(_d)).normalize();
      w.elbow.copy(w.shoulder).addScaledVector(_d, a).addScaledVector(_t, h);

      w.upper.position.copy(w.shoulder);
      w.upper.quaternion.setFromUnitVectors(UP, _u.subVectors(w.elbow, w.shoulder).normalize());
      w.fore.position.copy(w.elbow);
      w.fore.quaternion.setFromUnitVectors(UP, _u.subVectors(_p, w.elbow).normalize());
      w.hand.position.copy(_p);

      // 飞羽扇：随速度轻微抖动、被风掀起
      w.fan.position.copy(w.elbow).addScaledVector(_t, -0.02);
      const n = vnoise2(time * 2.3, w.side * 7.1) * 0.6 + vnoise2(time * 5.1, w.side * 3.3) * 0.4;
      const lift = (0.05 + pose.speed01 * 0.16 + n * (0.03 + pose.speed01 * 0.1) + flutter) * w.side;
      _q.setFromAxisAngle(X_AXIS, -lift);
      w.fan.quaternion.copy(w.fanBase).multiply(_q);
    }
  }

  // ---------------------------------------------------------------- 尾羽
  _buildTail(rnd) {
    const tail = (this.tail = new THREE.Group());
    tail.position.copy(B(-0.59, 1.035));
    const set = new FeatherSet(this.featherMat, 16, 'tailFeathers');
    for (let i = 0; i < 11; i++) {
      const t = i / 10 - 0.5;
      const yaw = t * 62 * DEG;
      _b.set(0.02, 0, t * 0.07);
      _d.set(-Math.cos(yaw), 0.22 + Math.abs(t) * 0.1, Math.sin(yaw)).normalize();
      _n.set(0.2, 0.98, 0).normalize();
      set.add(_b, _d, _n, 0.25 - Math.abs(t) * 0.06, 0.078, (3 + (i % 2) * 5) * DEG, {
        color: WHITE,
        tip: i % 2 ? 0xd8d3c8 : GREY,
        phase: rnd(),
        flutter: 0.03,
        liftWeight: 0.06,
        ao: 0.7,
      });
    }
    set.commit();
    tail.add(set.mesh);
    this.body.add(tail);
  }

  // ---------------------------------------------------------------- 腿脚（两段 IK 踩踏板）
  _buildLegs(rnd) {
    this.legs = [];
    const L1 = 0.36;
    const L2 = 0.4;
    const footGeo = footGeometry();
    for (const side of [1, -1]) {
      const hip = B(-0.16, 0.95, side * 0.105);
      const thigh = new THREE.Group();
      thigh.add(new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.088, L1, 14).translate(0, L1 / 2, 0), this.bodyMat));
      const ts = new FeatherSet(this.featherMat, 48, 'thighFeathers', { castShadow: false });
      scatterOnSegment(ts, rnd, L1 * 0.92, 0.088, 0.04, 7, 6, { len: 0.105, wid: 0.082, lift: 6 * DEG, flutter: 0.012, liftW: 0.02, ao: 0.88 });
      ts.commit();
      thigh.add(ts.mesh);

      const shank = new THREE.Group();
      const shankParts = [
        new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.017, L2, 10).translate(0, L2 / 2, 0), this.legMat),
        new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 10), this.legMat),
        new THREE.Mesh(new THREE.SphereGeometry(0.019, 12, 10).translate(0, L2, 0), this.legMat),
      ];
      for (const m of shankParts) shank.add(m);
      fuse(shank, shankParts, this.legMat); // 胫骨与膝 / 踝关节熔合

      const foot = new THREE.Group();
      const footParts = [new THREE.Mesh(footGeo, this.legMat)];
      const toe = new THREE.CylinderGeometry(0.005, 0.008, 1, 6);
      for (const a of [-0.42, 0, 0.42]) {
        const m = new THREE.Mesh(toe, this.legMat);
        const dir = V(Math.cos(a), 0, Math.sin(a));
        m.scale.y = a === 0 ? 0.175 : 0.16;
        m.position.copy(dir).multiplyScalar(a === 0 ? 0.085 : 0.078).setY(0.016);
        m.quaternion.setFromUnitVectors(UP, dir);
        foot.add(m);
        footParts.push(m);
      }
      fuse(foot, footParts, this.legMat); // 脚掌与三根脚趾熔合
      this.body.add(thigh, shank, foot);
      this.legs.push({ side, hip, thigh, shank, foot, L1, L2, ankle: V() });
    }
  }

  _updateLegs(pose) {
    this._inv.copy(this.body.matrix).invert();
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i];
      // 脚踝目标：踏板上方一点
      _p.copy(i === 0 ? pose.pedalR : pose.pedalL);
      _p.y += 0.05;
      _p.applyMatrix4(this._inv);
      leg.ankle.copy(_p);
      _d.subVectors(_p, leg.hip);
      const dist = Math.min(leg.L1 + leg.L2 - 0.004, Math.max(0.12, _d.length()));
      _d.normalize();
      const a = (leg.L1 * leg.L1 - leg.L2 * leg.L2 + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(0, leg.L1 * leg.L1 - a * a));
      _t.set(1, 0.25, leg.side * 0.3); // 膝盖朝前略外
      _t.addScaledVector(_d, -_t.dot(_d)).normalize();
      _b.copy(leg.hip).addScaledVector(_d, a).addScaledVector(_t, h); // 膝
      leg.thigh.position.copy(leg.hip);
      leg.thigh.quaternion.setFromUnitVectors(UP, _u.subVectors(_b, leg.hip).normalize());
      leg.shank.position.copy(_b);
      leg.shank.quaternion.setFromUnitVectors(UP, _u.subVectors(_p, _b).normalize());
      leg.foot.position.copy(_p);
      leg.foot.rotation.set(0, 0, 0.12 * Math.sin(pose.crankAngle + (i ? Math.PI : 0)) - 0.06);
    }
  }

  // ---------------------------------------------------------------- 青绿条纹围巾
  _buildScarf(shared) {
    const tex = stripeTexture();
    const wrapTex = tex.clone();
    wrapTex.repeat.set(5, 1);
    wrapTex.needsUpdate = true;
    const wrapMat = new THREE.MeshStandardMaterial({ map: wrapTex, roughness: 0.82 });
    const dir = V(Math.sin(this.neckAng[0]), Math.cos(this.neckAng[0]), 0);
    const q = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, dir);
    const wrapParts = [];
    for (const [off, tilt, scale] of [
      [0.03, 0.0, 1.0],
      [0.078, 0.16, 0.93],
    ]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.112 * scale, 0.036, 12, 44), wrapMat);
      ring.position.copy(this.neckBase).addScaledVector(dir, off);
      ring.quaternion.copy(q);
      ring.rotateX(tilt);
      ring.scale.set(1, 1, 1.35);
      this.body.add(ring);
      wrapParts.push(ring);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), wrapMat);
    knot.scale.set(0.9, 1.1, 1.2);
    knot.position.copy(this.neckBase).addScaledVector(dir, 0.05).add(V(-0.115, -0.01, 0.03));
    this.body.add(knot);
    wrapParts.push(knot);
    const knotPos = knot.position.clone();
    fuse(this.body, wrapParts, wrapMat); // 两圈围巾与结熔合

    // 两条随风飘动的围巾尾
    const tailTex = tex.clone();
    tailTex.repeat.set(4, 1);
    tailTex.needsUpdate = true;
    const tailMat = new THREE.MeshStandardMaterial({ map: tailTex, roughness: 0.82, side: THREE.DoubleSide });
    tailMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = shared.uTime;
      shader.uniforms.uWind = shared.uWind;
      shader.vertexShader =
        'uniform float uTime;\nuniform float uWind;\nattribute float aPhase;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float st = uv.x;
           float sw = sin(st * 9.0 - uTime * (8.0 + 6.0 * uWind) + aPhase) * 0.5 + sin(st * 15.0 - uTime * 13.0 + aPhase * 2.0) * 0.25;
           transformed.y += sw * 0.07 * st * (0.35 + uWind) - (1.0 - uWind) * st * st * 0.3;
           transformed.z += cos(st * 7.0 - uTime * 9.0 + aPhase) * 0.04 * st * (0.35 + uWind);
           transformed.x *= mix(0.7, 1.0, uWind);`,
        );
    };
    tailMat.customProgramCacheKey = () => 'scarf-tail';
    const tails = [];
    for (const [z, len, phase] of [
      [0.035, 0.52, 0.0],
      [0.0, 0.42, 2.1],
    ]) {
      const geo = new THREE.PlaneGeometry(len, 0.078, 18, 2).rotateX(-Math.PI / 2).translate(len / 2, 0, 0);
      const ph = new Float32Array(geo.attributes.position.count).fill(phase);
      geo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
      const m = new THREE.Mesh(geo, tailMat);
      m.position.copy(knotPos).add(V(-0.02, 0, z));
      m.quaternion
        .setFromAxisAngle(UP, Math.PI)
        .multiply(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, 0.2))
        .multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, 1.2));
      m.frustumCulled = false;
      this.body.add(m);
      tails.push(m);
    }
    // 两条围巾尾共用材质与着色器（aPhase 逐顶点相位），熔合成一个网格
    this.scarfTails = [fuse(this.body, tails, tailMat, { frustumCulled: false })];
  }

  // ---------------------------------------------------------------- 每帧更新
  resetSprings() {
    for (const spring of Object.values(this.springs)) spring.reset(0);
  }

  /**
   * @param dt    模拟时间步长
   * @param pose  { crankAngle, pedalR, pedalL（车架坐标）, speed01, accel, time }
   */
  update(dt, pose) {
    const phi = pose.crankAngle;
    const amount = pose.secondaryMotion ?? 1;
    const bobCycle = phi * 2 + 0.6;
    const bob = Math.sin(bobCycle) * 0.012 * amount;
    const roll = Math.sin(phi) * 0.028 * amount;
    const pitch = (-pose.accel * 0.013 + Math.sin(phi * 2 + 1.4) * 0.007) * amount;
    this.body.position.set(HIP.x, HIP.y + bob, HIP.z);
    this.body.rotation.set(roll, 0, pitch);
    this.body.updateMatrix();

    // 次级运动：脖子、头、喉囊、翅膀的弹簧
    const bobV = Math.cos(bobCycle) * (pose.crankRate ?? 0) * 0.024 * amount;
    const sp = this.springs;
    sp.neck.target = THREE.MathUtils.clamp(-bobV * 0.66 + pitch * 1.45 - pose.accel * 0.034 * amount, -0.20, 0.20);
    sp.nod.target = -bobV * 0.55;
    sp.pouch.target = -bobV * 1.6;
    sp.wing.target = -bobV * 0.5;
    if (dt > 0) {
      sp.neck.step(dt);
      sp.nod.step(dt);
      sp.pouch.step(dt);
      sp.wing.step(dt);
    }
    const jig = 1 + THREE.MathUtils.clamp(sp.pouch.x, -0.12, 0.12);
    this.pouch.scale.set(1, jig, 1);

    this._updateNeck();
    this._updateWings(pose, dt);
    this._updateLegs(pose);
    this.tail.rotation.z = Math.sin(phi * 2) * 0.03 - sp.neck.x * 0.3;
  }
}

/** 按 (s, θ) 给放样网格上顶点色 */
function paintLoft(loft, colorFn) {
  const { segS, segT } = loft;
  const col = new Float32Array((segS + 1) * (segT + 1) * 3);
  for (let i = 0; i <= segS; i++) {
    for (let j = 0; j <= segT; j++) {
      const c = colorFn(i / segS, (j / segT) * TAU);
      const o = (i * (segT + 1) + j) * 3;
      col[o] = c.r;
      col[o + 1] = c.g;
      col[o + 2] = c.b;
    }
  }
  loft.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
}
