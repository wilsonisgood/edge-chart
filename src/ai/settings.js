// AI 評估的設定：settings.ai = { provider, keys:{}, models:{}, baseUrl, maxTokens }；讀取一律 ?? 預設
import { Setting } from 'obsidian';
import { PROVIDERS } from './providers.js';
import { SETTING_SECTIONS } from '../settings.js';

export const AI_DEFAULTS = { provider: 'claude', keys: {}, models: {}, baseUrl: '', maxTokens: 4096 };

/** 讀出完整設定（缺的補預設，不動 plugin.settings） */
export function aiCfg(settings) {
  const a = (settings && settings.ai) || {};
  const provider = PROVIDERS[a.provider] ? a.provider : AI_DEFAULTS.provider;
  const mt = +(a.maxTokens ?? AI_DEFAULTS.maxTokens);
  return {
    provider, keys: { ...(a.keys || {}) }, models: { ...(a.models || {}) }, baseUrl: a.baseUrl ?? AI_DEFAULTS.baseUrl,
    maxTokens: mt > 0 ? Math.floor(mt) : AI_DEFAULTS.maxTokens,
    key: ((a.keys || {})[provider] ?? '').trim(), model: ((a.models || {})[provider] || '').trim() || PROVIDERS[provider].model,
  };
}

SETTING_SECTIONS.push((c, plugin) => {
  const s = plugin.settings; s.ai = { ...AI_DEFAULTS, ...(s.ai || {}), keys: { ...(s.ai?.keys || {}) }, models: { ...(s.ai?.models || {}) } };
  const save = () => plugin.saveSettings();
  c.createEl('h3', { text: 'AI 評估' });
  c.createDiv({ cls: 'edge-danger', text: '⚠️ AI key 存在 data.json，vault 同步到哪 key 就到哪；送出資料含部位與權益。只在你按下「生成 AI 評估」時才會送出。' });
  new Setting(c).setName('Provider').addDropdown((d) => d.addOptions(Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, v.label]))).setValue(s.ai.provider).onChange(async (v) => { s.ai.provider = v; await save(); }));
  for (const [k, P] of Object.entries(PROVIDERS)) {
    new Setting(c).setName(`${P.label} key`).addText((t) => { t.setValue(s.ai.keys[k] ?? '').onChange(async (v) => { s.ai.keys[k] = v.trim(); await save(); }); t.inputEl.type = 'password'; });
    new Setting(c).setName(`${P.label} model`).setDesc(P.model ? `留空＝${P.model}` : '必填').addText((t) => t.setValue(s.ai.models[k] ?? '').onChange(async (v) => { s.ai.models[k] = v.trim(); await save(); }));
  }
  new Setting(c).setName('custom Base URL').setDesc('OpenAI 相容端點，例如 https://api.example.com/v1（會自動補 /chat/completions）').addText((t) => t.setValue(s.ai.baseUrl ?? '').onChange(async (v) => { s.ai.baseUrl = v.trim(); await save(); }));
  new Setting(c).setName('max tokens').setDesc('回覆長度上限；Claude 的思考也算在內，太小可能沒有文字').addText((t) => t.setValue(String(s.ai.maxTokens ?? AI_DEFAULTS.maxTokens)).onChange(async (v) => { if (+v > 0) { s.ai.maxTokens = Math.floor(+v); await save(); } }));
});
