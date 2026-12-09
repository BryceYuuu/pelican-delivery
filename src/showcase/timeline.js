// 展示片按实机时间定位到各段，保留原有骑行速度和布景顺序。
export const SHOTS = [
  { name: '开场', source: 9.8, duration: 6 },
  { name: '海边公路', source: 23.6, duration: 18, camera: { back: 4.6, up: 2.97, side: 2.35, ahead: 4.7, fov: 56 } },
  { name: '现代城市', source: 59.4, duration: 9, camera: { back: 5.2, up: 3.18, side: 1.4, ahead: 5.4, fov: 58 } },
  { name: '欧洲小镇', source: 78.2, duration: 14, camera: { back: 5.3, up: 3.58, side: 2.35, ahead: 4.6, fov: 59 } },
  { name: '森林公路', source: 114.0, duration: 10, camera: { back: 3.7, up: 2.55, side: 1.65, ahead: 5.2, fov: 58 } },
  { name: '山谷', source: 138.8, duration: 10, camera: { back: 6.9, up: 6.9, side: 4.6, ahead: 6.0, lookY: 0.35, fov: 56 } },
  { name: '黄昏城市', source: 167.0, duration: 8, camera: { back: 4.8, up: 3.15, side: 2.23, ahead: 5.6, fov: 56 } },
  { name: '夜晚霓虹', source: 200.0, duration: 10, camera: { back: 4.12, up: 2.71, side: 1.80, ahead: 4.9, fov: 57 } },
  { name: '雨天城市', source: 230.7, duration: 11, camera: { back: 4.33, up: 2.72, side: 2.3, ahead: 4.7, fov: 55 } },
  { name: '收尾', source: 239.7, duration: 4, camera: { back: 2.90, up: 2.28, side: 2.26, ahead: 2.9, lookY: 1.03, fov: 54 } },
];

export const SHOWCASE_DURATION = SHOTS.reduce((time, shot) => time + shot.duration, 0);
