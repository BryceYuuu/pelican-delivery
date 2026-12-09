// 道具几何库：棕榈、柏树、松树、灌木、草丛、沙滩小屋、躺椅、帆船帆面。
// 摆放与实例化由 sets/*.js 负责（按 Stage 槽位铺设）。
import * as THREE from 'three';
import { mulberry32, TAU } from '../../core/math.js';
import {
  PAL, merge, box, cyl, sph, ico, oct, tubePath, jitter, move, place, paint, canopyGeometry,
} from './kitlib.js';
import { barkGeometry, paintLeafUv, pineTree, crownShade, leafTileUv } from './botany.js';

// 铺装范围：覆盖整段可见公路（两端已爬坡），保证周期无缝。
/** 帆的曲面（带弧形后缘） */
export function sailGeometry(h, leech, hex) {
  const n = 4;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const rx = leech * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.85);
    const ry = t * h * 0.9;
    pos.push(0, t * h, 0, rx, ry, 0);
    uv.push(0, t, 1, t);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const c = new THREE.Color(hex);
  const col = new Float32Array((pos.length / 3) * 3);
  for (let i = 0; i < col.length; i += 3) {
    col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * 沿中心线生成带状条（每个断面两列顶点）。叶片条、羽片、叶轴都用它。
 * uv 的 u 沿长度、v 跨宽度，便于直接套用图集单元。
 */
function ribbonStrip(centers, halfWidths) {
  const pos = [];
  const uvs = [];
  const idx = [];
  const n = centers.length;
  for (let i = 0; i < n; i++) {
    const c = centers[i];
    const prev = centers[Math.max(0, i - 1)];
    const next = centers[Math.min(n - 1, i + 1)];
    const tan = new THREE.Vector3().subVectors(next, prev);
    if (tan.lengthSq() < 1e-10) tan.set(1, 0, 0);
    tan.normalize();
    const side = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-8) side.set(0, 0, 1);
    side.normalize();
    const hw = halfWidths[i];
    pos.push(c.x - side.x * hw, c.y - side.y * hw, c.z - side.z * hw);
    pos.push(c.x + side.x * hw, c.y + side.y * hw, c.z + side.z * hw);
    const u = i / (n - 1);
    uvs.push(u, 0, u, 1);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 把条带的 uv.x 推到树皮区间，让它走树皮着色而不是叶片贴图 */
function barkStripUv(geo) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + 4);
  return geo;
}

/**
 * 棕榈的羽状复叶：中轴（叶柄 + 叶轴）加上两侧成对的小叶（pinnae）。
 * 羽状缺刻由小叶条带的几何拼出，不是贴图剪影，因此轮廓、阴影与逆光都是真的。
 */
function palmFrond(rnd, {
  length = 2.6, azimuth = 0, pitch0 = 0.8, droop = 1.6, width = 1.0,
  pinnae = 17, hex = 0x69804b, dry = false, segs = 2,
}) {
  const segments = 7;
  const step = length / segments;
  const dirX = Math.cos(azimuth);
  const dirZ = Math.sin(azimuth);
  const up = new THREE.Vector3(0, 1, 0);
  const axis = [];
  let hd = 0;
  let vy = 0;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    if (i > 0) {
      const p = pitch0 - droop * Math.pow(t, 1.32);
      hd += Math.cos(p) * step;
      vy += Math.sin(p) * step;
    }
    axis.push(new THREE.Vector3(dirX * hd, vy, dirZ * hd));
  }
  const parts = [];
  // 中轴：根部粗、向叶尖收细
  const axisCenters = [];
  const axisHalf = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    axisCenters.push(axis[i]);
    axisHalf.push((0.019 + 0.015 * (1 - t)) * (1 - t * 0.42));
  }
  parts.push(barkStripUv(paint(ribbonStrip(axisCenters, axisHalf), dry ? 0x6d5a34 : 0x77703c)));
  // 小叶（pinna）：沿中轴成对展开，向叶基方向后掠并微微下垂
  for (let k = 0; k < pinnae; k++) {
    const t = 0.10 + 0.88 * (k / Math.max(1, pinnae - 1));
    const fi = t * segments;
    const i0 = Math.min(segments - 1, Math.floor(fi));
    const p = axis[i0].clone().lerp(axis[i0 + 1], fi - i0);
    const tan = new THREE.Vector3().subVectors(axis[i0 + 1], axis[i0]).normalize();
    const side = new THREE.Vector3().crossVectors(tan, up).normalize();
    const back = tan.clone().setY(0);
    if (back.lengthSq() < 1e-8) back.set(-dirX, 0, -dirZ);
    back.normalize().multiplyScalar(-1);
    // 梢部的小叶更短，羽片的轮廓才不是一个对称的椭圆
    const profile = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.52)), 0.80);
    const len = width * profile * (0.80 + rnd() * 0.40);
    for (const s of [-1, 1]) {
      // 羽缘不规则：偶发缺叶、枯叶缺得更多
      if (rnd() < (dry ? 0.32 : 0.09)) continue;
      const sweep = 0.40 + rnd() * 0.46;
      const dir = side.clone().multiplyScalar(s * Math.cos(sweep))
        .addScaledVector(back, Math.sin(sweep)).normalize();
      const sag = (dry ? 0.60 : 0.28) + rnd() * 0.26;
      const centers = [];
      const half = [];
      const c = p.clone();
      const d = dir.clone();
      for (let q = 0; q <= segs; q++) {
        centers.push(c.clone());
        const u = q / segs;
        half.push(len * (0.080 + 0.096 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.72)), 0.5)));
        if (q < segs) {
          d.y -= sag * 0.36;
          d.normalize();
          c.addScaledVector(d, len / segs);
        }
      }
      const g = paint(ribbonStrip(centers, half), hex);
      // 枯叶不走叶片贴图，避免被染成绿色
      if (dry) barkStripUv(g);
      else paintLeafUv(g, 4, false);
      parts.push(g);
    }
  }
  return merge(parts);
}

