// 实时运行检查：自动开始 → 播放 20 秒开场 → 进入游戏骑到跨回绕点之后。
// 每 5 秒采样一次 stats，并收集控制台错误。用法：node scripts/soak-live.mjs [秒数] [输出目录]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const seconds = Number(process.argv[2] || 70);
const out = process.argv[3] || 'artifacts/soaklive';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?autostart=1&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });

const samples = [];
let shots = 0;
for (let i = 0; i < seconds / 5; i++) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => {
    const st = window.__pelican.stats();
    return { time: +st.time.toFixed(1), phase: st.phase, stage: st.stage.name, heroX: +st.heroX.toFixed(1), travel: +st.travel.toFixed(1), calls: st.calls, tris: st.triangles, camMode: st.camMode, camY: st.camera[1] };
  });
  samples.push(s);
  if (i === 4 || i === Math.floor(seconds / 5) - 2) {
    try {
      await page.screenshot({ path: out + '/live' + ++shots + '.png', timeout: 25000 });
    } catch (e) {
      errors.push('[screenshot] ' + e.message.split('\n')[0]);
    }
  }
}
console.log(JSON.stringify({ samples, errors }, null, 1));
await browser.close();
