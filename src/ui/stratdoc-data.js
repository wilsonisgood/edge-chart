// 策略說明的文字資料：每支策略一個函式 (P, settings, stratName) => 欄位。數字取自 P／settings，
// 描述逐項對照 src/core/strategies.js 的 simulate；simulate 沒有參數化的常數（A3）才寫在本檔頂端。
import { B3 as B3_STRAT } from '../core/strategies.js';

const SPEC = '規格', USER = '使用者規則';
const num = (x, d = 2) => String(+(+x).toFixed(d));
const riskPct = (s, name) => { const r = (s.risk || {}); const v = r[name] ?? r.default; return v == null ? '—' : `${num(v)}%`; };
const tpRText = (s) => `進場 ± ${num(s.tpR ?? 8)} × 停損距離（設定「遠端停利 R 倍數」）`;
const dirRisk = (s, name) => `每筆風險 ${riskPct(s, name)} 權益（數量 ＝ 權益 × 風險% ÷ |進場 − 停損|，名目上限 0.9 × 槓桿 × 權益）`;
const expoRisk = (s, name) => `帳戶曝險 ＝ 策略目標 × ${num((s.expoMult || {})[name] ?? 1)} 倍`;
const expoStop = (s) => ({ text: `均價 − ${num(s.slAtr ?? 3)} × 日線 ATR(14)；每次調倉依新均價重算重掛`, src: USER });
const expoTp = (s) => ({ text: `均價 + ${num(s.tpAtr ?? 8)} × 日線 ATR(14)；每次調倉依新均價重算重掛`, src: USER });
const needTf = (ent) => (ent ? `${ent.s.tf} 判定；用到 ${Object.keys(ent.s.needs).join('、')} K 線` : '');
const sym = (ent) => (ent ? `${ent.sym}` : '');
const tfSym = (ent, extra = '') => `${sym(ent)}｜${needTf(ent)}${extra}`;

// A3 在 simulate 裡的固定常數（無 P）：4h EMA 21／55／200、1D EMA200、週線超賣門檻 −40、回看 8 週、調倉門檻 0.05
const A3C = { e1: 21, e2: 55, e3: 200, dEma: 200, osc: -40, wk: 8, step: 0.05 };