/** 棕榈树的弯曲树干、成对小叶、新叶冠与基部枯叶。 */
export function palmGeometry(rnd, height, fronds) {
  const parts = [];
  const segments = 8;
  const points = [];
  const radii = [];
  const dir = rnd() * TAU;
  const bend = 0.39 + rnd() * 0.58;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const curve = bend * Math.pow(t, 1.60) + Math.sin(t * 5.4) * 0.13 * t;
    points.push(new THREE.Vector3(Math.cos(dir) * curve, t * height - 0.09, Math.sin(dir) * curve));
    // 环纹：老叶脱落后留在树干上的疤环
    radii.push(0.226 * (1 - t * 0.46) + 0.031
      + 0.014 * Math.sin(t * 52 + Math.sin(t * 7) * 0.7)
      + 0.093 * Math.exp(-t * 24));
  }
  parts.push(barkGeometry(points, radii, 6, 0x927052, true));
  const top = points[segments];
  // 树冠基部的叶鞘：老叶包裹的残基
  for (let i = 0; i < 5; i++) {
    const a = i * TAU / 5 + rnd() * 0.34;
    const sheath = ico(0.135, 0, 0, 0, 0, i % 2 ? 0x736246 : 0x887750);
    sheath.scale(0.80, 1.62, 0.86).rotateZ(0.26)
      .translate(top.x + Math.cos(a) * 0.113, top.y - 0.075, top.z + Math.sin(a) * 0.113);
    parts.push(sheath);
  }
  // 椰子：冠基部挂着几颗果实，棕榈才真的像棕榈
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + rnd() * 0.6;
    const r = 0.052 + rnd() * 0.016;
    parts.push(oct(r, top.x + Math.cos(a) * 0.085, top.y - 0.13 - rnd() * 0.06,
      top.z + Math.sin(a) * 0.085, 0x6d5a38));
  }
  const green = [0x69804b, 0x647542, 0x82934e, 0x879b5f, 0x788452];
  const crown = new THREE.Vector3(top.x, top.y - 0.95, top.z);
  const leaves = [];
  // 2 片老叶（裙摆层）：几乎水平伸出后垂下
  for (let i = 0; i < 2; i++) {
    leaves.push({ kind: 'skirt', azimuth: i * 2.399963 + (rnd() - 0.5) * 0.6 });
  }
  // 主叶层
  for (let i = 0; i < Math.max(2, fronds - 2); i++) {
    leaves.push({ kind: 'main', azimuth: (i + 3) * 2.399963 + (rnd() - 0.5) * 0.7 });
  }
  // 新叶：短、直立、颜色更浅
  for (let i = 0; i < 2; i++) {
    leaves.push({ kind: 'young', azimuth: (i + 11) * 2.399963 + (rnd() - 0.5) * 0.5 });
  }
  // 枯叶：挂在树冠基部，残破下垂
  for (let i = 0; i < 2; i++) {
    leaves.push({ kind: 'dead', azimuth: (i + 14) * 2.399963 + (rnd() - 0.5) * 0.8 });
  }
  leaves.forEach((leaf, i) => {
    const young = leaf.kind === 'young';
    const skirt = leaf.kind === 'skirt';
    const dead = leaf.kind === 'dead';
    const g = palmFrond(rnd, {
      length: young ? 1.20 + rnd() * 0.82 : dead ? 1.48 + rnd() * 0.58 : skirt ? 1.80 + rnd() * 0.58 : 2.18 + rnd() * 0.90,
      azimuth: leaf.azimuth,
      pitch0: young ? 1.12 + rnd() * 0.30 : dead ? -0.08 + rnd() * 0.26 : skirt ? 0.04 + rnd() * 0.34 : 0.52 + rnd() * 0.56,
      droop: young ? 0.70 + rnd() * 0.52 : dead ? 2.15 + rnd() * 0.45 : skirt ? 1.68 + rnd() * 0.40 : 1.05 + rnd() * 0.62,
      width: young ? 0.62 + rnd() * 0.30 : dead ? 0.72 + rnd() * 0.28 : skirt ? 0.98 + rnd() * 0.30 : 1.12 + rnd() * 0.36,
      pinnae: young ? 8 + Math.floor(rnd() * 2) : dead ? 5 + Math.floor(rnd() * 2)
        : skirt ? 10 + Math.floor(rnd() * 2) : 13 + Math.floor(rnd() * 2),
      // 幼叶与枯叶很小，小叶用单段就够了；主叶与裙摆叶保留两段的下垂弧度
      segs: young || dead ? 1 : 2,
      hex: dead ? (i % 2 ? 0xa8905a : 0x9a8350)
        : young ? (i % 2 ? 0x7e9450 : 0x8a9c58)
          : skirt ? [0x807d4c, 0x8d824f, 0x70784c][i % 3] : green[i % green.length],
      dry: dead,
    });
    g.translate(top.x, top.y + (rnd() - (dead ? 0.42 : 0.30)) * (dead ? 0.20 : 0.26), top.z);
    // 叶片法线朝树冠外侧混合一部分、按离树心的距离压暗：叶心更暗、叶梢更亮
    parts.push(crownShade(g, crown, 3.2, dead ? 0.20 : 0.36, dead ? 0.5 : 0.62));
  });
  return merge(parts);
}

/** 柏树：紧凑的柱形树冠，由针叶簇组织而成。 */
export function cypressGeometry(rnd) {
  return pineTree(rnd, { h: 5.3 + rnd() * 1.7, spread: 0.73, columnar: true });
}

/** 海边山坡上的松树。 */
export function pineGeometry(rnd) {
  return pineTree(rnd, { h: 4.7 + rnd() * 1.2, spread: 1.31, coastal: true });
}

/* ───────────────────────── 叶片多边形 ─────────────────────────
 *
 * 灌木与绿篱不再用「抖动过的多面体球」堆出来 —— 那种球体是平直着色的，
 * 近看只是一堆石头，和画面里其它有浮雕、有叶脉的植物完全不是一个质感。
 * 这里改成真正的一丛叶子：
 *   · 每片叶子是三个顶点的瘦长披针叶（只有一个三角面）：同样的面数能
 *     撒下两倍的叶子，轮廓被切得更碎，近看才是一丛叶子而不是一坨球
 *   · 外壳叶贴着椭球表面斜着长成鳞片，叶丛内部再塞一层压暗的小叶
 *   · 叶面法线朝外并带随机扭转，整丛叶子像被同一个体积的光照亮
 *   · 顶点色自带层次：叶基暗、叶尖亮、底部自遮挡更暗、顶部受光更亮
 *   · 中心保留一小块压暗的内芯，只负责把叶缝挡严实，不参与造型
 *
 * uv 一律取 0：城市批次挂了 attachBotany（uv.x ∈ [1.5,3.1] 会去取叶卡图集），
 * 海边批次的材质没挂 —— 两种材质下这都是普通的不透明面片，怎么换都安全。
 * 不依赖 alphaTest，也就不需要叶卡、不需要贴图、不增加 draw call。
 */

/**
 * 一片叶子：四顶点两三角的浅 V 形叶片。
 * P 叶柄，D 生长方向，N 叶面法线，W 半宽，F 折角高度。
 * 两片半叶各自带一个侧倾的法线，所以一片叶子就有正反两面 ——
 * 受光面和背光面分得开，不再是一块平涂的多边形。
 */
function leafBlade(out, P, D, N, L, W, F, cBase, cMid, cTip, tile) {
  const S = new THREE.Vector3().crossVectors(N, D).normalize();
  // 叶尖与叶柄在中脉上，两侧叶缘略抬起：叶面因此沿中脉对折
  const p1 = P.clone().addScaledVector(D, L * 0.38).addScaledVector(S, W).addScaledVector(N, F);
  const p2 = P.clone().addScaledVector(D, L);
  const p3 = P.clone().addScaledVector(D, L * 0.38).addScaledVector(S, -W).addScaledVector(N, F);
  const pts = [P, p1, p2, p3];
  // 两片半叶各自带一个侧倾的法线，所以一片叶子就有正反两面 ——
  // 受光面和背光面分得开，不再是一块平涂的多边形
  const nrm = [
    N.clone(),
    N.clone().multiplyScalar(0.58).addScaledVector(S, 0.82).normalize(),
    N.clone().multiplyScalar(0.92).addScaledVector(D, 0.30).normalize(),
    N.clone().multiplyScalar(0.58).addScaledVector(S, -0.82).normalize(),
  ];
  const cols = [cBase, cMid, cTip, cMid];
  // uv：贴到图集的单叶贴片上时，叶片自己的轮廓与叶脉交给贴图，
  // 几何只负责位置、朝向与明暗。没有贴图支持时退化成普通的叶面片。
  let uvs;
  if (tile) {
    const vm = (tile.y0 + tile.y1) * 0.5;
    const um = tile.x0 + (tile.x1 - tile.x0) * 0.42;
    uvs = [[tile.x0, vm], [um, tile.y1], [tile.x1, vm], [um, tile.y0]];
  } else {
    uvs = [[0, 0], [0, 0], [0, 0], [0, 0]];
  }
  const b = out.pos.length / 3;
  for (let i = 0; i < 4; i++) {
    out.pos.push(pts[i].x, pts[i].y, pts[i].z);
    out.nrm.push(nrm[i].x, nrm[i].y, nrm[i].z);
    out.col.push(cols[i].r, cols[i].g, cols[i].b);
    out.uv.push(uvs[i][0], uvs[i][1]);
  }
  out.idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
}

