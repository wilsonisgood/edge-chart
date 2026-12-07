// eric 趋势过滤器 v2（trend_filter.pine）。⛔ 只畫參考，不產生訊號。
//   中線 = DEMA(close,21)、半寬 = 2×ATR(50)（Wilder），兩者每兩根取一次（更新 bar 取當根值、其後保持一根）
//   線色 = HMA((o+c)/2, 52) ± 0.6×ATR(50) 遲滯：close > 上緣 → 1（多）、< 下緣 → -1（空）、其餘沿用
//   更新相位：有 B.ts 時用「時間序號」（floor(ts/週期) 偶數更新；日線取奇數），否則 bar_index 偶數。
import { atr, wilder } from '../core/indicators.js';

const fin = Number.isFinite;
const nan = (n) => new Array(n).fill(NaN);

/** Pine ta.ema：以前 len 個有效值的 SMA 為種子；支援前段為 NaN 的來源 */
export function emaPine(x, len) {
  const out = nan(x.length), a = 2 / (len + 1);
  let s = x.findIndex(fin);
  if (s < 0 || x.length - s < len) return out;
  let prev = 0; for (let i = s; i < s + len; i++) prev += x[i];
  prev /= len; out[s + len - 1] = prev;
  for (let i = s + len; i < x.length; i++) { prev = a * x[i] + (1 - a) * prev; out[i] = prev; }
  return out;
}

export function wmaPine(x, n) {
  const out = nan(x.length), d = n * (n + 1) / 2;
  for (let i = n - 1; i < x.length; i++) {
    let s = 0; for (let k = 0; k < n; k++) s += x[i - k] * (n - k);
    out[i] = s / d; // NaN 會自然傳染
  }
  return out;
}

export function hmaPine(x, n) {
  const a = wmaPine(x, Math.floor(n / 2)), b = wmaPine(x, n);
  return wmaPine(a.map((ai, i) => 2 * ai - b[i]), Math.round(Math.sqrt(n)));
}

function updatePhase(ts, N) {
  if (!ts || ts.length < 2) return (i) => i % 2 === 0;
  const d = ts.slice(1).map((t, i) => t - ts[i]).sort((p, q) => p - q);
  const per = d[d.length >> 1], odd = per === 86400000 ? 1 : 0;
  return (i) => Math.floor(ts[i] / per) % 2 === odd;
}

export function ericTrend({ o, h, l, c, ts }) {
  const N = c.length;
  const e1 = emaPine(c, 21), e2 = emaPine(e1, 21);
  const midNow = e1.map((e, i) => 2 * e - e2[i]);
  const a50 = atr(h, l, c, 50);
  const hma = hmaPine(c.map((ci, i) => (o[i] + ci) / 2), 52);
  const upd = updatePhase(ts, N);
  const mid = nan(N), upper = nan(N), lower = nan(N), color = new Array(N);
  let m = NaN, hw = NaN, dir = 1;
  for (let i = 0; i < N; i++) {
    if (upd(i) || Number.isNaN(m)) { m = midNow[i]; hw = 2 * a50[i]; }
    mid[i] = m; upper[i] = m + hw; lower[i] = m - hw;
    if (c[i] > hma[i] + 0.6 * a50[i]) dir = 1;
    else if (c[i] < hma[i] - 0.6 * a50[i]) dir = -1;
    color[i] = dir;
  }
  return { mid, upper, lower, color };
}
