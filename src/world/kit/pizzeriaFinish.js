// 可循环的建筑表面图集。通道分别记录高低、灰泥脱落、顺纹和细砂。
import * as THREE from 'three';
import { mulberry32 } from '../../core/math.js';

function grid(size, rnd) {
  return { size, values: Float32Array.from({ length: size * size }, rnd) };
}

function field({ size, values }, u, v) {
  const x = u * size;
  const y = v * size;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const x0 = (ix + size) % size;
  const y0 = (iy + size) % size;
  const x1 = (x0 + 1) % size;
  const y1 = (y0 + 1) % size;
  const tx = x - ix;
  const ty = y - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = values[y0 * size + x0] * (1 - sx) + values[y0 * size + x1] * sx;
  const b = values[y1 * size + x0] * (1 - sx) + values[y1 * size + x1] * sx;
  return a * (1 - sy) + b * sy;
}

export function createPizzeriaFinish() {
  const size = 512;
  const rnd = mulberry32(425413);
  const broad = grid(12, rnd);
  const flecks = grid(46, rnd);
  const aggregate = grid(120, rnd);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const large = field(broad, u, v);
      const medium = field(flecks, u, v);
      const sand = field(aggregate, u, v);
      const fine = rnd();
      const decay = THREE.MathUtils.smoothstep(0.58 * medium + 0.3 * large + 0.12 * sand, 0.67, 0.80);
      const grain = 0.5 + 0.32 * Math.sin((v * 32 + large * 0.68 + medium * 0.11) * 2 * Math.PI) + 0.13 * (sand - 0.5);
      const i = (y * size + x) * 4;
      data[i] = Math.round(255 * (0.62 * large + 0.20 * medium + 0.10 * sand + 0.08 * fine));
      data[i + 1] = Math.round(255 * decay);
      data[i + 2] = Math.round(255 * grain);
      data[i + 3] = Math.round(255 * (0.65 * sand + 0.35 * fine));
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

export function createPizzeriaPlaque() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const face = ctx.createLinearGradient(0, 0, 0, 256);
  face.addColorStop(0, '#e8d2a2');
  face.addColorStop(1, '#c6a570');
  ctx.fillStyle = face;
  ctx.fillRect(0, 0, 512, 256);
  const rnd = mulberry32(15613);
  for (let i = 0; i < 6000; i++) {
    ctx.fillStyle = i % 3 ? 'rgba(70,50,33,.09)' : 'rgba(251,230,182,.16)';
    ctx.fillRect(rnd() * 512, rnd() * 256, 0.7 + rnd() * 2.7, 0.6 + rnd() * 1.3);
  }
  ctx.strokeStyle = '#775839';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, 476, 220);
  ctx.lineWidth = 1;
  ctx.strokeRect(26, 26, 460, 204);
  ctx.fillStyle = '#4d3425';
  ctx.font = '600 113px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PIZZA', 256, 132, 418);
  for (const x of [34, 478]) for (const y of [34, 222]) {
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
