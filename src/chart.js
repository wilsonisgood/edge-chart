// K 線＋策略疊加圖（lightweight-charts v4）。可放在側欄 view，也可嵌在筆記的 ```edge-chart``` 區塊。
// 外觀照 TradingView：深色底、紅綠實心 K、左上 OHLC 列、千分位價格軸、副圖各自一格（曝險、eric 波段）且時間軸只在最下面。
import { Setting } from 'obsidian';
import { createChart, CrosshairMode, LineStyle } from 'lightweight-charts';
import { STRATEGIES, TF_MS } from './core/strategies.js';
import { pct } from './insight.js';
import { SETTING_SECTIONS } from './settings.js';
import { ericOverlays, ericPane, ERIC_UP, ERIC_DN, ERIC_PANE, ERIC_WARM_BARS, DIV_BEAR, DIV_BULL } from './eric/index.js';

/** eric 指標圖例名（只畫參考，不進訊號） */
export const ERIC_TREND = 'eric 趋势', ERIC_SWING = 'eric 波段', ERIC_DIV = 'eric 背離';

const sec = (ms) => Math.floor(ms / 1000);
const fin = Number.isFinite;
const p2 = (n) => String(n).padStart(2, '0');

/** TradingView 版面配色（深色＝TV 深色主題；Obsidian 用淺色主題時換 TV 淺色） */
const TV = {
  dark: { bg: '#0f0f0f', text: '#d1d4dc', grid: 'rgba(242,242,242,0.06)', border: 'rgba(242,242,242,0.14)', cross: '#9598a1', crossLabel: '#363a45', up: '#089981', down: '#f23645' },
  light: { bg: '#ffffff', text: '#131722', grid: 'rgba(42,46,57,0.06)', border: 'rgba(42,46,57,0.16)', cross: '#9598a1', crossLabel: '#131722', up: '#089981', down: '#f23645' },
};
const tvTheme = () => (document.body.classList.contains('theme-light') ? TV.light : TV.dark);

