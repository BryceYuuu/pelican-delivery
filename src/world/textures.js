// 程序化贴图：全部用 Canvas 现场生成，不依赖外部素材。
import * as THREE from 'three';
import { mulberry32, clamp } from '../core/math.js';

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function canvasTexture(canvas, { srgb = true, repeat = null, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}

/** 可平铺的 value noise 场，返回 [0,1] */
export function tileNoise(size, cells, seed) {
  const out = new Float32Array(size * size);
  const rnd = mulberry32(seed);
  const lat = new Float32Array(cells * cells);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const s = cells / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x * s;
      const fy = y * s;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const tx = fx - ix;
      const ty = fy - iy;
      const ux = tx * tx * (3 - 2 * tx);
      const uy = ty * ty * (3 - 2 * ty);
      const x0 = ix % cells;
      const x1 = (ix + 1) % cells;
      const y0 = iy % cells;
      const y1 = (iy + 1) % cells;
      const a = lat[y0 * cells + x0];
      const b = lat[y0 * cells + x1];
      const c = lat[y1 * cells + x0];
      const d = lat[y1 * cells + x1];
      const top = a + (b - a) * ux;
      const bot = c + (d - c) * ux;
      out[y * size + x] = top + (bot - top) * uy;
    }
  }
  return out;
}

