// 预算统计：按场景顶层对象 / kit 槽位统计可见网格数与三角面数，并逐帧打印 renderer.info。
// 用法：node scripts/budget.mjs [时间...] [--url 端口]
import { chromium } from 'playwright';

const args = process.argv.slice(2);
let port = '5188';
const times = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url') port = args[++i];
  else times.push(parseFloat(args[i]));
}
if (!times.length) times.push(20, 62, 130, 210);

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:' + port + '/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

for (const t of times) {
  const info = await page.evaluate((tt) => {
    const app = window.__pelican.app;
    window.__pelican.seek(tt);
    app.render(1 / 60);
    const out = { t: tt, stats: window.__pelican.stats(), groups: [] };
    const tri = (g) => {
      let m = 0, t = 0;
      g.traverse((o) => {
        if (!o.isMesh && !o.isPoints && !o.isLine) return;
        let vis = true;
        for (let p = o; p; p = p.parent) if (!p.visible) { vis = false; break; }
        if (!vis) return;
        m++;
        const geo = o.geometry;
        const n = geo.index ? geo.index.count / 3 : (geo.attributes.position?.count || 0) / 3;
        const inst = o.isInstancedMesh ? o.count : 1;
        t += n * inst;
      });
      return { meshes: m, tris: Math.round(t) };
    };
    for (const c of app.scene.children) {
      const r = tri(c);
      if (r.meshes) out.groups.push({ name: c.name || c.type, ...r });
    }
    // kit 槽位细分
    const kit = app.world.kit;
    if (kit && kit.slots) {
      out.slots = kit.slots.map((s, i) => {
        const g = s.group || s.root || s;
        const r = tri(g);
        return { i, name: g.name || '', ...r };
      });
    }
    return out;
  }, t);
  console.log(JSON.stringify(info));
}
await browser.close();
