import { PluginSettingTab, Setting } from 'obsidian';

export const DEFAULTS = {
  mode: 'live',
  live: { key: '', secret: '' },
  testnet: { key: '', secret: '' },
  risk: { 'A1': 0.5, 'B1a-BTC': 0.75, 'B1a-ETH': 0.75, 'B1b-BTC': 0.5, 'B3': 0.75, default: 0.5 },
  leverage: 2,
  isolated: true,
  signalsPath: 'EdgeCore/edge-signals.json',
  lastView: { strat: 'A1', sym: 'ETHUSDT', tf: '30m', emas: [] },
  refreshSec: 20,
  tpR: 8,
  // 曝險型（A3、B2）：帳戶曝險 ＝ 策略目標 × 倍數；停損停利 ＝ 均價 ∓ N × 日線 ATR(14)（與 bot 同）
  expoMult: { 'A3-S1': 0.5, 'A3-S0': 1, 'B2-BTC': 1, 'B2-ETH': 1 },
  slAtr: 3,
  tpAtr: 8,
  expoLeverage: 2,
};

/** 各模組掛自己的設定段：push((containerEl, plugin) => void)；display() 最後依序呼叫 */
export const SETTING_SECTIONS = [];

/** 讀 data.json 與預設值合併（巢狀物件逐層補預設） */
export function mergeSettings(d) {
  d = d || {};
  return { ...DEFAULTS, ...d, live: { ...DEFAULTS.live, ...(d.live || {}) }, testnet: { ...DEFAULTS.testnet, ...(d.testnet || {}) }, risk: { ...DEFAULTS.risk, ...(d.risk || {}) }, expoMult: { ...DEFAULTS.expoMult, ...(d.expoMult || {}) }, lastView: { ...DEFAULTS.lastView, ...(d.lastView || {}) } };
}

// ═══════════════════ 設定 ═══════════════════
export class EdgeSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl: c } = this; const s = this.plugin.settings; c.empty();
    c.createEl('h2', { text: 'Edge Chart' });
    c.createDiv({ cls: 'edge-danger', text: '⚠️ API key 存在 vault 的 .obsidian/plugins/edge-chart/data.json。vault 若有同步（iCloud／Obsidian Sync／git），key 會跟著走。請用「只開合約交易、關閉提幣」的 key。' });
    new Setting(c).setName('模式').setDesc('live＝正式盤真錢；testnet＝測試網').addDropdown((d) => d.addOptions({ live: 'live（正式盤）', testnet: 'testnet' }).setValue(s.mode).onChange(async (v) => { s.mode = v; this.plugin.api._synced = false; await this.plugin.saveSettings(); }));
    for (const m of ['live', 'testnet']) {
      new Setting(c).setName(`${m} API key`).addText((t) => { t.setValue(s[m].key).onChange(async (v) => { s[m].key = v.trim(); await this.plugin.saveSettings(); }); t.inputEl.type = 'password'; });
      new Setting(c).setName(`${m} API secret`).addText((t) => { t.setValue(s[m].secret).onChange(async (v) => { s[m].secret = v.trim(); await this.plugin.saveSettings(); }); t.inputEl.type = 'password'; });
    }
    new Setting(c).setName('預設槓桿').addText((t) => t.setValue(String(s.leverage)).onChange(async (v) => { s.leverage = +v || 1; await this.plugin.saveSettings(); }));
    new Setting(c).setName('遠端停利 R 倍數').setDesc('規格沒有停利的策略，停利 ＝ 進場 ± N × 停損距離').addText((t) => t.setValue(String(s.tpR)).onChange(async (v) => { s.tpR = Math.max(1, +v || 8); await this.plugin.saveSettings(); }));
    new Setting(c).setName('曝險倍數（JSON）').setDesc('A3／B2：帳戶曝險 ＝ 策略目標 × 倍數（與 bot 的 mult 對齊）').addTextArea((t) => t.setValue(JSON.stringify(s.expoMult)).onChange(async (v) => { try { s.expoMult = JSON.parse(v); await this.plugin.saveSettings(); } catch (e) { /* */ } }));
    new Setting(c).setName('曝險型停損／停利（日線 ATR 倍數）').setDesc('停損 ＝ 均價 − N × ATR(14)，停利 ＝ 均價 + M × ATR(14)；格式 N,M').addText((t) => t.setValue(`${s.slAtr},${s.tpAtr}`).onChange(async (v) => { const [a, b] = v.split(',').map(Number); if (a > 0 && b > 0) { s.slAtr = a; s.tpAtr = b; await this.plugin.saveSettings(); } }));
    new Setting(c).setName('曝險型槓桿').addText((t) => t.setValue(String(s.expoLeverage)).onChange(async (v) => { s.expoLeverage = Math.max(1, +v || 2); await this.plugin.saveSettings(); }));
    new Setting(c).setName('預設逐倉').addToggle((t) => t.setValue(s.isolated).onChange(async (v) => { s.isolated = v; await this.plugin.saveSettings(); }));
    new Setting(c).setName('每筆風險 %（JSON）').setDesc('依策略；default 給其他').addTextArea((t) => t.setValue(JSON.stringify(s.risk)).onChange(async (v) => { try { s.risk = JSON.parse(v); await this.plugin.saveSettings(); } catch (e) { /* */ } }));
    new Setting(c).setName('bot 訊號檔路徑').setDesc('vault 內相對路徑；對應 bot 的 vault_export_dir').addText((t) => t.setValue(s.signalsPath).onChange(async (v) => { s.signalsPath = v.trim(); await this.plugin.saveSettings(); }));
    new Setting(c).setName('自動刷新秒數').addText((t) => t.setValue(String(s.refreshSec)).onChange(async (v) => { s.refreshSec = Math.max(5, +v || 20); await this.plugin.saveSettings(); }));
    for (const fn of SETTING_SECTIONS) fn(c, this.plugin);
  }
}
