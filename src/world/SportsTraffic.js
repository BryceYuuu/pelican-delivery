// Two independent streams in unfolded road coordinates. A seek reconstructs both
// body position and wheel angle from simulation time, including across world wraps.
//
// 车型与配色由确定性索引决定（style = (i + lane*3) % cars.length），
// 同一辆车每次都长一样。车身几何与材质分类见 kit/carModel.js。
//
// 材质说明：顶点色仍然只承担"材质分类"（车漆 / 玻璃 / 镀铬 / 哑光黑 / 灯组 / 车牌），
// 新增的 aCar 顶点属性只是追加的表面数据（腔隙遮蔽 / 棱边高光 / 路尘 / 闪片种子），
// 面板分缝（门缝、引擎盖线、后备箱线、加油口盖）由着色器按车身坐标直接绘制，不额外加面。
import * as THREE from 'three';
import { roadHeight, roadSlope, ROAD_HALF, RIDE_MIN_X, PERIOD } from './layout.js';
import { clamp } from '../core/math.js';
import {
  CAR_SPECS, PAINT_COLORS, ACCENT_COLORS, WHEEL_WIDTHS, AXLE_OFFSETS,
  buildCarBody, buildWheel, carMetrics, carSurfaceHints, carLampOffsets,
  AXLE_F, AXLE_R, TRACK_HALF, WHEEL_R,
  GLASS_HEX, CHROME_HEX, TAIL_HEX, HEAD_HEX, AMBER_HEX, PLATE_HEX,
  RUBBER_HEX, RIM_HEX, TIREWALL_HEX,
} from './kit/carModel.js';

const cars = CAR_SPECS;
// Each stream follows the middle of its half of the carriageway.
const laneCenter = ROAD_HALF / 2;
// Directional encounters are staggered in route distance. The two cars cannot
// meet beside the rider, including after a speed change or a world wrap.
const lanes = [
  { z: -laneCenter, station: RIDE_MIN_X + 178, closing: 1.72 },
  { z: laneCenter, station: RIDE_MIN_X + 43, closing: .62 },
];
const safety = new THREE.Vector2();
export function trafficClearance(absX, roadLimit) {
  safety.set(-roadLimit, roadLimit);
  for (const {z, station, closing} of lanes) {
    const delta = station - absX;
    const distance = Math.abs((delta - Math.round(delta / PERIOD) * PERIOD) * closing);
    const edge = THREE.MathUtils.lerp(laneCenter - 1.82, roadLimit, THREE.MathUtils.smoothstep(distance, 5, 25));
    if (z < 0) safety.x = -edge;
    else safety.y = edge;
  }
  return safety;
}
const local = new THREE.Object3D(), body = new THREE.Object3D(), matrix = new THREE.Matrix4();
const glowLocal = new THREE.Object3D();

// 车漆分类用的全部颜色：车型主色 + 第二色（双色顶 / 腰线）
const PAINT_UNIFORMS = [...new Set([...PAINT_COLORS, ...ACCENT_COLORS])];

/**
 * 车漆材质：顶点色承担材质分类，着色器据此给出金属漆 / 深色玻璃 / 哑光黑 / 镀铬
 * 的粗糙度与金属度；漆面用 clearcoat 叠出"金属底漆 + 清漆层"双层高光，
 * 并叠加天空 / 路面反射、面板分缝、棱边高光、路尘与金属闪片。
 */
