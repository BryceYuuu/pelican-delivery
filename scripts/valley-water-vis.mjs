// 溪流水面可见性定性检查：隐藏/显示水面、切换双面渲染，比较像素差。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text()); });
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
const res = await page.evaluate(() => {
  const P = window.__pelican;
  const app = P.app;
  P.seek(148);
  const kit = app.world.kit.kit;
  const e = kit.entries.find((x) => x.name === 'valley-stream');
  const meshes = [];
  for (let i = 0; i < kit.slots; i++) if (kit.slotSet(i) === 'valley') meshes.push(e.meshes[i]);
  const m0 = meshes[0];
  const mat = m0.material;
  const g = m0.geometry;
  const pos = g.attributes.position.array;
  const idx = g.index.array;
  // 顶面第一个三角形的法线 y 分量
  const a = idx[0] * 3, b = idx[1] * 3, c = idx[2] * 3;
  const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
  const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
  const ny = e1[2] * e2[0] - e1[0] * e2[2];
  const gl = app.renderer.getContext();
  const read = () => {
    app.render(1 / 60);
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { px, w, h };
  };
  const diff = (A, B) => {
    let n = 0, minX = 1e9, maxX = -1, minY = 1e9, maxY = -1, sum = 0;
    for (let i = 0; i < A.px.length; i += 4) {
      const d = Math.max(Math.abs(A.px[i] - B.px[i]), Math.abs(A.px[i + 1] - B.px[i + 1]), Math.abs(A.px[i + 2] - B.px[i + 2]));
      if (d > 8) {
        n++; sum += d;
        const p = i / 4; const x = p % A.w; const y = Math.floor(p / A.w);
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    return { pixels: n, meanDiff: n ? +(sum / n).toFixed(1) : 0, bbox: n ? [minX, minY, maxX, maxY] : null };
  };
  const A = read();
  for (const m of meshes) m.visible = false;
  const B = read();
  for (const m of meshes) m.visible = true;
  const C = read();
  const sideBefore = mat.side;
  mat.side = 2; // DoubleSide
  mat.needsUpdate = true;
  const D = read();
  const E = read();
  for (const m of meshes) m.visible = false;
  const F = read();
  for (const m of meshes) m.visible = true;
  mat.side = sideBefore;
  mat.needsUpdate = true;
  const G = read();
  return {
    material: { type: mat.type, side: sideBefore, transparent: mat.transparent, opacity: mat.opacity, visible: mat.visible },
    topFaceNormalY: +ny.toFixed(4),
    meshVisible: m0.visible, meshCount: m0.count,
    restoreCheck: diff(A, C),
    hiddenVsShown: diff(A, B),
    doubleVsSingle: diff(A, D),
    doubleStable: diff(D, E),
    doubleHiddenVsShown: diff(D, F),
    backToSingle: diff(A, G),
  };
});
console.log(JSON.stringify({ res, errors }, null, 1));
await browser.close();
