// 策略影子模擬：逐行對照 live/bot/edgebot/strategies.py。
// 輸入 D = {tf: {ts[], o[], h[], l[], c[], v[]}}（只放已收盤 K 線，ts 為開盤 ms）
// 輸出 {events, status, overlays}；overlays 是畫圖用的序列（Python 版沒有）。
import * as I from './indicators.js';

export const TF_MS = { '30m': 1_800_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000, '1w': 604_800_000 };
const fin = Number.isFinite;

function ev(strat, sym, kind, ts, kw) {
  return { strat, sym, kind, ts, ...kw, id: `${strat}|${sym}|${kind}|${ts}` };
}

// side='right' 的 searchsorted
function ssRight(arr, v) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m + 1; else hi = m; } return lo; }

export function alignClosed(ltfCloseTs, htfTs, htfTf, series) {
  const hc = htfTs.map((t) => t + TF_MS[htfTf]);
  return ltfCloseTs.map((T) => { const j = ssRight(hc, T) - 1; return j >= 0 ? series[j] : NaN; });
}

export function htfFormingEma(cts, c, H, htfTf, n) {
  const E = I.ema(H.c, n), a = 2 / (n + 1), hclose = H.ts.map((t) => t + TF_MS[htfTf]);
  const en = I.full(cts.length), ep = I.full(cts.length);
  for (let i = 0; i < cts.length; i++) {
    const T = cts[i], j = ssRight(hclose, T) - 1;
    if (j < 0) continue;
    if (hclose[j] === T) { en[i] = E[j]; ep[i] = j >= 2 ? E[j - 2] : NaN; }
    else { en[i] = fin(E[j]) ? a * c[i] + (1 - a) * E[j] : NaN; ep[i] = j >= 1 ? E[j - 1] : NaN; }
  }
  return [en, ep];
}

const shift1 = (x) => [NaN, ...x.slice(0, -1)];
const shadow = (pos, pend) => pos ? { state: pos.side === 1 ? 'long' : 'short', entry: pos.entry, stop: pos.stop, tp: pos.tp, entry_ts: pos.entry_ts }
  : pend ? { state: 'pending', side: pend.side, px: pend.px } : { state: 'flat' };

