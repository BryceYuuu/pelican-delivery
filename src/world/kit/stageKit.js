// 沿路布景的“槽位”管理：把整条路切成 5 个 240 m 的槽位，每个槽位承载一个 Stage 的布景。
//
//   槽位 i  →  世界 x ∈ [SLOT_X0 + 240i, SLOT_X0 + 240(i+1))   （固定不变）
//   展开槽位 j = i + 2 * lap（lap = 鹈鹕绕世界回绕的次数）
//   槽位承载的 Stage = stageOfSlot(j)，随着回绕自动向前推进两个 Stage
//
// 回绕发生在坡顶（x = 320 → -160），此时镜头在第一人称下朝前看，坡顶在身后，
// 而回绕前后前方两个槽位的 Stage 类型完全一致，所以内容切换不可见。
//
// 每个槽位一个 InstancedMesh：不可见的槽位不提交（count = 0），
// 可见的槽位靠包围球做视锥 / 阴影裁剪，远处的槽位既不进主通道也不进阴影通道。
import * as THREE from 'three';
import { PERIOD, SLOT_X0, SLOTS, RIDE_MIN_X, WORLD_PERIOD, SIDEWALK_TOP, terrainHeight, groundRise } from '../layout.js';
import { STAGES, HERO_X0, stageOfSlot } from '../stages.js';
import { clamp } from '../../core/math.js';
import { easeOutBack } from './kitlib.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _bounds = new THREE.Box3();
const _instanceBounds = new THREE.Box3();
const _frustum = new THREE.Frustum();
const _pm = new THREE.Matrix4();

/** 地面高度：terrain 地形 / road 路面 / sidewalk 步道 / none 直接用 y */
export function groundY(mode, x, z, y = 0) {
  switch (mode) {
    case 'road': return groundRise(x) + 0.02 + y;
    case 'sidewalk': return groundRise(x) + SIDEWALK_TOP + y;
    case 'none': return y;
    default: return terrainHeight(x, z) + y;
  }
}

/** 弹出波纹：以 originX 为中心向外扩散的 easeOutBack 缩放 */
export function waveScale(pop, originX, x, reach = 110) {
  if (pop <= 0.001) return 0;
  const delay = clamp(Math.abs(x - originX) / reach, 0, 1) * 0.6;
  const t = clamp((pop * 1.6 - delay) / 0.5, 0, 1);
  return easeOutBack(t);
}

