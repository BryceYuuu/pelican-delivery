// 时钟：真实时间与“模拟时间”分离，模拟时间受时间变速（子弹时间）影响。
export class Clock {
  constructor() {
    this.real = 0;
    this.sim = 0;
    this.timeScale = 1;
    this.dtReal = 0;
    this.dtSim = 0;
  }
  tick(dtReal) {
    this.dtReal = dtReal;
    this.dtSim = dtReal * this.timeScale;
    this.real += dtReal;
    this.sim += this.dtSim;
  }
  reset() {
    this.real = 0;
    this.sim = 0;
    this.timeScale = 1;
    this.dtReal = 0;
    this.dtSim = 0;
  }
}
