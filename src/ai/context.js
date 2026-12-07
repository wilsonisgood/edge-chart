// AI 評估要送出的資料與系統提示（純函式；不連網、不碰 DOM）。
import { DOC } from '../ui/stratdoc-data.js';
import { insight, fmt, pct } from '../insight.js';
import { sizeOf } from '../ui/shadow.js';
import { stratOf } from '../ui/attrib.js';
import { orderLines } from '../ui/common.js';
import { atr } from '../core/indicators.js';

export const DISCLAIMER = '僅供參考，非投資建議；下單仍以規格與兩段式確認為準';

export const SYSTEM_PROMPT = `你是量化交易面板裡的「現況解讀助手」。使用者會給你一支策略目前的說明、進場條件、影子（模擬）狀態、真錢部位與最近的行情摘要。
請用繁體中文，以條列加簡短段落回答，只解讀現況與風險：
1. 進場條件現在差多少、各條件離成立還有多遠（引用給你的數字，不要自己編數字）。
2. 停損與停利的位置是否合理：距離現價多遠、觸發時的損益、與近期波動（ATR）相比是否太近或太遠。
3. 真錢部位與影子狀態是否一致（方向、倉位、停損停利）；不一致或缺停損／停利要明確指出。
4. 目前最需要留意的風險（例如槓桿、權益占比、行情接近關鍵價位）。
嚴格禁止：給「立刻下單」「現在加碼」「馬上平倉」這類指令式建議；不預測價格；資料沒給的不要猜。資料缺漏就說「資料未提供」。
回答最後一行固定寫：${DISCLAIMER}`;

