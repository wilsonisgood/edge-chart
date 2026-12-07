// 指標：逐行對照 live/bot/edgebot/indicators.py（它本身是白名單原始實作的移植）。
// 以 Float64Array／Array 表示序列，NaN 表示「還沒有值」。⛔ 改這裡要同步改 Python 並跑 parity 測試。

export const nan = NaN;
const fin = Number.isFinite;

export function full(n, v = NaN) { return new Array(n).fill(v); }

function nanmean(a) { let s = 0, k = 0; for (const x of a) if (fin(x)) { s += x; k++; } return k ? s / k : NaN; }

export function wilder(x, n) {
  const out = full(x.length);
  if (x.length < n) return out;
  let prev = nanmean(x.slice(0, n));
  out[n - 1] = prev;
  for (let i = n; i < x.length; i++) { prev = (prev * (n - 1) + x[i]) / n; out[i] = prev; }
  return out;
}

export function trueRange(h, l, c) {
  const out = full(c.length);
  for (let i = 0; i < c.length; i++) {
    const pc = i ? c[i - 1] : NaN;
    const cand = [h[i] - l[i], Math.abs(h[i] - pc), Math.abs(l[i] - pc)].filter(fin);
    out[i] = cand.length ? Math.max(...cand) : NaN;
  }
  return out;
}

export const atr = (h, l, c, n) => wilder(trueRange(h, l, c), n);

/** SMA 種子 EMA（A1／B3／Jesse 口徑） */
export function ema(x, n) {
  const out = full(x.length);
  if (x.length < n) return out;
  const a = 2 / (n + 1);
  let prev = 0; for (let i = 0; i < n; i++) prev += x[i]; prev /= n;
  out[n - 1] = prev;
  for (let i = n; i < x.length; i++) { prev = a * x[i] + (1 - a) * prev; out[i] = prev; }
  return out;
}

/** 以第一根為種子的 EMA（eric-simulator 口徑） */
export function emaA0(a, n) {
  const out = full(a.length); if (!a.length) return out;
  const k = 2 / (n + 1); out[0] = a[0];
  for (let i = 1; i < a.length; i++) out[i] = k * a[i] + (1 - k) * out[i - 1];
  return out;
}

export function sma(x, n) {
  const out = full(x.length); let s = 0;
  for (let i = 0; i < x.length; i++) { s += x[i]; if (i >= n) s -= x[i - n]; if (i >= n - 1) out[i] = s / n; }
  return out;
}

export function supertrend(h, l, c, period, mult) {
  const a = atr(h, l, c, period), n = c.length;
  const fu = full(n), fl = full(n), d = full(n, 0);
  let started = false;
  for (let i = 0; i < n; i++) {
    if (!fin(a[i])) continue;
    const hl2 = (h[i] + l[i]) / 2, up = hl2 + mult * a[i], lo = hl2 - mult * a[i];
    if (!started) { fu[i] = up; fl[i] = lo; d[i] = 1; started = true; continue; }
    fu[i] = (up < fu[i - 1] || c[i - 1] > fu[i - 1]) ? up : fu[i - 1];
    fl[i] = (lo > fl[i - 1] || c[i - 1] < fl[i - 1]) ? lo : fl[i - 1];
    if (d[i - 1] === 1) d[i] = c[i] < fl[i] ? -1 : 1; else d[i] = c[i] > fu[i] ? 1 : -1;
  }
  const line = d.map((v, i) => (v === 1 ? fl[i] : fu[i]));
  return { dir: d, line };
}

export function adx(h, l, c, n) {
  const N = c.length, pdm = full(N, 0), mdm = full(N, 0);
  for (let i = 1; i < N; i++) {
    const up = h[i] - h[i - 1], dn = -(l[i] - l[i - 1]);
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }
  const atrN = wilder(trueRange(h, l, c), n), wp = wilder(pdm, n), wm = wilder(mdm, n);
  const dx = full(N);
  for (let i = 0; i < N; i++) {
    const pdi = 100 * wp[i] / atrN[i], mdi = 100 * wm[i] / atrN[i];
    dx[i] = 100 * Math.abs(pdi - mdi) / (pdi + mdi);
  }
  return wilder(dx, n);
}

/** pandas rolling(n, min_periods=n)：窗內任一 NaN ⇒ NaN。how = max|min */
export function rollExt(x, n, how) {
  const out = full(x.length), dq = []; let lastNan = -1;
  const better = how === 'max' ? (a, b) => a >= b : (a, b) => a <= b;
  for (let i = 0; i < x.length; i++) {
    if (!fin(x[i])) { lastNan = i; dq.length = 0; continue; }
    while (dq.length && better(x[i], x[dq[dq.length - 1]])) dq.pop();
    dq.push(i);
    while (dq[0] <= i - n) dq.shift();
    if (i - lastNan >= n) out[i] = x[dq[0]];
  }
  return out;
}

