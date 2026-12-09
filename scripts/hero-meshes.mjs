// 统计主角网格构成：名称 / 材质 / 是否投影 / 是否在遮罩层 / 三角面。
// 用法：node scripts/hero-meshes.mjs [时间]
import { chromium } from 'playwright';

const t = parseFloat(process.argv[2] || '20');
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
const rows = await page.evaluate((tt) => {
  window.__pelican.seek(tt);
  const app = window.__pelican.app;
  const rows = [];
  const chain = (o) => { const names = []; for (let p = o; p && p !== app.hero.group; p = p.parent) if (p.name) names.unshift(p.name); return names.join('/'); };
  app.hero.group.traverse((o) => {
    if (!o.isMesh) return;
    const geo = o.geometry;
    const n = geo.index ? geo.index.count / 3 : (geo.attributes.position?.count || 0) / 3;
    rows.push({
      path: chain(o) || '(anon)',
      mat: o.material?.name || o.material?.type,
      tris: Math.round(n),
      shadow: !!o.castShadow,
      mask: (o.layers.mask & 2) !== 0,
      inst: o.isInstancedMesh ? o.count : 0,
    });
  });
  return rows;
}, t);
const byPath = {};
for (const r of rows) {
  const k = r.path + ' | ' + r.mat;
  byPath[k] = byPath[k] || { n: 0, tris: 0, shadow: 0, mask: 0 };
  byPath[k].n++; byPath[k].tris += r.tris; byPath[k].shadow += r.shadow ? 1 : 0; byPath[k].mask += r.mask ? 1 : 0;
}
const list = Object.entries(byPath).sort((a, b) => b[1].n - a[1].n);
console.log('total meshes', rows.length, 'tris', rows.reduce((s, r) => s + r.tris, 0));
for (const [k, v] of list) console.log(String(v.n).padStart(3), String(v.tris).padStart(7), 'shadow', v.shadow, 'mask', v.mask, k);
await browser.close();
