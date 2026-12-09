// Stage 音乐 / 环境声配置：8 个 Stage 各自的速度、和声、音色与环境床。
//
// 音乐统一以 D 为主音（大调 / 小调两套音级），这样任何 Stage 的事件音都一定落在调内；
// Stage 之间的区别体现在速度、和声进行、配器与音色上，切换时按 blend 连续插值。
//
// 音名用 MIDI 音高表示（中音 C4 = 60），根音 D3 = 50。

// 大调 / 小调音级（相对 D3 的半音数）
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
// 五声音阶：旋律用，比全音阶更甜、更不容易打架
const PENTA_MAJOR = [0, 2, 4, 7, 9];
const PENTA_MINOR = [0, 3, 5, 7, 10];

// 根音 D3
const ROOT = 50;

/** 把音级展开成多个八度的 MIDI 音高序列（从 D2 起，四个八度） */
function ladder(steps, octaves = 4) {
  const out = [];
  for (let o = 0; o < octaves; o++) for (const s of steps) out.push(ROOT - 12 + s + 12 * o);
  return out;
}

// 旋律音阶：从 D4 附近开始，便于直接取用
const MELODY_MAJOR = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83];
const MELODY_MINOR = [62, 65, 67, 69, 72, 74, 77, 79, 81, 84];

// Stage 顺序与 src/world/stages.js 保持一致
export const STAGE_IDS = ['seaside', 'city', 'town', 'forest', 'valley', 'dusk', 'neon', 'rain'];

/**
 * 每个 Stage 的配乐配置。
 *  chords  和声进行：每个和弦持续两小节，tones 是 pad 的四个声部，bass 是低音
 *  wave    pad 里正弦 / 三角的配比（0 = 纯正弦，1 = 纯三角）
 *  melody  八分音符网格上的旋律（16 步 = 一个和弦），数值是五声音阶级数，null 休止
 */
