// Binance USDⓈ-M 期貨：用 Obsidian 的 requestUrl（行動版也能用、沒有 CORS 限制）。
// 條件單（停損／停利）走 2025-12 之後的 Algo Order：POST/DELETE /fapi/v1/algoOrder（triggerPrice）。
import { requestUrl } from 'obsidian';

export const BASES = { live: 'https://fapi.binance.com', testnet: 'https://testnet.binancefuture.com' };
export const TF_MS = { '1m': 60e3, '5m': 300e3, '15m': 900e3, '30m': 1.8e6, '1h': 3.6e6, '4h': 14.4e6, '1d': 86.4e6, '1w': 604.8e6 };

async function hmacHex(secret, msg) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ───────── 策略標記：E{來源 P插件／B bot}_{策略}_{base36 毫秒}；Binance 規定 ^[\.A-Z\:/a-z0-9_-]{1,36}$ ─────────
let _tagLast = 0;
export function makeTag(src, strat, nowMs) {
  let n = Math.floor(nowMs ?? Date.now());
  if (nowMs == null) n = _tagLast = Math.max(n, _tagLast + 1); // 同一毫秒連下多張也不重號
  const t = n.toString(36), head = `E${src}_`;
  const name = String(strat || 'MAN').replace(/[^A-Za-z0-9.:/-]/g, '-') || 'MAN';
  return `${head}${name.slice(0, Math.max(1, 36 - head.length - 1 - t.length))}_${t}`;
}
export function parseTag(id) {
  const m = /^E([PB])_(.+)_([0-9a-z]{1,10})$/.exec(id || '');
  return m ? { src: m[1], strat: m[2] } : null;
}

const qs = (p) => Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== '')
  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

export class BinanceError extends Error {
  constructor(status, body) { super(`HTTP ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`); this.status = status; this.body = body; this.code = body && body.code; }
}

export class Binance {
  constructor(getSettings) { this.gs = getSettings; this._info = null; this._offset = 0; }

  async pub(path, params = {}) {
    const r = await requestUrl({ url: `${BASES.live}${path}?${qs(params)}`, throw: false });
    if (r.status !== 200) throw new BinanceError(r.status, r.text);
    return r.json;
  }

  /** 最近 n 根【已收盤】K 線 → {ts,o,h,l,c,v}（行情一律取正式站） */
  async klines(symbol, tf, n) {
    const now = Date.now(), step = TF_MS[tf]; let rows = [], end = now, need = n + 1;
    while (need > 0) {
      const lim = Math.min(1500, need);
      const b = await this.pub('/fapi/v1/klines', { symbol, interval: tf, limit: lim, endTime: end });
      if (!b.length) break;
      rows = b.concat(rows); need -= b.length; end = b[0][0] - 1;
      if (b.length < lim) break;
    }
    const seen = new Set(), out = { ts: [], o: [], h: [], l: [], c: [], v: [] };
    rows.sort((a, b) => a[0] - b[0]);
    for (const k of rows) {
      if (seen.has(k[0]) || k[0] + step > now) continue; seen.add(k[0]);
      out.ts.push(k[0]); out.o.push(+k[1]); out.h.push(+k[2]); out.l.push(+k[3]); out.c.push(+k[4]); out.v.push(+k[5]);
    }
    const cut = Math.max(0, out.ts.length - n);
    for (const key of Object.keys(out)) out[key] = out[key].slice(cut);
    return out;
  }

