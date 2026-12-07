// 策略說明區塊：內容由 stratdoc-data.js 依參數產生；開合由 view 狀態列的「策略說明」按鈕管。
import { DOC } from './stratdoc-data.js';


export function renderStratDoc(el, ctx) {
  const ent = ctx.ent;
  if (!ent) return;
  const fn = DOC[ent.s.key];
  if (!fn) return;
  const d = fn(ent.s.P || {}, ctx.settings, ctx.strat, ent);
  const det = el.createDiv({ cls: 'edge-stratdoc' }); // 開合由狀態列的「策略說明」按鈕管
  det.createDiv({ cls: 'edge-stratdoc-title', text: ent.s.title });
  const dl = det.createEl('dl');
  const row = (k, v, src) => {
    dl.createEl('dt', { text: k });
    const dd = dl.createEl('dd', { text: v });
    if (src) dd.createSpan({ cls: `edge-src ${src === '規格' ? 'spec' : 'user'}`, text: src });
  };
  row('摘要', d.summary);
  row('進場', d.entry);
  row('停損', d.stop.text, d.stop.src);
  row('停利', d.tp.text, d.tp.src);
  row('出場', d.exit);
  row('移動停損', d.trail);
  row('週期與標的', d.tfSym);
  row('預設風險', d.risk);
}
