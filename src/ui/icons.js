// 极简线性图标（24 网格，1.4 线宽，圆头圆角）。全部手写 SVG，不使用系统 Emoji。
const svg = (body) =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  body +
  '</svg>';

export const ICONS = {
  burger: svg(
    '<path d="M4 11.5a8 6.5 0 0 1 16 0"/><path d="M4 11.5h16"/>' +
      '<path d="M3.6 14.6h16.8"/><path d="M4.6 17.4h14.8a1.6 1.6 0 0 1 0 3.2H4.6a1.6 1.6 0 0 1 0-3.2z"/>' +
      '<path d="M8 8.6h.01M12 7.6h.01M16 8.6h.01"/>',
  ),
  pizza: svg(
    '<path d="M12 3.6 4.8 19.4a.9.9 0 0 0 1.2 1.1L12 16.6l6 3.9a.9.9 0 0 0 1.2-1.1z"/>' +
      '<path d="M5.6 17.9 12 14l6.4 3.9"/><path d="M10.4 9.6h.01M13.4 11.4h.01M11 12.6h.01"/>',
  ),
  ramen: svg(
    '<path d="M3.6 11.2h16.8a8.4 8.4 0 0 1-16.8 0z"/><path d="M8.6 20.2h6.8"/>' +
      '<path d="M7.4 8c0-1.3 1-1.7 1-3M11.4 8c0-1.3 1-1.7 1-3M15.4 8c0-1.3 1-1.7 1-3"/>',
  ),
  takeaway: svg('<path d="M4.2 9.2h15.6l-1.4 10.6H5.6z"/><path d="M4.2 9.2 6.4 5h11.2l2.2 4.2"/><path d="M10 13.2h4"/>'),
  coffee: svg(
    '<path d="M5 8.4h10.6v4.8a5 5 0 0 1-5 5h-.6a5 5 0 0 1-5-5z"/>' +
      '<path d="M15.6 9.8h1.4a2.4 2.4 0 0 1 0 4.8h-1.4"/><path d="M4.2 21h12.4"/>' +
      '<path d="M8.4 6c0-1.1.9-1.5.9-2.6M12 6c0-1.1.9-1.5.9-2.6"/>',
  ),
  cake: svg('<path d="M4.2 20.2v-7l7.8-4.8 7.8 4.8v7z"/><path d="M4.2 16.4h15.6"/><path d="M12 8.4V6"/><circle cx="12" cy="4.6" r="1.3"/>'),
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.4 5.6v12.8a.6.6 0 0 0 .92.5l10-6.4a.6.6 0 0 0 0-1L9.32 5.1a.6.6 0 0 0-.92.5z"/></svg>',
  soundOn: svg('<path d="M4 9.6h3.2L12 5.8v12.4l-4.8-3.8H4z"/><path d="M15.4 9.2a4 4 0 0 1 0 5.6M17.8 6.8a7.4 7.4 0 0 1 0 10.4"/>'),
  soundOff: svg('<path d="M4 9.6h3.2L12 5.8v12.4l-4.8-3.8H4z"/><path d="M15.6 9.6l4.8 4.8M20.4 9.6l-4.8 4.8"/>'),
  heart: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 20.4C6.2 16.3 3.6 13.2 3.6 9.9A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 8.4 2.3c0 3.3-2.6 6.4-8.4 10.5z"/></svg>',
  check: svg('<path d="M5 12.6l4.6 4.6L19 7.4"/>'),
  cross: svg('<path d="M6.6 6.6l10.8 10.8M17.4 6.6L6.6 17.4"/>'),
  arrowLeft: svg('<path d="M19 12H5.6M11 6.4 5.4 12l5.6 5.6"/>'),
  arrowRight: svg('<path d="M5 12h13.4M13 6.4l5.6 5.6-5.6 5.6"/>'),
};

/**
 * 把图标拆成可绘制的基础形状（供 Canvas 贴图使用，与 ICONS 共用同一份路径数据）。
 * 返回 [{ type: 'path', d } | { type: 'circle', cx, cy, r }]。
 */
export function iconShapes(name) {
  const src = ICONS[name];
  if (!src) return [];
  const out = [];
  const re = /<(path|circle)\b([^>]*)>/g;
  let m;
  while ((m = re.exec(src))) {
    const attrs = m[2];
    if (m[1] === 'path') {
      const d = /\bd="([^"]*)"/.exec(attrs);
      if (d) out.push({ type: 'path', d: d[1] });
    } else {
      const num = (key) => {
        const hit = new RegExp('\\b' + key + '="([^"]*)"').exec(attrs);
        return hit ? parseFloat(hit[1]) : 0;
      };
      out.push({ type: 'circle', cx: num('cx'), cy: num('cy'), r: num('r') });
    }
  }
  return out;
}
