// 现代城市 / 黄昏城市 / 夜晚霓虹 / 雨天城市（Stage 1 / 5 / 6 / 7，共用 set: 'city'）。
//
// 一套几何服务四种光照：白天靠体块 / 玻璃 / 细节，夜里靠 mats.window 的亮窗与 mats.neon 的霓虹。
//
// 两个关键技术点：
// 1) 贴坡：靠山一侧（z > 6.8）是上坡地形，坡面高度随世界 x 以 crestRise() 起伏。
//    所以城市材质都注入一段顶点位移：每个构件按自身所在的 x 计算坡面抬升，
//    合并后的几何因此能精确贴合坡地（刚性构件整体抬升，贴地长条逐顶点跟随）。
// 2) 预算：整套布景只有 6 次 kit.add，所以每类构件先 merge() 成一个几何再实例化一次。
//    合并几何里每个构件用 aBase 属性记录自己的 x（刚性取中心 x，长条取逐顶点 x）。
import * as THREE from 'three';
import { mulberry32, TAU } from '../../../core/math.js';
import { terrainHeight, crestRise } from '../../layout.js';
import { PAL, merge, box, cyl, ico, oct, tubePath, place, paint, jitter, surfaceFinish } from '../kitlib.js';
import {
  palmGeometry, bushGeometry, benchProp, planterProp, bollardProp, bikeRackProp,
  binProp, signPostProp, postBoxProp, hedgeProp,
} from '../props.js';
import { attachBotany, foliageDepth, broadleafTree } from '../botany.js';
import { REST_X, facadeEnsure, facadeSurface } from '../buildings.js';
import { marketSigns, printNeon, bladeArt, posterArt } from '../nightMarket.js';
import { cityWindowTextures } from '../windowAtlas.js';
import { placeRestaurants } from './restaurants.js';
import { archSpandrel, facing, stoneArch } from '../masonry.js';

/* ───────────────── 配色 ───────────────── */

const WALL = [0xd7d2c8, 0xc4c8ce, 0xe4ded1, 0xadb4bd, 0xcfc3ae, 0xbfc4c8];
const ACCENT = [0x2f7d75, 0xc05a3c, 0xd89a32, 0x35506b, 0x7a4b63, 0x9d3b3b];
const NEON = [0xf2676f, 0x3fd6c6, 0xefb862, 0x8d7ad2, 0xdd82bd, 0x74d79a];
const TRIM = 0x8d8a83;
const PLINTH = 0x6b675f;
const SKIRT = 0x8a8378;
const ROOF = 0x8f9399;
const PODSTONE = 0xb2a998;    // 裙楼基座 / 檐口石材
const GLASSPANE = 0x9dbacb;
const SIGNBAND = 0x3f4853;    // 裙楼招牌带底板

/* ───────────────── 立面材质类别 ─────────────────
 * 城市的构件色不在通用调色板里，这里按色值给出立面材质类别：
 * 石材线脚 / 基座走"砌块缝隙"，墙面涂料走"抹灰"，金属与招牌带保持素面。 */
const F_STONE = ['stone', 0.86, 0.72];
const F_PLAIN = ['plain', 0.9, 0.0];
const CITY_FACADE = {
  [PODSTONE]: F_STONE,
  [TRIM]: F_STONE,
  [PLINTH]: F_STONE,
  [SKIRT]: F_STONE,
  0xd1c2aa: F_STONE, 0xded0b7: F_STONE, 0xc4b59f: F_STONE, 0xb7a588: F_STONE,
  [SIGNBAND]: F_PLAIN,
  [ROOF]: F_PLAIN,
  0x4a515a: F_PLAIN,
  0x2f7d75: F_PLAIN, 0xc05a3c: F_PLAIN, 0xd89a32: F_PLAIN,
  0x35506b: F_PLAIN, 0x7a4b63: F_PLAIN, 0x9d3b3b: F_PLAIN,
};

/* ───────────────── 坡面位移（顶点着色器） ───────────────── */

const CREST_CHUNK = [
  'attribute float aBase;',
  'float cityWrapSigned( float v, float p ) {',
  '  float m = mod( v, p );',
  '  if ( m < 0.0 ) m += p;',
  '  return m > p * 0.5 ? m - p : m;',
  '}',
  'float cityCrest( float wx ) {',
  '  float d = abs( cityWrapSigned( wx - 320.0, 480.0 ) );',
  '  return d < 120.0 ? 3.5 * ( 1.0 + cos( 3.14159265358979 * d / 120.0 ) ) : 0.0;',
  '}',
].join('\n');

function patchCrest(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + CREST_CHUNK)
    .replace(
      '#include <begin_vertex>',
      [
        '#include <begin_vertex>',
        '#ifdef USE_INSTANCING',
        '  transformed.y += cityCrest( instanceMatrix[3].x + aBase );',
        '#else',
        '  transformed.y += cityCrest( aBase );',
        '#endif',
      ].join('\n'),
    );
}

/** 克隆一份带坡面位移的材质（夜景参数仍由 mats.setNight 驱动，这里每帧同步） */
function crestMaterial(base, key, shared = null) {
  const m = base.clone();
  m.onBeforeCompile = (shader) => {
    patchCrest(shader);
    if (key === 'body') {
      surfaceFinish(shader, true);
      // 叠加共享立面质感：石材线脚的砌块缝隙、墙面的色差与墙脚返潮。
      // 城市几何已按构件材质打好 aFacade 标签。
      facadeSurface(shader, shared);
      if (shared) {
        // 夜里压暗墙面，让霓虹与亮窗跳出来（黄昏 / 霓虹 / 雨夜都走这一档）
        shader.uniforms.uCityNight = shared.uNight;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uCityNight;')
          .replace(
            '#include <color_fragment>',
            '#include <color_fragment>\n diffuseColor.rgb *= mix(1.0, 0.66, uCityNight);',
          );
      }
    }
  };
  m.customProgramCacheKey = () => 'city-crest-' + key + (shared && key === 'body' ? '-night-facade' : '');
  return m;
}

/** 阴影用的深度材质：必须带同样的位移，否则阴影会错位 */
function crestDepthMaterial() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (shader) => patchCrest(shader);
  m.customProgramCacheKey = () => 'city-crest-depth';
  return m;
}

/* ───────────────── 几何助手 ───────────────── */

/** 刚性构件：整块按自己的 x 抬升 */
function tagged(geo, baseX) {
  const n = geo.attributes.position.count;
  const a = new Float32Array(n);
  a.fill(baseX);
  geo.setAttribute('aBase', new THREE.BufferAttribute(a, 1));
  return geo;
}

/** 贴地长条：逐顶点按自身 x 抬升，坡面上不会错缝 */
function taggedX(geo) {
  const p = geo.attributes.position;
  const n = p.count;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = p.getX(i);
  geo.setAttribute('aBase', new THREE.BufferAttribute(a, 1));
  return geo;
}

/**
 * 带窗格贴图 UV 的盒子。
 * mats.window 约定：1 个 UV 单位 = 12 m 宽 × 24 m 高（8 列 × 8 层，窗格 1.5 m × 3 m）。
 * uOff / vOff 取 1/8 的整数倍 → 窗格始终贴着墙角与楼层。
 */
function facadeBox(w, h, d, x, y, z, hex, uOff, vOff) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const su = [d / 12, d / 12, w / 12, w / 12, w / 12, w / 12];
  const sv = [h / 24, h / 24, d / 24, d / 24, h / 24, h / 24];
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * su[f] + uOff, (1 - uv.getY(i)) * sv[f] + vOff);
    }
  }
  uv.needsUpdate = true;
  g.translate(x, y, z);
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  const col = new THREE.Color(hex);
  for (let i = 0; i < n; i++) {
    c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/**
 * 裙楼通长橱窗：四面环绕的一圈玻璃带（mats.window 贴图，夜里自发光 = 亮着的店铺）。
 * UV 约定：1 个 UV 单位 = GUW m 宽 × GUH m 高 → 1 扇窗格 ≈ 1.6 m × 2.45 m。
 * vOff = 0.905 让可见区域正好落在贴图第 0 行窗格内（不露出白色窗框）。
 */
const GUW = 12.5;
const GUH = 35.0;

function glazedBand(w, h, d, x, y, z, hex, uOff) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const su = [d / GUW, d / GUW, w / GUW, w / GUW, w / GUW, w / GUW];
  const sv = [h / GUH, h / GUH, d / GUH, d / GUH, h / GUH, h / GUH];
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * su[f] + uOff, (1 - uv.getY(i)) * sv[f] + 0.905);
    }
  }
  uv.needsUpdate = true;
  g.translate(x, y, z);
  const n = g.attributes.position.count;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** 沿街石券骑楼、内凹橱窗和叠涩檐口。 */