  /** 含形成中那一根（畫圖用） */
  async lastBar(symbol, tf) {
    const b = await this.pub('/fapi/v1/klines', { symbol, interval: tf, limit: 1 });
    const k = b[0]; return { ts: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] };
  }

  async price(symbol) { return +(await this.pub('/fapi/v1/ticker/price', { symbol })).price; }

  async filters(symbol) {
    if (!this._info) {
      const j = await this.pub('/fapi/v1/exchangeInfo');
      this._info = Object.fromEntries(j.symbols.map((s) => [s.symbol, s]));
    }
    const f = Object.fromEntries(this._info[symbol].filters.map((x) => [x.filterType, x]));
    return { tick: +f.PRICE_FILTER.tickSize, step: +f.LOT_SIZE.stepSize, minQty: +f.LOT_SIZE.minQty,
      mktStep: +(f.MARKET_LOT_SIZE || f.LOT_SIZE).stepSize, minNotional: +((f.MIN_NOTIONAL || {}).notional || 5) };
  }

  // ───────── 簽章 ─────────
  base() { return BASES[this.gs().mode] || BASES.live; }
  async syncTime() {
    try { const r = await requestUrl({ url: `${this.base()}/fapi/v1/time`, throw: false }); this._offset = r.json.serverTime - Date.now(); } catch (e) { this._offset = 0; }
  }
  async signed(method, path, params = {}) {
    const s = this.gs(), cred = s.mode === 'testnet' ? s.testnet : s.live;
    if (!cred.key || !cred.secret) throw new Error(`尚未設定 ${s.mode} 的 API key／secret（插件設定）`);
    if (!this._synced) { await this.syncTime(); this._synced = true; }
    const q = qs({ ...params, timestamp: Date.now() + this._offset, recvWindow: 5000 });
    const sig = await hmacHex(cred.secret, q);
    const r = await requestUrl({ url: `${this.base()}${path}?${q}&signature=${sig}`, method, headers: { 'X-MBX-APIKEY': cred.key }, throw: false });
    let body; try { body = r.json; } catch (e) { body = r.text; }
    if (r.status !== 200) throw new BinanceError(r.status, body);
    return body;
  }

  async equity() { return +(await this.signed('GET', '/fapi/v2/account')).totalMarginBalance; }
  async positions() { return (await this.signed('GET', '/fapi/v2/positionRisk')).filter((p) => +p.positionAmt !== 0); }
  async openOrders() { return this.signed('GET', '/fapi/v1/openOrders'); }
  userTrades(symbol, startTime) { return this.signed('GET', '/fapi/v1/userTrades', { symbol, startTime: Math.floor(startTime), limit: 1000 }); }
  async openAlgoOrders() { try { const r = await this.signed('GET', '/fapi/v1/openAlgoOrders'); return Array.isArray(r) ? r : (r.orders || []); } catch (e) { return []; } }

  async setup(symbol, leverage, isolated) {
    try { await this.signed('POST', '/fapi/v1/marginType', { symbol, marginType: isolated ? 'ISOLATED' : 'CROSSED' }); }
    catch (e) { if (![-4046, -4048].includes(e.code)) throw e; }
    await this.signed('POST', '/fapi/v1/leverage', { symbol, leverage: Math.round(leverage) });
  }
  market(symbol, side, quantity, reduceOnly = false, tag) {
    return this.signed('POST', '/fapi/v1/order', { symbol, side, type: 'MARKET', quantity, reduceOnly: reduceOnly ? 'true' : undefined, newOrderRespType: 'RESULT', newClientOrderId: tag });
  }
  limit(symbol, side, quantity, price, tag) {
    return this.signed('POST', '/fapi/v1/order', { symbol, side, type: 'LIMIT', quantity, price, timeInForce: 'GTC', newClientOrderId: tag });
  }
  async conditional(symbol, side, type, triggerPrice, tag) {
    try {
      const r = await this.signed('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol, side, type, triggerPrice, closePosition: 'true', workingType: 'CONTRACT_PRICE', priceProtect: 'true', clientAlgoId: tag });
      return { algo: true, id: r.algoId };
    } catch (e) {
      if (e.status === 404 || [-1100, -1101, -1102, -1121, -5000].includes(e.code)) {
        const r = await this.signed('POST', '/fapi/v1/order', { symbol, side, type, stopPrice: triggerPrice, closePosition: 'true', workingType: 'CONTRACT_PRICE', priceProtect: 'TRUE', newClientOrderId: tag });
        return { algo: false, id: r.orderId };
      }
      throw e;
    }
  }
  cancel(symbol, orderId) { return this.signed('DELETE', '/fapi/v1/order', { symbol, orderId }); }
  cancelAlgo(algoId) { return this.signed('DELETE', '/fapi/v1/algoOrder', { algoId }); }
  async cancelAll(symbol) {
    const out = [];
    for (const p of ['/fapi/v1/allOpenOrders', '/fapi/v1/algoOpenOrders']) {
      try { out.push(await this.signed('DELETE', p, { symbol })); } catch (e) { out.push({ error: String(e) }); }
    }
    return out;
  }
}

export function roundStep(x, step, mode = 'down') {
  if (!(step > 0)) return x;
  const k = x / step, kk = mode === 'down' ? Math.floor(k + 1e-9) : mode === 'up' ? Math.ceil(k - 1e-9) : Math.round(k);
  const dec = step < 1 ? Math.max(0, -Math.floor(Math.log10(step))) : 0;
  return +(kk * step).toFixed(dec);
}