export function tileFbm(size, cells, octaves, seed) {
  const out = new Float32Array(size * size);
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = tileNoise(size, Math.min(cells << o, size / 2), seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    norm += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/** 由高度场生成切线空间法线贴图（可平铺） */
export function normalFromHeight(height, size, strength = 2) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xl = height[y * size + ((x - 1 + size) % size)];
      const xr = height[y * size + ((x + 1) % size)];
      const yu = height[((y - 1 + size) % size) * size + x];
      const yd = height[((y + 1) % size) * size + x];
      let nx = (xl - xr) * strength;
      let ny = (yu - yd) * strength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      nx *= inv;
      ny *= inv;
      const i = (y * size + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * 沥青路面：U 方向 10 米一循环，V 方向覆盖整个路宽。
 * 车道线直接画进贴图，避免远距离 z-fighting，并带磨损。
 */
export function asphaltTextures({ size = 1024, roadWidth = 9, period = 10 } = {}) {
  const S = size;
  const n1 = tileFbm(S, 8, 4, 11);
  const n2 = tileFbm(S, 64, 2, 23);
  const n3 = tileNoise(S, 256, 37);
  const wear = tileFbm(S, 32, 3, 71);
  const color = makeCanvas(S, S);
  const ctx = color.getContext('2d');
  const img = ctx.createImageData(S, S);
  const RS = 512;
  const r1 = tileFbm(RS, 8, 4, 11);
  const r2 = tileFbm(RS, 64, 2, 23);
  const rough = makeCanvas(RS, RS);
  const rctx = rough.getContext('2d');
  const rimg = rctx.createImageData(RS, RS);
  const height = new Float32Array(RS * RS);

  for (let y = 0; y < S; y++) {
    const z = (y / S - 0.5) * roadWidth; // 贴图 V → 道路横向
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const speck = n3[i] > 0.8 ? (n3[i] - 0.8) * 2.0 : 0;
      let v = 0.48 + (n1[i] - 0.5) * 0.07 + (n2[i] - 0.5) * 0.1 + speck * 0.3;
      // 车道线：两侧路缘线与唯一的中央虚线
      const xx = (x / S) * period;
      const edge = Math.max(0, 1 - Math.abs(Math.abs(z) - 4.3) / 0.085);
      const center = xx < 4 ? Math.max(0, 1 - Math.abs(z) / 0.075) : 0;
      let line = Math.max(edge, center);
      if (line > 0) {
        line = clamp(line * 1.6);
        const chip = clamp((wear[i] - 0.34) * 3.2) * (0.75 + 0.25 * n3[i]);
        const paint = 0.96 + (n2[i] - 0.5) * 0.12;
        v = v + (paint - v) * line * chip;
      }
      img.data[i * 4] = 255 * clamp(v * 1.03);
      img.data[i * 4 + 1] = 255 * clamp(v);
      img.data[i * 4 + 2] = 255 * clamp(v * 0.95);
      img.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  for (let i = 0; i < RS * RS; i++) {
    const r = clamp(0.9 + (r1[i] - 0.5) * 0.12 + (r2[i] - 0.5) * 0.16);
    rimg.data[i * 4] = rimg.data[i * 4 + 1] = rimg.data[i * 4 + 2] = 255 * r;
    rimg.data[i * 4 + 3] = 255;
    height[i] = r2[i] * 0.8 + (r1[i] - 0.5) * 0.08;
  }
  rctx.putImageData(rimg, 0, 0);

  return {
    map: canvasTexture(color, { aniso: 16 }),
    roughnessMap: canvasTexture(rough, { srgb: false, aniso: 16 }),
    normalMap: canvasTexture(normalFromHeight(height, RS, 2.2), { srgb: false, aniso: 16 }),
  };
}

/** 人行道铺砖 */
export function paverTextures({ size = 512 } = {}) {
  const S = size;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(5);
  ctx.fillStyle = '#b9ad98';
  ctx.fillRect(0, 0, S, S);
  const rows = 8;
  const cols = 4;
  const rh = S / rows;
  const cw = S / cols;
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? cw / 2 : 0;
    for (let q = -1; q < cols; q++) {
      const l = 66 + rnd() * 9;
      ctx.fillStyle = `hsl(${34 + rnd() * 8}, ${14 + rnd() * 8}%, ${l}%)`;
      ctx.fillRect(q * cw + off + 1.5, r * rh + 1.5, cw - 3, rh - 3);
    }
  }
  const n = tileFbm(S, 32, 3, 91);
  const img = ctx.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) {
    const k = 0.9 + n[i] * 0.2;
    img.data[i * 4] *= k;
    img.data[i * 4 + 1] *= k;
    img.data[i * 4 + 2] *= k;
  }
  ctx.putImageData(img, 0, 0);
  return { map: canvasTexture(c, { aniso: 8 }) };
}

/** 石砌海堤 */
export function stoneTextures({ size = 512 } = {}) {
  const S = size;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(17);
  ctx.fillStyle = '#8f8576';
  ctx.fillRect(0, 0, S, S);
  const rows = 6;
  const rh = S / rows;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * 60;
    while (x < S) {
      const w = 60 + rnd() * 70;
      const l = 58 + rnd() * 14;
      ctx.fillStyle = `hsl(${30 + rnd() * 14}, ${8 + rnd() * 8}%, ${l}%)`;
      const x0 = x + 2;
      const x1 = Math.min(S, x + w - 2);
      ctx.fillRect(x0, r * rh + 2, x1 - x0, rh - 4);
      if (x + w > S) ctx.fillRect(0, r * rh + 2, x + w - S - 2, rh - 4); // 平铺接缝
      x += w;
    }
  }
  const n = tileFbm(S, 16, 4, 53);
  const img = ctx.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) {
    const k = 0.84 + n[i] * 0.32;
    img.data[i * 4] *= k;
    img.data[i * 4 + 1] *= k;
    img.data[i * 4 + 2] *= k;
  }
  ctx.putImageData(img, 0, 0);
  return { map: canvasTexture(c, { aniso: 8 }) };
}

/** 木板：U 方向为木纹走向 */
export function woodTexture({ w = 512, h = 128, base = [201, 148, 92], seed = 9 } = {}) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const n1 = tileFbm(w, 4, 4, seed);
  const n2 = tileNoise(w, 64, seed + 3);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const warp = n1[i] * 26;
      const grain = Math.sin((y + warp) * 0.55) * 0.5 + 0.5;
      const fine = Math.sin((y * 2.3 + warp * 2.0 + x * 0.05)) * 0.5 + 0.5;
      const k = 0.78 + 0.16 * grain + 0.08 * fine + (n2[i] - 0.5) * 0.06;
      img.data[i * 4] = clamp(base[0] * k, 0, 255);
      img.data[i * 4 + 1] = clamp(base[1] * k, 0, 255);
      img.data[i * 4 + 2] = clamp(base[2] * k, 0, 255);
      img.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(c, { aniso: 8 });
}

/** 文字 / 标志贴图（透明底） */
export function labelTexture(draw, w = 512, h = 256) {
  const c = makeCanvas(w, h);
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
