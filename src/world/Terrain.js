// 地形：靠山一侧的丘陵、海滨平台、沙滩与海床。顶点色分区，片元里叠一层世界空间噪声。
// 每个顶点带一个分区编号（aZone），Stage 调色板通过 uZoneTint 逐区染色（森林更绿、山谷偏金、城市更灰）。
import * as THREE from 'three';
import { fbm2, smoothstep } from '../core/math.js';
import { terrainHeight, shorelineZ, WORLD_X0, WORLD_X1, LAND_EDGE, WALL_Z, TERRACE_Z } from './layout.js';
import { NOISE_GLSL } from './glsl.js';

const C = (hex) => new THREE.Color(hex);
const COL = {
  grassA: C(0x8b9a63),
  grassB: C(0xcbb87c),
  grassDark: C(0x63794f),
  dry: C(0xb7a56c),
  rock: C(0xa59b8a),
  sand: C(0xecd9a8),
  wetSand: C(0xc9b58b),
  seabed: C(0x9dc4ab),
  paving: C(0xd9cdb6),
  corridor: C(0x7b766d),
};

export const ZONE = { land: 0, corridor: 1, paving: 2, sand: 3, seabed: 4 };

export function buildTerrain(shared) {
  const xs = [];
  for (let x = WORLD_X0; x <= WORLD_X1; x += 4) xs.push(x);
  const zs = [];
  for (let z = -150; z < -60; z += 10) zs.push(z);
  for (let z = -60; z < -16; z += 2.5) zs.push(z);
  for (let z = -16; z <= 16.01; z += 1.6) zs.push(z);
  for (let z = 19.5; z <= 84; z += 3.5) zs.push(z);
  for (let z = 94; z <= 274; z += 10) zs.push(z);
  const nx = xs.length;
  const nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const zone = new Float32Array(nx * nz);
  const tmp = new THREE.Color();

  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      const x = xs[ix];
      const z = zs[iz];
      const y = terrainHeight(x, z);
      const o = ix * nz + iz;
      pos[o * 3] = x;
      pos[o * 3 + 1] = y;
      pos[o * 3 + 2] = z;
      zone[o] = terrainColor(x, z, y, tmp);
      col[o * 3] = tmp.r;
      col[o * 3 + 1] = tmp.g;
      col[o * 3 + 2] = tmp.b;
    }
  }
  const idx = [];
  for (let ix = 0; ix < nx - 1; ix++) {
    for (let iz = 0; iz < nz - 1; iz++) {
      const a = ix * nz + iz;
      const b = (ix + 1) * nz + iz;
      const c = ix * nz + iz + 1;
      const d = (ix + 1) * nz + iz + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aZone', new THREE.BufferAttribute(zone, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uForestLight = shared.uForestLight;
    shader.uniforms.uFlat = shared.uFlat;
    shader.uniforms.uZoneTint = shared.uZoneTint;
    shader.uniforms.uWet = shared.uWet;
    shader.uniforms.uTime = shared.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aZone;\nvarying vec3 vWPos;\nvarying vec3 vWNormal;\nvarying float vZone;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n vWNormal = normalize(mat3(modelMatrix) * normal);\n vZone = aZone;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNormal;\nvarying float vZone;\nuniform float uFlat, uForestLight, uWet, uTime;\nuniform vec3 uZoneTint[5];\n' + NOISE_GLSL)
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'diffuseColor.rgb *= uZoneTint[int(vZone + 0.5)];',
          'float td = length(vViewPosition);',
          'float midFade = 1.0 - smoothstep(40.0, 140.0, td);',
          'float fineFade = 1.0 - smoothstep(18.0, 70.0, td);',
          'float tn = vnoise(vWPos.xz * 1.7) * 0.5 + (vnoise(vWPos.xz * 7.0) * 0.3 + vnoise(vWPos.xz * 23.0) * 0.2) * midFade * (0.4 + 0.6 * fineFade);',
          'float detail = 0.8 + 0.24 * tn + 0.14 * vnoise(vWPos.xz * 0.21);',
          'diffuseColor.rgb *= mix(detail, 1.0, uFlat * 0.65);',
          // —— 远坡的地表变化：大尺度草色斑块 + 陡坡露岩 + 水平层理 ——
          // 这些是低频细节，不会随距离淡出，远处山坡不再是一块平滑的塑料绿
          'float keep = 1.0 - uFlat * 0.65;',
          'float macroA = vnoise(vWPos.xz * 0.045 + 7.3);',
          'float macroB = vnoise(vWPos.xz * 0.0125 + 2.1);',
          'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 1.04, 0.74), smoothstep(0.5, 0.74, macroA) * 0.55 * keep);',
          'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.76, 0.94, 0.8), smoothstep(0.52, 0.8, macroB) * 0.5 * keep);',
          'float slope = 1.0 - normalize(vWNormal).y;',
          // 荒草色带向坡脚聚拢，让空旷的中景有层次；边界用噪声扰动，避免变成一条笔直的横带。
          'float mz = vWPos.z + (macroA - 0.5) * 16.0;',
          'float meadow = smoothstep(7.0, 16.0, mz) * (1.0 - smoothstep(42.0, 86.0, mz + (macroB - 0.5) * 22.0));',
          'vec2 foldUv = vWPos.xz;',
          'float ribbons = vnoise(foldUv * vec2(0.20, 0.47) + vec2(0.0, macroA * 2.8));',
          'float grassLine = smoothstep(0.63, 0.83, ribbons) * meadow * keep;',
          'diffuseColor.rgb *= mix(vec3(1.0), vec3(1.21, 1.12, 0.79), grassLine * 0.63);',
          // 岩层：原来的层理每 0.9 m 一道，斜视角下会变成细条纹和摩尔纹。
          // 现在是 6 m 一道的低频层理 + 噪声扭曲，并随距离淡出；露岩边界交给坡度和成片的斑块。
          'float strataFade = 1.0 - smoothstep(90.0, 260.0, td);',
          'float strata = vnoise(vec2(vWPos.y * 0.17 + vnoise(vWPos.xz * 0.05) * 3.0, vWPos.x * 0.02));',
          'float rockPatch = vnoise(vWPos.xz * 0.11 + 4.7);',
          'float rockMask = smoothstep(0.14, 0.3, slope + (strata - 0.5) * 0.08 * strataFade + (rockPatch - 0.5) * 0.10) * smoothstep(8.0, 18.0, vWPos.y) * keep;',
          'vec3 zoneTint = uZoneTint[int(vZone + 0.5)];',
          'vec3 rockCol = vec3(0.56, 0.53, 0.49) * mix(vec3(1.0), zoneTint, 0.3) * (0.82 + 0.34 * vnoise(vWPos.xz * 1.9));',
          'diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, rockMask * 0.8);',
          'float foothill = smoothstep(43.0, 125.0, vWPos.z) * keep;',
          'float copse = smoothstep(0.45, 0.72, 0.62 * macroB + 0.38 * vnoise(vWPos.xz * 0.087 + 14.0));',
          'float woodland = foothill * copse * (1.0 - rockMask * 0.8);',
          'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.065, 0.123, 0.073) * (0.79 + macroA * 0.38), woodland * 0.74);',
          'float bareSlope = foothill * rockMask * smoothstep(0.29, 0.73, macroB);',
          'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.35, 0.305, 0.238) * (0.78 + strata * 0.35), bareSlope * 0.65);',
          // Only the unpaved banks acquire a humus and needle bed.
          // —— 沙滩：波痕、斑驳，以及随浪进退的湿沙反光带 ——
          'float pelSand = 1.0 - step(0.5, abs(vZone - 3.0));',
          'float pelAboveSea = vWPos.y + 1.3;',
          'float pelSwash = 0.5 + 0.5 * sin(uTime * 0.55 + vWPos.x * 0.011);',
          'float sandRipple = 0.5 + 0.5 * sin(vWPos.z * 6.8 + vnoise(vWPos.xz * 0.24) * 11.0 + vnoise(vWPos.xz * 0.85) * 2.4);',
          'float sandMottle = vnoise(vWPos.xz * vec2(0.07, 0.21)) * 0.6 + vnoise(vWPos.xz * vec2(0.31, 0.08)) * 0.4;',
          'diffuseColor.rgb *= mix(1.0, 0.88 + 0.16 * sandRipple + 0.28 * sandMottle, pelSand * 0.9 * keep);',
          // 湿沙：越靠近水线越湿越暗，浪能爬到的高度随时间进退
          'float pelWet = smoothstep(0.25 + pelSwash * 0.35, -0.04, pelAboveSea) * pelSand;',
          'pelWet = max(pelWet, uWet * pelSand * smoothstep(2.0, 0.05, pelAboveSea));',
          'diffuseColor.rgb *= mix(1.0, 0.56, clamp(pelWet, 0.0, 1.0));',
          `if (uForestLight > 0.001) {
            float bank = max(smoothstep(6.9, 8.5, vWPos.z), smoothstep(14., 17., -vWPos.z));
            bank *= 1. - smoothstep(24., 29., -vWPos.z);
            float groundCover = smoothstep(.22, .69, tn + .26 * macroB);
            vec3 soil = mix(vec3(.075, .048, .030), vec3(.132, .151, .075), groundCover);
            diffuseColor.rgb = mix(diffuseColor.rgb, soil * (.73 + .56 * tn),
              bank * uForestLight * (1. - smoothstep(27., 49., abs(vWPos.z))) * .89);
          }`,
        ].join('\n'),
      )
      // 湿沙的镜面反射：水面反光带不再是平涂
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.13, clamp(pelWet, 0.0, 1.0));');
  };
  mat.customProgramCacheKey = () => 'terrain-detail';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  // The grid is indexed in longitudinal strips. Submit only the contiguous
  // stretch intersecting the actual camera, retaining boundary vertices/normals.
  const sections=[];
  const stripIndices=(nz-1)*6, totalIndices=geo.index.count;
  const vertex=new THREE.Vector3();
  for(let start=0;start<nx-1;start+=20){
    const end=Math.min(start+20,nx-1),bounds=new THREE.Box3();
    for(let i=start*nz;i<(end+1)*nz;i++)bounds.expandByPoint(vertex.fromBufferAttribute(geo.attributes.position,i));
    sections.push({start:start*stripIndices,end:end*stripIndices,bounds});
  }
  const frustum=new THREE.Frustum(),clip=new THREE.Matrix4();
  mesh.onBeforeRender=(_renderer,_scene,camera)=>{
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    frustum.setFromProjectionMatrix(clip);
    let first=totalIndices,last=0;
    for(const section of sections)if(frustum.intersectsBox(section.bounds)){
      first=Math.min(first,section.start);last=section.end;
    }
    geo.setDrawRange(first,Math.max(0,last-first));
  };
  return mesh;
}

