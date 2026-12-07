// 組合影子事件 → 復盤快照（src/review/）。
// 呼叫時機：engine.runCombo() 對「啟用中」的組合重算後，發現比上次多出的 entry／stop／exit 事件（第一次算只建基準、不呼叫）。
//   ev：{ kind:'entry'|'stop'|'exit', ts /*bar 收盤 ms*/, side:1|-1, px, stop, tp, reason, entry_px?, R? }
// ⛔ 這裡不准下真錢單、不准推 Telegram、不准寫進 bot；組合只做監看＋圖上標記＋影子。
import { writeSnapshot, finishSnapshot, loadIndex } from '../review/store.js';
import { sizeOf } from '../ui/shadow.js';
import { COND } from './catalog.js';

const stratOf = (combo) => `combo-${combo.name || combo.id}`;
const idPrefix = (combo) => `shadow|combo:${combo.id}|${combo.sym}|`;
const label = (id) => (COND[id] ? `${COND[id].cat}·${COND[id].label}` : id);

// 同一組合的事件依序處理（entry 寫完才補 exit），錯誤只記 console。
const queue = new Map();
export function onComboEvent(plugin, combo, ev) {
  const p = (queue.get(combo.id) || Promise.resolve()).then(() => handle(plugin, combo, ev)).catch((e) => console.error('[edge-combo] review hook', e));
  queue.set(combo.id, p); return p;
}

async function handle(plugin, combo, ev) {
  const app = plugin.app, s = plugin.settings;
  if (ev.kind === 'entry') {
    const eq = s.shadowEquity ?? 1000, risk = s.risk?.default ?? 0.5, lev = s.leverage ?? 2;
    const sz = sizeOf(eq, risk, lev, ev.px, ev.stop) || {};
    const conditions = [...(combo.trend || []).map((id) => ({ ok: true, text: `趨勢：${label(id)}` })),
      ...(combo.entry || []).map((id) => ({ ok: true, text: `入場：${label(id)}` }))];
    return writeSnapshot(app, s, {
      id: `${idPrefix(combo)}${ev.ts}`, kind: 'shadow', source: 'plugin', strat: stratOf(combo), sym: combo.sym, tf: combo.tf,
      side: ev.side, opened_at: ev.ts,
      entry: { type: 'MARKET', px: ev.px, qty: sz.qty, notional: sz.notional, risk_pct: risk, equity: eq, leverage: lev },
      protect: { stop: ev.stop, tp: ev.tp, stop_src: `組合 ${combo.stop?.k ?? ''}×ATR`, tp_src: combo.tp?.type === 'R' ? `組合 ${combo.tp.r}R` : `組合 ${combo.tp?.k ?? ''}×ATR` },
      gate: '組合指標（實驗：未經 edge-core 驗證，不是證據）', conditions, view: { combo },
    });
  }
  // stop／exit：補最近一筆還開著的同組合影子筆記
  const idx = await loadIndex(app, s);
  const open = Object.keys(idx.open || {}).filter((id) => id.startsWith(idPrefix(combo))).sort();
  if (!open.length) return false;
  return finishSnapshot(app, s, open[open.length - 1], { closed_at: ev.ts, exit_px: ev.px, reason: ev.reason || (ev.kind === 'stop' ? '停損' : '出場'), r: ev.R });
}
