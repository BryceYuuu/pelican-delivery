// 落地轮胎下陷 + 音频（梦幻 BGM、起跳 / 落地音）验证。
// 用法：node scripts/jump-audio-check.mjs [端口]
import { chromium } from 'playwright';

const port = process.argv[2] || '5188';
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'],
});
const errors = [];

// ── A. 轮胎离地间隙（确定性，不依赖音频） ──
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[console.' + m.type() + '] ' + m.text().slice(0, 300)); });
await page.goto('http://127.0.0.1:' + port + '/?capture=1&q=high&v=' + Date.now());
await page.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });

const tire = await page.evaluate(async () => {
  const L = await import('/src/world/layout.js');
  const P = window.__pelican;
  const app = P.app;
  const h = app.hero;
  const R = 0.34;
  const HUB = 0.54;
  P.seek(21);
  const rows = [];
  let worst = Infinity;
  let worstAt = null;
  let maxLift = 0;
  let maxPitch = 0;
  for (let i = 0; i < 100; i++) {
    if (i === 0) app.input.jump = true;
    app.step(1 / 60);
    h.group.updateMatrixWorld(true);
    const e = h.group.matrixWorld.elements;
    const lift = R * (1 - Math.cos(h.jumpPitch)) + HUB * Math.abs(Math.sin(h.jumpPitch));
    maxLift = Math.max(maxLift, lift);
    maxPitch = Math.max(maxPitch, Math.abs(h.jumpPitch));
    for (const lx of [HUB, -HUB]) {
      const wx = e[0] * lx + e[4] * R + e[12];
      const wy = e[1] * lx + e[5] * R + e[13];
      // 轮胎最低点（轮面在俯仰下保持竖直，所以最低点 = 轮心 y - R）
      const gap = wy - R - L.roadHeight(wx);
      if (gap < worst) { worst = gap; worstAt = { i, wheel: lx > 0 ? 'front' : 'rear', jumpY: +h.jumpY.toFixed(3), pitch: +h.jumpPitch.toFixed(4) }; }
    }
    if (i % 5 === 0 || h.justLanded) rows.push({ i, jumpY: +h.jumpY.toFixed(3), pitch: +h.jumpPitch.toFixed(4), lift: +lift.toFixed(4), landed: h.justLanded });
  }
  // 静止时（不跳）也量一次，确认没有被这次补偿顶起来
  P.seek(21);
  for (let i = 0; i < 30; i++) app.step(1 / 60);
  h.group.updateMatrixWorld(true);
  const e = h.group.matrixWorld.elements;
  const restGap = e[1] * HUB + e[5] * R + e[13] - R - L.roadHeight(e[0] * HUB + e[4] * R + e[12]);
  return { worstGap: +worst.toFixed(4), worstAt, maxLift: +maxLift.toFixed(4), maxPitch: +maxPitch.toFixed(4), restGap: +restGap.toFixed(4), rows };
});
await page.close();

// ── B. 音频：真实手势点击 BEGIN → 跳过开场 → 采样电平 → 起跳 ──
const page2 = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page2.on('pageerror', (e) => errors.push('[audio pageerror] ' + e.message));
page2.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('[audio console.' + m.type() + '] ' + m.text().slice(0, 300)); });
await page2.goto('http://127.0.0.1:' + port + '/?q=low&v=' + Date.now());
await page2.waitForFunction(() => window.__pelican?.ready === true, null, { timeout: 120000 });
await page2.click('[data-act="begin"]');
await page2.waitForTimeout(2500);

// 给各声层装计数器，确认代码路径真的在跑
await page2.evaluate(() => {
  const s = window.__pelican.app.audio.score;
  window.__count = { bell: 0, bass: 0, pulse: 0, jump: 0, land: 0 };
  for (const [key, name] of [['bell', '_bell'], ['bass', '_bass'], ['pulse', '_pulse'], ['jump', 'cueJump'], ['land', 'cueLand']]) {
    const orig = s[name].bind(s);
    s[name] = (...a) => { window.__count[key]++; return orig(...a); };
  }
});

await page2.keyboard.press('Space'); // 跳过开场
await page2.waitForTimeout(1500);

const sample = async (ms, every) => page2.evaluate(async ({ ms, every }) => {
  const a = window.__pelican.app.audio;
  const out = [];
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    await new Promise((r) => setTimeout(r, every));
    out.push(a.debugLevels());
  }
  return out;
}, { ms, every });

const state = await page2.evaluate(() => {
  const a = window.__pelican.app.audio;
  return {
    ready: a.ready,
    ctxState: a.ctx ? a.ctx.state : null,
    sampleRate: a.ctx ? a.ctx.sampleRate : null,
    phase: window.__pelican.app.phase,
    bedOn: a.score._bedOn,
    errors: a._errors,
    count: { ...window.__count },
  };
});

const bed = await sample(6000, 100);
const before = await page2.evaluate(() => ({ ...window.__count }));
await page2.keyboard.press('Space'); // 起跳
const jump = await sample(900, 40);
const after = await page2.evaluate(() => ({ ...window.__count }));
const state2 = await page2.evaluate(() => ({
  errors: window.__pelican.app.audio._errors,
  phase: window.__pelican.app.phase,
  count: { ...window.__count },
}));

const stat = (arr) => {
  const peak = Math.max(...arr.map((v) => v.peak));
  const rms = arr.reduce((s, v) => s + v.rms, 0) / Math.max(1, arr.length);
  const silent = arr.filter((v) => v.peak < 1e-4).length;
  return { peak: +peak.toFixed(4), rms: +rms.toFixed(4), silentFrames: silent, frames: arr.length };
};

console.log(JSON.stringify({
  tire,
  audio: { state, bed: stat(bed), jump: stat(jump), countBeforeJump: before, countAfterJump: after, state2 },
  errors,
}, null, 1));
await browser.close();
