// 插件端「開單成功後寫復盤快照」的共用入口（order.js／rebalance.js 呼叫）。失敗不影響下單。
import { STRATEGIES } from '../core/strategies.js';
import { insightAt } from '../insight.js';
import { barsOf } from './snapshot.js';
import { writeSnapshot } from './store.js';

/**
 * o: { strat, side, type, px, qty, equity, riskPct, lev, stop, tp, stopSrc, tpSrc, tag, ev?, view?, target?, mult? }
 *   ev＝帶入的 entry 事件（有 view／ts／id），view 缺省取 ev.view。
 */
export async function recordPlugin(ctx, o) {
  try {
    const ent = STRATEGIES[o.strat], view = o.view || (o.ev && o.ev.view) || null, tf = ent ? ent.s.tf : ctx.tf;
    const ref = o.ev && Number.isFinite(o.ev.ref) ? o.ev.ref : o.px;
    const conditions = ent && view ? insightAt(ent, view, { state: 'flat' }, ref, { target: o.target, mult: o.mult }).rows : [];
    const st = ctx.R && ctx.R.status;
    return await writeSnapshot(ctx.app, ctx.settings, {
      id: `real|${o.tag}`, kind: 'real', source: 'plugin', strat: o.strat, sym: ctx.sym, tf, side: o.side, opened_at: Date.now(), tag: o.tag,
      entry: { type: o.type, px: o.px, qty: o.qty, notional: o.px * o.qty, risk_pct: o.riskPct, equity: o.equity, leverage: o.lev },
      protect: { stop: o.stop, tp: o.tp, stop_src: o.stopSrc, tp_src: o.tpSrc },
      gate: st && st.gate, conditions, view: view || {}, bars: barsOf(ctx.D && (ctx.D[tf] || ctx.D[ctx.tf]), 50),
    }, { chart: ctx.chart });
  } catch (e) { console.warn('[edge-review] capture failed', e); return null; }
}
