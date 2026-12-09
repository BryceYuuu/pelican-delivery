// 沿街门窗的拱石和墙洞，局部 +Z 为正面。
import * as THREE from 'three';
import { box, paint } from './kitlib.js';

export function facing(parts, x, z, dir, build) {
  const local = [];
  build(local);
  for (const geo of local) {
    if (dir < 0) geo.rotateY(Math.PI);
    parts.push(geo.translate(x, 0, z));
  }
}

// 楔形拱石：内圈分 steps 段，好让顶点色在石块中间做出高光、边缘压暗成缝
function wedgeShape(inner, outer, a, b, steps = 2) {
  const shape = new THREE.Shape();
  const span = (b - a) / steps;
  shape.moveTo(inner * Math.cos(a), inner * Math.sin(a));
  for (let i = 1; i <= steps; i++) {
    const t = a + span * i;
    shape.lineTo(inner * Math.cos(t), inner * Math.sin(t));
  }
  shape.lineTo(outer * Math.cos(b), outer * Math.sin(b));
  for (let i = steps - 1; i >= 0; i--) {
    const t = a + span * i;
    shape.lineTo(outer * Math.cos(t), outer * Math.sin(t));
  }
  shape.closePath();
  return shape;
}

export function stoneArch(parts, radius, spring, bottom, depth, tones, count = 7) {
  const band = Math.max(0.12, radius * 0.19);
  for (let k = 0; k < count; k++) {
    const a = Math.PI * k / count + 0.012;
    const b = Math.PI * (k + 1) / count - 0.012;
    const shape = wedgeShape(radius, radius + band, a, b);
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    // 每块拱石单独调色：中间受光、边缘压暗成缝，石与石之间再错开一点色差
    const base = new THREE.Color(tones[(k + 1) % tones.length]);
    const mid = (a + b) / 2;
    const half = (b - a) / 2;
    const tone = 0.90 + ((k * 7) % 5) / 5 * 0.20;
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const ang = Math.atan2(pos.getY(i), pos.getX(i));
      const t = Math.min(1, Math.abs(ang - mid) / half);
      const shade = 0.70 + 0.38 * (1 - t * t);
      col[i * 3] = base.r * shade * tone;
      col[i * 3 + 1] = base.g * shade * tone;
      col[i * 3 + 2] = base.b * shade * tone;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(geo.translate(0, spring, -depth * 0.2));
  }
  for (const side of [-1, 1]) {
    parts.push(box(band, spring - bottom, depth, side * (radius + band / 2), (spring + bottom) / 2, depth * 0.3, tones[0]));
    parts.push(box(band * 1.37, 0.12, depth * 1.25, side * (radius + band / 2), spring - 0.05, depth * 0.31, tones[1]));
  }
}

// 嵌入墙洞后的拱形门板或玻璃。
export function archedPanel(radius, spring, bottom, z, color) {
  const shape = new THREE.Shape();
  shape.moveTo(-radius, bottom);
  shape.lineTo(radius, bottom);
  shape.lineTo(radius, spring);
  for (let k = 1; k <= 10; k++) {
    const a = k * Math.PI / 10;
    shape.lineTo(Math.cos(a) * radius, spring + Math.sin(a) * radius);
  }
  shape.closePath();
  return paint(new THREE.ShapeGeometry(shape), color).translate(0, 0, z);
}

// 补足起拱线以上的墙面，保留拱形洞口。
export function archSpandrel(parts, radius, spring, top, depth, color) {
  const shape = new THREE.Shape();
  shape.moveTo(-radius, top);
  shape.lineTo(-radius, spring);
  for (let k = 1; k <= 10; k++) {
    const a = Math.PI * (1 - k / 10);
    shape.lineTo(Math.cos(a) * radius, spring + Math.sin(a) * radius);
  }
  shape.lineTo(radius, top);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  parts.push(paint(geo, color).translate(0, 0, -depth));
}
