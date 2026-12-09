// 后期管线着色器：镜头通道（运动模糊 + 景深）、最终合成（辉光叠加、镜头光晕、调色、颗粒）。
export const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/**
 * 镜头通道：用深度重建世界坐标，得到相机运动速度向量；同一组采样同时完成
 * 运动模糊（沿速度方向）和景深（黄金角圆盘），并用弥散圆做 scatter-as-gather 权重，
 * 保证对焦清晰的主角不会被背景拖糊。
 */
export const LENS_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform mat4 uInvViewProj;
uniform mat4 uPrevViewProj;
uniform vec3 uCamPos;
uniform vec2 uResolution;
uniform float uFocus;
uniform float uDof;
uniform float uMaxCoc;
uniform float uMotion;
uniform float uMaxBlur;
uniform float uRadial;
uniform vec2 uRadialCenter;
varying vec2 vUv;

float cocAt(vec2 uv){
  float d = texture2D(tDepth, uv).r;
  vec4 w = uInvViewProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  float dist = length(w.xyz / w.w - uCamPos);
  float c = dist > uFocus ? uDof * (1.0 - uFocus / dist) : uDof * 0.7 * (uFocus / max(dist, 0.05) - 1.0);
  return min(abs(c), uMaxCoc);
}

void main(){
  vec4 source = texture2D(tColor, vUv);
  float hero = 1.0 - source.a;
  // 完全覆盖的像素直接使用原始 HDR 颜色；轮廓边缘按 MSAA 覆盖率渐变。
  if (hero > 0.98) {
    gl_FragColor = vec4(source.rgb, 1.0);
    return;
  }
  float d0 = texture2D(tDepth, vUv).r;
  vec4 w0 = uInvViewProj * vec4(vUv * 2.0 - 1.0, d0 * 2.0 - 1.0, 1.0);
  vec3 world = w0.xyz / w0.w;
  vec4 pc = uPrevViewProj * vec4(world, 1.0);
  vec2 prevUv = pc.xy / max(pc.w, 1e-4) * 0.5 + 0.5;
  vec2 vel = (vUv - prevUv) * uMotion;
  vel += (vUv - uRadialCenter) * uRadial;
  vec2 velPx = vel * uResolution;
  float vl = length(velPx);
  if (vl > uMaxBlur) velPx *= uMaxBlur / vl;

  float coc = cocAt(vUv);
  if (coc < 0.35 && vl < 0.4) {
    gl_FragColor = vec4(source.rgb, 1.0);
    return;
  }
  float radius = max(coc, 0.35);
  vec3 acc = source.rgb;
  float wsum = 1.0;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / float(TAPS)) * radius;
    float a = fi * 2.39996323;
    vec2 off = vec2(cos(a), sin(a)) * r;
    float t = fract(fi * 0.6180339887) - 0.5;
    vec2 suv = vUv + (off + velPx * t) / uResolution;
    float sc = cocAt(suv);
    float od = length(off);
    float w = smoothstep(od - 1.5, od + 0.5, sc + 0.5);
    vec4 sampleColor = texture2D(tColor, suv);
    w *= smoothstep(0.88, 1.0, sampleColor.a);
    acc += sampleColor.rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(max(mix(acc / wsum, source.rgb, smoothstep(0.0, 0.8, hero)), vec3(0.0)), 1.0);
}
`;

export const FINAL_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tCoverage;
uniform mat4 uAirInvViewProj;
uniform vec3 uAirCam;
uniform vec3 uAirSun;
uniform vec3 uAirColor;
uniform float uAerial;
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uTime;
uniform float uFade;
uniform float uExposure;
uniform float uVignette;
uniform float uGrain;
uniform float uChroma;
uniform float uContrast;
uniform float uSaturation;
uniform float uFlare;
uniform float uSunOn;
uniform vec2 uSunUv;
uniform vec3 uFlareColor;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uRain;
varying vec2 vUv;

float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }

// 每格只取一滴，随机化雨滴的长度、亮度；导数维持细雨丝的抗锯齿。
float rainLayer(vec2 uv, vec2 grid, float speed, float tilt, float seed){
  vec2 p = vec2((uv.x + uv.y * tilt) * grid.x, uv.y * grid.y + uTime * speed);
  vec2 cell = floor(p);
  vec2 f = fract(p);
  float h = hash12(cell + seed);
  float center = mix(0.14, 0.86, hash12(cell + seed * 2.7));
  float edge = max(0.018, fwidth(p.x) * 0.62);
  float line = 1.0 - smoothstep(edge * 0.3, edge * 1.3, abs(f.x - center));
  float tip = 0.12 + 0.33 * hash12(cell + seed * 4.3);
  float tail = smoothstep(tip, tip + 0.13, f.y) * (1.0 - smoothstep(tip + 0.17, 0.91, f.y));
  return line * tail * smoothstep(0.52, 0.96, h);
}

// 薄雾从镜头到场景深度累积，远处山脚与街道更容易分出前后层次。
vec3 aerialPerspective(vec3 light, float hero){
  float depth = texture2D(tDepth, vUv).r;
  if (depth >= 0.999998 || hero > 0.98) return light;
  vec4 h = uAirInvViewProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec3 ray = h.xyz / h.w - uAirCam;
  float distanceToSurface = length(ray);
  if (distanceToSurface < 8.0) return light;
  vec3 dir = ray / distanceToSurface;
  float forwardLight = pow(max(0.0, dot(dir, uAirSun)), 4.0);
  float lowLayer = exp(-max(dir.y, 0.0) * 7.0);
  float depthVeil = smoothstep(12.0, 172.0, distanceToSurface) * (0.26 + lowLayer * 0.74);
  vec3 air = uAirColor * (0.65 + 0.6 * forwardLight);
  return mix(light, air, depthVeil * uAerial * (1.0 - hero));
}

// ACES（Hill 拟合），与 three 的 ACESFilmicToneMapping 同一曲线
vec3 RRTAndODTFit(vec3 v){
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 color){
  const mat3 ACESInputMat = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOutputMat = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

// 太阳是否被遮挡：在太阳的屏幕位置附近采样深度（天空=1）
float sunVisibility(){
  vec2 uv = clamp(uSunUv, 0.0, 1.0);
  vec2 asp = vec2(uResolution.x / uResolution.y, 1.0);
  float vis = 0.0;
  for (int i = 0; i < 12; i++) {
    float fi = float(i) + 0.5;
    float a = fi * 2.39996323;
    float r = sqrt(fi / 12.0) * 0.014;
    vis += step(0.999999, texture2D(tDepth, uv + vec2(cos(a), sin(a)) * r * asp).r);
  }
  return vis / 12.0;
}

vec3 lensFlare(vec2 uv, float vis){
  vec2 asp = vec2(uResolution.x / uResolution.y, 1.0);
  vec2 p = (uv - 0.5) * asp;
  vec2 s = (uSunUv - 0.5) * asp;
  vec2 q = p - s;
  float d = length(q);
  vec3 col = vec3(0.0);
  col += uFlareColor * 0.5 / (1.0 + d * d * 26.0);                 // 柔光晕
  col += uFlareColor * 0.10 * exp(-d * 4.5);                       // 宽晕
  float streak = exp(-abs(q.y) * 70.0) * exp(-abs(q.x) * 1.3);
  col += vec3(0.45, 0.7, 1.0) * streak * 0.5;                      // 变形镜头横向拉丝
  float ang = atan(q.y, q.x);
  float rays = pow(abs(sin(ang * 7.0 + 0.6)), 18.0) + 0.5 * pow(abs(sin(ang * 13.0 + 2.1)), 30.0);
  col += uFlareColor * rays * exp(-d * 5.0) * 0.3;                 // 星芒
  for (int i = 0; i < 6; i++) {                                    // 鬼影
    float fi = float(i);
    float k = 0.35 + fi * 0.33;
    vec2 gp = s - s * k;
    float size = 0.024 + 0.034 * fract(fi * 0.618 + 0.3);
    float gd = length(p - gp);
    float disc = smoothstep(size, size * 0.6, gd);
    float ring = smoothstep(size * 1.05, size, gd) * smoothstep(size * 0.7, size, gd);
    vec3 gc = 0.5 + 0.5 * cos(6.2831 * (fi * 0.17 + vec3(0.0, 0.33, 0.67)));
    col += gc * (disc * 0.018 + ring * 0.014);
  }
  return col * vis * uFlare;
}

void main(){
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  float hero = 1.0 - texture2D(tCoverage, vUv).a;
  vec2 ca = c * r2 * uChroma * 4.0 * (1.0 - smoothstep(0.0, 0.55, hero));
  vec3 col;
  col.r = texture2D(tScene, vUv + ca).r;
  col.g = texture2D(tScene, vUv).g;
  col.b = texture2D(tScene, vUv - ca).b;

  if (uAerial > 0.001) col = aerialPerspective(col, hero);
  if (uFlare * uSunOn > 0.001) col += lensFlare(vUv, sunVisibility() * uSunOn);

  col = aces(col * uExposure);

  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSaturation);
  col = mix(col, col * col * (3.0 - 2.0 * col), uContrast - 1.0);
  col += uShadowTint * (1.0 - smoothstep(0.0, 0.45, l)) + uHighlightTint * smoothstep(0.45, 1.0, l);

  // 远雨由街景深度控制，只有稀疏的近处雨丝掠过主角。
  if (uRain > 0.001) {
    vec2 ruv = vUv * vec2(uResolution.x / uResolution.y, 1.0);
    float depth = texture2D(tDepth, vUv).r;
    float distant = smoothstep(0.982, 0.9985, depth);
    float fine = rainLayer(ruv, vec2(156.0, 29.0), 14.0, 0.20, 1.0);
    float mid = rainLayer(ruv, vec2(83.0, 15.0), 10.0, 0.25, 3.0);
    float near = rainLayer(ruv, vec2(36.0, 7.0), 7.0, 0.31, 7.0);
    float rain = fine * distant * 0.095 + mid * (0.30 + 0.70 * distant) * 0.13 + near * 0.17;
    vec3 rainLight = mix(vec3(0.42, 0.54, 0.68), vec3(0.73, 0.77, 0.82), smoothstep(0.18, 0.63, l));
    col += rainLight * rain * uRain * mix(1.0, 0.35, hero);
  }

  float v = smoothstep(0.92, 0.28, length(c * vec2(1.0, 0.9)));
  col *= mix(1.0, v, uVignette);

  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  col += (hash12(vUv * uResolution + fract(uTime) * 91.7) - 0.5) * uGrain * (1.0 - l * 0.5);
  gl_FragColor = vec4(col * uFade, 1.0);
}
`;
