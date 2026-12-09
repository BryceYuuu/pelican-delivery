// 实体山体。陆侧从丘陵逐级升入主峰，海侧岛屿由海面隔开。
import * as THREE from 'three';
import { fbm2, ridged2, smoothstep, lerp, TAU } from '../core/math.js';
import { NOISE_GLSL, SKY_GLSL, COMMON_GLSL } from './glsl.js';
import { CLOUD_FIELD_GLSL } from './cloudField.js';
import { RIDE_MIN_X, WORLD_PERIOD, terrainHeight } from './layout.js';
import { HERO_X0, createPalette, samplePalette } from './stages.js';

const LANDSCAPE_PERIOD = WORLD_PERIOD * 8;

// 远景统一雾参数：Backdrop 每帧按 Stage 调色板写入，Sea 读取同一份数值，
// 让远山、海面与场景 FogExp2 的雾浓度始终保持一致。
export const farFog = { density: { value: 0.0016 } };

const ISLANDS = [
  { x: 700, z: -1080, wide: 460, deep: 350, height: 205, angle: -0.39, seed: 14 },
  { x: 1550, z: -905, wide: 530, deep: 280, height: 134, angle: 0.23, seed: 38 },
  { x: 2400, z: -1260, wide: 510, deep: 330, height: 278, angle: -0.52, seed: 52 },
  { x: 3440, z: -1040, wide: 430, deep: 292, height: 182, angle: 0.35, seed: 64 },
  { x: 410, z: -2520, wide: 980, deep: 535, height: 365, angle: 0.27, seed: 87 },
  { x: 2410, z: -2930, wide: 1115, deep: 590, height: 430, angle: -0.16, seed: 78 },
];

const sq = v => v * v;
function baseOfRange(x, z) {
  const foothill = terrainHeight(x, Math.min(273, z)) - 11;
  const coarse = fbm2(x / 384, z / 315 + 11.3, 3, 10);
  const spine = 775 + 166 * fbm2(x / 480, 13.8, 3, 8)
    + 86 * Math.sin(x * TAU / LANDSCAPE_PERIOD * 3 + 0.83);
  const nearSpine = 447 + 98 * fbm2(x / 320, 7.9, 3, 12);
  const farSpine = 1320 + 178 * fbm2(x / 480 + 2.1, 19.5, 3, 8);
  const valleys = sq(1 - ridged2((x + z * 0.64) / 320, z / 216 + 6.2, 4, 12));
  const texture = fbm2((x - z * 0.31) / 192, z / 168 + 3.4, 4, 20);
  const firstRidge = Math.exp(-sq((z - nearSpine) / 161))
    * (142 + 80 * fbm2(x / 320 + 4.7, 2.6, 3, 12));
  const mainRidge = Math.exp(-sq((z - spine) / 305))
    * (360 + 195 * fbm2(x / 320 + 11.6, 5.7, 3, 12));
  const ridgeBehind = Math.exp(-sq((z - farSpine) / 415))
    * (286 + 186 * fbm2(x / 480, 11.2, 4, 8));
  // 山脊上的碎石与断崖：让天际线不再是一条光滑的曲线
  const crag = ridged2(x / 128 + 5.7, z / 112 + 21.3, 3, 30)
    * 54 * smoothstep(420, 780, z);
  const y = 28 + firstRidge + mainRidge + ridgeBehind + (coarse * 85 + texture * 49)
    * smoothstep(290, 670, z) - valleys * 130 * smoothstep(327, 660, z) + crag;
  return lerp(foothill, y, smoothstep(252, 460, z));
}

// 山体网格：每个顶点带 aRock = (环境遮蔽, 地质噪声, 是否岛屿, 归一化高度)
function mountainGrid({ columns, rows, position, detail }) {
  const coords = [];
  const positionList = [];
  const shade = [];
  const indices = [];
  for (let z = 0; z <= rows; z++) {
    for (let x = 0; x <= columns; x++) {
      const p = position(x / columns, z / rows);
      coords.push(p);
      positionList.push(...p);
    }
  }
  const stride = columns + 1;
  for (let z = 0; z <= rows; z++) {
    for (let x = 0; x <= columns; x++) {
      const here = z * stride + x;
      const p = coords[here];
      // 用周围山坡遮蔽天空的程度给沟底烘一层环境阴影。
      let occlusion = 0;
      for (const [dx, dz] of [[-2,0],[2,0],[0,-2],[0,2],[-1,-1],[1,1]]) {
        const xc = Math.min(columns, Math.max(0, x + dx));
        const zc = Math.min(rows, Math.max(0, z + dz));
        const q = coords[zc * stride + xc];
        const run = Math.hypot(p[0] - q[0], p[2] - q[2]);
        occlusion += Math.max(0, (q[1] - p[1]) / Math.max(10, run) - 0.13);
      }
      const d = detail(p);
      shade.push(Math.min(1, occlusion / 1.8), d[0], d[1], d[2]);
      if (x < columns && z < rows) {
        const a = here, b = a + 1, c = a + stride, d2 = c + 1;
        if ((x + z) % 2 === 0) indices.push(a, c, b, b, c, d2);
        else indices.push(a, c, d2, a, d2, b);
      }
    }
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(positionList, 3));
  mesh.setAttribute('aRock', new THREE.Float32BufferAttribute(shade, 4));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}

