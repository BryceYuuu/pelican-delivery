import * as THREE from 'three';
import { mulberry32 } from '../core/math.js';

// 无缝体积纹理。R 用于积云主体，G 用于云边的小尺度侵蚀。
export function createCloudField() {
  const size = 64;
  const rng = mulberry32(734153);
  const makeLattice = cells => ({ cells, data: Float32Array.from({ length: cells ** 3 }, () => rng()) });
  const layers = [4, 8, 16, 32].map(makeLattice);
  const count = size ** 3;
  const data = new Uint8Array(count * 2);
  const smooth = n => n * n * (3 - 2 * n);
  const mix = (a, b, t) => a + (b - a) * t;
  const sample = ({cells, data}, x, y, z) => {
    const scale = cells / size;
    const ix = Math.floor(x * scale);
    const iy = Math.floor(y * scale);
    const iz = Math.floor(z * scale);
    const tx = smooth(x * scale - ix), ty = smooth(y * scale - iy), tz = smooth(z * scale - iz);
    const value = (a, b, c) => data[((c % cells) * cells + b % cells) * cells + a % cells];
    const xy = iz0 => mix(
      mix(value(ix, iy, iz0), value(ix + 1, iy, iz0), tx),
      mix(value(ix, iy + 1, iz0), value(ix + 1, iy + 1, iz0), tx), ty);
    return mix(xy(iz), xy(iz + 1), tz);
  };
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = ((z * size + y) * size + x) * 2;
        const a = sample(layers[0], x, y, z);
        const b = sample(layers[1], x, y, z);
        const c = sample(layers[2], x, y, z);
        const d = sample(layers[3], x, y, z);
        data[i] = Math.round(255 * (a * 0.53 + b * 0.28 + c * 0.14 + d * 0.05));
        data[i + 1] = Math.round(255 * (b * 0.07 + c * 0.40 + d * 0.53));
      }
    }
  }
  const field = new THREE.Data3DTexture(data, size, size, size);
  field.name = 'weather-cloud-field';
  field.format = THREE.RGFormat;
  field.minFilter = field.magFilter = THREE.LinearFilter;
  field.wrapS = field.wrapT = field.wrapR = THREE.RepeatWrapping;
  field.needsUpdate = true;
  return field;
}

export const CLOUD_FIELD_GLSL = /* glsl */ `
uniform highp sampler3D uCloudField;
uniform float uCloudOffset;
vec2 cloudDrift(float time) { return vec2(time * 0.00135, time * 0.00059); }
float cloudWeather(vec2 point) {
  vec2 p = mat2(0.92, 0.38, -0.38, 0.92) * point * vec2(0.045, 0.063);
  return texture(uCloudField, vec3(p.x + 0.24, 0.64, p.y + 0.54)).r;
}
float cloudCut(float cover, float rain) {
  return mix(0.594 - cover * 0.140, 0.427, rain);
}
`;
