// 部位 → 策略歸屬：① 該標的掛單上的策略標記 ② bot 訊號檔 managed[sym].strat（快取 60 秒）③ 找不到 ⇒ null（手動／未知）
import { parseTag } from '../binance.js';

export const UNKNOWN = '手動／未知';

/** 從該標的的掛單／條件單標記找策略名；MAN（手動）視為沒有 */
export function tagStrat(sym, oo = [], ao = []) {
  const ids = [...oo.filter((o) => o.symbol === sym).map((o) => o.clientOrderId), ...ao.filter((o) => o.symbol === sym).map((o) => o.clientAlgoId)];
  for (const id of ids) { const t = parseTag(id); if (t && t.strat !== 'MAN') return t.strat; }
  return null;
}

let _cache = { path: null, at: 0, map: null };
/** 讀 bot 訊號檔的 managed → {sym: strat}；失敗略過（回空物件），60 秒內不重讀 */
export async function managedMap(ctx) {
  const path = ctx.settings.signalsPath;
  if (_cache.map && _cache.path === path && Date.now() - _cache.at < 60e3) return _cache.map;
  let map = {};
  try {
    const ad = ctx.app.vault.adapter;
    if (path && await ad.exists(path)) {
      const j = JSON.parse(await ad.read(path));
      for (const [sym, m] of Object.entries(j.managed || {})) if (m && m.strat) map[sym] = m.strat;
    }
  } catch (e) { map = {}; }
  _cache = { path, at: Date.now(), map };
  return map;
}
export const cachedManaged = (ctx) => (_cache.map && _cache.path === ctx.settings.signalsPath && Date.now() - _cache.at < 60e3 ? _cache.map : null);

/** 歸屬：標記 → bot 檔 → null */
export const stratOf = (sym, ctx, managed) => tagStrat(sym, ctx.openOrders, ctx.algoOrders) || (managed && managed[sym]) || null;