/** K 線配色：tv＝TradingView 預設紅綠（預設）；muted＝低飽和（上漲空心淺灰框、下跌實心中灰）；classic＝舊版紅綠 */
export const CANDLE_THEMES = {
  tv: { up: '#089981', down: '#f23645', bUp: '#089981', bDown: '#f23645', volUp: 'rgba(8,153,129,0.45)', volDown: 'rgba(242,54,69,0.45)' },
  muted: { up: 'rgba(0,0,0,0)', down: '#7b8794', bUp: '#a8b2bd', bDown: '#7b8794', volUp: 'rgba(168,178,189,0.30)', volDown: 'rgba(123,135,148,0.30)' },
  classic: { up: '#26a69a', down: '#ef5350', bUp: '#26a69a', bDown: '#ef5350', volUp: 'rgba(38,166,154,0.35)', volDown: 'rgba(239,83,80,0.35)' },
};
export const OVERLAY_WIDTH = 2;
// 價格軸精度跟著價格大小（接近 TradingView）：≥10 兩位（ETH 1,633.10、SOL 70.35）、≥1 四位、<1 保留約 4 位有效數字（例 1000PEPEUSDT ≈ 0.0034 → 6 位）
const precOf = (px) => { const a = Math.abs(+px) || 1; return a >= 10 ? 2 : a >= 1 ? 4 : Math.min(10, 3 - Math.floor(Math.log10(a))); };
export const pxFormat = (px) => { const prec = precOf(px); return { type: 'price', precision: prec, minMove: 10 ** -prec }; };
/** 千分位＋固定小數（TradingView 的價格寫法：68,000.00） */
export const fmtPx = (v, prec) => (fin(v) ? v.toLocaleString('en-US', { minimumFractionDigits: prec, maximumFractionDigits: prec }) : '—');
const fmtVol = (v) => (!fin(v) ? '—' : v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(2)}K` : v.toFixed(0));
const TF_LABEL = { '1d': '1D', '1w': '1W' };
const WEEK = '日一二三四五六';

export const PRESETS = { ...Object.fromEntries(Object.keys(STRATEGIES).map((k) => [k, k])), none: '（純 K 線）' };

/** 把各週期 K 線取齊：策略需要的全部週期 ＋ 顯示週期 */
export async function loadData(api, stratName, sym, tf) {
  const D = {};
  const ent = STRATEGIES[stratName];
  const needs = ent ? { ...ent.s.needs } : {};
  needs[tf] = Math.max(needs[tf] || 0, 800);
  await Promise.all(Object.entries(needs).map(async ([t, n]) => { D[t] = await api.klines(sym, t, n); }));
  return D;
}

export function runStrategy(stratName, D, sym) {
  const ent = STRATEGIES[stratName];
  if (!ent) return null;
  return ent.s.simulate(D, sym);
}

const div = (parent, cls) => { const d = document.createElement('div'); d.className = cls; parent.appendChild(d); return d; };

export class ChartPanel {
  constructor(el, opts = {}) {
    this.el = el;
    this.opts = opts;
    this.hidden = new Set(opts.hidden || []);
    this.prec = 2;
    this.build();
  }

  /** 每一格共用的 TradingView 版面設定 */
  baseOptions() {
    const t = tvTheme();
    return {
      autoSize: true,
      layout: { background: { color: t.bg }, textColor: t.text, fontSize: 12, fontFamily: '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif' },
      grid: { vertLines: { color: t.grid }, horzLines: { color: t.grid } },
      crosshair: { mode: CrosshairMode.Normal,
        vertLine: { color: t.cross, style: LineStyle.LargeDashed, width: 1, labelBackgroundColor: t.crossLabel },
        horzLine: { color: t.cross, style: LineStyle.LargeDashed, width: 1, labelBackgroundColor: t.crossLabel } },
      rightPriceScale: { borderVisible: false, entireTextOnly: true },
      leftPriceScale: { visible: false },
      timeScale: { borderColor: t.border, timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 7,
        tickMarkFormatter: (ts, type) => { const d = new Date(ts * 1000); return type === 0 ? `${d.getFullYear()}` : type === 1 ? `${d.getMonth() + 1}月` : type === 2 ? `${d.getDate()}` : `${p2(d.getHours())}:${p2(d.getMinutes())}`; } },
      localization: { locale: 'en-US', timeFormatter: (ts) => {
        const d = new Date(ts * 1000), day = `週${WEEK[d.getDay()]} ${String(d.getFullYear()).slice(2)}/${p2(d.getMonth() + 1)}/${p2(d.getDate())}`;
        return this.tf === '1d' || this.tf === '1w' ? day : `${day} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
      } },
      handleScale: { axisPressedMouseMove: true, pinch: true }, handleScroll: { vertTouchDrag: false },
    };
  }

  build() {
    const t = tvTheme();
    this.el.classList.add('edge-tv');
    this.el.style.background = t.bg;
    this.mainEl = div(this.el, 'edge-pane edge-pane-main');
    this.ohlcEl = div(this.mainEl, 'edge-ohlc');
    this.chart = createChart(this.mainEl, { ...this.baseOptions(), localization: { ...this.baseOptions().localization, priceFormatter: (p) => fmtPx(p, this.prec) } });
    this.band = this.chart.addHistogramSeries({ priceScaleId: 'band', lastValueVisible: false, priceLineVisible: false });
    this.chart.priceScale('band').applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
    this.vol = this.chart.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });
    this.candles = this.chart.addCandlestickSeries({ priceLineVisible: true, priceLineStyle: LineStyle.Dotted, priceLineWidth: 1 });
    this.applyCandleTheme();
    this.lines = [];
    this.priceLines = [];

    // 副圖：每個一格、自己的右側刻度（TradingView 的 pane）。順序＝由上而下
    this.expoMax = 1;
    this.subs = [];
    this.expoSub = this.addSub('expo', (c) => c.addAreaSeries({ lineType: 1, lineWidth: 2, lineColor: '#42a5f5', topColor: 'rgba(66,165,245,0.35)', bottomColor: 'rgba(66,165,245,0.05)',
      lastValueVisible: true, priceLineVisible: false, crosshairMarkerVisible: false, title: '曝險',
      priceFormat: { type: 'custom', minMove: 0.01, formatter: (v) => pct(v) },
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: this.expoMax } }) }));
    // 波段副圖照 swing_filter.pine：白色階梯線＋超過 ±40 的部分畫成色塊（上紅、下綠，柱底在 ±40）。色塊先加，壓在線下面
    this.swingSub = this.addSub('swing', (c) => {
      const col = { lastValueVisible: false, priceLineVisible: false, priceFormat: { type: 'custom', minMove: 0.1, formatter: (v) => v.toFixed(1) } };
      this.swingGold = c.addHistogramSeries({ ...col, base: -40, color: 'rgba(255,152,0,0.6)' }); // 金色柱：−40 到 +40 整條（Pine color.new(color.orange, 40)）
      this.swingOB = c.addHistogramSeries({ ...col, base: 40, color: 'rgba(242,54,69,0.8)' });
      this.swingOS = c.addHistogramSeries({ ...col, base: -40, color: 'rgba(8,153,129,0.8)' });
      return c.addLineSeries({ lineWidth: 1, lineType: 1, color: ERIC_PANE, lastValueVisible: true, priceLineVisible: false, crosshairMarkerVisible: false,
        priceFormat: col.priceFormat,
        autoscaleInfoProvider: () => ({ priceRange: { minValue: -60, maxValue: 60 } }) });
    });

    // 各格同步：捲動／縮放、十字線。只從使用者正在操作的那一格往外推（副圖剛顯示、尺寸變動時不會反過來蓋掉主圖）
    this.active = this.chart;
    for (const [c, el] of [[this.chart, this.mainEl], ...this.subs.map((s) => [s.chart, s.el])]) {
      for (const ev of ['pointerdown', 'pointerenter', 'wheel', 'touchstart']) el.addEventListener(ev, () => { this.active = c; }, { passive: true });
      c.timeScale().subscribeVisibleLogicalRangeChange((r) => {
        if (this.syncing || !r || c !== this.active) return;
        this.syncing = true;
        for (const o of this.charts()) if (o !== c) o.timeScale().setVisibleLogicalRange(r);
        this.syncing = false;
      });
      c.subscribeCrosshairMove((p) => this.onCross(c, p));
    }
    this.ro = new ResizeObserver(() => this.alignScales());
    this.ro.observe(this.el);
  }

  addSub(key, mkSeries) {
    const el = div(this.el, `edge-pane edge-pane-sub edge-pane-${key}`);
    el.style.display = 'none';
    const base = this.baseOptions();
    const chart = createChart(el, { ...base, layout: { ...base.layout, attributionLogo: false } }); // TradingView 標誌只留主圖一個
    chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.1, bottom: 0.08 } });
    const sub = { key, el, chart, series: mkSeries(chart), on: false, lines: [], valAt: new Map() };
    this.subs.push(sub);
    return sub;
  }

  /** 全部 chart（主圖在前，副圖由上而下） */
  charts() { return [this.chart, ...(this.subs || []).map((s) => s.chart)]; }

  /** 開關副圖；時間軸只留在最下面那一格 */
  showSub(sub, on) {
    if (sub.on === on) return;
    sub.on = on; sub.el.style.display = on ? '' : 'none';
    const vis = this.subs.filter((s) => s.on), last = vis[vis.length - 1];
    this.chart.applyOptions({ timeScale: { visible: !last } });
    for (const s of this.subs) s.chart.applyOptions({ timeScale: { visible: s === last } });
    if (on) requestAnimationFrame(() => { const r = this.chart.timeScale().getVisibleLogicalRange(); if (r && sub.on) sub.chart.timeScale().setVisibleLogicalRange(r); });
  }

  /** 各格右側刻度寬度取齊，K 線才會上下對齊 */
  alignScales() {
    if (this.alignReq) return;
    this.alignReq = requestAnimationFrame(() => {
      this.alignReq = 0;
      const cs = [this.chart, ...this.subs.filter((s) => s.on).map((s) => s.chart)];
      if (cs.length < 2) return;
      try {
        const w = Math.max(...cs.map((c) => c.priceScale('right').width()));
        for (const c of cs) if (c.priceScale('right').width() !== w) c.applyOptions({ rightPriceScale: { minimumWidth: w } });
      } catch (e) { /* 圖已銷毀 */ }
    });
  }

  /** 十字線：更新 OHLC 列，並把其他格的十字線移到同一根 */
  onCross(src, p) {
    if (this.crossing) return;
    this.crossing = true;
    try {
      const t = p && p.point && p.time != null ? p.time : null;
      this.ohlcHover = t != null;
      this.showOhlc(t);
      for (const s of [{ chart: this.chart, series: this.candles, valAt: this.closeAt }, ...this.subs.filter((x) => x.on)]) {
        if (s.chart === src) continue;
        if (t == null) s.chart.clearCrosshairPosition();
        else { const v = s.valAt && s.valAt.get(t); s.chart.setCrosshairPosition(fin(v) ? v : 0, t, s.series); }
      }
    } catch (e) { /* 圖已銷毀 */ }
    this.crossing = false;
  }

  /** 左上 OHLC 列（TradingView 樣式）：t＝十字線所在的那根，null＝最後一根 */
  showOhlc(t) {
    const el = this.ohlcEl;
    if (!el || !this.barAt) return;
    const b = this.barAt.get(t != null ? t : this.lastT);
    el.textContent = '';
    const head = document.createElement('span'); head.className = 'edge-ohlc-sym';
    head.textContent = `${this.sym || ''} 永續 · ${TF_LABEL[this.tf] || this.tf || ''} · Binance`;
    el.appendChild(head);
    if (!b) return;
    const th = tvTheme(), up = b.close >= b.open, col = up ? th.up : th.down;
    const chg = b.close - b.open, ch = b.open ? (chg / b.open) * 100 : 0;
    const add = (k, v) => { const s = document.createElement('span'); s.className = 'edge-ohlc-kv'; const kk = document.createElement('i'); kk.textContent = k; const vv = document.createElement('b'); vv.textContent = v; vv.style.color = col; s.append(kk, vv); el.appendChild(s); };
    add('O', fmtPx(b.open, this.prec)); add('H', fmtPx(b.high, this.prec)); add('L', fmtPx(b.low, this.prec)); add('C', fmtPx(b.close, this.prec));
    const c = document.createElement('b'); c.className = 'edge-ohlc-chg'; c.style.color = col;
    c.textContent = `${chg >= 0 ? '+' : '−'}${fmtPx(Math.abs(chg), this.prec)} (${ch >= 0 ? '+' : '−'}${Math.abs(ch).toFixed(2)}%)`;
    el.appendChild(c);
    if (!this.hidden.has('volume') && fin(b.vol)) add('Vol', fmtVol(b.vol));
  }

  /** opts.candleTheme 可為 'tv'｜'muted'｜'classic'，或回傳它們的函式（讓設定改了馬上生效） */
  themeKey() { const v = typeof this.opts.candleTheme === 'function' ? this.opts.candleTheme() : this.opts.candleTheme; return CANDLE_THEMES[v] ? v : 'tv'; }
  applyCandleTheme() {
    const t = CANDLE_THEMES[this.themeKey()];
    this.theme = t;
    this.candles.applyOptions({ upColor: t.up, downColor: t.down, borderVisible: true, borderUpColor: t.bUp, borderDownColor: t.bDown, wickUpColor: t.bUp, wickDownColor: t.bDown });
  }

  /** 把高週期序列（以 bar 收盤時間為索引）展開到顯示週期 */
  static project(srcTs, srcTf, vals, dstTs, dstTf) {
    const out = new Array(dstTs.length).fill(NaN);
    if (!vals) return out;
    let j = -1; const sms = TF_MS[srcTf], dms = TF_MS[dstTf];
    for (let i = 0; i < dstTs.length; i++) {
      const T = dstTs[i] + dms; // 顯示 bar 收盤
      while (j + 1 < srcTs.length && srcTs[j + 1] + sms <= T) j++;
      if (srcTf === dstTf) out[i] = vals[i];
      else if (j >= 0) out[i] = vals[j];
    }
    return out;
  }

  /** 主繪圖：D 為 loadData 的結果；R 為策略模擬結果（可為 null）；sym 只用在 OHLC 列 */
  render({ D, tf, stratName, R, live, sym = '', extraEma = [], showMarkers = true, position = null, orders = null }) {
    this.applyCandleTheme();
    this.tf = tf; this.sym = sym;
    const B = D[tf];
    const ts = B.ts;
    const bars = ts.map((t, i) => ({ time: sec(t), open: B.o[i], high: B.h[i], low: B.l[i], close: B.c[i], vol: B.v[i] }));
    if (live && live.ts >= ts[ts.length - 1] + TF_MS[tf]) bars.push({ time: sec(live.ts), open: live.o, high: live.h, low: live.l, close: live.c, vol: live.v });
    this.candles.setData(bars.map(({ vol, ...b }) => b));
    this.barAt = new Map(bars.map((b) => [b.time, b]));
    this.closeAt = new Map(bars.map((b) => [b.time, b.close]));
    this.prec = precOf(bars[bars.length - 1].close);
    this.candles.applyOptions({ priceFormat: pxFormat(bars[bars.length - 1].close) });
    this.lastT = bars[bars.length - 1].time;
    const hasExpo = !!(R && R.exposure) && !this.hidden.has('曝險 %');
    const hasVol = !this.hidden.has('volume');
    // 成交量壓在主圖底部（同 TradingView）；曝險、eric 波段各自一格
    this.candles.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: hasVol ? 0.2 : 0.06 } });
    this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    this.vol.setData(hasVol ? bars.map((b) => ({ time: b.time, value: b.vol, color: b.close >= b.open ? this.theme.volUp : this.theme.volDown })) : []);
    for (const s of this.lines) this.chart.removeSeries(s);
    this.lines = [];
    for (const pl of this.priceLines) this.candles.removePriceLine(pl);
    this.priceLines = [];
    for (const sub of this.subs) { for (const pl of sub.lines) sub.series.removePriceLine(pl); sub.lines = []; }
    this.legend = [];

    const ent = STRATEGIES[stratName];
    const stf = ent ? ent.s.tf : tf;
    const addLine = (name, color, vals, step) => {
      this.legend.push({ name, color });
      if (this.hidden.has(name)) return;
      const s = this.chart.addLineSeries({ priceFormat: pxFormat(bars[bars.length - 1].close), color, lineWidth: OVERLAY_WIDTH, lineType: step ? 1 : 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: '' });
      s.setData(ts.map((t, i) => (fin(vals[i]) ? { time: sec(t), value: vals[i] } : { time: sec(t) })));
      this.lines.push(s);
    };
    if (R) {
      const src = D[stf].ts;
      for (const ov of R.overlays || []) {
        addLine(ov.name, ov.color, ChartPanel.project(src, stf, ov.data, ts, tf), ov.step);
      }
      if (R.band && !this.hidden.has(R.band.name)) {
        const bv = ChartPanel.project(src, stf, R.band.data, ts, tf);
        this.band.setData(ts.map((t, i) => ({ time: sec(t), value: bv[i] ? 1 : 0, color: bv[i] ? R.band.color : 'rgba(0,0,0,0)' })));
      } else this.band.setData([]);
      if (R.band) this.legend.push({ name: R.band.name, color: R.band.color, band: true });
      if (R.exposure) this.legend.push({ name: '曝險 %', color: '#42a5f5' });
      const sh = R.status.shadow;
      if (sh && (sh.state === 'long' || sh.state === 'short')) {
        this.priceLines.push(this.candles.createPriceLine({ price: sh.entry, color: '#9e9e9e', lineStyle: 2, lineWidth: 1, title: '影子進場' }));
        this.priceLines.push(this.candles.createPriceLine({ price: sh.stop, color: '#ef5350', lineStyle: 2, lineWidth: 1, title: '影子停損' }));
        if (fin(sh.tp)) this.priceLines.push(this.candles.createPriceLine({ price: sh.tp, color: '#26a69a', lineStyle: 2, lineWidth: 1, title: '影子停利' }));
      } else if (sh && sh.state === 'pending' && fin(sh.px)) {
        this.priceLines.push(this.candles.createPriceLine({ price: sh.px, color: '#f0b90b', lineStyle: 2, lineWidth: 1, title: '影子限價' }));
      }
    } else this.band.setData([]);
    // 曝險副圖
    if (hasExpo) {
      const ex = ChartPanel.project(D[stf].ts, stf, R.exposure, ts, tf);
      this.expoMax = Math.max(1, ...ex.filter(fin));
      const pts = ts.map((t, i) => ({ time: sec(t), value: ex[i] || 0 }));
      this.expoSub.series.setData(pts);
      this.expoSub.valAt = new Map(pts.map((p) => [p.time, p.value]));
    } else this.expoSub.series.setData([]);
    this.showSub(this.expoSub, hasExpo);

    const close = B.c;
    const palette = ['#e91e63', '#00bcd4', '#8bc34a', '#ff9800'];
    extraEma.forEach((n, k) => { if (n > 1) addLine(`EMA${n}`, palette[k % palette.length], emaSimple(close, n)); });

    this.renderEric(B, ts, tf);

    // 交易所上真的部位與停損停利（實線）；影子模擬是虛線
    if (position && +position.positionAmt) {
      const q = +position.positionAmt, en = +position.entryPrice, pnl = +position.unRealizedProfit;
      const sl = (orders || []).find((o) => o.kind === 'SL'), r = sl && Math.abs(en - sl.price) > 0 ? ((+position.markPrice - en) * Math.sign(q)) / Math.abs(en - sl.price) : NaN;
      this.priceLines.push(this.candles.createPriceLine({ price: en, color: '#42a5f5', lineWidth: 2, title: `持倉 ${q} ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}U${fin(r) ? ` ${r >= 0 ? '+' : ''}${r.toFixed(2)}R` : ''}` }));
      if (+position.liquidationPrice > 0) this.priceLines.push(this.candles.createPriceLine({ price: +position.liquidationPrice, color: '#ff6d00', lineStyle: 1, lineWidth: 1, title: '強平' }));
    }
    for (const o of orders || []) {
      const c = o.kind === 'SL' ? '#ef5350' : o.kind === 'TP' ? '#26a69a' : '#f0b90b';
      this.priceLines.push(this.candles.createPriceLine({ price: o.price, color: c, lineWidth: 2, title: o.kind === 'SL' ? '停損' : o.kind === 'TP' ? '停利' : `限價 ${o.qty || ''}` }));
    }

    // 事件標記
    const marks = [];
    if (R && showMarkers) {
      const dms = TF_MS[tf], t0 = ts[0];
      for (const e of R.events) {
        if (!['entry', 'exit', 'stop', 'fill', 'target'].includes(e.kind)) continue;
        // 事件 ts 是 bar 收盤（fill 是開盤）⇒ 對到顯示週期的那根
        const at = e.kind === 'fill' ? e.ts : e.ts - 1;
        const bt = Math.floor(at / dms) * dms;
        if (bt < t0) continue;
        const m = { time: sec(bt) };
        if (e.kind === 'entry') Object.assign(m, e.side === 1 ? { position: 'belowBar', color: '#26a69a', shape: 'arrowUp', text: e.order === 'LIMIT' ? '掛多' : '多' } : { position: 'aboveBar', color: '#ef5350', shape: 'arrowDown', text: e.order === 'LIMIT' ? '掛空' : '空' });
        else if (e.kind === 'fill') Object.assign(m, { position: e.side === 1 ? 'belowBar' : 'aboveBar', color: '#f0b90b', shape: 'circle', text: '' });
        else if (e.kind === 'exit') Object.assign(m, { position: e.side === 1 ? 'aboveBar' : 'belowBar', color: '#ab47bc', shape: 'square', text: '出' });
        else if (e.kind === 'stop') Object.assign(m, { position: e.side === 1 ? 'aboveBar' : 'belowBar', color: e.reason === '停利' ? '#26a69a' : '#ff6d00', shape: 'square', text: e.reason === '停利' ? '利' : '損' });
        else if (e.kind === 'target') Object.assign(m, e.to === 0 ? { position: 'aboveBar', color: '#ab47bc', shape: 'square', text: '出 0%' }
          : e.frm === 0 ? { position: 'belowBar', color: '#26a69a', shape: 'arrowUp', text: `進 ${pct(e.to)}` } // 進出場才標字，中途調整只畫小箭頭（%看副圖）
            : e.to > e.frm ? { position: 'belowBar', color: '#26a69a', shape: 'arrowUp', size: 0.5 } : { position: 'aboveBar', color: '#ff9800', shape: 'arrowDown', size: 0.5 });
        marks.push(m);
      }
      marks.sort((a, b) => a.time - b.time);
    }
    this.baseMarks = marks;
    this.applyMarkers();
    this.showOhlc(null);
    // 上緣留白跟著 OHLC 列高度（窄螢幕會換行），K 線與標記才不會被字蓋住
    const mh = this.mainEl.clientHeight, oh = this.ohlcEl.offsetHeight;
    if (mh > 0 && oh > 0) this.candles.priceScale().applyOptions({ scaleMargins: { top: Math.min(0.3, (oh + 14) / mh), bottom: hasVol ? 0.2 : 0.06 } });
    this.alignScales();
    return this.legend;
  }

  /** 額外 markers（條件組合器的「組」標記）：與策略 markers 合併排序後一起 setMarkers；render 重畫時保留 */
  setExtraMarkers(list) { this.extraMarks = list || []; this.applyMarkers(); }
  applyMarkers() {
    const all = [...(this.baseMarks || []), ...(this.extraMarks || []), ...(this.ericMarks || [])].sort((a, b) => a.time - b.time);
    try { this.candles.setMarkers(all); } catch (e) { /* 圖已銷毀 */ }
  }

  /** eric 趋势通道（主圖，逐根著色、細線）＋波段副圖（獨立一格，±40 外著色）＋頂／底背離（副圖與主圖都畫）。只畫參考；關閉時不計算 */
  renderEric(B, ts, tf) {
    const warn = B.c.length < ERIC_WARM_BARS ? `暖機不足（${B.c.length} < ${ERIC_WARM_BARS} 根）` : '';
    const hint = (t) => t + (warn ? '｜' + warn : '') + '｜只畫參考，不進訊號';
    this.legend.push({ name: ERIC_TREND, color: ERIC_UP, hint: hint('趋势过滤器通道'), warn: !!warn });
    this.legend.push({ name: ERIC_SWING, color: ERIC_PANE, hint: hint('波段过滤器副圖（±40）'), warn: !!warn });
    this.legend.push({ name: ERIC_DIV, color: DIV_BEAR, hint: hint('頂背離（紅）／底背離（綠）：osc pivot 與價格 pivot 反向；pivot 右側 3 根才確認，標記晚 3 根出現') });
    if (!this.hidden.has(ERIC_TREND)) {
      for (const ov of ericOverlays(B)) {
        const s = this.chart.addLineSeries({ color: ov.color, lineWidth: ov.thin ? 1 : OVERLAY_WIDTH, lineType: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: '' });
        s.setData(ts.map((t, i) => {
          if (!fin(ov.data[i])) return { time: sec(t) }; // 暖機前：whitespace
          const pt = { time: sec(t), value: ov.data[i] };
          if (ov.colors) pt.color = ov.colors[i] > 0 ? ERIC_UP : ERIC_DN;
          return pt;
        }));
        this.lines.push(s);
      }
    }
    const sub = this.swingSub, on = !this.hidden.has(ERIC_SWING), divOn = !this.hidden.has(ERIC_DIV);
    for (const s of this.divSub || []) sub.chart.removeSeries(s);
    this.divSub = [];
    this.ericMarks = [];
    const pane = on || divOn ? ericPane(B) : null;
    if (on) {
      const th = tvTheme(), osc = pane.series[0].data;
      const pts = ts.map((t, i) => (fin(osc[i]) ? { time: sec(t), value: osc[i] } : { time: sec(t) }));
      sub.series.applyOptions({ color: th === TV.light ? th.text : '#ffffff' }); // Pine 是 color.white；淺色主題改深色才看得到
      sub.series.setData(pts);
      this.swingOB.setData(ts.map((t, i) => (osc[i] > 40 ? { time: sec(t), value: osc[i] } : { time: sec(t) })));
      this.swingOS.setData(ts.map((t, i) => (osc[i] < -40 ? { time: sec(t), value: osc[i] } : { time: sec(t) })));
      this.swingGold.setData(ts.map((t, i) => (pane.gold[i] ? { time: sec(t), value: 40 } : { time: sec(t) })));
      sub.valAt = new Map(pts.filter((p) => fin(p.value)).map((p) => [p.time, p.value]));
      // ±40 在右側刻度標出數值（同 TradingView 的 hline）；0 軸只畫線
      for (const lv of pane.levels) sub.lines.push(sub.series.createPriceLine({ price: lv, color: lv === 0 ? 'rgba(150,150,150,0.45)' : 'rgba(150,150,150,0.7)', lineStyle: lv === 0 ? LineStyle.Dotted : LineStyle.Dashed, lineWidth: 1,
        axisLabelVisible: lv !== 0, axisLabelColor: '#787b86', axisLabelTextColor: '#ffffff', title: '' }));
    } else { sub.series.setData([]); this.swingOB.setData([]); this.swingOS.setData([]); this.swingGold.setData([]); }
    // 頂／底背離（swing_filter.pine v6）：兩個 pivot 連線＋文字標記；副圖連 osc、主圖連 K 線高／低點
    const subMarks = [];
    if (divOn) {
      const seg = (chart, a, b, color) => {
        const s = chart.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: '', autoscaleInfoProvider: () => null });
        s.setData([a, b]);
        return s;
      };
      for (const d of pane.divs) {
        const bear = d.kind === 'bear', color = bear ? DIV_BEAR : DIV_BULL, t0 = sec(ts[d.prev]), t1 = sec(ts[d.i]);
        const m = { time: t1, position: bear ? 'aboveBar' : 'belowBar', color, shape: bear ? 'arrowDown' : 'arrowUp', text: bear ? '頂背離' : '底背離', size: 0.6 };
        this.lines.push(seg(this.chart, { time: t0, value: d.prevPx }, { time: t1, value: d.px }, color));
        this.ericMarks.push(m);
        if (on) { this.divSub.push(seg(sub.chart, { time: t0, value: d.prevOsc }, { time: t1, value: d.osc }, color)); subMarks.push({ ...m }); }
      }
    }
    try { sub.series.setMarkers(subMarks); } catch (e) { /* */ }
    this.showSub(sub, on);
  }

  /** 即時 K：只更新最後一根的 candles／volume，不動 overlays、不 fit。回傳是否有套用 */
  updateLive(bar) {
    const t = sec(bar.ts);
    if (this.lastT != null && t < this.lastT) return false; // 舊的一根不回頭改
    try {
      this.candles.update({ time: t, open: bar.o, high: bar.h, low: bar.l, close: bar.c });
      if (!this.hidden.has('volume')) this.vol.update({ time: t, value: bar.v, color: bar.c >= bar.o ? this.theme.volUp : this.theme.volDown });
    } catch (e) { return false; }
    if (this.barAt) { this.barAt.set(t, { time: t, open: bar.o, high: bar.h, low: bar.l, close: bar.c, vol: bar.v }); this.closeAt.set(t, bar.c); }
    const isNew = t !== this.lastT;
    this.lastT = t;
    if (!this.crossing && this.ohlcEl && (isNew || !this.ohlcHover)) this.showOhlc(null);
    return true;
  }

  fit(nBars = 160) {
    const r = this.candles.data().length, range = { from: Math.max(0, r - nBars), to: r + 4 };
    // 價格軸回到自動縮放（同 TradingView 換標的）：拖過價格軸會關掉 autoScale，不重設的話換到價位差很多的標的，K 線會整個跑出畫面
    for (const c of this.charts()) { try { c.priceScale('right').applyOptions({ autoScale: true }); } catch (e) { /* */ } }
    this.active = this.chart;
    for (const c of this.charts()) c.timeScale().setVisibleLogicalRange(range);
    requestAnimationFrame(() => { for (const s of this.subs) if (s.on) s.chart.timeScale().setVisibleLogicalRange(this.chart.timeScale().getVisibleLogicalRange() || range); });
  }

  /** 截圖：主圖＋開著的副圖由上而下拼成一張（復盤快照用） */
  takeScreenshot() {
    const cs = [this.chart, ...this.subs.filter((s) => s.on).map((s) => s.chart)].map((c) => c.takeScreenshot());
    if (cs.length === 1) return cs[0];
    const out = document.createElement('canvas');
    out.width = Math.max(...cs.map((c) => c.width)); out.height = cs.reduce((a, c) => a + c.height, 0);
    const g = out.getContext('2d'); let y = 0;
    for (const c of cs) { g.drawImage(c, 0, y); y += c.height; }
    return out;
  }

  destroy() {
    try { if (this.ro) this.ro.disconnect(); } catch (e) { /* */ }
    for (const c of this.charts()) { try { c.remove(); } catch (e) { /* */ } }
  }
}

function emaSimple(x, n) {
  const out = new Array(x.length).fill(NaN); if (x.length < n) return out;
  const a = 2 / (n + 1); let p = 0; for (let i = 0; i < n; i++) p += x[i]; p /= n; out[n - 1] = p;
  for (let i = n; i < x.length; i++) { p = a * x[i] + (1 - a) * p; out[i] = p; }
  return out;
}

SETTING_SECTIONS.push((c, plugin) => {
  new Setting(c).setName('K 線配色').setDesc('TradingView：和 TradingView 預設相同的紅綠實心；低飽和：K 線與策略線一眼可分；經典紅綠：舊版')
    .addDropdown((d) => d.addOptions({ tv: 'TradingView（預設）', muted: '低飽和', classic: '經典紅綠' }).setValue(CANDLE_THEMES[plugin.settings.candleTheme] ? plugin.settings.candleTheme : 'tv')
      .onChange(async (v) => { plugin.settings.candleTheme = v; await plugin.saveSettings(); }));
});
