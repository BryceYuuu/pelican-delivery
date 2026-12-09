// 城市幕墙的程序化贴图（漫反射 + 自发光）。
// 约定与旧贴图一致：8 列 × 8 层窗格，1 个 UV 单位 = 12 m 宽 × 24 m 高（每格 1.5 m × 3 m），
// 窗洞落在格内 x 18%–82%、y 20%–76%，所以既有 UV 换算（facadeBox / glazedBand）不用改。
// 相比旧版：加了窗套（过梁 / 侧壁 / 窗台 + 窗台阴影）、竖梃横档、窗帘与百叶、空调外机、花箱、
// 雨水痕与楼板线；自发光贴图里亮灯的窗带室内渐变与窗台溢光，夜里能读出窗格。
import { makeCanvas, canvasTexture } from '../textures.js';
import { mulberry32 } from '../../core/math.js';

const S = 1024;
const COLS = 8;
const ROWS = 8;
const GLASS = [
  ['#3d5a6c', '#7f9cad', '#46535c'],
  ['#4a5c66', '#8898a0', '#4a545c'],
  ['#526777', '#8b9bb0', '#47525c'],
  ['#40566b', '#7c96a8', '#444f58'],
];

export function cityWindowTextures() {
  const cw = S / COLS;
  const ch = S / ROWS;
  const rnd = mulberry32(4711);
  const diff = makeCanvas(S, S);
  const emis = makeCanvas(S, S);
  const d = diff.getContext('2d');
  const e = emis.getContext('2d');
  d.fillStyle = '#ffffff';
  d.fillRect(0, 0, S, S);
  e.fillStyle = '#000000';
  e.fillRect(0, 0, S, S);

  for (let r = 0; r < ROWS; r++) {
    for (let q = 0; q < COLS; q++) {
      const ox = q * cw;
      const oy = r * ch;
      const x = ox + cw * 0.18;
      const y = oy + ch * 0.2;
      const w = cw * 0.64;
      const h = ch * 0.56;
      const style = Math.floor(rnd() * 6);   // 0 素窗 1 窗帘 2 百叶 3 空调外机 4 花箱 5 双开窗
      const tint = Math.floor(rnd() * 4);
      const lit = rnd();
      const warm = rnd() < 0.7;
      const dim = 0.55 + rnd() * 0.45;
      const curtainSide = rnd() < 0.5 ? 0 : 1;
      const curtainW = w * (0.22 + rnd() * 0.16);
      const blindH = h * (0.34 + rnd() * 0.4);

      // —— 墙面：雨水痕 + 楼板线 + 竖向板缝 ——
      const grime = d.createLinearGradient(0, oy, 0, oy + ch);
      grime.addColorStop(0, 'rgba(0,0,0,0)');
      grime.addColorStop(0.7, 'rgba(0,0,0,0.035)');
      grime.addColorStop(1, 'rgba(0,0,0,0.11)');
      d.fillStyle = grime;
      d.fillRect(ox, oy, cw, ch);
      d.fillStyle = 'rgba(0,0,0,0.16)';
      d.fillRect(ox, oy + ch - 3, cw, 3);
      d.fillStyle = 'rgba(0,0,0,0.10)';
      d.fillRect(ox, oy, 2, ch);
      // 窗台两侧往下流的雨痕
      const streak = d.createLinearGradient(0, y + h, 0, oy + ch);
      streak.addColorStop(0, 'rgba(0,0,0,0.11)');
      streak.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = streak;
      d.fillRect(x - 4, y + h + 8, 5, oy + ch - (y + h + 8));
      d.fillRect(x + w - 1, y + h + 8, 5, oy + ch - (y + h + 8));

      // —— 窗套：过梁 + 侧壁 + 窗台 + 窗台下的阴影 ——
      d.fillStyle = '#d9d9d9';
      d.fillRect(x - 5, y - 10, w + 10, h + 14);
      d.fillStyle = '#c2c2c2';
      d.fillRect(x - 5, y - 10, w + 10, 2);
      d.fillStyle = '#f4f4f4';
      d.fillRect(x - 8, y + h + 2, w + 16, 6);
      d.fillStyle = '#b6b6b6';
      d.fillRect(x - 8, y + h + 8, w + 16, 2);
      const shade = d.createLinearGradient(0, y + h + 10, 0, y + h + 24);
      shade.addColorStop(0, 'rgba(0,0,0,0.30)');
      shade.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = shade;
      d.fillRect(x - 8, y + h + 10, w + 16, 14);

      // —— 窗框与玻璃 ——
      d.fillStyle = '#cdd5d8';
      d.fillRect(x - 3, y - 3, w + 6, h + 6);
      // 窗洞内壁：上边与左边压暗，读出墙厚
      d.fillStyle = 'rgba(30,36,40,0.28)';
      d.fillRect(x, y, w, 3);
      d.fillStyle = 'rgba(30,36,40,0.16)';
      d.fillRect(x, y, 2.5, h);
      const glaze = d.createLinearGradient(x, y, x + w * 0.5, y + h);
      glaze.addColorStop(0, GLASS[tint][0]);
      glaze.addColorStop(0.45, GLASS[tint][1]);
      glaze.addColorStop(1, GLASS[tint][2]);
      d.fillStyle = glaze;
      d.fillRect(x, y, w, h);
      // 斜向高光（天空反射）
      d.save();
      d.beginPath();
      d.rect(x, y, w, h);
      d.clip();
      // 上方天空反射：玻璃不是一块平色，越靠上越亮
      const sky = d.createLinearGradient(0, y, 0, y + h);
      sky.addColorStop(0, 'rgba(214,232,244,0.30)');
      sky.addColorStop(0.45, 'rgba(180,205,222,0.10)');
      sky.addColorStop(1, 'rgba(40,52,60,0.18)');
      d.fillStyle = sky;
      d.fillRect(x, y, w, h);
      d.fillStyle = 'rgba(235,246,250,0.20)';
      d.beginPath();
      d.moveTo(x + w * 0.06, y + h);
      d.lineTo(x + w * 0.32, y);
      d.lineTo(x + w * 0.50, y);
      d.lineTo(x + w * 0.24, y + h);
      d.closePath();
      d.fill();
      // 玻璃上的雨痕与靠窗台的积灰
      for (let k = 0; k < 3; k++) {
        const sx = x + 3 + rnd() * (w - 6);
        d.fillStyle = 'rgba(232,242,246,0.10)';
        d.fillRect(sx, y + rnd() * h * 0.4, 1 + rnd(), h * (0.3 + rnd() * 0.5));
      }
      const dust = d.createLinearGradient(0, y + h * 0.55, 0, y + h);
      dust.addColorStop(0, 'rgba(120,118,110,0)');
      dust.addColorStop(1, 'rgba(120,118,110,0.16)');
      d.fillStyle = dust;
      d.fillRect(x, y + h * 0.55, w, h * 0.45);
      d.restore();
      // 窗帘 / 百叶（画在玻璃上、竖梃之下）
      if (style === 1) {
        const cx = curtainSide ? x + w - curtainW : x;
        d.fillStyle = 'rgba(232,222,205,0.55)';
        d.fillRect(cx, y, curtainW, h);
        d.fillStyle = 'rgba(120,110,95,0.26)';
        for (let k = 1; k < 4; k++) d.fillRect(cx + (curtainW * k) / 4, y, 1.5, h);
      } else if (style === 2) {
        d.fillStyle = 'rgba(228,232,230,0.44)';
        d.fillRect(x, y, w, blindH);
        d.fillStyle = 'rgba(90,100,105,0.30)';
        for (let k = 0; k * 5 < blindH; k++) d.fillRect(x, y + k * 5 + 3, w, 1.5);
      }
      // 竖梃与横档
      d.fillStyle = '#dbe3e6';
      if (style === 5) {
        d.fillRect(x + w * 0.33 - 1, y, 2, h);
        d.fillRect(x + w * 0.66 - 1, y, 2, h);
      } else {
        d.fillRect(x + w * 0.5 - 1, y, 2, h);
      }
      d.fillRect(x, y + h * 0.36, w, 2);

      // —— 窗台下的附属物 ——
      if (style === 3) {
        const ax = x + w * 0.16;
        const ay = y + h + 13;
        const aw = w * 0.52;
        const ah = ch * 0.13;
        d.fillStyle = '#e9e9e9';
        d.fillRect(ax, ay, aw, ah);
        d.fillStyle = '#9a9a9a';
        d.fillRect(ax + 2, ay + 2, aw - 4, ah - 4);
        d.fillStyle = 'rgba(40,40,40,0.35)';
        for (let k = 1; k < 6; k++) d.fillRect(ax + 2, ay + 2 + (k * (ah - 4)) / 6, aw - 4, 1.2);
        d.fillStyle = 'rgba(0,0,0,0.24)';
        d.fillRect(ax, ay + ah, aw, 3);
      } else if (style === 4) {
        const fx = x + 2;
        const fy = y + h + 8;
        const fw = w - 4;
        d.fillStyle = '#8b5a3c';
        d.fillRect(fx, fy, fw, 9);
        d.fillStyle = 'rgba(0,0,0,0.26)';
        d.fillRect(fx, fy + 9, fw, 3);
        for (let k = 0; k < 9; k++) {
          d.fillStyle = ['#4f7d4a', '#6f8f4e', '#3f6b45'][k % 3];
          d.beginPath();
          d.arc(fx + 3 + rnd() * (fw - 6), fy - 1 - rnd() * 3, 3 + rnd() * 2, 0, Math.PI * 2);
          d.fill();
        }
        for (let k = 0; k < 5; k++) {
          d.fillStyle = ['#f2704a', '#f6d365', '#e88fb4'][k % 3];
          d.beginPath();
          d.arc(fx + 5 + rnd() * (fw - 10), fy - 2 - rnd() * 4, 1.8, 0, Math.PI * 2);
          d.fill();
        }
      }

      // —— 自发光：亮灯的窗 ——
      if (lit < 0.56) {
        e.save();
        e.beginPath();
        e.rect(ox, oy, cw, ch);
        e.clip();
        const glow = e.createLinearGradient(0, y, 0, y + h);
        glow.addColorStop(0, warm ? (rnd() < 0.5 ? '#ffcf8a' : '#ffe3b4') : '#bfe2ff');
        glow.addColorStop(1, warm ? '#c98a52' : '#7fa9c4');
        e.globalAlpha = dim;
        e.fillStyle = glow;
        e.fillRect(x, y, w, h);
        e.globalAlpha = 1;
        // 竖梃横档与窗帘在夜里是剪影
        e.fillStyle = 'rgba(22,15,10,0.78)';
        if (style === 5) {
          e.fillRect(x + w * 0.33 - 1, y, 2, h);
          e.fillRect(x + w * 0.66 - 1, y, 2, h);
        } else {
          e.fillRect(x + w * 0.5 - 1, y, 2, h);
        }
        e.fillRect(x, y + h * 0.36, w, 2);
        if (style === 1) {
          e.fillStyle = 'rgba(44,28,16,0.42)';
          e.fillRect(curtainSide ? x + w - curtainW : x, y, curtainW, h);
        } else if (style === 2) {
          e.fillStyle = 'rgba(30,24,18,0.34)';
          e.fillRect(x, y, w, blindH);
        }
        // 窗台与墙面上的溢光
        const spill = e.createRadialGradient(x + w / 2, y + h, 2, x + w / 2, y + h, w * 0.95);
        spill.addColorStop(0, warm ? 'rgba(255,190,120,0.30)' : 'rgba(170,210,255,0.24)');
        spill.addColorStop(1, 'rgba(0,0,0,0)');
        e.fillStyle = spill;
        e.fillRect(x - w * 0.5, y + h - 8, w * 2, h * 0.8);
        e.restore();
      }
    }
  }

  // 混凝土墙面：细颗粒 + 大尺度斑块，别让整片幕墙是死白
  for (let i = 0; i < 5200; i++) {
    const gx = rnd() * S;
    const gy = rnd() * S;
    const a = 0.012 + rnd() * 0.028;
    d.fillStyle = rnd() < 0.5 ? `rgba(90,88,84,${a})` : `rgba(255,255,255,${a})`;
    d.fillRect(gx, gy, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  for (let i = 0; i < 90; i++) {
    const gx = rnd() * S;
    const gy = rnd() * S;
    const rr = 12 + rnd() * 48;
    const blob = d.createRadialGradient(gx, gy, 1, gx, gy, rr);
    blob.addColorStop(0, `rgba(96,94,88,${0.05 + rnd() * 0.05})`);
    blob.addColorStop(1, 'rgba(96,94,88,0)');
    d.fillStyle = blob;
    d.fillRect(gx - rr, gy - rr, rr * 2, rr * 2);
  }

  const map = canvasTexture(diff, { aniso: 8 });
  const emissive = canvasTexture(emis, { aniso: 8 });
  return { map, emissive };
}
