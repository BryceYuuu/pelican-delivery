// 各着色器共用的 GLSL 片段。
export const NOISE_GLSL = /* glsl */ `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 3.7); a *= 0.5; }
  return s;
}
// 带解析导数的 value noise
vec3 noised(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0)), c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  float k1 = b - a, k2 = c - a, k4 = a - b - c + d;
  return vec3(a + k1 * u.x + k2 * u.y + k4 * u.x * u.y, du * vec2(k1 + k4 * u.y, k2 + k4 * u.x));
}
`;

/** 天空渐变：天空穹顶、海面反射、远山雾化共用同一套颜色 */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSkyZenith;
uniform vec3 uSkyMid;
uniform vec3 uSkyHorizon;
uniform vec3 uSunColor;
uniform vec3 uHazeColor;
uniform float uSunGlow;
vec3 skyGradient(vec3 dir){
  float altitude = max(dir.y, 0.0);
  float horizon = exp(-altitude * 12.0);
  float zenith = pow(altitude, 0.68);
  vec3 col = mix(uSkyMid, uSkyZenith, zenith);
  col = mix(col, uSkyHorizon, horizon);
  float alignment = max(dot(dir, uSunDir), 0.0);
  // 前向散射在靠近太阳时增强，远日点保留冷色与地平线水汽。
  float mie = (0.14 + 0.26 * horizon) * pow(alignment, 5.1)
    + pow(alignment, 24.0) * (0.09 + 0.12 * horizon);
  float rayleigh = 0.047 * (1.0 + alignment * alignment) * (1.0 - horizon);
  col += (uSunColor * mie + uSkyMid * rayleigh) * uSunGlow;
  return mix(col, uHazeColor, 1.0 - smoothstep(-0.19, 0.008, dir.y));
}
`;

/** 公共常量与小工具：海面、远山、湿砂反光共用 */
export const COMMON_GLSL = /* glsl */ `
#ifndef PEL_PI
#define PEL_PI 3.14159265
#endif
// 菲涅尔项（水面反射 / 湿砂高光共用）
float pelFresnel(float NdV, float f0){
  float m = clamp(1.0 - NdV, 0.0, 1.0);
  float m2 = m * m;
  return f0 + (1.0 - f0) * m2 * m2 * m;
}
// 大气前向散射：朝太阳方向看，空气更亮更暖
float pelForwardScatter(vec3 dir, vec3 sunDir, float power){
  return pow(max(dot(dir, sunDir), 0.0), power);
}
`;

/** 海岸线与海床函数（与 layout.js 保持一致） */
export const COAST_GLSL = /* glsl */ `
float crestRise(float x){
  float d = abs(mod(x - 320.0 + 240.0, 480.0) - 240.0);
  return d < 120.0 ? 3.5 * (1.0 + cos(3.14159265 * d / 120.0)) : 0.0;
}
float shorelineZ(float x){
  float u = x / 240.0 * 6.2831853;
  return -34.0 + sin(u + 0.6) * 5.0 + sin(u * 2.0 + 2.1) * 2.2 + sin(u * 5.0 + 0.3) * 0.8;
}
float seabedHeight(float x, float z){
  float e = crestRise(x);
  float s = shorelineZ(x);
  float t = (-13.2 - z) / max(1.0, (-13.2 - s));
  if (t <= 1.0) return e + 0.08 - 1.38 * pow(max(t, 0.0), 1.15);
  return max(-9.0, e - 1.3 - 0.085 * (s - z));
}
// 到岸线的海侧距离（米）：正数在海里，负数在陆上
float shoreDistance(float x, float z){ return shorelineZ(x) - z; }
`;