/**
 * 把一整张山体网格切成若干块（沿 x 分段、沿 z 分带），交给视锥剔除。
 * 法线与环境遮蔽先在整张网格上算好再切，块与块之间没有接缝；
 * 镜头只看得到前方扇形里的几块，其余的整块不进渲染。
 */
function sliceGrid(full, columns, rows, xChunks, zBands, material) {
  const stride = columns + 1;
  const pos = full.attributes.position.array;
  const rock = full.attributes.aRock.array;
  const nrm = full.attributes.normal.array;
  const group = new THREE.Group();
  for (let b = 0; b < zBands.length - 1; b++) {
    const r0 = zBands[b];
    const r1 = zBands[b + 1];
    for (let c = 0; c < xChunks; c++) {
      const c0 = Math.round((c * columns) / xChunks);
      const c1 = Math.round(((c + 1) * columns) / xChunks);
      const w = c1 - c0 + 1;
      const h = r1 - r0 + 1;
      const p = new Float32Array(w * h * 3);
      const n = new Float32Array(w * h * 3);
      const r = new Float32Array(w * h * 4);
      for (let z = 0; z < h; z++) {
        for (let x = 0; x < w; x++) {
          const src = (r0 + z) * stride + c0 + x;
          const dst = z * w + x;
          for (let k = 0; k < 3; k++) {
            p[dst * 3 + k] = pos[src * 3 + k];
            n[dst * 3 + k] = nrm[src * 3 + k];
          }
          for (let k = 0; k < 4; k++) r[dst * 4 + k] = rock[src * 4 + k];
        }
      }
      const indices = [];
      for (let z = 0; z < h - 1; z++) {
        for (let x = 0; x < w - 1; x++) {
          const a = z * w + x;
          const bq = a + 1;
          const cq = a + w;
          const dq = cq + 1;
          if ((c0 + x + r0 + z) % 2 === 0) indices.push(a, cq, bq, bq, cq, dq);
          else indices.push(a, cq, dq, a, dq, bq);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(n, 3));
      geo.setAttribute('aRock', new THREE.BufferAttribute(r, 4));
      geo.setIndex(indices);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = 'continental-ridge-' + b + '-' + c;
      group.add(mesh);
    }
  }
  return group;
}

function continentalRange(material) {
  // 近处密、远处疏的高度带：主脊 / 远脊的轮廓因此更锐利
  const bands = [];
  const N = 66;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    bands.push(215 + (2900 - 215) * Math.pow(t, 1.35));
  }
  const full = mountainGrid({
    columns: 190,
    rows: bands.length - 1,
    position(u, v) {
      const x = lerp(-LANDSCAPE_PERIOD, LANDSCAPE_PERIOD + 180, u);
      const z = bands[Math.round(v * (bands.length - 1))];
      return [x, baseOfRange(x, z), z];
    },
    detail(p) {
      return [
        0.48 + 0.43 * fbm2(p[0] / 320, p[2] / 252 + 49.7, 3, 12),
        0,
        Math.min(1, Math.max(0, p[1] / 1150)),
      ];
    },
  });
  // 沿 x 切 6 段、沿 z 分 3 带（近坡 / 主脊 / 远脊），每块都能被视锥剔除
  return sliceGrid(full, 190, bands.length - 1, 6, [0, 19, 38, 66], material);
}

