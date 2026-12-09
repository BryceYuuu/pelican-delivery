// 测量各渲染通道的 draw call：基线 / 关闭阴影更新 / 关闭主角遮罩 / 两者都关。
// 用法：node scripts/passes.mjs [时间...]
import { chromium } from 'playwright';

const times = process.argv.slice(2).map(Number);
if (!times.length) times.push(20, 62);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

for (const t of times) {
  const res = await page.evaluate((tt) => {
    const app = window.__pelican.app;
    const r = app.renderer;
    window.__pelican.seek(tt);
    const out = {};
    const origPost = app.post.render.bind(app.post);
    const realRender = r.render.bind(r);
    function run(label, shadow, mask) {
      app.post.render = function (scene, camera, time, dt, opts) {
        const o = Object.assign({}, opts || {}, { heroMask: mask });
        return origPost(scene, camera, time, dt, o);
      };
      // PostPipeline 每帧把 needsUpdate 置 true；这里在场景渲染前拦掉它
      r.render = function (s, c) {
        if (s === app.scene && !shadow) r.shadowMap.needsUpdate = false;
        return realRender(s, c);
      };
      r.info.reset();
      app.render(1 / 60);
      out[label] = { calls: r.info.render.calls, tris: r.info.render.triangles };
      app.post.render = origPost;
      r.render = realRender;
    }
    run('base', true, true);
    run('noShadow', false, true);
    run('noMask', true, false);
    run('neither', false, false);
    return out;
  }, t);
  console.log('t=' + t, JSON.stringify(res));
}
await browser.close();
