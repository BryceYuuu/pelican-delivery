// 实时流程验证：不带 capture 参数打开页面，截取 BEGIN 入口，点击 BEGIN 后按真实时间截图，
// 同时打印开场时间、阶段与音频电平。用法：node scripts/capture-live.mjs [输出目录]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const out = process.argv[2] || 'artifacts/live';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('[page ' + m.type() + ']', m.text());
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5188/?v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
await page.waitForTimeout(2000);
await page.screenshot({ path: out + '/gate.png' });
console.log('gate', JSON.stringify(await page.evaluate(() => ({ phase: window.__pelican.app.phase }))));

await page.click('[data-act="begin"]');
const t0 = Date.now();
for (const m of [1.6, 4, 9, 12.5, 16, 18.5, 20.8, 23.5]) {
  const wait = m * 1000 - (Date.now() - t0);
  if (wait > 0) await page.waitForTimeout(wait);
  await page.screenshot({ path: out + '/live-' + m.toFixed(1).padStart(4, '0') + '.png' });
  const info = await page.evaluate(() => {
    const a = window.__pelican.app;
    return { t: +a.time.toFixed(2), phase: a.phase, audioReady: a.audio.ready, levels: a.audio.debugLevels(), errors: a.audio._errors };
  });
  console.log(m, JSON.stringify(info));
}
await browser.close();
