// 只读探针：逐个 Stage 定位，统计主角所在槽位的每槽位三角面（按布景分组）与当帧 draw call / 三角面。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
const TIMES = [26, 62, 92, 120, 150, 175, 211, 242];
const rows = [];
for (const t of TIMES) {
  const r = await page.evaluate(async (t) => {
    const layout = await import('/src/world/layout.js');
    const P = window.__pelican;
    P.seek(t);
    const st = P.stats();
    const kit = P.app.world.kit.kit;
    const slot = Math.floor((st.heroX - layout.SLOT_X0) / layout.PERIOD);
    const setName = kit.slotSet(slot);
    let own = 0, shared = 0, ownEntries = 0, sharedEntries = 0, inst = 0;
    for (const e of kit.entries) {
      const match = e.set === '*' ? 'shared' : (Array.isArray(e.set) ? e.set.includes(setName) : e.set === setName) ? 'own' : null;
      if (!match) continue;
      const m = e.meshes[slot];
      const g = m.geometry;
      const per = (g.index ? g.index.count : g.attributes.position.count) / 3;
      const tris = per * m.count;
      if (match === 'own') { own += tris; ownEntries++; } else { shared += tris; sharedEntries++; }
      inst += m.count;
    }
    return {
      t, stage: st.stage.name, heroX: +st.heroX.toFixed(1), slot, set: setName,
      ownEntries, sharedEntries, ownTris: Math.round(own), sharedTris: Math.round(shared),
      slotTris: Math.round(own + shared), instances: inst,
      calls: st.calls, frameTris: st.triangles,
    };
  }, t);
  rows.push(r);
}
console.log(JSON.stringify({ rows, errors }, null, 1));
await browser.close();
