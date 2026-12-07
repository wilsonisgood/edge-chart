import { Setting } from 'obsidian';
import { STRATEGIES } from '../core/strategies.js';
import { atr } from '../core/indicators.js';
import { insight, insightAt, fmt, pct, sgn } from '../insight.js';
import { fin, tstr } from './common.js';
import { SETTING_SECTIONS } from '../settings.js';

SETTING_SECTIONS.push((c, plugin) => {
  const s = plugin.settings;
  new Setting(c).setName('影子假設權益（U）').setDesc('沒有 API key（或讀不到權益）時，影子倉位大小與金額用這個權益估算；預設 1000')
    .addText((t) => t.setValue(String(s.shadowEquity ?? 1000)).onChange(async (v) => { if (+v > 0) { s.shadowEquity = +v; await plugin.saveSettings(); } }));
});

const u = (x) => `${x >= 0 ? '+' : '−'}${fmt(Math.abs(x), 2)} U`;
const dirTxt = (sd) => (sd === 1 ? '多' : '空');

/** 權益與來源：有 key 且抓到就用真實權益，否則設定的假設權益 */
function equityOf(ctx) {
  if (ctx.hasKeys && fin(ctx.equity) && ctx.equity > 0) return { eq: ctx.equity, assumed: false };
  const a = ctx.settings.shadowEquity; return { eq: fin(+a) && +a > 0 ? +a : 1000, assumed: true };
}
const eqTag = (e) => (e.assumed ? `（假設權益 ${fmt(e.eq, 0)} U）` : `（權益 ${fmt(e.eq, 1)} U）`);

/** METHOD §2：權益 × 風險% ÷ |進場 − 停損|，名目上限 0.9 × 槓桿 × 權益 */
export function sizeOf(eq, riskPct, lev, entry, stop) {
  const dist = Math.abs(entry - stop); if (!(dist > 0) || !(entry > 0)) return null;
  const raw = (eq * riskPct / 100) / dist, cap = (0.9 * lev * eq) / entry, qty = Math.min(raw, cap);
  return { qty, notional: qty * entry, capped: raw > cap, dist };
}

function condRows(box, rows, hint) {
  for (const r of rows) {
    const d = box.createDiv({ cls: `edge-cond ${r.ok === true ? 'ok' : r.ok === false ? 'no' : ''}` });
    d.createSpan({ cls: 'edge-mark', text: r.ok === true ? '✓' : r.ok === false ? '✗' : '·' }); d.appendText(r.text);
  }
  if (hint) box.createDiv({ cls: 'edge-hint', text: `→ ${hint}` });
}
/** 收合區塊（預設 open）。使用者開關過就記住（key 預設＝title），每秒重畫也不會被打回預設 */
const foldState = new Map();
function fold(box, title, rows, hint, open, key = title) {
  if (!rows.length && !hint) return;
  if (foldState.has(key)) open = foldState.get(key);
  const det = box.createEl('details', { cls: 'edge-fold', attr: open ? { open: '' } : {} });
  det.addEventListener('toggle', () => foldState.set(key, det.open));
  det.createEl('summary', { text: title });
  condRows(det, rows, hint);
}

function holding(box, ctx, st, ent, sh) {
  const s = ctx.settings, px = ctx.px, sd = sh.state === 'long' ? 1 : -1, evs = (ctx.R.events || []);
  const entEv = [...evs].reverse().find((e) => e.kind === 'entry' && e.ts <= sh.entry_ts);
  const fillEv = [...evs].reverse().find((e) => e.kind === 'fill' && e.ts === sh.entry_ts);
  const stop0 = fin((fillEv || entEv || {}).stop) ? (fillEv || entEv).stop : sh.stop;
  const trailed = fin(sh.stop) && Math.abs(sh.stop - stop0) > 1e-9 * Math.max(1, Math.abs(stop0));
  const e = equityOf(ctx), riskPct = s.risk[ctx.strat] ?? s.risk.default, lev = s.leverage;
  const sz = sizeOf(e.eq, riskPct, lev, sh.entry, stop0);
  const d = box.createDiv({ cls: 'edge-sh-pos' });
  const L = (t, cls) => d.createDiv({ cls: `edge-line ${cls || ''}`, text: t });
  L(`影子${dirTxt(sd)}　進場 ${fmt(sh.entry)}　${fin(sh.entry_ts) ? tstr(sh.entry_ts) : ''}`);
  if (entEv && entEv.view) {
    const ins = insightAt(ent, entEv.view, { state: sh.state }, fin(entEv.ref) ? entEv.ref : entEv.px, {});
    fold(d, `開倉條件（${tstr(entEv.ts)} 收盤那根）`, ins.rows, '', true, '開倉條件');
  }
  if (!sz) { L('倉位：進場與停損距離為 0，無法估算'); return; }
  L(`倉位 ${fmt(sz.qty, 4)}　名目 ${fmt(sz.notional, 1)} U ${eqTag(e)}`, 'edge-sh-size');
  d.createDiv({ cls: 'edge-muted', text: `＝ 權益 ${fmt(e.eq, 0)} × 風險 ${riskPct}% ÷ 停損距離 ${fmt(sz.dist)}；名目上限 0.9 × ${lev}x${sz.capped ? '（已套用上限）' : ''}` });
  if (fin(sh.stop)) {
    const pnl = sd * (sh.stop - sh.entry) * sz.qty;
    L(`停損 ${fmt(sh.stop)}（距現價 ${sgn(sh.stop / px - 1)}）${trailed ? `，已移動（初始 ${fmt(stop0)}）` : ''}　觸發 ${pnl < 0 ? `虧損 ${fmt(-pnl, 2)} U` : `鎖利 ${u(pnl)}`}`);
  }
  if (fin(sh.tp)) L(`停利 ${fmt(sh.tp)}（距現價 ${sgn(sh.tp / px - 1)}）　觸發 ${u(sd * (sh.tp - sh.entry) * sz.qty)}`);
  else {
    let tp = sh.entry + sd * s.tpR * sz.dist; if (sd === -1) tp = Math.max(tp, sh.entry * 0.05);
    L(`規格無停利；真錢單會掛遠端 ${s.tpR}R ＝ ${fmt(tp)}（${u(sd * (tp - sh.entry) * sz.qty)}）`);
  }
  if (fin(px)) {
    const up = sd * (px - sh.entry) * sz.qty, r = sd * (px - sh.entry) / sz.dist;
    L(`現價 ${fmt(px)}　未實現 ${u(up)}（${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R）`, up >= 0 ? 'edge-ok' : 'edge-bad');
  }
}

