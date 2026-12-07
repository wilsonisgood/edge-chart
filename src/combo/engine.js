// 組合的資料載入（公開 K 線，有快取）、重算、新事件 → hooks、圖上「組」標記。⛔ 不打簽章 API。
import { TF_MS } from '../core/strategies.js';
import { simulateCombo, comboNeeds } from './simulate.js';
import { onComboEvent } from './hooks.js';

const cache = new Map(); // `${sym}|${tf}` → { bucket, n, p: Promise<B> }
const sec = (ms) => Math.floor(ms / 1000);

/** base＝主圖已載入的 D（同標的時可重用：根數夠且最後一根是最新已收盤） */
export async function loadComboData(api, combo, base = null) {
  const D = {}, now = Date.now();
  await Promise.all(Object.entries(comboNeeds(combo)).map(async ([t, n]) => {
    const ms = TF_MS[t], bucket = Math.floor(now / ms), b = base && base[t];
    if (b && b.ts.length >= n && b.ts[b.ts.length - 1] === (bucket - 1) * ms) { D[t] = b; return; }
    const key = `${combo.sym}|${t}`, hit = cache.get(key);
    if (hit && hit.bucket === bucket && hit.n >= n) { D[t] = await hit.p; return; }
    const p = api.klines(combo.sym, t, n);
    cache.set(key, { bucket, n, p });
    try { D[t] = await p; } catch (e) { cache.delete(key); throw e; }
  }));
  return D;
}

/** 重算一個組合；結果存 plugin.comboRuns[id]。啟用中的組合有新事件就呼叫 hooks.onComboEvent */
export async function runCombo(plugin, combo, base = null) {
  plugin.comboRuns = plugin.comboRuns || {}; plugin.comboSeen = plugin.comboSeen || {};
  try {
    const D = await loadComboData(plugin.api, combo, combo.sym === (base && base.__sym) ? base : null);
    const R = simulateCombo(combo, D);
    const key = `${combo.id}|${JSON.stringify([combo.sym, combo.tf, combo.trend, combo.entry, combo.exit, combo.stop, combo.tp, combo.side])}`;
    const seen = plugin.comboSeen[key], lastTs = R.events.length ? R.events[R.events.length - 1].ts : 0;
    if (combo.enabled && seen != null) for (const ev of R.events) if (ev.ts > seen) { try { onComboEvent(plugin, combo, ev); } catch (e) { console.error(e); } }
    plugin.comboSeen[key] = Math.max(seen || 0, lastTs);
    plugin.comboRuns[combo.id] = { R, at: Date.now(), err: null };
    return R;
  } catch (e) {
    plugin.comboRuns[combo.id] = { R: null, at: Date.now(), err: e.message || String(e) };
    throw e;
  }
}

export const COMBO_MARK = { long: '#18c8ff', short: '#ff5fa2', stop: '#ffcc80', tp: '#9cf0b0', exit: '#b0bec5' };

/** 組合事件 → lightweight-charts markers（文字前綴「組」，顏色與策略 markers 不同） */
export function comboMarkers(R, tf, t0 = -Infinity) {
  const dms = TF_MS[tf], out = [];
  for (const e of R.events) {
    const bt = Math.floor((e.ts - 1) / dms) * dms; // 事件 ts 是 bar 收盤 ⇒ 對到那根
    if (bt < t0) continue;
    const m = { time: sec(bt) };
    if (e.kind === 'entry') Object.assign(m, e.side === 1 ? { position: 'belowBar', color: COMBO_MARK.long, shape: 'arrowUp', text: '組多' } : { position: 'aboveBar', color: COMBO_MARK.short, shape: 'arrowDown', text: '組空' });
    else if (e.kind === 'stop') Object.assign(m, { position: e.side === 1 ? 'aboveBar' : 'belowBar', color: e.reason === '停利' ? COMBO_MARK.tp : COMBO_MARK.stop, shape: 'circle', text: e.reason === '停利' ? '組利' : '組損' });
    else if (e.kind === 'exit') Object.assign(m, { position: e.side === 1 ? 'aboveBar' : 'belowBar', color: COMBO_MARK.exit, shape: 'circle', text: '組出' });
    else continue;
    out.push(m);
  }
  return out;
}

/** 主圖 render 後呼叫：showOnChart 且 sym/tf 與主圖相同的組合 → chart.setExtraMarkers */
export async function applyComboMarkers(plugin, chart, { sym, tf, D }) {
  const tok = (chart._comboTok = (chart._comboTok || 0) + 1);
  const list = (plugin.settings.combos || []).filter((c) => c.showOnChart && c.sym === sym && c.tf === tf);
  if (!list.length || !D || !D[tf]) { chart.setExtraMarkers([]); return; }
  const base = { ...D, __sym: sym }, marks = [];
  for (const c of list) {
    try { marks.push(...comboMarkers(await runCombo(plugin, c, base), tf, D[tf].ts[0])); } catch (e) { console.error('[combo]', c.name, e); }
  }
  if (tok === chart._comboTok) chart.setExtraMarkers(marks);
}
