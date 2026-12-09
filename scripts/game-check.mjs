// 玩法验证：node scripts/game-check.mjs [时间=80] [端口=5188] [auto=1|0]
// 以自动驾驶（或固定方向）从 0 重模拟到指定时间，统计取餐 / 送餐 / 撞击 / 错过，并输出玩法状态。
import { chromium } from 'playwright';

const [tArg = '80', port = '5188', auto = '1'] = process.argv.slice(2);
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('[page ' + m.type() + ']', m.text());
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:' + port + '/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
const out = await page.evaluate(({ t, auto }) => {
  const app = window.__pelican.app;
  const log = [];
  // 截图模式下玩法默认关闭（避免干扰逐帧脚本），这里显式打开
  app.game.enabled = true;
  app.game.autopilot = auto;
  app.onGame = (e) => {
    const d = Math.round(app.game.distance);
    if (e.type === 'hit') log.push('hit:' + e.kind + '@' + d);
    else if (e.type === 'miss') log.push('miss:' + e.what + (e.grace ? '(grace)' : '') + '@' + d);
    else if (e.type === 'pickup' || e.type === 'deliver') log.push(e.type + ':' + e.food + (e.combo ? ' x' + e.combo : '') + '@' + d);
    else if (e.type === 'over') log.push('over:' + e.reason + '@' + d);
  };
  window.__pelican.seek(t);
  const g = app.game;
  return {
    log,
    score: g.score,
    combo: g.combo,
    bestCombo: g.bestCombo,
    hearts: g.hearts,
    delivered: g.delivered,
    picked: g.picked,
    misses: g.misses,
    hits: g.hits,
    penalty: g.penalty,
    basket: g.basket,
    over: g.over,
    reason: g.overReason,
    distance: Math.round(g.distance),
    stats: app.stats(),
  };
}, { t: parseFloat(tArg), auto: auto === '1' });
console.log(JSON.stringify(out, null, 1));
await browser.close();
