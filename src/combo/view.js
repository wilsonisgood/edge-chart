// 右側邊欄「條件組合器」：勾選各策略／eric／通用的判斷式，組成新指標 → 影子模擬＋圖上「組」標記。
// ⛔ 真錢下單、⛔ 推 Telegram、⛔ 寫進 bot。每個組合必填停損停利（預設 2.5×ATR(14)／8R）。
import { ItemView } from 'obsidian';
import { CATS, CATALOG, COND } from './catalog.js';
import { newCombo, validateCombo, ROLE_TXT, COMBO_TFS, EXPERIMENT_NOTE } from './simulate.js';
import { runCombo } from './engine.js';
import { fmt, pct, tstr, SYMS } from '../ui/common.js';

export const COMBO_VIEW = 'edge-combo-view';
const ROLES = ['trend', 'entry', 'exit'];
const ROLE_SHORT = { trend: '趨', entry: '入', exit: '出' };
const SIDE_TXT = { both: '多空', long: '只多', short: '只空' };
const fin = Number.isFinite;
const clone = (x) => JSON.parse(JSON.stringify(x));
const fR = (x) => (fin(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(2)}R` : '—');

export function registerCombo(plugin) {
  plugin.comboBus = plugin.comboBus || new EventTarget();
  plugin.registerView(COMBO_VIEW, (leaf) => new ComboView(leaf, plugin));
  plugin.addRibbonIcon('blocks', '條件組合器', () => openCombo(plugin));
  plugin.addCommand({ id: 'open-edge-combo', name: '開啟條件組合器', callback: () => openCombo(plugin) });
}

export async function openCombo(plugin) {
  const ws = plugin.app.workspace;
  let leaf = ws.getLeavesOfType(COMBO_VIEW)[0];
  if (!leaf) { leaf = ws.getRightLeaf(false); await leaf.setViewState({ type: COMBO_VIEW, active: true }); }
  ws.revealLeaf(leaf);
}

export const combosOf = (plugin) => (plugin.settings.combos = Array.isArray(plugin.settings.combos) ? plugin.settings.combos : []);
const notify = (plugin) => plugin.comboBus && plugin.comboBus.dispatchEvent(new Event('change'));

/** 文字摘要：一個組合用到哪些條件 */
export function describeCombo(c) {
  const part = (r, j) => (c[r].length ? `${ROLE_TXT[r]}：${c[r].map((id) => (COND[id] ? `${COND[id].cat}·${COND[id].label}` : id)).join(j)}` : '');
  const tp = c.tp.type === 'R' ? `${c.tp.r}R` : `${c.tp.k}×ATR(${c.tp.len})`;
  return [part('trend', ' 且 '), part('entry', ' 且 '), part('exit', ' 或 '), `停損 ${c.stop.k}×ATR(${c.stop.len})・停利 ${tp}`].filter(Boolean);
}

export class ComboView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; this.draft = newCombo(); this.openCats = new Set(); this.armDel = null; }
  getViewType() { return COMBO_VIEW; }
  getDisplayText() { return '條件組合器'; }
  getIcon() { return 'blocks'; }

  async onOpen() {
    const root = this.contentEl; root.empty(); root.addClass('edge-combo');
    root.createDiv({ cls: 'edge-combo-head', text: '條件組合器' });
    root.createDiv({ cls: 'edge-combo-note', text: `只做監看＋圖上標記＋影子下單；不下真錢、不推播。${EXPERIMENT_NOTE}` });
    this.catEl = root.createDiv({ cls: 'edge-combo-cat' });
    this.formEl = root.createDiv({ cls: 'edge-combo-form' });
    this.listEl = root.createDiv({ cls: 'edge-combo-list' });
    this.renderCatalog(); this.renderForm(); this.renderList();
    this.runAll(false);
    this.registerInterval(window.setInterval(() => this.runAll(true), 60e3)); // 監看：啟用中的組合每分鐘重算（K 線有快取，換 bar 才重抓）
  }

  async onClose() { /* interval 由 registerInterval 收 */ }

  // ─── 上半：條件目錄（每個分類一個 <details>） ───
  renderCatalog() {
    const el = this.catEl; el.empty();
    el.createDiv({ cls: 'edge-combo-sec', text: '條件目錄' });
    el.createDiv({ cls: 'edge-combo-hint', text: '趨＝趨勢（全部成立才可做該方向）・入＝入場（全部成立就進場）・出＝出場（任一成立就出；多單看空方讀法、空單看多方讀法）' });
    for (const cat of CATS) {
      const conds = CATALOG.filter((c) => c.cat === cat.key);
      const det = el.createEl('details', { cls: 'edge-combo-group' });
      if (this.openCats.has(cat.key)) det.open = true;
      det.addEventListener('toggle', () => { det.open ? this.openCats.add(cat.key) : this.openCats.delete(cat.key); });
      const sum = det.createEl('summary');
      sum.createSpan({ text: cat.title });
      const n = conds.filter((c) => ROLES.some((r) => this.draft[r].includes(c.id))).length;
      sum.createSpan({ cls: 'edge-combo-count', text: n ? `已選 ${n}` : `${conds.length}` });
      for (const c of conds) {
        const row = det.createDiv({ cls: 'edge-combo-cond' });
        const txt = row.createDiv({ cls: 'edge-combo-cond-txt' });
        txt.createDiv({ cls: 'edge-combo-cond-label', text: c.label + (c.event ? ' ⚡' : '') });
        txt.createDiv({ cls: 'edge-combo-cond-desc', text: c.desc });
        const roles = row.createDiv({ cls: 'edge-combo-roles' });
        for (const r of ROLES) {
          if (!c.roles.includes(r)) { roles.createSpan({ cls: 'edge-combo-role is-na', text: ROLE_SHORT[r] }); continue; }
          const lab = roles.createEl('label', { cls: 'edge-combo-role', attr: { title: ROLE_TXT[r] } });
          const cb = lab.createEl('input', { type: 'checkbox', attr: { 'data-cond': c.id, 'data-role': r } });
          cb.checked = this.draft[r].includes(c.id);
          lab.appendText(ROLE_SHORT[r]);
          cb.onchange = () => {
            const a = this.draft[r];
            if (cb.checked) { if (!a.includes(c.id)) a.push(c.id); } else this.draft[r] = a.filter((x) => x !== c.id);
            this.renderCatalog(); this.renderForm();
          };
        }
      }
    }
  }

  // ─── 下半：組合編輯 ───
  renderForm() {
    const el = this.formEl, d = this.draft; el.empty();
    const editing = combosOf(this.plugin).some((c) => c.id === d.id);
    el.createDiv({ cls: 'edge-combo-sec', text: editing ? `編輯組合：${d.name}` : '新組合' });
    const grid = el.createDiv({ cls: 'edge-combo-grid' });
    const field = (label) => { const f = grid.createEl('label', { cls: 'edge-combo-field' }); f.createSpan({ text: label }); return f; };
    const text = (label, val, on, attr = {}) => { const i = field(label).createEl('input', { type: 'text', value: val, attr }); i.oninput = () => on(i.value); return i; };
    const num = (label, val, on) => { const i = field(label).createEl('input', { type: 'number', value: String(val ?? ''), attr: { step: 'any', min: '0', inputmode: 'decimal' } }); i.oninput = () => on(i.value === '' ? NaN : +i.value); return i; };
    const sel = (label, opts, val, on) => { const s = field(label).createEl('select'); for (const [k, v] of Object.entries(opts)) s.createEl('option', { value: k, text: v }); s.value = val; s.onchange = () => on(s.value); return s; };
    text('名稱', d.name, (v) => { d.name = v; }, { placeholder: '例：A1 趨勢＋ST 翻向', 'data-f': 'name' });
    const sym = text('標的', d.sym, (v) => { d.sym = v.trim().toUpperCase(); }, { list: 'edge-combo-syms', autocapitalize: 'characters', 'data-f': 'sym' });
    const dl = el.createEl('datalist', { attr: { id: 'edge-combo-syms' } }); SYMS.forEach((s) => dl.createEl('option', { value: s }));
    sym.onchange = () => { sym.value = d.sym; };
    sel('週期', Object.fromEntries(COMBO_TFS.map((t) => [t, t])), d.tf, (v) => { d.tf = v; });
    sel('方向', SIDE_TXT, d.side, (v) => { d.side = v; });
    num('停損 ATR 倍數', d.stop.k, (v) => { d.stop.k = v; });
    num('停損 ATR 週期', d.stop.len, (v) => { d.stop.len = v; });
    sel('停利方式', { R: 'R 倍數（停損距離）', atr: 'ATR 倍數' }, d.tp.type, (v) => { d.tp = v === 'R' ? { type: 'R', r: 8 } : { type: 'atr', k: 8, len: 14 }; this.renderForm(); });
    if (d.tp.type === 'R') num('停利 R', d.tp.r, (v) => { d.tp.r = v; });
    else { num('停利 ATR 倍數', d.tp.k, (v) => { d.tp.k = v; }); num('停利 ATR 週期', d.tp.len, (v) => { d.tp.len = v; }); }

    const picks = el.createDiv({ cls: 'edge-combo-picks' });
    for (const r of ROLES) {
      const line = picks.createDiv({ cls: 'edge-combo-pick' });
      line.createSpan({ cls: `edge-combo-tag r-${r}`, text: ROLE_TXT[r] + (r === 'exit' ? '（或）' : '（且）') });
      if (!d[r].length) line.createSpan({ cls: 'edge-combo-muted', text: r === 'entry' ? '必選，從上方勾「入」' : '（無）' });
      for (const id of d[r]) {
        const chip = line.createSpan({ cls: 'edge-combo-chip', text: COND[id] ? `${COND[id].cat}·${COND[id].label}` : id });
        const x = chip.createSpan({ cls: 'edge-combo-x', text: '×' });
        x.onclick = () => { d[r] = d[r].filter((q) => q !== id); this.renderCatalog(); this.renderForm(); };
      }
    }
    this.errEl = el.createDiv({ cls: 'edge-combo-err' });
    const row = el.createDiv({ cls: 'edge-combo-btns' });
    const save = row.createEl('button', { text: editing ? '儲存變更' : '儲存組合', cls: 'mod-cta', attr: { 'data-act': 'save' } });
    save.onclick = () => this.save();
    row.createEl('button', { text: editing ? '取消編輯' : '清空' }).onclick = () => { this.draft = newCombo(); this.renderCatalog(); this.renderForm(); };
  }

  async save() {
    const d = this.draft;
    if (!String(d.name || '').trim()) d.name = d.entry.map((id) => COND[id] && COND[id].label).filter(Boolean).join('＋').slice(0, 30);
    const err = validateCombo(d);
    if (err.length) { this.errEl.empty(); err.forEach((m) => this.errEl.createDiv({ text: `⚠️ ${m}` })); return; }
    const list = combosOf(this.plugin), c = clone(d), k = list.findIndex((x) => x.id === c.id);
    c.stop = { type: 'atr', k: +c.stop.k, len: Math.round(+c.stop.len) };
    if (c.tp.type === 'R') c.tp = { type: 'R', r: +c.tp.r }; else c.tp = { type: 'atr', k: +c.tp.k, len: Math.round(+c.tp.len) };
    if (k >= 0) list[k] = c; else list.push(c);
    await this.plugin.saveSettings();
    this.draft = newCombo({ sym: c.sym, tf: c.tf });
    this.renderCatalog(); this.renderForm(); this.renderList();
    notify(this.plugin);
    await this.runOne(c);
  }

  // ─── 已存組合 ───
  renderList() {
    const el = this.listEl; el.empty();
    const list = combosOf(this.plugin);
    el.createDiv({ cls: 'edge-combo-sec', text: `組合（${list.length}）` });
    if (!list.length) { el.createDiv({ cls: 'edge-combo-muted', text: '還沒有組合：在上方勾條件、填停損停利後儲存。' }); return; }
    for (const c of list) {
      const card = el.createDiv({ cls: 'edge-combo-card' + (c.enabled ? '' : ' is-off'), attr: { 'data-combo': c.id } });
      const h = card.createDiv({ cls: 'edge-combo-card-head' });
      h.createSpan({ cls: 'edge-combo-name', text: c.name });
      h.createSpan({ cls: 'edge-combo-muted', text: `${c.sym} ${c.tf} ${SIDE_TXT[c.side]}` });
      for (const line of describeCombo(c)) card.createDiv({ cls: 'edge-combo-desc', text: line });
      const tg = card.createDiv({ cls: 'edge-combo-toggles' });
      const tog = (label, key) => {
        const lab = tg.createEl('label'); const cb = lab.createEl('input', { type: 'checkbox' }); cb.checked = !!c[key]; lab.appendText(label);
        cb.onchange = async () => { c[key] = cb.checked; await this.plugin.saveSettings(); notify(this.plugin); this.renderList(); };
      };
      tog('啟用監看', 'enabled'); tog('在圖上顯示', 'showOnChart');
      const run = this.plugin.comboRuns && this.plugin.comboRuns[c.id];
      const st = card.createDiv({ cls: 'edge-combo-stats' });
      if (!run) st.setText('計算中…');
      else if (run.err) st.setText(`⚠️ ${run.err}`);
      else {
        const s = run.R.stats;
        st.createDiv({ text: `回看自 ${tstr(run.R.from)}：${s.trades} 筆・勝率 ${fin(s.winRate) ? pct(s.winRate) : '—'}・總 ${fR(s.totalR)}・平均 ${fR(s.avgR)}・最大回撤 ${fin(s.maxDD_R) ? s.maxDD_R.toFixed(2) + 'R' : '—'}` });
        st.createDiv({ cls: 'edge-combo-warn', text: s.note });
        const sh = run.R.shadow;
        st.createDiv({ cls: 'edge-combo-shadow', text: sh.state === 'flat' ? '影子：空手'
          : `影子：${sh.state === 'long' ? '多' : '空'} @${fmt(sh.entry)}（${tstr(sh.entry_ts)}）・停損 ${fmt(sh.stop)}・停利 ${fmt(sh.tp)}・現 ${fR(sh.R_now)}` });
        const last = run.R.events[run.R.events.length - 1];
        if (last) st.createDiv({ cls: 'edge-combo-muted', text: `最近事件：${tstr(last.ts)} ${last.kind === 'entry' ? (last.side === 1 ? '進多' : '進空') : last.reason} @${fmt(last.px)}` });
      }
      const btns = card.createDiv({ cls: 'edge-combo-btns' });
      btns.createEl('button', { text: '編輯' }).onclick = () => { this.draft = clone(c); this.renderCatalog(); this.renderForm(); this.formEl.scrollIntoView({ block: 'nearest' }); };
      btns.createEl('button', { text: '重算' }).onclick = () => this.runOne(c);
      const del = btns.createEl('button', { text: this.armDel === c.id ? '再按一次刪除' : '刪除', cls: this.armDel === c.id ? 'mod-warning' : '' });
      del.onclick = async () => {
        if (this.armDel !== c.id) { this.armDel = c.id; this.renderList(); return; }
        this.armDel = null; this.plugin.settings.combos = list.filter((x) => x.id !== c.id);
        if (this.plugin.comboRuns) delete this.plugin.comboRuns[c.id];
        await this.plugin.saveSettings(); notify(this.plugin); this.renderList();
      };
    }
  }

  async runOne(c) {
    try { await runCombo(this.plugin, c); } catch (e) { console.error('[combo]', c.name, e); }
    this.renderList();
  }

  /** onlyEnabled：定時監看只重算啟用中的；開啟時全部算一次 */
  async runAll(onlyEnabled) {
    for (const c of combosOf(this.plugin)) if (!onlyEnabled || c.enabled) await this.runOne(c);
  }
}
