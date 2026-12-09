// 只读检查：稳定化参数在时间线上的取值，以及各镜头预设的滚转系数。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
const rows = [];
for (const t of [19.5, 20, 20.5, 21, 22, 23, 30, 34]) {
  rows.push(await page.evaluate((tt) => {
    window.__pelican.seek(tt);
    const a = window.__pelican.app;
    const p = a.post.params;
    return { t: tt, phase: a.phase, motion: +p.motion.toFixed(3), maxBlur: +p.maxBlur.toFixed(1), handheld: +a.director.handheld.toFixed(2), roll: +a.director.state.roll.toFixed(3), fov: +a.director.state.fov.toFixed(2), speed: +a.hero.speed.toFixed(2) };
  }, t));
}
console.log(JSON.stringify({ rows, errors }, null, 1));
await browser.close();
