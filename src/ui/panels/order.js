import { Notice } from 'obsidian';
import { roundStep, makeTag } from '../../binance.js';
import { recordPlugin } from '../../review/capture.js';
import { ConfirmModal, fmt, isExpo, tstr } from '../common.js';
import { render as renderRebalance } from './rebalance.js';

export async function render(p, ctx) {
  const s = ctx.settings;
  const mode = s.mode.toUpperCase();
  p.createDiv({ cls: s.mode === 'live' ? 'edge-danger' : 'edge-muted', text: s.mode === 'live' ? '🔥 正式盤（真錢）' : `🧪 ${mode}` });
  if (!ctx.hasKeys) { p.createDiv({ text: '先到「設定 › Edge Chart」填 API key／secret。' }); return; }
  if (ctx.offSpec) p.createDiv({ cls: 'edge-danger', text: `⚠️ 規格外：${ctx.strat} 的規格標的是 ${ctx.ent.sym}，在 ${ctx.sym} 沒驗證過。這裡只能手動下單（標記 MAN），不依目標調倉。` });
  if (isExpo(ctx.strat) && !ctx.manual && !ctx.offSpec) return renderRebalance(p, ctx);
  if (isExpo(ctx.strat) && !ctx.offSpec) p.createEl('button', { text: '← 回到依目標調倉' }).onclick = () => ctx.setManual(false);
  const f = { side: 1, type: 'MARKET', price: '', stop: '', tp: '', risk: s.risk[ctx.strat] ?? s.risk.default, lev: s.leverage, iso: s.isolated };
  let pre = ctx.takePrefill();
  if (pre && pre.kind === 'rebalance') pre = null;
  const tagStrat = pre && !ctx.offSpec ? ctx.strat : 'MAN'; // 由訊號帶入 ⇒ 該策略；純手動或規格外 ⇒ MAN
  if (pre) {
    f.side = pre.side; f.type = pre.order; f.price = pre.order === 'LIMIT' ? +pre.px.toFixed(6) : '';
    f.stop = pre.stop; f.tp = pre.tp || '';
    if (pre.atr && pre.stop_k && pre.order === 'MARKET' && ctx.live) { // 市價：停損以現價重算
      f.stop = ctx.live.c - pre.side * pre.stop_k * pre.atr; if (pre.tp_k) f.tp = ctx.live.c + pre.side * pre.tp_k * pre.atr;
    }
    if (f.tp === '' || !pre.tp) {
      const ent = f.type === 'LIMIT' ? +f.price : (ctx.live ? ctx.live.c : pre.px);
      if (!pre.tp_k) f.tp = ent + pre.side * s.tpR * Math.abs(ent - f.stop);
      f.tp = pre.side === -1 ? Math.max(f.tp, ent * 0.05) : f.tp;
    }
    p.createDiv({ cls: 'edge-muted', text: `已帶入 ${tstr(pre.ts)} 的訊號` + (pre.tp_k ? '' : `；規格無停利 ⇒ 遠端 ${s.tpR}R`) + (pre.expire_ts ? `（限價有效到 ${tstr(pre.expire_ts)}）` : '') });
    if (pre.expire_ts && Date.now() > pre.expire_ts) p.createDiv({ cls: 'edge-danger', text: '⚠️ 這個限價訊號已過期（規格：4 根 30m 內沒穿過就撤），照規格不該再下' });
    else if (!pre.expire_ts && Date.now() - pre.ts > 15 * 60e3) p.createDiv({ cls: 'edge-danger', text: `⚠️ 訊號已過 ${Math.round((Date.now() - pre.ts) / 60e3)} 分鐘，市價追進的價格與規格不同` });
  }
  const grid = p.createDiv({ cls: 'edge-form' });
  const row = (label) => { const r = grid.createDiv({ cls: 'edge-frow' }); r.createSpan({ text: label }); return r; };
  const seg = (r, opts, get, set) => {
    const w = r.createDiv({ cls: 'edge-seg' });
    for (const [v, t] of opts) { const b = w.createEl('button', { text: t, cls: get() === v ? 'is-active' : '' }); b.onclick = () => { set(v); w.querySelectorAll('button').forEach((x) => x.removeClass('is-active')); b.addClass('is-active'); calc(); }; }
  };
  seg(row('方向'), [[1, '做多'], [-1, '做空']], () => f.side, (v) => { f.side = v; });
  seg(row('類型'), [['MARKET', '市價'], ['LIMIT', '限價']], () => f.type, (v) => { f.type = v; });
  const num = (label, key, ph) => { const i = row(label).createEl('input', { type: 'number', value: f[key] === '' ? '' : String(+(+f[key]).toPrecision(8)), attr: { inputmode: 'decimal', placeholder: ph || '' } }); i.oninput = () => { f[key] = i.value; calc(); }; return i; };
  num('限價', 'price', '市價免填');
  num('停損', 'stop', '必填');
  const tpIn = num('停利', 'tp', '必填');
  const rb = tpIn.parentElement.createEl('button', { text: `${s.tpR}R` });
  rb.onclick = () => { // 由進場與停損算遠端停利
    const ent = f.type === 'LIMIT' ? +f.price : (ctx.live ? ctx.live.c : NaN), st = +f.stop;
    if (!(ent > 0 && st > 0)) { new Notice('先填停損（限價單也要先填限價）'); return; }
    let v = ent + f.side * s.tpR * Math.abs(ent - st); if (f.side === -1) v = Math.max(v, ent * 0.05);
    f.tp = v; tpIn.value = String(+v.toPrecision(8)); calc();
  };
  num('風險 %', 'risk');
  num('槓桿', 'lev');
  const isoR = row('逐倉'); const iso = isoR.createEl('input', { type: 'checkbox' }); iso.checked = f.iso; iso.onchange = () => { f.iso = iso.checked; };
  const prev = p.createDiv({ cls: 'edge-preview', text: '計算中…' });
  const send = p.createEl('button', { text: '送出', cls: 'mod-cta edge-send' });

  let eq = NaN, flt = null;
  try { [eq, flt] = await Promise.all([ctx.api.equity(), ctx.api.filters(ctx.sym)]); } catch (e) { prev.setText(`⚠️ 讀帳戶失敗：${e.message}`); }
  let plan = null;
  const calc = () => {
    plan = null;
    const last = ctx.live ? ctx.live.c : NaN;
    const entry = f.type === 'LIMIT' ? +f.price : last, stop = +f.stop, tp = f.tp === '' ? NaN : +f.tp;
    const errs = [];
    if (!(entry > 0)) errs.push('限價未填');
    if (!(stop > 0)) errs.push('停損未填');
    if (!(tp > 0)) errs.push('停利未填（每筆單開的時候都要有停損＋停利）');
    if (stop > 0 && entry > 0 && (entry - stop) * f.side <= 0) errs.push('停損在錯的一側');
    if (tp > 0 && entry > 0 && (tp - entry) * f.side <= 0) errs.push('停利在錯的一側');
    if (!flt || !Number.isFinite(eq)) errs.push('帳戶資料未就緒');
    if (errs.length) { prev.setText('⛔ ' + errs.join('；')); return; }
    const dist = Math.abs(entry - stop), qRisk = (+f.risk / 100) * eq / dist, cap = 0.9 * (+f.lev) * eq / entry;
    const qty = roundStep(Math.min(qRisk, cap), f.type === 'MARKET' ? flt.mktStep : flt.step, 'down');
    const px = f.type === 'LIMIT' ? roundStep(entry, flt.tick, 'nearest') : null;
    const sl = roundStep(stop, flt.tick, 'nearest'), tpp = roundStep(tp, flt.tick, 'nearest');
    if (qty < flt.minQty || qty * entry < flt.minNotional) { prev.setText(`⛔ 數量 ${qty} 低於最小下單量／名目`); return; }
    plan = { sym: ctx.sym, side: f.side, type: f.type, qty, px, sl, tp: tpp, lev: +f.lev, iso: f.iso };
    prev.setText(`${f.side === 1 ? '買' : '賣'} ${qty} ${ctx.sym}｜名目 ${fmt(qty * entry, 0)} USDT｜風險 ≈ ${fmt(qty * dist, 2)} USDT（權益 ${fmt(eq, 2)}）${qRisk > cap ? '｜⚠️ 被槓桿上限卡住' : ''}`);
  };
  calc();
  send.onclick = () => {
    calc(); if (!plan) return;
    const lines = [`${plan.side === 1 ? '🟢 做多' : '🔴 做空'} ${plan.sym} ${plan.qty}`, `${plan.type === 'LIMIT' ? `限價 ${plan.px}` : '市價'}　停損 ${plan.sl}　停利 ${plan.tp}`, `槓桿 ${plan.lev}× ${plan.iso ? '逐倉' : '全倉'}`];
    new ConfirmModal(ctx.app, '確認下單', lines, s.mode === 'live' ? '正式盤：會用真錢下單' : null, async () => {
      try {
        await ctx.api.setup(plan.sym, plan.lev, plan.iso);
        const B = plan.side === 1 ? 'BUY' : 'SELL', X = plan.side === 1 ? 'SELL' : 'BUY', tg = () => makeTag('P', tagStrat), entTag = tg();
        const r = plan.type === 'LIMIT' ? await ctx.api.limit(plan.sym, B, plan.qty, plan.px, entTag) : await ctx.api.market(plan.sym, B, plan.qty, false, entTag);
        const msgs = [`✅ ${plan.type === 'LIMIT' ? '已掛限價' : `成交 @ ${r.avgPrice}`}`];
        let stopOk = true;
        try { await ctx.api.conditional(plan.sym, X, 'STOP_MARKET', plan.sl, tg()); msgs.push(`停損 ${plan.sl} 已掛`); } catch (e) { stopOk = false; msgs.push(`⚠️ 停損失敗：${e.message}`); }
        try { await ctx.api.conditional(plan.sym, X, 'TAKE_PROFIT_MARKET', plan.tp, tg()); msgs.push(`停利 ${plan.tp} 已掛`); } catch (e) { msgs.push(`⚠️ 停利失敗（請到「部位」手動補）：${e.message}`); }
        if (!stopOk) { // ⛔ 不留沒有停損的單：市價 ⇒ 立刻平倉；限價 ⇒ 撤單
          try {
            await ctx.api.cancelAll(plan.sym);
            if (plan.type === 'MARKET') await ctx.api.market(plan.sym, X, plan.qty, true);
            msgs.push(plan.type === 'MARKET' ? '⛔ 停損掛不上 ⇒ 已立刻平倉' : '⛔ 停損掛不上 ⇒ 限價單已撤');
          } catch (e) { msgs.push(`⛔⛔ 停損掛不上且自動撤單／平倉失敗，請立刻手動處理：${e.message}`); }
        } else { // 停損已掛好 ⇒ 寫復盤快照（停損掛不上而撤單／平倉的不寫）
          const fill = plan.type === 'LIMIT' ? plan.px : (+r.avgPrice || (ctx.live ? ctx.live.c : plan.sl));
          recordPlugin(ctx, { strat: tagStrat, side: plan.side, type: plan.type, px: fill, qty: plan.qty, equity: eq, riskPct: +f.risk, lev: plan.lev,
            stop: plan.sl, tp: plan.tp, stopSrc: pre ? (pre.stop_k ? `規格 ${pre.stop_k}×ATR` : '訊號停損') : '手動', tpSrc: pre && pre.tp_k ? `規格 ${pre.tp_k}×ATR` : (pre ? `遠端 ${s.tpR}R` : '手動'),
            tag: entTag, ev: pre && pre.id ? pre : null });
        }
        new Notice(msgs.join('\n'), 8000); prev.setText(msgs.join('｜'));
        ctx.refresh(false);
      } catch (e) { new Notice(`⛔ 下單失敗：${e.message}`, 10000); prev.setText(`⛔ ${e.message}`); }
    }).open();
  };
}
