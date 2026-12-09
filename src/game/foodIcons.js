import { drawDish } from './menuArt.js';
import * as THREE from 'three';
import { makeCanvas } from '../world/textures.js';
import { iconShapes } from '../ui/icons.js';
import { FOODS } from '../world/kit/deliveryLayout.js';

export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 6;
const CELL = 192;
const TAU = Math.PI * 2;

const cells = offset => Object.fromEntries(FOODS.map((food,i)=>[food,offset+i]));
export const CELLS = {
  badge:cells(0), bubble:cells(8), thanks:16, ring:17, glow:18, heart:19,
  pickup:20, delivery:21, check:22, miss:23,
};

/** 格子索引 → 图集里的像素位置（左上角） */
function cellOrigin(index) {
  return [(index % ATLAS_COLS) * CELL, Math.floor(index / ATLAS_COLS) * CELL];
}

const UV_CACHE = [];
/** 格子索引 → uv 矩形 [u0, v0, du, dv]（四周内缩 2 px，避免 mipmap 串格） */
export function cellUV(index) {
  if (!UV_CACHE[index]) {
    const [x, y] = cellOrigin(index);
    const padU = 2 / (CELL * ATLAS_COLS);
    const padV = 2 / (CELL * ATLAS_ROWS);
    UV_CACHE[index] = [
      x / (CELL * ATLAS_COLS) + padU,
      1 - (y + CELL) / (CELL * ATLAS_ROWS) + padV,
      1 / ATLAS_COLS - padU * 2,
      1 / ATLAS_ROWS - padV * 2,
    ];
  }
  return UV_CACHE[index];
}

/** 按 24 网格的图标路径绘制（线稿或填充） */
function drawIcon(ctx, name, cx, cy, size, color, weight, fill = false) {
  const shapes = iconShapes(name);
  if (!shapes.length) return;
  const k = size / 24;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(k, k);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = weight / k;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of shapes) {
    if (s.type === 'path') {
      const p = new Path2D(s.d);
      if (fill) ctx.fill(p);
      else ctx.stroke(p);
    } else {
      ctx.beginPath();
      ctx.arc(s.cx, s.cy, s.r, 0, TAU);
      if (fill) ctx.fill();
      else ctx.stroke();
    }
  }
  ctx.restore();
}

/** 圆形徽章：柔光外晕 + 实心圆 + 白色描边 + 白色图标 */
function drawBadge(ctx, x, y, food) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  ctx.save();
  ctx.translate(cx,cy);
  ctx.strokeStyle='#285c58'; ctx.lineWidth=8;
  ctx.beginPath();ctx.arc(0,-41,24,Math.PI,0);ctx.stroke();
  ctx.fillStyle='#276861';ctx.strokeStyle='#fff1cf';ctx.lineWidth=5;
  ctx.beginPath();ctx.roundRect(-65,-44,130,111,[15,15,25,25]);ctx.fill();ctx.stroke();
  ctx.fillStyle='#fff0ce';ctx.beginPath();ctx.roundRect(-52,-34,104,81,13);ctx.fill();
  drawDish(ctx,food,0,6,79);
  ctx.fillStyle='#e7be73';ctx.fillRect(-16,55,32,3);
  ctx.restore();
}

/** 圆角徽章（完成 / 错过） */
function drawStamp(ctx, x, y, color, name) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  const r = CELL * 0.34;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();
  ctx.lineWidth = CELL * 0.03;
  ctx.strokeStyle = 'rgba(255,255,255,0.96)';
  ctx.stroke();
  drawIcon(ctx, name, cx, cy, r * 1.2, '#ffffff', CELL * 0.045);
}

/** 对话气泡：白色圆角矩形 + 朝下的尾巴，带柔和投影 */
function drawBubble(ctx, x, y, paint) {
  const cx = x + CELL / 2;
  const cy = y + CELL * 0.42;
  const w = CELL * 0.74;
  const h = CELL * 0.62;
  ctx.save();
  ctx.shadowColor = 'rgba(8,12,18,0.45)';
  ctx.shadowBlur = CELL * 0.06;
  ctx.shadowOffsetY = CELL * 0.02;
  ctx.fillStyle = '#fff3db';
  ctx.strokeStyle='#ac604c'; ctx.lineWidth=5;
  ctx.beginPath();
  const l=cx-w/2, r=cx+w/2, t=cy-h/2, b=cy+h/2, rad=CELL*.13;
  ctx.moveTo(l+rad,t);ctx.arcTo(r,t,r,b,rad);ctx.arcTo(r,b,r-rad,b,rad);
  ctx.lineTo(cx+CELL*.10,b);ctx.lineTo(cx, b+CELL*.14);ctx.lineTo(cx-CELL*.08,b);
  ctx.arcTo(l,b,l,t,rad);ctx.arcTo(l,t,l+rad,t,rad);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
  paint(cx, cy);
}

