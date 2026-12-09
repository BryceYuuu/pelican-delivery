// 只读测量：实时运行时鹈鹕在屏幕上的抖动幅度、相机姿态变化、运动模糊强度与帧时间。
// 用法：node scripts/measure-shake.mjs [秒数]
import { chromium } from 'playwright';

const seconds = Number(process.argv[2] || 4);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
await page.goto('http://127.0.0.1:5188/?autostart=1&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
await page.waitForTimeout(1500);
await page.evaluate(() => window.__pelican.skip());
await page.waitForTimeout(2500);

const res = await page.evaluate(async (secs) => {
  const app = window.__pelican.app;
  const cam = app.camera;
  const hero = app.hero;
  const V = cam.position.constructor; // THREE.Vector3
  const v = new V();
  const fwd = new V();
  const up = new V();
  const right = new V();
  const worldUp = new V(0, 1, 0);
  const W = innerWidth;
  const H = innerHeight;
  const out = [];
  const t0 = performance.now();
  await new Promise((resolve) => {
    function tick(now) {
      const p = hero.position;
      v.set(p.x + 0.1, p.y + 1.0, p.z).project(cam);
      const hx = (v.x * 0.5 + 0.5) * W;
      const hy = (1 - (v.y * 0.5 + 0.5)) * H;
      // 前方 8 米处的路面点：它的屏幕速度决定背景的运动模糊长度
      v.set(p.x + 8, p.y, p.z).project(cam);
      const rx = (v.x * 0.5 + 0.5) * W;
      const ry = (1 - (v.y * 0.5 + 0.5)) * H;
      fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
      up.set(0, 1, 0).applyQuaternion(cam.quaternion);
      right.crossVectors(fwd, worldUp).normalize();
      const unrolled = new V().crossVectors(right, fwd);
      out.push({
        t: now,
        hx, hy, rx, ry,
        yaw: Math.atan2(fwd.z, fwd.x) * 57.2958,
        pitch: Math.asin(fwd.y) * 57.2958,
        roll: Math.atan2(up.dot(right), up.dot(unrolled)) * 57.2958,
        fov: cam.fov,
        camY: cam.position.y,
      });
      if (now - t0 < secs * 1000) requestAnimationFrame(tick);
      else resolve();
    }
    requestAnimationFrame(tick);
  });
  const n = out.length;
  const range = (k) => {
    const a = out.map((o) => o[k]);
    return { min: +Math.min(...a).toFixed(2), max: +Math.max(...a).toFixed(2), span: +(Math.max(...a) - Math.min(...a)).toFixed(2) };
  };
  const meanStep = (k) => {
    let s = 0;
    for (let i = 1; i < n; i++) s += Math.abs(out[i][k] - out[i - 1][k]);
    return +(s / (n - 1)).toFixed(3);
  };
  const dts = [];
  for (let i = 1; i < n; i++) dts.push(out[i].t - out[i - 1].t);
  const avgDt = dts.reduce((a, b) => a + b, 0) / dts.length;
  return {
    frames: n,
    avgFrameMs: +avgDt.toFixed(2),
    heroScreen: { x: range('hx'), y: range('hy'), stepX: meanStep('hx'), stepY: meanStep('hy') },
    roadScreen: { stepX: meanStep('rx'), stepY: meanStep('ry') },
    camYaw: range('yaw'),
    camPitch: range('pitch'),
    camRoll: range('roll'),
    camY: range('camY'),
    fov: range('fov'),
    motion: app.post.params.motion,
    maxBlur: app.post.params.maxBlur,
    dof: app.post.params.dof,
    dprScale: app._dprScale || 1,
    pixelRatio: app.renderer.getPixelRatio(),
    canvas: [app.canvas.width, app.canvas.height],
    uMotionNow: app.post.lensMaterial.uniforms.uMotion.value,
  };
}, seconds);
console.log(JSON.stringify({ res, errors }, null, 1));
await browser.close();