export const STAGE_MUSIC = {
  // 破晓：温暖、松弛，大调五声，缓慢
  seaside: {
    bpm: 66,
    scale: 'major',
    chords: [
      { bass: 50, tones: [57, 62, 66, 69] }, // Dmaj9
      { bass: 45, tones: [50, 57, 61, 64] }, // A
      { bass: 47, tones: [50, 54, 57, 59] }, // Bm7
      { bass: 43, tones: [50, 55, 59, 62] }, // G
    ],
    wave: 0.16,
    padCut: 780,
    padGain: 0.9,
    bellGain: 0.9,
    bellDecay: 2.0,
    bellPartial: 0.3,
    bassGain: 0.9,
    airGain: 0.55,
    arpGain: 0.55,
    melody: [0, null, null, 2, null, null, 3, null, 4, null, null, 1, null, 2, null, null],
  },
  // 上午：城市晨光，明亮轻快
  city: {
    bpm: 76,
    scale: 'major',
    chords: [
      { bass: 47, tones: [50, 54, 57, 59] }, // Bm7
      { bass: 43, tones: [50, 55, 59, 62] }, // G
      { bass: 50, tones: [54, 57, 62, 66] }, // D
      { bass: 45, tones: [50, 57, 61, 64] }, // A
    ],
    wave: 0.3,
    padCut: 980,
    padGain: 0.78,
    bellGain: 0.8,
    bellDecay: 1.5,
    bellPartial: 0.34,
    bassGain: 0.85,
    airGain: 0.4,
    arpGain: 0.7,
    melody: [2, null, 3, null, 4, null, 2, null, 5, null, 3, null, 4, null, 2, null],
  },
  // 正午：欧洲小镇，跳跃的节奏
  town: {
    bpm: 84,
    scale: 'major',
    chords: [
      { bass: 50, tones: [54, 57, 62, 66] }, // D
      { bass: 43, tones: [50, 55, 59, 62] }, // G
      { bass: 45, tones: [50, 57, 61, 64] }, // A
      { bass: 50, tones: [54, 57, 62, 66] }, // D
    ],
    wave: 0.42,
    padCut: 1120,
    padGain: 0.72,
    bellGain: 0.82,
    bellDecay: 1.2,
    bellPartial: 0.38,
    bassGain: 0.95,
    airGain: 0.32,
    arpGain: 0.8,
    melody: [0, 2, null, 3, 4, null, 2, null, 5, 4, null, 3, 2, null, 0, null],
  },
  // 午后：林间光斑，透气
  forest: {
    bpm: 72,
    scale: 'major',
    chords: [
      { bass: 50, tones: [54, 57, 62, 66] }, // D
      { bass: 46, tones: [50, 54, 57, 61] }, // F#m7
      { bass: 43, tones: [50, 55, 59, 62] }, // G
      { bass: 45, tones: [50, 57, 61, 64] }, // A
    ],
    wave: 0.2,
    padCut: 860,
    padGain: 0.88,
    bellGain: 0.78,
    bellDecay: 1.8,
    bellPartial: 0.28,
    bassGain: 0.8,
    airGain: 0.72,
    arpGain: 0.5,
    melody: [null, null, 4, null, null, null, 2, null, 5, null, null, 3, null, null, 1, null],
  },
  // 黄金时刻：山谷，缓慢铺开的暖色
  valley: {
    bpm: 62,
    scale: 'major',
    chords: [
      { bass: 50, tones: [57, 62, 66, 69] }, // Dmaj9
      { bass: 43, tones: [50, 55, 59, 66] }, // G
      { bass: 45, tones: [50, 57, 61, 64] }, // A
      { bass: 47, tones: [50, 54, 57, 59] }, // Bm7
    ],
    wave: 0.1,
    padCut: 720,
    padGain: 1.0,
    bellGain: 0.72,
    bellDecay: 2.4,
    bellPartial: 0.24,
    bassGain: 0.85,
    airGain: 0.66,
    arpGain: 0.42,
    melody: [0, null, null, null, null, null, 2, null, 4, null, null, null, null, null, 3, null],
  },
  // 日落：小调，温柔地暗下来
  dusk: {
    bpm: 70,
    scale: 'minor',
    chords: [
      { bass: 50, tones: [53, 57, 62, 65] }, // Dm
      { bass: 46, tones: [50, 53, 58, 62] }, // Bb
      { bass: 41, tones: [53, 57, 60, 65] }, // F
      { bass: 48, tones: [52, 55, 60, 64] }, // C
    ],
    wave: 0.14,
    padCut: 700,
    padGain: 0.92,
    bellGain: 0.76,
    bellDecay: 2.2,
    bellPartial: 0.26,
    bassGain: 0.88,
    airGain: 0.5,
    arpGain: 0.4,
    melody: [0, null, null, 3, null, null, 2, null, 4, null, null, 1, null, null, 2, null],
  },
  // 深夜：霓虹，稀疏的合成器
  neon: {
    bpm: 60,
    scale: 'minor',
    chords: [
      { bass: 50, tones: [53, 57, 62, 65] }, // Dm
      { bass: 46, tones: [50, 53, 58, 62] }, // Bb
      { bass: 43, tones: [50, 53, 58, 62] }, // Gm7
      { bass: 45, tones: [50, 52, 57, 60] }, // Am
    ],
    wave: 0.55,
    padCut: 1250,
    padGain: 0.7,
    bellGain: 0.72,
    bellDecay: 1.7,
    bellPartial: 0.32,
    bassGain: 0.92,
    airGain: 0.58,
    arpGain: 0.62,
    melody: [0, null, null, null, null, null, 4, null, 5, null, null, 2, null, null, null, null],
  },
  // 雨夜：几乎只剩呼吸声
  rain: {
    bpm: 58,
    scale: 'minor',
    chords: [
      { bass: 50, tones: [53, 57, 62, 65] }, // Dm
      { bass: 43, tones: [50, 53, 58, 62] }, // Gm7
      { bass: 46, tones: [50, 53, 58, 62] }, // Bb
      { bass: 45, tones: [50, 52, 55, 60] }, // Am7
    ],
    wave: 0.08,
    padCut: 620,
    padGain: 0.95,
    bellGain: 0.66,
    bellDecay: 2.6,
    bellPartial: 0.2,
    bassGain: 0.8,
    airGain: 0.44,
    arpGain: 0.3,
    melody: [null, null, 3, null, null, null, null, null, 2, null, null, 0, null, null, null, null],
  },
};

