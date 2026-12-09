// 后期管线：HDR 场景 → 镜头通道（运动模糊/景深）→ 辉光 → 最终合成。
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { QUAD_VERT, LENS_FRAG, FINAL_FRAG } from './shaders.js';

// HDR 场景的 Alpha 通道记录主角覆盖率，由同一遍深度测试与 MSAA 解析。
export function markHeroMaterial(material) {
  const compile = material.onBeforeCompile;
  const programKey = material.customProgramCacheKey();
  const alphaToCoverage = material.alphaToCoverage;
  if (alphaToCoverage) {
    // 羽片的硬件 Alpha 抗锯齿会把 Alpha 为零的像素全部剔除。
    // 先用网格空间的抖动处理纹理边缘，再把输出 Alpha 交给主角遮罩。
    material.alphaToCoverage = false;
    material.alphaHash = true;
  }
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    if (alphaToCoverage) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <alphatest_fragment>', `
          float coverage = diffuseColor.a;
          #ifdef USE_ALPHATEST
            float edge = max(fwidth(coverage), 0.06);
            coverage = smoothstep(alphaTest, alphaTest + edge, coverage);
          #endif
          if (coverage < getAlphaHashThreshold(vPosition)) discard;
        `)
        .replace('#include <alphahash_fragment>', '');
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      '#include <opaque_fragment>\ngl_FragColor.a = 0.0;',
    );
  };
  material.customProgramCacheKey = () => programKey + '|hero-coverage';
}

export class PostPipeline {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.q = quality;

    // 导演可逐帧驱动的参数（由时间线 / 玩法层写入）
    this.params = {
      fade: 0,
      exposure: 1.0,
      focus: 20,
      dof: 0,
      maxCoc: 26,
      motion: 0.6,
      maxBlur: 46,
      radial: 0,
      radialCenter: new THREE.Vector2(0.5, 0.5),
      bloom: 0.4,
      bloomRadius: 0.55,
      bloomThreshold: 0.95,
      bloomClamp: 3.0, // 辉光输入亮度上限：防止单个太阳高光像素被放大成白色光团
      flare: 0,
      flareColor: new THREE.Color(1.0, 0.8, 0.58),
      sunUv: new THREE.Vector2(-10, -10),
      sunOn: 0,
      vignette: 0.34,
      grain: 0.03,
      rain: 0,
      aerial: 0,
      airColor: new THREE.Color(),
      chroma: 0.0012,
      contrast: 1.07,
      saturation: 1.08,
      shadowTint: new THREE.Vector3(-0.004, 0.004, 0.012),
      highlightTint: new THREE.Vector3(0.014, 0.006, -0.01),
    };

    this.lensMaterial = new THREE.ShaderMaterial({
      defines: { TAPS: quality.taps },
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        uInvViewProj: { value: new THREE.Matrix4() },
        uPrevViewProj: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uFocus: { value: 20 },
        uDof: { value: 0 },
        uMaxCoc: { value: 26 },
        uMotion: { value: 0.6 },
        uMaxBlur: { value: 46 },
        uRadial: { value: 0 },
        uRadialCenter: { value: new THREE.Vector2(0.5, 0.5) },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: LENS_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.finalMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null },
        tCoverage: { value: null },
        uAirInvViewProj: { value: new THREE.Matrix4() },
        uAirCam: { value: new THREE.Vector3() },
        uAirSun: { value: new THREE.Vector3(0, 1, 0) },
        uAirColor: { value: new THREE.Color() },
        uAerial: { value: 0 },
        tDepth: { value: null },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uFade: { value: 0 },
        uExposure: { value: 1 },
        uVignette: { value: 0.3 },
        uGrain: { value: 0.03 },
        uChroma: { value: 0.001 },
        uContrast: { value: 1 },
        uSaturation: { value: 1 },
        uFlare: { value: 0 },
        uSunOn: { value: 0 },
        uSunUv: { value: new THREE.Vector2(-10, -10) },
        uFlareColor: { value: new THREE.Color(1, 0.8, 0.58) },
        uShadowTint: { value: new THREE.Vector3() },
        uHighlightTint: { value: new THREE.Vector3() },
        uRain: { value: 0 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: FINAL_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.55, 0.95);
    this.bloom.highPassUniforms.smoothWidth.value = 0.45; // 软阈值，避免闪烁
    // 亮度钳制（firefly clamp）：把超亮像素压到 bloomClamp 以内再进辉光，
    // 否则车漆/镀铬上的太阳镜面高光会被 Bloom 放大成一团白色光斑。
    this.bloom.highPassUniforms.bloomClamp = { value: this.params.bloomClamp };
    this.bloom.materialHighPassFilter.fragmentShader = /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec3 defaultColor;
      uniform float defaultOpacity;
      uniform float luminosityThreshold;
      uniform float smoothWidth;
      uniform float bloomClamp;
      varying vec2 vUv;
      void main() {
        vec4 texel = texture2D( tDiffuse, vUv );
        float v = luminance( texel.xyz );
        float peak = max( texel.r, max( texel.g, texel.b ) );
        vec3 c = texel.rgb * min( 1.0, bloomClamp / max( peak, 1e-4 ) );
        vec4 outputColor = vec4( defaultColor.rgb, defaultOpacity );
        float alpha = smoothstep( luminosityThreshold, luminosityThreshold + smoothWidth, v );
        gl_FragColor = mix( outputColor, vec4( c, texel.a ), alpha );
      }`;
    this.bloom.materialHighPassFilter.needsUpdate = true;

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.lensMaterial);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.viewProj = new THREE.Matrix4();
    this.invViewProj = new THREE.Matrix4();
    this.prevViewProj = new THREE.Matrix4();
    this.hasPrev = false;
    this.size = new THREE.Vector2(1, 1);
    this._sun = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
  }

  setSize(w, h) {
    this.size.set(w, h);
    for (const k of ['rtScene', 'rtLens']) this[k]?.dispose();
    this.rtScene = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: this.q.samples,
      depthTexture: new THREE.DepthTexture(w, h),
    });
    this.rtLens = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    this.bloom.setSize(w, h);
    this.lensMaterial.uniforms.uResolution.value.set(w, h);
    this.finalMaterial.uniforms.uResolution.value.set(w, h);
    this.hasPrev = false;
  }

  /** 记录相机矩阵，供下一帧计算运动向量 */
  updateCamera(camera) {
    if (this.hasPrev) this.prevViewProj.copy(this.viewProj);
    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.invViewProj.copy(this.viewProj).invert();
    if (!this.hasPrev) {
      this.prevViewProj.copy(this.viewProj);
      this.hasPrev = true;
    }
  }

  render(scene, camera, time, dt, { sunDir = null } = {}) {
    const r = this.renderer;
    const p = this.params;
    const resScale = this.size.y / 1080; // 以 1080p 为基准的像素量

    // 1) HDR 场景
    r.shadowMap.needsUpdate = true;
    r.setRenderTarget(this.rtScene);
    r.render(scene, camera);

    // 2) 镜头通道
    const lu = this.lensMaterial.uniforms;
    lu.tColor.value = this.rtScene.texture;
    lu.tDepth.value = this.rtScene.depthTexture;
    lu.uInvViewProj.value.copy(this.invViewProj);
    lu.uPrevViewProj.value.copy(this.prevViewProj);
    lu.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
    lu.uFocus.value = p.focus;
    lu.uDof.value = p.dof * resScale;
    lu.uMaxCoc.value = p.maxCoc * resScale;
    lu.uMotion.value = dt > 0 ? Math.min(1.25, (1 / 50) / dt) * p.motion : 0;
    lu.uMaxBlur.value = p.maxBlur * resScale;
    lu.uRadial.value = p.radial;
    lu.uRadialCenter.value.copy(p.radialCenter);
    this.quad.material = this.lensMaterial;
    r.setRenderTarget(this.rtLens);
    r.render(this.quadScene, this.quadCamera);

    // 3) 辉光（只作用于 HDR 高亮：太阳、海面碎光、金属高光）
    this.bloom.strength = p.bloom;
    this.bloom.radius = p.bloomRadius;
    this.bloom.threshold = p.bloomThreshold;
    this.bloom.highPassUniforms.bloomClamp.value = p.bloomClamp;
    this.bloom.render(r, null, this.rtLens, 0, false);

    // 4) 太阳屏幕位置 + 最终合成
    if (sunDir) {
      this._sun.copy(camera.position).addScaledVector(sunDir, 2000).project(camera);
      p.sunUv.set(this._sun.x * 0.5 + 0.5, this._sun.y * 0.5 + 0.5);
      camera.getWorldDirection(this._fwd);
      p.sunOn = THREE.MathUtils.smoothstep(this._fwd.dot(sunDir), 0.0, 0.3);
    }
    const fu = this.finalMaterial.uniforms;
    fu.tScene.value = this.rtLens.texture;
    fu.tCoverage.value = this.rtScene.texture;
    fu.tDepth.value = this.rtScene.depthTexture;
    fu.uTime.value = time;
    fu.uFade.value = p.fade;
    fu.uExposure.value = p.exposure;
    fu.uVignette.value = p.vignette;
    fu.uGrain.value = p.grain;
    fu.uChroma.value = p.chroma;
    fu.uContrast.value = p.contrast;
    fu.uSaturation.value = p.saturation;
    fu.uFlare.value = p.flare;
    fu.uSunOn.value = p.sunOn;
    fu.uSunUv.value.copy(p.sunUv);
    fu.uFlareColor.value.copy(p.flareColor);
    fu.uShadowTint.value.copy(p.shadowTint);
    fu.uHighlightTint.value.copy(p.highlightTint);
    fu.uRain.value = p.rain;
    fu.uAerial.value = p.aerial;
    fu.uAirColor.value.copy(p.airColor);
    fu.uAirInvViewProj.value.copy(this.invViewProj);
    fu.uAirCam.value.copy(lu.uCamPos.value);
    if (sunDir) fu.uAirSun.value.copy(sunDir);
    this.quad.material = this.finalMaterial;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCamera);
  }
}
