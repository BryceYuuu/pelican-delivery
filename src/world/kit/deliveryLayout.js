// 外卖玩法的共享布局：每个 240 m 槽位里的取餐点（餐厅）与送餐点（客人）。
// 布景（people.js）与玩法（src/game/DeliveryGame.js）都从这里取数，保证客人站位与判定位置完全对齐。
import { REST_X } from './buildings.js';
import { RIDE_MIN_X, PERIOD, ROAD_HALF } from '../layout.js';

// Two painted kerbside squares. Their inside edges also define when the
// rider is close enough to reach the shop or the waiting customer.
export const ZONE_WIDTH = 1.68;
export const ZONE_LENGTH = ZONE_WIDTH;
export const LANE_OUTER = ROAD_HALF - 0.07;
export const LANE_INNER = LANE_OUTER - ZONE_WIDTH;
export const DELIVERY_Z = LANE_OUTER - ZONE_WIDTH / 2;
export const PICKUP_Z = -DELIVERY_Z;
export const PICKUP_LANE_MAX = -LANE_INNER;
export const DELIVER_LANE_MIN = LANE_INNER;
/** 客人站在靠山侧人行道上（送达区的外侧） */
export const CUSTOMER_Z = 5.9;
/** 客人相对送达区中心的 x 偏移 */
export const CUSTOMER_DX = 0.5;

/** 食物种类，顺序与 REST_VARIANTS 一一对应（burger / pizza / ramen / cafe） */
const menus = [['burger','taco'],['pizza','flatbread'],['ramen','dumplings'],['coffee','gelato']];
export const FOODS = menus.flat();
export const FOOD_LABEL = { burger:'炭烤芝士堡', taco:'青柠塔可', pizza:'柴窑披萨', flatbread:'橄榄佛卡夏',
  ramen:'溏心蛋拉面', dumplings:'鲜虾蒸饺', coffee:'海盐拿铁', gelato:'莓果双球冰淇淋' };
export function shopDish(slot, shop) {
  return menus[shop][((slot+Math.floor(shop/2))%2+2)%2];
}

/** 每个槽位里的客人位置（槽位内 x）：相邻事件至少隔 16 m，留出换道时间 */
export const CUSTOMER_X = [10, 78, 110, 150, 210];

/** 第 i 位客人需要的食物：0 号客人要上一槽位最后一家餐厅的餐，其余取前面最近的一家 */
export function customerDish(slot, index) {
  return index === 0 ? shopDish(slot-1,3) : shopDish(slot,index-1);
}

/** 槽位 j（从 1 起）的展开起点：j = 1 覆盖 [-160, 80) */
export const slotBase = (j) => RIDE_MIN_X + PERIOD * (j - 1);
/** 展开世界 x → 槽位序号 */
export const slotOfAbsX = (u) => Math.floor((u - RIDE_MIN_X) / PERIOD) + 1;

/** 槽位内所有事件（取餐 + 送餐）的 x：障碍物要让开这些位置 */
export const EVENT_OFFSETS = [...REST_X, ...CUSTOMER_X];