// ═════════ A1 ═════════
export const A1 = {
  key: 'A1', title: 'A1 ETH 30m SuperTrend 回調', kind: 'directional', tf: '30m', defSym: 'ETHUSDT',
  needs: { '30m': 1500, '4h': 1000 },
  P: { st_period: 24, st_mult: 1.75, ema_len: 130, adx_len: 14, adx_min: 20, atr_len: 14, k_pull: 0.2, k_stop: 2.5, k_trail: 6.0, life: 4 },
  simulate(D, sym) {
    const p = this.P, B = D['30m'], { ts, o, h, l, c } = B, ms = TF_MS['30m'], cts = ts.map((t) => t + ms);
    const st = I.supertrend(h, l, c, p.st_period, p.st_mult), a30 = I.atr(h, l, c, p.atr_len), H4 = D['4h'];
    const ema4 = alignClosed(cts, H4.ts, '4h', I.ema(H4.c, p.ema_len));
    const adx4 = alignClosed(cts, H4.ts, '4h', I.adx(H4.h, H4.l, H4.c, p.adx_len));
    const c4a = alignClosed(cts, H4.ts, '4h', H4.c);
    const E = []; let pos = null, pend = null; const S = this.key, n = c.length;
    for (let i = 0; i < n; i++) {
      const t = cts[i];
      if (pos && !pos.fresh) {
        const hit = pos.side === 1 ? l[i] <= pos.stop : h[i] >= pos.stop;
        if (hit) { E.push(ev(S, sym, 'stop', t, { side: pos.side, px: pos.side === 1 ? Math.min(o[i], pos.stop) : Math.max(o[i], pos.stop), reason: pos.stop_kind, entry_px: pos.entry })); pos = null; }
      }
      if (pos) delete pos.fresh;
      if (pend && !pos && i >= pend.place) {
        let filled = null;
        if (pend.side === 1 && l[i] < pend.px) filled = Math.min(o[i], pend.px);
        else if (pend.side === -1 && h[i] > pend.px) filled = Math.max(o[i], pend.px);
        if (filled !== null) {
          const sd = pend.side, stop = filled - sd * p.k_stop * pend.atr;
          pos = { side: sd, entry: filled, stop, stop_kind: '初始停損', hh: filled, ll: filled, fresh: true, entry_ts: t };
          E.push(ev(S, sym, 'fill', t, { side: sd, px: filled, stop })); pend = null;
        } else if (i >= pend.expire) { E.push(ev(S, sym, 'cancel', t, { side: pend.side, px: pend.px })); pend = null; }
      }
      if (pos && fin(a30[i])) {
        if (pos.side === 1) { pos.hh = Math.max(pos.hh, h[i]); const ns = pos.hh - p.k_trail * a30[i]; if (ns > pos.stop) { pos.stop = ns; pos.stop_kind = '移動停損'; E.push(ev(S, sym, 'trail', t, { side: 1, stop: ns })); } }
        else { pos.ll = Math.min(pos.ll, l[i]); const ns = pos.ll + p.k_trail * a30[i]; if (ns < pos.stop) { pos.stop = ns; pos.stop_kind = '移動停損'; E.push(ev(S, sym, 'trail', t, { side: -1, stop: ns })); } }
      }
      if (pos && ((pos.side === 1 && st.dir[i] === -1) || (pos.side === -1 && st.dir[i] === 1))) {
        E.push(ev(S, sym, 'exit', t, { side: pos.side, px: c[i], reason: 'SuperTrend 翻轉', entry_px: pos.entry })); pos = null;
      }
      if (!pos && !pend) {
        let sig = 0;
        if (fin(ema4[i]) && fin(adx4[i]) && fin(a30[i]) && adx4[i] >= p.adx_min) {
          if (st.dir[i] === 1 && c4a[i] > ema4[i]) sig = 1; else if (st.dir[i] === -1 && c4a[i] < ema4[i]) sig = -1;
        }
        if (sig && a30[i] > 0) {
          const px = c[i] - sig * p.k_pull * a30[i];
          pend = { side: sig, px, atr: a30[i], place: i + 1, expire: i + p.life };
          E.push(ev(S, sym, 'entry', t, { side: sig, order: 'LIMIT', px, ref: c[i], atr: a30[i], stop_k: p.k_stop, stop: px - sig * p.k_stop * a30[i], expire_ts: t + p.life * ms,
            view: { c4: c4a[i], ema4: ema4[i], adx: adx4[i], adxMin: p.adx_min, stDir: st.dir[i], stLine: st.line[i] } })); // view＝顯示用（開倉條件列），不影響訊號
        }
      }
    }
    const i = n - 1;
    return {
      events: E,
      status: { price: c[i], bar_close: cts[i], gate: (c4a[i] > ema4[i] ? '多' : '空') + (adx4[i] >= p.adx_min ? ' ADX✓' : ' ADX✗'), adx4: adx4[i], ema4: ema4[i], shadow: shadow(pos, pend),
        view: { c4: c4a[i], ema4: ema4[i], adx: adx4[i], adxMin: p.adx_min, stDir: st.dir[i], stLine: st.line[i] } },
      overlays: [
        { name: 'SuperTrend↑', color: '#26a69a', data: st.line.map((v, k) => (st.dir[k] === 1 ? v : NaN)) },
        { name: 'SuperTrend↓', color: '#ef5350', data: st.line.map((v, k) => (st.dir[k] === -1 ? v : NaN)) },
        { name: '4h EMA130', color: '#f0b90b', data: ema4, step: true },
      ],
      band: { name: 'ADX≥20', data: adx4.map((v) => (v >= p.adx_min ? 1 : 0)), color: 'rgba(240,185,11,0.06)' },
    };
  },
};

