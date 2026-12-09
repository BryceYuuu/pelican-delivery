// 真实交互验证（不走截图模式）：BEGIN → 空格跳过开场 → 自动驾驶跑一段 → 键盘横移。
// 用法：node scripts/live-check.mjs [输出目录] [端口=5188]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const [out = 'artifacts/v16live', port = '5188'] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text().slice(0, 240));
});
await page.goto('http://127.0.0.1:' + port + '/?q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

const snap = () => page.evaluate(() => {
  const app = window.__pelican.app;
  const g = app.game;
  return {
    phase: app.phase,
    playing: app.playing,
    time: +app.time.toFixed(2),
    score: g.score,
    combo: g.combo,
    hearts: g.hearts,
    delivered: g.delivered,
    picked: g.picked,
    basket: g.basket,
    over: g.over,
    distance: Math.round(g.distance),
    heroZ: +app.hero.z.toFixed(2),
    hudScore: document.querySelector('[data-el="score"]').textContent,
    heartsHtml: document.querySelectorAll('.heart.is-on').length,
    floats: document.querySelectorAll('.float').length,
    audio: app.audio ? app.audio.ready : null,
  };
});

console.log('gate', JSON.stringify(await page.evaluate(() => ({
  phase: window.__pelican.app.phase,
  gateShown: getComputedStyle(document.querySelector('[data-el="gate"]')).display !== 'none',
}))));
await page.click('[data-act="begin"]');
await page.waitForTimeout(2500);
console.log('intro', JSON.stringify(await snap()));
await page.keyboard.press('Space');
await page.waitForFunction(() => window.__pelican.app.phase === 'game', null, { timeout: 90000 });
await page.evaluate(() => { window.__pelican.game.autopilot = true; });
await page.waitForTimeout(14000);
console.log('live-1', JSON.stringify(await snap()));
await page.screenshot({ path: out + '/live-1.png' });
await page.waitForTimeout(14000);
console.log('live-2', JSON.stringify(await snap()));
await page.screenshot({ path: out + '/live-2.png' });

// 键盘横移：关掉自动驾驶，按住 ← 一秒
await page.evaluate(() => { window.__pelican.game.autopilot = false; });
const z0 = await page.evaluate(() => window.__pelican.app.hero.z);
await page.keyboard.down('ArrowLeft');
await page.waitForTimeout(1200);
const z1 = await page.evaluate(() => window.__pelican.app.hero.z);
await page.keyboard.up('ArrowLeft');
console.log('steer', JSON.stringify({ z0: +z0.toFixed(2), z1: +z1.toFixed(2), movedLeft: z1 < z0 - 0.5 }));
console.log('errors', JSON.stringify(errors));
await browser.close();
