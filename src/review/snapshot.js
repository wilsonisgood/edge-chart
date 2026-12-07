// 復盤快照（純函式，不碰 obsidian／網路）。格式見 feature/20261121/review-schema.md（edge-review/1）。
export const SCHEMA = 'edge-review/1';
export const DEFAULT_DIR = 'EdgeCore/review';
const fin = Number.isFinite;
const num = (x) => (x === null || x === undefined || x === '' || !fin(+x) ? null : +x);
const sideTxt = (s) => (s === 1 ? '多' : '空');
const f = (x, nd) => (!fin(+x) ? '—' : (+x).toLocaleString('en-US', { maximumFractionDigits: nd ?? (Math.abs(x) >= 1000 ? 1 : Math.abs(x) >= 10 ? 2 : 4) }));
const sg = (x, nd = 2) => (!fin(+x) ? '—' : `${x >= 0 ? '+' : '−'}${f(Math.abs(x), nd)}`);

/** D[tf]（{ts,o,h,l,c,v} 欄式陣列）⇒ 最近 n 根 [ts,o,h,l,c,v] */
export function barsOf(d, n = 50) {
  if (!d || !d.ts) return [];
  const out = [], from = Math.max(0, d.ts.length - n);
  for (let i = from; i < d.ts.length; i++) out.push([d.ts[i], d.o[i], d.h[i], d.l[i], d.c[i], d.v[i]]);
  return out;
}

/** 組出完整快照；欄位與順序固定（Python 端同樣的 key 集合）。 */
export function buildSnapshot(o) {
  const en = o.entry || {}, pr = o.protect || {};
  const px = num(en.px), qty = num(en.qty);
  return {
    schema: SCHEMA,
    id: o.id || `${o.kind}|${o.strat}|${o.sym}|${o.opened_at}`,
    kind: o.kind, source: o.source, strat: o.strat, sym: o.sym, tf: o.tf || null, side: o.side,
    opened_at: o.opened_at, tag: o.tag ?? null,
    entry: { type: en.type || 'MARKET', px, qty, notional: num(en.notional) ?? (px && qty ? px * qty : null),
      risk_pct: num(en.risk_pct), equity: num(en.equity), leverage: num(en.leverage) },
    protect: { stop: num(pr.stop), tp: num(pr.tp), stop_src: pr.stop_src ?? null, tp_src: pr.tp_src ?? null },
    gate: o.gate ?? null,
    conditions: (o.conditions || []).map((c) => ({ ok: c.ok === true ? true : c.ok === false ? false : null, text: String(c.text) })),
    view: o.view || {},
    bars: o.bars || [],
    screenshot: o.screenshot ?? null,
    evidence: false,
    outcome: o.outcome || null,
  };
}

/** 平倉結果：缺 pnl_u 時由 exit_px 推；缺 r 時由 pnl ÷ (qty×|進場−停損|) 推。回傳新物件，不改原本。 */
export function applyOutcome(snap, oc) {
  const { px, qty } = snap.entry, st = snap.protect.stop;
  let pnl = num(oc.pnl_u);
  if (pnl === null && num(oc.exit_px) !== null && px && qty) pnl = snap.side * (oc.exit_px - px) * qty;
  const risk = px && qty && st ? qty * Math.abs(px - st) : 0;
  const r = num(oc.r) ?? (pnl !== null && risk > 0 ? pnl / risk : null);
  return { ...snap, outcome: { closed_at: num(oc.closed_at), exit_px: num(oc.exit_px), reason: oc.reason ?? null, pnl_u: pnl, r } };
}

