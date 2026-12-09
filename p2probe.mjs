import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist','--enable-webgl'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push('[pageerror] ' + e.message));
p.on('console', m => { if (m.type()==='error') errs.push('[err] ' + m.text()); });
await p.goto('http://127.0.0.1:5192/?capture=1&q=high&v=' + Date.now());
await p.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
for (const t of [62, 200]) {
  await p.evaluate((tt) => window.__pelican.seek(tt), t);
  const r = await p.evaluate(() => {
    const app = window.__pelican.app;
    const kit = app.world.kit.kit;
    const per = {};
    let total = 0;
    for (const e of kit.entries) {
      if (!e.name.startsWith('city-')) continue;
      for (const m of e.meshes) {
        if (!m.visible || m.count === 0) continue;
        const g = m.geometry;
        const tr = (g.index ? g.index.count : g.attributes.position.count) / 3 * m.count;
        per[e.name] = (per[e.name] || 0) + tr;
        total += tr;
      }
    }
    const slots = [];
    for (let i = 0; i < kit.slots; i++) slots.push(kit.slotSet(i) + '@' + Math.round(kit.slotX0(i)));
    return { per, total, slots, stats: app.stats() };
  });
  console.log('t=' + t, JSON.stringify(r));
}
console.log('ERRORS:', JSON.stringify(errs.slice(0, 8)));
await b.close();
