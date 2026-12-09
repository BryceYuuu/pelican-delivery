// 程序化几何工具。
import * as THREE from 'three';
import { groundRise } from './layout.js';

/**
 * 沿 X 方向拉伸一条 (z, y) 折线剖面，路面随两端山丘抬升。
 * 剖面方向决定法线朝向：dz>0 的段朝上，dy>0 的段朝 -Z。
 */
export function extrudeAlongX(profile, x0, x1, step, { uvLen = 1 } = {}) {
  const nx = Math.max(2, Math.round((x1 - x0) / step) + 1);
  const np = profile.length;
  const pos = new Float32Array(nx * np * 3);
  const uv = new Float32Array(nx * np * 2);
  const cum = [0];
  for (let i = 1; i < np; i++) {
    cum.push(cum[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]));
  }
  for (let ix = 0; ix < nx; ix++) {
    const x = x0 + ((x1 - x0) * ix) / (nx - 1);
    const e = groundRise(x);
    for (let ip = 0; ip < np; ip++) {
      const o = ix * np + ip;
      pos[o * 3] = x;
      pos[o * 3 + 1] = profile[ip][1] + e;
      pos[o * 3 + 2] = profile[ip][0];
      uv[o * 2] = x / uvLen;
      uv[o * 2 + 1] = cum[ip] / uvLen;
    }
  }
  const idx = [];
  for (let ix = 0; ix < nx - 1; ix++) {
    for (let ip = 0; ip < np - 1; ip++) {
      const a = ix * np + ip;
      const b = (ix + 1) * np + ip;
      const c = ix * np + ip + 1;
      const d = (ix + 1) * np + ip + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