function exposure(box, ctx, st, ent) {
  const s = ctx.settings, px = ctx.px, mult = s.expoMult[ctx.strat] ?? 1, tgt = st.target;
  const e = equityOf(ctx), acct = tgt * mult;
  const d = box.createDiv({ cls: 'edge-sh-pos' });
  d.createDiv({ cls: 'edge-line', text: `目標曝險 ${pct(tgt)}${mult !== 1 ? `　× ${mult} ＝ 帳戶 ${pct(acct)}` : ''}　名目 ${fmt(acct * e.eq, 1)} U ${eqTag(e)}` });
  const D1 = ctx.D && ctx.D['1d'];
  if (acct > 0 && D1 && D1.c && D1.c.length > 15 && fin(px)) {
    const a = atr(D1.h, D1.l, D1.c, 14), av = a[a.length - 1];
    if (fin(av) && av > 0) {
      const sl = px - s.slAtr * av, tp = px + s.tpAtr * av, q = acct * e.eq / px;
      d.createDiv({ cls: 'edge-line', text: `停損 ${fmt(sl)}（${sgn(sl / px - 1)}，約 −${fmt(q * (px - sl), 2)} U）　停利 ${fmt(tp)}（${sgn(tp / px - 1)}，約 +${fmt(q * (tp - px), 2)} U）　（以現價估，${s.slAtr}／${s.tpAtr} × 日線 ATR14）` });
    }
  }
}

/** 影子（模擬）狀態。回傳 { cdEl }，view.tick() 每秒更新 cdEl。 */
export function renderShadow(box, ctx) {
  const st = ctx.R && ctx.R.status;
  if (!st) return { cdEl: null };
  const px = ctx.px, s = ctx.settings;
  const ent = STRATEGIES[ctx.strat], sh = st.shadow || {};
  const ins = insight(ent, ctx.R, px, { mult: s.expoMult[ctx.strat] });
  if (sh.state === 'long' || sh.state === 'short') {
    box.createDiv({ cls: 'edge-line', text: `${st.gate}` });
    holding(box, ctx, st, ent, sh);
  } else if (sh.state === 'pending') {
    const evs = ctx.R.events || [], entEv = [...evs].reverse().find((e) => e.kind === 'entry');
    box.createDiv({ cls: 'edge-line', text: `${st.gate}｜影子掛單 ${dirTxt(sh.side)} ${fin(sh.px) ? `限價 ${fmt(sh.px)}` : '市價單（下一根開盤成交）'}${entEv && fin(entEv.expire_ts) ? `　有效到 ${tstr(entEv.expire_ts)}` : ''}` });
    condRows(box, ins.rows, ins.hint);
  } else if (sh.state === 'exposure') {
    box.createDiv({ cls: 'edge-line', text: `${st.gate}｜目標曝險 ${pct(st.target)}` });
    exposure(box, ctx, st, ent);
    condRows(box, ins.rows, ins.hint);
  } else {
    box.createDiv({ cls: 'edge-line', text: `${st.gate}｜影子空手` });
    condRows(box, ins.rows, ins.hint);
  }
  return { cdEl: box.createDiv({ cls: 'edge-muted' }) };
}