const p2 = (n) => String(n).padStart(2, '0');
export function stamp(ms) { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}${p2(d.getMinutes())}`; }
const safe = (s) => String(s).replace(/[\\/:*?"<>|#^[\]]/g, '-');
/** `YYYY-MM-DD HHmm <策略> <標的> <多|空> <real|shadow>.md` */
export function fileName(snap) { return `${stamp(snap.opened_at)} ${safe(snap.strat)} ${safe(snap.sym)} ${sideTxt(snap.side)} ${snap.kind}.md`; }

export function jsonBlock(snap) { // 數字陣列收成一行，避免 50 根 K 線展開幾百行
  return JSON.stringify(snap, null, 1).replace(/\[\n\s*([-\d.eE+,\s]+?)\n\s*\]/g, (m, b) => `[${b.replace(/\s*\n\s*/g, ' ')}]`);
}

export function toMarkdown(snap) {
  const e = snap.entry, p = snap.protect, o = snap.outcome, q = e.qty, px = e.px;
  const iso = new Date(snap.opened_at).toISOString();
  const L = [
    '---', `schema: ${SCHEMA}`, 'evidence: false', `id: "${snap.id}"`, `kind: ${snap.kind}`, `source: ${snap.source}`,
    `strat: "${snap.strat}"`, `sym: ${snap.sym}`, `side: ${sideTxt(snap.side)}`, `tf: ${snap.tf ?? ''}`, `opened_at: ${iso}`,
    `status: ${o ? 'closed' : 'open'}`, `r: ${o && o.r !== null ? +o.r.toFixed(3) : ''}`, `pnl_u: ${o && o.pnl_u !== null ? +o.pnl_u.toFixed(2) : ''}`,
    'tags: [edge-review]', '---', '',
    `# ${snap.strat} ${snap.sym} ${sideTxt(snap.side)}（${snap.kind === 'real' ? '真錢' : '影子'}／${snap.source === 'bot' ? 'bot' : '插件'}）`, '',
    `- 時間：${stamp(snap.opened_at)}　週期：${snap.tf ?? '—'}　⚠️ 復盤用，不算 edge-core 證據`,
    `- 進場：${e.type === 'LIMIT' ? '限價' : '市價'} ${f(px)} × ${f(q, 6)}　名目 ${f(e.notional, 1)} U　風險 ${f(e.risk_pct, 2)}%　權益 ${f(e.equity, 1)} U　槓桿 ${f(e.leverage, 1)}×`,
  ];
  if (p.stop !== null && px && q) L.push(`- 停損：${f(p.stop)}（${p.stop_src || '—'}）　觸發 ${sg(snap.side * (p.stop - px) * q)} U`);
  if (p.tp !== null && px && q) L.push(`- 停利：${f(p.tp)}（${p.tp_src || '—'}）　觸發 ${sg(snap.side * (p.tp - px) * q)} U`);
  if (snap.gate) L.push(`- 體制：${snap.gate}`);
  if (snap.conditions.length) { L.push('', '## 條件'); for (const c of snap.conditions) L.push(`- ${c.ok === true ? '✓' : c.ok === false ? '✗' : '·'} ${c.text}`); }
  L.push('', '## 結果');
  L.push(o ? `- 平倉 ${o.closed_at ? stamp(o.closed_at) : '—'}　出場 ${f(o.exit_px)}　${o.reason || ''}　損益 ${sg(o.pnl_u)} U　${o.r === null ? '' : `${sg(o.r)}R`}` : '- 進行中（平倉後自動補上）');
  if (snap.screenshot) L.push('', `![[${snap.screenshot}]]`);
  L.push('', '## 完整快照', '```json', jsonBlock(snap), '```', '');
  return L.join('\n');
}

/** 取出筆記裡最後一個 ```json 區塊；找不到或壞掉回 null。 */
export function parseSnapshot(md) {
  const a = md.lastIndexOf('```json');
  if (a < 0) return null;
  const b = md.indexOf('\n```', a + 7);
  try { const s = JSON.parse(md.slice(a + 7, b < 0 ? undefined : b)); return s && s.schema === SCHEMA ? s : null; } catch (e) { return null; }
}

// ── index.json（純函式；store 負責讀寫） ──
export const emptyIndex = () => ({ open: {}, closed: [] });
export function indexAdd(idx, snap, path) {
  const o = { ...idx.open, [snap.id]: { sym: snap.sym, kind: snap.kind, source: snap.source, strat: snap.strat, opened_at: snap.opened_at, path } };
  return { open: o, closed: idx.closed };
}
export function indexClose(idx, id) {
  const { [id]: _, ...rest } = idx.open;
  return { open: rest, closed: [id, ...idx.closed.filter((x) => x !== id)].slice(0, 200) };
}
