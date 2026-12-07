// 條件組合器的條件目錄（JS 專屬實驗功能；不屬 edge-core 規格、不比 parity）。
// 從 core/strategies.js 各策略 simulate 的判斷抽出可重用的判斷式；⛔ 不改 strategies.js、不影響任何策略訊號。
//
// 每個條件：{ id, cat, label, desc, roles, event, src, needs, compute(D, tf, P) -> { long: bool[], short: bool[] } }
//   long[i]  ＝ 條件的「多方讀法」在顯示週期 tf 第 i 根（已收盤）收盤時成立
//   short[i] ＝ 鏡像的「空方讀法」；無方向的條件（ADX、久盤…）兩者相同
//   src     ＝ 條件原生週期（null ＝ 跟顯示週期）；原生序列以 alignClosed 對到顯示週期（只用已收盤）
//   event   ＝ true 表示「這根才發生」（翻向、上穿…）；低週期事件換到高週期時，該根期間內任一根發生都算
//   needs   ＝ {週期: 根數}；'$tf' 代表顯示週期
// 角色語意（simulate.js）：趨勢 AND 決定可做方向；入場 AND 觸發；出場 OR，且多單看條件的「空方讀法」、空單看「多方讀法」。
import * as I from '../core/indicators.js';
import { STRATEGIES, TF_MS, alignClosed, htfFormingEma } from '../core/strategies.js';
import { ericSwing, ericTrend } from '../eric/index.js';

const fin = Number.isFinite;
const shift1 = (x) => [NaN, ...x.slice(0, -1)];
const P_OF = (name) => ({ ...(STRATEGIES[name].s.P || {}) }); // 唯讀：複製一份
const both = (arr) => ({ long: arr, short: arr });
const dirPair = (dir) => ({ long: dir.map((d) => d === 1), short: dir.map((d) => d === -1) });
const flipPair = (dir) => ({ long: dir.map((d, i) => i > 0 && d === 1 && dir[i - 1] === -1), short: dir.map((d, i) => i > 0 && d === -1 && dir[i - 1] === 1) });
const cross = (a, b) => a.map((x, i) => i > 0 && fin(x) && fin(b[i]) && fin(a[i - 1]) && fin(b[i - 1]) && x > b[i] && a[i - 1] <= b[i - 1]);

export const CATS = [
  { key: 'A1', title: 'A1 ETH 30m SuperTrend 回調' },
  { key: 'B1a', title: 'B1-a 1h 唐奇安緩衝突破' },
  { key: 'B1b', title: 'B1-b 1h 多週期動能突破' },
  { key: 'B3', title: 'B3 30m 久盤放量突破' },
  { key: 'A3', title: 'A3 4h 體制持倉' },
  { key: 'B2', title: 'B2 日線 SMA200' },
  { key: 'eric', title: 'eric 指標' },
  { key: 'gen', title: '通用' },
];

const GEN_P = { fast: 20, slow: 50, ema_long: 200, atr_len: 14, atr_avg: 50, atr_mult: 1.2, adx_len: 14, adx_min: 25 };
const ERIC_BARS = 600;

