// 导出水面差分遮罩：隐藏/显示溪流水面，把差异像素画成白点，存成 PNG。
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
const out = await page.evaluate(() => {
  const P = window.__pelican;
  const app = P.app;
  P.seek(148);
  const kit = app.world.kit.kit;
  const e = kit.entries.find((x) => x.name === 'valley-stream');
  const meshes = [];
  for (let i = 0; i < kit.slots; i++) if (kit.slotSet(i) === 'valley') meshes.push(e.meshes[i]);
  const gl = app.renderer.getContext();
  const read = () => {
    app.render(1 / 60);
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { px, w, h };
  };
  const A = read();
  for (const m of meshes) m.visible = false;
  const B = read();
  for (const m of meshes) m.visible = true;
  const cv = document.createElement('canvas');
  cv.width = A.w; cv.height = A.h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(A.w, A.h);
  let n = 0;
  for (let i = 0; i < A.px.length; i += 4) {
    const d = Math.max(Math.abs(A.px[i] - B.px[i]), Math.abs(A.px[i + 1] - B.px[i + 1]), Math.abs(A.px[i + 2] - B.px[i + 2]));
    const on = d > 8;
    if (on) n++;
    const p = i / 4;
    const x = p % A.w;
    const y = A.h - 1 - Math.floor(p / A.w); // readPixels 是自下而上
    const o = (y * A.w + x) * 4;
    img.data[o] = on ? 255 : A.px[i] * 0.35;
    img.data[o + 1] = on ? 255 : A.px[i + 1] * 0.35;
    img.data[o + 2] = on ? 255 : A.px[i + 2] * 0.35;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { url: cv.toDataURL('image/png'), pixels: n, w: A.w, h: A.h };
});
writeFileSync(process.argv[2], Buffer.from(out.url.split(',')[1], 'base64'));
console.log(JSON.stringify({ file: process.argv[2], pixels: out.pixels, w: out.w, h: out.h, errors }, null, 1));
await browser.close();
