// 无头浏览器逐帧截图：node scripts/capture.mjs --out artifacts/frames 0 3 7 11 12.7 15 18.2 20
// 使用本机已安装的 Google Chrome（无需下载 Playwright 自带的 Chromium）。
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const args = process.argv.slice(2);
let out = 'artifacts/frames';
let url = 'http://127.0.0.1:5188/';
let width = 1280;
let height = 720;
let quality = 'high';
let extra = '';
const times = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') out = args[++i];
  else if (args[i] === '--url') url = args[++i];
  else if (args[i] === '--size') [width, height] = args[++i].split('x').map(Number);
  else if (args[i] === '--q') quality = args[++i];
  else if (args[i] === '--extra') extra = '&' + args[++i];
  else times.push(parseFloat(args[i]));
}
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});

async function openPage() {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log('[page ' + m.type() + ']', m.text());
  });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(url + '?capture=1&q=' + quality + extra + '&v=' + Date.now());
  await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
  return page;
}

let page = await openPage();
const t0 = Date.now();
console.log('ready in', ((Date.now() - t0) / 1000).toFixed(1) + 's');
for (const t of times) {
  const name = 't' + t.toFixed(2).padStart(5, '0') + '.png';
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const s = Date.now();
      await page.evaluate((tt) => window.__pelican.seek(tt), t);
      await page.screenshot({ path: out + '/' + name });
      const stats = await page.evaluate(() => window.__pelican.stats());
      // 其它进程写文件触发热更新重载时，页面会回到 t = 0；这一帧要重截
      if (Math.abs(stats.time - t) > 0.05) throw new Error('页面在截图前被重载（time=' + stats.time + '）');
      console.log(name, ((Date.now() - s) / 1000).toFixed(1) + 's', JSON.stringify(stats));
      break;
    } catch (err) {
      console.log('retry', name, String(err.message).split('\n')[0]);
      try {
        await page.close();
      } catch {}
      page = await openPage();
    }
  }
}
await browser.close();