// ═════════ B1-a ═════════
export const B1a = {
  key: 'B1a', title: 'B1-a 1h 唐奇安緩衝突破（只多）', kind: 'directional', tf: '1h', defSym: 'BTCUSDT',
  needs: { '1h': 1500, '4h': 600, '1d': 300 }, P: { donch: 26, atr: 14, buf: 0.6, sl: 1.75, e4: 56, e1: 12 },
  simulate(D, sym) {
    const p = this.P, { ts, o, h, l, c } = D['1h'], cts = ts.map((t) => t + TF_MS['1h']), a = I.atr(h, l, c, p.atr);
    const [e4] = htfFormingEma(cts, c, D['4h'], '4h', p.e4), [e1] = htfFormingEma(cts, c, D['1d'], '1d', p.e1);
    const dh = I.rollExt(shift1(h), p.donch, 'max');
    const E = []; let pos = null; const S = this.key;
    for (let i = 0; i < c.length; i++) {
      const t = cts[i], aligned = fin(e4[i]) && fin(e1[i]) && c[i] > e4[i] && c[i] > e1[i];
      if (pos && !pos.fresh) {
        if (l[i] <= pos.stop) { E.push(ev(S, sym, 'stop', t, { side: 1, px: Math.min(o[i], pos.stop), reason: '初始停損', entry_px: pos.entry })); pos = null; }
        else if (!aligned) { E.push(ev(S, sym, 'exit', t, { side: 1, px: c[i], reason: '跌破 4h EMA56 或 1D EMA12', entry_px: pos.entry })); pos = null; continue; }
      }
      if (pos) { delete pos.fresh; continue; }
      if (aligned && fin(dh[i]) && fin(a[i]) && c[i] > dh[i] + p.buf * a[i]) {
        const stop = Math.max(c[i] - p.sl * a[i], c[i] * 0.5);
        pos = { side: 1, entry: c[i], stop, fresh: true, entry_ts: t };
        E.push(ev(S, sym, 'entry', t, { side: 1, order: 'MARKET', px: c[i], ref: c[i], atr: a[i], stop_k: p.sl, stop, view: { trigger: dh[i] + p.buf * a[i], e4: e4[i], e1: e1[i] } }));
      }
    }
    const i = c.length - 1;
    return {
      events: E,
      status: { price: c[i], bar_close: cts[i], gate: c[i] > e4[i] && c[i] > e1[i] ? '多' : '關', trigger: dh[i] + p.buf * a[i], shadow: shadow(pos),
        view: { trigger: dh[i] + p.buf * a[i], e4: e4[i], e1: e1[i] } },
      overlays: [
        { name: '觸發線 前26高+0.6ATR', color: '#ab47bc', data: dh.map((v, k) => v + p.buf * a[k]) },
        { name: '4h EMA56', color: '#f0b90b', data: e4 },
        { name: '1D EMA12', color: '#42a5f5', data: e1 },
      ],
    };
  },
};

// ═════════ B1-b ═════════
export const B1b = {
  key: 'B1b', title: 'B1-b 1h 多週期動能突破（多空）', kind: 'directional', tf: '1h', defSym: 'BTCUSDT',
  needs: { '1h': 1500, '4h': 600, '1d': 300 }, P: { lb: 26, ema_exit: 35, e4: 21, e1: 16, sl: 3.295829874337854, tp: 8.681332636811806, atr: 14 },
  simulate(D, sym) {
    const p = this.P, { ts, o, h, l, c } = D['1h'], cts = ts.map((t) => t + TF_MS['1h']), a = I.atr(h, l, c, p.atr), ex = I.ema(c, p.ema_exit);
    const [e4n, e4p] = htfFormingEma(cts, c, D['4h'], '4h', p.e4), [e1n, e1p] = htfFormingEma(cts, c, D['1d'], '1d', p.e1);
    const up = I.rollExt(shift1(h), p.lb, 'max'), dn = I.rollExt(shift1(l), p.lb, 'min');
    const d = (en, epv, ci) => (!(fin(en) && fin(epv)) ? 0 : ci > en && en > epv ? 1 : ci < en && en < epv ? -1 : 0);
    const E = []; let pos = null, agreeLast = 0; const S = this.key;
    for (let i = 0; i < c.length; i++) {
      const t = cts[i], d4 = d(e4n[i], e4p[i], c[i]), d1 = d(e1n[i], e1p[i], c[i]);
      const agree = d4 !== 0 && d4 === d1 ? d4 : 0; agreeLast = agree;
      if (pos && !pos.fresh) {
        const sd = pos.side, hitSl = sd === 1 ? l[i] <= pos.stop : h[i] >= pos.stop, hitTp = sd === 1 ? h[i] >= pos.tp : l[i] <= pos.tp;
        if (hitSl) { E.push(ev(S, sym, 'stop', t, { side: sd, px: sd === 1 ? Math.min(o[i], pos.stop) : Math.max(o[i], pos.stop), reason: '停損', entry_px: pos.entry })); pos = null; }
        else if (hitTp) { E.push(ev(S, sym, 'stop', t, { side: sd, px: sd === 1 ? Math.max(o[i], pos.tp) : Math.min(o[i], pos.tp), reason: '停利', entry_px: pos.entry })); pos = null; }
        else if (fin(ex[i]) && ((sd === 1 && c[i] < ex[i]) || (sd === -1 && c[i] > ex[i]))) { E.push(ev(S, sym, 'exit', t, { side: sd, px: c[i], reason: '收盤穿越 1h EMA35', entry_px: pos.entry })); pos = null; continue; }
      }
      if (pos) { delete pos.fresh; continue; }
      if (i < 60 || !fin(a[i]) || a[i] <= 0) continue;
      let sig = 0;
      if (agree === 1 && fin(up[i]) && c[i] > up[i]) sig = 1; else if (agree === -1 && fin(dn[i]) && c[i] < dn[i]) sig = -1;
      if (sig) {
        let stop = c[i] - sig * p.sl * a[i]; if (sig === 1) stop = Math.max(stop, c[i] * 0.5);
        let tp = c[i] + sig * p.tp * a[i]; if (sig === -1) tp = Math.max(tp, c[i] * 0.5);
        pos = { side: sig, entry: c[i], stop, tp, fresh: true, entry_ts: t };
        E.push(ev(S, sym, 'entry', t, { side: sig, order: 'MARKET', px: c[i], ref: c[i], atr: a[i], stop_k: p.sl, tp_k: p.tp, stop, tp, view: { up: up[i], dn: dn[i], ex: ex[i], d4, d1, e4: e4n[i], e1: e1n[i] } }));
      }
    }
    const i = c.length - 1;
    return {
      events: E,
      status: { price: c[i], bar_close: cts[i], gate: { 1: '多', '-1': '空', 0: '關' }[agreeLast], shadow: shadow(pos),
        view: { up: up[i], dn: dn[i], ex: ex[i], d4: d(e4n[i], e4p[i], c[i]), d1: d(e1n[i], e1p[i], c[i]), e4: e4n[i], e1: e1n[i] } },
      overlays: [
        { name: '唐奇安上 26', color: '#26a69a', data: up }, { name: '唐奇安下 26', color: '#ef5350', data: dn },
        { name: '1h EMA35（出場）', color: '#ab47bc', data: ex }, { name: '4h EMA21', color: '#f0b90b', data: e4n }, { name: '1D EMA16', color: '#42a5f5', data: e1n },
      ],
    };
  },
};

