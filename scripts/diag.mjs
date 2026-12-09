// 诊断脚本：在同一时间点上逐项隐藏场景对象 / 改动后期参数并截图，用于定位画面瑕疵的来源。
// 用法：node scripts/diag.mjs --out artifacts/diag 180
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const args = process.argv.slice(2);
let out = 'artifacts/diag';
let url = 'http://127.0.0.1:5188/';
let t = 180;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') out = args[++i];
  else if (args[i] === '--url') url = args[++i];
  else t = parseFloat(args[i]);
}
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[page error]', m.text()); });
await page.goto(url + '?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

await page.evaluate((tt) => window.__pelican.seek(tt), t);
const variants = [
  ['1.00', 'baseline'],
  ['2.00', 'exposure=0.15 (sanity)'],
  ['3.00', 'sky hidden'],
  ['4.00', 'backdrop hidden'],
  ['5.00', 'terrain hidden'],
  ['6.00', 'kit hidden'],
];
for (const [tag, label] of variants) {
  const info = await page.evaluate((tag) => {
    const app = window.__pelican.app;
    const w = app.world;
    const p = app.post.params;
    p.exposure = w.palette.exposure;
    w.sky.mesh.visible = true;
    w.backdrop.group.visible = true;
    w.terrain.visible = true;
    w.kit.group.visible = true;
    w.sea.mesh.visible = true;
    if (tag === '2.00') p.exposure = 0.15;
    if (tag === '3.00') w.sky.mesh.visible = false;
    if (tag === '4.00') w.backdrop.group.visible = false;
    if (tag === '5.00') w.terrain.visible = false;
    if (tag === '6.00') w.kit.group.visible = false;
    app.render(1 / 60);
    return { sky: w.sky.mesh.visible, backdrop: w.backdrop.group.visible, exposure: p.exposure, sceneKids: app.scene.children.map((c) => c.name || c.type) };
  }, tag);
  await page.screenshot({ path: out + '/t' + tag + '.png' });
  console.log('t' + tag + '.png', label, JSON.stringify(info));
}
await browser.close();
