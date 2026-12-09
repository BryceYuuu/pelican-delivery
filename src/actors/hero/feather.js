// 羽毛系统：一张程序化羽片贴图 + 实例化羽片卡片。
// 顶点着色器里按风速做抖动与掀起，片元里做基部遮蔽与羽尖渐变，形成层次感。
import * as THREE from 'three';
import { makeCanvas, canvasTexture } from '../../world/textures.js';
import { smoothstep } from '../../core/math.js';

let _tex = null;
export function featherTexture() {
  if (_tex) return _tex;
  const W = 256;
  const H = 128;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      const v = y / (H - 1) - 0.5;
      // 圆润的桨形轮廓：基部已经较宽（叠压时没有尖角），后段最宽，尖端圆收
      const base = 0.58 + 0.42 * smoothstep(0.0, 0.5, u);
      const tip = Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (u - 0.52) / 0.48), 2.4)), 0.55);
      const w = 0.5 * base * tip;
      const a = smoothstep(0.0, 0.12, w - Math.abs(v));
      const rachis = Math.exp(-Math.pow(v / 0.022, 2));
      const barb = Math.sin((u * 40 + Math.abs(v) * 30) * Math.PI) * 0.5 + 0.5;
      let l = 0.93 + 0.04 * barb * (1 - rachis) + 0.04 * rachis;
      l *= 0.95 + 0.05 * smoothstep(0.0, 0.6, u);
      const i = (y * W + x) * 4;
      const g = clamp255(l * 255);
      img.data[i] = g;
      img.data[i + 1] = g;
      img.data[i + 2] = g;
      img.data[i + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  _tex = canvasTexture(c, { aniso: 4 });
  _tex.wrapS = _tex.wrapT = THREE.ClampToEdgeWrapping;
  return _tex;
}
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** 羽片几何：X 为长度（0→1），Z 为宽度，法线 +Y，带轻微的拱起与上扬 */
export function featherGeometry() {
  const g = new THREE.PlaneGeometry(1, 1, 6, 3);
  g.rotateX(-Math.PI / 2); // 躺到 XZ 平面，法线 +Y
  g.translate(0.5, 0, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    p.setY(i, -0.02 * (2 * z) * (2 * z) + 0.05 * x * x);
  }
  g.computeVertexNormals();
  return g;
}

let _geo = null;

/** 羽毛材质（所有羽片共用）。uFlutter / uLift 由骑行动画按速度驱动。 */
export function createFeatherMaterial(shared) {
  const mat = new THREE.MeshPhysicalMaterial({
    map: featherTexture(),
    alphaTest: 0.28,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0,
    sheen: 1.0,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(0xfff0d8),
    emissive: 0xfff1de,
    emissiveIntensity: 0.07,
    envMapIntensity: 1.25,
  });
  mat.alphaToCoverage = true;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uFlutter = shared.uFlutter;
    shader.uniforms.uLift = shared.uLift;
    shader.vertexShader =
      'attribute vec3 aTip;\nattribute vec4 aParam;\nattribute vec3 aNormal;\nuniform float uTime;\nuniform float uFlutter;\nuniform float uLift;\nvarying vec3 vTip;\nvarying float vAo;\n' +
      shader.vertexShader
        // 羽片按“所在表面的法线”着色，而不是卡片自身的法线：
        // 相邻羽片的明暗连成一片，只留下轮廓与基部遮蔽，羽毛看起来是软的而不是鳞片
        .replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal = normalize( normalMatrix * aNormal );')
        .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float fTip = uv.x * uv.x;
         float fPh = aParam.x;
         float fAmp = aParam.y * uFlutter;
         float fw = sin(uTime * (6.0 + 4.0 * fract(fPh * 7.13)) + fPh * 6.2831) + 0.5 * sin(uTime * 14.3 + fPh * 17.0);
         transformed.y += (fw * fAmp + uLift * aParam.z) * fTip;
         transformed.z += cos(uTime * 9.1 + fPh * 31.0) * fAmp * 0.6 * fTip;
         vTip = aTip;
         vAo = aParam.w;`,
      );
    shader.fragmentShader =
      'varying vec3 vTip;\nvarying float vAo;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float fU = vMapUv.x;
         diffuseColor.rgb = mix(diffuseColor.rgb, vTip, smoothstep(0.42, 0.9, fU));
         diffuseColor.rgb *= mix(vAo, 1.0, smoothstep(0.0, 0.8, fU));`,
      );
  };
  mat.customProgramCacheKey = () => 'pelican-feather';
  return mat;
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _s = new THREE.Vector3();

