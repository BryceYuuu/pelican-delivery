// 零件熔合：把同一刚体分组内、同一材质的若干网格烘焙局部变换后合并成一个网格。
//
// 主角由 100 多个零件网格组成，每个网格都要进三个通道（主通道 / 阴影通道 / 运动模糊遮罩），
// 熔合后 draw call 明显下降。只能熔合“相对所属分组静止”的网格——分组本身的动画不受影响。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * @param parent    这些网格共同的直接父节点
 * @param meshes    待熔合的网格（已挂在 parent 下）
 * @param material  合并后的材质
 * @param opts      { castShadow, receiveShadow, frustumCulled }
 * @returns 合并后的网格
 */
export function fuse(parent, meshes, material, opts = {}) {
  if (meshes.length < 2) return meshes[0];
  const castShadow = opts.castShadow !== undefined ? opts.castShadow : true;
  const receiveShadow = opts.receiveShadow !== undefined ? opts.receiveShadow : true;
  const frustumCulled = opts.frustumCulled !== undefined ? opts.frustumCulled : true;

  // 只保留所有几何体共有的属性，避免属性集合不一致导致合并失败
  let common = null;
  for (const m of meshes) {
    const names = new Set(Object.keys(m.geometry.attributes));
    common = common ? new Set([...common].filter((n) => names.has(n))) : names;
  }
  let geos = meshes.map((m) => {
    m.updateMatrix();
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrix);
    for (const name of Object.keys(g.attributes)) if (!common.has(name)) g.deleteAttribute(name);
    g.clearGroups();
    return g;
  });
  // 索引 / 非索引必须统一（ExtrudeGeometry 是非索引的，圆柱 / 球是索引的）
  if (geos.some((g) => !g.index)) geos = geos.map((g) => (g.index ? g.toNonIndexed() : g));

  const merged = mergeGeometries(geos, false);
  if (!merged) throw new Error('fuse: 几何体属性不一致，无法合并');

  for (const m of meshes) parent.remove(m);
  const mesh = new THREE.Mesh(merged, material);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.frustumCulled = frustumCulled;
  parent.add(mesh);
  return mesh;
}