function islandLandform(def, shift) {
  const c = Math.cos(def.angle), s = Math.sin(def.angle);
  return mountainGrid({
    columns: def.z < -2000 ? 40 : 36,
    rows: def.z < -2000 ? 20 : 18,
    position(u, v) {
      const px = u * 2 - 1;
      const pz = v * 2 - 1;
      const x = px * def.wide;
      const z = pz * def.deep;
      const dx = c * x - s * z;
      const dz = s * x + c * z;
      const shape = sq(px + 0.13 * Math.sin(3.7 * pz)) + sq(pz + 0.13 * Math.sin(4.2 * px));
      // 海岸线被噪声侵蚀得更厉害，不再是一个光滑的土包
      const outline = smoothstep(1.04, 0.03, shape + fbm2(px * 3.7 + def.seed, pz * 4.1, 3) * 0.26);
      const backbone = 0.12 - 0.25 * Math.sin(px * 4.2) + 0.14 * fbm2(px * 5.6 + def.seed, 7.31, 3);
      const crest = Math.exp(-sq((pz + backbone) / 0.46));
      const branches = ridged2(px * 4.19 + def.seed + pz * 0.68, pz * 3.2, 3);
      const faces = 0.83 + 0.34 * fbm2(px * 5.5 + def.seed, pz * 2.4, 3);
      const relief = (0.26 + crest * 0.49 + branches * 0.37) * faces;
      // 崖壁：轮廓指数变小 → 临海一面陡然立起；再叠一层水平岩棚
      const cliff = Math.pow(outline, 0.40);
      const ledge = 0.86 + 0.14 * Math.sin(outline * 21.0 + fbm2(px * 7.0 + def.seed, pz * 6.0, 3) * 5.0);
      // 岩脊与碎面：岛体不再是光滑的沙丘
      const crags = ridged2(px * 6.6 + def.seed * 0.7, pz * 5.1 + 1.7, 4);
      const broken = fbm2(px * 11.5 + def.seed, pz * 9.3 + 4.1, 3);
      const rocky = ((crags - 0.34) * 0.30 + broken * 0.12) * def.height;
      // 崖壁：靠海一侧陡然立起
      const wall = smoothstep(0.30, 0.80, outline);
      const y = def.height * cliff * relief * ledge * (0.30 + 0.70 * wall)
        + rocky * Math.min(1, cliff * 2.4) - 7.0;
      return [def.x + dx + shift, y, def.z + dz];
    },
    detail(p) {
      return [
        0.43 + 0.35 * fbm2((p[0] - shift) / 265 + def.seed, p[2] / 175, 3),
        1,
        Math.min(1, Math.max(0, p[1] / def.height)),
      ];
    },
  });
}

function coastRange(material) {
  const islands = new THREE.Group();
  islands.name = "offshore-islands";
  for (const shift of [-LANDSCAPE_PERIOD, 0, LANDSCAPE_PERIOD]) {
    for (const island of ISLANDS) {
      const x = island.x + shift;
      if (x + island.wide < -3300 || x - island.wide > 4150) continue;
      islands.add(new THREE.Mesh(islandLandform(island, shift), material));
    }
  }
  return islands;
}

