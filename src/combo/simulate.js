// 組合指標的影子模擬（純函式，可單測）。⛔ 真錢、⛔ 推播；只監看＋圖上標記＋影子下單。
// 口徑：
//   - 收盤 i：趨勢（AND，決定可做方向）∧ 入場（AND）成立 ⇒ 以收盤價市價進場（同 B1 的 MARKET 口徑）
//   - 停損停利依進場當下算：停損 = 進場 ∓ k×ATR(len)；停利 = 進場 ± r×停損距離（R）或 ± k×ATR(len)
//   - 進場那根不判停損停利；之後每根用 high/low 判，同根同時觸及一律當停損（PITFALLS 9）
//   - 出場條件（OR）在收盤成立就以收盤出場：多單看條件的「空方讀法」、空單看「多方讀法」
//   - 同時只持一筆；當根出場後不在同根再進場
import * as I from '../core/indicators.js';
import { TF_MS } from '../core/strategies.js';
import { COND, condNeeds } from './catalog.js';

const fin = Number.isFinite;
export const COMBO_TFS = ['30m', '1h', '4h', '1d'];
export const EXPERIMENT_NOTE = '實驗：未經 edge-core 驗證，不是證據';
export const DEFAULT_STOP = { type: 'atr', k: 2.5, len: 14 };
export const DEFAULT_TP = { type: 'R', r: 8 };
export const BASE_BARS = 1000;

export function newCombo(o = {}) {
  return { id: `c${Date.now().toString(36)}`, name: '', sym: 'ETHUSDT', tf: '30m', trend: [], entry: [], exit: [],
    stop: { ...DEFAULT_STOP }, tp: { ...DEFAULT_TP }, side: 'both', enabled: true, showOnChart: true, ...o };
}

/** 回傳錯誤訊息陣列；空陣列 ⇒ 可以存 */
export function validateCombo(c) {
  const err = [], pos = (x) => fin(+x) && +x > 0;
  if (!c || typeof c !== 'object') return ['組合格式錯誤'];
  if (!String(c.name || '').trim()) err.push('請填名稱');
  if (!/^[A-Z0-9]{3,20}$/.test(String(c.sym || ''))) err.push('標的格式錯誤（例 ETHUSDT）');
  if (!COMBO_TFS.includes(c.tf)) err.push(`週期只能是 ${COMBO_TFS.join('／')}`);
  if (!['both', 'long', 'short'].includes(c.side)) err.push('方向只能是 both／long／short');
  for (const role of ['trend', 'entry', 'exit']) {
    if (!Array.isArray(c[role])) { err.push(`${role} 必須是陣列`); continue; }
    for (const id of c[role]) { const d = COND[id]; if (!d) err.push(`未知條件 ${id}`); else if (!d.roles.includes(role)) err.push(`「${d.label}」不能當${ROLE_TXT[role]}`); }
  }
  if (!Array.isArray(c.entry) || !c.entry.length) err.push('至少要勾一個入場條件');
  const s = c.stop;
  if (!s || s.type !== 'atr' || !pos(s.k) || !pos(s.len) || !Number.isInteger(+s.len)) err.push('停損必填：ATR 倍數與週期都要是正數（週期為整數）');
  const t = c.tp;
  if (!t || !((t.type === 'R' && pos(t.r)) || (t.type === 'atr' && pos(t.k) && pos(t.len) && Number.isInteger(+t.len)))) err.push('停利必填：R 倍數為正數，或 ATR 倍數與週期為正數');
  return err;
}
export const ROLE_TXT = { trend: '趨勢', entry: '入場', exit: '出場' };

/** 組合需要的 K 線 {週期: 根數}（含顯示週期 BASE_BARS 根與 ATR 暖機） */
export function comboNeeds(c) {
  const out = { [c.tf]: BASE_BARS };
  for (const id of [...c.trend, ...c.entry, ...c.exit]) {
    const d = COND[id]; if (!d) continue;
    for (const [t, n] of Object.entries(condNeeds(d, c.tf))) out[t] = Math.max(out[t] || 0, n);
  }
  return out;
}

const andOf = (rows, n, side) => { const out = new Array(n).fill(true); for (const r of rows) for (let i = 0; i < n; i++) out[i] = out[i] && !!r[side][i]; return out; };
const orOf = (rows, n, side) => { const out = new Array(n).fill(false); for (const r of rows) for (let i = 0; i < n; i++) out[i] = out[i] || !!r[side][i]; return out; };

