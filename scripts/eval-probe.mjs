// 通用页面内探针：node scripts/eval-probe.mjs <t> '<js 表达式，可用 app>' [端口=5188]
import { chromium } from 'playwright';

const [tArg = '40', expr = '1', port = '5188'] = process.argv.slice(2);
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
const out = await page.evaluate(({ t, expr }) => {
  const app = window.__pelican.app;
  window.__pelican.seek(t);
  return new Function('app', 'return (' + expr + ')')(app);
}, { t: parseFloat(tArg), expr });
console.log(JSON.stringify(out, null, 1));
await browser.close();
