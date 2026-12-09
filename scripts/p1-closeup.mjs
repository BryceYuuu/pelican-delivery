// p1 角色特写：把镜头拉到某个路人 2–5 m 处，检查近景下的建模与动画。
// 用法：node scripts/p1-closeup.mjs --url http://127.0.0.1:5191/ --out artifacts/p1close --t 30 --seq 6
//   --dist  相机到人物的距离      --height 相机高度(离地)   --look  注视点高度(离地)
//   --angle 相机绕人物的水平角(度, 0=正前方)  --pick 选第几个(按离主角远近排序)
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const args = process.argv.slice(2);
let out = 'artifacts/p1close';
let url = 'http://127.0.0.1:5191/';
let t = 30;
let seq = 1;
let step = 0.42;
let dist = 3.2;
let pick = 0;
let height = 1.28;
let look = 0.94;
let angle = 0;
let filter = 'any';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') out = args[++i];
  else if (args[i] === '--url') url = args[++i];
  else if (args[i] === '--t') t = parseFloat(args[++i]);
  else if (args[i] === '--seq') seq = parseInt(args[++i], 10);
  else if (args[i] === '--step') step = parseFloat(args[++i]);
  else if (args[i] === '--dist') dist = parseFloat(args[++i]);
  else if (args[i] === '--pick') pick = parseInt(args[++i], 10);
  else if (args[i] === '--height') height = parseFloat(args[++i]);
  else if (args[i] === '--look') look = parseFloat(args[++i]);
  else if (args[i] === '--angle') angle = parseFloat(args[++i]);
  else if (args[i] === '--filter') filter = args[++i];
}
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[page error]', m.text()); });
await page.goto(url + '?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 });

let target = null;

for (let k = 0; k < seq; k++) {
  const tt = t + k * step;
  await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 }).catch(() => {});
  const info = await page.evaluate(({ tt, target, pick, dist, height, look, angle, filter }) => {
    const app = window.__pelican.app;
    window.__pelican.seek(tt);
    const uTime = app.world.shared.uTime.value;
    const all = [];
    app.scene.traverse((o) => {
      if (!o.isInstancedMesh || !o.name.startsWith('people#')) return;
      const anim = o.geometry.getAttribute('aAnim');
      const m = new app.camera.matrixWorld.constructor();
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        const a = anim.array;
        const th = a[i * 4] + a[i * 4 + 2] * uTime;
        const walkX = a[i * 4 + 1] * Math.cos(th);
        const px = m.elements[12] + walkX * m.elements[0];
        all.push({
          mesh: o.name, i,
          px, py: m.elements[13], pz: m.elements[14],
          walker: a[i * 4 + 1] > 0.001,
          yaw: Math.sin(th) < 0 ? 0 : Math.PI,   // 朝向 = -sign(sin θ)，与着色器一致
          d: Math.hypot(px - app.hero.x, m.elements[14] - 1.75),
        });
      }
    });
    let list = all;
    if (filter === 'walk') list = all.filter((q) => q.walker);
    else if (filter === 'idle') list = all.filter((q) => !q.walker);
    else if (filter === 'land') list = all.filter((q) => q.pz > 2);
    else if (filter === 'sea') list = all.filter((q) => q.pz < -2);
    list.sort((a, b) => a.d - b.d);
    let p = null;
    if (target) p = list.find((q) => q.mesh === target.mesh && q.i === target.i) || null;
    if (!p) p = list[Math.min(pick, list.length - 1)];
    if (!p) return { none: true, count: list.length };
    const cam = app.camera;
    const rad = (angle * Math.PI) / 180;
    // 以人物朝向为参考，方位角 angle（0 = 正前方）
    const fx = Math.cos(p.yaw), fz = -Math.sin(p.yaw);
    const dx = fx * Math.cos(rad) + fz * Math.sin(rad);
    const dz = -fx * Math.sin(rad) + fz * Math.cos(rad);
    cam.position.set(p.px + dx * dist, p.py + height, p.pz + dz * dist);
    cam.lookAt(p.px, p.py + look, p.pz);
    cam.updateMatrixWorld();
    app.render(1 / 60);
    return {
      mesh: p.mesh, i: p.i, walker: p.walker, count: list.length,
      pos: [p.px, p.py, p.pz].map((v) => +v.toFixed(2)),
      d: +p.d.toFixed(2),
    };
  }, { tt, target, pick, dist, height, look, angle, filter });
  if (info.none) { console.log('no people found'); break; }
  target = { mesh: info.mesh, i: info.i };
  const name = 't' + tt.toFixed(2).padStart(6, '0') + '.png';
  await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 180000 }).catch(() => {});
  await page.screenshot({ path: out + '/' + name });
  console.log(name, JSON.stringify(info));
}
await browser.close();
