// 远景调试：把镜头对准远山 / 远海，检查片元细节与大气透视。
// 用法：node scripts/far-debug.mjs <outDir> <t> [shot ...]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const [out = 'artifacts/far', tArg = '40', ...only] = process.argv.slice(2);
const t = parseFloat(tArg);
await mkdir(out, { recursive: true });

// 变焦对准前方远山：目标点抬高到 60 m 外 7 m 高，窄视场
const ZOOM = { back: 4, up: 2.9, ahead: 60, lookY: 7, fov: 20, bob: 0, follow: 0, side: 0, roll: 0 };
// 广角偏到靠山一侧：视线向左转约 26°，海面整片入画
const WIDE = { back: 4, up: 3.2, ahead: 9, lookY: 0.85, fov: 95, bob: 0, follow: 0, side: 4.5, roll: 0 };
const SHOTS = {
  rider: { preset: null },
  'mtn-zoom': { preset: ZOOM },
  'mtn-zoom-nohaze': {
    preset: ZOOM,
    js: 'for (const l of app.world.backdrop.layers) l.mesh.material.uniforms.uHaze.value = 0;',
  },
  'sea-wide': { preset: WIDE },
  // 从沙滩回看公路：棕榈与海滩小屋在画面里
  'beach-look': {
    preset: null,
    js: [
      'const c = app.camera;',
      'c.position.set(app.hero.position.x, 5, -28);',
      'c.lookAt(app.hero.position.x + 45, 5, 2);',
      'c.fov = 60; c.updateProjectionMatrix();',
      'app.post.updateCamera(c);',
      'app.world.sea.update(c);',
      'app.world.backdrop.update({ camera: c, travel: app.hero.travel, flat: 0 });',
      'app.post.hasPrev = false;',
    ].join('\n'),
  },
  // 棕榈特写：镜头站在步道边，看向前方约 170 m 处的那棵棕榈
  'palm-close': {
    preset: null,
    js: [
      'const c = app.camera;',
      'c.position.set(app.hero.position.x + 152, 4.5, -4);',
      'c.lookAt(app.hero.position.x + 168, 5.5, -13.5);',
      'c.fov = 40; c.updateProjectionMatrix();',
      'app.post.updateCamera(c);',
      'app.world.sea.update(c);',
      'app.world.backdrop.update({ camera: c, travel: app.hero.travel, flat: 0 });',
      'app.post.hasPrev = false;',
    ].join('\n'),
  },
  // 贴近海侧步道往前看：棕榈就在路边的沙滩上
  'palm-look': {
    preset: null,
    js: [
      'const c = app.camera;',
      'c.position.set(app.hero.position.x + 18, 4, -7);',
      'c.lookAt(app.hero.position.x + 55, 5.5, -11);',
      'c.fov = 50; c.updateProjectionMatrix();',
      'app.post.updateCamera(c);',
      'app.world.sea.update(c);',
      'app.world.backdrop.update({ camera: c, travel: app.hero.travel, flat: 0 });',
      'app.post.hasPrev = false;',
    ].join('\n'),
  },
  // 从路中间看向靠山一侧：行道树与建筑
  'side-look': {
    preset: null,
    js: [
      'const c = app.camera;',
      'c.position.set(app.hero.position.x, 6, 0);',
      'c.lookAt(app.hero.position.x + 40, 4, 14);',
      'c.fov = 60; c.updateProjectionMatrix();',
      'app.post.updateCamera(c);',
      'app.world.sea.update(c);',
      'app.world.backdrop.update({ camera: c, travel: app.hero.travel, flat: 0 });',
      'app.post.hasPrev = false;',
    ].join('\n'),
  },
  // 直接把相机转向海面：高于路面 9 m，看向左侧 400 m 外的海
  'sea-look': {
    preset: null,
    js: [
      'const c = app.camera;',
      'c.position.set(app.hero.position.x, 9, -6);',
      'c.lookAt(app.hero.position.x + 60, 0, -400);',
      'c.fov = 55; c.updateProjectionMatrix();',
      'app.post.updateCamera(c);',
      'app.world.sea.update(c);',
      'app.world.backdrop.update({ camera: c, travel: app.hero.travel, flat: 0 });',
      'app.post.hasPrev = false;',
    ].join('\n'),
  },
  'sea-wide-nofoam': {
    preset: WIDE,
    js: 'app.world.sea.material.uniforms.uSeaDeep.value.setRGB(0.01, 0.09, 0.17);',
  },
};
const names = only.length ? only : Object.keys(SHOTS);

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('[page ' + m.type() + ']', m.text());
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

for (const name of names) {
  const shot = SHOTS[name];
  if (!shot) { console.log('unknown shot', name); continue; }
  const stats = await page.evaluate(({ preset, js, t, name }) => {
    const app = window.__pelican.app;
    if (preset) app.gameCam.setCustom('far-' + name, preset);
    else app.gameCam.setMode('rider', 1);
    window.__pelican.seek(t);
    if (js) { new Function('app', js)(app); app.render(0); }
    const s = window.__pelican.stats();
    s.camFov = +app.camera.fov.toFixed(2);
    s.curFov = +app.gameCam.cur.fov.toFixed(2);
    s.stateFov = +app.gameCam.state.fov.toFixed(2);
    s.speedKick = +app.gameCam.speedKick.toFixed(3);
    return s;
  }, { preset: shot.preset, js: shot.js || null, t, name });
  await page.screenshot({ path: out + '/' + name + '.png' });
  console.log(name, JSON.stringify(stats));
}
await browser.close();