export class Backdrop {
  constructor(shared) {
    this.group = new THREE.Group();
    this.group.name = 'backdrop';
    this.palette = createPalette();

    const material = new THREE.ShaderMaterial({
      fog: false,
      uniforms: {
        uFlat: shared.uFlat,
        uSunDir: shared.uSunDir,
        uSkyZenith: shared.uSkyZenith,
        uSkyMid: shared.uSkyMid,
        uSkyHorizon: shared.uSkyHorizon,
        uSunColor: shared.uSunColor,
        uHazeColor: shared.uHazeColor,
        uSunGlow: shared.uSunGlow,
        uRain: shared.uRain,
        uNight: shared.uNight,
        uTime: shared.uTime,
        uFogDensity: farFog.density,
        uCloud: shared.uCloud,
        uCloudField: shared.uCloudField,
        uCloudOffset: shared.uCloudOffset,
      },
      vertexShader: /* glsl */ `
        attribute vec4 aRock;
        varying vec3 vWorld, vNormal, vRockPoint;
        varying vec4 vRock;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          vRockPoint = position;
          vRock = aRock;
          vNormal = normalize(vec3(normal.x / modelMatrix[0].x, normal.y / modelMatrix[1].y, normal.z / modelMatrix[2].z));
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vWorld, vNormal, vRockPoint;
        varying vec4 vRock;
        uniform float uFlat, uRain, uNight, uTime, uFogDensity, uCloud;
        ${NOISE_GLSL}
        ${COMMON_GLSL}
        ${SKY_GLSL}
        ${CLOUD_FIELD_GLSL}

        // 高度雾：山峰露在雾层之上、谷底没入雾中，山脊层次因此自然分开
        float heightFog(float dist, float y0, float y1, float density, float falloff){
          float a = density * exp(-falloff * (y0 - 10.0));
          float dy = y1 - y0;
          float f = 1.0;
          if (abs(dy) > 0.05) f = (1.0 - exp(-falloff * dy)) / (falloff * dy);
          return 1.0 - exp(-a * dist * f);
        }

        // 云影：把天上的积云投影到山体上（与天空共用同一张云纹理，阴影会跟着云走）
        float cloudShadow(vec3 p){
          float sy = max(uSunDir.y, 0.16);
          // 云底约 1180 m，影子沿太阳方位往外挪
          vec2 km = (p.xz + uSunDir.xz / sy * 1180.0) * 0.001 + vec2(uCloudOffset, 0.0);
          vec2 xz = km + cloudDrift(uTime);
          vec2 rotated = mat2(0.89, -0.46, 0.46, 0.89) * xz;
          vec3 volume = vec3(rotated.x * 0.056, 0.66, rotated.y * 0.079) + vec3(0.61, 0.31, 0.25);
          vec2 field = texture(uCloudField, volume).rg;
          float shape = field.r * 0.71 + cloudWeather(xz) * 0.29;
          return smoothstep(-0.02, 0.17, shape - cloudCut(uCloud, uRain));
        }

        void main(){
          vec3 p = vRockPoint;
          float dist = length(vWorld - cameraPosition);
          vec3 ray = normalize(vWorld - cameraPosition);   // 相机 → 片段
          vec3 viewDir = -ray;                             // 片段 → 相机
          vec3 ng = normalize(vNormal);                    // 几何法线（分带用）
          vec3 n = ng;                                     // 扰动后的法线（光照用）

          float sunEl = uSunDir.y;
          float lowSun = 1.0 - smoothstep(0.08, 0.42, sunEl);   // 黄昏 / 黄金时刻
          float nightK = smoothstep(0.55, 1.0, uNight);          // 真正的夜

          // —— 法线扰动：远山不能是一张光滑的塑料面 ——
          float detailFade = 1.0 - smoothstep(430.0, 2200.0, dist);
          float midFade = 1.0 - smoothstep(150.0, 680.0, dist);
          if (detailFade > 0.003) {
            vec3 d1 = noised(p.xz * 0.042 + vec2(p.y * 0.005, 3.1));
            vec3 d2 = noised(p.xz * 0.155 + vec2(11.7, p.y * 0.018));
            // 低频沟壑：大尺度起伏把山坡切成一道道冲沟，山体因此有体积
            vec3 d3 = noised(p.xz * 0.0122 + vec2(p.y * 0.0024, 27.4));
            vec2 grad = vec2(d1.y, d1.z) * 0.042 * 3.2 * detailFade
                      + vec2(d2.y, d2.z) * 0.155 * 1.05 * midFade
                      + vec2(d3.y, d3.z) * 0.0122 * 20.0 * detailFade;
            n = normalize(n + vec3(-grad.x, 0.0, -grad.y));
          }

          float slope = 1.0 - ng.y;                     // 坡度按几何法线算：分带才不会被噪声打乱
          float phase = p.x * 0.001636246;
          vec2 rockUv = vec2(sin(phase) * 588.0, p.z + cos(phase) * 561.0);
          float large = fbm(rockUv * 0.0094 + vec2(13.0, 6.6));
          float midN = fbm(rockUv * 0.0285 + vec2(4.2, 19.5));
          // 层理：高度方向被噪声扭曲，岩层带不再是等距的横条
          float strata = vnoise(vec2(
            (p.y + rockUv.x * 0.20 + rockUv.y * 0.11 + midN * 30.0) * 0.092,
            p.z * 0.0105 + large * 46.0));
          // 颗粒：两个不可通约的尺度叠加，避免织出规则的斜条纹
          float grain = vnoise(rockUv * 0.083 + vec2(p.y * 0.021, p.y * 0.009)) * 0.62
            + vnoise(rockUv * 0.271 - vec2(p.y * 0.008, p.y * 0.033)) * 0.38;

          // —— 地表分层：草甸 / 森林 / 岩带 / 碎石坡 / 雪线 ——
          float altScale = mix(1.0, 0.42, vRock.z);          // 岛屿的海拔尺度更小
          float treeLine = (455.0 + (large - 0.5) * 300.0 + (midN - 0.5) * 130.0) * altScale;
          float alpine = smoothstep(treeLine - 80.0, treeLine + 120.0, p.y);
          vec3 meadow = mix(vec3(0.167, 0.209, 0.104), vec3(0.278, 0.292, 0.158), large);
          vec3 forest = mix(vec3(0.067, 0.119, 0.076), vec3(0.119, 0.171, 0.087), large);
          // 林线用噪声打散，避免出现一条生硬的水平分界
          float forestEdge = smoothstep(0.24, 0.60, vRock.y * 0.38 + midN * 0.50 + vRock.x * 0.24);
          vec3 land = mix(meadow, forest, forestEdge * (1.0 - alpine * 0.9));
          vec3 stone = mix(vec3(0.205, 0.188, 0.158), vec3(0.545, 0.505, 0.425), strata);
          // 岩石的大尺度色斑：一整片纯灰会像塑料，叠两层低频斑块
          float rockMottle = vnoise(rockUv * 0.0037 + vec2(5.3, 19.1)) * 0.66
            + vnoise(rockUv * 0.0121 + vec2(31.7, 2.9)) * 0.34;
          stone *= mix(0.80, 1.16, rockMottle);
          float rockBias = mix(0.0, 0.02, vRock.z);
          float rockMask = smoothstep(0.23 - rockBias, 0.54 - rockBias, slope + (strata - 0.45) * 0.18 + (midN - 0.5) * 0.22);
          // 岛屿的岩层带：沿高度分层，边界被噪声打散
          float bandY = p.y + (midN - 0.5) * 30.0 + (large - 0.5) * 20.0;
          float bandRock = smoothstep(0.42, 0.92, 0.5 + 0.5 * sin(bandY * 0.075)) * vRock.z * 0.8;
          float scree = smoothstep(0.05, 0.21, slope) * (1.0 - smoothstep(0.21, 0.46, slope))
            * smoothstep(0.30, 0.70, midN);
          land = mix(land, stone, max(rockMask * 0.9, bandRock));
          land = mix(land, stone * vec3(1.08, 1.00, 0.88), scree * 0.5);
          float coast = (1.0 - smoothstep(11.0, 44.0, p.y)) * (1.0 - smoothstep(-50.0, 70.0, p.z));
          land = mix(land, stone * vec3(1.14, 1.02, 0.82), coast * 0.64);
          // 雪线以上的高峰吃到天光与夕阳色；岛屿用缩放后的雪线，矮岛不会顶着一头白
          float snowLine = (520.0 + (large - 0.5) * 180.0) * altScale;
          float snow = smoothstep(snowLine, snowLine + 150.0 * altScale, p.y)
            * (1.0 - smoothstep(0.42, 0.78, slope));
          vec3 albedo = mix(land, vec3(0.82, 0.85, 0.92), snow);

          // —— 光照 ——
          float ndl = dot(n, uSunDir);
          float diff = max(ndl, 0.0);
          diff = max(diff, max((ndl + 0.28) / 1.28, 0.0) * 0.16); // 半影带，背光面不死黑
          vec3 sunCol = uSunColor * mix(vec3(1.16, 1.10, 1.02), vec3(1.34, 0.70, 0.33), lowSun * 0.62);
          float directK = mix(1.30, 1.58, lowSun) * mix(0.84, 0.28, uRain) * mix(1.0, 0.085, nightK);
          // 云影：大块的暗影扫过山坡，山体因此有了大尺度明暗
          float shadow = cloudShadow(p) * (1.0 - nightK) * (1.0 - uRain * 0.45);
          directK *= mix(1.0, 0.40, shadow);
          vec3 skyTint = mix(uSkyHorizon, uSkyZenith, 0.42);
          float skyVis = 0.26 + 0.74 * max(ng.y, 0.0);      // 陡面几乎见不到天光
          float ambientK = mix(0.58, 0.30, lowSun) * mix(1.0, 0.26, nightK);
          vec3 light = albedo * skyTint * skyVis * ambientK;
          // 地面反光：朝下的面吃到一点暖色
          light += albedo * uHazeColor * 0.12 * max(-n.y, 0.0) * ambientK;
          light += albedo * sunCol * diff * directK;
          // 云影里的光以天光为主，因此偏冷
          light = mix(light, light * vec3(0.92, 0.97, 1.07), shadow * 0.32);

          // 轮廓光：低角度太阳在山脊边缘勾出暖边，逆光时最明显
          float graze = 1.0 - max(dot(n, viewDir), 0.0);
          float sunGraze = 1.0 - abs(dot(n, uSunDir));
          float crest = 1.0 - vRock.x;
          // 只有既侧对镜头、又与太阳平行的山脊边缘才吃到轮廓光，
          // 正对镜头的崖面不会整片发亮
          float rim = pow(graze, 3.0) * pow(sunGraze, 1.8) * (0.25 + 0.75 * crest);
          rim += pow(graze, 5.0) * diff * 0.25;
          vec3 rimCol = mix(sunCol * 1.30, uSkyHorizon * 1.15 + uSkyZenith * 0.8, nightK);
          light += rimCol * rim * mix(0.90, 0.26, nightK);

          // 烘焙的环境遮蔽让沟谷明显更暗
          light *= (1.0 - vRock.x * 0.46);
          light *= (0.93 + grain * 0.16);

          // 山脚的城市辉光（暖 / 品红），夜里从山底渗上来，和天空的紫调区分开
          float glowBand = (1.0 - smoothstep(0.0, 320.0, p.y)) * (1.0 - vRock.z * 0.8);
          float glowN = fbm(rockUv * 0.0042 + vec2(9.1, 21.7));
          vec3 cityGlow = mix(vec3(1.0, 0.58, 0.24), vec3(1.0, 0.32, 0.58), smoothstep(0.42, 0.86, glowN));
          light += cityGlow * glowBand * smoothstep(0.28, 0.78, glowN) * nightK * 0.20;

          // 岛屿基部的浪花线：水面附近的岩脚被浪打湿发白
          float wash = smoothstep(-1.6, 0.6, vWorld.y) * (1.0 - smoothstep(0.2, 8.0, vWorld.y));
          float washN = vnoise(p.xz * 0.055 + uTime * 0.06);
          light = mix(light, vec3(0.90, 0.93, 0.96) * mix(0.30, 1.0, 1.0 - nightK),
            wash * vRock.z * (0.35 + 0.65 * washN) * 0.62);

          // —— 大气透视：近脊 / 主脊 / 远脊三层 ——
          float az = abs(p.z);
          float layerMain = smoothstep(470.0, 780.0, az);
          float layerFar = smoothstep(880.0, 1520.0, az);
          // 远景雾比近景雾更淡一档（场景雾是按几十米内的近景调的），
          // 再叠上"近脊 / 主脊 / 远脊"三层各自的额外雾量
          float density = max(uFogDensity * 0.42, 0.00042);
          float fog = heightFog(dist, cameraPosition.y, p.y, density, 1.0 / 380.0);
          float extra = layerMain * 0.16 + layerFar * 0.30;
          fog = clamp(fog + extra * (1.0 - fog), 0.0, 0.965);
          // 山脚雾带：把山体从水面与地面上"托"起来
          float footMist = (1.0 - smoothstep(-24.0, 165.0, p.y)) * (1.0 - layerFar * 0.30);
          fog = clamp(fog + footMist * 0.26 * (1.0 - fog), 0.0, 0.97);
          vec3 sky = skyGradient(ray);
          // 远处的山主要被天空色染透（偏蓝），近处才带雾的暖色
          vec3 hazeCol = uHazeColor * mix(0.94, 1.10, lowSun);
          vec3 atmosphere = mix(sky, hazeCol, 0.44 - layerMain * 0.10 - layerFar * 0.16);
          // 太阳方向的前向散射：逆光时山前的空气发亮发暖
          float fs = pelForwardScatter(ray, uSunDir, 4.5);
          atmosphere += uSunColor * fs * 0.34 * uSunGlow * (1.0 - 0.6 * uRain) * (1.0 - 0.7 * nightK);
          vec3 col = mix(light, albedo * mix(0.94, 0.24, uNight), uFlat * 0.66);
          col = mix(col, atmosphere, fog);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });

    const mainland = continentalRange(material);
    mainland.name = 'continental-ridges';
    this.group.add(mainland, coastRange(material));
  }

  update({ travel, flat }) {
    const route = HERO_X0 + travel;
    const wrap = Math.floor((route - RIDE_MIN_X) / WORLD_PERIOD) * WORLD_PERIOD;
    const region = Math.floor((route + LANDSCAPE_PERIOD * 0.5) / LANDSCAPE_PERIOD) * LANDSCAPE_PERIOD;
    // 世界回绕只重定位同一块地形。骑行时视差由真实距离产生。
    this.group.position.x = region - wrap;
    this.group.scale.y = lerp(1, 0.45, flat);
    // 远景雾浓度跟随 Stage 调色板（海面复用同一份数值）
    samplePalette(route, this.palette);
    farFog.density.value = this.palette.fogDensity;
  }
}
