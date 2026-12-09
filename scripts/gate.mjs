// 真实入口流程：加载页面（不带 capture 参数）→ 截标题页 → 点击 BEGIN → 等 2.5 s 再截一张。
// 用法：node scripts/gate.mjs [输出目录]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const out = process.argv[2] || 'artifacts/gate';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: out + '/1-gate.png' });
const info1 = await page.evaluate(() => ({ phase: window.__pelican.app.phase, stats: window.__pelican.stats() }));
// 找到 BEGIN 按钮并点击
const clicked = await page.evaluate(() => {
  const els = [...document.querySelectorAll('button, [role=button], .begin, #begin, [data-action]')];
  const el = els.find((e) => /begin|start|开始/i.test(e.textContent || e.dataset?.action || ''));
  if (!el) return els.map((e) => (e.textContent || '').trim().slice(0, 30));
  el.click();
  return 'clicked: ' + (el.textContent || '').trim().slice(0, 30);
});
await page.waitForTimeout(2600);
await page.screenshot({ path: out + '/2-after-begin.png' });
const info2 = await page.evaluate(() => ({ phase: window.__pelican.app.phase, stats: window.__pelican.stats() }));
console.log(JSON.stringify({ info1, clicked, info2, errors }, null, 1));
await browser.close();