/** 由基点、生长方向、表面法线生成羽片矩阵 */
export function featherMatrix(out, base, dir, normal, length, width, lift) {
  _x.copy(dir).multiplyScalar(Math.cos(lift)).addScaledVector(normal, Math.sin(lift)).normalize();
  _y.copy(normal).multiplyScalar(Math.cos(lift)).addScaledVector(dir, -Math.sin(lift)).normalize();
  _z.crossVectors(_x, _y);
  out.makeBasis(_x, _y, _z);
  out.scale(_s.set(length, length, width));
  out.setPosition(base);
  return out;
}

/** 一组实例化羽片 */
export class FeatherSet {
  constructor(material, capacity, name = 'feathers', { castShadow = true } = {}) {
    if (!_geo) _geo = featherGeometry();
    this.capacity = capacity;
    this.count = 0;
    const geo = _geo.clone();
    this.tip = new Float32Array(capacity * 3);
    this.param = new Float32Array(capacity * 4);
    this.normal = new Float32Array(capacity * 3);
    geo.setAttribute('aTip', new THREE.InstancedBufferAttribute(this.tip, 3));
    geo.setAttribute('aParam', new THREE.InstancedBufferAttribute(this.param, 4));
    geo.setAttribute('aNormal', new THREE.InstancedBufferAttribute(this.normal, 3));
    this.mesh = new THREE.InstancedMesh(geo, material, capacity);
    this.mesh.name = name;
    this.mesh.count = 0;
    this.mesh.castShadow = castShadow;
    this.mesh.userData.featherSet = true;   // 标记羽毛组：模型整体遍历时不要覆盖它的阴影开关
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this._m = new THREE.Matrix4();
    this._c = new THREE.Color();
  }

  /** 添加一片羽毛，返回索引 */
  add(base, dir, normal, length, width, lift, { color = 0xffffff, tip = 0xffffff, phase = 0, flutter = 0.02, liftWeight = 0.02, ao = 0.72 } = {}) {
    const i = this.count++;
    this.set(i, base, dir, normal, length, width, lift);
    this._c.set(color);
    this.mesh.setColorAt(i, this._c);
    this._c.set(tip);
    this.tip[i * 3] = this._c.r;
    this.tip[i * 3 + 1] = this._c.g;
    this.tip[i * 3 + 2] = this._c.b;
    this.param[i * 4] = phase;
    this.param[i * 4 + 1] = flutter;
    this.param[i * 4 + 2] = liftWeight;
    this.param[i * 4 + 3] = ao;
    this.mesh.count = this.count;
    return i;
  }

  set(i, base, dir, normal, length, width, lift) {
    featherMatrix(this._m, base, dir, normal, length, width, lift);
    this.mesh.setMatrixAt(i, this._m);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.normal[i * 3] = normal.x;
    this.normal[i * 3 + 1] = normal.y;
    this.normal[i * 3 + 2] = normal.z;
    this.mesh.geometry.attributes.aNormal.needsUpdate = true;
  }

  commit() {
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.geometry.attributes.aTip.needsUpdate = true;
    this.mesh.geometry.attributes.aParam.needsUpdate = true;
    this.mesh.geometry.attributes.aNormal.needsUpdate = true;
  }
}
