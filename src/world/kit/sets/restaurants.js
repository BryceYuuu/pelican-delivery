// 各 Stage 共用的餐厅摆放：每个 240 m 槽位在 REST_X 处各放一家露台餐厅（与取餐区标记对齐）。
// 招牌是一块独立实例化网格（kit/signs.js）：图集列 = 餐厅序号、图集行 = 槽位奇偶，
// 菜品取自 deliveryLayout.shopDish，所以招牌始终显示该店这一槽位实际在出的那道菜。
// 串灯用发光材质（mats.bulb），整体随沙盘弹出（gate: 'pop'）。
// 每种街区的餐厅网格只生成一次，在该街区的各槽位复用。
import { merge, move, oct, surfaceFinish } from '../kitlib.js';
import { terrainHeight } from '../../layout.js';
import { REST_X, FRONT_Z, REST_VARIANTS, restaurantGeometry, facadeSurface } from '../buildings.js';
import { coastalArchitectureMaterial, coastalRestaurantSample, coastalShopVariant } from '../coastalArchitecture.js';
import { createSignMaterial, signGeometry, slotParity, dishSignCell } from '../signs.js';
import { shopDish, FOOD_LABEL } from '../deliveryLayout.js';

const cache = new Map();
let coastalVariants = null;
let signMat = null;
let restaurantMat = null;

/**
 * 餐厅材质：沿用通用墙体的表面质感，再按 aGlow 属性让“夜里发光”的构件
 * （窗内景、壁灯灯罩、招牌灯箱背板）在 uNight 驱动下透出暖光。
 */
function restaurantMaterial(mats, shared) {
  if (restaurantMat) return restaurantMat;
  const m = mats.body.clone();
  m.onBeforeCompile = (shader) => {
    surfaceFinish(shader, true);
    // 叠加共享立面质感：墙面的色差、污渍、返潮、雨痕与剥落露砖。
    // 餐厅几何已在 buildings.js 里按材质打好 aFacade 标签。
    facadeSurface(shader, shared);
    shader.uniforms.uRestaurantNight = shared.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uRestaurantNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vGlow > 0.01) {
          // 窗内景偏暖，招牌灯箱偏橙；白天几乎不发光
          vec3 lampCol = mix(diffuseColor.rgb, vec3(1.0, 0.70, 0.38), 0.6);
          totalEmissiveRadiance += lampCol * vGlow * uRestaurantNight * 2.3;
        }`);
  };
  m.customProgramCacheKey = () => 'restaurant-night-glow';
  restaurantMat = m;
  return m;
}

function restaurantGeometries(set) {
  if (!cache.has(set)) cache.set(set, REST_VARIANTS.map((variant) => restaurantGeometry(variant, set)));
  return cache.get(set);
}

/**
 * @param ctx   { kit, mats }
 * @param set   布景名：'seaside' | 'city' | 'town' | 'forest' | 'valley'
 * @param opts  { gate?: 'pop' | 'popB' | 'none', name?: string }
 */
export function placeRestaurants(ctx, set, opts = {}) {
  const { kit, mats, shared } = ctx;
  const { gate = 'pop', name = set } = opts;
  const geos = [...restaurantGeometries(set)];
  const coastalMaterial = set === 'seaside' ? coastalArchitectureMaterial(shared) : null;
  if (coastalMaterial) {
    coastalVariants ??= REST_VARIANTS.map((v, i) => {
      if (v.id === 'pizza') return coastalRestaurantSample(v, REST_X[i]);
      return coastalShopVariant(v, 4215 + i);
    });
    coastalVariants.forEach((geometry, i) => {
      if (geometry) geos[i] = geometry;
    });
  }
  const items = REST_VARIANTS.map(() => []);
  const signItems = [];
  // 招牌材质全布景共用一份图集：列 = 餐厅序号，行 = 槽位奇偶（菜品由槽位奇偶决定）。
  signMat ??= createSignMaterial(shared, {
    dishOf: (shop, parity) => shopDish(parity, shop),
    labelOf: (food) => FOOD_LABEL[food],
  });
  const bulbItems = [];
  REST_X.forEach((rx, ri) => {
    const vi = ri % REST_VARIANTS.length;
    const v = REST_VARIANTS[vi];
    const g = geos[vi];
    const cz = FRONT_Z - v.d / 2;
    items[vi].push({ x: rx, z: cz });
    if (g.signW) signItems.push({
      x: rx + (g.signX ?? 0), z: cz + g.signZ, y: g.signY, w: g.signW, h: g.signH, shop: ri,
    });
    for (const bl of g.bulbs) bulbItems.push({ x: rx + bl[0], z: cz + bl[2], y: bl[1] });
  });
  REST_VARIANTS.forEach((v, vi) => {
    const material = coastalMaterial && coastalVariants[vi] ? coastalMaterial : restaurantMaterial(mats, shared);
    kit.add(set, geos[vi].geo, material, items[vi], {
      shadow: true,
      receive: true,
      gate,
      name: name + '-restaurant-' + v.id,
    });
  });
  // 海滨立面细部：只画 70 m 以内的店，远处的店不画细节。
  // 两家店合成一条目（细部几何按各自局部 x 合并），逐实例按 viewRange 剔除。
  if (coastalMaterial && coastalVariants) {
    for (const pair of [[0, 1], [2, 3]]) {
      const anchorX = (REST_X[pair[0]] + REST_X[pair[1]]) / 2;
      const anchorCz = FRONT_Z - REST_VARIANTS[pair[0]].d / 2;
      const members = pair.map((vi) => ({
        localX: REST_X[vi],
        cz: FRONT_Z - REST_VARIANTS[vi].d / 2,
        detail: coastalVariants[vi].detail,
      }));
      const geo = (slotX) => {
        const refY = terrainHeight(slotX + anchorX, anchorCz);
        const parts = [];
        for (const m of members) {
          const dy = terrainHeight(slotX + m.localX, m.cz) - refY;
          parts.push(move(m.detail(slotX), m.localX - anchorX, dy, m.cz - anchorCz));
        }
        return merge(parts);
      };
      kit.add(set, geo, coastalMaterial, [{ x: anchorX, z: anchorCz }], {
        gate,
        name: name + '-facade-detail-' + pair[0],
        viewRange: 70,
        shadow: false,
        receive: false,
      });
    }
  }
  // 招牌网格：几何体按槽位克隆（行偏移 = 槽位奇偶），逐实例属性给列偏移。
  kit.add(set, (slotX0) => signGeometry(slotParity(slotX0)), signMat, signItems, {
    gate,
    name: name + '-shop-signs',
    attrs: { aCell: { size: 2, get: (it) => dishSignCell(it.shop) } },
  });
  // 海滨立面没有串灯，条目会是空的，直接不登记，省一次 kit.add
  if (bulbItems.length) {
    kit.add(set, merge([oct(0.062, 0, 0, 0, 0xfff2cf)]), mats.bulb, bulbItems, { gate, name: name + '-string-bulbs' });
  }
}