function streetArcade(bodyParts, winParts, neonParts, b, ground, accent) {
  const { x, z, w, d, ai, uo } = b;
  const front = z - d / 2;
  const wall = [0xb5aa97, 0xc2ad8b, 0xa79588, 0xb0aba5, 0xb6a48b, 0x9baba8][ai];
  const stone = [wall, 0xd1c2aa, 0xded0b7, 0xc4b59f, 0xb7a588];
  const bays = w >= 14 ? 5 : 4;
  const span = (w - 0.72) / bays;
  const radius = span * 0.37;
  const spring = ground + 3.08;
  const bottom = ground + 0.31;
  const roof = spring + radius + 0.24;
  const rebate = 0.88;
  const body = (geo) => bodyParts.push(tagged(geo, x));
  const glass = (geo) => winParts.push(tagged(geo, x));
  const light = (geo) => neonParts.push(tagged(geo, x));

  body(box(w + 0.48, 0.25, 0.85, x, ground + 0.05, front - 0.15, PODSTONE));
  body(box(w + 0.24, 0.22, 0.19, x, bottom - 0.10, front - 0.3, TRIM));
  body(box(w + 0.16, 5.37 - (roof - ground), 0.52, x, (roof + ground + 5.37) / 2, front - 0.01, wall));
  for (const side of [-1, 1]) {
    body(box(0.65, 4.8, d - 0.45, x + side * (w / 2 - 0.21), ground + 2.64, z + 0.48, wall));
    body(box(0.57, roof - bottom, 0.60, x + side * (w / 2 - 0.12), (roof + bottom) / 2, front, PODSTONE));
    // 楼栋侧面的低窗和石窗台。
    for (let k = 0; k < 3; k++) {
      const pz = front + 1.95 + k * (d - 3.9) / 3;
      glass(glazedBand(0.04, 1.72, 1.52, x + side * (w / 2 + 0.145), ground + 2.18, pz, 0x7d8b91, uo / 8 + k * 0.125));
      body(box(0.29, 0.14, 1.8, x + side * (w / 2 + 0.15), ground + 1.29, pz, stone[1]));
    }
  }

  for (let i = 0; i < bays; i++) {
    const bayX = x - (w - 0.72) / 2 + (i + 0.5) * span;
    const arch = [];
    facing(arch, bayX, front, -1, (parts) => {
      archSpandrel(parts, radius, spring, roof, 0.44, wall);
      stoneArch(parts, radius, spring, bottom, 0.48, stone, 7);
    });
    arch.forEach(body);
    if (i > 0) body(box(span - radius * 2, roof - bottom, 0.43, bayX - span / 2, (roof + bottom) / 2, front + 0.15, wall));
    glass(glazedBand(radius * 2, spring - bottom + radius * 0.82, 0.095, bayX, (spring + bottom + radius * 0.82) / 2,
      front + rebate, i % 2 ? 0x8f9693 : 0xad9e87, uo / 8 + i * 0.125));
    body(box(0.081, spring - bottom, 0.11, bayX, (spring + bottom) / 2, front + rebate - 0.08, SIGNBAND));
    body(box(radius * 2, 0.092, 0.11, bayX, spring - 0.06, front + rebate - 0.078, SIGNBAND));
    body(box(radius * 2, 0.12, 0.27, bayX, bottom + 0.10, front + rebate - 0.08, accent));
    light(box(radius * 0.75, 0.11, 0.16, bayX, spring - 0.22, front + rebate - 0.16, 0xffd3a1));
  }
  body(box(w + 0.63, 0.17, 0.76, x, ground + 4.93, front - 0.19, stone[0]));
  body(box(w + 0.76, 0.20, 0.92, x, ground + 5.16, front - 0.22, stone[2]));
  body(box(w + 0.54, 0.10, 0.74, x, ground + 5.34, front - 0.15, stone[1]));
  if (ai % 2 === 0) {
    const terrace = w * 0.44;
    for (const side of [-1, 1]) {
      body(box(0.45, 2.30, 0.45, x + side * (terrace / 2 - 0.12), ground + 1.24, front - 1.20, stone[1]));
      body(box(0.61, 0.19, 0.61, x + side * (terrace / 2 - 0.12), ground + 2.42, front - 1.20, stone[2]));
    }
    body(box(terrace + 0.7, 0.29, 1.61, x, ground + 2.66, front - 0.73, SIGNBAND));
    body(box(terrace + 0.75, 0.12, 1.68, x, ground + 2.85, front - 0.73, stone[1]));
    light(box(terrace * 0.79, 0.060, 0.094, x, ground + 2.64, front - 1.57, NEON[ai]));
  }
}

/** 不含坡顶起伏的地面高度（构建期烘焙，运行时由顶点位移补上坡度） */
function groundAt(x, z) {
  return terrainHeight(x, z) - crestRise(x);
}

/* ───────────────── 楼栋表 ───────────────── */

const BUILDINGS = [
  { x: 14, z: 15.0, w: 12.0, d: 12.0, f: 2, wi: 0, ai: 0, roof: 'tank', uo: 0, vo: 0 },
  { x: 38, z: 21.0, w: 13.5, d: 12.0, f: 5, wi: 1, ai: 1, roof: 'ac', uo: 3, vo: 2 },
  { x: 60, z: 15.5, w: 12.0, d: 13.5, f: 8, wi: 2, ai: 2, roof: 'antenna', uo: 5, vo: 5 },
  { x: 84, z: 22.0, w: 15.0, d: 12.0, f: 4, wi: 3, ai: 3, roof: 'garden', uo: 2, vo: 7 },
  { x: 110, z: 16.5, w: 13.5, d: 15.0, f: 11, wi: 0, ai: 4, roof: 'ac', uo: 6, vo: 3 },
  { x: 136, z: 21.0, w: 12.0, d: 12.0, f: 3, wi: 4, ai: 5, roof: 'tank', uo: 1, vo: 6 },
  { x: 162, z: 15.5, w: 13.5, d: 13.5, f: 7, wi: 1, ai: 1, roof: 'antenna', uo: 7, vo: 1 },
  { x: 188, z: 21.0, w: 15.0, d: 12.0, f: 5, wi: 2, ai: 0, roof: 'garden', uo: 4, vo: 4 },
  { x: 214, z: 15.5, w: 12.0, d: 13.5, f: 9, wi: 3, ai: 2, roof: 'ac', uo: 0, vo: 3 },
];

const TOWERS = [
  { x: 30, z: 44.0, w: 13.5, d: 13.5, f: 16, wi: 3, ai: 2, roof: 'antenna', uo: 3, vo: 5 },
  { x: 84, z: 62.0, w: 16.5, d: 16.5, f: 23, wi: 1, ai: 4, roof: 'antenna', uo: 6, vo: 2 },
  { x: 146, z: 40.0, w: 13.5, d: 13.5, f: 12, wi: 0, ai: 0, roof: 'ac', uo: 1, vo: 7 },
  { x: 206, z: 58.0, w: 16.5, d: 16.5, f: 27, wi: 2, ai: 5, roof: 'antenna', uo: 5, vo: 6 },
];

/** 海滨长廊上不放家具的区段（餐厅门脸 ±5） */
const PROMENADE_GAPS = [];
for (let gx = 1; gx < 239; gx += 1) {
  let blocked = false;
  for (const r of REST_X) if (gx > r - 5 && gx < r + 5) blocked = true;
  if (!blocked) PROMENADE_GAPS.push(gx);
}
const inGap = (x) => PROMENADE_GAPS.indexOf(Math.round(x)) >= 0;

/* ───────────────── 主体 ───────────────── */

