import { fmt, pct, fin, isExpo, sgnPx, orderLines } from './common.js';
import { stratOf, managedMap, cachedManaged, UNKNOWN } from './attrib.js';

const sgnU = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} U`;
let _tok = 0;

/** 真錢區塊：全部標的、依策略分組；曝險型另有「目標 vs 實際」 */
export function renderAccount(box, ctx) {
  if (!ctx.hasKeys) return;
  if (ctx.acctErr) { box.createDiv({ cls: 'edge-danger', text: `⚠️ 讀帳戶失敗：${ctx.acctErr}` }); return; }
  const tok = box._acctTok = ++_tok;
  const draw = (managed) => { box.empty(); drawAccount(box, ctx, managed); };
  const hit = cachedManaged(ctx);
  draw(hit || {});
  if (!hit) managedMap(ctx).then((m) => { if (box._acctTok === tok && Object.keys(m).length) draw(m); }).catch(() => {});
}

function expoLine(acct, ctx) {
  if (!(isExpo(ctx.strat) && ctx.R && fin(ctx.equity)) || ctx.offSpec) return { shown: false, big: false }; // 規格外不算目標
  const px = ctx.px, p = ctx.position, q = p ? +p.positionAmt : 0;
  const mult = ctx.settings.expoMult[ctx.strat] ?? 1, tgt = ctx.R.status.target * mult;
  const tq = (tgt * ctx.equity) / px, cur = (q * px) / ctx.equity, dq = tq - q;
  const big = Math.abs(dq * px) >= 5 && Math.abs(dq) >= Math.max(tq, Math.abs(q)) * 0.05;
  return { big, draw: () => {
    const line = acct.createDiv({ cls: 'edge-line' });
    line.createSpan({ text: `目標 ${pct(tgt)}（${fmt(tq, 4)}）｜實際 ${pct(cur)}（${fmt(q, 4)}）` });
    if (big) {
      line.createSpan({ cls: 'edge-need', text: ` ⇒ 需${dq > 0 ? '買' : '賣'} ${fmt(Math.abs(dq), 4)}` });
      const b = line.createEl('button', { text: '帶入調倉' }); b.onclick = () => ctx.goOrder({ kind: 'rebalance' });
    } else line.createSpan({ cls: 'edge-ok', text: ' ✓ 已對齊' });
  } };
}

function drawAccount(box, ctx, managed) {
  const pos = ctx.positions || [], oo = ctx.openOrders || [], ao = ctx.algoOrders || [];
  const hasAny = pos.length > 0 || oo.length > 0 || ao.length > 0;
  const expo = expoLine(null, ctx);
  if (!hasAny && !expo.big) return; // 沒部位沒掛單 ⇒ 不畫（容器 :empty 會隱藏）
  const acct = box.createDiv({ cls: 'edge-acct' });
  const e2 = expoLine(acct, ctx);
  if (e2.draw && (hasAny || e2.big)) e2.draw();
  if (!hasAny) return;

  // 標的 → 策略分組（部位與只有掛單的標的都列）
  const syms = [...new Set([...pos.map((x) => x.symbol), ...oo.map((o) => o.symbol), ...ao.map((o) => o.symbol)])];
  const groups = new Map();
  for (const sym of syms) {
    const g = stratOf(sym, ctx, managed) || UNKNOWN;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(sym);
  }
  const names = [...groups.keys()].sort((a, b) => (a === UNKNOWN) - (b === UNKNOWN) || a.localeCompare(b));
  for (const name of names) {
    const grp = acct.createDiv({ cls: 'edge-acct-grp' });
    const h = grp.createDiv({ cls: 'edge-acct-grp-h', text: name });
    h.createSpan({ cls: 'edge-muted', text: `${groups.get(name).length} 個標的` });
    for (const sym of groups.get(name)) {
      const x = pos.find((p) => p.symbol === sym), lines = orderLines(oo, ao, sym);
      const row = grp.createDiv({ cls: 'edge-acct-row' });
      if (!x) { row.createDiv({ cls: 'edge-line', text: `${sym}｜無部位，掛單 ${lines.length} 張` }); continue; }
      const q = +x.positionAmt, dir = q > 0 ? 1 : -1, n = Math.abs(q), ent = +x.entryPrice, mk = +x.markPrice, up = +x.unRealizedProfit;
      const l1 = row.createDiv({ cls: 'edge-line' });
      l1.createSpan({ text: `${sym} ${dir > 0 ? '多' : '空'} ${n}｜均價 ${fmt(ent)}｜標記 ${fmt(mk)}｜未實現 ` });
      l1.createSpan({ cls: up >= 0 ? 'edge-pos-up' : 'edge-pos-dn', text: sgnU(up) });
      const sl = lines.find((o) => o.kind === 'SL'), tp = lines.find((o) => o.kind === 'TP');
      const miss = [!sl && '停損', !tp && '停利'].filter(Boolean);
      if (miss.length) row.createDiv({ cls: 'edge-danger edge-acct-sub', text: `⚠️ 這個部位沒有${miss.join('、')}單（到「部位」或重新調倉補掛）` });
      const lv = (o, label) => `${label} ${fmt(o.price)}（${sgnPx(mk, o.price)}，觸發 ${sgnU(n * (o.price - ent) * dir)}）`;
      const parts = [sl && lv(sl, '停損'), tp && lv(tp, '停利')].filter(Boolean);
      if (parts.length) row.createDiv({ cls: 'edge-muted edge-acct-sub', text: `交易所 ${parts.join('｜')}` });
    }
  }
}
