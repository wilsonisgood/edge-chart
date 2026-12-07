// eric 波段过滤器 v5 主線（swing_filter.pine，預設「v5 自適應 MFI」）。⛔ 只畫副圖參考，不產生訊號。
//   osc = 50 × Σₙ(sign(x − x[3])·volume·x) / Σₙ(volume·x)，x = (open+close)/2，n = ceil(0.4 × SmoothPeriod)
//   SmoothPeriod = Ehlers homodyne（來源 close）→ 直接用 core 的 homodyneSp（與 Pine／Python 同式）。
import { homodyneSp } from '../core/indicators.js';

const WARM = 60;     // homodyne 週期需要暖機；之前的值不可信
const LAG = 3, C = 0.4;

export function ericSwing({ o, c, v }) {
  const N = c.length;
  const x = c.map((ci, i) => (o[i] + ci) / 2);
  const sp = homodyneSp(c);
  const csw = [0], cw = [0];
  for (let i = 0; i < N; i++) {
    const dx = i >= LAG ? x[i] - x[i - LAG] : 0;
    const w = v[i] * x[i];
    csw.push(csw[i] + Math.sign(dx) * w); cw.push(cw[i] + w);
  }
  const osc = new Array(N).fill(NaN), n = new Array(N).fill(NaN);
  for (let t = 0; t < N; t++) {
    const nn = Math.min(60, Math.max(1, Math.ceil(C * sp[t])));
    const a = t + 1 - nn;
    // Pine 的 x[3] 在前 3 根是 na → 窗內含前 3 根時為 na；另外 homodyne 暖機不足
    if (t < WARM || a < LAG) continue;
    const den = cw[t + 1] - cw[a];
    n[t] = nn;
    osc[t] = 50 * (csw[t + 1] - csw[a]) / (den > 0 ? den : 1);
  }
  return { osc, n };
}

// 金色柱（swing_filter.pine「金色柱（近似）」）：squeeze＝2.0 × stdev(close, 20) < 1.25 × SMA(TR, 20)，連續 ≥ 5 根才亮
//   Pine 的 ta.stdev 是母體標準差（除以 n）；ta.tr(true) 第一根用 high − low。前 19 根是 na ⇒ 不算 squeeze
const SQ_LEN = 20, SQ_BB = 2.0, SQ_KC = 1.25, SQ_MIN = 5;
export function ericSqueeze({ h, l, c }) {
  const N = c.length, gold = new Array(N).fill(false);
  let run = 0;
  for (let i = 0; i < N; i++) {
    let sq = false;
    if (i >= SQ_LEN - 1) {
      let s = 0, ss = 0, tr = 0;
      for (let k = i - SQ_LEN + 1; k <= i; k++) {
        s += c[k];
        tr += k === 0 ? h[k] - l[k] : Math.max(h[k] - l[k], Math.abs(h[k] - c[k - 1]), Math.abs(l[k] - c[k - 1]));
      }
      const m = s / SQ_LEN;
      for (let k = i - SQ_LEN + 1; k <= i; k++) ss += (c[k] - m) ** 2;
      sq = SQ_BB * Math.sqrt(ss / SQ_LEN) < SQ_KC * (tr / SQ_LEN);
    }
    run = sq ? run + 1 : 0;
    gold[i] = run >= SQ_MIN;
  }
  return gold;
}

// 頂背離／底背離（swing_filter.pine v6「頂/底背離」段，預設值照抄）：標準常規背離，⛔ 只畫參考
//   頂背離：osc 高點 pivot 比上一個低，同時價格高點比上一個高；底背離：鏡像
//   pivot 要等右側 R 根才確認 ⇒ 標記晚 R 根出現、畫在 pivot 那根（不重繪）
//   ta.pivothigh 的平台處理：左側 >=、右側 >（同 eric_sum 擬合工具的寫法；與 Pine 內建可能差 1 根，未逐根驗證）
export const DIV_L = 5, DIV_R = 3, DIV_MIN_GAP = 5, DIV_MAX_GAP = 60, DIV_LVL = 20;
const isPivot = (x, i, L, R, hi) => {
  if (i - L < 0 || i + R >= x.length || !Number.isFinite(x[i])) return false;
  for (let k = i - L; k <= i + R; k++) {
    if (k === i) continue;
    if (!Number.isFinite(x[k])) return false;
    const d = hi ? x[i] - x[k] : x[k] - x[i];
    if (k < i ? d < 0 : d <= 0) return false;
  }
  return true;
};

/** 回傳 [{ kind:'bear'|'bull', i, prev, osc, prevOsc, px, prevPx, confirm }]；i／prev＝兩個 pivot 的 bar index，confirm＝確認那根（i＋R） */
export function ericDivergence({ h, l }, osc, { L = DIV_L, R = DIV_R, minGap = DIV_MIN_GAP, maxGap = DIV_MAX_GAP, lvl = DIV_LVL } = {}) {
  const out = [], th = Math.max(lvl, 0.0001);
  let pHi = null, pLo = null;
  for (let i = 0; i + R < osc.length; i++) {
    if (isPivot(osc, i, L, R, true)) {
      const cur = { i, osc: osc[i], px: h[i] };
      if (pHi && i - pHi.i >= minGap && i - pHi.i <= maxGap && pHi.osc >= th && cur.osc < pHi.osc && cur.px > pHi.px)
        out.push({ kind: 'bear', i, prev: pHi.i, osc: cur.osc, prevOsc: pHi.osc, px: cur.px, prevPx: pHi.px, confirm: i + R });
      pHi = cur;
    }
    if (isPivot(osc, i, L, R, false)) {
      const cur = { i, osc: osc[i], px: l[i] };
      if (pLo && i - pLo.i >= minGap && i - pLo.i <= maxGap && pLo.osc <= -th && cur.osc > pLo.osc && cur.px < pLo.px)
        out.push({ kind: 'bull', i, prev: pLo.i, osc: cur.osc, prevOsc: pLo.osc, px: cur.px, prevPx: pLo.px, confirm: i + R });
      pLo = cur;
    }
  }
  return out;
}