function drawRing(ctx, x, y) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  const g = ctx.createRadialGradient(cx, cy, CELL * 0.26, cx, cy, CELL * 0.46);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.95)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, CELL * 0.46, 0, TAU);
  ctx.fill();
}

function drawGlow(ctx, x, y) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, CELL * 0.45);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, CELL * 0.45, 0, TAU);
  ctx.fill();
}

// A translucent pavement stencil with open registration corners. Keep the
// pictograms bold enough to read at the shallow angle of the riding camera.
function drawZone(ctx, x, y, color, delivery) {
  ctx.save();
  ctx.translate(x + CELL / 2, y + CELL / 2);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(-89, -89, 178, 178, 17);
  ctx.fill();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = delivery ? '#f6c8ae' : '#a9ded0';
  ctx.lineWidth = 5;
  for (let corner = 0; corner < 4; corner++) {
    ctx.beginPath();
    ctx.moveTo(-78, -44);
    ctx.lineTo(-78, -64);
    ctx.quadraticCurveTo(-78, -78, -64, -78);
    ctx.lineTo(-44, -78);
    ctx.stroke();
    ctx.rotate(Math.PI / 2);
  }
  ctx.strokeStyle = 'rgba(255,247,222,0.95)';
  ctx.lineWidth = 9;
  if (delivery) {
    // A hand offering a parcel, leaving the middle open to the road grain.
    ctx.stroke(new Path2D('M-12 -47 L21 -47 Q25 -47 25 -43 L25 -20 Q25 -16 21 -16 L-12 -16 Q-16 -16 -16 -20 L-16 -43 Q-16 -47 -12 -47 Z'));
    ctx.stroke(new Path2D('M-49 18 L-33 7 Q-25 1 -13 4 L4 9 Q17 13 11 22 L-8 21 M9 22 L36 6 Q46 0 49 8 Q51 13 44 19 L17 40 Q9 46 -2 44 L-30 36 L-41 42'));
    ctx.lineWidth = 5;
    ctx.stroke(new Path2D('M4 -44 L4 -35'));
  } else {
    // Takeaway carrier with a folded gusset and a separate loop handle.
    ctx.stroke(new Path2D('M-32 -19 L32 -19 L39 36 Q39 42 31 42 L-31 42 Q-39 42 -39 36 Z M-15 -19 L-15 -28 Q-15 -47 0 -47 Q15 -47 15 -28 L15 -19'));
    ctx.lineWidth = 6;
    ctx.stroke(new Path2D('M-12 13 Q0 24 14 8'));
  }
  ctx.restore();
}

export function buildFoodAtlas() {
  const canvas = makeCanvas(CELL * ATLAS_COLS, CELL * ATLAS_ROWS);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  FOODS.forEach((food, i) => {
    drawBadge(ctx, ...cellOrigin(CELLS.badge[food]), food);
    drawBubble(ctx, ...cellOrigin(CELLS.bubble[food]), (cx, cy) => {
      drawDish(ctx, food, cx, cy, CELL * 0.47);
    });
  });
  drawBubble(ctx, ...cellOrigin(CELLS.thanks), (cx, cy) => {
    drawIcon(ctx, 'check', cx, cy, CELL * 0.4, '#12a096', CELL * 0.05);
  });
  drawRing(ctx, ...cellOrigin(CELLS.ring));
  drawGlow(ctx, ...cellOrigin(CELLS.glow));
  drawIcon(ctx, 'heart', ...cellOrigin(CELLS.heart).map((v) => v + CELL / 2), CELL * 0.72, '#f2704a', 0, true);
  drawZone(ctx, ...cellOrigin(CELLS.pickup), 'rgba(37,105,96,0.44)', false);
  drawZone(ctx, ...cellOrigin(CELLS.delivery), 'rgba(154,85,67,0.43)', true);
  drawStamp(ctx, ...cellOrigin(CELLS.check), '#12a096', 'check');
  drawStamp(ctx, ...cellOrigin(CELLS.miss), '#c9523f', 'cross');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
