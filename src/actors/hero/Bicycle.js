// 自行车：红色清漆车架、镀铬件、皮质坐垫与握把，前后两只木质外卖箱。
// 局部坐标：原点 = 两轮中点的地面，+X 前进，+Y 向上，+Z 右侧。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCanvas, canvasTexture, woodTexture, labelTexture } from '../../world/textures.js';
import { TAU, DEG, mulberry32, saturate } from '../../core/math.js';
import { fuse } from './fuse.js';

const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);

export const BIKE = {
  R: 0.34,
  rearHub: V(-0.54, 0.34),
  frontHub: V(0.54, 0.34),
  bb: V(-0.1, 0.29),
  crank: 0.165,
  pedalZ: 0.135,
  saddle: V(-0.28, 0.86),
  gripR: V(0.145, 1.045, 0.272),
  gripL: V(0.145, 1.045, -0.272),
  rearCrate: V(-0.71, 0.866),
  frontCrate: V(0.6, 0.93),
};

function tube(a, b, r0, r1 = r0, radial = 10) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, radial, 1, false);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const zcyl = (r, len, seg = 16) => new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2);

function tireTexture() {
  const c = makeCanvas(64, 64);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d6c097'; // 胎侧：复古米色
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#17171a'; // 胎面
  ctx.fillRect(0, 0, 64, 13);
  ctx.fillRect(0, 51, 64, 13);
  ctx.fillStyle = 'rgba(70,50,30,0.45)';
  ctx.fillRect(0, 13, 64, 2);
  ctx.fillRect(0, 49, 64, 2);
  return canvasTexture(c, { aniso: 4 });
}

function spokeBlurTexture() {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.translate(S / 2, S / 2);
  const rnd = mulberry32(3);
  for (let i = 0; i < 90; i++) {
    const a = rnd() * TAU;
    const r0 = 12 + rnd() * 6;
    const r1 = S / 2 - 4;
    ctx.strokeStyle = 'rgba(226,229,236,' + (0.05 + rnd() * 0.12).toFixed(3) + ')';
    ctx.lineWidth = 0.6 + rnd() * 1.4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(226,229,236,0.35)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, S / 2 - 6, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, TAU);
  ctx.stroke();
  const t = canvasTexture(c, { aniso: 4 });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

function brandTexture() {
  return labelTexture((ctx, w, h) => {
    const r = h * 0.22;
    ctx.fillStyle = '#12968d';
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, r);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,250,240,0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(12, 12, w - 24, h - 24, r * 0.8);
    ctx.stroke();
    ctx.fillStyle = '#fbf6ea';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + Math.round(h * 0.5) + 'px -apple-system, "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('PELican', w / 2, h * 0.42);
    ctx.font = '600 ' + Math.round(h * 0.14) + 'px -apple-system, "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('D E L I V E R Y', w / 2, h * 0.78);
  }, 512, 200);
}

export function bikeMaterials() {
  return {
    paint: new THREE.MeshPhysicalMaterial({
      color: 0xc4161c,
      roughness: 0.3,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.17,
    }),
    paint2: new THREE.MeshPhysicalMaterial({
      color: 0xc4161c,
      roughness: 0.3,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.17,
      side: THREE.DoubleSide,
    }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xd6dae0, metalness: 1, roughness: 0.38 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x202124, metalness: 0.7, roughness: 0.42 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x6b3d22, roughness: 0.52 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x161618, roughness: 0.92 }),
    tire: new THREE.MeshStandardMaterial({ map: tireTexture(), roughness: 0.85 }),
    wood: new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.68 }),
    kraft: new THREE.MeshStandardMaterial({ color: 0xcfa878, roughness: 0.85 }),
    paper: new THREE.MeshStandardMaterial({ color: 0xf3ede0, roughness: 0.8 }),
    teal: new THREE.MeshStandardMaterial({ color: 0x12968d, roughness: 0.6 }),
    lens: new THREE.MeshStandardMaterial({ color: 0xfff6dc, emissive: 0xffe2a8, emissiveIntensity: 0.7, roughness: 0.2 }),
    reflector: new THREE.MeshStandardMaterial({ color: 0x5a0a0a, emissive: 0xff2a1a, emissiveIntensity: 0.9, roughness: 0.3 }),
  };
}

