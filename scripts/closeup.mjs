// 主角特写：在指定时间点把相机摆到鹈鹕附近（相对鹈鹕的偏移），渲染一帧。
// 用法：node scripts/closeup.mjs <输出目录> <时间> <名称> <camX,camY,camZ> <tgtX,tgtY,tgtZ> [fov] [端口]
//   偏移量都是相对鹈鹕原点（两轮中点地面）的世界坐标偏移。
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const [out, tArg, name, camArg, tgtArg, fovArg, port = '5188'] = process.argv.slice(2);
const t = parseFloat(tArg);
const cam = camArg.split(',').map(Number);
const tgt = tgtArg.split(',').map(Number);
const fov = Number(fovArg || 40);
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:' + port + '/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
await page.evaluate((tt) => window.__pelican.seek(tt), t);
await page.evaluate(({ cam, tgt, fov }) => {
  const app = window.__pelican.app;
  const c = app.camera;
  const h = app.hero.position;
  c.position.set(h.x + cam[0], h.y + cam[1], h.z + cam[2]);
  c.up.set(0, 1, 0);
  c.lookAt(h.x + tgt[0], h.y + tgt[1], h.z + tgt[2]);
  c.fov = fov;
  c.updateProjectionMatrix();
  c.updateMatrixWorld(true);
  app.post.hasPrev = false;      // 关闭运动模糊（相机被瞬移过）
  app.post.params.dof = 0;
  app.post.params.motion = 0;
  app.render(1 / 60);
}, { cam, tgt, fov });
await page.screenshot({ path: out + '/' + name + '.png' });
console.log('wrote', out + '/' + name + '.png');
await browser.close();