// ═════════ B3 ═════════
export const B3 = {
  key: 'B3', title: 'B3 BTC 30m 久盤放量突破', kind: 'directional', tf: '30m', defSym: 'BTCUSDT',
  needs: { '30m': 5000 }, P: { range_win: 96, conv_bars: 48, conv_pctl: 0.25, conv_lookback: 2880, vol_win: 96, vol_mult: 2.0, trail_win: 12 },
  LADDER: [[1.0, 0.5], [3.0, 1.5], [6.0, 2.7]],
  simulate(D, sym) {
    const p = this.P, { ts, o, h, l, c, v } = D['30m'], cts = ts.map((t) => t + TF_MS['30m']), n = c.length;
    const wHi = I.rollExt(h, p.range_win, 'max'), wLo = I.rollExt(l, p.range_win, 'min');
    const rho = wHi.map((hi, k) => { const mid = (hi + wLo[k]) / 2; return fin(mid) && mid > 0 ? (hi - wLo[k]) / mid : NaN; });
    const q = I.rollExt(rho, p.conv_bars, 'max'), qThr = I.rollQuantile(q, p.conv_lookback, p.conv_pctl);
    const conv = q.map((x, k) => fin(x) && fin(qThr[k]) && x <= qThr[k]);
    const vmed = I.rollQuantile(v, p.vol_win, 0.5), trLo = I.rollExt(l, p.trail_win, 'min'), trHi = I.rollExt(h, p.trail_win, 'max');
    const E = []; let pos = null, pend = null, armed = true; const S = this.key;
    for (let i = 0; i < n; i++) {
      const t = cts[i];
      if (i >= 1 && !conv[i - 1]) armed = true;
      if (pend) {
        const sd = pend.side, fill = o[i], risk = Math.abs(fill - pend.stop);
        if (risk > 0 && (fill - pend.stop) * sd > 0) {
          const lad = this.LADDER.map(([m, g]) => [fill + sd * m * risk, fill + sd * g * risk]);
          pos = { side: sd, entry: fill, stop: pend.stop, stop_kind: '初始停損', risk, lad, stage: 0, entry_ts: ts[i] };
          E.push(ev(S, sym, 'fill', ts[i], { side: sd, px: fill, stop: pend.stop }));
        }
        pend = null;
      }
      if (pos) {
        const sd = pos.side, hit = sd === 1 ? l[i] <= pos.stop : h[i] >= pos.stop;
        if (hit) { E.push(ev(S, sym, 'stop', t, { side: sd, px: sd === 1 ? Math.min(o[i], pos.stop) : Math.max(o[i], pos.stop), reason: pos.stop_kind, entry_px: pos.entry })); pos = null; }
        else {
          const mPx = sd === 1 ? h[i] : l[i], old = pos.stop;
          while (pos.stage < this.LADDER.length && (mPx - pos.lad[pos.stage][0]) * sd >= 0) {
            const lock = pos.lad[pos.stage][1]; pos.stage++;
            if ((lock - pos.stop) * sd > 0) { pos.stop = lock; pos.stop_kind = '階梯鎖利'; }
          }
          const tr = sd === 1 ? trLo[i] : trHi[i];
          if (fin(tr) && (tr - pos.stop) * sd > 0) { pos.stop = tr; pos.stop_kind = '移動停損'; }
          if (pos.stop !== old) E.push(ev(S, sym, 'trail', t, { side: sd, stop: pos.stop, reason: pos.stop_kind }));
        }
      }
      if (!pos && !pend && armed && i >= 1 && conv[i - 1]) {
        const m = vmed[i - 1], hi = wHi[i - 1], lo = wLo[i - 1];
        if (fin(m) && m > 0 && v[i] >= p.vol_mult * m && fin(hi) && hi > lo) {
          const sig = c[i] > hi ? 1 : c[i] < lo ? -1 : 0;
          if (sig) {
            const stop = sig === 1 ? lo : hi; armed = false; pend = { side: sig, stop };
            E.push(ev(S, sym, 'entry', t, { side: sig, order: 'MARKET', px: c[i], ref: c[i], stop, range_hi: hi, range_lo: lo,
              view: { conv: conv[i - 1], hi, lo, width: q[i - 1], widthThr: qThr[i - 1], volThr: p.vol_mult * m, armed: true } }));
          }
        }
      }
    }
    const i = n - 1;
    return {
      events: E,
      status: { price: c[i], bar_close: cts[i], gate: conv[i] ? '久盤中' : '非久盤', armed, shadow: pend ? { state: 'pending', side: pend.side } : shadow(pos),
        view: { conv: conv[i], hi: wHi[i], lo: wLo[i], width: q[i], widthThr: qThr[i], volThr: p.vol_mult * vmed[i], armed } },
      overlays: [
        { name: '96 根高', color: '#26a69a', data: wHi }, { name: '96 根低', color: '#ef5350', data: wLo },
        { name: '移動停損·多(12低)', color: 'rgba(127,176,105,0.6)', data: trLo, hidden: true },
      ],
      band: { name: '久盤', data: conv.map((x) => (x ? 1 : 0)), color: 'rgba(66,165,245,0.13)' },
    };
  },
};

