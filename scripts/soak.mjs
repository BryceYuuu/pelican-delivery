// 实时运行测试：不走 seek，直接自动开始，实时跑 N 秒，收集报错与统计。
// 用法：node scripts/soak.mjs [秒数=20] [输出目录]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const secs = parseFloat(process.argv[2] || '20');
const out = process.argv[3] || 'artifacts/soak';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[' + m.type() + '] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?autostart=1&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
const samples = [];
for (let i = 0; i < Math.ceil(secs / 5); i++) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => window.__pelican.stats());
  samples.push({ t: +s.time.toFixed(2), phase: s.phase, stage: s.stage.name, calls: s.calls, tris: s.triangles });
  await page.screenshot({ path: out + '/soak' + String(i).padStart(2, '0') + '.png' });
}
console.log(JSON.stringify({ samples, errors: [...new Set(errors)].slice(0, 20) }, null, 1));
await browser.close();
