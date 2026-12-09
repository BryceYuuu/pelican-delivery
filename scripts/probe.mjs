// 测量主角头部 / 喙尖 / 相机的世界坐标，以及它们在画面里的位置（用于精确定位第一人称相机）。
// 用法：node scripts/probe.mjs [时间秒=30] [端口=5188]
import { chromium } from 'playwright';

const t = parseFloat(process.argv[2] || '30');
const port = process.argv[3] || '5188';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:' + port + '/?capture=1&q=high&cam=eye&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
const out = await page.evaluate((tt) => {
  window.__pelican.seek(tt);
  const app = window.__pelican.app;
  const V3 = app.hero.position.constructor;
  const head = app.hero.model.pelican.head;
  const w = new V3();
  head.getWorldPosition(w);
  const pts = {
    head: new V3(0, 0, 0),
    billBase: new V3(0.07, 0.052, 0),
    billMid: new V3(0.37, 0.02, 0),
    billTip: new V3(0.67, -0.06, 0),
    skullFront: new V3(0.108, 0, 0),
    skullTop: new V3(0.01, 0.084, 0),
    pouchBottom: new V3(0.2, -0.1, 0),
  };
  const cam = app.camera;
  const res = {};
  const proj = new V3();
  for (const k in pts) {
    const p = head.localToWorld(pts[k].clone());
    proj.copy(p).project(cam);
    res[k] = {
      world: p.toArray().map((v) => +v.toFixed(3)),
      rel: [+(p.x - cam.position.x).toFixed(3), +(p.y - cam.position.y).toFixed(3), +(p.z - cam.position.z).toFixed(3)],
      ndc: [+proj.x.toFixed(3), +proj.y.toFixed(3)],
      px: [Math.round((proj.x * 0.5 + 0.5) * 1280), Math.round((1 - (proj.y * 0.5 + 0.5)) * 720)],
    };
  }
  const fwd = new V3();
  cam.getWorldDirection(fwd);
  return {
    hero: app.hero.position.toArray().map((v) => +v.toFixed(3)),
    pitch: +app.hero.group.rotation.z.toFixed(4),
    cam: cam.position.toArray().map((v) => +v.toFixed(3)),
    fwd: fwd.toArray().map((v) => +v.toFixed(3)),
    fov: cam.fov,
    near: cam.near,
    pts: res,
  };
}, t);
console.log(JSON.stringify(out, null, 1));
await browser.close();
