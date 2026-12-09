// 山谷布景审计（只读）：时间线↔槽位内坐标换算 + 每个实例的贴地/悬空/埋没检查。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
const res = await page.evaluate(async () => {
  const layout = await import('/src/world/layout.js');
  const terrainHeight = layout.terrainHeight;
  const P = window.__pelican;
  P.seek(150);
  const st = P.stats();
  const kit = P.app.world.kit.kit;
  const rows = [];
  for (const e of kit.entries) {
    const isValley = e.set === 'valley' || (Array.isArray(e.set) && e.set.includes('valley'));
    if (!isValley) continue;
    for (let i = 0; i < kit.slots; i++) {
      if (kit.slotSet(i) !== 'valley') continue;
      const m = e.meshes[i];
      const pos = m.geometry.attributes.position.array;
      const mats = m.instanceMatrix.array;
      const stride = Math.max(1, Math.floor(pos.length / 3 / 4000));
      for (let j = 0; j < m.count; j++) {
        const o = j * 16;
        const m0 = mats[o], m1 = mats[o + 1], m2 = mats[o + 2];
        const m4 = mats[o + 4], m5 = mats[o + 5], m6 = mats[o + 6];
        const m8 = mats[o + 8], m9 = mats[o + 9], m10 = mats[o + 10];
        const m12 = mats[o + 12], m13 = mats[o + 13], m14 = mats[o + 14];
        const sx = Math.hypot(m0, m1, m2);
        if (sx < 1e-4) { rows.push({ name: e.name, i: j, skipped: 'scale~0' }); continue; }
        let minY = Infinity, maxY = -Infinity, minGap = Infinity, maxGap = -Infinity;
        const pts = [];
        for (let v = 0; v < pos.length; v += 3 * stride) {
          const x = pos[v], y = pos[v + 1], z = pos[v + 2];
          const wx = m0 * x + m4 * y + m8 * z + m12;
          const wy = m1 * x + m5 * y + m9 * z + m13;
          const wz = m2 * x + m6 * y + m10 * z + m14;
          const g = wy - terrainHeight(wx, wz);
          if (wy < minY) minY = wy;
          if (wy > maxY) maxY = wy;
          if (g < minGap) minGap = g;
          if (g > maxGap) maxGap = g;
          pts.push([wy, g]);
        }
        let baseMax = -Infinity, baseN = 0, baseHigh = 0;
        for (const [wy, g] of pts) {
          if (wy - minY < 0.5) { baseN++; if (g > baseMax) baseMax = g; if (g > 0.4) baseHigh++; }
        }
        rows.push({
          name: e.name, i: j, x: +m12.toFixed(1), z: +m14.toFixed(1),
          minY: +minY.toFixed(2), maxY: +maxY.toFixed(2),
          minGap: +minGap.toFixed(2), maxGap: +maxGap.toFixed(2),
          baseMax: +baseMax.toFixed(2), baseHighShare: +(baseHigh / Math.max(1, baseN)).toFixed(2),
        });
      }
    }
  }
  // 溪流水面是否被地形顶穿（z-fighting 风险）：在水面上取网格点，比较地形高度
  const water = [];
  for (const e of kit.entries) {
    if (e.name !== 'valley-stream') continue;
    for (let i = 0; i < kit.slots; i++) {
      if (kit.slotSet(i) !== 'valley') continue;
      const m = e.meshes[i];
      const pos = m.geometry.attributes.position.array;
      let topY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let v = 0; v < pos.length; v += 3) {
        if (pos[v + 1] > topY) topY = pos[v + 1];
        if (pos[v] < minX) minX = pos[v];
        if (pos[v] > maxX) maxX = pos[v];
        if (pos[v + 2] < minZ) minZ = pos[v + 2];
        if (pos[v + 2] > maxZ) maxZ = pos[v + 2];
      }
      const mats = m.instanceMatrix.array;
      for (let j = 0; j < m.count; j++) {
        const o = j * 16;
        const m0 = mats[o], m1 = mats[o + 1], m2 = mats[o + 2];
        const m4 = mats[o + 4], m5 = mats[o + 5], m6 = mats[o + 6];
        const m8 = mats[o + 8], m9 = mats[o + 9], m10 = mats[o + 10];
        const m12 = mats[o + 12], m13 = mats[o + 13], m14 = mats[o + 14];
        let worst = -Infinity, bad = 0, n = 0;
        for (let a = 0; a <= 4; a++) {
          for (let b = 0; b <= 6; b++) {
            const lx = minX + ((maxX - minX) * a) / 4;
            const lz = minZ + ((maxZ - minZ) * b) / 6;
            const wx = m0 * lx + m4 * topY + m8 * lz + m12;
            const wy = m1 * lx + m5 * topY + m9 * lz + m13;
            const wz = m2 * lx + m6 * topY + m10 * lz + m14;
            const pen = terrainHeight(wx, wz) - wy;
            if (pen > worst) worst = pen;
            if (pen > 0.005) bad++;
            n++;
          }
        }
        water.push({ j, x: +m12.toFixed(1), worst: +worst.toFixed(3), bad, n });
      }
    }
  }
  return { stats: st, slotOrigin: layout.SLOT_X0 + 2 * layout.PERIOD, rows, water };
});
const HUNG = new Set(['valley-shop-signs', 'valley-string-bulbs']); // 店招 / 灯串本来就悬挂在建筑与灯杆上
const floating = res.rows.filter((r) => !r.skipped && !HUNG.has(r.name) && r.minGap > 0.12);
const buried = res.rows.filter((r) => !r.skipped && !HUNG.has(r.name) && r.maxGap < 0);
const hanging = res.rows.filter((r) => !r.skipped && !HUNG.has(r.name) && r.baseHighShare > 0.35 && r.baseMax > 0.5);
console.log(JSON.stringify({
  stats: res.stats, slotOrigin: res.slotOrigin,
  total: res.rows.length, skipped: res.rows.filter((r) => r.skipped).length,
  floating, buried, hanging,
  waterMaxPenetration: res.water.reduce((a, w) => Math.max(a, w.worst), -Infinity),
  waterPokedSegments: res.water.filter((w) => w.bad > 0).length,
  waterSegments: res.water.length,
  waterWorst: res.water.slice().sort((a, b) => b.worst - a.worst).slice(0, 5),
  hungCount: res.rows.filter((r) => HUNG.has(r.name)).length,
  restaurants: res.rows.filter((r) => !r.skipped && r.name.startsWith('valley-restaurant')),
  sample: res.rows.filter((r) => !r.skipped && (r.name === 'valley-bridge' || r.name === 'valley-monolith' || r.name === 'valley-bank' || r.name === 'valley-meadow')),
  cliff: res.rows.filter((r) => r.name === 'valley-cliff'),
  stream: res.rows.filter((r) => r.name === 'valley-stream').slice(0, 4),
  errors,
}, null, 1));
await browser.close();