// 每個 def：calc(D, src, P) 回傳原生週期的 { long, short }（src 為實際週期）
const DEFS = [
  // ─── A1（P = STRATEGIES.A1.s.P） ───
  { id: 'A1.ema4', cat: 'A1', label: '4h 收 > EMA130', desc: '多：已收盤 4h 收盤 > 4h EMA130；空：< EMA130（A1 方向閘）', roles: ['trend', 'entry', 'exit'], src: '4h', needs: { '4h': 1000 }, P: () => P_OF('A1'),
    calc: (D, s, p) => { const H = D['4h'], e = I.ema(H.c, p.ema_len); return { long: H.c.map((x, i) => fin(e[i]) && x > e[i]), short: H.c.map((x, i) => fin(e[i]) && x < e[i]) }; } },
  { id: 'A1.adx4', cat: 'A1', label: '4h ADX ≥ 20', desc: '無方向：4h ADX(14) ≥ 20（A1 趨勢強度閘）', roles: ['trend', 'entry', 'exit'], src: '4h', needs: { '4h': 1000 }, P: () => P_OF('A1'),
    calc: (D, s, p) => { const H = D['4h'], a = I.adx(H.h, H.l, H.c, p.adx_len); return both(a.map((x) => fin(x) && x >= p.adx_min)); } },
  { id: 'A1.st_dir', cat: 'A1', label: '30m SuperTrend 多／空', desc: '多：SuperTrend(24, 1.75) 方向為多；空：方向為空', roles: ['trend', 'entry', 'exit'], src: '30m', needs: { '30m': 1500 }, P: () => P_OF('A1'),
    calc: (D, s, p) => { const B = D['30m']; return dirPair(I.supertrend(B.h, B.l, B.c, p.st_period, p.st_mult).dir); } },
  { id: 'A1.st_flip', cat: 'A1', label: '30m SuperTrend 翻多／翻空', desc: '事件。多：這根由空翻多；空：這根由多翻空（A1 的出場就是反向翻轉）', roles: ['entry', 'exit'], event: true, src: '30m', needs: { '30m': 1500 }, P: () => P_OF('A1'),
    calc: (D, s, p) => { const B = D['30m']; return flipPair(I.supertrend(B.h, B.l, B.c, p.st_period, p.st_mult).dir); } },

  // ─── B1-a（高週期 EMA 為「含形成中」口徑，同 B1a；PITFALLS 10） ───
  { id: 'B1a.align', cat: 'B1a', label: '收 > 4h EMA56 且 > 1D EMA12', desc: '多：1h 收盤同時高於 4h EMA56 與 1D EMA12（含形成中）；空：同時低於兩者', roles: ['trend', 'entry', 'exit'], src: '1h', needs: { '1h': 1500, '4h': 600, '1d': 300 }, P: () => P_OF('B1a-BTC'),
    calc: (D, s, p) => { const B = D['1h'], cts = B.ts.map((t) => t + TF_MS['1h']); const [e4] = htfFormingEma(cts, B.c, D['4h'], '4h', p.e4), [e1] = htfFormingEma(cts, B.c, D['1d'], '1d', p.e1);
      const ok = (i) => fin(e4[i]) && fin(e1[i]); return { long: B.c.map((x, i) => ok(i) && x > e4[i] && x > e1[i]), short: B.c.map((x, i) => ok(i) && x < e4[i] && x < e1[i]) }; } },
  { id: 'B1a.donch', cat: 'B1a', label: '收 > 前 26 根高 + 0.6ATR', desc: '多：1h 收盤 > 前 26 根最高 + 0.6×ATR(14)；空（鏡像）：< 前 26 根最低 − 0.6×ATR', roles: ['entry', 'exit'], src: '1h', needs: { '1h': 1500 }, P: () => P_OF('B1a-BTC'),
    calc: (D, s, p) => { const { h, l, c } = D['1h'], a = I.atr(h, l, c, p.atr), dh = I.rollExt(shift1(h), p.donch, 'max'), dl = I.rollExt(shift1(l), p.donch, 'min');
      return { long: c.map((x, i) => fin(dh[i]) && fin(a[i]) && x > dh[i] + p.buf * a[i]), short: c.map((x, i) => fin(dl[i]) && fin(a[i]) && x < dl[i] - p.buf * a[i]) }; } },

  // ─── B1-b ───
  ...[['d4', '4h', 'e4', '4h EMA21 方向'], ['d1', '1d', 'e1', '1D EMA16 方向']].map(([k, htf, pk, label]) => ({
    id: `B1b.${k}`, cat: 'B1b', label, desc: `多：1h 收 > ${label.split(' ')[0]} ${label.split(' ')[1]}（含形成中）且 EMA 較前一根已收盤上升；空：反之`, roles: ['trend', 'entry', 'exit'], src: '1h', needs: { '1h': 1500, '4h': 600, '1d': 300 }, P: () => P_OF('B1b-BTC'),
    calc: (D, s, p) => { const B = D['1h'], cts = B.ts.map((t) => t + TF_MS['1h']); const [en, ep] = htfFormingEma(cts, B.c, D[htf], htf, p[pk]); return dirPair(b1bDir(en, ep, B.c)); } })),
  { id: 'B1b.agree', cat: 'B1b', label: '4h 與 1D 方向一致', desc: '多：4h EMA21 與 1D EMA16 方向同為多；空：同為空（B1-b 方向閘）', roles: ['trend', 'entry', 'exit'], src: '1h', needs: { '1h': 1500, '4h': 600, '1d': 300 }, P: () => P_OF('B1b-BTC'),
    calc: (D, s, p) => { const B = D['1h'], cts = B.ts.map((t) => t + TF_MS['1h']); const [a, ap] = htfFormingEma(cts, B.c, D['4h'], '4h', p.e4), [b, bp] = htfFormingEma(cts, B.c, D['1d'], '1d', p.e1);
      const d4 = b1bDir(a, ap, B.c), d1 = b1bDir(b, bp, B.c); return dirPair(d4.map((x, i) => (x !== 0 && x === d1[i] ? x : 0))); } },
  { id: 'B1b.break', cat: 'B1b', label: '收破前 26 根高／低', desc: '多：1h 收 > 前 26 根最高；空：收 < 前 26 根最低', roles: ['entry', 'exit'], src: '1h', needs: { '1h': 1500 }, P: () => P_OF('B1b-BTC'),
    calc: (D, s, p) => { const { h, l, c } = D['1h'], up = I.rollExt(shift1(h), p.lb, 'max'), dn = I.rollExt(shift1(l), p.lb, 'min'); return { long: c.map((x, i) => fin(up[i]) && x > up[i]), short: c.map((x, i) => fin(dn[i]) && x < dn[i]) }; } },
  { id: 'B1b.ema35', cat: 'B1b', label: '1h 收 > EMA35', desc: '多：1h 收 > EMA35；空：< EMA35（B1-b 的出場線：多單在收破 EMA35 時出）', roles: ['trend', 'entry', 'exit'], src: '1h', needs: { '1h': 1500 }, P: () => P_OF('B1b-BTC'),
    calc: (D, s, p) => { const { c } = D['1h'], e = I.ema(c, p.ema_exit); return { long: c.map((x, i) => fin(e[i]) && x > e[i]), short: c.map((x, i) => fin(e[i]) && x < e[i]) }; } },

  // ─── B3 ───
  { id: 'B3.conv', cat: 'B3', label: '久盤', desc: '無方向：96 根區間寬度的 48 根最大值 ≤ 近 2880 根的 25% 分位（B3 的盤整狀態）', roles: ['trend', 'entry', 'exit'], src: '30m', needs: { '30m': 5000 }, P: () => P_OF('B3'),
    calc: (D, s, p) => both(b3Conv(D['30m'], p).conv) },
  { id: 'B3.vol', cat: 'B3', label: '放量（≥ 2× 量中位數）', desc: '無方向：這根成交量 ≥ 2 × 前 96 根成交量中位數', roles: ['entry', 'exit'], event: true, src: '30m', needs: { '30m': 1500 }, P: () => P_OF('B3'),
    calc: (D, s, p) => { const { v } = D['30m'], m = I.rollQuantile(v, p.vol_win, 0.5); return both(v.map((x, i) => i >= 1 && fin(m[i - 1]) && m[i - 1] > 0 && x >= p.vol_mult * m[i - 1])); } },
  { id: 'B3.range', cat: 'B3', label: '收破 96 根區間', desc: '多：收 > 前一根的 96 根最高；空：收 < 前一根的 96 根最低', roles: ['entry', 'exit'], src: '30m', needs: { '30m': 1500 }, P: () => P_OF('B3'),
    calc: (D, s, p) => { const { h, l, c } = D['30m'], hi = I.rollExt(h, p.range_win, 'max'), lo = I.rollExt(l, p.range_win, 'min');
      return { long: c.map((x, i) => i >= 1 && fin(hi[i - 1]) && x > hi[i - 1]), short: c.map((x, i) => i >= 1 && fin(lo[i - 1]) && x < lo[i - 1]) }; } },
  { id: 'B3.volbreak', cat: 'B3', label: '久盤後放量突破', desc: '事件：前一根久盤＋本根放量＋收破區間高（多）／低（空）；即 B3 觸發（不含 armed 一次性旗標）', roles: ['entry'], event: true, src: '30m', needs: { '30m': 5000 }, P: () => P_OF('B3'),
    calc: (D, s, p) => { const B = D['30m'], { conv, wHi, wLo } = b3Conv(B, p), m = I.rollQuantile(B.v, p.vol_win, 0.5);
      const ok = (i) => i >= 1 && conv[i - 1] && fin(m[i - 1]) && m[i - 1] > 0 && B.v[i] >= p.vol_mult * m[i - 1] && wHi[i - 1] > wLo[i - 1];
      return { long: B.c.map((x, i) => ok(i) && x > wHi[i - 1]), short: B.c.map((x, i) => ok(i) && x < wLo[i - 1]) }; } },

  // ─── A3（只用已收盤；A3 本身只做多，空方為鏡像） ───
  { id: 'A3.stack', cat: 'A3', label: '4h EMA21 > 55 > 200', desc: '多：4h EMA21 > EMA55 > EMA200（多頭排列）；空：21 < 55 < 200', roles: ['trend', 'entry', 'exit'], src: '4h', needs: { '4h': 1500 },
    calc: (D) => { const c = D['4h'].c, a = I.emaA0(c, 21), b = I.emaA0(c, 55), d = I.emaA0(c, 200); return { long: c.map((_, i) => a[i] > b[i] && b[i] > d[i]), short: c.map((_, i) => a[i] < b[i] && b[i] < d[i]) }; } },
  { id: 'A3.d1', cat: 'A3', label: '1D 收 > EMA200', desc: '多：已收盤日線收 > 日線 EMA200；空：<', roles: ['trend', 'entry', 'exit'], src: '1d', needs: { '1d': 1000 },
    calc: (D) => { const c = D['1d'].c, e = I.emaA0(c, 200); return { long: c.map((x, i) => x > e[i]), short: c.map((x, i) => x < e[i]) }; } },
  { id: 'A3.regime', cat: 'A3', label: '體制成立', desc: '多：4h 多頭排列且 1D 收 > EMA200（A3 體制）；空：空頭排列且 1D 收 < EMA200', roles: ['trend', 'entry', 'exit'], src: '4h', needs: { '4h': 1500, '1d': 1000 },
    calc: (D) => { const H = D['4h'], c4t = H.ts.map((t) => t + TF_MS['4h']), c = H.c, a = I.emaA0(c, 21), b = I.emaA0(c, 55), d = I.emaA0(c, 200);
      const d1 = D['1d'], e1 = I.emaA0(d1.c, 200), up = alignClosed(c4t, d1.ts, '1d', d1.c.map((x, k) => (x > e1[k] ? 1 : 0))), dn = alignClosed(c4t, d1.ts, '1d', d1.c.map((x, k) => (x < e1[k] ? 1 : 0)));
      return { long: c.map((_, i) => a[i] > b[i] && b[i] > d[i] && up[i] > 0.5), short: c.map((_, i) => a[i] < b[i] && b[i] < d[i] && dn[i] > 0.5) }; } },
  { id: 'A3.wos', cat: 'A3', label: '週線波段近 8 週超賣', desc: '多：近 8 根週線內 eric 波段(v5) 曾 < −40；空（鏡像）：曾 > 40', roles: ['trend', 'entry', 'exit'], src: '1w', needs: { '1w': 500 },
    calc: (D) => { const W = D['1w'], osc = I.swingV5(W.o, W.c, W.v).map((x) => (fin(x) ? x : 0));
      const rec = (f) => osc.map((_, k) => { for (let j = Math.max(0, k - 7); j <= k; j++) if (f(osc[j])) return true; return false; });
      return { long: rec((x) => x < -40), short: rec((x) => x > 40) }; } },

  // ─── B2 ───
  { id: 'B2.sma', cat: 'B2', label: '1D 收 > SMA200', desc: '多：日線收 > SMA200（B2 體制）；空：<', roles: ['trend', 'entry', 'exit'], src: '1d', needs: { '1d': 400 }, P: () => P_OF('B2-BTC'),
    calc: (D, s, p) => { const c = D['1d'].c, m = I.sma(c, p.sma); return { long: c.map((x, i) => fin(m[i]) && x > m[i]), short: c.map((x, i) => fin(m[i]) && x < m[i]) }; } },
  { id: 'B2.lowvol', cat: 'B2', label: '30 日年化波動 < 30%', desc: '無方向：日線 30 日對數報酬年化標準差 < 30%（B2 波動目標）', roles: ['trend', 'entry', 'exit'], src: '1d', needs: { '1d': 400 }, P: () => P_OF('B2-BTC'),
    calc: (D, s, p) => { const c = D['1d'].c, lr = c.map((x, k) => (k ? Math.log(x) - Math.log(c[k - 1]) : NaN)), rv = I.rollStd(lr, p.vol_win).map((x) => x * Math.sqrt(365)); return both(rv.map((x) => fin(x) && x < p.vt)); } },

  // ─── eric（跟顯示週期；暖機約 400 根） ───
  { id: 'eric.trend', cat: 'eric', label: '趋势色多／空', desc: '多：趋势过滤器線色為多；空：為空（HMA±0.6ATR 遲滯）', roles: ['trend', 'entry', 'exit'], src: null, needs: { $tf: ERIC_BARS },
    calc: (D, s) => dirPair(ericTrend(D[s]).color) },
  { id: 'eric.trend_flip', cat: 'eric', label: '趋势色翻多／翻空', desc: '事件。多：這根線色由空翻多；空：由多翻空', roles: ['entry', 'exit'], event: true, src: null, needs: { $tf: ERIC_BARS },
    calc: (D, s) => flipPair(ericTrend(D[s]).color) },
  { id: 'eric.channel', cat: 'eric', label: '收破趋势通道上緣／下緣', desc: '多：收 > 通道上緣（中線＋2ATR50）；空：收 < 下緣', roles: ['trend', 'entry', 'exit'], src: null, needs: { $tf: ERIC_BARS },
    calc: (D, s) => { const B = D[s], t = ericTrend(B); return { long: B.c.map((x, i) => fin(t.upper[i]) && x > t.upper[i]), short: B.c.map((x, i) => fin(t.lower[i]) && x < t.lower[i]) }; } },
  { id: 'eric.swing_os', cat: 'eric', label: '波段 < −40／> 40', desc: '多：波段过滤器 < −40（超賣）；空：> 40（超買）。當出場：多單在 > 40 時出', roles: ['trend', 'entry', 'exit'], src: null, needs: { $tf: ERIC_BARS },
    calc: (D, s) => { const o = ericSwing(D[s]).osc; return { long: o.map((x) => fin(x) && x < -40), short: o.map((x) => fin(x) && x > 40) }; } },
  { id: 'eric.swing_x0', cat: 'eric', label: '波段上穿／下穿 0', desc: '事件。多：波段由 ≤0 上穿到 >0；空：由 ≥0 下穿到 <0', roles: ['entry', 'exit'], event: true, src: null, needs: { $tf: ERIC_BARS },
    calc: (D, s) => { const o = ericSwing(D[s]).osc, z = o.map(() => 0); return { long: cross(o, z), short: cross(z, o) }; } },

  // ─── 通用（跟顯示週期） ───
  { id: 'gen.ema_x', cat: 'gen', label: 'EMA20 上穿／下穿 EMA50', desc: '事件。多：EMA20 由下往上穿過 EMA50；空：由上往下', roles: ['entry', 'exit'], event: true, src: null, needs: { $tf: 400 }, P: () => ({ ...GEN_P }),
    calc: (D, s, p) => { const c = D[s].c, f = I.ema(c, p.fast), w = I.ema(c, p.slow); return { long: cross(f, w), short: cross(w, f) }; } },
  { id: 'gen.ema_up', cat: 'gen', label: 'EMA20 > EMA50', desc: '多：EMA20 在 EMA50 之上；空：之下', roles: ['trend', 'entry', 'exit'], src: null, needs: { $tf: 400 }, P: () => ({ ...GEN_P }),
    calc: (D, s, p) => { const c = D[s].c, f = I.ema(c, p.fast), w = I.ema(c, p.slow); return { long: f.map((x, i) => fin(x) && fin(w[i]) && x > w[i]), short: f.map((x, i) => fin(x) && fin(w[i]) && x < w[i]) }; } },
  { id: 'gen.px_ema', cat: 'gen', label: '收 > EMA200', desc: '多：收盤 > EMA200；空：<', roles: ['trend', 'entry', 'exit'], src: null, needs: { $tf: 600 }, P: () => ({ ...GEN_P }),
    calc: (D, s, p) => { const c = D[s].c, e = I.ema(c, p.ema_long); return { long: c.map((x, i) => fin(e[i]) && x > e[i]), short: c.map((x, i) => fin(e[i]) && x < e[i]) }; } },
  { id: 'gen.atr_exp', cat: 'gen', label: 'ATR 擴張（> 1.2× 均值）', desc: '無方向：ATR(14) > 1.2 × ATR 的 50 根 SMA', roles: ['trend', 'entry', 'exit'], src: null, needs: { $tf: 400 }, P: () => ({ ...GEN_P }),
    calc: (D, s, p) => { const { h, l, c } = D[s], a = I.atr(h, l, c, p.atr_len), m = I.sma(a.map((x) => (fin(x) ? x : 0)), p.atr_avg); return both(a.map((x, i) => fin(x) && fin(m[i]) && m[i] > 0 && x > p.atr_mult * m[i])); } },
  { id: 'gen.adx', cat: 'gen', label: 'ADX ≥ 25', desc: '無方向：ADX(14) ≥ 25（有趨勢）', roles: ['trend', 'entry', 'exit'], src: null, needs: { $tf: 400 }, P: () => ({ ...GEN_P }),
    calc: (D, s, p) => { const { h, l, c } = D[s], a = I.adx(h, l, c, p.adx_len); return both(a.map((x) => fin(x) && x >= p.adx_min)); } },
];