export const DOC = {
  A1: (P, s, name, ent) => ({
    summary: `30m SuperTrend(${P.st_period}, ${num(P.st_mult)}) 的趨勢方向，與 4h 收盤在 EMA${P.ema_len} 的同側、且 4h ADX(${P.adx_len}) ≥ ${P.adx_min} 同向時，等回調掛限價順勢進場（多空皆可）。`,
    entry: `訊號根收盤 ∓ ${num(P.k_pull)} × ATR(${P.atr_len}) 處掛限價（多單掛在收盤下方、空單在上方）；${P.life} 根 30m 內沒成交就撤單。`,
    stop: { text: `成交價 ∓ ${num(P.k_stop)} × ATR(${P.atr_len})（訊號根的 ATR）`, src: SPEC },
    tp: { text: tpRText(s), src: USER },
    exit: 'SuperTrend 方向翻轉時，以該 30m 收盤價出場。',
    trail: `多單 ＝ 持倉最高價 − ${num(P.k_trail)} × ATR(${P.atr_len})，空單 ＝ 最低價 + ${num(P.k_trail)} × ATR；只往有利方向移動，只換停損單、停利不動。`,
    tfSym: tfSym(ent), risk: dirRisk(s, name),
  }),
  B1a: (P, s, name, ent) => ({
    summary: `1h 收盤突破前 ${P.donch} 根高點加緩衝，且收盤同時站上 4h EMA${P.e4} 與 1D EMA${P.e1} 時順勢做多（只多）。`,
    entry: `收盤 > 前 ${P.donch} 根最高價 + ${num(P.buf)} × ATR(${P.atr})，且收盤 > 4h EMA${P.e4}、> 1D EMA${P.e1}；市價進場。`,
    stop: { text: `進場 − ${num(P.sl)} × ATR(${P.atr})（不低於進場價 × 0.5）`, src: SPEC },
    tp: { text: tpRText(s), src: USER },
    exit: `收盤跌破 4h EMA${P.e4} 或 1D EMA${P.e1}（任一不再站上）時以收盤價出場。`,
    trail: '無。',
    tfSym: tfSym(ent), risk: dirRisk(s, name),
  }),
  B1b: (P, s, name, ent) => ({
    summary: `4h EMA${P.e4} 與 1D EMA${P.e1} 同向（收盤在 EMA 同側且 EMA 斜率同向）時，順向突破前 ${P.lb} 根極值進場（多空皆可）。`,
    entry: `多：收盤 > 前 ${P.lb} 根最高價；空：收盤 < 前 ${P.lb} 根最低價；市價進場。`,
    stop: { text: `進場 ∓ ${num(P.sl, 3)} × ATR(${P.atr})（多單不低於進場價 × 0.5）`, src: SPEC },
    tp: { text: `進場 ± ${num(P.tp, 3)} × ATR(${P.atr})（空單不低於進場價 × 0.5）`, src: SPEC },
    exit: `收盤穿越 1h EMA${P.ema_exit}（多單收盤跌破、空單收盤突破）時以收盤價出場。`,
    trail: '無。',
    tfSym: tfSym(ent), risk: dirRisk(s, name),
  }),
  B3: (P, s, name, ent) => {
    const L = B3_STRAT.LADDER;
    return {
      summary: `價格久盤（近 ${P.conv_bars} 根的 ${P.range_win} 根區間寬度 ≤ 過去 ${P.conv_lookback} 根的 ${Math.round(P.conv_pctl * 100)} 分位）後，放量突破 ${P.range_win} 根區間時順勢進場（多空皆可）。`,
      entry: `前一根仍在久盤，本根成交量 ≥ ${num(P.vol_mult)} × 前 ${P.vol_win} 根中位數，且收盤突破前一根的 ${P.range_win} 根區間上緣（多）或下緣（空）；下一根開盤市價進場；同一段久盤只觸發一次。`,
      stop: { text: '區間另一側（多單＝區間低、空單＝區間高）', src: SPEC },
      tp: { text: tpRText(s), src: USER },
      exit: '沒有固定的訊號出場，靠停損、階梯鎖利與移動停損出場。',
      trail: `階梯鎖利：浮盈達 ${L.map(([m, g]) => `${num(m)}R 鎖 ${num(g)}R`).join('、')}；另外停損追到近 ${P.trail_win} 根的極值（多單＝低點、空單＝高點）。停損只往有利方向移動。`,
      tfSym: tfSym(ent), risk: dirRisk(s, name),
    };
  },
  A3: (P, s, name, ent) => ({
    summary: `4h EMA${A3C.e1} > EMA${A3C.e2} > EMA${A3C.e3} 多頭排列且 1D 收盤 > EMA${A3C.dEma} 時為「體制成立」；成立給 50% 曝險，週線擺盪指標近 ${A3C.wk} 週內曾 < ${A3C.osc}（超賣）再加 50%。只做多。`,
    entry: `每根 4h 收盤重算目標曝險（0 / 50% / 100%）；目標與現況差 ≥ ${num(A3C.step * 100, 0)}% 就市價調整到目標。`,
    stop: expoStop(s), tp: expoTp(s),
    exit: '體制不成立且超賣視窗已過（目標 0）⇒ 出清並撤掉條件單。',
    trail: '無（每次調倉依新均價重算停損停利）。',
    tfSym: tfSym(ent), risk: expoRisk(s, name),
  }),
  A3S0: (P, s, name, ent) => ({
    summary: `4h EMA${A3C.e1} > EMA${A3C.e2} > EMA${A3C.e3} 多頭排列且 1D 收盤 > EMA${A3C.dEma} 時為「體制成立」，滿倉 100% 曝險；不成立就空手（不看週線超賣）。只做多。`,
    entry: `每根 4h 收盤重算目標曝險（0 或 100%）；目標與現況差 ≥ ${num(A3C.step * 100, 0)}% 就市價調整到目標。`,
    stop: expoStop(s), tp: expoTp(s),
    exit: '體制不成立（目標 0）⇒ 出清並撤掉條件單。',
    trail: '無（每次調倉依新均價重算停損停利）。',
    tfSym: tfSym(ent), risk: expoRisk(s, name),
  }),
  B2: (P, s, name, ent) => ({
    summary: `日線收盤站上 SMA${P.sma} 才持有；目標曝險 ＝ min(${Math.round(P.vt * 100)}% ÷ 近 ${P.vol_win} 日年化波動, ${Math.round(P.max_w * 100)}%)。只做多。`,
    entry: `每根日線收盤重算：SMA${P.sma} 之上且原本空手 ⇒ 進到目標；已持有時目標與現況差 ≥ ${Math.round(P.band * 100)}% × 現況才調倉。`,
    stop: expoStop(s), tp: expoTp(s),
    exit: `日線收盤跌破 SMA${P.sma}（目標 0）⇒ 出清並撤掉條件單。`,
    trail: '無（每次調倉依新均價重算停損停利）。',
    tfSym: tfSym(ent), risk: expoRisk(s, name),
  }),
};
