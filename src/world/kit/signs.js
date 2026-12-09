// 餐厅招牌：一张 4 列 × 2 行的图集，8 个格子对应 8 道菜。
//
//   列 = 餐厅序号（REST_X 的下标 0..3）→ 逐实例属性 aCell.x
//   行 = 槽位奇偶 → 烘进招牌面片的 UV：kit 槽位 i 对应玩法槽位 j = i + 2·lap，
//       所以同一家店在奇/偶槽位上轮换两种菜，绕圈（lap）不改变菜品。
//
// 招牌面统一 7:1（SIGN_ASPECT），普通变体与海滨变体共用同一张图集，文字不会被拉伸。
// 招牌沿用建筑上原本那块面片（不新增几何、不新增 kit.add 批次）。
import * as THREE from 'three';
import { makeCanvas, canvasTexture } from '../textures.js';
import { SLOT_X0, PERIOD } from '../layout.js';

export const SIGN_COLS = 4;
export const SIGN_ROWS = 2;
export const SIGN_ASPECT = 7;
const CELL_W = 896;
const CELL_H = 128;

/** 每家店（列）的配色，与 buildings.js 里各变体的 accent 呼应 */
const STYLE = [
  { accent: '#12a096', deep: '#0a6f68', plate: '#f6ecd8' },
  { accent: '#c96a4a', deep: '#96452f', plate: '#f8ecda' },
  { accent: '#e0a33c', deep: '#b0781f', plate: '#f9f0da' },
  { accent: '#7a4b63', deep: '#573248', plate: '#f4e9de' },
];

/** 搪瓷牌上的一行英文副标 */
const EN = {
  burger: 'CHARCOAL CHEESE BURGER', taco: 'LIME CORN TACO', pizza: 'WOOD-FIRED PIZZA',
  flatbread: 'OLIVE FLATBREAD', ramen: 'SOFT EGG RAMEN', dumplings: 'SHRIMP DUMPLING',
  coffee: 'SEA SALT LATTE', gelato: 'BERRY GELATO',
};