function b1bDir(en, ep, c) { return c.map((ci, i) => (!(fin(en[i]) && fin(ep[i])) ? 0 : ci > en[i] && en[i] > ep[i] ? 1 : ci < en[i] && en[i] < ep[i] ? -1 : 0)); }

function b3Conv(B, p) {
  const wHi = I.rollExt(B.h, p.range_win, 'max'), wLo = I.rollExt(B.l, p.range_win, 'min');
  const rho = wHi.map((hi, k) => { const mid = (hi + wLo[k]) / 2; return fin(mid) && mid > 0 ? (hi - wLo[k]) / mid : NaN; });
  const q = I.rollExt(rho, p.conv_bars, 'max'), thr = I.rollQuantile(q, p.conv_lookback, p.conv_pctl);
  return { conv: q.map((x, k) => fin(x) && fin(thr[k]) && x <= thr[k]), wHi, wLo };
}

/** 原生週期的布林序列 → 顯示週期 tf（只用已收盤；低週期事件在顯示 bar 期間任一根發生即算） */
export function alignBool(arr, srcB, srcTf, dstB, dstTf) {
  const n = dstB.ts.length;
  if (srcTf === dstTf) return arr.slice(0, n).map(Boolean);
  const dms = TF_MS[dstTf], cts = dstB.ts.map((t) => t + dms);
  const v = alignClosed(cts, srcB.ts, srcTf, arr.map((x) => (x ? 1 : 0)));
  return v.map((x) => x === 1);
}
function alignEvent(arr, srcB, srcTf, dstB, dstTf) {
  if (srcTf === dstTf || TF_MS[srcTf] > TF_MS[dstTf]) return alignBool(arr, srcB, srcTf, dstB, dstTf);
  const sms = TF_MS[srcTf], dms = TF_MS[dstTf], out = new Array(dstB.ts.length).fill(false); let j = 0;
  for (let i = 0; i < dstB.ts.length; i++) { // 低週期 bar 收盤落在 (顯示 bar 開盤, 收盤] 之內
    const t0 = dstB.ts[i], t1 = t0 + dms;
    while (j < srcB.ts.length && srcB.ts[j] + sms <= t0) j++;
    for (let k = j; k < srcB.ts.length && srcB.ts[k] + sms <= t1; k++) if (arr[k]) { out[i] = true; break; }
  }
  return out;
}

export const CATALOG = DEFS.map((d) => ({
  ...d,
  /** D＝{週期: K 線}（已收盤），tf＝顯示週期；回傳長度 = D[tf].ts.length 的 { long, short } */
  compute(D, tf, P) {
    const s = d.src || tf, p = P || (d.P ? d.P() : {});
    if (!D[s] || !D[tf]) throw new Error(`條件 ${d.id} 缺 ${D[s] ? tf : s} K 線`);
    const r = d.calc(D, s, p), al = d.event ? alignEvent : alignBool;
    return { long: al(r.long, D[s], s, D[tf], tf), short: al(r.short, D[s], s, D[tf], tf) };
  },
}));
export const COND = Object.fromEntries(CATALOG.map((c) => [c.id, c]));

/** 條件所需 K 線（'$tf' 換成顯示週期） */
export function condNeeds(cond, tf) {
  const out = {};
  for (const [k, n] of Object.entries(cond.needs || {})) { const t = k === '$tf' ? tf : k; out[t] = Math.max(out[t] || 0, n); }
  return out;
}
