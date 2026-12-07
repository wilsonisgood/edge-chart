import { STRATEGIES } from '../../core/strategies.js';
import { fmt, pct, tstr } from '../common.js';
import { sizeOf } from '../shadow.js';

const fin = Number.isFinite;
/** 影子結單盈虧：倉位用開倉時的初始停損與影子區塊同一套權益（有 key 用實際，沒有用假設權益）。回傳 {u, r} 或 null */
export function closePnl(e, opener, ctx) {
  if (!opener || !fin(e.px)) return null;
  const entry = fin(e.entry_px) ? e.entry_px : opener.px, stop = opener.stop, side = e.side;
  if (!fin(entry) || !fin(stop) || !(Math.abs(entry - stop) > 0)) return null;
  const s = ctx.settings, eq = ctx.hasKeys && fin(ctx.equity) ? ctx.equity : (s.shadowEquity ?? 1000);
  const sz = sizeOf(eq, s.risk?.[ctx.strat] ?? s.risk?.default ?? 0.5, s.leverage ?? 2, entry, stop); if (!sz) return null;
  const move = side * (e.px - entry);
  return { u: move * sz.qty, r: move / Math.abs(entry - stop) };
}
const sgnU = (x) => `${x >= 0 ? '+' : '−'}${fmt(Math.abs(x), Math.abs(x) >= 100 ? 0 : 2)}`;
const sgnR = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}R`;

export function render(p, ctx) {
  if (!ctx.R) { p.createDiv({ text: '選一支策略才會有訊號。' }); return; }
  const ent = STRATEGIES[ctx.strat];
  p.createDiv({ cls: 'edge-title', text: ent.s.title });
  const ev = ctx.R.events.filter((e) => ['entry', 'exit', 'stop', 'target', 'fill', 'cancel'].includes(e.kind)).slice(-20).reverse();
  if (!ev.length) p.createDiv({ text: '這段歷史沒有事件。' });
  const names = { entry: '進場', exit: '出場', stop: '停損停利', target: '曝險', fill: '成交', cancel: '過期' };
  const lastEntry = ctx.R.events.filter((x) => x.kind === 'entry').slice(-1)[0];
  // 每筆結單對應的開倉事件（A1 取成交 fill，其餘取 entry）：按時間掃一遍
  const openerOf = new Map(); let open = null;
  for (const x of ctx.R.events) {
    if (x.kind === 'entry' && x.order !== 'LIMIT') open = x;
    else if (x.kind === 'fill') open = x;
    else if ((x.kind === 'stop' || x.kind === 'exit') && open) { openerOf.set(x, open); open = null; }
  }
  for (const e of ev) {
    const r = p.createDiv({ cls: 'edge-ev edge-ev1' });
    const side = e.side === 1 ? '多' : e.side === -1 ? '空' : '';
    r.createSpan({ cls: 'edge-ev-t', text: tstr(e.ts) });
    let k = (e.kind === 'stop' ? (e.reason === '停利' ? '停利' : '停損') : names[e.kind]) + (side ? `・${side}` : ''), d = '', full = '';
    if (e.kind === 'entry') d = `${e.order === 'LIMIT' ? '限' : '市'} ${fmt(e.px)}・損 ${fmt(e.stop)}${e.tp ? `・利 ${fmt(e.tp)}` : ''}`;
    else if (e.kind === 'target') { k = e.to === 0 ? '出場' : e.to > e.frm ? '加碼' : '減碼'; d = `${pct(e.frm)} → ${pct(e.to)}　${e.reason.replace(/・?30 日波動 /, '・波動 ')}`; }
    else d = `${fmt(e.px)} ${e.reason || ''}`;
    const kc = e.kind === 'target' ? (e.to === 0 ? 'k-exit' : e.to > e.frm ? 'k-entry' : 'k-stop') : `k-${e.kind}`;
    r.createSpan({ cls: `edge-ev-k ${kc}`, text: k });
    const ds = r.createSpan({ cls: 'edge-ev-d', text: d }); ds.title = full || d;
    if (e.kind === 'stop' || e.kind === 'exit') {
      const pl = closePnl(e, openerOf.get(e), ctx);
      if (pl) { const c = r.createSpan({ cls: `edge-ev-pnl ${pl.u >= 0 ? 'pos' : 'neg'}`, text: `${sgnU(pl.u)} U` }); c.createEl('small', { text: sgnR(pl.r) }); c.title = '影子：倉位依開倉時的初始停損與權益換算'; }
    }
    if (e === lastEntry) { const b = r.createEl('button', { text: '帶入' }); b.onclick = () => ctx.goOrder(e); }
  }
}
