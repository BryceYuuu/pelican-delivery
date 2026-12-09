// 海面：多层波浪法线（近处细浪 + 远处涌浪）+ 菲涅尔天空反射 + 太阳/月亮的碎光光路
// + 水深渐变（浅滩青绿 → 深海蓝）+ 岸线浪花（随时间进退）+ 雨点涟漪 + 夜里近岸的城市灯影。
// 全部在片元着色器里完成，三角形数只有一个平面（2 个三角形）。
import * as THREE from 'three';
import { NOISE_GLSL, SKY_GLSL, COAST_GLSL, COMMON_GLSL } from './glsl.js';
import { SEA_LEVEL } from './layout.js';
import { farFog } from './Backdrop.js';

export class Sea {
  constructor(shared) {
    const geo = new THREE.PlaneGeometry(9000, 4600, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      fog: false,
      uniforms: {
        uTime: shared.uTime,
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
        uFogDensity: farFog.density,
        uSeaDeep: { value: new THREE.Color().setRGB(0.01, 0.09, 0.17) },
        uSeaShallow: { value: new THREE.Color().setRGB(0.06, 0.42, 0.44) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vWorld;
        uniform float uTime;
        uniform float uFlat;
        uniform float uNight;
        uniform float uRain;
        uniform float uFogDensity;
        uniform vec3 uSeaDeep;
        uniform vec3 uSeaShallow;
        ${NOISE_GLSL}
        ${COMMON_GLSL}
        ${SKY_GLSL}
        ${COAST_GLSL}

        // —— 波场工具 ——
        // 按波长做距离 LOD：高频波纹在远处不足一个像素，提前淡出以免出现摩尔纹
        float octFade(float dist, float freq){
          return 1.0 - smoothstep(140.0, 430.0, freq * dist);
        }
        // 叠加一组行波（warp 让浪线弯曲），同时给出梯度（法线）与高度（浪峰明暗）
        void addWave(inout vec2 g, inout float h, vec2 p, vec2 dir, float freq, float amp, float speed, float fade, float warp){
          float ph = dot(p, dir) * freq + uTime * speed + warp;
          float a = amp * fade;
          h += sin(ph) * a;
          g += dir * (cos(ph) * a * freq);
        }
        // 雨点涟漪：随机落点向外扩散的细环（强度 + 梯度）
        vec3 rainRipple(vec2 p, float t){
          float acc = 0.0;
          vec2 grad = vec2(0.0);
          vec2 cell = floor(p / 2.4);
          for (int j = -1; j <= 1; j++){
            for (int i = -1; i <= 1; i++){
              vec2 c = cell + vec2(float(i), float(j));
              float h1 = hash12(c);
              float h2 = hash12(c + 19.7);
              float phase = fract(h1 + t * 0.8);
              vec2 ctr = (c + vec2(h2, fract(h1 * 7.31))) * 2.4;
              float d = length(p - ctr);
              float r = phase * 1.9;
              float ring = smoothstep(0.15, 0.0, abs(d - r)) * (1.0 - phase) * (1.0 - phase);
              acc += ring;
              grad += ((p - ctr) / max(d, 0.001)) * sign(d - r) * ring * 3.4;
            }
          }
          return vec3(acc, grad);
        }

        void main(){
          vec3 toCam = cameraPosition - vWorld;
          float dist = length(toCam);
          vec3 V = toCam / dist;
          vec2 p = vWorld.xz;

          float bed = seabedHeight(p.x, p.y);
          float depth = max(0.0, -1.3 - bed);          // 水深（米）
          float seaward = shoreDistance(p.x, p.y);     // 离岸线的海侧距离（米）

          vec2 wind = normalize(vec2(0.196, 0.981));
          vec2 wperp = vec2(-wind.y, wind.x);

          // —— 涌浪：两组长波始终保留，中远景能读出成组的浪带 ——
          vec2 gS = vec2(0.0);
          float hS = 0.0;
          // 低频相位扰动：长涌浪的浪线缓慢弯曲，海面不再是一排整齐的平行条纹
          float warp = (vnoise(p * 0.0020 + uTime * 0.0040) * 0.65
                      + vnoise(p * 0.0056 - uTime * 0.0026 + 4.1) * 0.35 - 0.5) * 24.0;
          float warp2 = (vnoise(p * 0.0031 - uTime * 0.0032 + 13.7) * 0.70
                       + vnoise(p * 0.0082 + uTime * 0.0019 + 21.3) * 0.30 - 0.5) * 16.0;
          addWave(gS, hS, p, wind, 0.021, 1.15, 0.60, 1.0, warp);
          addWave(gS, hS, p, wind, 0.052, 0.62, 0.88, 1.0, warp2);
          addWave(gS, hS, p, vec2(-0.5, 0.866), 0.108, 0.30, 1.15, octFade(dist, 0.108), warp * 0.6);
          addWave(gS, hS, p, vec2(0.707, 0.707), 0.230, 0.13, 1.55, octFade(dist, 0.230), warp2 * 0.6);

          // 涌浪分组：低频波列把海面切成明暗相间的浪带
          float groupN = fbm(p * vec2(0.0040, 0.0028) + uTime * vec2(0.016, 0.010));
          float groupK = mix(0.62, 1.36, smoothstep(0.36, 0.78, groupN));
          gS *= groupK;
          hS *= groupK;

          vec2 g = gS;
          float swell = hS;

          // —— 近场细浪：只在镜头附近出现，随时间滚动 ——
          float fFine = octFade(dist, 0.9);
          if (fFine > 0.003) {
            vec3 n1 = noised(p * 0.9 + uTime * vec2(0.35, 0.22));
            g += n1.yz * 0.24 * fFine;
            vec3 n2 = noised(p * 2.7 + uTime * vec2(-0.5, 0.4));
            g += n2.yz * 0.18 * fFine * fFine;
          }
          // —— 顺风风纹：被拉长的细涟漪，给中景海面一点方向感 ——
          float streakFade = smoothstep(30.0, 200.0, dist) * (1.0 - smoothstep(700.0, 2100.0, dist));
          if (streakFade > 0.004) {
            vec3 sn = noised(vec2(dot(p, wind) * 0.26, dot(p, wperp) * 1.45) + uTime * vec2(0.13, 0.02));
            g += ((sn.y * 0.26) * wind + (sn.z * 1.45) * wperp) * 0.36 * streakFade;
          }
          // —— 雨点涟漪 ——
          if (uRain > 0.02) {
            vec3 rr = rainRipple(p * 0.42, uTime);
            g += rr.yz * 0.085 * uRain * octFade(dist, 1.2);
          }
          g *= 1.0 - 0.85 * uFlat;
          vec3 N = normalize(vec3(-g.x, 1.0, -g.y));

          // —— 水体本色：浅滩青绿 → 深海蓝 ——
          vec3 shallow = uSeaShallow;
          float lum = dot(shallow, vec3(0.2126, 0.7152, 0.0722));
          shallow = mix(shallow, vec3(lum), 0.18) * 0.90;   // 略降饱和，避免读成泳池
          float shallowK = exp(-depth * 0.52);
          vec3 body = mix(uSeaDeep, shallow, pow(shallowK, 0.85));
          // 涌浪的明暗带：浪峰透光更亮、浪谷更暗，给平面海面加上体积感
          float crest = smoothstep(-0.55, 0.85, swell);
          body *= mix(1.0, 0.72 + 0.55 * crest, 1.0 - uFlat);
          // 逆光时浪峰透光（次表面散射）
          float backlit = pelForwardScatter(V, -uSunDir, 3.0);
          body += shallow * crest * backlit * 0.50 * uSunGlow * (1.0 - 0.6 * uNight);

          // —— 菲涅尔天空反射：掠射角接近全反射，远海因此接住天空的颜色 ——
          float NdV = clamp(dot(N, V), 0.0, 1.0);
          float m = 1.0 - NdV;
          float fres = pelFresnel(NdV, 0.02);
          fres = mix(fres, 0.02 + 0.98 * m * m * m, 0.28);   // 波纹让反射变"糊"
          vec3 R = reflect(-V, N);
          R.y = max(R.y, 0.008);
          vec3 refl = skyGradient(normalize(R));
          vec3 col = mix(body, refl, fres * 0.92);

          // —— 太阳 / 月亮的碎光与光路 ——
          vec2 gs = g * 2.1;
          float gFine = octFade(dist, 4.5);
          if (gFine > 0.004) gs += (noised(p * 4.5 + uTime * vec2(1.1, 0.7)).yz) * 0.12 * gFine;
          vec3 Ng = normalize(vec3(-gs.x, 1.0, -gs.y));
          float sd = clamp(dot(reflect(-V, Ng), uSunDir), 0.0, 1.0);
          float nearK = smoothstep(700.0, 40.0, dist);
          // 细碎的针尖高光：近处一颗一颗，远处连成一片
          float spark = pow(sd, mix(200.0, 760.0, nearK)) * mix(6.0, 17.0, nearK);
          // 宽光路：远处波纹被压扁，光斑连成一条通向太阳的碎金带
          float broad = pow(sd, mix(10.0, 30.0, nearK)) * mix(0.85, 1.7, nearK);
          // 光路方向性：从观测者脚下一直延伸到太阳方位
          vec2 fragH = vWorld.xz - cameraPosition.xz;
          vec2 sunH = normalize(uSunDir.xz);
          float ang = acos(clamp(dot(normalize(fragH + vec2(0.0, 0.0001)), sunH), -1.0, 1.0));
          float halfW = mix(0.05, 0.45, nearK);
          float road = 1.0 - smoothstep(halfW * 0.30, halfW, ang);
          vec3 glit = uSunColor * (spark + broad) * (0.28 + 0.72 * road);
          col += glit * (1.0 - 0.8 * uFlat) * (0.15 + 0.85 * uSunGlow) * (1.0 - 0.72 * uRain);

          // —— 夜里近岸的城市灯光倒影 ——
          float nightK = smoothstep(0.45, 0.95, uNight);
          if (nightK > 0.01) {
            float shoreBand = 1.0 - smoothstep(60.0, 420.0, seaward);
            float lx = p.x * 0.033;                          // 每 30 m 一盏路灯
            float li = floor(lx);
            float seed = hash12(vec2(li, 7.3));
            float dxs = abs(p.x - (li + 0.5) * 30.0);
            // 多数是暖色路灯，少量品红 / 青色霓虹点缀
            vec3 lampCol = mix(vec3(1.0, 0.62, 0.28), vec3(1.0, 0.34, 0.60), step(0.72, seed));
            lampCol = mix(lampCol, vec3(0.34, 0.82, 1.0), step(0.92, seed));
            // 水面把灯光拉成一道竖直光柱，并被波纹切成一段一段
            float glintFade = 1.0 - smoothstep(120.0, 420.0, dist);
            float glint = smoothstep(0.42, 0.88, noised(vec2(p.x * 0.22, p.y * 0.06 - uTime * 0.24)).x);
            float streak = exp(-dxs * dxs * 0.013)
              * exp(-max(seaward, 0.0) * 0.006) * mix(1.0, 0.35 + 0.65 * glint, glintFade);
            col += lampCol * streak * shoreBand * nightK * (1.0 - 0.55 * uRain) * 0.95
              * (0.35 + 0.65 * fres);
            // 岸线附近一层很淡的暖 / 品红辉光
            col += mix(vec3(1.0, 0.52, 0.26), vec3(0.62, 0.34, 0.95), 0.4)
              * shoreBand * nightK * (1.0 - 0.5 * uRain) * 0.045;
          }

          // —— 岸线浪花：拍岸进退 + 外侧破浪白线 + 碎泡纹理 ——
          float bub = vnoise(p * 1.15 + uTime * vec2(0.30, 0.20));
          float bub2 = vnoise(p * 3.4 - uTime * vec2(0.45, 0.25));
          float foamTex = smoothstep(0.24, 0.68, bub * 0.62 + bub2 * 0.48);
          // 拍岸：浪线随时间进退（约 11 s 一个周期）
          float swash = 0.5 + 0.5 * sin(uTime * 0.55 + p.x * 0.011);
          float edge = seaward - (0.6 + swash * 3.6);
          float band = 1.0 - smoothstep(0.0, 2.2, abs(edge));
          float foam = band * (0.38 + 0.82 * foamTex);
          // 外侧还有一道破浪白线，随涌浪周期性推进
          float brk = 0.5 + 0.5 * sin(uTime * 0.40 - p.x * 0.006 + 1.7);
          float edge2 = seaward - (6.5 + brk * 10.0);
          float band2 = 1.0 - smoothstep(0.0, 4.2, abs(edge2));
          foam = max(foam, band2 * (0.22 + 0.74 * foamTex) * 0.8);
          // 风区里成片的小亮点，只在中远景出现（近处看不到单个浪花）
          float gust = noised(p * 0.019 + uTime * vec2(0.045, 0.03)).x;
          float gustMask = smoothstep(0.50, 0.78, gust);
          vec2 q = vec2(dot(p, wind), dot(p, wperp));
          float speckNear = vnoise(q * vec2(0.85, 0.34) + uTime * vec2(0.55, 0.35)) * vnoise(q * vec2(2.1, 0.9) - uTime * vec2(0.45, 0.7));
          float speckFar = vnoise(q * vec2(0.22, 0.09) + uTime * vec2(0.14, 0.09)) * vnoise(q * vec2(0.55, 0.24) - uTime * vec2(0.11, 0.17));
          float speck = mix(speckNear, speckFar, smoothstep(180.0, 620.0, dist));
          float caps = smoothstep(0.32, 0.60, speck) * gustMask * smoothstep(70.0, 260.0, dist) * (1.0 - uFlat);
          foam = clamp(max(foam, caps * 0.8), 0.0, 1.0);
          // 浪花边缘透光：泡沫不是纯白，边缘混回海水的颜色
          vec3 foamCol = vec3(1.02, 0.98, 0.92) * (0.22 + 0.78 * clamp(dot(uSkyMid, vec3(0.6667)) * 1.6, 0.0, 1.0));
          foamCol = mix(foamCol, foamCol * 0.72 + uSunColor * 0.28 * uSunGlow, 0.25);
          col = mix(col, foamCol, foam * 0.88);

          // 远处融入地平线雾气：用与场景一致的雾浓度，末端强制收敛，避免海天硬缝
          vec3 hz = mix(skyGradient(vec3(-V.x, 0.0, -V.z)), uHazeColor, 0.22);
          float fog = 1.0 - exp(-dist * uFogDensity * 0.62);
          fog = max(fog, smoothstep(2000.0, 4100.0, dist));
          col = mix(col, hz, clamp(fog, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.set(0, SEA_LEVEL, -2260);
    this.mesh.frustumCulled = false;
  }

  update(camera) {
    this.mesh.position.x = Math.round(camera.position.x / 50) * 50;
  }
}
