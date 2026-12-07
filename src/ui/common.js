import { Modal } from 'obsidian';
import { STRATEGIES } from '../core/strategies.js';
export { fmt, pct } from '../insight.js';

export const fin = Number.isFinite;
// 標的選單：市值前十大為底（2026-11-23 CoinGecko，排除穩定幣與 Binance 沒永續合約的），使用者把 TRX 換 NEAR、XMR 換 PEPE（Binance 代號 1000PEPEUSDT）；手動維護
export const SYMS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'XRPUSDT', 'SOLUSDT', 'NEARUSDT', 'HYPEUSDT', 'ZECUSDT', '1000PEPEUSDT', 'DOGEUSDT'];
// 規格外：目前標的不是這支策略規格的標的 ⇒ 疊加只是影子參考，不帶策略標記、不依目標調倉
export const offSpec = (strat, sym) => { const e = STRATEGIES[strat]; return !!e && e.sym !== sym; };
export const ago = (ms) => (ms < 60e3 ? `${Math.round(ms / 1e3)} 秒前` : ms < 3.6e6 ? `${Math.round(ms / 6e4)} 分鐘前` : `${(ms / 3.6e6).toFixed(1)} 小時前`);
export const sgnPx = (px, lvl) => `${lvl >= px ? '+' : '−'}${Math.abs((lvl / px - 1) * 100).toFixed(1)}%`;
export const isExpo = (k) => STRATEGIES[k] && STRATEGIES[k].s.kind === 'exposure';
export const tstr = (ms) => new Date(ms).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
/** 交易所掛單 → 圖上的價位線（停損／停利／限價） */
export const orderLines = (oo, ao, sym) => [
  ...oo.filter((o) => o.symbol === sym).map((o) => {
    const t = o.type || o.origType || '';
    return { kind: /TAKE_PROFIT/.test(t) ? 'TP' : /STOP/.test(t) ? 'SL' : 'LIMIT', price: +(+o.price ? o.price : o.stopPrice), qty: o.origQty };
  }),
  ...ao.filter((o) => o.symbol === sym).map((o) => { const t = o.orderType || o.type || ''; return { kind: /TAKE_PROFIT/.test(t) ? 'TP' : 'SL', price: +o.triggerPrice }; }),
].filter((o) => o.price > 0);

// ═══════════════════ 確認視窗 ═══════════════════
export class ConfirmModal extends Modal {
  constructor(app, title, lines, danger, onOk) { super(app); this.t = title; this.lines = lines; this.danger = danger; this.onOk = onOk; }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('edge-confirm');
    contentEl.createEl('h3', { text: this.t });
    if (this.danger) contentEl.createDiv({ cls: 'edge-danger', text: this.danger });
    for (const l of this.lines) contentEl.createDiv({ text: l });
    const row = contentEl.createDiv({ cls: 'edge-row' });
    const ok = row.createEl('button', { text: '確認送出', cls: 'mod-warning' });
    row.createEl('button', { text: '取消' }).onclick = () => this.close();
    ok.onclick = async () => { ok.disabled = true; this.close(); await this.onOk(); };
  }
  onClose() { this.contentEl.empty(); }
}
