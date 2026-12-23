'use strict';
/*
 * Long trend history: one sample a second for the last 8 hours, kept in memory for up to 250 tags
 * (I/O and trend pens first, then program tags). Queries are reduced to the number of points a screen can show,
 * keeping the lowest and highest value of each step so short spikes are not lost.
 */
const HOURS = 8, SIZE = HOURS * 3600, MAX_TAGS = 250;

class History {
  constructor() { this.reset(); }
  reset() { this.t = new Float64Array(SIZE); this.n = 0; this.head = 0; this.v = new Map(); }
  /** tags: Map key → number, sampled now */
  add(now, read, keys) {
    const h = this.head;
    this.t[h] = now;
    for (const [K, a] of this.v) { const x = read(K); a[h] = x === undefined ? NaN : x; }
    for (const K of keys) {
      if (this.v.has(K) || this.v.size >= MAX_TAGS) continue;
      const x = read(K); if (x === undefined) continue;
      const a = new Float32Array(SIZE).fill(NaN); a[h] = x; this.v.set(K, a);
    }
    this.head = (h + 1) % SIZE; if (this.n < SIZE) this.n++;
  }
  prune(keep) { for (const K of this.v.keys()) if (!keep(K)) this.v.delete(K); }
  /** a pen always gets a place, even when the table is full */
  want(K) {
    if (this.v.has(K)) return;
    if (this.v.size >= MAX_TAGS) this.v.delete([...this.v.keys()].pop());
    this.v.set(K, new Float32Array(SIZE).fill(NaN));
  }
  range() { return this.n ? { from: this.t[(this.head - this.n + SIZE) % SIZE], to: this.t[(this.head - 1 + SIZE) % SIZE] } : { from: 0, to: 0 }; }
  /** → { t: [ms], v: { KEY: [min, max, min, max…] } }: two values per step */
  query(keys, from, to, steps) {
    const first = (this.head - this.n + SIZE) % SIZE, idx = i => (first + i) % SIZE;
    let a = 0, b = this.n; while (a < b) { const m = (a + b) >> 1; if (this.t[idx(m)] < from) a = m + 1; else b = m; }
    let e = a, hi = this.n; while (e < hi) { const m = (e + hi) >> 1; if (this.t[idx(m)] <= to) e = m + 1; else hi = m; }
    const n = e - a, k = Math.max(1, Math.ceil(n / Math.max(10, Math.min(30000, steps)))), out = { t: [], v: {}, every: k };
    for (let i = a; i < e; i += k) out.t.push(this.t[idx(i)]);
    for (const K of keys) {
      const s = this.v.get(K), r = out.v[K] = []; if (!s) continue;
      for (let i = a; i < e; i += k) {
        let lo = Infinity, up = -Infinity;
        for (let j = i; j < Math.min(e, i + k); j++) { const x = s[idx(j)]; if (x < lo) lo = x; if (x > up) up = x; }
        const p = x => (Number.isFinite(x) ? +x.toPrecision(7) : null);
        r.push(p(lo), p(up));
      }
    }
    return out;
  }
}
module.exports = { History, HOURS };
