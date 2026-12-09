// 障碍物特写：把鹈鹕骑到三种障碍物前 3.2 m，相机摆到障碍物旁边拍一张。
// 用法：node scripts/obstacle-closeup.mjs <输出目录> [端口]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const [out = 'artifacts/v11obstacle-closeups', port = '5188'] = process.argv.slice(2);
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console.error] ' + m.text().slice(0, 200)); });
await page.goto('http://127.0.0.1:' + port + '/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

const picks = await page.evaluate(() => {
  const list = window.__pelican.app.obstacles._period(0);
  return [0, 1, 2, 3, 4].map((k) => {
    const o = list.find((it) => it.kind === k && it.ax > 60);
    return o ? { ax: o.ax, z: o.z, kind: k, s: o.s } : null;
  }).filter(Boolean);
});

for (const pick of picks) {
  const info = await page.evaluate(({ ax, z, kind }) => {
    const big = kind >= 3; // 汽车与行人：镜头退远一点、抬高一点
    const P = window.__pelican;
    const app = P.app;
    const h = app.hero;
    P.seek(21);
    for (let i = 0; i < 4000; i++) {
      if (h.x >= ax - 3.2) break;
      h.lateral += z - h.z; // 把鹈鹕对准障碍物所在的 z
      app.step(1 / 60);
    }
    const live = app.obstacles.live.find((o) => Math.abs(o.wx - ax) < 0.05);
    if (!live) return { error: 'not visible', heroX: h.x, ax };
    const c = app.camera;
    const y = h.position.y - h.jumpY;
    c.position.set(live.wx - (big ? 4.4 : 2.3), y + (big ? 1.7 : 1.15), live.z + (big ? 2.8 : 1.5));
    c.up.set(0, 1, 0);
    c.lookAt(live.wx, y + (big ? 0.65 : 0.18), live.z);
    c.fov = 34;
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
    app.post.hasPrev = false;
    app.post.params.dof = 0;
    app.post.params.motion = 0;
    app.render(1 / 60);
    return { wx: +live.wx.toFixed(2), z: +live.z.toFixed(2), radius: +live.radius.toFixed(3), height: +live.height.toFixed(3), heroX: +h.x.toFixed(2) };
  }, pick);
  const name = ['rock', 'pebbles', 'poop', 'car', 'walker'][pick.kind];
  await page.screenshot({ path: out + '/' + name + '.png' });
  console.log(name, JSON.stringify({ ...pick, ...info }));
}
console.log('errors', JSON.stringify(errors));
await browser.close();