export function buildCity(ctx) {
  const { kit, mats } = ctx;
  placeRestaurants(ctx, 'city');

  const rnd = mulberry32(20260214);

  const winParts = [];   // 幕墙（mats.window）
  const bodyParts = [];  // 建筑构件（mats.body）
  const neonParts = [];  // 霓虹（mats.neon）
  const crossParts = []; // 跨路地标（mats.body）
  const promParts = [];  // 海滨长廊（mats.body）
  const plantParts = []; // 长廊植物（mats.foliage）

  /* ── 楼栋：幕墙 + 构件 + 霓虹 ── */

  /** 单面片：side = true 朝 -x（迎着骑行方向），否则朝 -z（朝公路）。省掉看不见的背面。 */
  const facingPlane = (w, h, px, py, pz, side, hex) => {
    const g = paint(new THREE.PlaneGeometry(w, h), hex);
    g.rotateY(side ? -Math.PI / 2 : Math.PI);
    g.translate(px, py, pz);
    return g;
  };

  /** 楼体侧挂的竖招牌：招牌面朝 ±x，迎着骑行方向可读 */
  const bladeSign = (bx, by, fz, id, h = 3.72, w = 1.62) => {
    const bz = fz - 0.34 - w / 2;
    const arm = w * 0.5 + 0.4;
    bodyParts.push(tagged(box(0.21, h + 0.16, w + 0.12, bx, by, bz, 0x293540), bx));
    for (const dy of [-h * 0.39, h * 0.39]) {
      bodyParts.push(tagged(box(0.11, 0.10, arm, bx, by + dy, fz - arm / 2, 0x55616b), bx));
    }
    for (const dir of [-1, 1]) {
      neonParts.push(tagged(bladeArt(id, w, h).rotateY(dir * Math.PI / 2).translate(bx + dir * 0.111, by, bz), bx));
    }
  };

  /** 屋顶广告牌：面朝 -x（骑行方向），立柱撑在屋面上 */
  const roofBoard = (bx, roofY, bz, w = 7, h = 2.35) => {
    const by = roofY + 1.0 + h / 2;
    bodyParts.push(tagged(box(0.22, h + 0.26, w + 0.26, bx, by, bz, 0x263744), bx));
    for (const sz of [-1, 1]) {
      bodyParts.push(tagged(box(0.18, 1.2, 0.18, bx, roofY + 0.6, bz + sz * (w / 2 - 0.7), 0x51616b), bx));
    }
    neonParts.push(tagged(posterArt(w, h).rotateY(-Math.PI / 2).translate(bx - 0.12, by, bz), bx));
  };

  const all = BUILDINGS.concat(TOWERS);
  for (const b of all) {
    const { x, z, w, d, f, wi, ai, roof, uo, vo } = b;
    const g = groundAt(x, z);
    const wall = WALL[wi];
    const accent = ACCENT[ai];
    const neonC = NEON[ai];
    const shaftH = f * 3;
    const top = 5.4 + shaftH;
    const isTower = f >= 12;

    // 幕墙
    winParts.push(tagged(facadeBox(w, shaftH, d, x, g + 5.4 + shaftH / 2, z, wall, uo / 8, vo / 8), x));

    // 裙楼（商业 podium）：勒脚 + 体量 + 四面环绕橱窗 + 水平分层 + 壁柱 + 雨棚 + 招牌 + 灯带
    const fz = z - d / 2;
    bodyParts.push(tagged(box(w + 1.6, 2.4, d + 1.6, x, g - 4.3, z, SKIRT), x));
    bodyParts.push(tagged(box(w + 0.8, 3.1, d + 0.8, x, g - 1.55, z, TRIM), x));
    if (isTower) {
      bodyParts.push(tagged(box(w + 0.3, 5.4, d + 0.3, x, g + 2.7, z, PODSTONE), x));
      winParts.push(tagged(glazedBand(w + 0.34, 1.92, d + 0.34, x, g + 2.6, z, 0x9eabb0, uo / 8), x));
    } else {
      streetArcade(bodyParts, winParts, neonParts, b, g, accent);
    }
    // 端立面（塔楼裙楼侧墙）上的广告灯：不再是一片死板
    for (const sx of [-1, 1]) {
      const ex = x + sx * (w / 2 + 0.19);
      neonParts.push(tagged(box(0.1, 0.13, d * 0.72, ex, g + 4.92, z, NEON[(ai + 3) % NEON.length]), x));
      neonParts.push(tagged(box(0.1, 0.1, d * 0.56, ex, g + 4.06, z, neonC), x));
      for (const sz of [-1, 1]) {
        neonParts.push(tagged(box(0.11, 0.92, 0.11, ex, g + 4.45, z + sz * d * 0.3, neonC), x));
      }
    }

    // 楼层腰线（沿路立面的节奏）+ 竖向遮阳鳍
    const ledge = new THREE.Color(wall).multiplyScalar(0.86).getHex();
    for (let k = 1; k < f; k++) {
      const ly = g + 5.4 + k * 3;
      bodyParts.push(tagged(box(w + 0.34, 0.17, 0.42, x, ly, fz - 0.16, ledge), x));
      bodyParts.push(tagged(box(0.42, 0.17, d + 0.34, x - w / 2 - 0.16, ly, z, ledge), x));
      bodyParts.push(tagged(box(0.42, 0.17, d + 0.34, x + w / 2 + 0.16, ly, z, ledge), x));
    }
    const nFin = Math.max(2, Math.round(d / 3.4));
    for (let k = 0; k < nFin; k++) {
      const fz2 = z - d / 2 + 1.5 + (k * (d - 3)) / Math.max(1, nFin - 1);
      for (const sx of [-1, 1]) {
        bodyParts.push(tagged(box(0.34, shaftH, 0.62, x + sx * (w / 2 + 0.12), g + 5.4 + shaftH / 2, fz2, ledge), x));
      }
    }

    if (!isTower) {
      // 阳台：楼板 + 栏板，沿窗格列成两条竖带，打破平整的幕墙。
      // 栏板用单面片（朝 -z 与 -x，正好是镜头看得到的两个面），每个阳台只要 16 个三角面。
      const cols = Math.max(2, Math.round(w / 1.5));
      const cell = w / cols;
      const slab = new THREE.Color(wall).multiplyScalar(0.93).getHex();
      const panel = new THREE.Color(wall).multiplyScalar(0.8).getHex();
      for (let k = 1; k < f; k++) {
        const fy = g + 5.4 + k * 3;
        for (const i of [1, cols - 2]) {
          const bx = x - w / 2 + (i + 0.5) * cell;
          bodyParts.push(tagged(box(cell * 1.14, 0.14, 0.96, bx, fy + 0.07, fz - 0.42, slab), x));
          bodyParts.push(tagged(facingPlane(cell * 1.14, 0.92, bx, fy + 0.60, fz - 0.88, false, panel), x));
          bodyParts.push(tagged(facingPlane(0.92, 0.92, bx - cell * 0.57, fy + 0.60, fz - 0.42, true, panel), x));
        }
      }
    } else {
      // 塔楼：顶部设备层（深色百叶带）+ 临街两角的通高霓虹灯管
      const my = g + top - 3.5;
      bodyParts.push(tagged(box(w + 0.16, 2.3, d + 0.16, x, my, z, 0x4a515a), x));
      for (let k = 0; k < 2; k++) {
        bodyParts.push(tagged(box(w + 0.24, 0.1, d + 0.24, x, my - 0.6 + k * 1.2, z, 0x6a727c), x));
      }
      for (const sx of [-1, 1]) {
        neonParts.push(tagged(box(0.13, shaftH * 0.84, 0.13, x + sx * (w / 2 + 0.22), g + 5.4 + shaftH * 0.44, fz - 0.2, neonC), x));
      }
    }

    if (!isTower) {
      // 楼身的转角壁柱和沿街开间。
      const facadeTrim = new THREE.Color(wall).multiplyScalar(0.92).getHex();
      for (const side of [-1, 1]) {
        bodyParts.push(tagged(box(0.53, shaftH, 0.58, x + side * (w / 2 - 0.19), g + 5.4 + shaftH / 2, fz - 0.13, facadeTrim), x));
      }
      for (let k = 1; k < Math.round(w / 2.7); k++) {
        const px = x - w / 2 + k * w / Math.round(w / 2.7);
        bodyParts.push(tagged(box(0.26, shaftH, 0.37, px, g + 5.4 + shaftH / 2, fz - 0.10, facadeTrim), x));
      }
    }

    // 屋面：檐口 + 女儿墙 + 设备
    bodyParts.push(tagged(box(w + 0.7, 0.3, d + 0.7, x, g + top + 0.15, z, ROOF), x));
    bodyParts.push(tagged(box(w - 0.3, 0.26, d - 0.3, x, g + top + 0.3, z, 0x6c7178), x));
    const par = 0.24;
    bodyParts.push(tagged(box(w, 1.05, par, x, g + top + 0.95, z - d / 2 + par / 2, wall), x));
    bodyParts.push(tagged(box(w, 1.05, par, x, g + top + 0.95, z + d / 2 - par / 2, wall), x));
    bodyParts.push(tagged(box(par, 1.05, d - par * 2, x - w / 2 + par / 2, g + top + 0.95, z, wall), x));
    bodyParts.push(tagged(box(par, 1.05, d - par * 2, x + w / 2 - par / 2, g + top + 0.95, z, wall), x));

    // 楼梯间
    bodyParts.push(tagged(box(3.0, 2.7, 2.8, x - w * 0.22, g + top + 1.65, z + d * 0.18, ledge), x));
    bodyParts.push(tagged(box(3.3, 0.18, 3.1, x - w * 0.22, g + top + 3.05, z + d * 0.18, ROOF), x));

    if (roof === 'ac') {
      for (let k = 0; k < 2; k++) {
        const ux = x + w * (k === 0 ? -0.18 : 0.22);
        const uz = z + d * (k === 0 ? 0.22 : -0.12);
        bodyParts.push(tagged(box(2.0, 1.25, 1.6, ux, g + top + 0.95, uz, 0x9aa0a6), x));
        bodyParts.push(tagged(box(1.7, 0.9, 0.1, ux, g + top + 0.95, uz - 0.82, 0x4a5057), x));
        bodyParts.push(tagged(cyl(0.55, 0.55, 0.16, 10, ux, g + top + 1.62, uz, 0x5b6167), x));
      }
    } else if (roof === 'tank') {
      const tx = x - w * 0.2;
      const tz = z - d * 0.16;
      bodyParts.push(tagged(cyl(1.35, 1.35, 2.1, 12, tx, g + top + 2.5, tz, 0x8d9298), x));
      bodyParts.push(tagged(cyl(1.4, 1.4, 0.16, 12, tx, g + top + 3.6, tz, 0x74797f), x));
      for (const sx of [-1, 1]) {
        bodyParts.push(tagged(box(0.16, 1.6, 0.16, tx + sx * 0.85, g + top + 1.2, tz, PAL.darkMetal), x));
      }
      bodyParts.push(tagged(box(2.4, 0.9, 2.0, x + w * 0.2, g + top + 0.85, z + d * 0.1, 0x9aa0a6), x));
    } else if (roof === 'antenna') {
      const mx = x + w * 0.24;
      const mz = z - d * 0.2;
      bodyParts.push(tagged(box(0.22, 7.5, 0.22, mx, g + top + 4.0, mz, PAL.darkMetal), x));
      for (let k = 0; k < 3; k++) {
        bodyParts.push(tagged(box(1.9 - k * 0.4, 0.13, 0.13, mx, g + top + 5.2 + k * 1.3, mz, PAL.darkMetal), x));
      }
      bodyParts.push(tagged(box(1.4, 0.9, 1.2, x - w * 0.16, g + top + 0.75, z + d * 0.2, 0x9aa0a6), x));
    } else {
      // 屋顶花园
      bodyParts.push(tagged(box(w * 0.5, 0.45, d * 0.42, x + w * 0.12, g + top + 0.55, z + d * 0.08, PAL.deepGreen), x));
      for (let k = 0; k < 4; k++) {
        const s = 0.5 + rnd() * 0.4;
        bodyParts.push(tagged(ico(s, 0, x + w * 0.12 + (rnd() - 0.5) * w * 0.36, g + top + 0.95, z + d * 0.08 + (rnd() - 0.5) * d * 0.3, PAL.sage), x));
      }
      bodyParts.push(tagged(box(2.2, 0.8, 1.4, x - w * 0.24, g + top + 0.7, z + d * 0.22, 0x9aa0a6), x));
    }

    // 霓虹：竖向招牌 / 橱窗灯带 / 角部灯柱 / 沿路立面的楼层横带
    // 招牌都带一块深色底板，白天读作广告牌，夜里读作发光字
    const signH = Math.min(5.4, shaftH * 0.5);
    const signY = g + 5.4 + shaftH * 0.44;
    bodyParts.push(tagged(box(0.68, signH + 0.3, 0.22, x + w / 2 - 0.95, signY, fz - 0.3, 0x252b33), x));
    neonParts.push(tagged(box(0.44, signH, 0.14, x + w / 2 - 0.95, signY, fz - 0.43, neonC), x));
    bodyParts.push(tagged(box(w * 0.72, 0.42, 0.22, x, g + 4.95, fz - 0.3, 0x252b33), x));
    neonParts.push(tagged(box(w * 0.7, 0.16, 0.1, x, g + 4.95, fz - 0.42, NEON[(ai + 2) % NEON.length]), x));
    bodyParts.push(tagged(box(w * 0.68, 0.26, 0.2, x, g + 4.28, fz - 0.26, 0x252b33), x));
    neonParts.push(tagged(box(w * 0.66, 0.1, 0.1, x, g + 4.28, fz - 0.36, NEON[(ai + 4) % NEON.length]), x));
    neonParts.push(tagged(box(0.14, shaftH * 0.42, 0.14, x + w / 2 + 0.22, g + 5.4 + shaftH * 0.3, z - d / 2 + 0.9, neonC), x));
    for (let k = 2; k < f; k += 2) {
      const ly = g + 5.4 + k * 3 + 0.32;
      for (const sx of [-1, 1]) {
        neonParts.push(tagged(box(0.09, 0.13, d * 0.84, x + sx * (w / 2 + 0.3), ly, z, neonC), x));
      }
    }
    if (f >= 5) {
      // 屋顶灯箱广告牌
      bodyParts.push(tagged(box(w * 0.52, 1.6, 0.2, x, g + top + 2.3, z - d / 2 + 0.55, 0x2b3138), x));
      bodyParts.push(tagged(box(0.22, 1.0, 0.22, x - w * 0.2, g + top + 1.4, z - d / 2 + 0.55, 0x3b424a), x));
      bodyParts.push(tagged(box(0.22, 1.0, 0.22, x + w * 0.2, g + top + 1.4, z - d / 2 + 0.55, 0x3b424a), x));
      neonParts.push(tagged(box(w * 0.47, 1.24, 0.14, x, g + top + 2.3, z - d / 2 + 0.43, NEON[(ai + 3) % NEON.length]), x));
    }
    if (isTower) {
      neonParts.push(tagged(box(w + 0.5, 0.2, 0.2, x, g + top + 1.5, z - d / 2 - 0.12, neonC), x));
      neonParts.push(tagged(box(w + 0.5, 0.2, 0.2, x, g + top + 1.5, z + d / 2 + 0.12, neonC), x));
      neonParts.push(tagged(box(0.2, 0.2, d + 0.5, x - w / 2 - 0.12, g + top + 1.5, z, neonC), x));
      neonParts.push(tagged(box(0.2, 0.2, d + 0.5, x + w / 2 + 0.12, g + top + 1.5, z, neonC), x));
    }
    if (roof === 'antenna') {
      neonParts.push(tagged(oct(0.26, x + w * 0.24, g + top + 8.1, z - d * 0.2, 0xff5a52), x));
    }

    // 侧挂竖招牌：挂在迎着骑行方向的那一角；塔楼再挂一块大的，多层楼顶加一块海报广告牌
    bladeSign(x - w / 2 + 0.55, g + 5.4 + Math.min(3.2, shaftH * 0.45), fz, (ai + wi * 2) % 8);
    if (isTower) bladeSign(x - w / 2 + 0.55, g + 5.4 + shaftH * 0.52, fz, (ai + wi * 2 + 4) % 8, 4.6, 2.0);
    else if (f >= 5) roofBoard(x - w / 2 + 0.7, g + top + 0.3, z, 6.4, 2.14);
  }

  /* ── 山侧高架轨道（天际线层次） ── */
  {
    const vz = 31.5;
    const vg = groundAt(120, vz);
    const deckY = vg + 11.5;
    for (let i = 0; i < 20; i++) {
      const x0 = 2 + i * 12;
      bodyParts.push(taggedX(box(12.1, 0.85, 6.4, x0 + 6, deckY, vz, 0x9ba1a7)));
      bodyParts.push(taggedX(box(12.1, 0.5, 0.42, x0 + 6, deckY + 0.85, vz - 3.0, 0x7d838a)));
      bodyParts.push(taggedX(box(12.1, 0.5, 0.42, x0 + 6, deckY + 0.85, vz + 3.0, 0x7d838a)));
    }
    for (let i = 0; i < 10; i++) {
      const px = 8 + i * 24;
      bodyParts.push(tagged(box(2.2, 12.4, 2.2, px, deckY - 6.6, vz, 0x8b9198), px));
      bodyParts.push(tagged(box(3.6, 0.8, 3.6, px, deckY - 0.8, vz, 0x7d838a), px));
    }
  }

  /* ── 跨路地标 1：拱形广告门架（x = 42） ── */
  {
    const ax = 42;
    const legZ = [-8.4, 8.3];
    for (const lz of legZ) {
      const lg = lz < 0 ? 0.08 : 0.02;
      crossParts.push(tagged(box(1.5, 6.4, 1.5, ax, lg + 3.2, lz, 0x3c434c), ax));
      crossParts.push(tagged(box(1.9, 0.4, 1.9, ax, lg + 0.1, lz, 0x2e343b), ax));
      crossParts.push(tagged(box(1.75, 0.3, 1.75, ax, lg + 6.5, lz, 0x565d65), ax));
      crossParts.push(tagged(box(1.62, 4.2, 0.12, ax, lg + 3.4, lz - 0.78, 0x22272e), ax));
    }
    const pts = [];
    const radii = [];
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const z = legZ[0] + (legZ[1] - legZ[0]) * t;
      const y = 6.6 + 4.5 * (1 - Math.pow(2 * t - 1, 2));
      pts.push(new THREE.Vector3(ax, y, z));
      radii.push(0.36);
    }
    crossParts.push(tagged(tubePath(pts, radii, 6, 0x4a515a), ax));
    // 拱上的横梁与招牌框
    crossParts.push(tagged(box(0.5, 0.5, 16.7, ax, 10.95, -0.05, 0x5a616a), ax));
    crossParts.push(tagged(box(4.8, 1.7, 0.34, ax, 9.1, -0.35, 0x22272e), ax));
    crossParts.push(tagged(box(4.2, 1.3, 0.12, ax, 9.1, -0.56, 0x2b3138), ax));
    neonParts.push(tagged(box(4.0, 1.15, 0.1, ax, 9.1, -0.64, NEON[1]), ax));
    // 迎着骑行方向的广告牌（骑手沿 +x 驶来，牌面朝 -x）
    crossParts.push(tagged(box(0.24, 2.1, 7.6, ax - 0.44, 9.3, -0.05, 0x22272e), ax));
    crossParts.push(tagged(box(0.14, 1.8, 7.2, ax - 0.58, 9.3, -0.05, 0x2b3138), ax));
    neonParts.push(tagged(box(0.1, 1.5, 6.9, ax - 0.67, 9.3, -0.05, NEON[5]), ax));
    for (const lz of legZ) {
      neonParts.push(tagged(box(0.16, 5.2, 0.16, ax - 0.72, 3.6, lz - 0.82, NEON[3]), ax));
      neonParts.push(tagged(box(0.16, 5.2, 0.16, ax + 0.72, 3.6, lz - 0.82, NEON[0]), ax));
    }
  }

  /* ── 跨路地标 2：人行天桥（x = 110，接到靠山一侧的楼） ── */
  {
    const bx = 110;
    const deckY = 9.2;
    crossParts.push(tagged(box(3.8, 0.5, 18.8, bx, deckY, 0.0, 0x6b737c), bx));
    crossParts.push(tagged(box(4.3, 0.22, 18.8, bx, deckY + 0.32, 0.0, 0x8b939c), bx));
    for (let i = 0; i < 9; i++) {
      const pz = -8.8 + i * 2.2;
      crossParts.push(tagged(place(box(0.18, 0.86, 0.18, 0, 0, 0, 0x555c65), 0, 0, i % 2 ? 0.62 : -0.62, bx - 1.6, deckY - 0.63, pz), bx));
      crossParts.push(tagged(place(box(0.18, 0.86, 0.18, 0, 0, 0, 0x555c65), 0, 0, i % 2 ? -0.62 : 0.62, bx + 1.6, deckY - 0.63, pz), bx));
    }
    for (const sx of [-1, 1]) {
      crossParts.push(tagged(box(0.22, 1.5, 18.8, bx + sx * 1.9, deckY + 1.05, 0.0, GLASSPANE), bx));
      crossParts.push(tagged(box(0.28, 0.18, 18.8, bx + sx * 1.9, deckY + 1.85, 0.0, 0x4a515a), bx));
    }
    for (let i = 0; i <= 8; i++) {
      const pz = -9.0 + (i * 18.0) / 8;
      crossParts.push(tagged(box(0.26, 1.9, 0.26, bx - 1.9, deckY + 1.0, pz, 0x4a515a), bx));
      crossParts.push(tagged(box(0.26, 1.9, 0.26, bx + 1.9, deckY + 1.0, pz, 0x4a515a), bx));
    }
    // 海侧落地塔
    const tz = -9.0;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        crossParts.push(tagged(box(0.34, deckY + 0.4, 0.34, bx + sx * 1.35, (deckY + 0.4) / 2, tz + sz * 1.35, 0x3f464e), bx));
      }
    }
    for (let k = 0; k < 3; k++) {
      const yy = 1.6 + k * 2.6;
      crossParts.push(tagged(place(box(3.0, 0.16, 0.16, 0, 0, 0, 0x596069), 0, 0, k % 2 ? 0.72 : -0.72, bx, yy, tz), bx));
    }
    crossParts.push(tagged(box(3.6, 0.4, 3.6, bx, deckY + 0.55, tz, 0x6e757d), bx));
    crossParts.push(tagged(box(3.0, 3.2, 0.14, bx, 3.0, tz - 1.42, GLASSPANE), bx));
    neonParts.push(tagged(box(3.4, 0.14, 0.1, bx, deckY - 0.35, 0.0, NEON[2]), bx));
    neonParts.push(tagged(box(0.16, 3.0, 0.16, bx - 1.35, 3.0, tz - 1.5, NEON[4]), bx));
    neonParts.push(tagged(box(0.16, 3.0, 0.16, bx + 1.35, 3.0, tz - 1.5, NEON[4]), bx));
  }

  /* ── 跨路地标 3：跨街灯串 + 横幅（x = 186） ── */
  {
    const sx = 186;
    const poleTop = 10.75;
    crossParts.push(tagged(cyl(0.13, 0.2, poleTop - 0.98, 8, sx, 0.98 + (poleTop - 0.98) / 2, -6.9, PAL.darkMetal), sx));
    crossParts.push(tagged(cyl(0.13, 0.2, poleTop - 0.15, 8, sx, 0.15 + (poleTop - 0.15) / 2, 6.4, PAL.darkMetal), sx));
    crossParts.push(tagged(box(0.5, 0.24, 0.5, sx, poleTop + 0.12, -6.9, 0x4a515a), sx));
    crossParts.push(tagged(box(0.5, 0.24, 0.5, sx, poleTop + 0.12, 6.4, 0x4a515a), sx));
    const bulbs = [];
    for (let s = 0; s < 3; s++) {
      const px = sx + (s - 1) * 0.95;
      const pts = [];
      for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        const z = -6.9 + (6.4 + 6.9) * t;
        const y = poleTop - 0.2 - Math.sin(Math.PI * t) * (1.25 - s * 0.2);
        pts.push(new THREE.Vector3(px, y, z));
        if (i > 0 && i < 8) bulbs.push([px, y - 0.14, z]);
      }
      crossParts.push(tagged(tubePath(pts, pts.map(() => 0.022), 3, PAL.darkMetal), sx));
      if (s === 1) {
        for (const b of bulbs) {
          crossParts.push(tagged(box(0.9, 0.68, 0.07, b[0], b[1] - 0.44, b[2], ACCENT[3]), sx));
        }
      }
    }
    for (const b of bulbs) {
      neonParts.push(tagged(oct(0.085, b[0], b[1], b[2], 0xffd08a), sx));
    }
  }

  /* ── 海滨长廊 ── */

  // 平台收边矮墙 + 金属玻璃栏杆
  const balustradeRuns = [];
  let runStart = null;
  for (let x = 1; x <= 238; x++) {
    const ok = inGap(x);
    if (ok && runStart === null) runStart = x;
    if (!ok && runStart !== null) {
      balustradeRuns.push([runStart, x - 1]);
      runStart = null;
    }
  }
  if (runStart !== null) balustradeRuns.push([runStart, 238]);
  const edgeZ = -13.02;
  const railZ = -12.78;
  for (const [x0, x1] of balustradeRuns) {
    for (let x = x0; x <= x1; x += 12) {
      const xe = Math.min(x + 12, x1 + 1);
      promParts.push(taggedX(box(xe - x, 0.5, 0.34, (x + xe) / 2, 0.25, edgeZ, 0xb0a894)));
    }
    promParts.push(taggedX(box(x1 - x0 + 1, 0.12, 0.14, (x0 + x1) / 2 + 0.5, 1.28, railZ, PAL.darkMetal)));
    promParts.push(taggedX(box(x1 - x0 + 1, 0.09, 0.1, (x0 + x1) / 2 + 0.5, 0.62, railZ, PAL.darkMetal)));
    for (let x = x0; x <= x1; x += 3) {
      promParts.push(tagged(box(0.1, 1.25, 0.1, x, 0.72, railZ, PAL.darkMetal), x));
    }
    for (let x = x0; x < x1; x += 3) {
      const w = Math.min(3, x1 - x);
      promParts.push(taggedX(box(w - 0.12, 0.66, 0.045, x + w / 2, 0.98, railZ, GLASSPANE)));
    }
    neonParts.push(taggedX(box(x1 - x0 + 1, 0.07, 0.07, (x0 + x1) / 2 + 0.5, 1.37, railZ - 0.06, NEON[1])));
  }

  // 花池 + 棕榈 / 观赏树
  const planterXs = [8, 41, 52, 73, 104, 116, 138, 154, 172, 208, 230];
  const palmSpots = [];
  for (let i = 0; i < planterXs.length; i++) {
    const px = planterXs[i];
    if (!inGap(px)) continue;
    const pz = -11.75;
    promParts.push(tagged(box(2.6, 0.72, 1.25, px, 0.36, pz, 0xbdb6a6), px));
    promParts.push(tagged(box(2.4, 0.1, 1.05, px, 0.74, pz, 0x6b4f36), px));
    promParts.push(tagged(box(2.75, 0.12, 1.4, px, 0.72, pz, 0xc9c2b2), px));
    palmSpots.push({ x: px, z: pz, s: 0.9 + rnd() * 0.25, ry: rnd() * TAU });
  }

  // 报亭（3 座）
  for (const kx of [46, 110, 196]) {
    const kz = -10.5;
    promParts.push(tagged(box(2.7, 2.7, 2.3, kx, 1.35, kz, 0xcfc7b8), kx));
    promParts.push(tagged(box(3.2, 0.22, 2.8, kx, 2.8, kz, 0x4d545c), kx));
    promParts.push(tagged(box(3.0, 0.14, 2.6, kx, 2.96, kz, 0x636a72), kx));
    promParts.push(tagged(box(2.2, 1.3, 0.12, kx, 1.85, kz - 1.16, 0x2a323c), kx));
    promParts.push(tagged(box(0.14, 2.2, 1.5, kx - 1.36, 1.2, kz - 0.4, 0x2a323c), kx));
    promParts.push(tagged(box(2.4, 0.12, 0.7, kx, 1.15, kz - 1.3, 0x9a9182), kx));
    promParts.push(tagged(box(2.6, 0.5, 0.12, kx, 2.55, kz - 1.2, 0x3a424b), kx));
    neonParts.push(tagged(box(2.3, 0.34, 0.08, kx, 2.55, kz - 1.28, NEON[(kx / 7) % NEON.length | 0]), kx));
  }

  // 遮阳棚（3 座）+ 座椅
  for (const cx of [78, 150, 220]) {
    const cz = -10.4;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        promParts.push(tagged(box(0.16, 3.0, 0.16, cx + sx * 2.1, 1.5, cz + sz * 1.7, PAL.darkMetal), cx));
      }
    }
    promParts.push(tagged(place(box(4.8, 0.14, 4.0, 0, 0, 0, 0xd9c9a6), -0.07, 0, 0, cx, 3.05, cz), cx));
    promParts.push(tagged(box(5.0, 0.1, 0.16, cx, 3.16, cz - 2.0, 0xb8a586), cx));
    promParts.push(tagged(box(5.0, 0.1, 0.16, cx, 3.0, cz + 2.0, 0xb8a586), cx));
  }
  for (const bx of [14, 44, 68, 96, 132, 166, 198, 226]) {
    if (!inGap(bx)) continue;
    promParts.push(tagged(box(1.9, 0.12, 0.55, bx, 0.52, -9.45, PAL.woodLight), bx));
    promParts.push(tagged(box(1.9, 0.55, 0.1, bx, 0.82, -9.72, PAL.wood), bx));
    for (const sx of [-1, 1]) {
      promParts.push(tagged(box(0.12, 0.52, 0.5, bx + sx * 0.78, 0.26, -9.45, PAL.darkMetal), bx));
    }
  }

  /* ── 沿路细节：红绿灯 / 公交站 / 施工路障 ── */
  for (const tx of [46, 110, 186]) {
    const tz = 6.3;
    promParts.push(tagged(cyl(0.1, 0.14, 3.7, 8, tx, 1.85, tz, PAL.darkMetal), tx));
    promParts.push(tagged(box(0.5, 0.24, 0.5, tx, 0.12, tz, 0x3a424b), tx));
    promParts.push(tagged(box(1.5, 0.13, 0.13, tx, 3.62, tz - 0.7, PAL.darkMetal), tx));
    promParts.push(tagged(box(0.34, 0.95, 0.3, tx, 3.2, tz - 1.4, 0x2b3138), tx));
    promParts.push(tagged(box(0.22, 0.22, 0.1, tx, 3.48, tz - 1.57, 0xd0463c), tx));
    promParts.push(tagged(box(0.22, 0.22, 0.1, tx, 3.2, tz - 1.57, 0xd9a132), tx));
    promParts.push(tagged(box(0.22, 0.22, 0.1, tx, 2.92, tz - 1.57, 0x3aa25c), tx));
  }
  {
    const bx = 162;
    const bz = 5.75;
    for (const sx of [-1, 1]) {
      promParts.push(tagged(box(0.15, 2.7, 0.15, bx + sx * 2.2, 1.35, bz - 0.7, PAL.darkMetal), bx));
      promParts.push(tagged(box(0.15, 2.7, 0.15, bx + sx * 2.2, 1.35, bz + 0.7, PAL.darkMetal), bx));
    }
    promParts.push(tagged(box(5.0, 0.16, 1.9, bx, 2.78, bz, 0x4a515a), bx));
    promParts.push(tagged(box(4.6, 2.1, 0.1, bx, 1.35, bz + 0.76, GLASSPANE), bx));
    promParts.push(tagged(box(4.2, 0.12, 0.42, bx, 0.5, bz + 0.3, PAL.woodLight), bx));
    promParts.push(tagged(box(0.14, 3.1, 0.14, bx + 2.9, 1.55, bz - 0.6, PAL.darkMetal), bx));
    promParts.push(tagged(box(0.72, 0.5, 0.1, bx + 2.9, 2.9, bz - 0.6, 0x2b3138), bx));
    neonParts.push(tagged(box(0.62, 0.34, 0.06, bx + 2.9, 2.9, bz - 0.67, NEON[2]), bx));
  }
  for (const cx of [22, 74, 146, 210]) {
    const cz = 5.0;
    promParts.push(tagged(place(box(0.1, 1.05, 0.1, 0, 0, 0, PAL.darkMetal), 0, 0, 0.22, cx - 0.6, 0.52, cz), cx));
    promParts.push(tagged(place(box(0.1, 1.05, 0.1, 0, 0, 0, PAL.darkMetal), 0, 0, -0.22, cx + 0.6, 0.52, cz), cx));
    promParts.push(tagged(box(1.9, 0.2, 0.07, cx, 0.92, cz, 0xe07a2c), cx));
    promParts.push(tagged(box(1.9, 0.2, 0.07, cx, 0.58, cz, 0xe8e2d4), cx));
    promParts.push(tagged(box(1.9, 0.06, 0.09, cx, 0.75, cz, 0xe07a2c), cx));
  }

  // 长廊路灯（灯头用霓虹材质点亮）
  for (const lx of [10, 58, 104, 150, 212]) {
    if (!inGap(lx)) continue;
    promParts.push(tagged(cyl(0.09, 0.13, 4.0, 8, lx, 2.0, -10.9, PAL.darkMetal), lx));
    promParts.push(tagged(box(0.5, 0.16, 0.5, lx, 0.08, -10.9, 0x3a424b), lx));
    promParts.push(tagged(cyl(0.3, 0.22, 0.32, 8, lx, 4.15, -10.9, 0x596069), lx));
    neonParts.push(tagged(oct(0.16, lx, 3.95, -10.9, 0xffe0ae), lx));
  }

  /* ── 海滨长廊补密度：海堤矮墙 / 行道树 / 灯串 / 遮阳棚家具 / 长椅垃圾桶 ── */

  // 海堤矮墙：把马路与长廊明确分开（餐厅门脸处留出开口）
  {
    const runs = [];
    let s = 0;
    for (const rx of REST_X) {
      runs.push([s, rx - 4.3]);
      s = rx + 4.3;
    }
    runs.push([s, 238]);
    for (const [x0, x1] of runs) {
      if (x1 - x0 < 2) continue;
      const w = x1 - x0;
      promParts.push(taggedX(box(w, 0.44, 0.32, (x0 + x1) / 2, 0.3, -7.02, 0xb1a998)));
      promParts.push(taggedX(box(w, 0.09, 0.44, (x0 + x1) / 2, 0.565, -7.02, 0xc4bcac)));
    }
  }

  // 行道树：沿海侧内缘一排，把空旷的长廊切碎
  const treeSpots = [];
  for (const tx of [56, 72, 88, 104, 120, 136, 152, 168, 184, 200, 216]) {
    treeSpots.push({ x: tx, z: -7.5 });
    promParts.push(tagged(box(1.5, 0.44, 1.5, tx, 0.3, -7.5, 0xbdb6a6), tx));
    promParts.push(tagged(box(1.3, 0.08, 1.3, tx, 0.54, -7.5, 0x6b4f36), tx));
  }

  // 遮阳棚下的家具：桌、椅、花箱、吊灯（原来只是一块空板）
  for (const cx of [78, 150, 220]) {
    const cz = -10.4;
    for (const [dx, dz] of [[-1.05, 0.5], [1.15, -0.55]]) {
      const tx = cx + dx;
      const tz = cz + dz;
      promParts.push(tagged(cyl(0.44, 0.44, 0.07, 10, tx, 0.83, tz, PAL.cream), tx));
      promParts.push(tagged(cyl(0.05, 0.07, 0.78, 6, tx, 0.42, tz, PAL.darkMetal), tx));
      promParts.push(tagged(cyl(0.22, 0.26, 0.05, 8, tx, 0.11, tz, PAL.darkMetal), tx));
      for (const a of [0.5, 2.5, 4.5]) {
        const chx = tx + Math.cos(a) * 0.82;
        const chz = tz + Math.sin(a) * 0.82;
        const ry = -a - Math.PI / 2;
        promParts.push(tagged(place(box(0.44, 0.06, 0.44, 0, 0, 0, PAL.teal), 0, ry, 0, chx, 0.54, chz), chx));
        promParts.push(tagged(place(box(0.44, 0.44, 0.06, 0, 0, 0, PAL.teal), 0, ry, 0, chx, 0.78, chz - 0.2), chx));
        for (const sx of [-1, 1]) {
          promParts.push(tagged(place(box(0.05, 0.46, 0.05, sx * 0.18, 0, 0, PAL.darkMetal), 0, ry, 0, chx, 0.31, chz), chx));
        }
      }
    }
    promParts.push(tagged(box(1.6, 0.46, 0.5, cx + 2.05, 0.31, cz + 1.55, 0xbdb6a6), cx));
    promParts.push(tagged(box(1.42, 0.08, 0.34, cx + 2.05, 0.56, cz + 1.55, 0x6b4f36), cx));
    for (let k = 0; k < 3; k++) {
      promParts.push(tagged(cyl(0.02, 0.02, 0.34, 4, cx - 1.3 + k * 1.3, 2.83, cz, PAL.darkMetal), cx));
      neonParts.push(tagged(oct(0.11, cx - 1.3 + k * 1.3, 2.62, cz, 0xffdca8), cx));
    }
  }

  // 灯串：长廊内缘的细杆之间挂灯（夜里点亮）
  const festoonXs = [52, 76, 100, 116, 140, 164, 188, 212];
  for (const fx of festoonXs) {
    promParts.push(tagged(cyl(0.055, 0.085, 4.1, 6, fx, 2.13, -8.35, PAL.darkMetal), fx));
    promParts.push(tagged(cyl(0.16, 0.2, 0.16, 8, fx, 0.16, -8.35, 0x3a424b), fx));
  }
  for (let i = 0; i < festoonXs.length - 1; i++) {
    const x0 = festoonXs[i];
    const x1 = festoonXs[i + 1];
    const pts = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      pts.push(new THREE.Vector3(x0 + (x1 - x0) * t, 4.02 - Math.sin(Math.PI * t) * 0.85, -8.35));
    }
    promParts.push(taggedX(tubePath(pts, pts.map(() => 0.022), 3, PAL.darkMetal)));
    for (const k of [1, 3, 5, 7]) {
      neonParts.push(tagged(oct(0.1, pts[k].x, pts[k].y - 0.15, -8.35, 0xffd9a0), pts[k].x));
    }
  }

  // 长椅 + 垃圾桶：海侧补细节
  for (const bx of [36, 78, 112, 138, 158, 186, 214]) {
    for (let slat = 0; slat < 3; slat++) {
      promParts.push(tagged(box(1.9, 0.1, 0.154, bx, 0.63, -8.97 + slat * 0.17,
        slat === 1 ? PAL.wood : PAL.woodLight), bx));
    }
    promParts.push(tagged(box(1.9, 0.5, 0.09, bx, 0.91, -9.03, PAL.wood), bx));
    for (const sx of [-1, 1]) {
      promParts.push(tagged(box(0.1, 0.5, 0.46, bx + sx * 0.78, 0.33, -8.8, PAL.darkMetal), bx));
    }
  }
  for (const nx of [46, 100, 148, 200]) {
    promParts.push(tagged(cyl(0.22, 0.26, 0.82, 8, nx, 0.49, -8.6, 0x4b535c), nx));
    promParts.push(tagged(cyl(0.25, 0.25, 0.07, 8, nx, 0.93, -8.6, 0x39414a), nx));
  }

  // 三处滨水观景节点：凹进海堤的木平台、石座和压低的护栏。
  for (const [cx, color] of [[46, 0xca744d], [150, 0x397d78], [206, 0x857294]]) {
    const z = -12.85;
    promParts.push(tagged(box(5.8, 0.54, 3.25, cx, 0.0, z, 0x746b60), cx));
    for (let slat = 0; slat < 9; slat++) {
      promParts.push(tagged(box(5.7, 0.09, 0.32, cx, 0.30, z + (slat - 4) * 0.34,
        slat % 3 === 0 ? 0x957459 : 0xb28e6c), cx));
    }
    for (const offset of [-2.72, -0.91, 0.91, 2.72]) {
      promParts.push(tagged(box(0.08, 0.91, 0.08, cx + offset, 0.81, z - 1.54, 0x384146), cx));
    }
    promParts.push(tagged(box(5.61, 0.08, 0.09, cx, 1.27, z - 1.54, color), cx));
    promParts.push(tagged(box(5.54, 0.045, 0.055, cx, 0.72, z - 1.54, 0x50646a), cx));
  }

  /* ── 长廊植物（棕榈 + 灌木 + 行道树） ── */
  {
    const palmGeo = palmGeometry(mulberry32(77), 5.4, 7);
    for (const p of palmSpots) {
      const g = palmGeo.clone();
      g.scale(p.s, p.s, p.s);
      g.rotateY(p.ry);
      g.translate(p.x, 0.76, p.z);
      plantParts.push(tagged(g, p.x));
    }
    const bushGeo = bushGeometry(mulberry32(31));
    for (const p of palmSpots) {
      const g = bushGeo.clone();
      g.scale(0.8, 0.8, 0.8);
      g.translate(p.x + 0.95, 0.76, p.z + 0.2);
      plantParts.push(tagged(g, p.x));
    }
    // 行道树：补足海侧中景的竖向层次
    const treeGeo = broadleafTree(mulberry32(9137), { h: 4.2, spread: 1.69 });
    for (const t of treeSpots) {
      const g = treeGeo.clone();
      g.rotateY((t.x * 0.41) % TAU);
      g.translate(t.x, 0.54, t.z);
      plantParts.push(tagged(g, t.x));
    }
  }

  /* ── 靠山一侧的路侧绿化带与街道家具（并入 promenade / plants 批次） ── */
  {
    const vrnd = mulberry32(4407);
    const CUSTOMER_X = [10, 78, 110, 150, 210];
    const clearOfCustomer = (x, gap = 4.0) => !CUSTOMER_X.some((cx) => Math.abs(x - cx) < gap);
    const put = (geo, x, z, ry = 0, s = 1, lift = 0) => {
      const g = geo.clone();
      g.scale(s, s, s);
      g.rotateY(ry);
      g.translate(x, groundAt(x, z) + lift, z);
      promParts.push(tagged(g, x));
    };
    const putPlant = (geo, x, z, ry = 0, s = 1, lift = 0) => {
      const g = geo.clone();
      g.scale(s, s, s);
      g.rotateY(ry);
      g.translate(x, groundAt(x, z) + lift, z);
      plantParts.push(tagged(g, x));
    };

    const benchGeo = benchProp(mulberry32(4411));
    const planterGeo = planterProp(mulberry32(4412));
    const bollardGeo = bollardProp(mulberry32(4413));
    const binGeo = binProp(mulberry32(4414));
    const rackGeo = bikeRackProp(mulberry32(4415));
    const signGeo = signPostProp(mulberry32(4416));
    const postGeo = postBoxProp(mulberry32(4417));
    const hedgeGeo = hedgeProp(mulberry32(4418));
    const bushGeo2 = bushGeometry(mulberry32(4419));

    // 灯柱：沿着路缘成对排布，间距不均匀
    for (let i = 0; i < 8; i++) {
      const bx = 5 + i * 29.2 + vrnd() * 3.6;
      if (bx > 236) break;
      if (!clearOfCustomer(bx)) continue;
      put(bollardGeo, bx, 7.55 + vrnd() * 0.3, vrnd() * 0.8, 0.95 + vrnd() * 0.12);
      if (i % 3 === 0) put(bollardGeo, bx + 4.4, 7.6 + vrnd() * 0.3, vrnd() * 0.8, 0.95 + vrnd() * 0.12);
    }
    // 长椅：面向公路
    for (const bx of [12, 52, 100, 148, 196]) {
      if (!clearOfCustomer(bx)) continue;
      put(benchGeo, bx, 9.15, Math.PI + (vrnd() - 0.5) * 0.3, 0.96 + vrnd() * 0.1);
    }
    // 花箱：围出绿地边缘
    for (const bx of [26, 78, 130, 234]) {
      if (!clearOfCustomer(bx)) continue;
      put(planterGeo, bx, 8.25, vrnd() * 1.2, 0.94 + vrnd() * 0.14);
    }
    // 垃圾桶 / 自行车架 / 路牌 / 邮筒：零星点缀
    for (const bx of [34]) put(binGeo, bx, 8.9, vrnd() * TAU, 1);
    for (const bx of [76]) put(rackGeo, bx, 8.75, vrnd() * 0.5, 1);
    for (const bx of [58]) put(signGeo, bx, 8.5, (vrnd() - 0.5) * 1.2, 1);
    for (const bx of [130]) put(postGeo, bx, 8.6, vrnd() * TAU, 1);
    // 绿篱与灌木：把草坡切成有层次的绿带
    for (const bx of [18, 66, 118]) {
      putPlant(hedgeGeo, bx, 10.7, (vrnd() - 0.5) * 0.4, 0.9 + vrnd() * 0.2);
    }
    for (let i = 0; i < 4; i++) {
      putPlant(bushGeo2, 10 + vrnd() * 222, 11.4 + vrnd() * 1.6, vrnd() * TAU, 0.75 + vrnd() * 0.5);
    }
  }

  /* ───────────────── 装配 ───────────────── */

  marketSigns(bodyParts,neonParts,tagged,groundAt);
  const winMat = crestMaterial(mats.window, 'window');
  // 城市幕墙用自己的一套高分辨率窗格贴图（窗套 / 窗台 / 竖梃 / 窗帘 / 空调外机 / 花箱）
  const cityWindows = cityWindowTextures();
  winMat.map = cityWindows.map;
  winMat.emissiveMap = cityWindows.emissive;
  const bodyMat = crestMaterial(mats.body, 'body', ctx.shared);
  const neonMat = crestMaterial(mats.neon, 'neon');
  const patchWindows=winMat.onBeforeCompile;
  winMat.onBeforeCompile=shader=>{
    patchWindows(shader);
    shader.uniforms.uWindowSky=ctx.shared.uSkyMid;
    shader.uniforms.uWindowNight=ctx.shared.uNight;
    shader.vertexShader=shader.vertexShader.replace('#include <common>',
      '#include <common>\nvarying vec3 vTower;').replace('#include <uv_vertex>',
      '#include <uv_vertex>\n vTower=position;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
      '#include <common>\nvarying vec3 vTower;uniform vec3 uWindowSky;uniform float uWindowNight;')
      .replace('#include <opaque_fragment>',`vec3 sight=normalize(vViewPosition);
        vec3 ray=inverseTransformDirection(reflect(-sight,normal),viewMatrix);
        float rim=pow(1.-abs(dot(sight,normal)),2.);
        float skyline=.13+.085*sin(ray.x*13.)+.035*cos(ray.z*29.);
        float sky=smoothstep(skyline-.035,skyline+.045,ray.y);
        outgoingLight+=uWindowSky*sky*(.10+.32*rim)*(1.-.72*uWindowNight);
        float sill=fract(vTower.y/3.);
        outgoingLight*=.87+.13*smoothstep(.012,.065,min(sill,1.-sill));
        #include <opaque_fragment>`);
  };
  printNeon(neonMat,ctx.shared);
  const leafMat = attachBotany(crestMaterial(mats.foliage, 'foliage'));
  const leafDepth = foliageDepth(patchCrest);
  const depthMat = crestDepthMaterial();

  const addEntry = (name, geo, mat, gate, opts = {}) => {
    const entry = kit.add('city', geo, mat, [{ x: opts.atX || 0, z: opts.atZ || 0, y: 0, ground: 'none' }], {
      name,
      gate,
      shadow: opts.shadow !== false,
      receive: opts.receive === true,
      boundsPadding: 7.5,
      // 远处的城市槽位只留塔楼轮廓：线脚 / 步道 / 行道树在三百米外不足一个像素，
      // 却要占掉几万三角面（森林公路的峰值就是被它顶上去的）。霓虹灯管留得远一些，夜里还能看到光晕。
      viewRange: opts.viewRange || 0,
    });
    for (const m of entry.meshes) m.customDepthMaterial = mat === leafMat ? leafDepth : depthMat;
    return entry;
  };

  addEntry('city-shafts', merge(winParts), winMat, 'popB');
  addEntry('city-trim', merge(facadeEnsure(bodyParts, null, 0.85, 0.4, CITY_FACADE)), bodyMat, 'popB', { viewRange: 320 });
  addEntry('city-neon', merge(neonParts), neonMat, 'popB', { shadow: false, viewRange: 460 });
  addEntry('city-crossroad', merge(facadeEnsure(crossParts)), bodyMat, 'pop');
  addEntry('city-promenade', merge(facadeEnsure(promParts)), bodyMat, 'pop', { receive: true, viewRange: 320 });
  addEntry('city-plants', merge(plantParts), leafMat, 'pop', { receive: true, viewRange: 300 });

  // 夜色参数仍由 mats.setNight 统一驱动，这里同步克隆材质
  kit.addDynamic(() => {
    winMat.emissiveIntensity = mats.window.emissiveIntensity;
    neonMat.color.copy(mats.neon.color);
  });
}
