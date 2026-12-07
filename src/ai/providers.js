// 各家 AI provider 的 request 組裝、送出與回應解析。統一入口 complete()。
import { requestUrl } from 'obsidian';

export const PROVIDERS = {
  claude: { label: 'Claude（Anthropic）', model: 'claude-sonnet-5-5', url: 'https://api.anthropic.com/v1/messages' },
  openai: { label: 'OpenAI', model: 'gpt-4o', url: 'https://api.openai.com/v1/chat/completions' },
  deepseek: { label: 'DeepSeek', model: 'deepseek-chat', url: 'https://api.deepseek.com/chat/completions' },
  custom: { label: '自訂（OpenAI 相容）', model: '', url: '' },
};
export const ANTHROPIC_VERSION = '2023-06-01';
export const TIMEOUT_MS = 120000;

/** 組 request（純函式，供單測）。回 { url, method, headers, body(JSON 字串) } */
export function buildRequest({ provider, model, key, baseUrl, system, user, maxTokens = 4096 }) {
  const P = PROVIDERS[provider]; if (!P) throw new Error(`未知的 provider：${provider}`);
  const m = model || P.model;
  if (!m) throw new Error('請先在設定填 model 名稱');
  if (provider === 'claude') {
    return { url: P.url, method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' },
      body: JSON.stringify({ model: m, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }) };
  }
  let url = P.url;
  if (provider === 'custom') {
    const b = (baseUrl || '').trim().replace(/\/+$/, '');
    if (!b) throw new Error('請先在設定填 custom 的 Base URL');
    url = /\/chat\/completions$/.test(b) ? b : `${b}/chat/completions`;
  }
  const body = { model: m, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  body[provider === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = maxTokens;
  return { url, method: 'POST', headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

/** 解析回應 JSON → 文字（純函式） */
export function parseResponse(provider, j) {
  if (provider === 'claude') {
    if (j && j.stop_reason === 'refusal') throw new Error('模型拒絕回答這個請求（safety refusal）');
    const txt = ((j && j.content) || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!txt) throw new Error(j && j.stop_reason === 'max_tokens' ? '回覆在產出文字前就達到 max tokens 上限，請調高設定的 max tokens' : '回應沒有文字內容');
    return txt;
  }
  const ch = j && j.choices && j.choices[0], txt = ch && ch.message && typeof ch.message.content === 'string' ? ch.message.content.trim() : '';
  if (!txt) throw new Error(ch && ch.finish_reason === 'length' ? '回覆達到 max tokens 上限且沒有文字，請調高設定的 max tokens' : '回應沒有文字內容');
  return txt;
}

/** HTTP 錯誤 → 可讀訊息（純函式） */
export function httpError(provider, status, j, text) {
  const who = (PROVIDERS[provider] || {}).label || provider;
  const detail = (j && (j.error && (j.error.message || j.error)) || j && j.message || '').toString().slice(0, 200) || (text || '').slice(0, 200);
  const base = status === 401 ? `${who} key 無效或已過期（401）`
    : status === 403 ? `${who} 拒絕存取（403）：key 權限不足或地區／帳戶受限`
    : status === 404 ? `${who} 找不到資源（404）：model 名稱或 Base URL 可能有誤`
    : status === 408 ? `${who} 請求逾時（408）`
    : status === 413 ? `${who} 請求內容過大（413）`
    : status === 429 ? `${who} 請求太頻繁或額度用完（429），稍後再試或檢查帳戶額度`
    : status >= 500 ? `${who} 伺服器暫時有問題（${status}），稍後再試`
    : `${who} 回傳錯誤（${status}）`;
  return detail ? `${base}：${detail}` : base;
}

/** 送出並回傳文字。失敗丟 Error（message 可直接顯示）。 */
export async function complete(opts) {
  const req = buildRequest(opts);
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${(PROVIDERS[opts.provider] || {}).label || opts.provider} 超過 ${TIMEOUT_MS / 1000} 秒沒有回應（逾時）`)), opts.timeoutMs || TIMEOUT_MS); });
  let r;
  try { r = await Promise.race([requestUrl({ ...req, throw: false }), timeout]); }
  catch (e) { throw new Error(/逾時/.test(e.message) ? e.message : `連線失敗：${e.message || e}`); }
  finally { clearTimeout(timer); }
  let j = r.json; if (j == null) { try { j = JSON.parse(r.text); } catch (e) { j = null; } }
  if (r.status >= 400 || !r.status) throw new Error(httpError(opts.provider, r.status, j, r.text));
  return parseResponse(opts.provider, j);
}
