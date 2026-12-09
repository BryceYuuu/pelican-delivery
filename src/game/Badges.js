// 徽章渲染器：所有玩法标记（食物 icon、对话气泡、飞行中的食物、贴地的取餐区 / 送达区、引导光带）
// 共用一个 InstancedMesh（1 个 draw call）。每帧由玩法层调用 begin() → bill()/flat() → end() 提交。
import * as THREE from 'three';
import { cellUV } from './foodIcons.js';

const VERT = [
  'attribute vec3 aPos;',
  'attribute vec4 aRect;',
  'attribute vec4 aParam;',   // x: 横向尺寸（米）  y: 旋转（面向镜头）/ 路面坡度（贴地）  z: 不透明度  w: 0 = 面向镜头, 1 = 贴地
  'attribute vec2 aExtra;',   // 纵向尺寸（米）：面向镜头时与横向相同，贴地时是区带宽度
  'attribute vec3 aTint;',    // 逐实例染色（线性空间乘法），默认白色
  'varying vec2 vUv;',
  'varying float vOpacity;',
  'varying vec3 vTint;',
  'void main() {',
  '  vec2 corner = position.xy;',
  '  float c = cos(aParam.y);',
  '  float s = sin(aParam.y);',
  '  vec4 bill = viewMatrix * vec4(aPos, 1.0);',
  '  bill.xy += vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c) * aParam.x;',
  '  vec3 ground = aPos + vec3(corner.x * aParam.x, corner.x * aParam.x * aParam.y, corner.y * aExtra.x);',
  '  vec4 flatView = viewMatrix * vec4(ground, 1.0);',
  '  gl_Position = projectionMatrix * mix(bill, flatView, step(0.5, aParam.w));',
  '  vUv = aRect.xy + mix(uv, uv.yx, step(0.5, aParam.w)) * aRect.zw;',
  '  vOpacity = aParam.z;',
  '  vTint = aTint;',
  '}',
].join('\n');

const FRAG = [
  'uniform sampler2D uMap;',
  'varying vec2 vUv;',
  'varying float vOpacity;',
  'varying vec3 vTint;',
  'void main() {',
  '  vec4 t = texture2D(uMap, vUv);',
  '  float a = t.a * vOpacity;',
  '  if (a < 0.004) discard;',
  '  gl_FragColor = vec4(t.rgb * vTint, a);',
  '}',
].join('\n');

export class Badges {
  constructor(texture, capacity = 192) {
    this.capacity = capacity;
    this.count = 0;
    /** 静音：看风景模式下不提交任何标记（计时照常推进） */
    this.muted = false;
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    const attr = (size) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPos = attr(3);
    this.aRect = attr(4);
    this.aParam = attr(4);
    this.aExtra = attr(2);
    this.aTint = attr(3);
    this.aTint.array.fill(1);
    geo.setAttribute('aPos', this.aPos);
    geo.setAttribute('aRect', this.aRect);
    geo.setAttribute('aParam', this.aParam);
    geo.setAttribute('aExtra', this.aExtra);
    geo.setAttribute('aTint', this.aTint);
    geo.instanceCount = 0;
    this.geometry = geo;
    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: texture } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide, // 贴地四边形的正面朝下，必须双面渲染
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'delivery-badges';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
  }

  begin() {
    this.count = 0;
  }

  _push(x, y, z, sx, sy, cell, opacity, a, b, tint) {
    const i = this.count;
    if (this.muted || i >= this.capacity || opacity <= 0.004) return;
    const p = this.aPos.array;
    const r = this.aRect.array;
    const q = this.aParam.array;
    const e = this.aExtra.array;
    const t = this.aTint.array;
    p[i * 3] = x;
    p[i * 3 + 1] = y;
    p[i * 3 + 2] = z;
    const uv = cellUV(cell);
    r[i * 4] = uv[0];
    r[i * 4 + 1] = uv[1];
    r[i * 4 + 2] = uv[2];
    r[i * 4 + 3] = uv[3];
    q[i * 4] = sx;
    q[i * 4 + 1] = a;
    q[i * 4 + 2] = opacity;
    q[i * 4 + 3] = b;
    e[i * 2] = sy;
    t[i * 3] = tint ? tint[0] : 1;
    t[i * 3 + 1] = tint ? tint[1] : 1;
    t[i * 3 + 2] = tint ? tint[2] : 1;
    this.count = i + 1;
  }

  /** 面向镜头的徽章 */
  bill(x, y, z, size, cell, opacity = 1, rotation = 0, tint = null) {
    this._push(x, y, z, size, size, cell, opacity, rotation, 0, tint);
  }

  /** 贴地的标记：sx 沿道路方向、sy 沿横向（slope 为该处路面沿 x 的坡度） */
  flat(x, y, z, sx, sy, cell, opacity = 1, slope = 0, tint = null) {
    this._push(x, y, z, sx, sy, cell, opacity, slope, 1, tint);
  }

  end() {
    const n = this.count;
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n > 0) {
      this.aPos.needsUpdate = true;
      this.aRect.needsUpdate = true;
      this.aParam.needsUpdate = true;
      this.aExtra.needsUpdate = true;
      this.aTint.needsUpdate = true;
    }
  }

  /** 立即清空（玩法关闭时调用） */
  clear() {
    this.count = 0;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }
}
