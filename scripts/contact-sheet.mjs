// 把一个目录里的帧拼成一张联络表（contact sheet），用于整体检查镜头节奏。
// 用法：node scripts/contact-sheet.mjs <帧目录> <输出.png> [列数]
import { chromium } from 'playwright';
import { readdir, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

const dir = resolve(process.argv[2] || 'artifacts/frames');
const out = process.argv[3] || 'artifacts/contact-sheet.png';
const cols = Number(process.argv[4] || 4);
// 第 4 个参数可传自定义文件名正则（默认只收 t<秒>.png）
const pattern = process.argv[5] ? new RegExp(process.argv[5]) : /^t\d+\.\d+\.png$/;
const files = (await readdir(dir)).filter((f) => pattern.test(f)).sort();
const cells = files
  .map((f) => `<figure><img src="${f}"><figcaption>${f.replace(/^t(\d+\.\d+)\.png$/, '$1s').replace(/\.png$/, '')}</figcaption></figure>`)
  .join('');
const html = `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;background:#0b0d10;display:grid;grid-template-columns:repeat(${cols},1fr);gap:6px;padding:6px;font:12px/1 -apple-system,sans-serif;color:#cfd6dd}
  figure{margin:0;position:relative}
  img{width:100%;display:block}
  figcaption{position:absolute;left:6px;top:6px;background:rgba(0,0,0,.55);padding:3px 6px;border-radius:3px;letter-spacing:.06em}
</style>${cells}`;
const tmp = dir + '/_sheet.html';
await writeFile(tmp, html);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto('file://' + tmp);
await page.waitForLoadState('networkidle');
await page.screenshot({ path: out, fullPage: true });
await browser.close();
await unlink(tmp);
console.log('wrote', out, files.length, 'frames');
