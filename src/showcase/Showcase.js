import { PRESETS } from '../camera/GameCamera.js';
import { clamp, smoothstep } from '../core/math.js';
import { SHOTS, SHOWCASE_DURATION } from './timeline.js';

const SIMULATION_STEP = 1 / 60;

// 预览与逐帧导出共用同一时间线。
export class Showcase {
  constructor(app) {
    this.app = app;
    this.duration = SHOWCASE_DURATION;
    this.position = 0;
    this.shot = null;
    this.request = 0;
  }

  frameAt(time) {
    this.position = clamp(time, 0, this.duration);
    let start = 0;
    let shot = SHOTS[0];
    for (const candidate of SHOTS) {
      shot = candidate;
      if (this.position < start + shot.duration || shot === SHOTS.at(-1)) break;
      start += shot.duration;
    }

    const target = shot.source + this.position - start;
    const { app } = this;
    if (this.shot !== shot || target < app.time || target - app.time > 0.25) {
      this.shot = shot;
      if (shot.camera) {
        app.gameCam.setCustom('showcase', { ...PRESETS.rider, bob: 0.18, roll: 0.14, ...shot.camera });
      } else {
        app.gameCam.setMode('rider');
      }
      app.seek(target);
    } else {
      while (target - app.time > SIMULATION_STEP + 1e-8) app.step(SIMULATION_STEP);
      if (target - app.time > 1e-8) app.step(target - app.time);
    }

    const fade = app.post.params.fade;
    app.post.params.fade *= smoothstep(0, 0.75, this.position)
      * (1 - smoothstep(this.duration - 1.45, this.duration, this.position));
    app.render(SIMULATION_STEP);
    app.post.params.fade = fade;
    return shot.name;
  }

  play(onComplete) {
    if (this.request) return;
    if (this.position >= this.duration) this.frameAt(0);
    let last = performance.now();
    const tick = (now) => {
      this.frameAt(this.position + Math.min(0.05, Math.max(0, now - last) / 1000));
      last = now;
      this.request = this.position < this.duration ? requestAnimationFrame(tick) : 0;
      if (!this.request) onComplete?.();
    };
    this.request = requestAnimationFrame(tick);
  }

  pause() {
    cancelAnimationFrame(this.request);
    this.request = 0;
  }
}