/**
 * 一片叶子能长多长：把叶片整体缩放，求四个顶点都留在椭球内的最大比例。
 * 叶子因此永远长在这一团的体积里 —— 灌木的包围盒不会因为多长了几片叶子而胀大
 * （路边动物的占位盒读的就是 StageKit 的低处顶点）。
 */
function fitBlade(P, D, S, Nf, L, W, F, center, radii) {
  const pts = [
    P,
    P.clone().addScaledVector(D, L * 0.38).addScaledVector(S, W).addScaledVector(Nf, F),
    P.clone().addScaledVector(D, L),
    P.clone().addScaledVector(D, L * 0.38).addScaledVector(S, -W).addScaledVector(Nf, F),
  ];
  const px = (P.x - center.x) / radii.x;
  const py = (P.y - center.y) / radii.y;
  const pz = (P.z - center.z) / radii.z;
  let s = 1;
  for (const q of pts) {
    const vx = (q.x - P.x) / radii.x;
    const vy = (q.y - P.y) / radii.y;
    const vz = (q.z - P.z) / radii.z;
    const A = vx * vx + vy * vy + vz * vz;
    if (A < 1e-12) continue;
    const B = px * vx + py * vy + pz * vz;
    const C = px * px + py * py + pz * pz - 1;
    const disc = B * B - A * C;
    if (disc <= 0) { s = 0; break; }
    const root = (-B + Math.sqrt(disc)) / A;
    if (root < s) s = root;
  }
  return s > 0 ? s : 0;
}

/**
 * 撒一簇叶子：球面均布排布，每片叶子有自己的生长方向、叶面朝向与色调。
 * 底部自遮挡更暗、顶部受光更亮、越靠里越暗 —— 明暗层次全在顶点色里。
 * radii 是这一团的包围椭球半径，叶子只能长在椭球里面。
 */