/* 菜品小图标：与 HUD 的餐品画法一致（自绘，避免世界层依赖游戏层） */
const DISH_ART = {
  burger: [
    ['#eeb656', 'M3 11C4 2 19 1 21 11Z'], ['#fff0c6', 'M7 8l1-1m3-1 1-.4m3.5 1 .9.5', 1],
    ['#719950', 'M2 12q2-2 4 0t4 0t4 0t4 0q2-2 4 0l-2 2H4Z'], ['#563b35', 'M3 14h18l-1 3H4Z'],
    ['#eeb656', 'M4 16l7 2 3-2h6l-1 4Q12 22 5 20Z']],
  pizza: [
    ['#eeb656', 'M3 6Q11 1 21 6L9 22Z'], ['#fff0c6', 'M5 7q7-3 14 0l-9 12Z'],
    ['#cb5345', 'M8 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 12a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0'],
    ['#719950', 'M8 13q4 0 2 3q-2 0-2-3'], ['#c48a4a', 'M3 6q9-5 18 0', 1]],
  ramen: [
    ['#563b35', 'M12 10l8-8m-6 9 8-7', 1], ['#fff0c6', 'M3 12q1-7 6-5q6-4 12 5Z'],
    ['#719950', 'M5 10q2-5 5-3l-2 5Z'], ['#fff8e4', 'M13 10q-1-6 3-6t2 7Z'],
    ['#eeb656', 'M14 8a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0'],
    ['#cb5345', 'M2 12h20q-2 7-8 8h-4q-6-1-8-8Z'], ['#fff0c6', 'M4 14h16', 1],
    ['#563b35', 'M9 20h6v1H9Z']],
  coffee: [
    ['#eeb656', 'M3 19q9-2 18 0q-2 3-10 3q-7 0-8-3Z'], ['#437e7c', 'M16 9q7-1 5 4q-2 4-6 3', 1],
    ['#437e7c', 'M4 8q6-2 13 0v5q-1 6-6 6q-6 0-7-6Z'], ['#563b35', 'M4 8q6-4 13 0q-5 4-13 0Z'],
    ['#fff0c6', 'M7 8q2-2 4 0q2-2 3-1q0 2-3 3Z'], ['#eeb656', 'M8 5q-2-1 0-3m4 3q-1-1 1-3', 1]],
  taco: [
    ['#eeb656', 'M2 17Q4 1 12 3q8 0 10 14q-9 6-20 0Z'], ['#563b35', 'M3 16q2-10 8-10q8-1 10 11Z'],
    ['#719950', 'M3 15q-1-4 3-4q-1-4 3-3q2-4 5-1q3-3 4 1q5 0 3 7Z'],
    ['#cb5345', 'M6 11l3-3 3 3-2 3Zm8-2 3-1 2 3-3 2Z'], ['#eeb656', 'M2 17q8-10 19-5q-1 10-12 8Z'],
    ['#b8763f', 'M7 17l1-.5m4 0 1-1m4-1h.7', 1]],
  flatbread: [
    ['#eeb656', 'M2 14q0-5 9-7l9-2 2 6q-4 7-16 9Z'], ['#fff0c6', 'M3 14q3-5 16-7l1 3q-5 6-15 8Z'],
    ['#cb5345', 'M7 13l3-2 2 1-2 3Zm7-4 3-1 1 2-3 2Z'],
    ['#719950', 'M6 12q-2-6 4-4q0 4-4 4Zm7 1q1-5 6-4q-2 4-6 4Z'],
    ['#563b35', 'M10 10a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0']],
  dumplings: [
    ['#437e7c', 'M2 14q8-5 20 0v4q-9 6-20 0Z'], ['#eeb656', 'M3 16q8 4 18 0', 1],
    ['#fff0c6', 'M8 11q1-4 5-7l2 2 2-1 3 4q1 4-5 5Z'], ['#fff8e4', 'M3 15q0-3 3-5l3-3 2 2 2-1 3 5q-3 5-13 2Z'],
    ['#c89768', 'M6 13l3-4m1 5 1-4m3 2-1-2', 1], ['#719950', 'M15 17q3-4 5-3q-1 4-5 3Z']],
  gelato: [
    ['#eeb656', 'M5 12h14l-6 10h-2Z'], ['#b6744b', 'M8 14l6 5m2-5-5 5', 1],
    ['#8d5277', 'M10 9q-2-6 4-7q6-1 6 6l-2 3Z'], ['#e4979f', 'M3 11q0-6 6-6q5 0 6 6l-3 3-3-1-3 1Z'],
    ['#fff0c6', 'M6 8q1-2 3-1', 1], ['#719950', 'M13 3q-1-3 4-3q0 3-4 3Z']],
};

function drawDish(ctx, id, x, y, size) {
  const art = DISH_ART[id];
  if (!art) return;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const [color, d, line] of art) {
    const path = new Path2D(d);
    if (!line) { ctx.fillStyle = color; ctx.fill(path); }
    ctx.strokeStyle = line ? color : '#473f39';
    ctx.lineWidth = line ? 1 : 0.52;
    ctx.stroke(path);
  }
  ctx.restore();
}

