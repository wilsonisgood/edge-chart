// 畫面用的「離觸發還差多少」。只讀 R.status.view（JS 專屬的顯示欄位），⛔ 不影響訊號與 parity。
import { TF_MS } from './core/strategies.js';

const fin = Number.isFinite;
export const fmt = (x, nd) => (!fin(+x) ? '—' : (+x).toLocaleString(undefined, { maximumFractionDigits: nd ?? (Math.abs(x) >= 1000 ? 1 : Math.abs(x) >= 10 ? 2 : Math.abs(x) >= 1 || !+x ? 4 : Math.min(10, 3 - Math.floor(Math.log10(Math.abs(x))))) }));
export const pct = (x) => (!fin(+x) ? '—' : `${Math.abs(x) > 0 && Math.abs(x) < 0.1 ? +(x * 100).toFixed(1) : Math.round(x * 100)}%`);
export const sgn = (x) => (!fin(x) ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`);
const away = (px, lvl) => sgn(lvl / px - 1); // 價格要走多少才到 lvl
const dirTxt = { 1: '多', '-1': '空', 0: '平' };

/** 下一根（策略週期）收盤的時間與倒數字串 */
export function nextClose(tf, lastClose, now = Date.now()) {
  const ms = TF_MS[tf]; let t = lastClose + ms;
  while (t <= now) t += ms;
  const left = t - now, h = Math.floor(left / 3.6e6), m = Math.floor((left % 3.6e6) / 6e4), s = Math.floor((left % 6e4) / 1e3);
  const at = new Date(t).toLocaleString([], { hour: '2-digit', minute: '2-digit', ...(ms >= 86.4e6 ? { month: '2-digit', day: '2-digit' } : {}) });
  const leftTxt = `${h ? `${h} 小時 ` : ''}${h < 1 ? `${m}分 ${String(s).padStart(2, '0')}秒` : `${m}分`}後`;
  return { t, left: leftTxt, text: `${at}（${h ? `${h} 小時 ` : ''}${h < 1 ? `${m} 分 ${String(s).padStart(2, '0')} 秒` : `${m} 分`}後）` };
}

/**
 * @returns {{rows: {ok: boolean|null, text: string}[], hint: string}}
 *   rows：每個進場／曝險條件現在成不成立、差多少；hint：一句話「接下來要等什麼」。
 */
export function insight(ent, R, px, opts = {}) {
  const st = R && R.status; if (!st || !st.view) return { rows: [], hint: '' };
  return insightAt(ent, st.view, st.shadow || {}, px, { target: st.target, ...opts });
}

/** 吃任意一根 K 的 view（例如 entry 事件附的 view）。opts: { mult, target }（target＝曝險型目標，hint 用） */
export function insightAt(ent, v, shadow, px, opts = {}) {
  if (!v) return { rows: [], hint: '' };
  const s = ent.s, sh = shadow || {}, flat = sh.state === 'flat';
  const R = { status: { target: opts.target } };
  const rows = [], row = (ok, text) => rows.push({ ok, text });
  let hint = '';
  switch (s.key) {
    case 'A1': {
      const tr = v.c4 > v.ema4 ? 1 : -1;
      row(true, `4h 收 ${fmt(v.c4)} ${tr === 1 ? '>' : '<'} EMA130 ${fmt(v.ema4)}（${sgn(v.c4 / v.ema4 - 1)}）⇒ 只做${dirTxt[tr]}`);
      row(v.adx >= v.adxMin, v.adx >= v.adxMin ? `4h ADX ${fmt(v.adx, 1)} ≥ ${v.adxMin}` : `4h ADX ${fmt(v.adx, 1)}，還差 ${fmt(v.adxMin - v.adx, 1)} 到 ${v.adxMin}`);
      row(v.stDir === tr, `30m SuperTrend ${dirTxt[v.stDir]}（線 ${fmt(v.stLine)}，${away(px, v.stLine)}）${v.stDir === tr ? '' : ` ⇒ 要翻${dirTxt[tr]}`}`);
      if (flat) hint = v.adx >= v.adxMin && v.stDir === tr ? `條件都成立：下一根 30m 收盤會掛${dirTxt[tr]}單` : v.stDir !== tr ? `等 30m SuperTrend 翻${dirTxt[tr]}（價格要越過 ${fmt(v.stLine)}）` : '等 4h ADX 回到 20 以上';
      break;
    }
    case 'B1a': {
      row(px > v.e4, `4h EMA56 ${fmt(v.e4)}（${away(px, v.e4)}）`);
      row(px > v.e1, `1D EMA12 ${fmt(v.e1)}（${away(px, v.e1)}）`);
      row(px > v.trigger, `觸發價 ${fmt(v.trigger)}（${away(px, v.trigger)}）`);
      if (flat) hint = px > v.e4 && px > v.e1 ? `1h 收盤站上 ${fmt(v.trigger)} 就進多` : `要先站回兩條 EMA 之上，再收過 ${fmt(v.trigger)}`;
      break;
    }
    case 'B1b': {
      const ag = v.d4 !== 0 && v.d4 === v.d1 ? v.d4 : 0;
      row(v.d4 !== 0, `4h EMA21 ${fmt(v.e4)} 方向 ${dirTxt[v.d4]}`);
      row(v.d1 !== 0 && v.d1 === v.d4, `1D EMA16 ${fmt(v.e1)} 方向 ${dirTxt[v.d1]}`);
      if (ag === 1) row(px > v.up, `唐奇安上 ${fmt(v.up)}（${away(px, v.up)}）`);
      else if (ag === -1) row(px < v.dn, `唐奇安下 ${fmt(v.dn)}（${away(px, v.dn)}）`);
      else row(null, `通道 ${fmt(v.dn)} – ${fmt(v.up)}`);
      if (flat) hint = ag === 1 ? `1h 收盤 > ${fmt(v.up)} 進多` : ag === -1 ? `1h 收盤 < ${fmt(v.dn)} 進空` : '兩個週期方向不一致，暫不進場';
      break;
    }
    case 'B3': {
      row(v.conv, v.conv ? `久盤中：96 根區間 ${fmt(v.lo)} – ${fmt(v.hi)}` : `區間寬度 ${pct(v.width)}，要 ≤ ${pct(v.widthThr)} 才算久盤`);
      row(v.armed, v.armed ? '已武裝（這段久盤還沒進過場）' : '這段久盤已進過場，要先離開久盤');
      if (v.conv) row(null, `放量門檻 ${fmt(v.volThr, 0)}（近 96 根中位數 ×2）`);
      if (flat) hint = v.conv && v.armed ? `30m 放量且收盤 > ${fmt(v.hi)} 進多、< ${fmt(v.lo)} 進空` : '等波動收斂成久盤';
      break;
    }
    case 'A3': case 'A3S0': {
      row(v.stack, `4h EMA21 ${fmt(v.e21)} ${v.e21 > v.e55 ? '>' : '<'} 55 ${fmt(v.e55)} ${v.e55 > v.e200 ? '>' : '<'} 200 ${fmt(v.e200)}`);
      row(v.up1d, `日線收 ${fmt(v.d1c)} vs EMA200 ${fmt(v.d1e)}（${sgn(v.d1c / v.d1e - 1)}）`);
      if (v.variant === 'S1') row(v.wos, `週線 8 週內超賣（osc < −40）：${v.wos ? '有 ⇒ +50%' : '無'}（osc ${fmt(v.osc, 1)}）`);
      const reg = v.stack && v.up1d;
      hint = v.variant === 'S1' ? `目標 = 體制 ${reg ? '50%' : '0%'} ＋ 超賣 ${v.wos ? '50%' : '0%'} = ${pct(R.status.target)}` : `體制${reg ? '成立 ⇒ 100%' : '不成立 ⇒ 0%'}`;
      break;
    }
    case 'B2': {
      const above = px > v.sma;
      row(above, `日線 SMA200 ${fmt(v.sma)}（${away(px, v.sma)}）`);
      row(null, `30 日年化波動 ${pct(v.rv)} ⇒ 目標 = ${pct(v.vt)} ÷ ${pct(v.rv)} = ${pct(v.tw)}${v.tw >= v.maxW ? '（上限）' : ''}`);
      hint = R.status.target > 0 ? `目前 ${pct(R.status.target)}；新目標跟現在差 ≥ ${pct(v.band)}（相對）才調` : `日線收盤站上 ${fmt(v.sma)} 才恢復曝險，屆時約 ${pct(v.tw)}`;
      break;
    }
    default: break;
  }
  if (s.kind === 'exposure' && fin(opts.mult) && opts.mult !== 1) hint += `｜× 倍數 ${opts.mult} = 帳戶 ${pct(R.status.target * opts.mult)}`;
  return { rows, hint };
}
