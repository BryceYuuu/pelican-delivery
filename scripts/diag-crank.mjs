// 诊断：牙盘/车架处过曝辉光团的来源。逐项改材质/后期/灯光并截图。
// 用法：node scripts/diag-crank.mjs [输出目录] [时间]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const [out = 'artifacts/diagcrank', tArg = '23'] = process.argv.slice(2);
const t = parseFloat(tArg);
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });
await page.evaluate((tt) => window.__pelican.seek(tt), t);

const cam = [0.45, 0.55, 1.15];
const tgt = [0.05, 0.42, 0];
const variants = [
  ['1', 'baseline'],
  ['2', 'bloom=0'],
  ['3', 'chrome 粗糙度 1'],
  ['4', 'paint 清漆 0'],
  ['5', '太阳强度 0'],
  ['6', '环境反射 0'],
];
for (const [tag, label] of variants) {
  await page.evaluate(({ tag, cam, tgt }) => {
    const app = window.__pelican.app;
    const c = app.camera;
    const h = app.hero.position;
    const mats = app.hero.model.bike.materials;
    const p = app.post.params;
    // 复位
    p.bloom = 0.4;
    mats.chrome.roughness = 0.38;
    mats.paint.clearcoat = 0.85;
    mats.paint2.clearcoat = 0.85;
    if (app.world.sun) app.world.sun.intensity = app.world.sunBase ?? app.world.sun.intensity;
    mats.chrome.envMapIntensity = 1;
    if (tag === '2') p.bloom = 0;
    if (tag === '3') mats.chrome.roughness = 1;
    if (tag === '4') { mats.paint.clearcoat = 0; mats.paint2.clearcoat = 0; }
    if (tag === '5') { const s = app.world.sun || app.sun; if (s) s.intensity = 0; }
    if (tag === '6') mats.chrome.envMapIntensity = 0;
    c.position.set(h.x + cam[0], h.y + cam[1], h.z + cam[2]);
    c.up.set(0, 1, 0);
    c.lookAt(h.x + tgt[0], h.y + tgt[1], h.z + tgt[2]);
    c.fov = 32;
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
    app.post.hasPrev = false;
    p.dof = 0;
    p.motion = 0;
    app.render(1 / 60);
  }, { tag, cam, tgt });
  await page.screenshot({ path: out + '/v' + tag + '.png' });
  console.log('v' + tag + '.png', label);
}
await browser.close();