const fin = Number.isFinite;
const n = (x, d) => (fin(+x) && x !== null && x !== '' ? fmt(x, d) : '—');
const t = (ms) => (fin(ms) ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '—');
const sg = (x) => (fin(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%` : '—');
const u = (x) => (fin(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)} U` : '—');

/** 策略說明（沿用策略說明區塊的資料） */
export function docLines(ctx) {
  const ent = ctx.ent, fn = ent && DOC[ent.s.key];
  if (!fn) return ['（此策略沒有說明資料）'];
  const d = fn(ent.s.P || {}, ctx.settings || {}, ctx.strat, ent);
  return [`摘要：${d.summary}`, `進場：${d.entry}`, `停損：${d.stop.text}`, `停利：${d.tp.text}`, `出場：${d.exit}`, `移動停損：${d.trail}`, `週期與標的：${d.tfSym}`, `預設風險：${d.risk}`];
}

function equityOf(ctx) {
  if (ctx.hasKeys && fin(ctx.equity) && ctx.equity > 0) return { eq: ctx.equity, assumed: false };
  const a = +((ctx.settings || {}).shadowEquity);
  return { eq: fin(a) && a > 0 ? a : 1000, assumed: true };
}

/** gate 與條件列 */
export function conditionLines(ctx) {
  const st = ctx.R && ctx.R.status;
  if (!st) return ['（策略尚未算出狀態）'];
  const s = ctx.settings || {};
  const out = [`gate：${st.gate ?? '—'}`];
  let ins = { rows: [], hint: '' };
  try { ins = insight(ctx.ent, ctx.R, ctx.px, { mult: (s.expoMult || {})[ctx.strat] }); } catch (e) { /* 少了 view 欄位就略過 */ }
  for (const r of ins.rows) out.push(`${r.ok === true ? '[成立]' : r.ok === false ? '[未成立]' : '[資訊]'} ${r.text}`);
  if (ins.hint) out.push(`接下來：${ins.hint}`);
  return out;
}

/** 影子狀態（含 sizeOf 算出的倉位） */
export function shadowLines(ctx) {
  const st = ctx.R && ctx.R.status;
  if (!st) return ['（無影子資料）'];
  const s = ctx.settings || {}, sh = st.shadow || {}, e = equityOf(ctx);
  const risk = (s.risk || {})[ctx.strat] ?? (s.risk || {}).default ?? 0.5, lev = s.leverage ?? 2;
  const eqTxt = `${n(e.eq, 1)} U${e.assumed ? '（假設權益）' : ''}`;
  if (sh.state === 'long' || sh.state === 'short') {
    const sd = sh.state === 'long' ? 1 : -1, evs = (ctx.R.events || []);
    const fillEv = [...evs].reverse().find((x) => x.kind === 'fill' && x.ts === sh.entry_ts);
    const entEv = [...evs].reverse().find((x) => x.kind === 'entry' && x.ts <= sh.entry_ts);
    const stop0 = fin((fillEv || entEv || {}).stop) ? (fillEv || entEv).stop : sh.stop;
    const out = [`影子${sd === 1 ? '多' : '空'}｜進場 ${n(sh.entry)}（${t(sh.entry_ts)}）｜現停損 ${n(sh.stop)}｜停利 ${fin(sh.tp) ? n(sh.tp) : '規格無停利'}`];
    const sz = sizeOf(e.eq, risk, lev, sh.entry, stop0);
    if (sz) {
      out.push(`倉位 ${n(sz.qty, 4)}，名目 ${n(sz.notional, 1)} U（權益 ${eqTxt} × 風險 ${risk}% ÷ 停損距離 ${n(sz.dist)}；槓桿 ${lev}x${sz.capped ? '，已套用名目上限' : ''}）`);
      if (fin(ctx.px)) out.push(`現價 ${n(ctx.px)}，影子未實現 ${u(sd * (ctx.px - sh.entry) * sz.qty)}（${(sd * (ctx.px - sh.entry) / sz.dist).toFixed(2)}R）`);
      if (fin(sh.stop)) out.push(`停損觸發損益 ${u(sd * (sh.stop - sh.entry) * sz.qty)}，距現價 ${sg(sh.stop / ctx.px - 1)}`);
      if (fin(sh.tp)) out.push(`停利觸發損益 ${u(sd * (sh.tp - sh.entry) * sz.qty)}，距現價 ${sg(sh.tp / ctx.px - 1)}`);
    } else out.push('倉位：進場與停損距離為 0，無法估算');
    return out;
  }
  if (sh.state === 'pending') return [`影子掛單 ${sh.side === 1 ? '多' : '空'}，${fin(sh.px) ? `限價 ${n(sh.px)}` : '市價（下一根開盤成交）'}`];
  if (sh.state === 'exposure') {
    const mult = (s.expoMult || {})[ctx.strat] ?? 1;
    return [`曝險型：策略目標 ${pct(st.target)} × 倍數 ${mult} ＝ 帳戶 ${pct(st.target * mult)}，名目約 ${n(st.target * mult * e.eq, 1)} U（權益 ${eqTxt}）`];
  }
  return ['影子空手'];
}

/** 真錢部位：歸屬此策略（掛單標記或 bot 訊號檔）或就是目前標的者 */
export function accountLines(ctx, managed = {}) {
  if (!ctx.hasKeys) return ['（未設定交易所 key，無真錢資料）'];
  const pos = ctx.positions || [], oo = ctx.openOrders || [], ao = ctx.algoOrders || [];
  const out = [`權益：${fin(ctx.equity) ? `${n(ctx.equity, 2)} U` : '—'}（模式 ${ctx.mode ?? '—'}）`];
  const mine = pos.filter((p) => { const g = stratOf(p.symbol, { ...ctx, openOrders: oo, algoOrders: ao }, managed); return g === ctx.strat || p.symbol === ctx.sym; });
  if (!mine.length) { out.push('此策略／此標的沒有真錢部位'); return out; }
  for (const p of mine) {
    const q = +p.positionAmt, dir = q > 0 ? 1 : -1, ent = +p.entryPrice, mk = +p.markPrice, up = +p.unRealizedProfit;
    const lines = orderLines(oo, ao, p.symbol), sl = lines.find((o) => o.kind === 'SL'), tp = lines.find((o) => o.kind === 'TP');
    const g = stratOf(p.symbol, { ...ctx, openOrders: oo, algoOrders: ao }, managed) || '手動／未知';
    const lv = (o, name) => (o ? `${name} ${n(o.price)}（觸發 ${u(Math.abs(q) * (o.price - ent) * dir)}，距標記價 ${sg(o.price / mk - 1)}）` : `${name}：無`);
    out.push(`${p.symbol}｜歸屬 ${g}｜${dir > 0 ? '多' : '空'} ${Math.abs(q)}｜均價 ${n(ent)}｜標記 ${n(mk)}｜未實現 ${u(up)}｜強平價 ${n(p.liquidationPrice)}`);
    out.push(`  ${lv(sl, '停損')}；${lv(tp, '停利')}`);
  }
  return out;
}

/** 策略週期最近 N 根的精簡摘要：收盤序列＋區間高低＋ATR14 */
export function marketLines(ctx, bars = 100) {
  const tf = ctx.ent ? ctx.ent.s.tf : ctx.tf, K = ctx.D && ctx.D[tf];
  if (!K || !K.c || !K.c.length) return ['（沒有 K 線資料）'];
  const m = K.c.length, i0 = Math.max(0, m - bars), c = K.c.slice(i0), h = K.h.slice(i0), l = K.l.slice(i0);
  const d = c.reduce((mx, x) => Math.max(mx, Math.abs(x)), 0) >= 100 ? 1 : 4;
  const a = m > 15 ? atr(K.h, K.l, K.c, 14) : [], av = a[a.length - 1];
  const hi = Math.max(...h), lo = Math.min(...l);
  return [
    `週期 ${tf}，最近 ${c.length} 根（最後一根開盤時間 ${t(K.ts ? K.ts[m - 1] : NaN)}）`,
    `區間最高 ${n(hi)}、最低 ${n(lo)}；ATR(14) ${n(av)}${fin(av) && fin(c[c.length - 1]) ? `（約 ${(av / c[c.length - 1] * 100).toFixed(2)}% 現價）` : ''}；現價 ${n(ctx.px)}`,
    `收盤價序列（舊→新）：${c.map((x) => (+x).toFixed(d)).join(',')}`,
  ];
}

/** 組出送給模型的使用者訊息 */
export function buildUserPrompt(ctx, managed = {}) {
  const sec = (title, lines) => `## ${title}\n${lines.join('\n')}`;
  return [
    `策略 ${ctx.strat}｜標的 ${ctx.sym}｜週期 ${ctx.ent ? ctx.ent.s.tf : ctx.tf}｜現價 ${n(ctx.px)}` + (ctx.offSpec ? `｜⚠️ 規格外：此策略規格標的是 ${ctx.ent.sym}，在 ${ctx.sym} 未經驗證` : ''),
    sec('策略說明', docLines(ctx)),
    sec('目前 gate 與進場條件', conditionLines(ctx)),
    sec('影子（模擬）狀態', shadowLines(ctx)),
    sec('真錢部位與權益', accountLines(ctx, managed)),
    sec('行情摘要', marketLines(ctx)),
  ].join('\n\n');
}
