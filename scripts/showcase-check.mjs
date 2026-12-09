// 展示片模式冒烟测试：按展示时间线定位若干位置，截图并收集报错。
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
const out = process.argv[2] || 'artifacts/showcase-check';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text().slice(0, 300)); });
await page.goto('http://127.0.0.1:5188/?showcase=1&capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
const rows = [];
for (const pos of [3, 20, 40, 55, 70, 85, 97]) {
  const r = await page.evaluate((pos) => {
    const P = window.__pelican;
    const name = P.showcase.frameAt(pos);
    const st = P.stats();
    return { pos, shot: name, appTime: +st.time.toFixed(2), stage: st.stage.name, calls: st.calls, tris: st.triangles, camMode: st.camMode };
  }, pos);
  await page.screenshot({ path: out + '/p' + String(pos).padStart(2, '0') + '.png' });
  rows.push(r);
}
const duration = await page.evaluate(() => window.__pelican.showcase.duration);
console.log(JSON.stringify({ duration, rows, errors }, null, 1));
await browser.close();