function buildWheel(mats, blurTex) {
  const g = new THREE.Group();
  const R = BIKE.R;
  g.add(new THREE.Mesh(new THREE.TorusGeometry(R - 0.026, 0.026, 14, 72), mats.tire));
  // 轮圈 / 花鼓 / 法兰盘都是镀铬件，熔合成一个网格
  const chromeParts = [
    new THREE.Mesh(new THREE.TorusGeometry(R - 0.052, 0.012, 10, 72), mats.chrome),
    new THREE.Mesh(zcyl(0.02, 0.1, 14), mats.chrome),
    new THREE.Mesh(mergeGeometries([zcyl(0.034, 0.004, 20).translate(0, 0, 0.032), zcyl(0.034, 0.004, 20).translate(0, 0, -0.032)]), mats.chrome),
  ];
  for (const m of chromeParts) g.add(m);
  fuse(g, chromeParts, mats.chrome);
  const spokes = [];
  const n = 32;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const side = i % 2 ? 1 : -1;
    const a2 = a + side * 0.14;
    spokes.push(tube(V(Math.cos(a) * 0.032, Math.sin(a) * 0.032, side * 0.032), V(Math.cos(a2) * (R - 0.056), Math.sin(a2) * (R - 0.056), 0), 0.0022, 0.0022, 5));
  }
  const spokeMat = new THREE.MeshStandardMaterial({ color: 0xe6e9ee, metalness: 1, roughness: 0.34, transparent: true });
  const spokeMesh = new THREE.Mesh(mergeGeometries(spokes), spokeMat);
  g.add(spokeMesh);
  // 高速旋转时的“拖影盘”
  const blurMat = new THREE.MeshStandardMaterial({ map: blurTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.4 });
  const blur = new THREE.Mesh(new THREE.CircleGeometry(R - 0.05, 48), blurMat);
  blur.userData.noShadow = true; // 拖影盘是半透明的，不能投出一整块圆盘阴影
  g.add(blur);
  g.userData = { spokes: spokeMesh, spokeMat, blur, blurMat };
  return g;
}

/** 自行车车轮转速（弧度/秒，实时）→ 辐条与拖影盘的混合 */
export function setWheelSpin(wheel, omega) {
  const k = saturate((omega - 3) / 10);
  const { spokes, spokeMat, blurMat } = wheel.userData;
  spokes.visible = k < 0.97;
  spokeMat.opacity = 1 - k * 0.8;
  blurMat.opacity = k * 0.9;
}

function buildCrate(w, h, d, mats, { slats = 4, logoTex = null, seed = 1 } = {}) {
  const g = new THREE.Group();
  const rnd = mulberry32(seed);
  const parts = [];
  const t = 0.012;
  const post = 0.024;
  const gap = 0.008;
  const ph = (h - gap * (slats - 1)) / slats;
  const uvShift = (geo, len) => {
    const uv = geo.attributes.uv;
    const off = rnd();
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (len / 0.6) + off);
    return geo;
  };
  for (let i = 0; i < slats; i++) {
    const y = -h / 2 + ph / 2 + i * (ph + gap);
    parts.push(uvShift(new THREE.BoxGeometry(w, ph, t).translate(0, y, d / 2 - t / 2), w));
    parts.push(uvShift(new THREE.BoxGeometry(w, ph, t).translate(0, y, -d / 2 + t / 2), w));
    parts.push(uvShift(new THREE.BoxGeometry(t, ph, d - 2 * t).translate(w / 2 - t / 2, y, 0), d));
    parts.push(uvShift(new THREE.BoxGeometry(t, ph, d - 2 * t).translate(-w / 2 + t / 2, y, 0), d));
  }
  for (let i = 0; i < 3; i++) {
    parts.push(uvShift(new THREE.BoxGeometry(w, t, d / 3 - 0.006).translate(0, -h / 2 + t / 2, (i - 1) * (d / 3)), w));
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(new THREE.BoxGeometry(post, h + 0.012, post).translate(sx * (w / 2 - post / 2 + 0.004), 0.004, sz * (d / 2 - post / 2 + 0.004)));
    }
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), mats.wood);
  mesh.castShadow = mesh.receiveShadow = true;
  g.add(mesh);

  if (logoTex) {
    const logoMat = new THREE.MeshStandardMaterial({ map: logoTex, alphaTest: 0.4, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    for (const s of [1, -1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.66, h * 0.52), logoMat);
      p.position.set(0, 0, s * (d / 2 + 0.0015));
      if (s < 0) p.rotation.y = Math.PI;
      p.userData.noShadow = true; // 贴花不投影
      g.add(p);
    }
  }
  return g;
}

