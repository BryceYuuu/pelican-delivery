// 转向符号 / 跳跃 / 路面障碍物验证：确定性数值检查 + 真实键盘事件测试。
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text().slice(0, 300)); });
await page.goto('http://127.0.0.1:5188/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });

// ── 1. 障碍物摆放：周期 0 的清单、安全区、种类 ──
const layout = await page.evaluate(() => {
  const ob = window.__pelican.app.obstacles;
  const list = ob._period(0).map((o) => ({
    ax: +o.ax.toFixed(1), z: +o.z.toFixed(2), kind: o.kind, s: +o.s.toFixed(2), hit: o.hit,
  }));
  const k1 = ob._period(1).length;
  const k2 = ob._period(2).length;
  const safe = list.filter((o) => o.ax >= 20 && o.ax <= 80).length;
  const kinds = [0, 0, 0];
  for (const o of list) kinds[o.kind]++;
  const zr = [Math.min(...list.map((o) => o.z)), Math.max(...list.map((o) => o.z))];
  const gap = Math.min(...list.slice(1).map((o, i) => o.ax - list[i].ax));
  return { count: list.length, period1: k1, period2: k2, inSafeZone: safe, kinds, zRange: zr, minGap: +gap.toFixed(1), list };
});

// ── 2. 转向符号：横移方向与前轮朝向必须一致 ──
const steer = [];
for (const hold of [-1, 0, 1]) {
  const r = await page.evaluate(({ hold }) => {
    const P = window.__pelican;
    P.input.hold = hold;
    P.seek(20.05);
    for (let i = 0; i < 10; i++) P.app.step(1 / 60); // 横移途中（还没到极限）取样
    const h = P.app.hero;
    const inner = h.model.bike.steerInner;
    h.group.updateMatrixWorld(true);
    const e = inner.matrixWorld.elements;
    return {
      hold,
      lateralV: +h.lateralV.toFixed(3),
      steerAngle: +inner.rotation.y.toFixed(4),
      wheelDirZ: +e[2].toFixed(4),
      wheelDirX: +e[0].toFixed(4),
      sameDirection: Math.sign(h.lateralV) === Math.sign(e[2]),
      lateral: +h.lateral.toFixed(3),
    };
  }, { hold });
  steer.push(r);
}
await page.evaluate(() => { window.__pelican.input.hold = 0; });

// ── 3. 跳跃：起跳、腾空高度、滞空时间、落地 ──
const jump = await page.evaluate(() => {
  const P = window.__pelican;
  P.seek(21);
  const h = P.app.hero;
  const trace = [];
  let maxY = 0;
  let air = 0;
  let started = false;
  let landed = false;
  let air2 = 0;
  let second = false;
  for (let i = 0; i < 120; i++) {
    if (i === 0) P.app.input.jump = true;
    if (i === 70) { P.app.input.jump = true; second = true; }
    P.app.step(1 / 60);
    const y = h.jumpY;
    if (y > 0) { started = true; if (second) air2++; else air++; }
    maxY = Math.max(maxY, y);
    if (started && y === 0 && !landed) landed = true;
    if (i % 6 === 0) trace.push(+y.toFixed(3));
  }
  return {
    started, landed, maxY: +maxY.toFixed(3),
    airFrames: air, airSeconds: +(air / 60).toFixed(3),
    secondJumpStarted: air2 > 0, secondAirSeconds: +(air2 / 60).toFixed(3),
    trace,
  };
});

// 空中再按一次不应该二段跳
const noDouble = await page.evaluate(() => {
  const P = window.__pelican;
  P.seek(21);
  const h = P.app.hero;
  P.app.input.jump = true;
  P.app.step(1 / 60);
  for (let i = 0; i < 6; i++) P.app.step(1 / 60);
  const before = h.jumpV;
  const ok = h.jump();
  return { jumpVBefore: +before.toFixed(3), secondCallAccepted: ok, jumpVAfter: +h.jumpV.toFixed(3) };
});

// ── 4. 碰撞：正对障碍物撞上；提前起跳则跳过 ──
const collide = await page.evaluate(() => {
  const P = window.__pelican;
  const app = P.app;
  const ob = app.obstacles;
  const h = app.hero;
  const pick = ob._period(0).find((o) => o.ax > 90 && o.ax < 300 && Math.abs(o.z - 1.75) < 1.3);
  const run = (jumpLead) => {
    P.seek(21);
    let hitAt = null;
    let minJumpInOverlap = Infinity;
    let maxSlow = 0;
    let maxShake = 0;
    let maxWobble = 0;
    let jumped = false;
    for (let i = 0; i < 2400; i++) {
      const dx = pick.ax - h.x;
      if (dx < -3) break;
      // 逐步把鹈鹕对准障碍物的 z
      h.lateral += pick.z - h.z;
      if (jumpLead !== null && !jumped && dx <= jumpLead) { app.input.jump = true; jumped = true; }
      app.step(1 / 60);
      if (Math.abs(dx) < 1.4) minJumpInOverlap = Math.min(minJumpInOverlap, h.jumpY);
      maxSlow = Math.max(maxSlow, app.fx.slow);
      maxShake = Math.max(maxShake, app.director.shake);
      maxWobble = Math.max(maxWobble, h.wobble);
      if (pick.hit && hitAt === null) hitAt = +h.x.toFixed(2);
    }
    const mesh = ob.meshes[pick.kind];
    return {
      jumpLead,
      hit: pick.hit,
      hitAt,
      maxSlow: +maxSlow.toFixed(3),
      maxShake: +maxShake.toFixed(3),
      maxWobble: +maxWobble.toFixed(4),
      minJumpInOverlap: minJumpInOverlap === Infinity ? null : +minJumpInOverlap.toFixed(3),
      obstacleHeight: +(ob.live.find((o) => o.item === pick)?.height ?? 0).toFixed(3),
      visibleCount: mesh.count,
    };
  };
  const target = { ax: +pick.ax.toFixed(1), z: +pick.z.toFixed(2), kind: pick.kind, s: +pick.s.toFixed(2) };
  const crash = run(null);
  const clear = run(3.4);
  return { target, crash, clear };
});

// ── 5. 真实键盘事件（实时播放） ──
await page.evaluate(() => { window.__pelican.seek(21); window.__pelican.play(); });
const read = () => page.evaluate(() => {
  const P = window.__pelican;
  const h = P.app.hero;
  return {
    t: +P.stats().time.toFixed(2), phase: P.app.phase,
    jumpY: +h.jumpY.toFixed(3), jumpV: +h.jumpV.toFixed(3),
    lateral: +h.lateral.toFixed(3), v: +h.lateralV.toFixed(3),
    steerAngle: +h.model.bike.steerInner.rotation.y.toFixed(4),
    input: { ...P.input },
  };
});
const live = [];
live.push({ step: '起点', ...(await read()) });
for (const key of ['Space', 'w', 'ArrowUp']) {
  await page.waitForTimeout(900);
  await page.keyboard.down(key);
  await page.waitForTimeout(60);
  await page.keyboard.up(key);
  await page.waitForTimeout(200);
  live.push({ step: '按 ' + key, ...(await read()) });
  await page.waitForTimeout(700);
  live.push({ step: '落地', ...(await read()) });
}
await page.keyboard.down('ArrowRight');
await page.waitForTimeout(700);
live.push({ step: '按住 → 0.7s', ...(await read()) });
await page.keyboard.up('ArrowRight');
await page.waitForTimeout(500);
await page.keyboard.down('ArrowLeft');
await page.waitForTimeout(700);
live.push({ step: '按住 ← 0.7s', ...(await read()) });
await page.keyboard.up('ArrowLeft');
await page.waitForTimeout(400);
await page.evaluate(() => window.__pelican.pause());

// ── 6. 渲染预算（含障碍物） ──
const budget = await page.evaluate(() => {
  const P = window.__pelican;
  P.seek(40);
  const withOb = P.stats();
  const counts = P.app.obstacles.meshes.map((m) => m.count);
  return { calls: withOb.calls, triangles: withOb.triangles, obstacleInstances: counts, stage: withOb.stage.name };
});

// ── 7. 展示片里隐藏 ──
const page2 = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page2.on('pageerror', (e) => errors.push('[showcase pageerror] ' + e.message));
await page2.goto('http://127.0.0.1:5188/?showcase&capture=1&q=high&v=' + Date.now());
await page2.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
const showcase = await page2.evaluate(() => {
  const P = window.__pelican;
  P.seek(40);
  return {
    optShowcase: !!P.app.opts.showcase,
    groupVisible: P.app.obstacles.group.visible,
    meshesVisible: P.app.obstacles.meshes.map((m) => m.visible),
    liveCount: P.app.obstacles.live.length,
  };
});
await page2.close();

console.log(JSON.stringify({ layout, steer, jump, noDouble, collide, live, budget, showcase, errors }, null, 1));
await browser.close();
