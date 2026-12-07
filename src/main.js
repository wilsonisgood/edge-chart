import { ItemView, MarkdownRenderChild, Plugin, Platform } from 'obsidian';
import { Binance, TF_MS } from './binance.js';
import { ChartPanel, loadData, runStrategy, PRESETS, ERIC_TREND, ERIC_SWING, ERIC_DIV } from './chart.js';
import { STRATEGIES } from './core/strategies.js';
import { nextClose } from './insight.js';
import { KlineStream } from './feed/stream.js';
import { reconcileReal } from './review/reconcile.js';
import { fmt, pct, ago, isExpo, orderLines, SYMS, offSpec } from './ui/common.js';
import { EdgeSettingTab, mergeSettings } from './settings.js';
import { renderStratDoc } from './ui/stratdoc.js';
import { renderShadow } from './ui/shadow.js';
import { renderAccount } from './ui/account.js';
import { renderAI } from './ui/ai.js';
import { render as renderSignals } from './ui/panels/signals.js';
import { render as renderOrder } from './ui/panels/order.js';
import { render as renderPos } from './ui/panels/pos.js';
import { render as renderBot } from './ui/panels/bot.js';
import { registerCombo } from './combo/view.js';
import { applyComboMarkers } from './combo/engine.js';

const VIEW = 'edge-chart-view';
const TFS = ['30m', '1h', '4h', '1d', '1w'];
const TF_TXT = { '1d': 'D', '1w': 'W' }; // TradingView 的週期按鈕寫法
const solid = (c) => c.replace(/rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)/, 'rgba($1,$2,$3,0.8)');
const PANELS = { signals: renderSignals, order: renderOrder, pos: renderPos, bot: renderBot };