function enamelMaterial(shared, hints) {
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, metalness: .30, roughness: .32,
    clearcoat: 1.0, clearcoatRoughness: 0.06,
    envMapIntensity: 1.28,
  });
  const paintColors = PAINT_UNIFORMS.map((hex) => new THREE.Color(hex));
  const NP = paintColors.length;
  const seams = hints.seams.slice(0, 4);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSkyMid = shared.uSkyMid;
    shader.uniforms.uSkyHorizon = shared.uSkyHorizon;
    shader.uniforms.uSunColor = shared.uSunColor;
    shader.uniforms.uSunDir = shared.uSunDir;
    shader.uniforms.uNight = shared.uNight;
    shader.uniforms.uGlassColor = { value: new THREE.Color(GLASS_HEX) };
    shader.uniforms.uChromeColor = { value: new THREE.Color(CHROME_HEX) };
    shader.uniforms.uTailColor = { value: new THREE.Color(TAIL_HEX) };
    shader.uniforms.uHeadColor = { value: new THREE.Color(HEAD_HEX) };
    shader.uniforms.uAmberColor = { value: new THREE.Color(AMBER_HEX) };
    shader.uniforms.uPlateColor = { value: new THREE.Color(PLATE_HEX) };
    shader.uniforms.uPaintColors = { value: paintColors };
    shader.uniforms.uSeams = { value: new THREE.Vector4(seams[0] ?? 9, seams[1] ?? 9, seams[2] ?? 9, seams[3] ?? 9) };
    shader.uniforms.uSeamCount = { value: seams.length };
    shader.uniforms.uHoodSeam = { value: hints.hoodX };
    shader.uniforms.uTrunkSeam = { value: hints.trunkX };
    shader.uniforms.uFuel = { value: new THREE.Vector3(hints.fuel[0], hints.fuel[1], hints.fuel[2]) };
    shader.uniforms.uFuelR = { value: hints.fuelR };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aCar;
        varying vec4 vCar;
        varying vec3 vCarPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCar = aCar;
        vCarPos = position;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uSkyMid,uSkyHorizon,uGlassColor,uChromeColor,uTailColor,uHeadColor,uAmberColor,uPlateColor;
        uniform vec3 uPaintColors[${NP}];
        uniform vec3 uSunColor,uFuel,uSunDir;
        uniform vec4 uSeams;
        uniform float uNight,uSeamCount,uHoodSeam,uTrunkSeam,uFuelR;
        varying vec4 vCar;
        varying vec3 vCarPos;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float mGlass = 1.0 - smoothstep(0.004, 0.016, distance(vColor.rgb, uGlassColor));
        float mChrome = 1.0 - smoothstep(0.006, 0.030, distance(vColor.rgb, uChromeColor));
        float mTail = 1.0 - smoothstep(0.006, 0.030, distance(vColor.rgb, uTailColor));
        float mHead = 1.0 - smoothstep(0.006, 0.030, distance(vColor.rgb, uHeadColor));
        float mAmber = 1.0 - smoothstep(0.006, 0.030, distance(vColor.rgb, uAmberColor));
        float mPlate = 1.0 - smoothstep(0.006, 0.030, distance(vColor.rgb, uPlateColor));
        float mPaint = 0.0;
        for (int i = 0; i < ${NP}; i++) {
          mPaint = max(mPaint, 1.0 - smoothstep(0.002, 0.012, distance(vColor.rgb, uPaintColors[i])));
        }
        float mTrim = (1.0 - mGlass) * (1.0 - mChrome) * (1.0 - mTail) * (1.0 - mHead)
                    * (1.0 - mAmber) * (1.0 - mPaint) * (1.0 - mPlate);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float mLamp = max(mTail, max(mHead, mAmber));
        roughnessFactor = mix(roughnessFactor, 0.055, mGlass);
        roughnessFactor = mix(roughnessFactor, 0.170, mChrome);
        roughnessFactor = mix(roughnessFactor, 0.300, mPaint);
        roughnessFactor = mix(roughnessFactor, 0.780, mTrim);
        roughnessFactor = mix(roughnessFactor, 0.520, mPlate);
        roughnessFactor = mix(roughnessFactor, 0.160, mLamp);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.850, mGlass);
        metalnessFactor = mix(metalnessFactor, 0.950, mChrome);
        metalnessFactor = mix(metalnessFactor, 0.380, mPaint);
        metalnessFactor = mix(metalnessFactor, 0.030, mTrim);
        metalnessFactor = mix(metalnessFactor, 0.000, mPlate);
        metalnessFactor = mix(metalnessFactor, 0.050, mLamp);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_SPECULAR
          // 车漆的彩色镜面：深色漆也能反出颜色，而不是一片死黑
          vec3 paintSpec = clamp(diffuseColor.rgb * 1.45 + vec3(0.025), vec3(0.0), vec3(1.0));
          material.specularColor = mix(material.specularColor, paintSpec, mPaint);
          material.specularColorBlended = mix(material.specularColorBlended, mix(paintSpec, diffuseColor.rgb, 0.35), mPaint);
        #endif
        #ifdef USE_CLEARCOAT
          // 清漆层：漆面一层硬而薄的清漆，哑光黑与车牌不吃清漆
          material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.045, mPaint);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.030, mChrome);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.020, mGlass);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.140, mLamp);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.320, mTrim);
          material.clearcoat = mix(material.clearcoat, 0.35, mPlate);
          material.clearcoat = mix(material.clearcoat, 0.0, mTrim);
        #endif`)
      .replace('#include <opaque_fragment>', `
        vec3 Vw = normalize(vViewPosition);
        vec3 Nw = normal;
        float ndv = saturate(dot(Nw, Vw));
        float fres = pow(1.0 - ndv, 4.0);

        // ── 面板分缝：门缝（竖）/ 引擎盖线、后备箱线（横）/ 加油口盖 ──
        float groove = 0.0;
        float lip = 0.0;
        if (mPaint > 0.5) {
          float side = smoothstep(0.32, 0.60, abs(Nw.z));
          float top = smoothstep(0.42, 0.70, Nw.y);
          float sd = 1e3;
          for (int i = 0; i < 4; i++) {
            if (float(i) >= uSeamCount) break;
            sd = min(sd, abs(vCarPos.x - uSeams[i]));
          }
          groove = max(groove, (1.0 - smoothstep(0.006, 0.021, sd)) * side);
          lip = max(lip, smoothstep(0.015, 0.030, sd) * (1.0 - smoothstep(0.030, 0.046, sd)) * side);
          float sdt = min(abs(vCarPos.x - uHoodSeam), abs(vCarPos.x - uTrunkSeam));
          groove = max(groove, (1.0 - smoothstep(0.007, 0.023, sdt)) * top);
          lip = max(lip, smoothstep(0.017, 0.032, sdt) * (1.0 - smoothstep(0.032, 0.048, sdt)) * top);
          float fr = abs(length(vCarPos.xy - uFuel.xy) - uFuelR);
          float fside = smoothstep(0.30, 0.58, abs(vCarPos.z) / max(abs(uFuel.z), 0.001));
          groove = max(groove, (1.0 - smoothstep(0.004, 0.010, fr)) * fside);
          lip = max(lip, smoothstep(0.010, 0.016, fr) * (1.0 - smoothstep(0.016, 0.024, fr)) * fside);
        }
        outgoingLight *= (1.0 - 0.80 * groove);

        // ── 假天空 / 路面反射：补上 PMREM 天空在下半球缺失的路面反弹 ──
        vec3 R = inverseTransformDirection(reflect(-Vw, Nw), viewMatrix);
        vec3 skyRef = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.62, max(R.y, 0.0)));
        vec3 groundRef = mix(vec3(0.115, 0.110, 0.104), uSkyHorizon * 0.24, 0.45);
        vec3 fakeEnv = mix(groundRef, skyRef, smoothstep(-0.14, 0.04, R.y));
        fakeEnv += uSkyHorizon * exp(-abs(R.y) * 16.0) * 0.20;
        outgoingLight += fakeEnv * (0.045 + 0.36 * fres) * (mPaint * 0.95 + mChrome * 0.70 + mTrim * 0.12);

        // ── 棱边高光 / 腔隙遮蔽 / 路尘 ──
        outgoingLight *= mix(1.0, 0.52, vCar.x * (0.35 + 0.65 * mPaint));
        outgoingLight += vCar.y * (0.17 + 0.42 * fres) * (uSkyMid * 0.35 + uSunColor * 0.50) * (0.30 + 0.70 * mPaint);
        outgoingLight += lip * (0.08 + 0.40 * fres) * (uSkyMid * 0.40 + uSunColor * 0.45) * 0.55;
        outgoingLight = mix(outgoingLight, outgoingLight * vec3(0.74, 0.70, 0.63) * 0.92, vCar.z * mPaint);

        // ── 金属闪片：只在阳光高光处稀疏出现，随距离淡出避免闪烁 ──
        float sunSpec = pow(saturate(dot(Nw, normalize(uSunDir + Vw))), 90.0);
        float cell = fract(sin(dot(floor(vCarPos * 110.0), vec3(127.1, 311.7, 74.7))) * 43758.5453);
        float flake = smoothstep(0.9965, 1.0, cell) * mPaint * sunSpec * smoothstep(30.0, 7.0, length(vViewPosition));
        outgoingLight += (uSunColor * 1.25 + uSkyMid * 0.45) * flake * 0.55;

        // ── 灯组自发光：夜间拉过 Bloom 阈值，形成真正会晕开的光斑 ──
        float lensF = 0.55 + 0.45 * pow(1.0 - ndv, 1.6);
        outgoingLight += uHeadColor * mHead * (0.05 + 2.90 * uNight) * lensF;
        outgoingLight += uTailColor * mTail * (0.07 + 2.40 * uNight) * lensF;
        outgoingLight += uAmberColor * mAmber * (0.10 + 1.70 * uNight) * lensF;
        // 车内微光：夜里透过玻璃下半部透出仪表台的暖光
        float dash = smoothstep(1.80, 1.00, vCarPos.y);
        outgoingLight += vec3(0.95, 0.60, 0.30) * mGlass * uNight * (0.008 + 0.040 * dash);
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'sports-enamel-v4';
  return mat;
}

/** 车轮材质：橡胶胎面 / 白胎侧壁 / 金属轮辋（按顶点色分类，不靠亮度猜） */
function wheelMaterial(shared) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, metalness: .30, roughness: .55, envMapIntensity: 1.5,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSkyMid = shared.uSkyMid;
    shader.uniforms.uSkyHorizon = shared.uSkyHorizon;
    shader.uniforms.uNight = shared.uNight;
    shader.uniforms.uWall = { value: new THREE.Color(TIREWALL_HEX) };
    shader.uniforms.uRim = { value: new THREE.Color(RIM_HEX) };
    shader.uniforms.uRub = { value: new THREE.Color(RUBBER_HEX) };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uSkyMid,uSkyHorizon,uWall,uRim,uRub;
        uniform float uNight;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float mWall = 1.0 - smoothstep(0.006, 0.030, distance(vColor.rgb, uWall));
        float mRimC = 1.0 - smoothstep(0.008, 0.034, distance(vColor.rgb, uRim));
        float mRubC = 1.0 - smoothstep(0.008, 0.034, distance(vColor.rgb, uRub));
        float wLum = dot(vColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float mMetal = max(mRimC, smoothstep(0.22, 0.36, wLum) * (1.0 - mWall));
        float mTire = max(mRubC, (1.0 - mMetal) * (1.0 - mWall));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.94, mTire);
        roughnessFactor = mix(roughnessFactor, 0.72, mWall);
        roughnessFactor = mix(roughnessFactor, 0.22, mMetal);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.02, mTire);
        metalnessFactor = mix(metalnessFactor, 0.02, mWall);
        metalnessFactor = mix(metalnessFactor, 0.90, mMetal);`)
      .replace('#include <opaque_fragment>', `
        vec3 Vw = normalize(vViewPosition);
        float fw = pow(1.0 - saturate(dot(normal, Vw)), 4.0);
        vec3 Rw = inverseTransformDirection(reflect(-Vw, normal), viewMatrix);
        vec3 envW = mix(mix(vec3(0.09,0.09,0.09), uSkyHorizon * 0.30, 0.5),
                       mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.60, max(Rw.y, 0.0))),
                       smoothstep(-0.20, 0.06, Rw.y));
        outgoingLight += envW * (0.04 + 0.50 * fw) * mMetal;
        // 路灯：夜里给轮辋补一盏暖色假光源，辐条上会滑过高光
        vec3 Lp = normalize(vec3(0.35, 0.78, 0.52));
        float sp = pow(saturate(dot(normal, normalize(Lp + Vw))), 46.0);
        outgoingLight += vec3(1.0, 0.74, 0.42) * sp * mMetal * (0.22 + 1.35 * uNight);
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'sports-wheel-v3';
  return mat;
}

/** 夜间灯晕：面向相机的加色面片（大灯暖白 / 尾灯红，逐实例着色） */
function glowMaterial(shared, size) {
  return new THREE.ShaderMaterial({
    uniforms: { uNight: shared.uNight, uSize: { value: size } },
    vertexShader: `
      varying vec2 vUvG;
      varying vec3 vColG;
      uniform float uSize;
      void main() {
        vUvG = uv;
        #ifdef USE_INSTANCING_COLOR
          vColG = instanceColor;
        #else
          vColG = vec3(1.0);
        #endif
        vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float s = length(instanceMatrix[0].xyz);
        c.xy += position.xy * uSize * s;
        gl_Position = projectionMatrix * c;
      }`,
    fragmentShader: `
      varying vec2 vUvG;
      varying vec3 vColG;
      uniform float uNight;
      void main() {
        vec2 p = vUvG * 2.0 - 1.0;
        float r = length(p);
        float a = (exp(-r * r * 5.5) + exp(-r * 2.4) * 0.42) * (1.0 - smoothstep(0.82, 1.0, r));
        gl_FragColor = vec4(vColG * uNight * 0.85, a);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
}

/** 夜间路面投光：车头前方一片加色光斑（贴在路面上，随车身姿态倾斜） */
function poolMaterial(shared) {
  return new THREE.ShaderMaterial({
    uniforms: { uNight: shared.uNight },
    vertexShader: `
      varying vec2 vLocalP;
      void main() {
        vLocalP = position.xz;
        vec4 p = instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * p;
      }`,
    fragmentShader: `
      varying vec2 vLocalP;
      uniform float uNight;
      void main() {
        float fwd = clamp((1.7 - vLocalP.x) / 3.4, 0.0, 1.0);
        float across = clamp(1.0 - abs(vLocalP.y) / 1.05, 0.0, 1.0);
        float g = pow(fwd, 2.3) * pow(across, 1.5);
        gl_FragColor = vec4(vec3(1.0, 0.88, 0.68) * uNight, g);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
}

function batch(geo,material,count) {
  const mesh=new THREE.InstancedMesh(geo,material,count);
  mesh.count=0; mesh.castShadow=mesh.receiveShadow=true; mesh.frustumCulled=false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}
const HEAD_GLOW = new THREE.Color(1.0, 0.86, 0.62);
const TAIL_GLOW = new THREE.Color(1.0, 0.16, 0.09);

export class SportsTraffic {
  constructor(group,shared) {
    this.specs=cars;
    this.metrics=cars.map(carMetrics);
    // 每款车型一份车漆材质：分缝位置随车型不同，但着色器源码一致（共用同一个 program）
    const mats=new Map();
    for (const spec of cars) {
      if(!mats.has(spec.type)) mats.set(spec.type, enamelMaterial(shared, carSurfaceHints(spec)));
    }
    this.mats=mats;
    this.cars=cars.map(spec=>batch(buildCarBody(spec),mats.get(spec.type),6));
    this.distant=cars.map(spec=>batch(buildCarBody(spec,{distant:true}),mats.get(spec.type),6));
    this.distant.forEach(mesh=>{mesh.castShadow=false;mesh.name="distant-sports-car";});
    this.wheels=batch(buildWheel(),wheelMaterial(shared),24);
    // 夜间光晕（+1 draw call）：大灯与尾灯共用一批，逐实例着色
    this.glow=batch(new THREE.PlaneGeometry(2,2),glowMaterial(shared,1.0),96);
    this.glow.castShadow=false; this.glow.receiveShadow=false; this.glow.name='sports-lamp-glow';
    this.glow.setColorAt(0,HEAD_GLOW);
    // 夜间路面投光（+1 draw call）
    this.pool=batch(new THREE.PlaneGeometry(3.4,2.1).rotateX(-Math.PI/2),poolMaterial(shared),24);
    this.pool.castShadow=false; this.pool.receiveShadow=false; this.pool.name='sports-light-pool';
    this.cars.forEach((mesh,i)=>mesh.name='sports-'+cars[i].type+'-'+i);
    this.wheels.name='sports-wheels';
    this.wheels.castShadow=false;
    this.meshes=[...this.cars,...this.distant,this.wheels,this.glow,this.pool];
    group.add(...this.meshes);
    this.active=new Map();
    this.lamps=new Map(cars.map(s=>[s.type,carLampOffsets(s)]));
    this.laneCenter=laneCenter;
    // 车身真实外廓（含后视镜 / 保险杠）：比碰撞盒略大，路面上的行人与动物按它让出净空
    let halfWidth=0,halfLength=0;
    for(const mesh of this.cars){
      mesh.geometry.computeBoundingBox();
      const bb=mesh.geometry.boundingBox;
      halfWidth=Math.max(halfWidth,Math.abs(bb.min.z),bb.max.z);
      halfLength=Math.max(halfLength,Math.abs(bb.min.x),bb.max.x);
    }
    this.envelope={halfWidth,halfLength};
  }

  /**
   * 展开坐标 absX 处，是否有车会与包围盒（x ± halfX，z ± halfZ）重叠。
   * 车流位置只由 absX 决定（见 update），所以这个判断与当前帧无关：
   * 布景可以离线用它判断「现在跑过车道会不会撞上汽车」。
   */
  overlaps(absX,x,z,halfX,halfZ){
    const env=this.envelope;
    for(const {z:laneZ,station,closing} of lanes){
      if(Math.abs(z-laneZ)>=halfZ+env.halfWidth) continue;
      const center=((x-absX*(1-closing))/closing-station)/PERIOD;   // 正好落在 x 上的那辆车的序号
      for(let i=Math.floor(center-1);i<=Math.ceil(center+1);i++){
        const u=(station+i*PERIOD)*closing+absX*(1-closing);
        if(Math.abs(u-x)<halfX+env.halfLength) return true;
      }
    }
    return false;
  }
  reset(){this.active.clear();}
  update(live,heroX,absX,riderSpeed,scaleAt) {
    for(const mesh of this.meshes) mesh.count=0;
    for(const item of this.active.values()) item.visible=false;
    lanes.forEach(({z,station,closing},lane)=>{
      const speed=(1-closing)*riderSpeed;
      const first=Math.ceil((absX-75/closing-station)/PERIOD);
      const last=Math.floor((absX+190/closing-station)/PERIOD);
      for(let i=first;i<=last;i++){
        const meeting=station+i*PERIOD;
        const dx=(meeting-absX)*closing, wx=heroX+dx;
        const s=scaleAt(wx)*clamp((190-dx)/20)*clamp((dx+75)/15);
        if(s<=.002) continue;
        const key=lane+'/'+i;
        let item=this.active.get(key);
        if(!item){item={id:key,kind:3,speed,hit:false};this.active.set(key,item);}
        item.visible=true;
        const style=((i+lane*3)%cars.length+cars.length)%cars.length;
        const detailed=Math.abs(dx)<48;
        const mesh=(detailed ? this.cars : this.distant)[style];
        body.position.set(wx,roadHeight(wx),z);
        body.rotation.set(0,speed<0?Math.PI:0,Math.atan(roadSlope(wx)),'ZYX');
        body.scale.set(s,s,s);body.updateMatrix();
        mesh.setMatrixAt(mesh.count++,body.matrix);
        if(detailed) {
          // 轮胎宽度与轴距按车型变化（老爷车窄高胎 / 肌肉车宽后胎），用实例缩放实现
          const ww=WHEEL_WIDTHS[cars[style].type];
          const axles=AXLE_OFFSETS[cars[style].type];
          for(const [x,ax] of [[axles[0],0],[axles[1],1]]) for(const side of [-1,1]){
            // 轮辋 / 辐条 / 轮毂盖只在车轮几何的 +Z 一侧：左轮（side<0）绕 Y 翻 180° 让轮辋朝外，
            // 否则骑行视角看到的是空心轮胎内侧。翻转后自转方向取反，否则左轮会倒着转。
            const spin=(absX-meeting)*Math.abs(1-closing)/WHEEL_R;
            local.position.set(x,WHEEL_R,side*TRACK_HALF);
            local.rotation.set(0,side<0?Math.PI:0,side<0?spin:-spin,'YZX');
            local.scale.set(1,1,ww[ax]);
            local.updateMatrix();
            this.wheels.setMatrixAt(this.wheels.count++,matrix.multiplyMatrices(body.matrix,local.matrix));
          }
          // 夜间：灯晕 + 路面投光
          const L=this.lamps.get(cars[style].type);
          for(const side of [-1,1]){
            glowLocal.position.set(L.head.x,L.head.y,side*L.head.z);
            glowLocal.rotation.set(0,0,0);
            glowLocal.scale.setScalar(L.head.r*2.6);
            glowLocal.updateMatrix();
            if(this.glow.count<this.glow.instanceMatrix.count){
              this.glow.setMatrixAt(this.glow.count,matrix.multiplyMatrices(body.matrix,glowLocal.matrix));
              this.glow.setColorAt(this.glow.count,HEAD_GLOW);
              this.glow.count++;
            }
            glowLocal.position.set(L.tail.x,L.tail.y,side*L.tail.z);
            glowLocal.scale.setScalar(L.tail.r*2.9);
            glowLocal.updateMatrix();
            if(this.glow.count<this.glow.instanceMatrix.count){
              this.glow.setMatrixAt(this.glow.count,matrix.multiplyMatrices(body.matrix,glowLocal.matrix));
              this.glow.setColorAt(this.glow.count,TAIL_GLOW);
              this.glow.count++;
            }
          }
          if(this.pool.count<this.pool.instanceMatrix.count){
            glowLocal.position.set(L.poolX,0.03,0);
            glowLocal.rotation.set(0,0,0);
            glowLocal.scale.setScalar(1);
            glowLocal.updateMatrix();
            this.pool.setMatrixAt(this.pool.count++,matrix.multiplyMatrices(body.matrix,glowLocal.matrix));
          }
        }
        const met=this.metrics[style];
        live.push({item,kind:3,wx,z,radius:1.0,halfLength:met.halfLength,halfWidth:met.halfWidth,height:met.height});
      }
    });
    for(const [key,item] of this.active) if(!item.visible) this.active.delete(key);
    for(const mesh of this.meshes) {
      mesh.visible=mesh.count>0;
      if(mesh.visible) mesh.instanceMatrix.needsUpdate=true;
    }
    if(this.glow.instanceColor) this.glow.instanceColor.needsUpdate=true;
  }
}
