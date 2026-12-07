import { Notice } from 'obsidian';
import { ConfirmModal, fmt } from '../common.js';
import { stratOf, managedMap, UNKNOWN } from '../attrib.js';

// 資料來自 ctx（view.refresh 抓好的全部部位／掛單）；操作後 ctx.refresh 會重畫本分頁
export async function render(p, ctx) {
  const managed = ctx.hasKeys ? await managedMap(ctx) : {}; // 先讀完再畫，避免重畫時疊兩份
  if (!ctx.hasKeys) { p.createDiv({ text: '先到設定填 API key／secret。' }); return; }
  p.createDiv({ cls: 'edge-muted', text: `模式 ${ctx.settings.mode}` });
  if (ctx.acctErr) { p.createDiv({ text: `⚠️ ${ctx.acctErr}` }); return; }
  const pos = ctx.positions, oo = ctx.openOrders, ao = ctx.algoOrders;
  p.createDiv({ cls: 'edge-title', text: `持倉（${pos.length}）` });
  for (const x of pos) {
    const r = p.createDiv({ cls: 'edge-ev' }); const q = +x.positionAmt;
    r.createSpan({ cls: `edge-ev-k ${q > 0 ? 'k-entry' : 'k-stop'}`, text: `${x.symbol} ${q > 0 ? '多' : '空'} ${Math.abs(q)}` });
    r.createSpan({ text: `均價 ${fmt(x.entryPrice)}｜標記 ${fmt(x.markPrice)}｜未實現 ${fmt(x.unRealizedProfit, 2)}｜強平 ${fmt(x.liquidationPrice)}` });
    r.createSpan({ cls: 'edge-strat-tag', text: stratOf(x.symbol, ctx, managed) || UNKNOWN });
    const b = r.createEl('button', { text: '平倉' });
    b.onclick = () => new ConfirmModal(ctx.app, `平倉 ${x.symbol}`, [`市價平掉 ${q}，並撤掉 ${x.symbol} 所有掛單／條件單`], ctx.settings.mode === 'live' ? '正式盤' : null, async () => {
      try { await ctx.api.cancelAll(x.symbol); await ctx.api.market(x.symbol, q > 0 ? 'SELL' : 'BUY', Math.abs(q), true); new Notice(`✅ ${x.symbol} 已平倉`); } catch (e) { new Notice(`⛔ ${e.message}`, 10000); }
      ctx.refresh(false);
    }).open();
  }
  p.createDiv({ cls: 'edge-title', text: `掛單（${oo.length + ao.length}）` });
  for (const o of oo) {
    const r = p.createDiv({ cls: 'edge-ev' });
    r.createSpan({ text: `${o.symbol} ${o.side} ${o.type} ${o.origQty} @ ${o.price !== '0' ? o.price : o.stopPrice}` });
    r.createEl('button', { text: '撤' }).onclick = async () => { try { await ctx.api.cancel(o.symbol, o.orderId); new Notice('已撤'); } catch (e) { new Notice(e.message); } ctx.refresh(false); };
  }
  for (const o of ao) {
    const r = p.createDiv({ cls: 'edge-ev' });
    r.createSpan({ text: `${o.symbol} ${o.side} ${o.orderType || o.type} 觸發 ${o.triggerPrice}${o.closePosition ? '（全平）' : ''}` });
    r.createEl('button', { text: '撤' }).onclick = async () => { try { await ctx.api.cancelAlgo(o.algoId); new Notice('已撤'); } catch (e) { new Notice(e.message); } ctx.refresh(false); };
  }
}