// ═══════════════════ 主 view ═══════════════════
class EdgeChartView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; this.api = plugin.api; Object.assign(this, { ...plugin.settings.lastView }); this.hidden = new Set(); this.tab = 'signals'; }
  getViewType() { return VIEW; }
  getDisplayText() { return 'Edge Chart'; }
  getIcon() { return 'candlestick-chart'; }

  async onOpen() {
    const root = this.contentEl; root.empty(); root.addClass('edge-root');
    // 工具列（TradingView 樣式）：標的按鈕（點了開搜尋清單）｜週期按鈕｜策略｜重整｜模式
    const top = this.topEl = root.createDiv({ cls: 'edge-top' });
    this.symBtn = top.createEl('button', { cls: 'edge-sym-btn', attr: { title: '切換標的' } });
    this.symBtn.onclick = (ev) => { ev.stopPropagation(); this.symPop ? this.closeSymPop() : this.openSymPop(); };
    this.tfBox = top.createDiv({ cls: 'edge-tfs' });
    for (const t of TFS) {
      const b = this.tfBox.createEl('button', { text: TF_TXT[t] || t, attr: { 'data-tf': t, title: t } });
      b.onclick = () => { if (this.tf === t) return; this.tf = t; this.syncTop(); this.refresh(true); };
    }
    this.selStrat = top.createEl('select', { cls: 'edge-strat' });
    for (const [k, v] of Object.entries(PRESETS)) this.selStrat.createEl('option', { value: k, text: v });
    this.selStrat.value = this.strat;
    const btn = top.createEl('button', { text: '↻', cls: 'edge-reload', attr: { title: '重新載入' } }); btn.onclick = () => this.refresh(true);
    this.badge = top.createSpan({ cls: 'edge-badge' });
    this.selStrat.onchange = () => {
      this.strat = this.selStrat.value; const e = STRATEGIES[this.strat];
      if (e) { this.sym = e.sym; this.tf = e.s.tf; }
      this.syncTop(); this.resetHidden(); this.manual = false; this.refresh(true);
    };
    this.syncTop();

    this.statusEl = root.createDiv({ cls: 'edge-status', text: '載入中…' });
    // 資訊區拆成三顆按鈕（策略說明／距離進場／AI 評估），各自開合、狀態記在 localStorage（per 裝置），預設收合。
    // 按鈕放在狀態列；statusEl 每次重畫都會清空，所以按鈕組留著、重畫時再放回去。
    // 內容每次刷新都重畫，但開合由按鈕管 ⇒ 使用者打開的區塊不會被刷新關掉
    const info = this.infoEl = root.createDiv({ cls: 'edge-info' });
    this.docEl = info.createDiv({ cls: 'edge-info-doc' });
    const dist = info.createDiv({ cls: 'edge-info-dist' });
    this.shadowEl = dist.createDiv({ cls: 'edge-info-shadow' });
    this.acctEl = dist.createDiv({ cls: 'edge-info-acct' });
    this.aiEl = info.createDiv({ cls: 'edge-info-ai' });
    this.infoBtns = document.createElement('span'); this.infoBtns.className = 'edge-info-btns';
    const panes = [['doc', '策略說明', this.docEl], ['dist', '距離進場', dist], ['ai', 'AI 評估', this.aiEl]];
    const isOpen = {};
    const sync = () => info.toggleClass('is-empty', !panes.some(([k]) => isOpen[k]));
    for (const [k, label, pane] of panes) {
      const b = this.infoBtns.createEl('button', { cls: 'edge-info-btn', text: label });
      const set = (on) => { isOpen[k] = on; b.toggleClass('is-open', on); pane.toggleClass('is-hidden', !on); sync(); };
      let on = false;
      try { on = window.localStorage.getItem(`edge-info-${k}`) === '1'; } catch (e) { /* 無 storage 就預設收合 */ }
      set(on);
      b.onclick = () => { set(!isOpen[k]); try { window.localStorage.setItem(`edge-info-${k}`, isOpen[k] ? '1' : '0'); } catch (e) { /* */ } };
    }
    this.statusEl.appendChild(this.infoBtns);
    this.chartEl = root.createDiv({ cls: 'edge-chart' });
    this.legendEl = root.createDiv({ cls: 'edge-legend' });
    const tabs = root.createDiv({ cls: 'edge-tabs' });
    this.panel = root.createDiv({ cls: 'edge-panel' });
    for (const [k, t] of [['signals', '訊號'], ['order', '下單'], ['pos', '部位'], ['bot', 'Bot']]) {
      const b = tabs.createEl('button', { text: t, cls: k === this.tab ? 'is-active' : '' });
      b.onclick = () => { this.tab = k; tabs.querySelectorAll('button').forEach((x) => x.removeClass('is-active')); b.addClass('is-active'); this.renderPanel(); if (k === 'pos') this.refresh(false); };
    }
    this.chart = new ChartPanel(this.chartEl, { candleTheme: () => this.plugin.settings.candleTheme });
    this.hidden = this.chart.hidden; this.resetHidden();
    await this.refresh(true);
    this.timer = window.setInterval(() => this.refresh(false), Math.max(5, this.plugin.settings.refreshSec) * 1000);
    this.registerInterval(this.timer);
    this.registerInterval(window.setInterval(() => this.tick(), 1000)); // 倒數與資料新鮮度
    this.onVis = () => { if (document.visibilityState === 'visible') this.refresh(false); }; // 手機回前景立刻更新
    document.addEventListener('visibilitychange', this.onVis);
    this.onCombo = () => this.refresh(false); // 條件組合器設定改了 ⇒ 重畫「組」標記
    if (this.plugin.comboBus) this.plugin.comboBus.addEventListener('change', this.onCombo);
  }

  /** 工具列跟著目前的標的／週期 */
  syncTop() {
    this.symBtn.empty();
    this.symBtn.createSpan({ cls: 'edge-sym-name', text: this.sym.replace(/USDT$/, '') }); // 只放代號；完整名稱在圖左上
    this.tfBox.querySelectorAll('button').forEach((b) => b.toggleClass('is-active', b.getAttribute('data-tf') === this.tf));
  }

  /** 標的搜尋清單：點選或輸入代號（例 ADA ⇒ ADAUSDT）後 Enter */
  openSymPop() {
    const pop = this.symPop = this.topEl.createDiv({ cls: 'edge-sym-pop' });
    const inp = pop.createEl('input', { type: 'text', attr: { placeholder: '搜尋或輸入代號，例 ADA', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false' } });
    const list = pop.createDiv({ cls: 'edge-sym-list' });
    const norm = (s) => { s = s.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); return !s ? '' : /USDT$/.test(s) ? s : `${s}USDT`; };
    let items = [];
    const draw = () => {
      list.empty();
      const q = inp.value.trim().toUpperCase();
      items = SYMS.filter((s) => s.includes(q));
      const custom = norm(q);
      if (custom && !SYMS.includes(custom)) items.push(custom);
      items.forEach((s, i) => {
        const row = list.createDiv({ cls: 'edge-sym-row' + (s === this.sym ? ' is-cur' : '') + (i === 0 && q ? ' is-hot' : '') });
        row.createSpan({ cls: 'edge-sym-row-name', text: s.replace(/USDT$/, '') });
        row.createSpan({ cls: 'edge-sym-row-desc', text: SYMS.includes(s) ? 'USDT 永續 · Binance' : '清單外 · 試著載入' });
        row.onclick = () => this.pickSym(s);
      });
      if (!items.length) list.createDiv({ cls: 'edge-sym-empty', text: '沒有符合的標的' });
    };
    inp.oninput = draw;
    inp.onkeydown = (ev) => { if (ev.key === 'Enter' && items.length) this.pickSym(items[0]); else if (ev.key === 'Escape') this.closeSymPop(); };
    draw();
    if (!Platform.isMobile) inp.focus(); // 手機不自動彈鍵盤，直接點清單
    this.offPop = (ev) => { if (!pop.contains(ev.target) && !this.symBtn.contains(ev.target)) this.closeSymPop(); };
    document.addEventListener('pointerdown', this.offPop, true);
  }

  closeSymPop() {
    if (this.offPop) document.removeEventListener('pointerdown', this.offPop, true);
    if (this.symPop) this.symPop.remove();
    this.symPop = null; this.offPop = null;
  }

  pickSym(s) {
    this.closeSymPop();
    if (!s || s === this.sym) return;
    this.sym = s; this.syncTop(); this.refresh(true);
  }

  /** 換策略時的預設隱藏（就地改，圖表與圖例共用同一個 Set） */
  resetHidden() {
    this.hidden.clear(); this.hidden.add('移動停損·多(12低)'); // eric 趋势／波段／背離預設開（2026-11-22 使用者拍板；只畫參考，不進訊號）
    if (isExpo(this.strat)) this.hidden.add('volume'); // 曝險型預設看曝險副圖，不看成交量
  }

  async onClose() { this.closeSymPop(); this.stopStream(); this.chart && this.chart.destroy(); if (this.onVis) document.removeEventListener('visibilitychange', this.onVis); if (this.onCombo && this.plugin.comboBus) this.plugin.comboBus.removeEventListener('change', this.onCombo); }

  /** 即時 K 線串流：標的／週期變了就換掉；stream 掛了時 refresh 會退回 REST 輪詢 lastBar */
  ensureStream() {
    const key = `${this.sym}|${this.tf}`;
    if (this.stream && this.streamKey === key) return;
    this.stopStream();
    this.streamKey = key; this.streamState = 'connecting'; this.liveBar = null;
    this.stream = new KlineStream({ symbol: this.sym, tf: this.tf, onBar: (b) => this.onLiveBar(b), onState: (s) => { this.streamState = s; this.tick(); } });
    this.stream.start();
  }

  stopStream() { if (this.stream) this.stream.stop(); this.stream = null; this.streamKey = null; this.streamState = 'down'; this.liveBar = null; }

  /** stream 來一筆：只更新最後一根與價格；收盤時交給 refresh 的 bucket 判斷是否完整重算（訊號仍只在策略週期收盤後重跑） */
  onLiveBar(bar) {
    this.liveBar = bar; this.live = bar;
    if (this.chart && this.D) this.chart.updateLive(bar);
    if (this.pxEl) this.pxEl.setText(fmt(bar.c));
    const now = Date.now();
    if (now - (this.liveTextAt || 0) >= 1000 && this.R && this.shadowEl) { // 影子未實現盈虧等即時文字：節流 1 秒
      this.liveTextAt = now;
      this.shadowEl.empty(); this.cdEl = (renderShadow(this.shadowEl, this.ctx()) || {}).cdEl || null;
    }
    if (bar.closed) this.refresh(false);
  }

  async refresh(full) {
    try {
      const barMs = TF_MS[STRATEGIES[this.strat] ? STRATEGIES[this.strat].s.tf : this.tf];
      const needFull = full || !this.D || Math.floor(Date.now() / barMs) !== this.bucket;
      if (needFull) {
        this.statusEl.setText('載入 K 線…');
        this.D = await loadData(this.api, this.strat, this.sym, this.tf);
        this.R = runStrategy(this.strat, this.D, this.sym);
        this.bucket = Math.floor(Date.now() / barMs);
        this.plugin.settings.lastView = { strat: this.strat, sym: this.sym, tf: this.tf, emas: this.emas || [] };
        this.plugin.saveSettings();
      }
      this.ensureStream();
      if (this.streamState === 'live' && this.liveBar) this.live = this.liveBar; // 即時中：用 stream 的最後一根，不打 lastBar
      else this.live = await this.api.lastBar(this.sym, this.tf);
      this.position = null; this.orders = []; this.acctErr = null; this.positions = []; this.openOrders = []; this.algoOrders = [];
      if (this.plugin.hasKeys()) {
        try {
          const [pos, oo, ao] = await Promise.all([this.api.positions(), this.api.openOrders(), this.api.openAlgoOrders()]);
          this.positions = pos; this.openOrders = oo; this.algoOrders = ao;
          this.position = pos.find((p) => p.symbol === this.sym) || null; this.orders = orderLines(oo, ao, this.sym);
          if ((!this.eqAt || Date.now() - this.eqAt > 60e3)) { this.equity = await this.api.equity(); this.eqAt = Date.now(); }
          reconcileReal(this.ctx()).catch(() => {}); // 復盤：真錢部位消失就補 outcome（內建 60 秒節流）
        } catch (e) { this.acctErr = e.message || String(e); } // 帳戶讀不到時不擋圖
      }
      const legend = this.chart.render({ D: this.D, tf: this.tf, stratName: this.strat, R: this.R, live: this.live, sym: this.sym, extraEma: this.emas || [], position: this.position, orders: this.orders });
      if (needFull) this.chart.fit(Platform.isMobile ? 110 : 180);
      applyComboMarkers(this.plugin, this.chart, { sym: this.sym, tf: this.tf, D: this.D }).catch((e) => console.error('[combo]', e));
      this.renderLegend(legend);
      this.lastOk = Date.now(); this.lastErr = null;
      this.renderStatus();
      if (needFull || this.tab === 'pos') this.renderPanel();
    } catch (e) {
      console.error(e); this.lastErr = e.message || String(e);
      if (!this.R && !this.D) this.statusEl.setText(`⚠️ ${this.lastErr}`); else this.tick();
    }
  }

  /** 每秒：倒數、資料新鮮度（不打 API） */
  tick() {
    if (!this.freshEl) return;
    const age = this.lastOk ? Date.now() - this.lastOk : Infinity, lim = 3 * Math.max(5, this.plugin.settings.refreshSec) * 1000;
    if (this.streamState === 'live' && !this.lastErr) { this.freshEl.setText('● 即時'); this.freshEl.className = 'edge-fresh is-live'; return this.tickCd(); }
    this.freshEl.removeClass('is-live'); this.freshEl.toggleClass('is-feed-warn', true);
    this.freshEl.setText(this.lastErr ? `⚠️ 更新失敗（上次成功 ${this.lastOk ? ago(age) : '—'}）` : `更新 ${ago(age)}`);
    this.freshEl.toggleClass('is-stale', !!this.lastErr || age > lim);
    this.tickCd();
  }

  tickCd() {
    if (this.cdEl && this.R) this.cdEl.setText(`下次判定：${nextClose(STRATEGIES[this.strat].s.tf, this.R.status.bar_close).left}`);
  }

  renderStatus() {
    const s = this.plugin.settings, keys = this.plugin.hasKeys();
    this.badge.className = `edge-badge m-${keys ? s.mode : 'none'}`;
    this.badge.setText(keys ? (s.mode === 'live' ? 'LIVE 真錢' : 'TESTNET') : '未設 key');
    const px = this.live ? this.live.c : NaN;
    this.statusEl.empty();
    this.pxEl = this.statusEl.createSpan({ cls: 'edge-px', text: fmt(px) });
    if (offSpec(this.strat, this.sym)) this.statusEl.createSpan({ cls: 'edge-offspec', text: `規格外・規格 ${STRATEGIES[this.strat].sym.replace(/USDT$/, '')}`, attr: { title: `${this.strat} 的規格標的是 ${STRATEGIES[this.strat].sym}，在 ${this.sym} 沒驗證過：疊加與影子只供參考；下單不帶策略標記、不依目標調倉` } });
    this.statusEl.appendChild(this.infoBtns);
    this.freshEl = this.statusEl.createSpan({ cls: 'edge-fresh' });
    // 資訊區四個固定子容器：策略說明 → 影子 → 真錢 → AI
    const ctx = this.ctx();
    for (const el of [this.docEl, this.shadowEl, this.acctEl, this.aiEl]) el.empty();
    renderStratDoc(this.docEl, ctx);
    this.cdEl = (renderShadow(this.shadowEl, ctx) || {}).cdEl || null;
    renderAccount(this.acctEl, ctx);
    renderAI(this.aiEl, ctx);
    this.tick();
  }

  /** 給各 ui 模組的唯讀快照（每次 render 重新產生）；規格見 feature/20261121/DISPATCH.md */
  ctx() {
    return {
      app: this.app, plugin: this.plugin, settings: this.plugin.settings, api: this.api, chart: this.chart,
      strat: this.strat, ent: STRATEGIES[this.strat], sym: this.sym, tf: this.tf, offSpec: offSpec(this.strat, this.sym),
      D: this.D, R: this.R, live: this.live, px: this.live ? this.live.c : NaN,
      hasKeys: this.plugin.hasKeys(), mode: this.plugin.settings.mode,
      positions: this.positions || [], openOrders: this.openOrders || [], algoOrders: this.algoOrders || [],
      position: this.position, orders: this.orders || [], equity: this.equity, acctErr: this.acctErr,
      manual: !!this.manual, // 下單分頁：曝險型是否改用手動下單
      goOrder: (prefill) => this.goOrder(prefill),
      refresh: (full) => this.refresh(full),
      rerender: () => this.renderPanel(),
      setManual: (v) => { this.manual = !!v; this.renderPanel(); },
      takePrefill: () => { const p = this.prefill; this.prefill = null; return p; },
      invalidateEquity: () => { this.eqAt = 0; },
      selectStrat: (name) => { this.selStrat.value = name; this.selStrat.onchange(); },
    };
  }

  goOrder(prefill) {
    this.prefill = prefill; this.tab = 'order';
    this.containerEl.querySelectorAll('.edge-tabs button').forEach((x, i) => x.toggleClass('is-active', i === 1));
    this.renderPanel();
  }

  renderLegend(legend) {
    const el = this.legendEl; el.empty();
    for (const it of legend) {
      const c = el.createSpan({ cls: 'edge-chip' + (this.hidden.has(it.name) ? ' off' : '') });
      const dot = c.createSpan({ cls: 'dot' + (it.band ? ' band' : '') }); dot.style.background = it.band ? solid(it.color) : it.color; c.appendText(it.name);
      if (it.hint) c.title = it.hint;
      if (it.warn) c.createSpan({ cls: 'edge-eric-warn', text: '暖機不足' });
      c.onclick = () => { this.hidden.has(it.name) ? this.hidden.delete(it.name) : this.hidden.add(it.name); this.refresh(false); };
    }
    const vol = el.createSpan({ cls: 'edge-chip' + (this.hidden.has('volume') ? ' off' : ''), text: '成交量' });
    vol.onclick = () => { this.hidden.has('volume') ? this.hidden.delete('volume') : this.hidden.add('volume'); this.refresh(false); };
    const add = el.createSpan({ cls: 'edge-chip', text: '＋EMA' });
    add.onclick = () => {
      const v = window.prompt('EMA 週期（逗號分隔，例如 20,50,200；留空清除）', (this.emas || []).join(','));
      if (v === null) return; this.emas = v.split(',').map((x) => parseInt(x, 10)).filter((x) => x > 1).slice(0, 4); this.refresh(false);
    };
  }

  renderPanel() {
    const p = this.panel; p.empty();
    const fn = PANELS[this.tab];
    if (fn) return fn(p, this.ctx());
  }
}

// ═══════════════════ 嵌入筆記：```edge-chart ═══════════════════
async function renderBlock(plugin, src, el, ctx) {
  const cfg = Object.fromEntries(src.split('\n').map((l) => l.split(':').map((x) => x.trim())).filter((x) => x.length >= 2 && x[0]));
  const strat = cfg.strategy || 'none', ent = STRATEGIES[strat];
  const sym = (cfg.symbol || (ent ? ent.sym : 'BTCUSDT')).toUpperCase(), tf = cfg.tf || (ent ? ent.s.tf : '1h');
  const box = el.createDiv({ cls: 'edge-block' });
  const head = box.createDiv({ cls: 'edge-status', text: `${strat} ${sym} ${tf} 載入中…` });
  const chartEl = box.createDiv({ cls: 'edge-chart' }); chartEl.style.height = `${parseInt(cfg.height || '320', 10)}px`;
  const ericOn = (cfg.eric || '').split(',').map((x) => x.trim());
  const ericHidden = [ericOn.includes('trend') ? null : ERIC_TREND, ericOn.includes('swing') ? null : ERIC_SWING, ericOn.includes('div') ? null : ERIC_DIV].filter(Boolean);
  const panel = new ChartPanel(chartEl, { candleTheme: () => plugin.settings.candleTheme, hidden: ericHidden });
  const legendEl = box.createDiv({ cls: 'edge-legend' });
  try {
    const D = await loadData(plugin.api, strat, sym, tf), R = runStrategy(strat, D, sym), live = await plugin.api.lastBar(sym, tf);
    const emas = (cfg.ema || '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 1);
    const legend = panel.render({ D, tf, stratName: strat, R, live, sym, extraEma: emas });
    panel.fit(parseInt(cfg.bars || '150', 10));
    head.setText(R ? `${ent.s.title}｜${sym} ${fmt(live.c)}｜${R.status.gate}${ent.s.kind === 'exposure' ? `｜目標 ${pct(R.status.target)}` : ''}` : `${sym} ${tf} ${fmt(live.c)}`);
    legend.filter((it) => !ericHidden.includes(it.name)).forEach((it) => { const c = legendEl.createSpan({ cls: 'edge-chip' }); c.createSpan({ cls: 'dot' }).style.background = it.color; c.appendText(it.name); });
  } catch (e) { head.setText(`⚠️ ${e.message}`); }
  const child = new MarkdownRenderChild(box);
  child.onunload = () => panel.destroy();
  ctx.addChild(child);
}

// ═══════════════════ 插件 ═══════════════════
export default class EdgeChartPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.api = new Binance(() => this.settings);
    registerCombo(this); // 右側邊欄「條件組合器」（先註冊：dev shim 的 _viewFactory 取最後一個 registerView）
    this.registerView(VIEW, (leaf) => new EdgeChartView(leaf, this));
    this.addRibbonIcon('candlestick-chart', 'Edge Chart', () => this.activate());
    this.addCommand({ id: 'open-edge-chart', name: '開啟 Edge Chart', callback: () => this.activate() });
    this.registerMarkdownCodeBlockProcessor('edge-chart', (src, el, ctx) => renderBlock(this, src, el, ctx));
    this.addSettingTab(new EdgeSettingTab(this.app, this));
  }
  hasKeys() { const c = this.settings[this.settings.mode]; return !!(c && c.key && c.secret); }
  async activate() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0];
    if (!leaf) { leaf = Platform.isMobile ? this.app.workspace.getLeaf(true) : this.app.workspace.getLeaf('tab'); await leaf.setViewState({ type: VIEW, active: true }); }
    this.app.workspace.revealLeaf(leaf);
  }
  async loadSettings() { this.settings = mergeSettings(await this.loadData()); }
  async saveSettings() { await this.saveData(this.settings); }
}