/** 只用條件序列（已對齊顯示週期）跑模擬；cond = { trend:[{long,short}], entry:[...], exit:[...] } */
export function simulateSeries(B, tf, cond, combo) {
  const { o, h, l, c } = B, n = c.length, ms = TF_MS[tf], cts = B.ts.map((t) => t + ms);
  const stopAtr = I.atr(h, l, c, +combo.stop.len), tpAtr = combo.tp.type === 'atr' ? I.atr(h, l, c, +combo.tp.len) : null;
  const tL = andOf(cond.trend, n, 'long'), tS = andOf(cond.trend, n, 'short');
  const eL = andOf(cond.entry, n, 'long'), eS = andOf(cond.entry, n, 'short');
  const xL = orOf(cond.exit, n, 'short'), xS = orOf(cond.exit, n, 'long'); // 多單看空方讀法、空單看多方讀法
  const canL = combo.side !== 'short', canS = combo.side !== 'long';
  const E = [], trades = []; let pos = null;
  const close = (i, kind, px, reason) => {
    const R = ((px - pos.entry) * pos.side) / pos.risk;
    E.push({ kind, ts: cts[i], side: pos.side, px, stop: pos.stop, tp: pos.tp, reason, entry_px: pos.entry, R });
    trades.push({ side: pos.side, entry_ts: pos.entry_ts, exit_ts: cts[i], entry: pos.entry, exit: px, R, reason });
    pos = null;
  };
  for (let i = 0; i < n; i++) {
    let closedNow = false;
    if (pos && i > pos.i) {
      const sd = pos.side, hitSl = sd === 1 ? l[i] <= pos.stop : h[i] >= pos.stop, hitTp = sd === 1 ? h[i] >= pos.tp : l[i] <= pos.tp;
      if (hitSl) { close(i, 'stop', sd === 1 ? Math.min(o[i], pos.stop) : Math.max(o[i], pos.stop), '停損'); closedNow = true; } // 同根雙觸 ⇒ 停損
      else if (hitTp) { close(i, 'stop', sd === 1 ? Math.max(o[i], pos.tp) : Math.min(o[i], pos.tp), '停利'); closedNow = true; }
      else if ((sd === 1 && xL[i]) || (sd === -1 && xS[i])) { close(i, 'exit', c[i], '出場條件'); closedNow = true; }
    }
    if (pos || closedNow || !(fin(stopAtr[i]) && stopAtr[i] > 0)) continue;
    const sig = canL && tL[i] && eL[i] ? 1 : canS && tS[i] && eS[i] ? -1 : 0;
    if (!sig) continue;
    const px = c[i], risk = +combo.stop.k * stopAtr[i];
    let tpd;
    if (combo.tp.type === 'R') tpd = +combo.tp.r * risk; else { if (!(fin(tpAtr[i]) && tpAtr[i] > 0)) continue; tpd = +combo.tp.k * tpAtr[i]; }
    const stop = px - sig * risk, tp = px + sig * tpd;
    if (sig === -1 && tp <= 0) continue;
    pos = { side: sig, entry: px, stop, tp, risk, i, entry_ts: cts[i] };
    E.push({ kind: 'entry', ts: cts[i], side: sig, px, stop, tp, reason: sig === 1 ? '組合入場（多）' : '組合入場（空）', order: 'MARKET', atr: stopAtr[i] });
  }
  const last = n - 1;
  const shadow = pos ? { state: pos.side === 1 ? 'long' : 'short', entry: pos.entry, stop: pos.stop, tp: pos.tp, entry_ts: pos.entry_ts, R_now: ((c[last] - pos.entry) * pos.side) / pos.risk } : { state: 'flat' };
  return { events: E, trades, stats: stats(trades), shadow, from: B.ts[0], bar_close: cts[last], price: c[last] };
}

/** 統計（只算已平倉）：R 為每筆 (出場 − 進場) × 方向 ÷ 初始停損距離 */
export function stats(trades) {
  const rs = trades.map((t) => t.R), N = rs.length;
  let eq = 0, peak = 0, dd = 0;
  for (const r of rs) { eq += r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  const total = rs.reduce((a, b) => a + b, 0);
  return { trades: N, winRate: N ? rs.filter((r) => r > 0).length / N : NaN, totalR: total, avgR: N ? total / N : NaN, maxDD_R: dd, note: EXPERIMENT_NOTE };
}

/** D＝{週期: K 線}（已收盤，至少含 comboNeeds 的週期） */
export function simulateCombo(combo, D) {
  const B = D[combo.tf];
  if (!B || !B.c.length) throw new Error(`缺 ${combo.tf} K 線`);
  const run = (ids) => ids.map((id) => COND[id].compute(D, combo.tf));
  return simulateSeries(B, combo.tf, { trend: run(combo.trend), entry: run(combo.entry), exit: run(combo.exit) }, combo);
}
