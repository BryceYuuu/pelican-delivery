// 实时入口流程 + 镜头切换检查：点 BEGIN → 空格跳过开场 → 读界面上的镜头名称 → 按 V 循环三次。
// 用法：node scripts/view-check.mjs [输出目录]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const out = process.argv[2] || 'artifacts/viewcheck';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
await page.waitForTimeout(800);
await page.evaluate(() => document.querySelector('[data-act="begin"]').click());
await page.waitForTimeout(1500);
await page.keyboard.press(' ');
await page.waitForTimeout(2500);

const label = () => page.evaluate(() => document.querySelector('[data-el="viewLabel"]').textContent);
const state = () => page.evaluate(() => {
  const s = window.__pelican.stats();
  return { phase: s.phase, time: +s.time.toFixed(2), camMode: s.camMode, calls: s.calls, tris: s.triangles, stage: s.stage.name };
});
const log = [];
log.push({ step: '默认', label: await label(), ...(await state()) });
await page.screenshot({ path: out + '/1-default.png' });
for (let i = 0; i < 3; i++) {
  await page.keyboard.press('v');
  await page.waitForTimeout(2200); // 等预设过渡完成
  log.push({ step: '按 V #' + (i + 1), label: await label(), ...(await state()) });
  await page.screenshot({ path: out + '/2-v' + (i + 1) + '.png' });
}
console.log(JSON.stringify({ log, errors }, null, 1));
await browser.close();
