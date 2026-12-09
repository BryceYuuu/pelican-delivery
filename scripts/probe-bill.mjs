// 沿上喙背脊与下喙顶面采样，输出每个采样点到相机的距离与画面位置（定位近裁剪面与构图）。
import { chromium } from 'playwright';

const t = parseFloat(process.argv[2] || '100');
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&cam=eye&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
const out = await page.evaluate((tt) => {
  window.__pelican.seek(tt);
  const app = window.__pelican.app;
  const V3 = app.hero.position.constructor;
  const head = app.hero.model.pelican.head;
  const cam = app.camera;
  const rows = [];
  const prof = (keys, s) => {
    if (s <= keys[0][0]) return keys[0][1];
    for (let i = 0; i < keys.length - 1; i++) {
      const [s0, v0] = keys[i];
      const [s1, v1] = keys[i + 1];
      if (s <= s1) { const k = (s - s0) / (s1 - s0); return v0 + (v1 - v0) * (k * k * (3 - 2 * k)); }
    }
    return keys[keys.length - 1][1];
  };
  const UP_W = [[0, 0.046], [0.3, 0.04], [0.7, 0.042], [0.9, 0.04], [0.97, 0.03], [1, 0.012]];
  const UP_H = [[0, 0.04], [0.4, 0.026], [0.8, 0.018], [0.95, 0.016], [1, 0.008]];
  const POUCH_D = [[0, 0.07], [0.18, 0.098], [0.42, 0.08], [0.7, 0.045], [0.92, 0.016], [1, 0.004]];
  const ss = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  for (let i = 0; i <= 10; i++) {
    const s = i / 10;
    const w = prof(UP_W, s), h = prof(UP_H, s), d = prof(POUCH_D, s);
    const yc = 0.012 - 0.05 * s * s - 0.045 * Math.pow(ss(0.88, 1, s), 2);
    const top = yc + h + 0.22 * h;
    const edge = yc; // 上喙最宽处（轮廓线）
    const lowTop = -0.004 - 0.05 * s * s + 0.006;
    const lowBot = -0.004 - 0.05 * s * s - d;
    const mk = (x, y, z, label) => {
      const p = head.localToWorld(new V3(x, y, z));
      const q = p.clone().project(cam);
      const dist = p.distanceTo(cam.position);
      return { label, dist: +dist.toFixed(3), px: [Math.round((q.x * 0.5 + 0.5) * 1280), Math.round((1 - (q.y * 0.5 + 0.5)) * 720)] };
    };
    rows.push({
      s,
      top: mk(0.07 + s * 0.6, top, 0, 'top'),
      edgeR: mk(0.07 + s * 0.6, edge, w, 'edgeR'),
      lowTop: mk(0.055 + s * 0.6, lowTop, 0, 'lowTop'),
      lowEdge: mk(0.055 + s * 0.6, -0.004 - 0.05 * s * s, w * 0.92, 'lowEdge'),
      lowBot: mk(0.055 + s * 0.6, lowBot, 0, 'lowBot'),
    });
  }
  return { cam: cam.position.toArray().map((v) => +v.toFixed(3)), fov: cam.fov, rows };
}, t);
console.log('cam', JSON.stringify(out.cam), 'fov', out.fov);
for (const r of out.rows) {
  console.log('s=' + r.s.toFixed(1), 'top', JSON.stringify(r.top), 'edgeR', JSON.stringify(r.edgeR), 'lowTop', JSON.stringify(r.lowTop), 'lowEdge', JSON.stringify(r.lowEdge), 'lowBot', JSON.stringify(r.lowBot));
}
await browser.close();