function sprayLeaves(out, rnd, o) {
  const {
    center, radii, count, inner = 0, tint, lenBase, lenVar, widK, phase, yMin,
    coreK = 0.70, fitK = 1.24, tanK = 0.30, outK = 0.94,
  } = o;
  const UP = new THREE.Vector3(0, 1, 0);
  const total = count + inner;
  // 成簇生长：每 3 片叶子挤在一个方向上，像一簇叶腋 ——
  // 轮廓因此被一簇一簇地切碎，而不是均匀撒开的一地碎叶
  const perGroup = 3;
  const groups = Math.max(1, Math.ceil(total / perGroup));
  // 一整团共用一个色调（和旧版一样），团与团之间再错开明度 ——
  // 否则每片叶子各抽一个颜色，整丛就变成撒了一地彩色纸屑
  const tintCol = new THREE.Color(tint);
  // 碎叶允许探出本体一点（否则叶尖全被本体埋住，等于没有碎叶层），
  // 但不能超出本体扰动的范围 —— 灌木的占地盒要跟旧版一致，路肩家具才不会挤到路面上
  const fitRadii = radii.clone().multiplyScalar(fitK);
  for (let i = 0; i < total; i++) {
    // 前 count 片是外壳叶，后 inner 片是塞在叶丛深处的小叶
    const isInner = i >= count;
    // 球面均布出「簇」的方向，每簇里再散开几片叶子
    const gi = Math.floor(i / perGroup);
    const ga = gi * 2.39996 + phase;
    const gy = 1 - ((gi + 0.5) / groups) * 2;
    const grr = Math.sqrt(Math.max(0, 1 - gy * gy));
    const gdir = new THREE.Vector3(Math.cos(ga) * grr, gy, Math.sin(ga) * grr);
    const gtmp = Math.abs(gdir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP;
    const gA = new THREE.Vector3().crossVectors(gdir, gtmp).normalize();
    const gB = new THREE.Vector3().crossVectors(gdir, gA).normalize();
    const ga2 = rnd() * TAU;
    const spread = 0.34 + rnd() * 0.46;
    const dir = gdir.clone()
      .addScaledVector(gA, Math.cos(ga2) * spread)
      .addScaledVector(gB, Math.sin(ga2) * spread)
      .normalize();
    // 叶柄落点：压在本体表面上（叶尖才露在外面），叶尖朝外挑 ——
    // 整圈轮廓因此被碎叶切碎，又不会留下一片片悬空的叶子
    const at = isInner ? 0.02 + rnd() * 0.26 : coreK * 0.66 + rnd() * 0.20;
    const anchor = new THREE.Vector3(
      center.x + dir.x * radii.x * at,
      center.y + dir.y * radii.y * at,
      center.z + dir.z * radii.z * at,
    );
    // 径向（椭球梯度）与切向：叶子沿表面斜着长成一片片叠着的鳞叶，
    // 叶尖再朝外翘 —— 表面被叶子盖住，轮廓被叶尖切碎。
    const radial = new THREE.Vector3(dir.x / radii.x, dir.y / radii.y, dir.z / radii.z).normalize();
    const tmp = Math.abs(radial.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP;
    const tanA = new THREE.Vector3().crossVectors(radial, tmp).normalize();
    const tanB = new THREE.Vector3().crossVectors(radial, tanA).normalize();
    const spin = rnd() * TAU;
    // 贴片序号由已有的随机量推出：不额外消耗随机数，灌木的形状不受影响
    const tile = leafTileUv(Math.floor((spin / TAU) * 16));
    const tangent = tanA.multiplyScalar(Math.cos(spin)).addScaledVector(tanB, Math.sin(spin));
    // 外壳叶以切向为主、贴着皮壳横向铺开再微微下垂（像挂在枝上）；
    // 心部叶大一些、朝各个方向扎在团心，替掉从前那块多面体内芯 ——
    // 叶缝里透出来的是压暗的叶子，不再是一颗石头
    const D = isInner
      ? tangent.multiplyScalar(0.30).addScaledVector(radial, 0.80 + rnd() * 0.34).normalize()
      : tangent.multiplyScalar(tanK).addScaledVector(radial, outK + rnd() * 0.16)
        .addScaledVector(UP, -0.12).normalize();
    // 叶面朝向：朝外偏上，再绕生长方向随机扭一下
    const outw = new THREE.Vector3().subVectors(anchor, center);
    const outLen = outw.length();
    if (outLen < 1e-6) outw.set(0, 1, 0);
    else outw.multiplyScalar(1 / outLen);
    const want = outw.multiplyScalar(0.78).addScaledVector(UP, 0.46);
    want.addScaledVector(D, -want.dot(D));
    const hasWant = want.lengthSq() > 1e-6;
    if (hasWant) want.normalize();
    const perp = new THREE.Vector3().crossVectors(D, tmp).normalize();
    const perp2 = new THREE.Vector3().crossVectors(D, perp).normalize();
    const roll = (rnd() - 0.5) * 1.3;
    const rollN = perp.multiplyScalar(Math.cos(roll)).addScaledVector(perp2, Math.sin(roll));
    const N = hasWant
      ? want.multiplyScalar(0.82).addScaledVector(rollN, 0.34).normalize()
      : rollN.clone().normalize();
    const S = new THREE.Vector3().crossVectors(N, D).normalize();
    // 尺寸：瘦长的披针形叶（长宽约 2.5:1），太宽就成了纸片
    let L = (lenBase + rnd() * lenVar) * (0.86 + rnd() * 0.26) * (isInner ? 1.22 : 1);
    let W = L * (widK + rnd() * 0.07);
    let F = W * 0.18;
    // 叶片不许长出这一团的体积（连叶尖一起算），灌木占地才不会胀大
    const s = fitBlade(anchor, D, S, N, L, W, F, center, fitRadii);
    if (s <= 0.05) continue;
    L *= s; W *= s; F *= s;
    // 也不许扎到地面以下
    if (D.y < -0.05 && anchor.y + D.y * L < yMin) {
      const k = (yMin - anchor.y) / D.y;
      L = Math.min(L, k); W *= k; F *= k;
    }
    if (L <= 0.012) continue;
    // 明暗：底部自遮挡更暗、顶部受光更亮；越靠里越暗
    const h = Math.min(1, Math.max(0, (anchor.y - (center.y - radii.y)) / (2 * radii.y)));
    const depth = 0.74 + 0.26 * Math.min(1, outLen / 0.8);
    const ao = (0.70 + 0.55 * h) * depth * (0.95 + rnd() * 0.10) * (isInner ? 0.60 : 1);
    const leafTint = tintCol.clone();
    leafTint.offsetHSL((rnd() - 0.5) * 0.055, (rnd() - 0.5) * 0.13, (rnd() - 0.5) * 0.055);
    // 叶基暗、叶尖亮：一片叶自己就有明暗梯度
    leafBlade(out, anchor, D, N, L, W, F,
      leafTint.clone().multiplyScalar(0.88 * ao),
      leafTint.clone().multiplyScalar(1.00 * ao),
      leafTint.clone().multiplyScalar(1.07 * ao), tile);
  }
}

/**
 * 把几何体焊接成索引几何：位置相同的顶点合并成一个。
 * 多面体球默认是非索引的（每个三角面一套顶点），computeVertexNormals
 * 只能算出平直法线 —— 平直着色的大三角面正是「石头」的来源。
 * 焊接之后法线才会跨面平均，整团变成起伏的软面。
 */
function weldSmooth(geo) {
  const pos = geo.attributes.position;
  const map = new Map();
  const index = [];
  const p = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = x.toFixed(5) + ',' + y.toFixed(5) + ',' + z.toFixed(5);
    let k = map.get(key);
    if (k === undefined) {
      k = p.length / 3;
      map.set(key, k);
      p.push(x, y, z);
    }
    index.push(k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(index);
  return g;
}

/**
 * 一团的本体：抖动过的多面体球 —— 和旧版灌木用的是同一套做法。
 * 它负责体积、遮光和叶缝后面的暗部；外面那层碎叶只负责把它的轮廓打碎。
 * 颜色压到叶基色那一档，顶部受光、底部压暗，和外面的叶子接得上，
 * 不会出现「外面一层亮叶、里面一块黑」的断层。
 */
function lobeCore(rnd, center, radii, seed, hex, detail = 0, k = 0.70, jitK = 0.40, dim = 1.0) {
  // detail=0 是 20 面、detail=1 是 80 面；先焊接再算平滑法线
  const g = weldSmooth(ico(1, detail, 0, 0, 0, 0xffffff));
  g.scale(radii.x * k, radii.y * k, radii.z * k);
  g.translate(center.x, center.y, center.z);
  // 强扰动把球面打碎，避免出现光滑的球面轮廓（绿篱要平整，jitK 给小一些）
  jitter(g, radii.x * jitK, seed);
  // 平滑法线：不再是一块块平直的石头，而是一团起伏的软面
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const base = new THREE.Color(hex);
  const span = Math.max(0.02, radii.y * 1.15);
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    // 底部自遮挡更暗、顶部受光更亮，和叶片的明暗规则一致
    const h = Math.min(1, Math.max(0, (pos.getY(i) - (center.y - span)) / (2 * span)));
    const ao = (0.42 + 0.78 * h) * (0.70 + ((i * 37) % 13) / 36);
    // 和叶片同一套 tints、同一档亮度（叶基色），不再是一块深色石头
    // dim：叶层铺在外面的本体要再压暗一档，叶子才浮得出来
    col[i * 3] = base.r * 0.88 * ao * dim;
    col[i * 3 + 1] = base.g * 0.88 * ao * dim;
    col[i * 3 + 2] = base.b * 0.88 * ao * dim;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** 把叶片数组打包成几何体（属性集与其它道具一致：position / normal / uv / color） */
function leafGeometry(out) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  g.setIndex(out.idx);
  g.computeBoundingSphere();
  return g;
}

/**
 * 圆灌木：一丛向外的叶片多边形 + 中心一块压暗的内芯。
 *
 * 团的位置与旧版保持同一套随机量（r / dx / dz / dy / 三个缩放），
 * 因此占地与旧版几乎一致 —— 路边动物读的是 StageKit 的低处顶点，
 * 灌木不能突然长胖把动物挤到路面上。叶子只从团心向外长，
 * 旧的球面轮廓被碎叶轮廓替换掉。
 */
export function bushGeometry(rnd) {
  const out = { pos: [], nrm: [], col: [], uv: [], idx: [] };
  const parts = [];
  const tints = [PAL.deepGreen, PAL.sage, PAL.olive, PAL.grassDark];
  const n = 4 + Math.floor(rnd() * 3);
  // 每一团的参数按旧版的取法一次抽完：团心、体积与旧版完全一致，
  // 灌木的占地不会变（路边动物读的就是 StageKit 的低处顶点）。
  const lobes = [];
  for (let i = 0; i < n; i++) {
    const r = 0.22 + rnd() * 0.18;
    const dx = (rnd() - 0.5) * 0.68;
    const dz = (rnd() - 0.5) * 0.68;
    const dy = r * (0.72 + rnd() * 0.58);
    const sx = 1.00 + rnd() * 0.40;
    const sy = 0.80 + rnd() * 0.30;
    const sz = 1.00 + rnd() * 0.40;
    const tint = Math.floor(rnd() * tints.length);
    lobes.push({ r, dx, dy, dz, sx, sy, sz, tint });
  }
  // 面数预算：每团 68 个三角面。
  // 内芯一律用低模（20 面），省下来的预算全部换成叶子：
  // 一半是贴在壳上的外壳叶，一半是塞在丛心的内层叶 ——
  // 叶缝里露出来的是压暗的叶子，不再是一颗光滑的绿球。
  const cap = n * 68;
  const coreTris = n * 20;
  const leafTotal = Math.max(n * 8, Math.floor((cap - coreTris) / 2));
  const outer = Math.max(6, Math.floor((leafTotal / n) * 0.62));
  const inner = Math.max(4, Math.floor(leafTotal / n) - outer);
  for (let i = 0; i < n; i++) {
    const L0 = lobes[i];
    // 椭球半径 = 旧版球体的缩放半径 + 旧版抖动余量，包围盒因此与旧版同量级
    const radii = new THREE.Vector3(
      L0.r * (0.88 * L0.sx + 0.09) * 0.88,
      L0.r * (0.88 * L0.sy + 0.09) * 0.91,
      L0.r * (0.88 * L0.sz + 0.09) * 0.84,
    );
    const center = new THREE.Vector3(L0.dx, L0.dy, L0.dz);
    // 本体：抖动多面体球，体积与遮光都交给它（压暗，只当叶丛的阴影）
    parts.push(lobeCore(rnd, center, radii, 7 + i * 13, tints[L0.tint], 0, 0.46));
    // 碎叶：外壳叶切碎轮廓，丛心叶堵住叶缝
    sprayLeaves(out, rnd, {
      center, radii, count: outer, inner, tint: tints[L0.tint], coreK: 0.70,
      lenBase: 0.150, lenVar: 0.046, widK: 0.42,
      phase: i * 0.83 + rnd() * 0.5, yMin: -0.05,
    });
  }
  parts.push(leafGeometry(out));
  return merge(parts);
}

/**
 * 草丛 / 路肩野花。
 * 每根草叶都有弯曲、自重造成的下垂、根暗尖亮的渐变，同一丛里还夹着干枯的旧叶；
 * 野花是花心加一圈花瓣，近看不再是几颗八面体。
 */
export function tuftGeometry(rnd, withFlowers) {
  const parts = [];
  const blades = withFlowers ? 5 : 6;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * TAU + rnd() * 0.55;
    const len = 0.30 + rnd() * 0.34;
    const bend = 0.18 + rnd() * 0.32;
    const w = 0.038 + rnd() * 0.018;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const pos = [];
    const uv = [];
    const idx = [];
    const arr = [];
    const steps = 3;
    // 每根草叶自带色调：根部深、尖端亮；偶尔有一根是干枯发黄的旧叶
    const col = new THREE.Color(rnd() > 0.55 ? PAL.sage : PAL.olive);
    const dry = rnd() < 0.20;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const y = len * t * (1 - 0.26 * t);        // 叶尖因自重略垂
      const off = bend * t * t;
      const hw = w * (1 - t * 0.88);
      pos.push(-dz * hw - dx * off, y, dx * hw - dz * off);
      pos.push(dz * hw - dx * off, y, -dx * hw - dz * off);
      uv.push(0, t, 1, t);
      const shade = 0.58 + 0.66 * t;
      const r = dry ? col.r * shade + 0.13 * t : col.r * shade;
      const g = dry ? col.g * shade + 0.08 * t : col.g * shade;
      const b = dry ? col.b * shade * 0.82 : col.b * shade;
      arr.push(r, g, b, r, g, b);
    }
    for (let s = 0; s < steps; s++) {
      const a0 = s * 2;
      idx.push(a0, a0 + 2, a0 + 1, a0 + 1, a0 + 2, a0 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(arr, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    parts.push(g);
  }
  if (withFlowers) {
    const tints = [0xf2d06b, 0xf2704a, 0xe8e2f0, 0xd9699c, 0xf6f1d6];
    for (let i = 0; i < 3; i++) {
      const a = rnd() * TAU;
      const r = 0.10 + rnd() * 0.14;
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const cy = 0.26 + rnd() * 0.18;
      const tint = tints[Math.floor(rnd() * tints.length)];
      parts.push(oct(0.026, cx, cy, cz, tint));
      for (const p of petalFan(rnd, cx, cy, cz, tint, 0.075, 4)) parts.push(p);
    }
  }
  return merge(parts);
}

/** 沙滩小屋：条纹木板 + 双坡瓦顶 */
export function hutGeometry(rnd, accent) {
  const parts = [];
  const w = 1.9;
  const d = 1.7;
  const h = 1.5;
  const planks = 4;
  for (let i = 0; i < planks; i++) {
    const pw = w / planks;
    const x = -w / 2 + pw * (i + 0.5);
    parts.push(box(pw * 0.94, h, d, x, h / 2, 0, i % 2 ? accent : PAL.cream));
  }
  parts.push(box(w + 0.1, 0.12, d + 0.1, 0, 0.04, 0, PAL.stoneDark));
  for (const s of [-1, 1]) {
    const g = box(w + 0.34, 0.1, d * 0.78, 0, 0, 0, s < 0 ? PAL.roofTile : PAL.terracottaDark);
    g.rotateX(s * Math.atan2(0.85, d * 0.5));
    g.translate(0, h + 0.52, s * d * 0.26);
    parts.push(g);
  }
  parts.push(box(w + 0.36, 0.12, 0.18, 0, h + 0.95, 0, PAL.terracotta));
  parts.push(box(0.52, 1.05, 0.06, -0.35, 0.52, d / 2 + 0.02, PAL.tealDark));
  parts.push(box(0.44, 0.4, 0.05, 0.42, 0.95, d / 2 + 0.02, PAL.glass));
  return merge(parts);
}

/** 躺椅 */
export function loungerGeometry() {
  const parts = [];
  parts.push(box(0.58, 0.06, 1.28, 0, 0.42, 0.06, PAL.cream));
  const back = box(0.58, 0.06, 0.62, 0, 0, 0, PAL.cream);
  back.rotateX(-0.85);
  back.translate(0, 0.62, -0.62);
  parts.push(back);
  for (const sx of [-1, 1]) {
    parts.push(box(0.06, 0.4, 0.9, sx * 0.25, 0.2, 0, PAL.wood));
  }
  parts.push(box(0.62, 0.06, 0.16, 0, 0.4, 0.72, PAL.coral));
  return merge(parts);
}


/* ─────────────────────────────────────────────────────────────
 * 路边道具库：长椅、花箱、系柱、自行车架、自行车、垃圾桶、路牌、
 * 邮筒、绿篱、咖啡桌椅、栅栏、遮阳篷、晾衣绳、盆栽。
 *
 * 质感做法：每个构件用「受光盒体」着色（顶面提亮 / 底面压暗 / 侧面微亮），
 * 再用圆柱、球冠、锥形盆等真实曲面补圆润度。全部走顶点色，
 * 因此可以被并进任意已有的 kit.add 批次，不增加 draw call。
 * ───────────────────────────────────────────────────────────── */

/**
 * 受光盒体：顶面提亮、底面压暗、侧面轻微提亮。
 * 不用真实倒角也能读出厚度与高光，代价只有普通 box 的顶点色开销。
 */
export function litBox(w, h, d, x = 0, y = 0, z = 0, hex = 0xffffff, opt = {}) {
  const { top = 0.16, bottom = 0.18, side = 0.06 } = opt;
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const base = new THREE.Color(hex);
  const nrm = g.attributes.normal;
  const pos = g.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const ny = nrm.getY(i);
    const k = ny > 0.5 ? 1 + top : ny < -0.5 ? 1 - bottom : 1 + side;
    c.copy(base).multiplyScalar(k);
    // 封顶 0.985：换色材质用 “min(channel) > 0.995” 判定纯白顶点，不能被高光推过阈值
    arr[i * 3] = Math.min(c.r, 0.985);
    arr[i * 3 + 1] = Math.min(c.g, 0.985);
    arr[i * 3 + 2] = Math.min(c.b, 0.985);
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/**
 * 一圈小花瓣：每片一枚三角面。
 * 八面体当花太"几何"，真花瓣有缺口、有高低，远看才有花的质感。
 */
function petalFan(rnd, cx, cy, cz, color, size, count = 4) {
  const parts = [];
  const c = new THREE.Color(color);
  for (let p = 0; p < count; p++) {
    const pa = (p / count) * TAU + rnd() * 0.45;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      cx + Math.cos(pa) * size * 0.55, cy, cz + Math.sin(pa) * size * 0.55,
      cx + Math.cos(pa + 0.85) * size, cy + size * 0.20, cz + Math.sin(pa + 0.85) * size,
      cx + Math.cos(pa - 0.85) * size, cy + size * 0.15, cz + Math.sin(pa - 0.85) * size,
    ], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute([
      c.r * 0.80, c.g * 0.80, c.b * 0.80,
      c.r, c.g, c.b,
      c.r * 0.80, c.g * 0.80, c.b * 0.80,
    ], 3));
    g.setIndex([0, 1, 2]);
    g.computeVertexNormals();
    parts.push(g);
  }
  return parts;
}

/** 低矮花丛：几团压扁的球冠 + 有花瓣的野花 */
function bloomClump(rnd, hex, scale = 1) {
  const parts = [];
  const n = 2 + Math.floor(rnd() * 2);
  for (let i = 0; i < n; i++) {
    const r = (0.19 + rnd() * 0.1) * scale;
    const g = ico(r, 0, 0, 0, 0, hex);
    g.scale(1.1, 0.78, 1.1);
    g.translate((rnd() - 0.5) * 0.26 * scale, r * 0.7, (rnd() - 0.5) * 0.26 * scale);
    parts.push(g);
  }
  // 花头：花心 + 四片花瓣，颜色在暖色区间里挑
  const tints = [PAL.coral, PAL.mustard, 0xe8e2f0, PAL.terracotta, 0xd9699c, 0xf6f1d6];
  for (let i = 0; i < 3; i++) {
    const a = rnd() * TAU;
    const r = 0.055 * scale;
    const cx = Math.cos(a) * 0.2 * scale;
    const cz = Math.sin(a) * 0.2 * scale;
    const cy = 0.23 * scale + rnd() * 0.09;
    const tint = tints[Math.floor(rnd() * tints.length)];
    parts.push(oct(r * 0.46, cx, cy, cz, tint));
    for (const p of petalFan(rnd, cx, cy, cz, tint, r * 1.5, 4)) parts.push(p);
  }
  return merge(parts);
}

/** 长椅：铸铁弯腿 + 木板条座面 + 斜靠背 + 扶手 */
export function benchProp(rnd, opt = {}) {
  const len = opt.len ?? 1.72;
  const wood = opt.wood ?? PAL.wood;
  const wood2 = opt.wood2 ?? PAL.woodLight;
  const parts = [];
  for (const sx of [-1, 1]) {
    const lx = sx * (len / 2 - 0.13);
    parts.push(litBox(0.075, 0.46, 0.46, lx, 0.23, 0, PAL.darkMetal, { top: 0.34, side: 0.12 }));
    parts.push(litBox(0.075, 0.66, 0.075, lx, 0.8, -0.2, PAL.darkMetal, { top: 0.34, side: 0.12 }));
  }
  // 木条：每条的色差不同，有的被海风晒得发白（做旧）
  const weathered = (hex, k) => new THREE.Color(hex).lerp(new THREE.Color(0x9c917d), k).getHex();
  for (let i = 0; i < 3; i++) {
    parts.push(litBox(len, 0.05, 0.13, 0, 0.455, -0.16 + i * 0.16,
      weathered(i % 2 ? wood : wood2, rnd() * 0.36), { top: 0.22, bottom: 0.24 }));
  }
  for (let i = 0; i < 2; i++) {
    const back = litBox(len, 0.11, 0.045, 0, 0, 0,
      weathered(i % 2 ? wood : wood2, rnd() * 0.44), { top: 0.18, bottom: 0.2 });
    back.rotateX(-0.17);
    back.translate(0, 0.65 + i * 0.155, -0.245 + i * 0.026);
    parts.push(back);
  }
  for (const sx of [-1, 1]) {
    const lx = sx * (len / 2 - 0.13);
    parts.push(litBox(0.055, 0.055, 0.46, lx, 0.66, -0.03, PAL.darkMetal, { top: 0.34, side: 0.12 }));
    parts.push(cyl(0.032, 0.032, 0.22, 4, lx, 0.56, 0.18, PAL.darkMetal));
  }
  return merge(parts);
}

/** 花箱 / 花盆：收口木箱 + 土面 + 花丛 */
export function planterProp(rnd, opt = {}) {
  const w = opt.w ?? 0.88;
  const d = opt.d ?? 0.5;
  const h = opt.h ?? 0.52;
  const parts = [];
  parts.push(litBox(w, h, d, 0, h / 2, 0, opt.box ?? PAL.wood, { top: 0.2, bottom: 0.22 }));
  parts.push(litBox(w + 0.08, 0.075, d + 0.08, 0, h + 0.012, 0, opt.rim ?? PAL.woodLight, { top: 0.26 }));
  parts.push(litBox(w - 0.16, 0.06, d - 0.16, 0, h + 0.03, 0, 0x4a3a2c, { top: 0.1 }));
  parts.push(bloomClump(rnd, opt.green ?? PAL.deepGreen, 1.05).translate(-w * 0.24, h + 0.05, 0));
  parts.push(bloomClump(rnd, opt.green2 ?? PAL.sage, 0.9).translate(w * 0.26, h + 0.05, 0.03));
  // 垂下来的枝条：花箱边缘常见的垂吊植物，箱体不再是一块光板
  for (let i = 0; i < 2; i++) {
    const a = (i / 2) * TAU + rnd() * 0.8;
    const len = 0.14 + rnd() * 0.16;
    parts.push(tubePath([
      new THREE.Vector3(Math.cos(a) * 0.10, h + 0.05, Math.sin(a) * 0.10),
      new THREE.Vector3(Math.cos(a) * 0.15, h + 0.05 - len * 0.55, Math.sin(a) * 0.15),
      new THREE.Vector3(Math.cos(a) * 0.17, h + 0.05 - len, Math.sin(a) * 0.17),
    ], [0.012, 0.009, 0.005], 3, opt.green2 ?? PAL.sage));
  }
  return merge(parts);
}

/** 盆栽：陶盆 + 观叶植物 */
export function pottedPlantProp(rnd, opt = {}) {
  const parts = [];
  const pot = opt.pot ?? PAL.terracotta;
  parts.push(cyl(0.19, 0.14, 0.3, 7, 0, 0.15, 0, pot));
  parts.push(cyl(0.21, 0.19, 0.055, 7, 0, 0.31, 0, opt.rim ?? PAL.terracottaDark));
  parts.push(cyl(0.17, 0.17, 0.04, 7, 0, 0.33, 0, 0x4a3a2c));
  const greens = opt.greens ?? [PAL.deepGreen, PAL.olive, PAL.sage];
  // 观叶植物：两丛交叠的叶子，不是一团绿色的球
  const leafOut = { pos: [], nrm: [], col: [], uv: [], idx: [] };
  for (let c = 0; c < 3; c++) {
    const a = c * 2.1 + rnd() * 0.5;
    sprayLeaves(leafOut, rnd, {
      center: new THREE.Vector3(Math.cos(a) * 0.085, 0.50 + rnd() * 0.05, Math.sin(a) * 0.085),
      radii: new THREE.Vector3(0.20, 0.22, 0.20),
      count: 11, inner: 5, tint: greens[c % greens.length], coreK: 0.52,
      lenBase: 0.160, lenVar: 0.046, widK: 0.50,
      phase: rnd() * 0.9, yMin: 0.36,
    });
  }
  parts.push(leafGeometry(leafOut));
  // 三角梅：几根攀爬的细枝 + 紫红色苞片
  const bracts = opt.bracts ?? [0xc2308a, 0xd94f9a, 0xa82a72];
  for (let s = 0; s < 2; s++) {
    const a = (s / 2) * TAU + rnd() * 0.7;
    const lean = 0.20 + rnd() * 0.26;
    const top = 0.66 + rnd() * 0.30;
    const pts = [
      new THREE.Vector3(0, 0.36, 0),
      new THREE.Vector3(Math.cos(a) * lean * 0.4, 0.36 + (top - 0.36) * 0.5, Math.sin(a) * lean * 0.4),
      new THREE.Vector3(Math.cos(a) * lean, top, Math.sin(a) * lean),
    ];
    parts.push(tubePath(pts, [0.015, 0.010, 0.005], 3, 0x6d7a4a));
    const count = 3 + Math.floor(rnd() * 2);
    for (let i = 0; i < count; i++) {
      const t = 0.25 + 0.75 * (i / Math.max(1, count - 1));
      const p = t < 0.6
        ? pts[0].clone().lerp(pts[1], t / 0.6)
        : pts[1].clone().lerp(pts[2], (t - 0.6) / 0.4);
      const c = new THREE.Color(bracts[Math.floor(rnd() * bracts.length)]);
      const sz = 0.042 + rnd() * 0.028;
      const pa = rnd() * TAU;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([
        p.x, p.y, p.z,
        p.x + Math.cos(pa) * sz, p.y + sz * 0.75, p.z + Math.sin(pa) * sz,
        p.x + Math.cos(pa + 2.09) * sz, p.y + sz * 0.55, p.z + Math.sin(pa + 2.09) * sz,
      ], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute([
        c.r * 0.78, c.g * 0.78, c.b * 0.78,
        c.r, c.g, c.b,
        c.r * 0.78, c.g * 0.78, c.b * 0.78,
      ], 3));
      g.setIndex([0, 1, 2]);
      g.computeVertexNormals();
      parts.push(g);
    }
  }
  return merge(parts);
}

/** 系柱路灯：矮柱 + 暖色灯带 + 柱帽 */
export function bollardProp(rnd, opt = {}) {
  const parts = [];
  parts.push(cyl(0.12, 0.16, 0.1, 6, 0, 0.05, 0, PAL.stoneDark));
  parts.push(cyl(0.075, 0.095, 0.84, 6, 0, 0.46, 0, opt.body ?? PAL.darkMetal));
  parts.push(cyl(0.098, 0.098, 0.15, 6, 0, 0.95, 0, opt.glow ?? 0xffe0a8));
  parts.push(cyl(0.108, 0.07, 0.1, 6, 0, 1.06, 0, opt.cap ?? PAL.darkMetal));
  return merge(parts);
}

/** 自行车架：倒 U 形钢管 + 底座 */
export function bikeRackProp(rnd, opt = {}) {
  const parts = [];
  for (let i = 0; i < 2; i++) {
    const x = -0.42 + i * 0.84;
    const pts = [
      new THREE.Vector3(x, 0, -0.32),
      new THREE.Vector3(x, 0.58, -0.32),
      new THREE.Vector3(x, 0.66, -0.2),
      new THREE.Vector3(x, 0.66, 0.2),
      new THREE.Vector3(x, 0.58, 0.32),
      new THREE.Vector3(x, 0, 0.32),
    ];
    parts.push(tubePath(pts, pts.map(() => 0.034), 4, opt.metal ?? PAL.darkMetal));
    for (const sz of [-0.32, 0.32]) {
      parts.push(litBox(0.13, 0.04, 0.13, x, 0.02, sz, opt.metal ?? PAL.darkMetal, { top: 0.34 }));
    }
  }
  return merge(parts);
}

/** 停放的自行车：两只车轮 + 车架三角 + 车把 */
export function bikeProp(rnd, opt = {}) {
  const parts = [];
  const frame = opt.frame ?? PAL.teal;
  const r = 0.31;
  for (const wx of [-0.5, 0.5]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * TAU;
      pts.push(new THREE.Vector3(wx, r + Math.sin(a) * r, Math.cos(a) * r));
    }
    parts.push(tubePath(pts, pts.map(() => 0.024), 3, PAL.darkMetal));
  }
  const bar = (x0, y0, z0, x1, y1, z1, rr = 0.026, hex = frame) => {
    parts.push(tubePath([
      new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1),
    ], [rr, rr], 3, hex));
  };
  bar(-0.5, r, 0, 0.02, r + 0.4, 0);
  bar(0.02, r + 0.4, 0, 0.5, r, 0);
  bar(-0.5, r, 0, 0.5, r, 0);
  bar(0.02, r + 0.4, 0, -0.12, r + 0.46, 0, 0.03, PAL.darkMetal);
  parts.push(litBox(0.24, 0.06, 0.11, -0.13, r + 0.5, 0, PAL.darkMetal, { top: 0.3 }));
  parts.push(litBox(0.07, 0.06, 0.42, 0.04, r + 0.46, 0, PAL.darkMetal, { top: 0.3 }));
  return merge(parts);
}

/** 垃圾桶：锥形桶身 + 顶盖 + 投口 */
export function binProp(rnd, opt = {}) {
  const body = opt.body ?? 0x4b535c;
  const rim = opt.rim ?? 0x39414a;
  const parts = [];
  parts.push(cyl(0.21, 0.17, 0.76, 8, 0, 0.38, 0, body));
  parts.push(cyl(0.235, 0.235, 0.06, 8, 0, 0.79, 0, rim));
  parts.push(cyl(0.15, 0.22, 0.1, 8, 0, 0.85, 0, rim));
  parts.push(litBox(0.24, 0.1, 0.05, 0, 0.6, -0.195, 0x22262c, { top: 0.2 }));
  parts.push(cyl(0.225, 0.225, 0.035, 8, 0, 0.03, 0, 0x33383f));
  return merge(parts);
}

/** 路牌：立杆 + 两块方向牌 + 顶灯 */
export function signPostProp(rnd, opt = {}) {
  const parts = [];
  parts.push(cyl(0.05, 0.07, 2.3, 5, 0, 1.15, 0, PAL.darkMetal));
  parts.push(cyl(0.11, 0.14, 0.1, 6, 0, 0.05, 0, PAL.stoneDark));
  parts.push(litBox(0.8, 0.2, 0.042, 0.3, 1.94, 0, opt.a ?? PAL.tealDark, { top: 0.2, bottom: 0.16 }));
  parts.push(litBox(0.64, 0.17, 0.042, -0.24, 1.67, 0.02, opt.b ?? PAL.terracottaDark, { top: 0.2, bottom: 0.16 }));
  parts.push(cyl(0.055, 0.055, 0.06, 5, 0, 2.32, 0, PAL.mustard));
  return merge(parts);
}

/** 邮筒：圆角桶身 + 拱顶 + 投信口 */
export function postBoxProp(rnd, opt = {}) {
  const hex = opt.body ?? 0xc05a3c;
  const parts = [];
  parts.push(cyl(0.24, 0.26, 1.0, 8, 0, 0.5, 0, hex));
  const dome = new THREE.SphereGeometry(0.24, 8, 4);
  dome.scale(1, 0.52, 1);
  dome.translate(0, 1.0, 0);
  parts.push(paint(dome, hex));
  parts.push(cyl(0.27, 0.29, 0.08, 8, 0, 0.04, 0, 0x33383f));
  parts.push(litBox(0.3, 0.09, 0.05, 0, 0.8, -0.225, 0x22262c, { top: 0.2 }));
  parts.push(litBox(0.28, 0.22, 0.03, 0, 0.53, -0.232, opt.plate ?? 0xe8e2d4, { top: 0.22 }));
  return merge(parts);
}

/**
 * 绿篱：修剪过的一整条绿墙 —— 7 团本体在长度上互相重叠成连续的一条，
 * 外面再贴一层毛边碎叶把轮廓打碎。
 * 长度、颜色语义与石基座不变：每一团的横向参数仍按旧版的取法抽出，
 * 因此绿篱的占地（路肩家具占位盒读的就是它）与旧版一致。
 */
export function hedgeProp(rnd, opt = {}) {
  const len = opt.len ?? 2.3;
  const greens = opt.greens ?? [PAL.deepGreen, PAL.sage, PAL.olive];
  const out = { pos: [], nrm: [], col: [], uv: [], idx: [] };
  const parts = [];
  const n = 7;
  // 先把每一团的参数按旧版的取法一次抽完（横向位置与体积和旧版逐字一致；
  // sy / dy 是纵向参数，修平之后不再使用，但保留抽取以免打乱后面的随机序列）
  const clumps = [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const r = 0.19 + rnd() * 0.13;
    const sx = 1.05 + rnd() * 0.35;
    const sy = 0.78 + rnd() * 0.30;
    const sz = 1.0 + rnd() * 0.3;
    const dx = (rnd() - 0.5) * 0.12;
    const dy = r * (0.62 + rnd() * 0.34);
    const dz = (rnd() - 0.5) * 0.24;
    clumps.push({ t, r, sx, sy, sz, dx, dy, dz, tint: greens[i % greens.length] });
  }
  // 面数预算：每团 68 个三角面（石基座 12 面另算）。
  // 本体一律低模（20 面），省下的预算全部换成贴在墙面上的叶子。
  const cap = 480;
  const coreTris = n * 20;
  const leafTotal = Math.max(n * 6, Math.floor((cap - coreTris) / 2));
  const perLobe = Math.max(5, Math.floor(leafTotal / n));
  for (let i = 0; i < n; i++) {
    const c = clumps[i];
    // 纵向统一修到差不多高：旧版每团各长各的，整条看是一串高低不平的球；
    // 修剪过的绿篱是一条连续平整的绿墙，只在顶面留一点起伏
    const ry = 0.25 + rnd() * 0.05;
    const top = 0.53 + rnd() * 0.08;
    const center = new THREE.Vector3((c.t - 0.5) * len + c.dx, top - ry * 0.82, c.dz);
    // 本体在长度方向给足重叠（0.40 > 团距 0.33），7 团连成一条没有深谷的绿墙；
    // 横向与纵向仍按旧版取法，占地不变
    const radii = new THREE.Vector3(
      Math.max(0.40, c.r * (0.88 * c.sx + 0.08) * 0.93),
      ry,
      c.r * (0.88 * c.sz + 0.08) * 0.84,
    );
    // 本体：抖动多面体，体积与遮光都交给它（压暗，只当叶墙的底色）
    parts.push(lobeCore(rnd, center, radii, 31 + i * 17, greens[0], 0, 0.82, 0.18, 0.75));
    // 叶层：贴着墙面铺开的大叶片，叶尖微微挑起 —— 修剪过的绿篱是一整面叶子，
    // 不是一颗颗球上插几根刺。叶片分布用的椭球比本体短一些，叶子才不会甩出两端
    const leafRadii = new THREE.Vector3(0.30, ry, radii.z);
    sprayLeaves(out, rnd, {
      center, radii: leafRadii, count: perLobe, inner: 0, tint: c.tint,
      coreK: 1.22, fitK: 1.55, tanK: 0.92, outK: 0.35,
      lenBase: 0.190, lenVar: 0.050, widK: 0.27,
      phase: i * 0.91 + rnd() * 0.5, yMin: 0.04,
    });
  }
  parts.push(leafGeometry(out));
  parts.push(litBox(len + 0.12, 0.13, 0.36, 0, 0.065, 0, opt.kerb ?? PAL.stoneDark, { top: 0.24 }));
  return merge(parts);
}

/** 咖啡桌椅 + 遮阳伞 */
export function cafeSetProp(rnd, opt = {}) {
  const parts = [];
  const seat = opt.seat ?? PAL.teal;
  parts.push(cyl(0.42, 0.42, 0.05, 10, 0, 0.72, 0, opt.top ?? PAL.cream));
  parts.push(cyl(0.05, 0.06, 0.7, 6, 0, 0.36, 0, PAL.darkMetal));
  parts.push(cyl(0.22, 0.26, 0.05, 8, 0, 0.03, 0, PAL.darkMetal));
  for (const a of [0.62, 3.76]) {
    const cx = Math.cos(a) * 0.78;
    const cz = Math.sin(a) * 0.78;
    const ry = -a - Math.PI / 2;
    parts.push(place(litBox(0.4, 0.05, 0.4, 0, 0, 0, seat, { top: 0.22 }), 0, ry, 0, cx, 0.44, cz));
    parts.push(place(litBox(0.4, 0.42, 0.05, 0, 0, 0, seat, { top: 0.18 }), 0, ry, 0, cx, 0.66, cz - 0.18));
    for (const [sx, sz] of [[-0.15, -0.15], [0.15, -0.15], [-0.15, 0.15], [0.15, 0.15]]) {
      const ox = sx * Math.cos(ry) + sz * Math.sin(ry);
      const oz = -sx * Math.sin(ry) + sz * Math.cos(ry);
      parts.push(place(cyl(0.024, 0.024, 0.44, 4, 0, 0, 0, PAL.darkMetal), 0, ry, 0, cx + ox, 0.22, cz + oz));
    }
  }
  parts.push(cyl(0.04, 0.05, 2.3, 6, 0, 1.15, 0, PAL.woodLight));
  parts.push(move(canopyGeometry(1.24, 0.5,
    opt.stripes ?? [PAL.teal, PAL.cream, PAL.teal, PAL.cream, PAL.teal, PAL.cream]), 0, 2.26, 0));
  parts.push(cyl(0.19, 0.23, 0.07, 8, 0, 0.035, 0, PAL.stoneDark));
  return merge(parts);
}

/** 木栅栏段 */
export function fenceProp(rnd, opt = {}) {
  const len = opt.len ?? 3.4;
  const h = opt.h ?? 1.05;
  const parts = [];
  const posts = opt.posts ?? 3;
  for (let i = 0; i < posts; i++) {
    const x = -len / 2 + (len / (posts - 1)) * i;
    parts.push(cyl(0.07, 0.085, h, 5, x, h / 2, 0, opt.post ?? PAL.wood));
  }
  for (const y of [0.38, 0.8]) {
    parts.push(litBox(len, 0.07, 0.05, 0, y * h, 0, opt.rail ?? PAL.woodLight, { top: 0.22, bottom: 0.18 }));
  }
  return merge(parts);
}

/** 遮阳篷：四根立柱 + 斜顶布 + 波浪檐 */
export function awningProp(rnd, opt = {}) {
  const w = opt.w ?? 2.7;
  const d = opt.d ?? 1.9;
  const h = opt.h ?? 2.35;
  const cloth = opt.cloth ?? PAL.coral;
  const parts = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(cyl(0.055, 0.065, h, 5, sx * w / 2, h / 2, sz * d / 2, PAL.darkMetal));
    }
  }
  const roof = litBox(w + 0.32, 0.05, d + 0.22, 0, 0, 0, cloth, { top: 0.22, bottom: 0.26 });
  roof.rotateX(0.17);
  roof.translate(0, h + 0.07, 0);
  parts.push(roof);
  parts.push(litBox(w + 0.32, 0.2, 0.04, 0, h - 0.12, d / 2 + 0.12, cloth, { top: 0.2, bottom: 0.22 }));
  parts.push(litBox(w + 0.36, 0.06, 0.1, 0, h + 0.15, -d / 2 - 0.03, opt.trim ?? PAL.cream, { top: 0.22 }));
  return merge(parts);
}

