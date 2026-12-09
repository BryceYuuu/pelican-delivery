// 低空积云、薄卷云、大气散射和星月共用一套天气参数。
import * as THREE from 'three';
import { NOISE_GLSL, SKY_GLSL } from './glsl.js';
import { CLOUD_FIELD_GLSL, createCloudField } from './cloudField.js';

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  varying vec3 vDir;
  uniform float uTime, uCloud, uRain, uStars, uNight;
  uniform vec3 uCloudLit, uCloudShade, uViewOrigin;
  ${NOISE_GLSL}
  ${SKY_GLSL}
  ${CLOUD_FIELD_GLSL}

  #ifndef CLOUD_STEPS
    #define CLOUD_STEPS 12
  #endif
  const float BASE_KM = 1.18;
  const float CLOUD_DEPTH = 2.03;

  float cloudDensity(vec3 p, float cut, float depth, vec2 drift) {
    vec2 xz = p.xz + drift;
    float h = (p.y - BASE_KM) / depth;
    float weather = cloudWeather(xz);
    vec2 rotated = mat2(0.89, -0.46, 0.46, 0.89) * xz;
    vec3 volume = vec3(rotated.x * 0.056, p.y * 0.289, rotated.y * 0.079) + vec3(0.61, 0.31, 0.25);
    vec2 field = texture(uCloudField, volume).rg;
    float shape = field.r * 0.71 + weather * 0.29;
    float bottom = smoothstep(0.0, 0.20, h);
    float top = 1.0 - smoothstep(mix(0.34, 0.59, weather), 0.98, h);
    float cloud = shape - cut - ((1.0 - bottom * top) * (0.19 - 0.065 * uRain))
      + (field.g - 0.53) * 0.15;
    return smoothstep(-0.014, 0.145, cloud) * bottom * top;
  }

  float cirrus(vec3 ray, vec3 origin) {
    vec2 location = origin.xz * 0.19 + ray.xz * 5.40;
    vec2 q = vec2(location.x + location.y * 0.72, location.y - location.x * 0.22);
    q = q * vec2(0.91, 1.24) + vec2(11.2, 2.7) - cloudDrift(uTime) * 0.63;
    float warp = vnoise(q * vec2(0.62, 1.04) + 2.7);
    q.y += warp * 0.81 + ray.y * 1.65;
    float fibres = fbm(q * vec2(0.74, 2.20) + warp * 0.7);
    float patches = vnoise(q * vec2(0.48, 0.33));
    return smoothstep(0.52, 0.76, fibres * 0.73 + patches * 0.27)
      * smoothstep(0.045, 0.35, ray.y);
  }

  vec3 starlight(vec3 ray) {
    vec2 uv = vec2(atan(ray.z, ray.x) / 6.2831853 + 0.5, asin(ray.y) / 1.5707963);
    vec2 p = uv * vec2(490.0, 286.0);
    vec2 id = floor(p);
    vec2 center = vec2(hash12(id + 13.0), hash12(id + 61.0)) * 0.66 + 0.17;
    float seed = hash12(id + 24.0);
    float delta = length(fract(p) - center);
    float radius = mix(0.050, 0.110, seed * seed);
    float star = (1.0 - smoothstep(radius * 0.28, radius, delta)) * step(0.963, seed);
    vec3 tint = mix(vec3(0.70, 0.81, 1.0), vec3(1.0, 0.86, 0.71), hash12(id + 2.1));
    return tint * star * (0.27 + 0.62 * hash12(id + 39.0)) * smoothstep(0.04, 0.35, ray.y);
  }

  // 地平线辉光：太阳方位附近的一条暖色带（黎昏时的"地平线火烧"）
  float horizonGlow(vec3 ray) {
    vec2 h = normalize(vec2(ray.x, ray.z) + vec2(1e-5));
    vec2 s2 = normalize(vec2(uSunDir.x, uSunDir.z) + vec2(1e-5));
    float az = max(dot(h, s2), 0.0);
    return pow(az, 2.6) * exp(-max(ray.y, 0.0) * 9.0);
  }

  vec3 celestial(vec3 direction) {
    float alignment = max(dot(direction, uSunDir), 0.0);
    float daylight = 1.0 - smoothstep(0.20, 0.82, uNight);
    float aureole = pow(alignment, 94.0);
    float disc = smoothstep(0.99994, 0.999978, alignment);
    vec3 solar = uSunColor * (disc * 25.0 + pow(alignment, 1120.0) * 1.9 + aureole * 0.24);
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), uSunDir));
    vec3 up = cross(uSunDir, east);
    vec2 moon = vec2(dot(direction, east), dot(direction, up)) / 0.0096;
    float roundDisc = (1.0 - smoothstep(0.94, 1.04, length(moon))) * step(0.0, dot(direction, uSunDir));
    float lit = smoothstep(-0.42, -0.29, moon.x + moon.y * 0.17);
    float maria = vnoise(moon * 2.7 + 9.5) * 0.42 + vnoise(moon * 7.8) * 0.13;
    vec3 lunar = vec3(0.92, 0.94, 1.0) * (0.095 + lit * (1.15 - maria)) * roundDisc;
    return mix(lunar, solar, daylight) * uSunGlow * (1.0 - uRain);
  }

  void main() {
    vec3 ray = normalize(vDir);
    vec3 background = skyGradient(ray);
    float sunFacing = max(dot(ray, uSunDir), 0.0);
    if (ray.y > 0.009) {
      vec3 origin = uViewOrigin;
      vec2 drift = cloudDrift(uTime);
      float daylight = 1.0 - smoothstep(0.30, 0.9, uNight);
      float forward = pow(sunFacing, 7.0);
      float wisps = cirrus(ray, origin) * (1.0 - uRain * 0.86);
      vec3 ice = mix(uCloudLit * 0.72, uCloudLit + uSunColor * 0.28, forward * daylight);
      background = mix(background, ice, wisps * mix(0.18, 0.36, daylight));
      background += starlight(ray) * uStars * (1.0 - wisps * 0.77) * (1.0 - uRain);
      background += celestial(ray);
      // 地平线辉光：只加一点点，避免压过落日本体
      background += uSunColor * horizonGlow(ray) * 0.085 * uSunGlow
        * (1.0 - uNight) * (1.0 - uRain * 0.7);

      float cut = cloudCut(uCloud, uRain);
      float depth = CLOUD_DEPTH * mix(1.0, 0.79, uRain);
      float start = max(0.0, (BASE_KM - origin.y) / ray.y);
      float finish = min(43.0, (BASE_KM + depth - origin.y) / ray.y);
      if (finish > start) {
        float stepSize = (finish - start) / float(CLOUD_STEPS);
        float distance = start + stepSize * (0.42 + 0.16 * vnoise(ray.xz * 46.0 + ray.y * 21.0));
        float transmittance = 1.0;
        vec3 clouds = vec3(0.0);
        vec3 lightDirection = normalize(vec3(uSunDir.x, max(0.15, uSunDir.y), uSunDir.z));
        for (int i = 0; i < CLOUD_STEPS; i++) {
          vec3 p = origin + ray * distance;
          float density = cloudDensity(p, cut, depth, drift);
          if (density > 0.008) {
            float towardSun = cloudDensity(p + lightDirection * 0.41, cut, depth, drift);
            float aboveSun = cloudDensity(p + lightDirection * 1.18, cut, depth, drift);
            float light = exp(-3.4 * (towardSun * 0.64 + aboveSun * 0.36 + density * 0.11));
            float height = clamp((p.y - BASE_KM) / depth, 0.0, 1.0);
            float bounce = mix(0.21, 0.49, height);
            vec3 shade = uCloudShade * (0.62 + bounce * 0.54);
            vec3 lit = uCloudLit * mix(0.67, 1.12, light)
              + uSunColor * forward * (0.18 + light * 0.28) * uSunGlow * daylight;
            vec3 cloudColor = mix(shade, lit, (bounce + light * (1.0 - bounce)) * mix(1.0, 0.52, uRain));
            float extinction = 1.0 - exp(-density * stepSize * mix(2.8, 3.9, uRain));
            float haze = 1.0 - exp(-distance * mix(0.035, 0.054, uRain));
            clouds += mix(cloudColor, skyGradient(ray), haze * 0.78) * transmittance * extinction;
            transmittance *= 1.0 - extinction;
            if (transmittance < 0.022) break;
          }
          distance += stepSize;
        }
        // 低太阳时云底被从下方点亮：地平线附近的云会带上暖色
        float lowSun = 1.0 - smoothstep(0.02, 0.34, max(uSunDir.y, 0.0));
        float underLit = lowSun * exp(-max(ray.y, 0.0) * 7.5)
          * pow(max(sunFacing, 0.0), 1.5) * daylight;
        clouds += uSunColor * underLit * 0.20 * uSunGlow;
        vec3 layer = clouds + background * transmittance;
        background = mix(background, layer, smoothstep(0.028, 0.135, ray.y));
      }
      // 雨夜：低空水汽散射城市的泛光，雨云底仍保留层次。
      float townGlow = exp(-max(0.0, ray.y) * 18.0) * uRain;
      background += vec3(0.020, 0.021, 0.024) * townGlow;
    }
    gl_FragColor = vec4(background, 1.0);
  }