export class StageKit {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'kit';
    this.slots = SLOTS;
    this.entries = [];
    this.dynamics = [];
    this.lap = 0;
    this.pop = 0;
    this.popB = 0;
    this.originX = 0;
    this._lap = -1;
    this._keyPop = '';
    this._keyPopB = '';
  }

  /** 槽位 i 的世界 x 起点 */
  slotX0(i) {
    return SLOT_X0 + i * PERIOD;
  }

  /** 槽位 i 当前承载的 Stage 序号 */
  slotStage(i) {
    return stageOfSlot(i + 2 * this.lap);
  }

  /** 槽位 i 的布景名（seaside / city / town / forest / valley） */
  slotSet(i) {
    return STAGES[this.slotStage(i)].set;
  }

  /**
   * 注册一组实例。
   * @param set   布景名，或 '*' 表示所有 Stage 都有
   * @param geo   几何体，或根据槽位起点生成贴地几何的函数
   * @param mat   材质
   * @param items [{ x（槽位内 0..240）, z, y?, ry?, rx?, rz?, s?, w?, h?, ground? }]
   * @param opts  { shadow, receive, name, gate: 'none' | 'pop' | 'popB', attrs }
   *              attrs: { 属性名: { size, get(item) → 数组 } }，每实例属性（会按槽位克隆几何体）
   */
  add(set, geo, mat, items, opts = {}) {
    const { shadow = false, receive = false, name = '', gate = 'none', attrs = null, boundsPadding = 0.5, viewRange = 0 } = opts;
    const entry = { set, items, gate, meshes: [], attrs, hide: false, name, boundsPadding, viewRange };
    const cap = Math.max(1, items.length);
    for (let i = 0; i < this.slots; i++) {
      const source = typeof geo === 'function' ? geo(this.slotX0(i)) : geo;
      const g = attrs ? source.clone() : source;
      if (!g.boundingBox) g.computeBoundingBox();
      const mesh = new THREE.InstancedMesh(g, mat, cap);
      mesh.name = name + '#' + i;
      mesh.castShadow = shadow;
      mesh.userData.casts = shadow;                 // 原始投影开关（阴影剔除会按帧改写 castShadow）
      mesh.userData.worldBox = new THREE.Box3();    // 槽位实际占用的世界包围盒
      mesh.receiveShadow = receive;
      mesh.count = 0;
      mesh.visible = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.boundingSphere = new THREE.Sphere();
      if (attrs) {
        mesh.userData.attrs = {};
        for (const k in attrs) {
          const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * attrs[k].size), attrs[k].size);
          a.setUsage(THREE.DynamicDrawUsage);
          g.setAttribute(k, a);
          mesh.userData.attrs[k] = a;
        }
      }
      this.group.add(mesh);
      entry.meshes.push(mesh);
    }
    this.entries.push(entry);
    return entry;
  }

  /** 重新排布一组实例（动态内容改变可见性时使用） */
  relayout(entry) {
    this._layoutEntry(entry);
  }

  /** 注册每帧更新的动态内容（行人、帆船等） */
  addDynamic(fn) {
    this.dynamics.push(fn);
  }

  /**
   * 阴影通道的精确剔除。
   * 槽位的包围球半径有一百多米（整段 240 m 的布景），而阴影视锥只有 52 m 见方，
   * 球测试会把镜头背后的整个槽位也判成“可能相交”，白白多画几万个三角面。
   * 这里改用槽位包围盒对阴影视锥做精确测试，盒子在视锥外的槽位不进阴影通道。
   */
  cullShadows(light) {
    const cam = light.shadow.camera;
    cam.position.copy(light.position);
    cam.lookAt(light.target.position);
    cam.updateMatrixWorld();
    _frustum.setFromProjectionMatrix(_pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const entry of this.entries) {
      for (const mesh of entry.meshes) {
        if (!mesh.userData.casts) continue;
        mesh.castShadow = _frustum.intersectsBox(mesh.userData.worldBox);
      }
    }
  }

  /**
   * 镜头身后的槽位不提交。
   *
   * 槽位的包围球半径有一百多米（整段 240 m 的合并布景）。世界回绕的瞬间镜头正好压在
   * 槽位边界上，身后那一整个槽位会因为包围球伸进视锥而被整批画出来（实测 t=173 多画
   * 约 12 万面）。镜头朝 +x 看时，视锥里的点 x 一定大于镜头，所以整段落在镜头身后的
   * 槽位不可能被看到，直接不提交；镜头转向（开场 / 展示片的环绕机位）时条件不成立，
   * 槽位照常绘制。
   */
  _cullBehind(camera) {
    if (!camera) return;
    camera.updateMatrixWorld();
    camera.getWorldDirection(_v);
    const ahead = _v.x > 0.9;
    const cx = camera.position.x;
    for (const entry of this.entries) {
      for (let i = 0; i < this.slots; i++) {
        const mesh = entry.meshes[i];
        if (mesh.count === 0 || entry.hide) continue;
        // worldBox 预留了 4 m（坡面位移与风摆），这里按真实边界判断
        mesh.visible = !(ahead && mesh.userData.worldBox.max.x - 4 <= cx - 2);
      }
    }
  }

  _layoutEntry(entry, viewer = null) {
    for (let i = 0; i < this.slots; i++) {
      const mesh = entry.meshes[i];
      let n = 0;
      _bounds.makeEmpty();
      const setName = this.slotSet(i);
      if (entry.set === '*' || (Array.isArray(entry.set) ? entry.set.includes(setName) : entry.set === setName)) {
        const x0 = this.slotX0(i);
        const pop = entry.gate === 'pop' ? this.pop : entry.gate === 'popB' ? this.popB : 1;
        const reach = entry.gate === 'popB' ? 80 : 110;
        const attrs = mesh.userData.attrs;
        for (let k = 0; k < entry.items.length; k++) {
          const it = entry.items[k];
          const wx = x0 + it.x;
          const travelAllowance = it.anim?.[1] || 0;
          if (viewer && entry.viewRange > 0
            && Math.abs(wx - viewer.x) > entry.viewRange + travelAllowance) continue;
          const s = waveScale(pop, this.originX, wx, reach) * (it.s === undefined ? 1 : it.s);
          if (s <= 0.002) continue;
          const y = groundY(it.ground, wx, it.z, it.y);
          _e.set(it.rx || 0, it.ry || 0, it.rz || 0);
          _q.setFromEuler(_e);
          if (it.w !== undefined) _m.compose(_v.set(wx, y, it.z), _q, _s.set(s * it.w, s * it.h, s));
          else _m.compose(_v.set(wx, y, it.z), _q, _s.set(s, s, s));
          mesh.setMatrixAt(n, _m);
          _bounds.union(_instanceBounds.copy(mesh.geometry.boundingBox).applyMatrix4(_m));
          if (attrs) {
            for (const name in attrs) {
              const a = attrs[name];
              const v = entry.attrs[name].get(it);
              for (let c = 0; c < a.itemSize; c++) a.array[n * a.itemSize + c] = v[c];
            }
          }
          n++;
        }
      }
      // 按实际实例范围裁剪主通道和阴影通道，预留着色器里的风摆与坡面位移。
      _bounds.getBoundingSphere(mesh.boundingSphere);
      if (n > 0) mesh.boundingSphere.radius += entry.boundsPadding;
      // 阴影通道用更精确的包围盒（留出坡面位移与风摆的余量）
      mesh.userData.worldBox.copy(_bounds).expandByScalar(4);
      mesh.count = n;
      mesh.visible = n > 0 && !entry.hide;
      mesh.instanceMatrix.needsUpdate = true;
      const attrs = mesh.userData.attrs;
      if (attrs) for (const name in attrs) attrs[name].needsUpdate = true;
    }
  }

  /**
   * @param travel  累计骑行距离（米）
   * @param pop     沙盘元素弹出进度（餐厅、人群、街道家具、订单标记）
   * @param popB    靠山一侧高景物的揭示进度（开场横版镜头下不能挡住主角，所以延后）
   * @param originX 弹出波纹中心
   */
  update({ time, dt, travel, heroX, pop, popB, originX, camera, extra = null }) {
    this.lap = Math.floor((HERO_X0 + travel - RIDE_MIN_X) / WORLD_PERIOD);
    this.pop = pop;
    this.popB = popB;
    this.originX = originX;
    const keyPop = pop.toFixed(3) + '|' + originX.toFixed(1);
    const keyPopB = popB.toFixed(3) + '|' + originX.toFixed(1);
    if (this._lap !== this.lap) {
      this._lap = this.lap;
      for (const e of this.entries) this._layoutEntry(e);
    } else {
      if (keyPop !== this._keyPop) {
        for (const e of this.entries) if (e.gate === 'pop') this._layoutEntry(e);
      }
      if (keyPopB !== this._keyPopB) {
        for (const e of this.entries) if (e.gate === 'popB') this._layoutEntry(e);
      }
    }
    this._keyPop = keyPop;
    this._keyPopB = keyPopB;
    for (const entry of this.entries) {
      if (entry.viewRange > 0) this._layoutEntry(entry, camera.position);
    }
    this._cullBehind(camera);
    const ctx = { time, dt, heroX, kit: this, pop, popB, originX, camera, extra };
    for (const fn of this.dynamics) fn(ctx);
  }
}
