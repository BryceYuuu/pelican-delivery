// 公路、两侧步道、海堤与靠山矮墙。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MARKET_SIGNS } from './kit/nightMarket.js';
import { SLOT_X0, PERIOD } from './layout.js';
import { extrudeAlongX } from './geometry.js';
import { ROAD_HALF, SIDEWALK_TOP, LAND_EDGE, WALL_Z, WORLD_X0, WORLD_X1, PIZZERIA_ENTRY_HALF, groundRise } from './layout.js';
import { NOISE_GLSL } from './glsl.js';
import { CLOUD_FIELD_GLSL } from './cloudField.js';
import { asphaltTextures, paverTextures, stoneTextures } from './textures.js';

export function buildRoad(shared) {
  const group = new THREE.Group();
  group.name = 'road';

  // 沥青路面（车道线画在贴图里）
  const asphalt = asphaltTextures();
  asphalt.map.repeat.set(1 / 10, 1 / (ROAD_HALF * 2));
  asphalt.roughnessMap.repeat.copy(asphalt.map.repeat);
  asphalt.normalMap.repeat.copy(asphalt.map.repeat);
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphalt.map,
    roughnessMap: asphalt.roughnessMap,
    normalMap: asphalt.normalMap,
    normalScale: new THREE.Vector2(0.12, 0.12),
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.45,
  });
  // 积水、雨圈和暖色路灯反光直接画在沥青材质里，坡顶回绕后仍保持同一相位。
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlat = shared.uFlat;
    shader.uniforms.uWet = shared.uWet;
    shader.uniforms.uRain = shared.uRain;
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uCloudField = shared.uCloudField;
    shader.uniforms.uCloudOffset = shared.uCloudOffset;
    shader.uniforms.uCloud = shared.uCloud;
    shader.uniforms.uNight = shared.uNight;
    shader.uniforms.uRoadSunDir = shared.uSunDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoadPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadPosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vRoadPosition;
        uniform float uFlat, uWet, uRain, uTime, uCloud, uNight;
        uniform vec3 uRoadSunDir;
        ${CLOUD_FIELD_GLSL}
        ${NOISE_GLSL}
        vec3 marketReflection(vec2 hit) {
          float bx=mod(hit.x-(${SLOT_X0.toFixed(1)}),${PERIOD.toFixed(1)});
          vec3 light=vec3(0.0);
          ${MARKET_SIGNS.map(([x,z,h,id])=>{
            const tint=['0.08,0.86,0.77','1.0,0.11,0.42','0.35,0.38,1.0','1.0,0.48,0.12'][id];
            return `{float dx=abs(mod(bx-${x.toFixed(1)}+120.0,240.0)-120.0);
              vec2 d=vec2(dx*.34,(hit.y-(${z.toFixed(2)}))*.44);
              light+=vec3(${tint})/(1.0+dot(d,d)*dot(d,d));}`;
          }).join('\n')}
          return light;
        }
        float roadNoise(vec2 p, float period) {
          vec2 cell = floor(p);
          vec2 f = fract(p);
          vec2 mixBy = f * f * (3.0 - 2.0 * f);
          float x0 = mod(cell.x, period);
          float x1 = mod(cell.x + 1.0, period);
          float a = mix(hash12(vec2(x0, cell.y)), hash12(vec2(x1, cell.y)), mixBy.x);
          float b = mix(hash12(vec2(x0, cell.y + 1.0)), hash12(vec2(x1, cell.y + 1.0)), mixBy.x);
          return mix(a, b, mixBy.y);
        }
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float rl = dot(diffuseColor.rgb, vec3(0.3333));
        float lineMask = smoothstep(0.42, 0.7, rl);
        vec3 flatRoad = vec3(0.2, 0.21, 0.235);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(flatRoad, diffuseColor.rgb, lineMask), uFlat * 0.75);
        vec2 roadXZ = vec2(mod(vRoadPosition.x + 160.0, 480.0), vRoadPosition.z);
        float wet = 0.0;
        float puddle = 0.0;
        if (uWet > 0.001) {
          float edge = smoothstep(1.05, 4.45, abs(roadXZ.y));
          float field = roadNoise(roadXZ * vec2(0.375, 1.35), 180.0) * 0.75
                      + roadNoise(roadXZ * vec2(0.9, 2.9), 432.0) * 0.25;
          wet = uWet * (1.0 - uFlat);
          puddle = smoothstep(0.46, 0.69, field + edge * 0.13) * wet;
          diffuseColor.rgb *= 1.0 - (0.18 * wet + 0.19 * puddle) * (1.0 - lineMask * 0.72);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.095 + roughnessFactor * 0.2, puddle * 0.92);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // 使用与上空云层相同的天气场，沿日光方向投影缓慢移动的云影。
        vec2 projected = vRoadPosition.xz * 0.001 + vec2(uCloudOffset, 0.0)
          + uRoadSunDir.xz * (1.95 / max(uRoadSunDir.y, 0.24)) + cloudDrift(uTime);
        float screenCloud = cloudWeather(projected);
        float shadow = smoothstep(0.52, 0.69, screenCloud + uCloud * 0.07);
        float transmission = 1.0 - shadow * 0.40 * (1.0 - uNight) * (1.0 - uRain) * (1.0 - uFlat);
        reflectedLight.directDiffuse *= transmission;
        reflectedLight.directSpecular *= transmission;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (wet > 0.001) {
          vec2 view = cameraPosition.xz - vRoadPosition.xz;
          float grazing = smoothstep(2.0, 24.0, length(view));
          float rainRing = 0.0;
          if (uRain > 0.001 && puddle > 0.05) {
            vec2 cell = floor(roadXZ * 3.5);
            vec2 center = vec2(hash12(cell + 13.0), hash12(cell - 8.0)) * 0.38 + 0.31;
            float age = fract(uTime * 1.45 + hash12(cell));
            float radius = length(fract(roadXZ * 3.5) - center);
            rainRing = (1.0 - smoothstep(0.018, 0.045, abs(radius - age * 0.29))) * (1.0 - age) * step(0.57, hash12(cell + 31.0));
          }
          // 24 米一盏路灯。粗糙沥青把暖色高光打散成长短不一的碎片。
          float lampX = abs(mod(vRoadPosition.x + 22.0, 24.0) - 12.0);
          float lampZ = abs(abs(roadXZ.y) - 3.3);
          float glint = exp(-lampX * lampX * 0.043 - lampZ * lampZ * 3.8);
          float broken = roadNoise(roadXZ * vec2(6.0, 17.0), 2880.0);
          totalEmissiveRadiance += vec3(0.55, 0.29, 0.13) * glint * (puddle + wet * 0.25)
            * (0.36 + broken * 0.64) * grazing * 0.7;
          totalEmissiveRadiance += vec3(0.063, 0.088, 0.12) * rainRing * puddle * uRain * (1.0 - grazing);

          if (uNight > 0.05) {
            vec3 sight=vec3(vRoadPosition.x-cameraPosition.x,0.,vRoadPosition.z-cameraPosition.z);
            float height=max(cameraPosition.y-vRoadPosition.y,.9);
            vec2 hit=vRoadPosition.xz+sight.xz*6.6/height;
            hit.x+=(broken-.5)*2.5;
            float grain=roadNoise(roadXZ*vec2(2.8,14.),1344.);
            totalEmissiveRadiance+=marketReflection(hit)*(.22+.78*puddle)*wet*uNight*
              (.35+.65*grain)*(.48+.65*grazing)*(1.-.68*lineMask);

          }
        }`);
  };
  roadMat.customProgramCacheKey = () => 'road-cloud-and-rain';
  const road = new THREE.Mesh(
    extrudeAlongX([[-ROAD_HALF, 0.02], [ROAD_HALF, 0.02]], WORLD_X0, WORLD_X1, 4),
    roadMat,
  );
  road.receiveShadow = true;
  group.add(road);

  // 步道
  const paver = paverTextures();
  paver.map.repeat.set(0.5, 0.5);
  const walkMat = new THREE.MeshStandardMaterial({ map: paver.map, roughness: 0.9 });
  const top = SIDEWALK_TOP;
  const landWalk = new THREE.Mesh(
    extrudeAlongX([[ROAD_HALF, -0.02], [ROAD_HALF, top], [LAND_EDGE - 0.2, top]], WORLD_X0, WORLD_X1, 4, { uvLen: 2 }),
    walkMat,
  );
  const seaWalk = new THREE.Mesh(
    extrudeAlongX([[WALL_Z, top], [-ROAD_HALF, top], [-ROAD_HALF, -0.02]], WORLD_X0, WORLD_X1, 4, { uvLen: 2 }),
    walkMat,
  );
  landWalk.receiveShadow = seaWalk.receiveShadow = true;
  group.add(landWalk, seaWalk);

  // 石砌海堤与靠山矮墙
  const stone = stoneTextures();
  stone.map.repeat.set(0.9, 0.9);
  const stoneMat = new THREE.MeshStandardMaterial({ map: stone.map, roughness: 0.88, color: new THREE.Color(1.22, 1.16, 1.08) });
  const wz = WALL_Z;
  const seawallProfile = [
    [wz - 0.4, 0.08], [wz - 0.4, 0.9], [wz - 0.46, 0.9], [wz - 0.46, 0.98],
    [wz + 0.06, 0.98], [wz + 0.06, 0.9], [wz, 0.9], [wz, top],
  ];
  const seawall = new THREE.Mesh(buildSeawall(seawallProfile, []), stoneMat);
  // 只有当前海边槽位的披萨店入口露出，世界回绕后按新的槽位重算。
  group.userData.setPizzeriaEntrances = (centers) => {
    const geometry = buildSeawall(seawallProfile, centers);
    seawall.geometry.dispose();
    seawall.geometry = geometry;
  };
  const lz = LAND_EDGE - 0.2;
  const lowWall = new THREE.Mesh(
    extrudeAlongX(
      [
        [lz, top],
        [lz, 0.26],
        [lz - 0.03, 0.26],
        [lz - 0.03, 0.32],
        [lz + 0.37, 0.32],
        [lz + 0.37, 0.26],
        [lz + 0.34, 0.26],
        [lz + 0.34, 0.0],
      ],
      WORLD_X0,
      WORLD_X1,
      4,
      { uvLen: 2 },
    ),
    stoneMat,
  );
  seawall.castShadow = seawall.receiveShadow = true;
  lowWall.castShadow = lowWall.receiveShadow = true;
  group.add(seawall, lowWall);

  // 材质暴露给 World：Stage 调色板逐帧写入路面色调、粗糙度（雨夜湿滑）与环境反射强度
  group.userData.materials = { road: roadMat, walk: walkMat, stone: stoneMat };
  return group;
}

// 入口段实际切开海堤，补上端面。每次槽位或开场状态改变时才重建。
function buildSeawall(profile, centers) {
  const sections = [];
  let start = WORLD_X0;
  for (const center of centers) {
    const left = center - PIZZERIA_ENTRY_HALF;
    const right = center + PIZZERIA_ENTRY_HALF;
    sections.push(extrudeAlongX(profile, start, left, 4, { uvLen: 2 }));
    sections.push(seawallEnd(profile, left, 1), seawallEnd(profile, right, -1));
    start = right;
  }
  sections.push(extrudeAlongX(profile, start, WORLD_X1, 4, { uvLen: 2 }));
  if (sections.length === 1) return sections[0];
  const merged = mergeGeometries(sections);
  for (const section of sections) section.dispose();
  return merged;
}

function seawallEnd(profile, x, direction) {
  const shape = profile.map(([z, y]) => new THREE.Vector2(z, y));
  const triangles = THREE.ShapeUtils.triangulateShape(shape, []);
  const position = [];
  const uv = [];
  const normal = [];
  const height = groundRise(x);
  for (const [z, y] of profile) {
    position.push(x, height + y, z);
    uv.push(y * 0.5, z * 0.5);
    normal.push(direction, 0, 0);
  }
  const index = [];
  for (const [a, b, c] of triangles) {
    const ab = shape[b].clone().sub(shape[a]);
    const ac = shape[c].clone().sub(shape[a]);
    const positive = ab.cross(ac) < 0;
    index.push(a, positive === (direction > 0) ? b : c, positive === (direction > 0) ? c : b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  return geo;
}
