// 只读探针：统计山谷布景的 kit.add 条目数与每槽位三角面。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
const res = await page.evaluate(() => {
  window.__pelican.seek(150);
  const app = window.__pelican.app;
  const kit = app.world.kit.kit || app.world.kit; // buildKit 返回 { group, mats, kit, update }
  const slots = kit.slots;
  const rows = [];
  let total = 0;
  let count = 0;
  for (const e of kit.entries) {
    const isValley = e.set === 'valley' || (Array.isArray(e.set) && e.set.includes('valley'));
    if (!isValley) continue;
    count++;
    let tris = 0;
    let inst = 0;
    for (let i = 0; i < slots; i++) {
      if (kit.slotSet(i) !== 'valley') continue;
      const m = e.meshes[i];
      const g = m.geometry;
      const per = (g.index ? g.index.count : g.attributes.position.count) / 3;
      tris += per * m.count;
      inst += m.count;
    }
    total += tris;
    rows.push({ name: e.name, gate: e.gate, instances: inst, tris: Math.round(tris) });
  }
  return { entries: count, trisPerSlot: Math.round(total), rows, slotSets: [...Array(slots).keys()].map((i) => kit.slotSet(i)) };
});
console.log(JSON.stringify({ res, errors }, null, 1));
await browser.close();
