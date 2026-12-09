// 世界装配：天空、海面、地形、公路、远景、灯光与沿路布景。
// 每帧按累计骑行距离采样 Stage 调色板（stages.js），把天色、灯光、雾、路面与后期参数连续插值到当前状态。
import * as THREE from 'three';
import { lerp, smoothstep } from '../core/math.js';
import { createShared } from './shared.js';
import { Sky } from './Sky.js';
import { Sea } from './Sea.js';
import { Backdrop } from './Backdrop.js';
import { buildTerrain } from './Terrain.js';
import { PIZZERIA_X } from './kit/buildings.js';
import { buildRoad } from './Road.js';
import { buildKit } from './kit/index.js';
import { createPalette, samplePalette, HERO_X0 } from './stages.js';
import { INTRO_DURATION } from '../camera/introKeys.js';

export class World {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.shared = createShared();
    this.palette = createPalette();

    this.sky = new Sky(this.shared);
    this.sea = new Sea(this.shared);
    this.backdrop = new Backdrop(this.shared);
    this.terrain = buildTerrain(this.shared);
    this.road = buildRoad(this.shared);
    this.kit = buildKit({ shared: this.shared, quality });
    this.scene.add(this.sky.mesh, this.sea.mesh, this.backdrop.group, this.terrain, this.road, this.kit.group);

    this.scene.fog = new THREE.FogExp2(new THREE.Color().setRGB(0.78, 0.63, 0.53), 0.00055);
    this._environmentSize = quality.environment;
    this._envRT = this.sky.bakeEnvironment(renderer, this._environmentSize);
    this.scene.environment = this._envRT.texture;
    this.scene.environmentIntensity = 0.55;
    this._envKey = 0;
    this._envTimer = 0;
    this._envStreetKey = 0;
    this._entranceKey = '';
    this._seasideSun = new THREE.Vector3(-0.55, 0.48, 0.67).normalize();

    // 主光：太阳 / 月亮（带阴影）；天光；来自镜头一侧的冷色补光
    this.sun = new THREE.DirectionalLight(0xffd9a8, 3.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(quality.shadow, quality.shadow);
    const sc = this.sun.shadow.camera;
    sc.left = -26;
    sc.right = 26;
    sc.top = 26;
    sc.bottom = -26;
    sc.near = 1;
    sc.far = 170;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.020;
    this.sun.shadow.radius = 2.5;
    this._shadowRight = new THREE.Vector3();
    this._shadowUp = new THREE.Vector3();
    this._worldUp = new THREE.Vector3(0, 1, 0);

    this.hemi = new THREE.HemisphereLight(0xa9c8ff, 0xd9b98c, 0.85);
    this.fill = new THREE.DirectionalLight(0xd6e4ff, 0.45);
    this.fill.position.set(0.25, 0.45, 0.86).multiplyScalar(50);
    // 车头灯：只在夜里点亮（始终存在，避免着色器因灯数变化而重新编译）
    this.headlight = new THREE.SpotLight(0xffe0ae, 0, 42, 0.3, 0.92, 1.25);
    this.scene.add(this.sun, this.sun.target, this.hemi, this.fill, this.headlight, this.headlight.target);
  }

