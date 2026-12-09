// 各材质共享的 uniform（时间、太阳方向、天空配色、平面化进度、Stage 调色板等）。
import * as THREE from 'three';

export function createShared() {
  const zone = [];
  for (let i = 0; i < 5; i++) zone.push(new THREE.Color(1, 1, 1));
  return {
    uTime: { value: 0 },
    uFlat: { value: 0 },                                   // 0 = 真实 3D，1 = 平面化的 2.5D 世界
    uSunDir: { value: new THREE.Vector3(0.47, 0.28, -0.84).normalize() },
    uSkyZenith: { value: new THREE.Color().setRGB(0.05, 0.17, 0.47) },
    uSkyMid: { value: new THREE.Color().setRGB(0.2, 0.43, 0.78) },
    uSkyHorizon: { value: new THREE.Color().setRGB(1.05, 0.72, 0.46) },
    uSunColor: { value: new THREE.Color().setRGB(1.0, 0.7, 0.4) },
    uHazeColor: { value: new THREE.Color().setRGB(0.78, 0.63, 0.53) },
    uHeroPos: { value: new THREE.Vector3() },
    // 主角动画用：羽毛抖动幅度、被风掀起程度、围巾风力
    uWind: { value: 0.4 },
    uFlutter: { value: 0.3 },
    uLift: { value: 0 },
    // Stage 调色板（由 World 每帧写入）
    uSunGlow: { value: 1 },                                // 日 / 月盘与地平线辉光强度
    uCloud: { value: 0.5 },                                // 云量
    uForestLight: { value: 0 },
    uCloudField: { value: null },
    uCloudOffset: { value: 0 },
    uStars: { value: 0 },                                  // 星空
    uNight: { value: 0 },                                  // 灯光 / 窗户 / 霓虹
    uRain: { value: 0 },
    uWet: { value: 0 },
    uZoneTint: { value: zone },                            // 地形分区色调：陆 / 路廊 / 铺装 / 沙滩 / 海床
  };
}
