import { Notice } from 'obsidian';
import { roundStep, makeTag } from '../../binance.js';
import { atr as atrI } from '../../core/indicators.js';
import { STRATEGIES } from '../../core/strategies.js';
import { recordPlugin } from '../../review/capture.js';
import { ConfirmModal, fmt, pct } from '../common.js';

export async function render(p, ctx) {
  const s = ctx.settings, sym = ctx.sym, ent = STRATEGIES[ctx.strat];
  ctx.takePrefill();
  p.createDiv({ cls: 'edge-title', text: `依目標調倉｜${ent.s.title}` });
  const prev = p.createDiv({ cls: 'edge-preview', text: '計算中…' });
  let plan = null;
  try {
    const [eq, flt, pos, d1] = await Promise.all([ctx.api.equity(), ctx.api.filters(sym), ctx.api.positions(), ctx.api.klines(sym, '1d', 60)]);
    const last = ctx.live ? ctx.live.c : await ctx.api.price(sym);
    const P = pos.find((x) => x.symbol === sym), cur = P ? +P.positionAmt : 0, avg = P ? +P.entryPrice : 0;
    const a = atrI(d1.h, d1.l, d1.c, 14), atrD = a[a.length - 1];
    const mult = s.expoMult[ctx.strat] ?? 1, target = ctx.R.status.target;
    const tgtQty = roundStep((target * mult * eq) / last, flt.mktStep, 'down');
    const delta = roundStep(tgtQty - cur, flt.mktStep, 'nearest');
    const est = tgtQty > 0 && cur > 0 && delta < 0 ? avg : tgtQty > 0 ? (cur > 0 ? (cur * avg + Math.max(delta, 0) * last) / tgtQty : last) : last;
    const lv = (e) => ({ sl: roundStep(Math.max(e - s.slAtr * atrD, e * 0.5), flt.tick, 'nearest'), tp: roundStep(e + s.tpAtr * atrD, flt.tick, 'nearest') });
    const { sl, tp } = lv(est);
    const problems = [];
    if (cur < 0) problems.push(`${sym} 目前是空單，曝險型只做多；先到「部位」平掉`);
    if (tgtQty > 0 && Math.abs(delta) * last < flt.minNotional) problems.push('調整量低於最小名目，不需要動');
    if (tgtQty === 0 && cur === 0) problems.push('目標 0%、目前也沒有部位，不需要動');
    if (tgtQty > 0 && last <= sl) problems.push('現價已在停損之下');
    plan = { sym, target, mult, eq, last, cur, avg, tgtQty, delta, est, sl, tp, atrD, lv, problems };
    const L = [
      `策略目標 ${pct(target)} × 倍數 ${mult} ＝ 帳戶 ${pct(target * mult)}（權益 ${fmt(eq, 2)} U）`,
      `目前 ${fmt(cur, 6)}（${pct((cur * last) / eq)}）⇒ 目標 ${fmt(tgtQty, 6)}`,
      delta === 0 ? '數量不變' : `${delta > 0 ? '買進' : '賣出'} ${fmt(Math.abs(delta), 6)}（名目 ${fmt(Math.abs(delta) * last, 0)} U）`,
      tgtQty > 0 ? `調完均價約 ${fmt(est)}｜停損 ${fmt(sl)}（−${s.slAtr}×日ATR）｜停利 ${fmt(tp)}（+${s.tpAtr}×日ATR）；日 ATR ${fmt(atrD)}` : '目標 0 ⇒ 全部賣出並撤掉停損停利',
    ];
    prev.empty(); L.forEach((t) => prev.createDiv({ text: t }));
    problems.forEach((t) => prev.createDiv({ cls: 'edge-danger', text: `⛔ ${t}` }));
  } catch (e) { prev.setText(`⚠️ ${e.message || e}`); }
  const send = p.createEl('button', { text: '送出調倉', cls: 'mod-cta edge-send' });
  send.disabled = !plan || plan.problems.length > 0;
  p.createEl('button', { text: '改用手動下單' }).onclick = () => ctx.setManual(true);
  send.onclick = () => {
    if (!plan) return;
    const P = plan, lines = [`${P.sym}：${fmt(P.cur, 6)} → ${fmt(P.tgtQty, 6)}（${P.delta > 0 ? '買' : '賣'} ${fmt(Math.abs(P.delta), 6)}，市價）`,
      P.tgtQty > 0 ? `成交後依實際均價重掛：停損 ≈ ${fmt(P.sl)}　停利 ≈ ${fmt(P.tp)}` : '全部賣出並撤掉停損停利',
      `槓桿 ${s.expoLeverage}× ${s.isolated ? '逐倉' : '全倉'}`];
    new ConfirmModal(ctx.app, '確認調倉', lines, s.mode === 'live' ? '正式盤：會用真錢下單' : null, async () => {
      const msgs = [], tg = () => makeTag('P', ctx.strat), entTag = tg();
      try {
        if (P.tgtQty === 0) {
          await ctx.api.cancelAll(P.sym); await ctx.api.market(P.sym, 'SELL', Math.abs(P.cur), true); msgs.push('✅ 已全部賣出、撤掉停損停利');
        } else {
          if (P.delta > 0) { await ctx.api.setup(P.sym, s.expoLeverage, s.isolated); const r = await ctx.api.market(P.sym, 'BUY', P.delta, false, entTag); msgs.push(`✅ 買進 ${P.delta} @ ${r.avgPrice}`); }
          else if (P.delta < 0) { const r = await ctx.api.market(P.sym, 'SELL', Math.abs(P.delta), true); msgs.push(`✅ 賣出 ${Math.abs(P.delta)} @ ${r.avgPrice}`); }
          // 依成交後的實際均價重掛（先撤舊的）
          let avg = P.est, held = P.tgtQty; try { const np = (await ctx.api.positions()).find((x) => x.symbol === P.sym); if (np && +np.entryPrice > 0) { avg = +np.entryPrice; held = Math.abs(+np.positionAmt); } } catch (e) { /* 用預估 */ }
          const { sl, tp } = P.lv(avg);
          await ctx.api.cancelAll(P.sym);
          let stopOk = true;
          try { await ctx.api.conditional(P.sym, 'SELL', 'STOP_MARKET', sl, tg()); msgs.push(`停損 ${sl} 已掛`); } catch (e) { stopOk = false; msgs.push(`⚠️ 停損失敗：${e.message}`); }
          try { await ctx.api.conditional(P.sym, 'SELL', 'TAKE_PROFIT_MARKET', tp, tg()); msgs.push(`停利 ${tp} 已掛`); } catch (e) { msgs.push(`⚠️ 停利失敗（請到「部位」手動補）：${e.message}`); }
          if (!stopOk) { // ⛔ 不留沒有停損的部位
            try { await ctx.api.cancelAll(P.sym); await ctx.api.market(P.sym, 'SELL', held, true); msgs.push('⛔ 停損掛不上 ⇒ 已全部平倉'); }
            catch (e) { msgs.push(`⛔⛔ 停損掛不上且自動平倉失敗，請立刻手動處理：${e.message}`); }
          } else if (P.delta > 0 && P.cur === 0) { // 由空手開倉且停損已掛好 ⇒ 寫復盤快照（之後的調倉不另寫）
            recordPlugin(ctx, { strat: ctx.strat, side: 1, type: 'MARKET', px: avg, qty: held, equity: P.eq, riskPct: Math.abs(avg - sl) * held / P.eq * 100, lev: s.expoLeverage,
              stop: sl, tp, stopSrc: `${s.slAtr}×日ATR`, tpSrc: `${s.tpAtr}×日ATR`, tag: entTag, view: ctx.R.status.view, target: P.target, mult: P.mult });
          }
        }
      } catch (e) { msgs.push(`⛔ 調倉失敗：${e.message}`); }
      new Notice(msgs.join('\n'), 8000); prev.setText(msgs.join('｜'));
      ctx.invalidateEquity(); ctx.refresh(false);
    }).open();
  };
}
