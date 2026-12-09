// 横移操控验证：确定性数值检查 + 真实键盘事件测试。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text().slice(0, 300)); });
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });

// ── 1. 确定性：固定方向下 seek 到不同时刻 ──
const det = [];
for (const hold of [-1, 0, 1]) {
  for (const t of [10, 40, 60]) {
    const r = await page.evaluate(({ hold, t }) => {
      const P = window.__pelican;
      P.input.hold = hold;
      P.seek(t);
      const h = P.app.hero;
      const s = P.stats();
      return {
        hold, t,
        z: +h.z.toFixed(3), lateral: +h.lateral.toFixed(3), v: +h.lateralV.toFixed(3),
        lean: +h.lean.toFixed(3), camZ: s.camera[2], stage: s.stage.name,
      };
    }, { hold, t });
    det.push(r);
  }
}
// 同一输入重复 seek 必须得到同一结果
const repeat = await page.evaluate(() => {
  const P = window.__pelican;
  P.input.hold = -1;
  P.seek(40);
  const a = P.app.hero.z;
  P.seek(40);
  const b = P.app.hero.z;
  P.input.hold = 0;
  return { a: +a.toFixed(4), b: +b.toFixed(4), same: Math.abs(a - b) < 1e-9 };
});

// ── 2. 真实键盘事件（实时播放） ──
await page.evaluate(() => { window.__pelican.seek(21); window.__pelican.play(); });
const read = () => page.evaluate(() => {
  const P = window.__pelican;
  const h = P.app.hero;
  const s = P.stats();
  return {
    t: +s.time.toFixed(2), z: +h.z.toFixed(3), lateral: +h.lateral.toFixed(3), v: +h.lateralV.toFixed(3),
    lean: +h.lean.toFixed(3), camZ: s.camera[2], input: { ...P.input },
  };
});
const live = [];
live.push({ step: '起点', ...(await read()) });
await page.keyboard.down('ArrowRight');
await page.waitForTimeout(1200);
live.push({ step: '按住 → 1.2s', ...(await read()) });
await page.keyboard.up('ArrowRight');
await page.waitForTimeout(600);
live.push({ step: '松开 → 0.6s', ...(await read()) });
await page.keyboard.down('a');
await page.waitForTimeout(1500);
live.push({ step: '按住 A 1.5s', ...(await read()) });
await page.keyboard.up('a');
await page.waitForTimeout(600);
live.push({ step: '松开 A 0.6s', ...(await read()) });
await page.keyboard.down('ArrowLeft');
await page.waitForTimeout(900);
live.push({ step: '按住 ← 0.9s', ...(await read()) });
await page.keyboard.up('ArrowLeft');
await page.waitForTimeout(500);
live.push({ step: '松开 ← 0.5s', ...(await read()) });
await page.evaluate(() => window.__pelican.pause());

console.log(JSON.stringify({ det, repeat, live, errors }, null, 1));
await browser.close();
