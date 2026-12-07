// eric 指標（副圖／疊圖參考，⛔ 不產生訊號）。B = { ts, o, h, l, c, v }（與 core 同格式）。
import { ericSwing, ericSqueeze, ericDivergence } from './swing.js';
import { ericTrend } from './trend.js';
export { ericSwing, ericSqueeze, ericTrend, ericDivergence };

// 與 K 線（低飽和灰）、策略 overlay（藍/橘/粉/青綠…）、EMA 調色盤都錯開：紫＝多、鏽紅＝空
export const ERIC_UP = '#8f7bff', ERIC_DN = '#c2563b', ERIC_PANE = '#4db6ac';
// 背離顏色照 swing_filter.pine：頂背離 color.red、底背離 color.lime
export const DIV_BEAR = '#ff5252', DIV_BULL = '#00e676';
export const ERIC_WARM_BARS = 400; // 根數不足時結果不可信（homodyne／DEMA／HMA 暖機）

/** 趨勢通道：中線＋上下緣（階梯線）；線色取最後一根的多空，colors（1/-1）供逐根著色 */
export function ericOverlays(B) {
  const t = ericTrend(B);
  return [
    { name: '趨勢中線', color: '#a89bd6', data: t.mid, step: true, thin: true },
    { name: '趨勢上緣', color: ERIC_UP, data: t.upper, step: true, thin: true, colors: t.color },
    { name: '趨勢下緣', color: ERIC_UP, data: t.lower, step: true, thin: true, colors: t.color },
  ];
}

/** 副圖描述：波段过滤器 osc（±40 超買賣、0 軸）＋金色柱（gold[i]＝該根亮）＋頂／底背離（divs） */
export function ericPane(B) {
  const { osc } = ericSwing(B);
  return { name: '波段过滤器', series: [{ name: '波段', color: ERIC_PANE, data: osc }], levels: [40, -40, 0], range: [-50, 50], gold: ericSqueeze(B), divs: ericDivergence(B, osc) };
}
