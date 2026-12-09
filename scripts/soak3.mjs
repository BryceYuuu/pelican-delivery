// 实时页面截图测试（带超时）。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:5188/?autostart=1&v=' + Date.now(), { timeout: 60000 });
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(8000);
const t0 = Date.now();
try {
  await page.screenshot({ path: 'artifacts/soak/realtime.png', timeout: 25000 });
  console.log('screenshot ok ms', Date.now() - t0);
} catch (e) {
  console.log('screenshot failed:', e.message.split('\n')[0], 'ms', Date.now() - t0);
}
await browser.close();