/** 顶点色 + 分区编号 */
function terrainColor(x, z, y, out) {
  if (z >= LAND_EDGE) {
    const d = z - LAND_EDGE;
    const n = fbm2(x / 40, z / 40, 3, 12);
    out.copy(COL.grassA).lerp(COL.grassB, smoothstep(-0.35, 0.45, n));
    const m = fbm2(x / 96 + 3.1, z / 96, 3, 5);
    out.lerp(COL.dry, smoothstep(0.02, 0.45, m) * 0.6);
    out.lerp(COL.grassDark, smoothstep(14, 2, y) * 0.55);
    const e = 1.5;
    const slope =
      Math.hypot(terrainHeight(x + e, z) - terrainHeight(x - e, z), terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
    out.lerp(COL.rock, smoothstep(0.5, 0.95, slope));
    out.lerp(COL.grassB, smoothstep(3, 0, d) * 0.5);
    return ZONE.land;
  }
  if (z >= WALL_Z) {
    out.copy(COL.corridor);
    return ZONE.corridor;
  }
  if (z >= TERRACE_Z) {
    out.copy(COL.paving);
    return ZONE.paving;
  }
  const s = shorelineZ(x);
  const t = (TERRACE_Z - z) / Math.max(1, TERRACE_Z - s);
  if (t <= 1) {
    out.copy(COL.sand).lerp(COL.wetSand, smoothstep(0.72, 1.0, t));
    return ZONE.sand;
  }
  const depth = -1.3 - y;
  out.copy(COL.wetSand).lerp(COL.seabed, smoothstep(0.0, 1.6, depth));
  out.lerp(COL.seabed, smoothstep(1.6, 6, depth) * 0.5);
  return ZONE.seabed;
}
