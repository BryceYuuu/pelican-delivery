// 开场时间线（GSAP，16 秒）：驱动后期参数、时间变速、世界弹出等“导演参数”。
// 相机位姿本身由 introKeys.js 的关键帧轨道给出，这里只负责与镜头配套的节奏：
// 远景 → 鹈鹕从镜头旁骑过 → 贴着车轮环绕 → 直接落到骑行机位。
// 原来的“世界平面化（flat）”与“升空俯瞰”一起删掉了，所以整条时间线里不再有 flat。
import gsap from 'gsap';
import { INTRO_DURATION } from './introKeys.js';

export function buildIntroTimeline({ fx, post }) {
  const p = post.params;
  const tl = gsap.timeline({ paused: true, defaults: { ease: 'none' } });

  // 黑场淡入
  tl.to(p, { fade: 1, duration: 2.6, ease: 'power2.inOut' }, 0.2);

  // 景深：远景几乎全清晰 → 贴近时背景虚化 → 镜头绕到身后之后收掉
  tl.to(p, { dof: 3, duration: 3 }, 0)
    .to(p, { dof: 7, duration: 4, ease: 'power1.in' }, 3)
    .to(p, { dof: 26, duration: 3.4, ease: 'power2.in' }, 7)
    .to(p, { dof: 34, duration: 1.2 }, 10.4)
    .to(p, { dof: 30, duration: 3 }, 11.6)
    .to(p, { dof: 0, duration: 1.3, ease: 'power2.inOut' }, 14.7);

  // 留少量与相机速度相称的拖影，贴近主角的段落压低模糊半径。
  tl.to(p, { motion: 0.26, maxBlur: 16, duration: 2.4, ease: 'power1.out' }, 0)
    .to(p, { motion: 0.42, maxBlur: 20, duration: 1.0, ease: 'power2.inOut' }, 10.6)
    .to(p, { motion: 0.29, maxBlur: 18, duration: 0.9 }, 14.4)
    .to(p, { motion: 0.42, maxBlur: 21, duration: 0.7, ease: 'power1.inOut' }, 15.3);

  // 径向模糊只给出短暂的速度提示（提速环绕的那一下）。
  tl.to(p, { radial: 0.011, duration: 0.9, ease: 'power2.in' }, 13.2)
    .to(p, { radial: 0, duration: 1.4, ease: 'power2.out' }, 14.1);

  // 镜头光晕：太阳穿过车轮时最亮（实际强度 = fx.flare × 当前 Stage 的光晕系数）
  tl.to(fx, { flare: 1, duration: 1.0, ease: 'power2.in' }, 11.6)
    .to(fx, { flare: 0.6, duration: 1.2 }, 13.6)
    .to(fx, { flare: 0.5, duration: 1.2 }, 14.8);

  // 时间变速（子弹时间）与加速
  tl.to(fx, { timeScale: 0.2, duration: 0.9, ease: 'power2.inOut' }, 11.2)
    .to(fx, { timeScale: 0.2, duration: 1.0 }, 12.1)
    .to(fx, { timeScale: 1.5, duration: 0.9, ease: 'power2.in' }, 13.1)
    .to(fx, { timeScale: 1.0, duration: 0.8, ease: 'power2.out' }, 14.0);
  tl.to(fx, { speed: 11.5, duration: 1.0, ease: 'power2.in' }, 13.0).to(fx, { speed: 8, duration: 1.6, ease: 'power2.out' }, 14.0);

  // 沙盘元素弹出（餐厅、人群、街道家具、订单标记）：镜头绕到身后时从鹈鹕脚下向外铺开
  tl.to(fx, { pop: 1, duration: 1.4, ease: 'power1.out' }, 14.6);
  // 靠山一侧的高景物（路灯、行道树、建筑）在镜头转到身后之后才揭示
  tl.to(fx, { popB: 1, duration: 1.0, ease: 'power1.out' }, 15.0);

  // 暗角
  tl.to(p, { vignette: 0.44, duration: 6 }, 0).to(p, { vignette: 0.3, duration: 1.2 }, 14.8);

  tl.set({}, {}, INTRO_DURATION); // 固定总时长
  return tl;
}
