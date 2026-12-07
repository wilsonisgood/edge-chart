// 瀏覽器測試用：模擬插件用到的那一小塊 Obsidian API（⛔ 不進正式打包）
const P = HTMLElement.prototype;
function mk(parent, tag, o = {}) {
  const el = document.createElement(tag);
  if (typeof o === 'string') o = { cls: o };
  if (o.cls) el.className = o.cls;
  if (o.text != null) el.textContent = o.text;
  if (o.type) el.type = o.type;
  if (o.value != null) el.value = o.value;
  for (const [k, v] of Object.entries(o.attr || {})) el.setAttribute(k, v);
  parent.appendChild(el); return el;
}
P.createEl = function (t, o) { return mk(this, t, o); };
P.createDiv = function (o) { return mk(this, 'div', o); };
P.createSpan = function (o) { return mk(this, 'span', o); };
P.empty = function () { this.innerHTML = ''; };
P.setText = function (t) { this.textContent = t; };
P.addClass = function (c) { this.classList.add(c); };
P.removeClass = function (c) { this.classList.remove(c); };
P.toggleClass = function (c, on) { this.classList.toggle(c, on); };
P.appendText = function (t) { this.appendChild(document.createTextNode(t)); };

export const Platform = { isMobile: window.innerWidth < 700 };
const AI_HOST = /^https:\/\/(api\.anthropic\.com|api\.openai\.com|api\.deepseek\.com)\//;
const FAKE_MD = '## 現況解讀（假回應）\n\n- **條件**：ADX 還差 `3.2` 到門檻\n- **停損**：距現價 `−2.1%`，合理\n\n1. 影子與真錢方向一致\n2. 真錢部位有停損停利\n\n僅供參考，非投資建議；下單仍以規格與兩段式確認為準';
window.__aiCalls = window.__aiCalls || [];
export async function requestUrl({ url, method = 'GET', headers = {}, body }) {
  // #fake-ai：對 AI 網域的呼叫回假回應（不連網）；其他照舊
  if (AI_HOST.test(url) && location.hash.includes('#fake-ai')) {
    window.__aiCalls.push({ url, method, headers, body });
    await new Promise((r) => setTimeout(r, 700));
    if (location.hash.includes('#fake-ai-401')) return { status: 401, text: '', json: { error: { message: 'invalid x-api-key' } } };
    const j = url.includes('anthropic') ? { content: [{ type: 'text', text: FAKE_MD }], stop_reason: 'end_turn' } : { choices: [{ message: { content: FAKE_MD }, finish_reason: 'stop' }] };
    return { status: 200, text: JSON.stringify(j), json: j };
  }
  const r = await fetch(url, { method, headers, body });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch (e) { json = null; }
  return { status: r.status, text, json };
}
export const MarkdownRenderer = { async render(app, md, el) {
  const esc = (x) => x.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const inl = (x) => esc(x).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>');
  let html = '', list = '';
  const close = () => { if (list) { html += `</${list}>`; list = ''; } };
  for (const l of md.split('\n')) {
    let m;
    if ((m = /^(#+)\s+(.*)/.exec(l))) { close(); html += `<h${m[1].length}>${inl(m[2])}</h${m[1].length}>`; }
    else if ((m = /^[-*]\s+(.*)/.exec(l))) { if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; } html += `<li>${inl(m[1])}</li>`; }
    else if ((m = /^\d+\.\s+(.*)/.exec(l))) { if (list !== 'ol') { close(); html += '<ol>'; list = 'ol'; } html += `<li>${inl(m[1])}</li>`; }
    else if (l.trim()) { close(); html += `<p>${inl(l)}</p>`; } else close();
  }
  close(); el.innerHTML = html;
} };
export class Notice { constructor(m) { console.log('[Notice]', m); const d = document.createElement('div'); d.className = 'notice'; d.textContent = m; document.body.appendChild(d); setTimeout(() => d.remove(), 4000); } }
export class Component { addChild() {} registerInterval(id) { return id; } }
export class MarkdownRenderChild extends Component { constructor(el) { super(); this.containerEl = el; } }
export class ItemView extends Component {
  constructor(leaf) { super(); this.leaf = leaf; this.app = leaf.app; this.containerEl = document.getElementById('app'); this.contentEl = this.containerEl; }
}
export class Modal {
  constructor(app) { this.app = app; this.modalEl = document.createElement('div'); this.modalEl.className = 'modal'; this.contentEl = this.modalEl.createDiv({ cls: 'modal-content' }); }
  open() { document.body.appendChild(this.modalEl); this.onOpen(); }
  close() { this.onClose && this.onClose(); this.modalEl.remove(); }
}
export class Plugin extends Component {
  constructor(app) { super(); this.app = app; }
  async loadData() { try { return JSON.parse(localStorage.getItem('edge-chart') || 'null'); } catch (e) { return null; } }
  async saveData(d) { try { localStorage.setItem('edge-chart', JSON.stringify(d)); } catch (e) { /* */ } }
  registerView(t, f) { this._viewFactory = f; } addRibbonIcon() {} addCommand() {} addSettingTab() {}
  registerMarkdownCodeBlockProcessor(n, f) { this._block = f; }
}
export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = document.createElement('div'); } }
export class Setting { constructor() { } setName() { return this; } setDesc() { return this; } addText() { return this; } addToggle() { return this; } addDropdown() { return this; } addTextArea() { return this; } }
