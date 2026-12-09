// 跳跃与撞击的画面检查：腾空、被压扁的粪便、第一人称下的障碍物。
// 用法：node scripts/obstacle-action.mjs <输出目录> [端口]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const [out = 'artifacts/v11obstacle-action', port = '5188'] = process.argv.slice(2);
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console.error] ' + m.text().slice(0, 200)); });
await page.goto('http://127.0.0.1:' + port + '/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

// ── 0. 落地瞬间：轮胎必须贴在路面上 ──
const landing = await page.evaluate(() => {
  const P = window.__pelican;
  const app = P.app;
  const h = app.hero;
  P.seek(21);
  app.input.jump = true;
  let landedAt = -1;
  for (let i = 0; i < 90; i++) {
    app.step(1 / 60);
    if (h.justLanded) { landedAt = i; break; }
  }
  app.step(1 / 60);
  const c = app.camera;
  const y = h.position.y - h.jumpY;
  c.position.set(h.x - 0.2, y + 0.42, h.z + 2.1);
  c.up.set(0, 1, 0);
  c.lookAt(h.x + 0.1, y + 0.3, h.z);
  c.fov = 38;
  c.updateProjectionMatrix();
  c.updateMatrixWorld(true);
  app.post.hasPrev = false;
  app.post.params.dof = 0;
  app.post.params.motion = 0;
  app.render(1 / 60);
  return { landedAt, jumpY: +h.jumpY.toFixed(3), jumpPitch: +h.jumpPitch.toFixed(4) };
});
await page.screenshot({ path: out + '/landing.png' });
console.log('landing', JSON.stringify(landing));

// ── 1. 腾空 ──
const layout = await page.evaluate(() => window.__pelican.app.obstacles._period(0).map((o) => ({ ax: +o.ax.toFixed(1), z: +o.z.toFixed(2), kind: o.kind, s: +o.s.toFixed(2) })));
console.log('layout', JSON.stringify(layout));

const air = await page.evaluate(() => {
  const P = window.__pelican;
  const app = P.app;
  P.seek(21);
  app.input.jump = true;
  for (let i = 0; i < 16; i++) app.step(1 / 60);
  app.post.params.dof = 0;
  app.render(1 / 60);
  return { jumpY: +app.hero.jumpY.toFixed(3), jumpPitch: +app.hero.jumpPitch.toFixed(3), camera: P.stats().camera };
});
await page.screenshot({ path: out + '/jump-air.png' });
console.log('jump-air', JSON.stringify(air));

// ── 2. 撞上粪便之后 ──
const hit = await page.evaluate(() => {
  const P = window.__pelican;
  const app = P.app;
  const h = app.hero;
  const pick = app.obstacles._period(0).filter((o) => o.kind === 2 && o.ax > 90).sort((a, b) => Math.abs(a.z - 1.75) - Math.abs(b.z - 1.75))[0];
  P.seek(21);
  for (let i = 0; i < 4000; i++) {
    h.lateral += pick.z - h.z;
    app.step(1 / 60);
    if (pick.hit) break;
  }
  for (let i = 0; i < 10; i++) app.step(1 / 60);
  const live = app.obstacles.live.find((o) => o.item === pick);
  const c = app.camera;
  const y = h.position.y - h.jumpY;
  c.position.set(live.wx - 3.4, y + 1.5, live.z + 2.2);
  c.up.set(0, 1, 0);
  c.lookAt(live.wx - 0.6, y + 0.35, live.z);
  c.fov = 40;
  c.updateProjectionMatrix();
  c.updateMatrixWorld(true);
  app.post.hasPrev = false;
  app.post.params.dof = 0;
  app.post.params.motion = 0;
  app.render(1 / 60);
  return { hit: pick.hit, slow: +app.fx.slow.toFixed(3), wobble: +h.wobble.toFixed(4), heightAfter: +live.height.toFixed(3), heroX: +h.x.toFixed(2), obstacleX: +live.wx.toFixed(2) };
});
await page.screenshot({ path: out + '/hit-poop.png' });
console.log('hit-poop', JSON.stringify(hit));

// ── 3. 第一人称下的障碍物 ──
const eye = await page.evaluate(() => {
  const P = window.__pelican;
  const app = P.app;
  const h = app.hero;
  const pick = app.obstacles._period(0).filter((o) => o.kind === 0 && o.ax > 90).sort((a, b) => Math.abs(a.z - 1.75) - Math.abs(b.z - 1.75))[0];
  P.seek(21);
  app.gameCam.setMode('eye');
  for (let i = 0; i < 4000; i++) {
    if (h.x >= pick.ax - 9) break;
    h.lateral += pick.z - h.z;
    app.step(1 / 60);
  }
  app.post.params.dof = 0;
  app.render(1 / 60);
  return { heroX: +h.x.toFixed(2), obstacleX: +pick.ax.toFixed(2), z: +pick.z.toFixed(2), camera: P.stats().camera };
});
await page.screenshot({ path: out + '/eye-obstacle.png' });
console.log('eye-obstacle', JSON.stringify(eye));
console.log('errors', JSON.stringify(errors));
await browser.close();