/** 一个格子：搪瓷底板 + 边框 + 菜品徽章 + 中文菜名 + 英文副标 + 今日招牌角标 */
function drawCell(ctx, ox, oy, shop, parity, dishOf, labelOf) {
  const food = dishOf(shop, parity);
  const label = labelOf(food) || food;
  const st = STYLE[shop % STYLE.length];
  ctx.save();
  ctx.translate(ox, oy);
  const bg = ctx.createLinearGradient(0, 0, 0, CELL_H);
  bg.addColorStop(0, '#fffdf6');
  bg.addColorStop(0.55, st.plate);
  bg.addColorStop(1, '#e4d9c2');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CELL_W, CELL_H);
  // 灯箱高光
  const gloss = ctx.createLinearGradient(0, 0, 0, CELL_H * 0.6);
  gloss.addColorStop(0, 'rgba(255,255,255,0.5)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, CELL_W, CELL_H * 0.6);
  // 外框与内线
  ctx.strokeStyle = st.accent;
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, CELL_W - 10, CELL_H - 10);
  ctx.strokeStyle = st.deep;
  ctx.lineWidth = 2;
  ctx.strokeRect(19, 19, CELL_W - 38, CELL_H - 38);
  // 菜品徽章
  const cx = 84, cy = CELL_H / 2;
  ctx.fillStyle = st.accent;
  ctx.beginPath(); ctx.arc(cx, cy, 50, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fffaf0';
  ctx.beginPath(); ctx.arc(cx, cy, 41, 0, Math.PI * 2); ctx.fill();
  drawDish(ctx, food, cx, cy, 66);
  // 菜名 + 英文副标
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#2b2621';
  ctx.font = '700 58px "PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif';
  ctx.fillText(label, 156, 66);
  ctx.fillStyle = st.deep;
  ctx.font = '600 21px "Helvetica Neue",Arial,sans-serif';
  ctx.fillText(EN[food] || food.toUpperCase(), 158, 97);
  // 今日招牌角标
  const tagW = 168, tagX = CELL_W - 26 - tagW;
  ctx.fillStyle = st.accent;
  ctx.beginPath();
  ctx.roundRect(tagX, 32, tagW, 62, 12);
  ctx.fill();
  ctx.fillStyle = '#fffaf0';
  ctx.textAlign = 'center';
  ctx.font = '700 30px "PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif';
  ctx.fillText('今日招牌', tagX + tagW / 2, 74);
  ctx.restore();
}

/** 招牌图集：4 列 × 2 行，8 格 = 8 道菜 */
export function signAtlasTexture({ dishOf, labelOf }) {
  const c = makeCanvas(CELL_W * SIGN_COLS, CELL_H * SIGN_ROWS);
  const ctx = c.getContext('2d');
  for (let row = 0; row < SIGN_ROWS; row++) {
    for (let col = 0; col < SIGN_COLS; col++) drawCell(ctx, col * CELL_W, row * CELL_H, col, row, dishOf, labelOf);
  }
  const t = canvasTexture(c, { aniso: 8 });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.repeat.set(1 / SIGN_COLS, 1 / SIGN_ROWS);
  t.offset.set(0, 0);
  return t;
}

/**
 * 招牌材质：图集 + 逐实例格子偏移（aCell），夜里像灯箱一样亮起来。
 * @param shared 世界共享 uniform（uNight）
 * @param opts   { dishOf(shop, parity), labelOf(food) }
 */
export function createSignMaterial(shared, opts) {
  const map = signAtlasTexture(opts);
  const mat = new THREE.MeshStandardMaterial({
    map,
    emissiveMap: map,
    emissive: 0xffffff,
    roughness: 0.5,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSignNight = shared.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv += aCell;
#endif
#ifdef USE_EMISSIVEMAP
  vEmissiveMapUv += aCell;
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSignNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance *= 0.06 + 0.62 * uSignNight;`);
  };
  mat.customProgramCacheKey = () => 'kit-dish-sign';
  return mat;
}

/** 槽位起点 x → 槽位序号奇偶（决定这一槽位出哪道菜） */
export function slotParity(slotX0) {
  return ((Math.round((slotX0 - SLOT_X0) / PERIOD) % 2) + 2) % 2;
}

/** 逐实例格子偏移：列 = 餐厅序号 */
export function dishSignCell(shop) {
  return [shop / SIGN_COLS, 0];
}

/** 招牌面片：行偏移（槽位奇偶）烘进 UV，列偏移走逐实例属性 */
export function signGeometry(parity) {
  const g = new THREE.PlaneGeometry(1, 1);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) + (1 - parity));
  uv.needsUpdate = true;
  return g;
}
