// 「野生Bryce」静止水印：钉在画框右下角，半透明，不拦截任何输入。
// 只出现在生产构建里（公网部署与本地预览），开发服务器默认不显示，方便对照无水印画面；
// ?wm=1 强制显示，?wm=0 强制隐藏。
//
// 公网托管平台会在视口右下角注入一枚固定角标（#minimax-floating-ball，fixed / z-index 9999，
// 固定像素尺寸、不随画框缩放），正好压住右下角水印。这里在运行时测量角标位置，
// 把水印整体左移到角标左侧；角标被访客关掉、移出画框或压根不存在时，自动回到右下角。
import '../styles/watermark.css';

const TEXT = '野生Bryce';
const BADGE_ID = 'minimax-floating-ball';
/** 水印右缘与角标左缘的间距：画框宽的 1.2%（1280 宽下约 15 px） */
const GAP_RATIO = 0.012;
/** 左移上限的最小留白：保证水印不会贴到画框左边缘 */
const MIN_LEFT_PAD = 8;

const px = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

function findBadge() {
  return document.getElementById(BADGE_ID) || document.querySelector('[id^="minimax-floating"]');
}

/**
 * 让水印避开平台角标：角标与水印默认位置相交时，整体左移到角标左侧。
 * 通过 CSS 变量 --wm-dx 平移，不改动 right/bottom，避免与布局耦合。
 */
function keepClearOfBadge(wrap, frame) {
  let pending = 0;
  let watched = null;
  let badgeObserver = null;

  const apply = () => {
    const badge = findBadge();
    if (badge !== watched) watch(badge);
    let shift = 0;
    if (badge) {
      const bs = getComputedStyle(badge);
      const br = bs.display !== 'none' && bs.visibility !== 'hidden' ? badge.getBoundingClientRect() : null;
      if (br && br.width > 0 && br.height > 0) {
        const fr = frame.getBoundingClientRect();
        const fcs = getComputedStyle(frame);
        // 绝对定位的包含块是画框的 padding box
        const padRight = fr.right - px(fcs.borderRightWidth);
        const padLeft = fr.left + px(fcs.borderLeftWidth);
        const wr = wrap.getBoundingClientRect();
        // 默认右缘由 CSS 的 right 决定，而不是实测矩形：transform 有 0.3s 过渡，
        // 过渡期间实测右缘还停在起点，用它反推会把角标误判成不相交。
        const baseRight = padRight - px(getComputedStyle(wrap).right);
        const baseLeft = baseRight - wr.width;
        const hit =
          br.left < baseRight && br.right > baseLeft && br.top < wr.bottom && br.bottom > wr.top;
        if (hit) {
          const gap = fr.width * GAP_RATIO;
          const want = baseRight - (br.left - gap);
          const max = Math.max(0, baseLeft - padLeft - MIN_LEFT_PAD);
          shift = Math.min(Math.max(0, want), max);
        }
      }
    }
    wrap.style.setProperty('--wm-dx', shift > 0 ? `-${shift.toFixed(1)}px` : '0px');
  };

  // 观察者回调可能成串触发，合并到下一帧；定时兜底与首帧直接测量，避免标签页在后台时 rAF 不触发
  const schedule = () => {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      apply();
    });
  };

  const watch = (badge) => {
    if (badgeObserver) {
      badgeObserver.disconnect();
      badgeObserver = null;
    }
    watched = badge;
    if (!badge) return;
    // 角标自身样式变化（入场动画、访客点 × 关闭）都会重新测量
    badgeObserver = new MutationObserver(schedule);
    badgeObserver.observe(badge, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
  };

  // 角标由平台脚本注入，可能晚于水印挂载：监听 body 直接子节点 + 画框尺寸 + 兜底定时重试
  if (document.body) new MutationObserver(schedule).observe(document.body, { childList: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(schedule).observe(frame);
  window.addEventListener('resize', schedule);
  [0, 200, 600, 1500, 3000, 6000].forEach((ms) => setTimeout(apply, ms));
  apply();
}

/** 在画框右下角挂一枚静止水印；返回根节点数组，未启用时返回空数组。 */
export function mountWatermark(frame, params) {
  const flag = params.get('wm');
  const enabled = flag === '1' ? true : flag === '0' ? false : import.meta.env.PROD;
  if (!enabled || !frame) return [];
  const wrap = document.createElement('div');
  wrap.className = 'wm';
  wrap.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'wm-text';
  text.textContent = TEXT;
  wrap.append(text);
  frame.append(wrap);
  keepClearOfBadge(wrap, frame);
  return [wrap];
}
