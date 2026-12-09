// 骑行镜头机位调参：在同一个时间点用多组预设各截一张图。
//   node scripts/cam-tune.mjs --out artifacts/camtune --t 30
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const args = process.argv.slice(2);
let out = 'artifacts/camtune';
let url = 'http://127.0.0.1:5188/';
let t = 30;
let width = 1280;
let height = 720;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') out = args[++i];
  else if (args[i] === '--url') url = args[++i];
  else if (args[i] === '--t') t = parseFloat(args[++i]);
  else if (args[i] === '--size') [width, height] = args[++i].split('x').map(Number);
}

// 候选机位（back/up/ahead/lookY/fov/side）
const CANDS = {
  a: { back: 4.4, up: 3.1, ahead: 5.6, lookY: 0.8, fov: 60, side: 2.0 },
  b: { back: 5.0, up: 3.5, ahead: 6.0, lookY: 0.75, fov: 60, side: 2.4 },
  c: { back: 4.0, up: 2.9, ahead: 5.0, lookY: 0.85, fov: 58, side: 2.2 },
  d: { back: 4.6, up: 3.2, ahead: 5.6, lookY: 0.8, fov: 60, side: 2.8 },
  e: { back: 5.4, up: 3.6, ahead: 6.2, lookY: 0.7, fov: 62, side: 1.6 },
};

await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('[page ' + m.type() + ']', m.text());
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url + '?capture=1&q=high&v=' + Date.now());

for (const [name, preset] of Object.entries(CANDS)) {
  // 其它进程写文件会触发页面热更新重载，所以每组机位都重新等待就绪
  await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
  const info = await page.evaluate(
    ([n, p, tt]) => {
      const app = window.__pelican.app;
      app.gameCam.setCustom(n, { bob: 0.6, follow: 0.3, ...p });
      window.__pelican.seek(tt);
      const st = window.__pelican.stats();
      return { cam: st.camera, calls: st.calls, tris: st.triangles, mode: st.camMode };
    },
    [name, preset, t],
  );
  await page.screenshot({ path: out + '/' + name + '.png' });
  console.log(name, JSON.stringify(preset), JSON.stringify(info));
}
await browser.close();
