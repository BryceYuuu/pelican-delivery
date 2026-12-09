// 诊断第一人称下喙根部的亮色梯形：分别隐藏上喙 / 喉囊 / 头骨，对比同一帧。
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const t = parseFloat(process.argv[2] || '100');
const out = process.argv[3] || 'artifacts/diagbeak';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
await page.evaluate((tt) => window.__pelican.seek(tt), t);
const variants = [
  ['1.00', 'baseline'],
  ['2.00', 'pouch hidden'],
  ['3.00', 'upper bill hidden'],
  ['4.00', 'pouch + skull hidden'],
];
for (const [tag, label] of variants) {
  const info = await page.evaluate((tag) => {
    const app = window.__pelican.app;
    const pel = app.hero.model.pelican;
    const head = pel.head;
    let upper = null;
    for (const c of head.children) if (c.isMesh && c.material === pel.billMat) upper = c;
    const skull = head.children.find((c) => c.isMesh && c.material === pel.bodyMat);
    pel.pouch.visible = true;
    if (upper) upper.visible = true;
    if (skull) skull.visible = true;
    if (tag === '2.00') pel.pouch.visible = false;
    if (tag === '3.00' && upper) upper.visible = false;
    if (tag === '4.00') { pel.pouch.visible = false; if (skull) skull.visible = false; }
    app.render(1 / 60);
    return { hasUpper: !!upper, hasSkull: !!skull, kids: head.children.map((c) => c.type + ':' + (c.material ? c.material.type : '')) };
  }, tag);
  await page.screenshot({ path: out + '/t' + tag + '.png' });
  console.log('t' + tag + '.png', label, JSON.stringify(info));
}
await browser.close();