  /**
   * @param o.camera      相机
   * @param o.hero        主角（position / travel）
   * @param o.travel      累计骑行距离
   * @param o.flat        平面化进度
   * @param o.time        模拟时间
   * @param o.pop         沙盘元素弹出进度
   * @param o.popB        靠山一侧高景物揭示进度
   * @param o.popOriginX  弹出波纹中心
   */
  update({ camera, hero, travel, flat, time, dt = 0, pop = 0, popB = 0, popOriginX = 0, rideTime = 0 }) {
    const sh = this.shared;
    const pal = samplePalette(HERO_X0 + travel, this.palette);
    // 给骑行段的海岸街面侧顺光，开场环绕仍使用原有的太阳方位。
    const streetLight = smoothstep(INTRO_DURATION - 0.3, INTRO_DURATION + 5.5, rideTime) * (1 - smoothstep(0.38, 1, pal.q));
    pal.sunDir.lerp(this._seasideSun, streetLight).normalize();

    // —— 天空与太阳 ——
    sh.uTime.value = time;
    sh.uCloudOffset.value = (HERO_X0 + travel - hero.x) * 0.001;
    sh.uFlat.value = flat;
    sh.uHeroPos.value.copy(hero.position);
    sh.uSunDir.value.copy(pal.sunDir);
    sh.uSkyZenith.value.copy(pal.zenith);
    sh.uSkyMid.value.copy(pal.mid);
    sh.uSkyHorizon.value.copy(pal.horizon);
    sh.uSunColor.value.copy(pal.sun);
    sh.uHazeColor.value.copy(pal.haze);
    sh.uSunGlow.value = pal.sunDisc;
    sh.uCloud.value = pal.cloud;
    sh.uStars.value = pal.stars;
    sh.uNight.value = pal.night;
    sh.uRain.value = pal.rain;
    sh.uWet.value = pal.wet;
    sh.uForestLight.value = (pal.index === 3 ? 1-pal.blend : 0) + (pal.next === 3 ? pal.blend : 0);
    sh.uZoneTint.value[0].copy(pal.land);
    sh.uZoneTint.value[1].copy(pal.road);
    sh.uZoneTint.value[2].copy(pal.paving);
    sh.uZoneTint.value[3].copy(pal.sand);
    sh.uZoneTint.value[4].copy(pal.seabed);
    this.sky.material.uniforms.uCloudLit.value.copy(pal.cloudLit);
    this.sky.material.uniforms.uCloudShade.value.copy(pal.cloudShade);
    this.sea.material.uniforms.uSeaDeep.value.copy(pal.seaDeep);
    this.sea.material.uniforms.uSeaShallow.value.copy(pal.seaShallow);

    this.sky.update(camera);
    this.sea.update(camera);
    this.backdrop.update({ camera, travel, flat });
    this.kit.update({ time, dt, travel, heroX: hero.x, pop, popB, originX: popOriginX, camera });
    const kit = this.kit.kit;
    const entranceKey = pop >= 0.82 ? String(kit.lap) : '';
    if (entranceKey !== this._entranceKey) {
      const centers = [];
      if (entranceKey) {
        for (let slot = 0; slot < kit.slots; slot++) {
          if (kit.slotSet(slot) === 'seaside') centers.push(kit.slotX0(slot) + PIZZERIA_X);
        }
      }
      this.road.userData.setPizzeriaEntrances(centers);
      this._entranceKey = entranceKey;
    }

    // —— 灯光 ——
    // 阴影覆盖骑手前方，中心对齐到光源平面的像素格，避免树影随相机微动而跳闪。
    const center = this.sun.target.position.copy(hero.position);
    center.x += smoothstep(19.5, 23, rideTime) * 5.6;
    const footprint = 52 / this.sun.shadow.mapSize.x;
    const right = this._shadowRight.crossVectors(this._worldUp, pal.sunDir).normalize();
    const up = this._shadowUp.crossVectors(pal.sunDir, right);
    const side = center.dot(right);
    const vertical = center.dot(up);
    center.addScaledVector(right, Math.round(side / footprint) * footprint - side);
    center.addScaledVector(up, Math.round(vertical / footprint) * footprint - vertical);
    this.sun.position.copy(center).addScaledVector(pal.sunDir, 90);
    this.kit.kit.cullShadows(this.sun);   // buildKit 返回的是包装对象，真正的 StageKit 在 .kit 上
    this.sun.color.copy(pal.sunLight);
    // 平面化：直射光减弱、环境光增强、阴影简化
    this.sun.intensity = lerp(pal.sunIntensity, pal.sunIntensity * 0.68, flat);
    this.sun.shadow.intensity = lerp(1, 0.4, flat);
    this.hemi.color.copy(pal.hemiSky);
    this.hemi.groundColor.copy(pal.hemiGround);
    this.hemi.intensity = lerp(pal.hemiIntensity, pal.hemiIntensity * 1.47, flat);
    this.fill.color.copy(pal.fill);
    this.fill.intensity = pal.fillIntensity;

    // 车头灯：夜里照亮前方路面
    this.headlight.intensity = pal.night * 105;
    this.headlight.position.set(hero.position.x + 0.6, hero.position.y + 0.78, hero.position.z);
    this.headlight.target.position.set(hero.position.x + 24, hero.position.y - 0.3, hero.position.z);

    // —— 雾与路面 ——
    this.scene.fog.color.copy(pal.fog);
    this.scene.fog.density = pal.fogDensity;
    const rm = this.road.userData.materials;
    rm.road.color.copy(pal.road);
    rm.road.roughness = pal.roadRough;
    rm.road.envMapIntensity = pal.roadEnv;
    rm.walk.color.copy(pal.paving);

    // —— 环境反射：调色板变化时重新烘焙（限制频率） ——
    this.scene.environmentIntensity = pal.env;
    this._envTimer -= dt;
    if (this._envTimer <= 0 && (Math.abs(pal.q - this._envKey) > 0.015 || Math.abs(streetLight - this._envStreetKey) > 0.1)) {
      const rt = this.sky.bakeEnvironment(this.renderer, this._environmentSize);
      this.scene.environment = rt.texture;
      this._envRT.dispose();
      this._envRT = rt;
      this._envKey = pal.q;
      this._envStreetKey = streetLight;
      this._envTimer = 0.18;
    }

    this.kit.mats.setNight(pal.night);
    return pal;
  }
}
