// p1 预算核对：量出行人带来的 draw call / 三角面增量，并试探更紧的可见性包围球。
import { chromium } from 'playwright';

const args = process.argv.slice(2);
let url = 'http://127.0.0.1:5191/';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url') url = args[++i];
}
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url + '?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

for (const tt of [30, 62, 200]) {
  const r = await page.evaluate((tt) => {
    const app = window.__pelican.app;
    window.__pelican.seek(tt);
    const meshes = [];
    app.scene.traverse((o) => { if (o.isInstancedMesh && o.name.startsWith('people#')) meshes.push(o); });
    const stat = () => { app.render(1 / 60); const s = app.stats(); return { calls: s.calls, tris: s.triangles }; };
    const base = stat();
    meshes.forEach((m) => { m.visible = false; });
    const noP = stat();
    meshes.forEach((m) => { m.visible = true; });
    // 主通道 / 阴影通道拆分
    app.renderer.shadowMap.enabled = false;
    const noShadow = stat();
    app.renderer.shadowMap.enabled = true;
    // 收紧包围球
    meshes.forEach((m, i) => {
      const c = m.boundingSphere.center;
      m.boundingSphere.radius = 118;
    });
    const tight = stat();
    // 统计被渲染的槽位：关掉阴影后逐个隐藏看调用数变化
    let inFrustum = 0;
    for (const m of meshes) {
      const before = stat().calls;
      m.visible = false;
      const after = stat().calls;
      m.visible = true;
      if (after < before) inFrustum++;
    }
    return { t: tt, base, noP, noShadow, tight, inFrustum };
  }, tt);
  console.log(JSON.stringify(r));
}
await browser.close();