// 环境声床：各层音量权重（0..1）
// wind 风 / sea 海浪 / city 城市底噪 / rain 雨声 / leaves 树叶沙沙 / hum 低频嗡鸣
// birds 鸟鸣 / crickets 虫鸣 / drips 滴水
export const STAGE_AMBIENCE = {
  seaside: { wind: 0.5, sea: 1.0, city: 0.0, rain: 0.0, leaves: 0.0, hum: 0.0, birds: 0.6, crickets: 0.0, drips: 0.0 },
  city: { wind: 0.26, sea: 0.0, city: 0.85, rain: 0.0, leaves: 0.0, hum: 0.3, birds: 0.12, crickets: 0.0, drips: 0.0 },
  town: { wind: 0.3, sea: 0.0, city: 0.4, rain: 0.0, leaves: 0.0, hum: 0.12, birds: 0.45, crickets: 0.0, drips: 0.0 },
  forest: { wind: 0.55, sea: 0.0, city: 0.0, rain: 0.0, leaves: 0.6, hum: 0.0, birds: 0.9, crickets: 0.35, drips: 0.0 },
  valley: { wind: 0.85, sea: 0.0, city: 0.0, rain: 0.0, leaves: 0.12, hum: 0.0, birds: 0.55, crickets: 0.1, drips: 0.0 },
  dusk: { wind: 0.42, sea: 0.0, city: 0.22, rain: 0.0, leaves: 0.06, hum: 0.32, birds: 0.18, crickets: 0.85, drips: 0.15 },
  neon: { wind: 0.2, sea: 0.0, city: 0.35, rain: 0.0, leaves: 0.0, hum: 0.7, birds: 0.05, crickets: 1.0, drips: 0.05 },
  rain: { wind: 0.34, sea: 0.0, city: 0.28, rain: 1.0, leaves: 0.0, hum: 0.34, birds: 0.05, crickets: 0.6, drips: 1.0 },
};

// 预计算音阶梯子：
//   diatonic 全音阶（和弦音都在里面）
//   penta    五声音阶（事件音升调用它，保证永远在调内）
//   melody   旋律音阶（从 D4 附近开始）
for (const id of STAGE_IDS) {
  const p = STAGE_MUSIC[id];
  p.diatonic = ladder(p.scale === 'minor' ? MINOR : MAJOR);
  p.penta = ladder(p.scale === 'minor' ? PENTA_MINOR : PENTA_MAJOR);
  p.melodyLadder = p.scale === 'minor' ? MELODY_MINOR : MELODY_MAJOR;
}

/**
 * 归一化 App 传来的 Stage 信息（不分配新对象，直接写入 out）。
 * index / next 是 0..7 的 Stage 序号，blend 是从当前 Stage 过渡到下一个 Stage 的进度（0..1）。
 * @param {{id?:string,index?:number,next?:number,blend?:number,night?:number,rain?:number}} info
 * @param {{id:string,index:number,next:number,blend:number,night:number,rain:number}} [out]
 */
export function normalizeStage(info, out) {
  const src = info || {};
  const dst = out || { id: 'seaside', index: 0, next: 1, blend: 0, night: 0, rain: 0 };
  const byId = typeof src.id === 'string' ? STAGE_IDS.indexOf(src.id) : -1;
  const rawIndex = typeof src.index === 'number' && Number.isFinite(src.index) ? src.index : byId;
  dst.index = Math.max(0, Math.min(STAGE_IDS.length - 1, Math.round(rawIndex >= 0 ? rawIndex : 0)));
  const rawNext = typeof src.next === 'number' && Number.isFinite(src.next) ? src.next : dst.index + 1;
  dst.next = Math.max(0, Math.min(STAGE_IDS.length - 1, Math.round(rawNext)));
  dst.blend = Math.max(0, Math.min(1, typeof src.blend === 'number' && Number.isFinite(src.blend) ? src.blend : 0));
  dst.night = Math.max(0, Math.min(1, typeof src.night === 'number' && Number.isFinite(src.night) ? src.night : 0));
  dst.rain = Math.max(0, Math.min(1, typeof src.rain === 'number' && Number.isFinite(src.rain) ? src.rain : 0));
  dst.id = STAGE_IDS[dst.index];
  return dst;
}