`;

export class Sky {
  constructor(shared) {
    shared.uCloudField.value = createCloudField();
    this.material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uTime: shared.uTime,
        uSunDir: shared.uSunDir,
        uSkyZenith: shared.uSkyZenith,
        uSkyMid: shared.uSkyMid,
        uSkyHorizon: shared.uSkyHorizon,
        uSunColor: shared.uSunColor,
        uHazeColor: shared.uHazeColor,
        uSunGlow: shared.uSunGlow,
        uCloud: shared.uCloud,
        uRain: shared.uRain,
        uStars: shared.uStars,
        uNight: shared.uNight,
        uCloudField: shared.uCloudField,
        uCloudOffset: shared.uCloudOffset,
        uViewOrigin: { value: new THREE.Vector3() },
        uCloudLit: { value: new THREE.Color().setRGB(1.3, 1.06, 0.84) },
        uCloudShade: { value: new THREE.Color().setRGB(0.46, 0.43, 0.56) },
      },
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), this.material);
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
  }

  bakeEnvironment(renderer, size = 256) {
    if (!this.environmentScene) {
      this.environmentScene = new THREE.Scene();
      // 环境图会被卷积成粗糙度贴图，低频反射不需要与主画面相同的采样步数。
      const diffuseSky = this.material.clone();
      diffuseSky.uniforms = this.material.uniforms;
      diffuseSky.defines.CLOUD_STEPS = 5;
      this.environmentScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), diffuseSky));
      this.environmentGenerator = new THREE.PMREMGenerator(renderer);
    }
    return this.environmentGenerator.fromScene(this.environmentScene, 0.02, 0.1, 500, { size });
  }

  update(camera) {
    this.mesh.position.copy(camera.position);
    const { uCloudOffset, uViewOrigin } = this.material.uniforms;
    uViewOrigin.value.copy(camera.position).multiplyScalar(0.001);
    uViewOrigin.value.x += uCloudOffset.value;
  }
}
