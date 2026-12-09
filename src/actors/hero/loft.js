// 放样几何：沿一条脊线扫掠椭圆截面。身体、脖子、喙、翅膀手臂都用它生成。
import * as THREE from 'three';

/** 脊线采样表：把曲线离散成若干帧（位置 + 切向 + 上方向 + 侧方向） */
export class Spine {
  /**
   * @param points 控制点（Vector3 数组）
   * @param ref    参考“上方向”（脊线接近竖直时用前向轴）
   */
  constructor(points, ref = new THREE.Vector3(0, 1, 0), samples = 48) {
    this.curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    this.ref = ref.clone();
    this.n = samples;
    this.C = [];
    this.T = [];
    this.U = [];
    this.S = [];
    for (let i = 0; i <= samples; i++) {
      const s = i / samples;
      const c = this.curve.getPoint(s);
      const t = this.curve.getTangent(s).normalize();
      const u = this.ref.clone().addScaledVector(t, -this.ref.dot(t)).normalize();
      const side = new THREE.Vector3().crossVectors(t, u).normalize();
      this.C.push(c);
      this.T.push(t);
      this.U.push(u);
      this.S.push(side);
    }
  }

  /** 取 s∈[0,1] 处的插值帧 */
  frame(s, out) {
    const f = Math.min(this.n, Math.max(0, s * this.n));
    const i = Math.min(this.n - 1, Math.floor(f));
    const k = f - i;
    out.C.lerpVectors(this.C[i], this.C[i + 1], k);
    out.T.lerpVectors(this.T[i], this.T[i + 1], k).normalize();
    out.U.lerpVectors(this.U[i], this.U[i + 1], k).normalize();
    out.S.lerpVectors(this.S[i], this.S[i + 1], k).normalize();
    return out;
  }
}

export function makeFrame() {
  return { C: new THREE.Vector3(), T: new THREE.Vector3(), U: new THREE.Vector3(), S: new THREE.Vector3() };
}

/** 分段线性/平滑的关键值曲线：keys = [[s, v], ...] */
export function profile(keys, s) {
  if (s <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [s0, v0] = keys[i];
    const [s1, v1] = keys[i + 1];
    if (s <= s1) {
      const k = (s - s0) / (s1 - s0);
      const e = k * k * (3 - 2 * k);
      return v0 + (v1 - v0) * e;
    }
  }
  return keys[keys.length - 1][1];
}

/**
 * 可更新的放样网格。pointFn(s, theta, outPos, outNormal) 写入截面上的点与法线；
 * normalFn 为空时用 computeVertexNormals。
 */
export class Loft {
  constructor(segS, segT, { dynamic = false } = {}) {
    this.segS = segS;
    this.segT = segT;
    const count = (segS + 1) * (segT + 1);
    this.pos = new Float32Array(count * 3);
    this.nor = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    for (let i = 0; i <= segS; i++) {
      for (let j = 0; j <= segT; j++) {
        const o = i * (segT + 1) + j;
        uv[o * 2] = i / segS;
        uv[o * 2 + 1] = j / segT;
      }
    }
    const idx = [];
    for (let i = 0; i < segS; i++) {
      for (let j = 0; j < segT; j++) {
        const a = i * (segT + 1) + j;
        const b = (i + 1) * (segT + 1) + j;
        const c = i * (segT + 1) + j + 1;
        const d = (i + 1) * (segT + 1) + j + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    this.geometry = geo;
    this.dynamic = dynamic;
    this._p = new THREE.Vector3();
    this._n = new THREE.Vector3();
  }

  /** 重新计算所有顶点。pointFn(s, theta, outPos, outNormal) */
  rebuild(pointFn) {
    const { segS, segT, pos, nor, _p, _n } = this;
    for (let i = 0; i <= segS; i++) {
      const s = i / segS;
      for (let j = 0; j <= segT; j++) {
        const o = (i * (segT + 1) + j) * 3;
        _n.set(0, 0, 0);
        pointFn(s, (j / segT) * Math.PI * 2, _p, _n);
        pos[o] = _p.x;
        pos[o + 1] = _p.y;
        pos[o + 2] = _p.z;
        nor[o] = _n.x;
        nor[o + 1] = _n.y;
        nor[o + 2] = _n.z;
      }
    }
    if (!this.dynamic) this.geometry.computeVertexNormals();
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
    this.geometry.computeBoundingSphere();
  }
}