/** 晾衣绳：两根木杆 + 垂绳 + 几件衣物 */
export function clotheslineProp(rnd, opt = {}) {
  const len = opt.len ?? 5.6;
  const h = opt.h ?? 2.15;
  const parts = [];
  for (const sx of [-1, 1]) {
    parts.push(cyl(0.055, 0.075, h, 5, sx * len / 2, h / 2, 0, PAL.wood));
    parts.push(cyl(0.14, 0.18, 0.08, 6, sx * len / 2, 0.04, 0, PAL.stoneDark));
  }
  const pts = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    pts.push(new THREE.Vector3(-len / 2 + len * t, h - 0.08 - Math.sin(Math.PI * t) * 0.24, 0));
  }
  parts.push(tubePath(pts, pts.map(() => 0.018), 3, PAL.darkMetal));
  const shirts = [PAL.teal, PAL.cream, PAL.coral, PAL.navy];
  for (let i = 0; i < 4; i++) {
    const p = pts[Math.round((0.16 + i * 0.22) * 6)];
    const c = litBox(0.34, 0.46, 0.03, 0, 0, 0, shirts[i % shirts.length], { top: 0.2, bottom: 0.2 });
    c.translate(p.x, p.y - 0.27, (rnd() - 0.5) * 0.06);
    parts.push(c);
  }
  return merge(parts);
}
