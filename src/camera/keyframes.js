// 关键帧轨道：每个字段用保形三次插值（PCHIP）连接，速度连续且不会过冲，
// 用来描述整条镜头路径（方位角 / 仰角 / 距离 / 焦距 …）。
export class Track {
  constructor(keys, { easeStart = true, easeEnd = true } = {}) {
    this.t = keys.map((k) => k.t);
    this.fields = Object.keys(keys[0]).filter((k) => k !== 't');
    this.data = {};
    for (const f of this.fields) {
      const y = keys.map((k) => k[f]);
      this.data[f] = { y, d: pchipSlopes(this.t, y, easeStart, easeEnd) };
    }
    this.out = {};
    for (const f of this.fields) this.out[f] = keys[0][f];
  }

  at(t) {
    const ts = this.t;
    const n = ts.length;
    if (t <= ts[0]) return this._copy(0);
    if (t >= ts[n - 1]) return this._copy(n - 1);
    let i = 0;
    while (i < n - 2 && t > ts[i + 1]) i++;
    const h = ts[i + 1] - ts[i];
    const s = (t - ts[i]) / h;
    const s2 = s * s;
    const s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1;
    const h10 = s3 - 2 * s2 + s;
    const h01 = -2 * s3 + 3 * s2;
    const h11 = s3 - s2;
    for (const f of this.fields) {
      const { y, d } = this.data[f];
      this.out[f] = h00 * y[i] + h10 * h * d[i] + h01 * y[i + 1] + h11 * h * d[i + 1];
    }
    return this.out;
  }

  _copy(i) {
    for (const f of this.fields) this.out[f] = this.data[f].y[i];
    return this.out;
  }
}

function pchipSlopes(x, y, easeStart, easeEnd) {
  const n = x.length;
  const d = new Array(n).fill(0);
  if (n < 2) return d;
  const h = [];
  const delta = [];
  for (let i = 0; i < n - 1; i++) {
    h[i] = x[i + 1] - x[i];
    delta[i] = (y[i + 1] - y[i]) / h[i];
  }
  d[0] = easeStart ? 0 : delta[0];
  d[n - 1] = easeEnd ? 0 : delta[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) {
      d[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      d[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
    }
  }
  return d;
}
