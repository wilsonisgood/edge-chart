// Binance USDⓈ-M K 線即時串流（行情一律正式站）。純函式（可單測）＋ KlineStream 連線管理。
export const WS_BASE = 'wss://fstream.binance.com/ws/';
const BACKOFF_MIN = 1000, BACKOFF_MAX = 30000, STALE_MS = 45e3;

export const streamUrl = (symbol, tf) => `${WS_BASE}${String(symbol).toLowerCase()}@kline_${tf}`;

/** 第 attempt 次（從 0 起）重連前的等待：1s、2s、4s … 上限 30s */
export const backoffMs = (attempt) => Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** Math.max(0, attempt | 0));

/** 訊息（字串或物件）→ { ts, o, h, l, c, v, closed }；不是 kline 或欄位壞掉回 null */
export function parseKline(raw) {
  let m = raw;
  if (typeof raw === 'string') { try { m = JSON.parse(raw); } catch (e) { return null; } }
  if (m && m.data && m.data.k) m = m.data; // 相容 combined stream 包裝
  const k = m && m.e === 'kline' ? m.k : null;
  if (!k) return null;
  const bar = { ts: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, closed: k.x === true };
  return [bar.ts, bar.o, bar.h, bar.l, bar.c, bar.v].every(Number.isFinite) ? bar : null;
}

/** 太久沒收到任何訊息（iOS 殭屍連線）就視為斷線 */
export const isStale = (now, lastMsgAt, limit = STALE_MS) => !!lastMsgAt && now - lastMsgAt > limit;

export class KlineStream {
  constructor({ symbol, tf, onBar, onState }) {
    this.symbol = symbol; this.tf = tf; this.onBar = onBar || (() => {}); this.onState = onState || (() => {});
    this.ws = null; this.attempt = 0; this.timer = null; this.dog = null; this.lastMsg = 0; this.state = null; this.stopped = true;
    this.onVis = () => {
      if (this.stopped || document.visibilityState !== 'visible') return;
      if (this.state !== 'live' || isStale(Date.now(), this.lastMsg, 15e3)) this.reconnectNow(); // 手機背景會被系統斷線：回前景立刻重連
    };
  }

  setState(s) { if (this.state !== s) { this.state = s; try { this.onState(s); } catch (e) { console.error(e); } } }

  start() {
    if (!this.stopped) return;
    this.stopped = false; this.attempt = 0;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVis);
    this.dog = setInterval(() => { if (this.state === 'live' && isStale(Date.now(), this.lastMsg)) this.reconnectNow(); }, 10e3);
    this.connect();
  }

  stop() {
    this.stopped = true;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVis);
    clearTimeout(this.timer); clearInterval(this.dog); this.timer = this.dog = null;
    this.detach();
  }

  detach() {
    const ws = this.ws; this.ws = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; try { ws.close(); } catch (e) { /* */ } }
  }

  reconnectNow() { clearTimeout(this.timer); this.detach(); this.attempt = 0; this.connect(); }

  connect() {
    if (this.stopped) return;
    if (typeof WebSocket === 'undefined') { this.setState('down'); return; }
    if (this.state !== 'down') this.setState('connecting'); // 重連期間維持 down，避免狀態閃爍
    let ws;
    try { ws = new WebSocket(streamUrl(this.symbol, this.tf)); } catch (e) { this.fail(); return; }
    this.ws = ws;
    ws.onopen = () => { this.attempt = 0; this.lastMsg = Date.now(); this.setState('live'); };
    ws.onmessage = (ev) => {
      this.lastMsg = Date.now();
      const bar = parseKline(ev.data);
      if (bar) { try { this.onBar(bar); } catch (e) { console.error(e); } }
    };
    ws.onerror = () => { /* onclose 會接著觸發 */ };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; this.fail(); } };
  }

  fail() {
    if (this.stopped) return;
    this.setState('down');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), backoffMs(this.attempt++));
  }
}