function buildBag(w, h, d, mats) {
  const g = new THREE.Group();
  const bag = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats.kraft);
  bag.position.y = h / 2;
  const fold = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, h * 0.16, d * 0.5), mats.kraft);
  fold.position.y = h + h * 0.05;
  fold.rotation.x = 0.5;
  const sticker = new THREE.Mesh(new THREE.CircleGeometry(Math.min(w, d) * 0.22, 20), mats.teal);
  sticker.position.set(0, h * 0.52, d / 2 + 0.001);
  g.add(bag, fold, sticker);
  fuse(g, [bag, fold], mats.kraft); // 纸袋与折口同为牛皮纸，熔合
  for (const m of g.children) m.userData.noShadow = true; // 箱内货物的阴影落在箱子里，不必投影
  g.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  return g;
}

export class Bicycle {
  constructor() {
    const mats = (this.materials = bikeMaterials());
    this.group = new THREE.Group();
    this.group.name = 'bicycle';
    const { R, rearHub: RH, frontHub: FH, bb: BB } = BIKE;
    const SC = V(-0.24, 0.74); // 座管顶
    const HT = V(0.33, 0.93); // 头管顶
    const HB = V(0.37, 0.79); // 头管底
    const blurTex = spokeBlurTexture();
    const logoTex = brandTexture();

    // —— 车架（红色清漆）——
    const frame = [
      tube(BB, SC, 0.017),
      tube(SC, V(0.335, 0.895), 0.015),
      tube(BB, HB, 0.018),
      tube(HB, HT, 0.021),
      tube(BB, V(RH.x, RH.y, 0.055), 0.009),
      tube(BB, V(RH.x, RH.y, -0.055), 0.009),
      tube(V(SC.x, SC.y, 0.02), V(RH.x, RH.y, 0.055), 0.008),
      tube(V(SC.x, SC.y, -0.02), V(RH.x, RH.y, -0.055), 0.008),
      zcyl(0.024, 0.085, 16).translate(BB.x, BB.y, 0),
    ];
    const frameMesh = new THREE.Mesh(mergeGeometries(frame), mats.paint);
    this.group.add(frameMesh);

    // —— 镀铬件：座杆、货架、链条、飞轮 ——
    const chrome = [
      tube(SC, V(-0.27, 0.845), 0.012),
      box(0.62, 0.012, 0.13, -0.63, 0.725, 0),
      tube(V(-0.88, 0.725, 0.06), V(RH.x, RH.y, 0.06), 0.006),
      tube(V(-0.88, 0.725, -0.06), V(RH.x, RH.y, -0.06), 0.006),
      tube(V(-0.33, 0.725, 0), V(SC.x, SC.y - 0.02, 0), 0.006),
      zcyl(0.034, 0.008, 20).translate(RH.x, RH.y, 0.055),
    ];
    this.group.add(new THREE.Mesh(mergeGeometries(chrome), mats.chrome));
    const dark = [
      tube(V(BB.x, BB.y + 0.083, 0.055), V(RH.x, RH.y + 0.034, 0.055), 0.0045, 0.0045, 6),
      tube(V(BB.x, BB.y - 0.083, 0.055), V(RH.x, RH.y - 0.034, 0.055), 0.0045, 0.0045, 6),
      box(0.012, 0.03, 0.05, -0.945, 0.705, 0),
    ];
    this.group.add(new THREE.Mesh(mergeGeometries(dark), mats.dark));
    const refl = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.022, 0.04), mats.reflector);
    refl.position.set(-0.952, 0.705, 0);
    refl.userData.noShadow = true;
    this.group.add(refl);

    // —— 坐垫 ——
    const saddle = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), mats.leather);
    saddle.scale.set(0.15, 0.036, 0.09);
    saddle.position.set(-0.285, 0.852, 0);
    this.group.add(saddle);

    // —— 挡泥板（薄壳圆弧）——
    const fender = (thetaStart, thetaLength, cx) =>
      new THREE.CylinderGeometry(R + 0.034, R + 0.034, 0.062, 28, 1, true, thetaStart * DEG, thetaLength * DEG)
        .rotateX(Math.PI / 2)
        .translate(cx, R, 0);
    this.group.add(new THREE.Mesh(fender(108, 196, RH.x), mats.paint2));

    // —— 后轮 ——
    this.rearWheel = buildWheel(mats, blurTex);
    this.rearWheel.position.copy(RH);
    this.group.add(this.rearWheel);

    // —— 后货架上的木质外卖箱 ——
    this.rearCrate = buildCrate(0.42, 0.27, 0.38, mats, { slats: 4, logoTex, seed: 11 });
    this.rearCrate.position.copy(BIKE.rearCrate);
    const bag1 = buildBag(0.19, 0.25, 0.13, mats);
    bag1.position.set(-0.06, -0.125, 0.06);
    bag1.rotation.y = 0.12;
    const box1 = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.13, 0.17), mats.paper);
    box1.position.set(0.1, -0.055, -0.07);
    box1.rotation.y = -0.2;
    box1.castShadow = true;
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.176, 0.02, 0.176), mats.teal);
    lid.position.set(0.1, 0.02, -0.07);
    lid.rotation.y = -0.2;
    this.rearCargo = new THREE.Group();
    this.rearCargo.add(bag1, box1, lid);
    box1.userData.noShadow = lid.userData.noShadow = true; // 箱内货物不必投影
    this.rearCrate.add(this.rearCargo);
    this.group.add(this.rearCrate);

    // —— 曲柄、牙盘、脚踏 ——
    this.crank = new THREE.Group();
    this.crank.position.copy(BB);
    const ring = new THREE.Mesh(zcyl(0.085, 0.006, 36).translate(0, 0, 0.055), mats.chrome);
    const arms = new THREE.Mesh(
      mergeGeometries([box(0.185, 0.024, 0.012, 0.0825, 0, 0.075), box(0.185, 0.024, 0.012, -0.0825, 0, -0.075)]),
      mats.chrome,
    );
    const axles = new THREE.Mesh(
      mergeGeometries([zcyl(0.008, 0.07, 8).translate(0.165, 0, 0.105), zcyl(0.008, 0.07, 8).translate(-0.165, 0, -0.105)]),
      mats.dark,
    );
    this.crank.add(ring, arms, axles);
    fuse(this.crank, [ring, arms], mats.chrome); // 牙盘与曲柄同为镀铬件，熔合
    this.pedals = [1, -1].map((s) => {
      const p = new THREE.Group();
      p.position.set(s * BIKE.crank, 0, s * BIKE.pedalZ);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.08), mats.rubber);
      p.add(body);
      this.crank.add(p);
      return p;
    });
    this.group.add(this.crank);

    // —— 转向组件：前叉、前轮、车把、车灯、前外卖箱 ——
    const tilt = Math.atan2(HB.x - HT.x, HT.y - HB.y);
    this.steer = new THREE.Group();
    this.steer.position.copy(HB);
    this.steer.rotation.z = tilt;
    this.steerInner = new THREE.Group();
    this.steer.add(this.steerInner);
    const toSteer = (p) => p.clone().sub(HB).applyAxisAngle(new THREE.Vector3(0, 0, 1), -tilt);
    const S = (x, y, z = 0) => toSteer(V(x, y, z));

    const fork = [
      tube(S(0.375, 0.775, 0.05), S(FH.x, FH.y, 0.05), 0.011),
      tube(S(0.375, 0.775, -0.05), S(FH.x, FH.y, -0.05), 0.011),
      tube(S(0.372, 0.78, 0.055), S(0.372, 0.78, -0.055), 0.013),
    ];
    this.steerInner.add(new THREE.Mesh(mergeGeometries(fork), mats.paint));
    this.frontWheel = buildWheel(mats, blurTex);
    this.frontWheel.position.copy(S(FH.x, FH.y));
    this.steerInner.add(this.frontWheel);
    const fFender = new THREE.CylinderGeometry(R + 0.034, R + 0.034, 0.062, 28, 1, true, 50 * DEG, 185 * DEG)
      .rotateX(Math.PI / 2)
      .translate(0, 0, 0);
    const ff = new THREE.Mesh(fFender, mats.paint2);
    ff.position.copy(S(FH.x, FH.y));
    ff.rotation.z = -tilt;
    this.steerInner.add(ff);

    const barPts = [
      V(0.1, 1.04, -0.275),
      V(0.2, 1.045, -0.27),
      V(0.3, 1.05, -0.22),
      V(0.35, 1.045, -0.1),
      V(0.335, 1.03, 0),
      V(0.35, 1.045, 0.1),
      V(0.3, 1.05, 0.22),
      V(0.2, 1.045, 0.27),
      V(0.1, 1.04, 0.275),
    ].map(toSteer);
    const bar = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(barPts, false, 'centripetal'), 48, 0.011, 8, false);
    const stem = tube(S(HT.x, HT.y), S(0.335, 1.03), 0.013);
    const bell = new THREE.SphereGeometry(0.024, 16, 10, 0, TAU, 0, Math.PI / 2).translate(0.3, 1.06, 0.17);
    bell.applyMatrix4(new THREE.Matrix4().makeTranslation(-HB.x, -HB.y, -HB.z));
    bell.applyMatrix4(new THREE.Matrix4().makeRotationZ(-tilt));
    const barMesh = new THREE.Mesh(mergeGeometries([bar, stem]), mats.chrome);
    const bellMesh = new THREE.Mesh(bell, mats.chrome);
    this.steerInner.add(barMesh, bellMesh);
    const grips = new THREE.Mesh(
      mergeGeometries([tube(S(0.205, 1.046, 0.27), S(0.085, 1.039, 0.276), 0.017), tube(S(0.205, 1.046, -0.27), S(0.085, 1.039, -0.276), 0.017)]),
      mats.leather,
    );
    this.steerInner.add(grips);

    // 车灯
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.03, 0.06, 20).rotateZ(-Math.PI / 2), mats.chrome);
    lamp.position.copy(S(0.475, 0.775));
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.032, 20).rotateY(Math.PI / 2), mats.lens);
    lens.position.copy(S(0.506, 0.775));
    lens.userData.noShadow = true;
    this.steerInner.add(lamp, lens);
    fuse(this.steerInner, [barMesh, bellMesh, lamp], mats.chrome); // 车把 / 立管 / 车铃 / 灯壳同为镀铬件，熔合

    // 前外卖箱 + 支架
    this.frontCrate = buildCrate(0.34, 0.24, 0.36, mats, { slats: 3, logoTex, seed: 23 });
    this.frontCrate.position.copy(S(BIKE.frontCrate.x, BIKE.frontCrate.y));
    this.frontCrate.rotation.z = -tilt;
    const bracket = new THREE.Mesh(
      mergeGeometries([tube(S(0.34, 0.99), S(0.44, 0.95), 0.008), tube(S(0.36, 0.84), S(0.46, 0.815), 0.008)]),
      mats.dark,
    );
    this.steerInner.add(this.frontCrate, bracket);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.028, 0.11, 16), mats.paper);
    cup.position.set(0.07, -0.06, 0.08);
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.0375, 0.033, 0.045, 16), mats.teal);
    sleeve.position.set(0.07, -0.06, 0.08);
    const bag2 = buildBag(0.14, 0.2, 0.1, mats);
    bag2.position.set(-0.06, -0.11, -0.07);
    bag2.rotation.y = -0.15;
    this.frontCargo = new THREE.Group();
    this.frontCargo.add(cup, sleeve, bag2);
    cup.userData.noShadow = sleeve.userData.noShadow = true;
    this.frontCrate.add(this.frontCargo);
    this.group.add(this.steer);

    this.group.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    // 标了 noShadow 的零件（拖影盘、箱内货物、贴花、灯片）不进阴影通道，省 draw call
    this.group.traverse((o) => {
      if (o.isMesh && o.userData.noShadow) o.castShadow = false;
    });
    this.setPose({ wheelAngle: 0, crankAngle: 0, steer: 0, spin: 0, rearSway: 0, frontSway: 0 });
  }

  /** 脚踏在车架坐标系中的位置（index 0 = 右脚，1 = 左脚） */
  pedalPosition(i, out) {
    const a = this.crank.rotation.z + (i === 0 ? 0 : Math.PI);
    return out.set(BIKE.bb.x + Math.cos(a) * BIKE.crank, BIKE.bb.y + Math.sin(a) * BIKE.crank, i === 0 ? BIKE.pedalZ : -BIKE.pedalZ);
  }

  setPose({ wheelAngle = 0, crankAngle = 0, steer = 0, spin = 0, rearSway = 0, frontSway = 0 }) {
    this.rearWheel.rotation.z = -wheelAngle;
    this.frontWheel.rotation.z = -wheelAngle;
    setWheelSpin(this.rearWheel, spin);
    setWheelSpin(this.frontWheel, spin);
    this.crank.rotation.z = -crankAngle;
    for (const p of this.pedals) p.rotation.z = crankAngle;
    this.steerInner.rotation.y = steer;
    // 外卖箱与货物的惯性摆动
    this.rearCrate.rotation.z = rearSway * 0.5;
    this.rearCargo.rotation.z = rearSway;
    this.rearCargo.position.y = Math.abs(rearSway) * 0.05;
    this.frontCargo.rotation.z = frontSway;
  }
}
