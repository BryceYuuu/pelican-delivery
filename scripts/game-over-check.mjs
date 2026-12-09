// 玩法收尾验证：强制结束一局 → 截图结算面板 → 点击“再来一单” → 确认状态重置。
// 用法：node scripts/game-over-check.mjs [输出目录] [端口=5188]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const [out = 'artifacts/v16gameover', port = '5188'] = process.argv.slice(2);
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
await page.goto('http://127.0.0.1:' + port + '/?capture=1&auto=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

// 1) 自动驾驶跑一段，然后松手不操作，直到游戏结束
const before = await page.evaluate(() => {
  const P = window.__pelican;
  const app = P.app;
  P.seek(34);
  app.game.autopilot = false;
  app.input.hold = 0;
  let steps = 0;
  while (!app.game.over && steps < 4000) {
    app.step(1 / 60);
    steps++;
  }
  app.render(1 / 60);
  const g = app.game;
  return {
    steps,
    over: g.over,
    reason: g.overReason,
    score: g.score,
    hearts: g.hearts,
    delivered: g.delivered,
    bestCombo: g.bestCombo,
    misses: g.misses,
    hits: g.hits,
    distance: Math.round(g.distance),
    speed: +app.fx.speed.toFixed(2),
  };
});
console.log('before', JSON.stringify(before));
await page.waitForTimeout(1400);
await page.screenshot({ path: out + '/over.png' });

// 2) 点击“再来一单”
await page.click('[data-act="retry"]');
await page.waitForTimeout(2600);
const after = await page.evaluate(() => {
  const app = window.__pelican.app;
  const g = app.game;
  return {
    phase: app.phase,
    playing: app.playing,
    over: g.over,
    score: g.score,
    hearts: g.hearts,
    delivered: g.delivered,
    basket: g.basket,
    distance: Math.round(g.distance),
    overPanel: document.querySelector('[data-el="over"]').classList.contains('is-on'),
    scoreText: document.querySelector('[data-el="score"]').textContent,
  };
});
console.log('after', JSON.stringify(after));
await page.screenshot({ path: out + '/retry.png' });
console.log('errors', JSON.stringify(errors));
await browser.close();
