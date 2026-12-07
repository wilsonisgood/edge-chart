// 真錢（插件下的單）平倉對帳：部位不見了 ⇒ 用 userTrades 算已實現損益與出場均價後補進筆記。
import { applyOutcome } from './snapshot.js';
import { loadIndex, readSnapshot, finishSnapshot } from './store.js';

const GRACE_MS = 30e3, EVERY_MS = 60e3;
let lastRun = 0;

/**
 * 由開倉後的成交算 outcome。trades＝Binance userTrades（{side, price, qty, realizedPnl, commission, commissionAsset, time}）。
 * 只算與進場反方向的成交（平倉單）；沒有任何反向成交 ⇒ null。pnl 已扣 USDT 手續費。
 */
export function computeOutcome(snap, trades) {
  const open = snap.side === 1 ? 'BUY' : 'SELL', ts = (trades || []).filter((t) => +t.time >= snap.opened_at - 1000);
  const cl = ts.filter((t) => t.side !== open);
  if (!cl.length) return null;
  let q = 0, v = 0, pnl = 0, last = 0;
  for (const t of ts) { pnl += +t.realizedPnl - (t.commissionAsset === 'USDT' ? +t.commission : 0); }
  for (const t of cl) { q += +t.qty; v += +t.qty * +t.price; last = Math.max(last, +t.time); }
  const exit = v / q, { stop, tp } = snap.protect, near = (a, b) => b !== null && Math.abs(a / b - 1) < 0.003;
  const reason = near(exit, stop) ? '停損' : near(exit, tp) ? '停利' : '其他（手動平倉／調倉）';
  return applyOutcome(snap, { closed_at: last, exit_px: exit, reason, pnl_u: pnl }).outcome;
}

/** 掃 index.json 的未平倉真錢（插件來源）筆記；每 60 秒最多一次。回傳補上結果的筆數。 */
export async function reconcileReal(ctx, now = Date.now()) {
  if (!ctx.hasKeys || now - lastRun < EVERY_MS) return 0;
  lastRun = now;
  const idx = await loadIndex(ctx.app, ctx.settings), held = new Set((ctx.positions || []).map((p) => p.symbol));
  const pending = new Set((ctx.openOrders || []).filter((o) => o.type === 'LIMIT' && !o.reduceOnly).map((o) => o.symbol));
  let n = 0;
  for (const [id, m] of Object.entries(idx.open)) {
    if (m.kind !== 'real' || m.source !== 'plugin' || held.has(m.sym) || pending.has(m.sym) || now - m.opened_at < GRACE_MS) continue;
    try {
      const snap = await readSnapshot(ctx.app, ctx.settings, m.path); if (!snap) continue;
      const trades = await ctx.api.userTrades(m.sym, m.opened_at);
      const oc = computeOutcome(snap, trades) || (trades.length ? null : { closed_at: now, exit_px: null, reason: '限價未成交（已撤）', pnl_u: 0, r: 0 });
      if (!oc) continue;
      await finishSnapshot(ctx.app, ctx.settings, id, oc); n++;
    } catch (e) { console.warn('[edge-review] reconcile', id, e); }
  }
  return n;
}
export const _resetThrottle = () => { lastRun = 0; };
