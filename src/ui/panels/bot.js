import { fmt, pct, tstr } from '../common.js';

export async function render(p, ctx) {
  const path = ctx.settings.signalsPath;
  let j = null;
  try { if (await ctx.app.vault.adapter.exists(path)) j = JSON.parse(await ctx.app.vault.adapter.read(path)); } catch (e) { p.createDiv({ text: `⚠️ 讀 ${path} 失敗：${e.message}` }); return; }
  if (!j) { p.createDiv({ text: `找不到 ${path}。在 bot 的 config.json 設 vault_export_dir 指到這個 vault 的資料夾，bot 每次重算都會寫一份。` }); return; }
  const age = (Date.now() - j.updated) / 60000;
  p.createDiv({ cls: age > 90 ? 'edge-danger' : 'edge-muted', text: `bot 模式 ${j.mode}｜更新 ${tstr(j.updated)}（${age.toFixed(0)} 分鐘前）${age > 90 ? '｜⚠️ bot 可能停了' : ''}` });
  for (const [name, st] of Object.entries(j.status || {})) {
    const sh = st.shadow || {};
    const shs = sh.state === 'long' || sh.state === 'short' ? `影子${sh.state === 'long' ? '多' : '空'} @${fmt(sh.entry)}` : sh.state === 'exposure' ? `目標 ${pct(sh.target)}` : sh.state === 'pending' ? '掛單中' : '空手';
    const r = p.createDiv({ cls: 'edge-ev' });
    r.createSpan({ cls: 'edge-ev-k', text: name });
    r.createSpan({ text: `${st.sym} ${fmt(st.price)}｜${st.gate}｜${shs}` });
    r.onclick = () => ctx.selectStrat(name);
  }
  const mg = Object.entries(j.managed || {});
  p.createDiv({ cls: 'edge-title', text: `bot 管理中的部位（${mg.length}）` });
  for (const [sym, m] of mg) p.createDiv({ cls: 'edge-ev', text: `${sym} ${m.strat} ${m.status} ${m.side === 1 ? '多' : '空'} ${m.qty} 停損 ${fmt(m.stop)}` });
}
