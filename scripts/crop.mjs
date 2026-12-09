// 裁剪并放大一张截图的局部区域，用于检查近景细节。
// 用法：node scripts/crop.mjs <输入.png> <输出.png> <x> <y> <w> <h> [放大倍数]
import { chromium } from 'playwright';
import { resolve, dirname } from 'node:path';
import { writeFile, unlink } from 'node:fs/promises';

const [src, out, x, y, w, h, scale = 3] = process.argv.slice(2);
const X = Number(x), Y = Number(y), W = Number(w), H = Number(h), S = Number(scale);
const abs = resolve(src);
const tmp = dirname(abs) + '/_crop.html';
const html = `<!doctype html><meta charset="utf-8"><style>
 html,body{margin:0;overflow:hidden;background:#000}
 img{position:absolute;left:${-X * S}px;top:${-Y * S}px;transform-origin:0 0;image-rendering:auto}
</style><img src="${abs.split('/').pop()}">`;
await writeFile(tmp, html);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: Math.round(W * S), height: Math.round(H * S) }, deviceScaleFactor: 1 });
await page.goto('file://' + tmp);
await page.waitForLoadState('networkidle');
// 按图片原始宽度等比缩放
await page.evaluate((S) => {
  const img = document.querySelector('img');
  const apply = () => { img.style.width = img.naturalWidth * S + 'px'; };
  if (img.complete) apply(); else img.onload = apply;
}, S);
await page.waitForTimeout(120);
await page.screenshot({ path: out });
await browser.close();
await unlink(tmp);
console.log('wrote', out);