// ═════════ A3 ═════════
export function makeA3(variant = 'S1') {
  return {
    key: variant === 'S1' ? 'A3' : 'A3S0', title: `A3 體制持倉 ${variant}`, kind: 'exposure', tf: '4h', defSym: 'BTCUSDT',
    needs: { '4h': 1500, '1d': 1000, '1w': 500 },
    simulate(D, sym) {
      const H = D['4h'], c4t = H.ts.map((t) => t + TF_MS['4h']), c = H.c;
      const e21 = I.emaA0(c, 21), e55 = I.emaA0(c, 55), e200 = I.emaA0(c, 200);
      const stack = c.map((_, k) => e21[k] > e55[k] && e55[k] > e200[k]);
      const d1 = D['1d'], e1 = I.emaA0(d1.c, 200);
      const up1d = alignClosed(c4t, d1.ts, '1d', d1.c.map((x, k) => (x > e1[k] ? 1 : 0)));
      const W = D['1w'], osc = I.swingV5(W.o, W.c, W.v);
      const os = osc.map((x) => (fin(x) ? x : 0) < -40);
      const recent = os.map((_, k) => { for (let j = Math.max(0, k - 7); j <= k; j++) if (os[j]) return 1; return 0; });
      const wos = alignClosed(c4t, W.ts, '1w', recent), oscA = alignClosed(c4t, W.ts, '1w', osc);
      const regime = stack.map((s, k) => s && up1d[k] > 0.5);
      const d1cA = alignClosed(c4t, d1.ts, '1d', d1.c), d1eA = alignClosed(c4t, d1.ts, '1d', e1); // 只給畫面用
      const tgt = regime.map((r, k) => (variant === 'S0' ? (r ? 1 : 0) : (r ? 0.5 : 0) + (wos[k] > 0.5 ? 0.5 : 0)));
      const E = []; let cur = 0;
      for (let i = 0; i < c.length; i++) {
        if (Math.abs(tgt[i] - cur) >= 0.05 || (tgt[i] === 0 && cur !== 0)) {
          E.push(ev(this.key, sym, 'target', c4t[i], { frm: cur, to: tgt[i], px: c[i], reason: `體制${regime[i] ? '成立' : '不成立'}・週線超賣${wos[i] > 0.5 ? '有' : '無'}` }));
          cur = tgt[i];
        }
      }
      const i = c.length - 1;
      return {
        events: E,
        status: { price: c[i], bar_close: c4t[i], target: tgt[i], gate: regime[i] ? '體制成立' : '空手', wosc: oscA[i], shadow: { state: 'exposure', target: tgt[i] },
          view: { variant, e21: e21[i], e55: e55[i], e200: e200[i], stack: stack[i], d1c: d1cA[i], d1e: d1eA[i], up1d: up1d[i] > 0.5, wos: wos[i] > 0.5, osc: oscA[i] } },
        overlays: [{ name: '4h EMA21', color: '#26a69a', data: e21 }, { name: '4h EMA55', color: '#f0b90b', data: e55 }, { name: '4h EMA200', color: '#ef5350', data: e200 }],
        band: { name: '體制成立', data: regime.map((r) => (r ? 1 : 0)), color: 'rgba(38,166,154,0.12)' },
        exposure: tgt,
      };
    },
  };
}