/** pandas rolling quantile（linear 內插）；q=0.5 即 median。 */
export function rollQuantile(x, n, q) {
  const out = full(x.length), win = []; let lastNan = -1;
  const ins = (v) => { let lo = 0, hi = win.length; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m] < v) lo = m + 1; else hi = m; } win.splice(lo, 0, v); };
  const del = (v) => { let lo = 0, hi = win.length; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m] < v) lo = m + 1; else hi = m; } win.splice(lo, 1); };
  for (let i = 0; i < x.length; i++) {
    if (!fin(x[i])) { lastNan = i; win.length = 0; continue; }
    ins(x[i]);
    if (i - n >= 0 && i - n > lastNan) del(x[i - n]);
    if (i - lastNan >= n) {
      const pos = q * (n - 1), lo = Math.floor(pos), fr = pos - lo;
      out[i] = lo + 1 < n ? win[lo] + (win[lo + 1] - win[lo]) * fr : win[lo];
    }
  }
  return out;
}

export function rollStd(x, n) { // ddof=1
  const out = full(x.length); let lastNan = -1;
  for (let i = 0; i < x.length; i++) {
    if (!fin(x[i])) { lastNan = i; continue; }
    if (i - lastNan >= n) {
      let m = 0; for (let k = i - n + 1; k <= i; k++) m += x[k]; m /= n;
      let v = 0; for (let k = i - n + 1; k <= i; k++) v += (x[k] - m) ** 2;
      out[i] = Math.sqrt(v / (n - 1));
    }
  }
  return out;
}

export function homodyneSp(p) {
  const N = p.length, z = () => new Array(N).fill(0);
  const sm = z(), de = z(), I1 = z(), Q1 = z(), jI = z(), jQ = z(), I2 = z(), Q2 = z(), Re = z(), Im = z(), per = z(), sp = z();
  for (let i = 0; i < N; i++) {
    sm[i] = i >= 3 ? (4 * p[i] + 3 * p[i - 1] + 2 * p[i - 2] + p[i - 3]) / 10 : p[i];
    if (i < 6) continue;
    const adj = 0.075 * per[i - 1] + 0.54;
    de[i] = (0.0962 * sm[i] + 0.5769 * sm[i - 2] - 0.5769 * sm[i - 4] - 0.0962 * sm[i - 6]) * adj;
    Q1[i] = (0.0962 * de[i] + 0.5769 * de[i - 2] - 0.5769 * de[i - 4] - 0.0962 * de[i - 6]) * adj;
    I1[i] = de[i - 3];
    jI[i] = (0.0962 * I1[i] + 0.5769 * I1[i - 2] - 0.5769 * I1[i - 4] - 0.0962 * I1[i - 6]) * adj;
    jQ[i] = (0.0962 * Q1[i] + 0.5769 * Q1[i - 2] - 0.5769 * Q1[i - 4] - 0.0962 * Q1[i - 6]) * adj;
    I2[i] = 0.2 * (I1[i] - jQ[i]) + 0.8 * I2[i - 1];
    Q2[i] = 0.2 * (Q1[i] + jI[i]) + 0.8 * Q2[i - 1];
    Re[i] = 0.2 * (I2[i] * I2[i - 1] + Q2[i] * Q2[i - 1]) + 0.8 * Re[i - 1];
    Im[i] = 0.2 * (I2[i] * Q2[i - 1] - Q2[i] * I2[i - 1]) + 0.8 * Im[i - 1];
    let pr = (Im[i] !== 0 && Re[i] !== 0) ? 2 * Math.PI / Math.atan(Im[i] / Re[i]) : per[i - 1];
    pr = Math.max(Math.min(pr, 1.5 * per[i - 1]), 0.67 * per[i - 1]);
    pr = Math.min(Math.max(pr, 6), 50);
    per[i] = 0.2 * pr + 0.8 * per[i - 1];
    sp[i] = 0.33 * per[i] + 0.67 * sp[i - 1];
  }
  return sp;
}

export function swingV5(o, c, v, cCyc = 0.4, lag = 3) {
  const N = c.length, x = c.map((ci, i) => (o[i] + ci) / 2);
  const sp = homodyneSp(c), csw = [0], cw = [0];
  for (let i = 0; i < N; i++) {
    const dx = i >= lag ? x[i] - x[i - lag] : 0;
    const s = fin(dx) ? Math.sign(dx) : 0, w = v[i] * x[i];
    csw.push(csw[i] + s * w); cw.push(cw[i] + w);
  }
  const out = full(N);
  for (let t = 0; t < N; t++) {
    const n = Math.max(1, Math.ceil(cCyc * sp[t]));
    const a = Math.max(0, t + 1 - n);
    const num = csw[t + 1] - csw[a], den = cw[t + 1] - cw[a];
    out[t] = t < 60 ? NaN : 50 * num / (den > 0 ? den : 1);
  }
  return out;
}
