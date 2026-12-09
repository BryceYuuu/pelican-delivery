// 沿路布景装配：公共层 + 各 Stage 的布景 + 行人。
//
//   stageKit.js      槽位管理（5 个 240 m 槽位，随回绕自动推进 Stage）
//   sets/common.js   所有 Stage 共有：路灯、夜间光斑、街道家具、订单标记
//   sets/seaside.js  海边公路（Stage 0）
//   sets/city.js     现代城市 / 黄昏 / 霓虹 / 雨天（Stage 1 / 5 / 6 / 7）
//   sets/town.js     欧洲小镇（Stage 2）
//   sets/forest.js   森林公路（Stage 3）
//   sets/valley.js   山谷（Stage 4）
//   people.js        行人（骨骼着色器动画）
import { kitMaterials } from './kitlib.js';
import { StageKit } from './stageKit.js';
import { buildCommon } from './sets/common.js';
import { buildSeaside } from './sets/seaside.js';
import { buildCity } from './sets/city.js';
import { buildTown } from './sets/town.js';
import { buildForest } from './sets/forest.js';
import { buildValley } from './sets/valley.js';
import { buildPeople } from './people.js';

export function buildKit({ shared, quality }) {
  const kit = new StageKit();
  const mats = kitMaterials(shared);
  const ctx = { shared, quality, kit, mats, group: kit.group };

  buildCommon(ctx);
  buildSeaside(ctx);
  buildCity(ctx);
  buildTown(ctx);
  buildForest(ctx);
  buildValley(ctx);
  buildPeople(ctx);

  return {
    group: kit.group,
    mats,
    kit,
    /** @param o { time, dt, travel, heroX, pop, popB, originX, camera } */
    update(o) {
      kit.update(o);
    },
  };
}