// ═════════ B2 ═════════
export const B2 = {
  key: 'B2', title: 'B2 日線 SMA200＋波動目標 30%', kind: 'exposure', tf: '1d', defSym: 'BTCUSDT',
  needs: { '1d': 400 }, P: { sma: 200, vol_win: 30, vt: 0.3, max_w: 1.0, band: 0.05 },
  simulate(D, sym) {
    const p = this.P, { ts, c } = D['1d'], cts = ts.map((t) => t + TF_MS['1d']), s = I.sma(c, p.sma);
    const lr = c.map((x, k) => (k ? Math.log(x) - Math.log(c[k - 1]) : NaN));
    const rv = I.rollStd(lr, p.vol_win).map((x) => x * Math.sqrt(365));
    const E = [], expo = []; let cur = 0, tw = 0;
    for (let i = 0; i < c.length; i++) {
      const inreg = fin(s[i]) && c[i] > s[i];
      tw = fin(rv[i]) && rv[i] > 0 ? Math.min(p.vt / rv[i], p.max_w) : 0;
      let nw = cur;
      if (!inreg) nw = 0; else if (cur === 0) nw = tw; else if (Math.abs(tw - cur) >= p.band * cur) nw = tw;
      if (nw !== cur) {
        E.push(ev(this.key, sym, 'target', cts[i], { frm: cur, to: Math.round(nw * 1e4) / 1e4, px: c[i], reason: `${inreg ? 'SMA200 之上' : '跌破 SMA200'}・30 日波動 ${Math.round(rv[i] * 100)}%` }));
        cur = nw;
      }
      expo.push(cur);
    }
    const i = c.length - 1;
    return {
      events: E,
      status: { price: c[i], bar_close: cts[i], target: cur, gate: c[i] > s[i] ? 'SMA200 之上' : 'SMA200 之下', shadow: { state: 'exposure', target: cur },
        view: { sma: s[i], rv: rv[i], tw, vt: p.vt, maxW: p.max_w, band: p.band } },
      overlays: [{ name: '日線 SMA200', color: '#f0b90b', data: s }],
      band: { name: 'SMA200 之上', data: c.map((x, k) => (x > s[k] ? 1 : 0)), color: 'rgba(38,166,154,0.10)' },
      exposure: expo,
    };
  },
};

export const STRATEGIES = {
  'A1': { s: A1, sym: 'ETHUSDT' },
  'B1a-BTC': { s: B1a, sym: 'BTCUSDT' }, 'B1a-ETH': { s: B1a, sym: 'ETHUSDT' },
  'B1b-BTC': { s: B1b, sym: 'BTCUSDT' },
  'B3': { s: B3, sym: 'BTCUSDT' },
  'A3-S1': { s: makeA3('S1'), sym: 'BTCUSDT' }, 'A3-S0': { s: makeA3('S0'), sym: 'BTCUSDT' },
  'B2-BTC': { s: B2, sym: 'BTCUSDT' }, 'B2-ETH': { s: B2, sym: 'ETHUSDT' },
};
