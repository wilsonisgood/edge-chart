// AI 評估區塊：只有按下按鈕才呼叫；結果依 `${strat}|${sym}` 存在記憶體（重開插件即清空）。
import { MarkdownRenderer } from 'obsidian';
import { complete, PROVIDERS } from '../ai/providers.js';
import { SYSTEM_PROMPT, buildUserPrompt } from '../ai/context.js';
import { aiCfg } from '../ai/settings.js';
import { managedMap } from './attrib.js';

const store = new Map(); // key → { busy, text, err, at, provider, model }
let cur = null; // 目前掛在畫面上的 { key, el, ctx }，生成完成時重畫

const hhmm = (ms) => new Date(ms).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

async function generate(key, ctx) {
  const cfg = aiCfg(ctx.settings), st = store.get(key) || {};
  store.set(key, { ...st, busy: true, err: null });
  redraw(key);
  try {
    const managed = await managedMap(ctx).catch(() => ({}));
    const text = await complete({ provider: cfg.provider, model: cfg.model, key: cfg.key, baseUrl: cfg.baseUrl, maxTokens: cfg.maxTokens, system: SYSTEM_PROMPT, user: buildUserPrompt(ctx, managed) });
    store.set(key, { busy: false, text, err: null, at: Date.now(), provider: cfg.provider, model: cfg.model });
  } catch (e) {
    store.set(key, { ...(store.get(key) || {}), busy: false, err: e.message || String(e) });
  }
  redraw(key);
}

function redraw(key) { if (cur && cur.key === key && cur.el.isConnected !== false) draw(cur.el, cur.ctx, key); }

function draw(el, ctx, key) {
  el.empty();
  const cfg = aiCfg(ctx.settings), st = store.get(key) || {}, box = el.createDiv({ cls: 'edge-ai' });
  const head = box.createDiv({ cls: 'edge-ai-head' });
  const btn = head.createEl('button', { text: st.busy ? '生成中…' : st.text ? '重新生成' : '生成 AI 評估' });
  btn.disabled = !!st.busy || !cfg.key || (cfg.provider === 'custom' && (!cfg.baseUrl || !cfg.model));
  btn.onclick = () => generate(key, cur ? cur.ctx : ctx);
  head.createSpan({ cls: 'edge-muted', text: `${PROVIDERS[cfg.provider].label}｜${cfg.model || '（未設定 model）'}` });
  if (!cfg.key) box.createDiv({ cls: 'edge-muted edge-ai-hint', text: `先到設定填 ${cfg.provider} key` });
  else if (cfg.provider === 'custom' && (!cfg.baseUrl || !cfg.model)) box.createDiv({ cls: 'edge-muted edge-ai-hint', text: '先到設定填 custom 的 Base URL 與 model' });
  if (st.err) box.createDiv({ cls: 'edge-danger edge-ai-err', text: `⚠️ ${st.err}` });
  if (st.text) {
    box.createDiv({ cls: 'edge-muted edge-ai-meta', text: `生成於 ${hhmm(st.at)}｜${PROVIDERS[st.provider]?.label ?? st.provider}｜${st.model}` });
    const out = box.createDiv({ cls: 'edge-ai-out markdown-rendered' });
    Promise.resolve(MarkdownRenderer.render(ctx.app, st.text, out, '', ctx.plugin)).catch(() => out.setText(st.text));
  }
}

export function renderAI(el, ctx) {
  const key = `${ctx.strat}|${ctx.sym}`;
  cur = { key, el, ctx };
  draw(el, ctx, key);
}
