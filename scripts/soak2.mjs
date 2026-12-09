// 实时运行诊断：逐步打印进度，定位卡在哪一步。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => { errors.push('[pageerror] ' + e.message); console.log('[pageerror]', e.message); });
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('[console.error]', m.text()); } });
console.log('goto...');
await page.goto('http://127.0.0.1:5188/?autostart=1&v=' + Date.now(), { timeout: 60000 });
console.log('loaded, waiting ready...');
try {
  await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 60000 });
  console.log('ready');
} catch (e) {
  console.log('ready timeout');
}
for (let i = 0; i < 4; i++) {
  const t0 = Date.now();
  const s = await page.evaluate(() => { const s = window.__pelican.stats(); return { t: s.time, phase: s.phase, stage: s.stage.name, calls: s.calls, tris: s.triangles }; });
  console.log('sample', i, JSON.stringify(s), 'eval ms', Date.now() - t0);
  await page.waitForTimeout(3000);
}
console.log('errors', JSON.stringify(errors.slice(0, 10)));
await browser.close();
