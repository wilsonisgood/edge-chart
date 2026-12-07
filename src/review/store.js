// 復盤快照的 vault 讀寫（app.vault.adapter）、index.json、截圖存檔。純邏輯在 snapshot.js。
import { Setting } from 'obsidian';
import { SETTING_SECTIONS } from '../settings.js';
import { DEFAULT_DIR, buildSnapshot, applyOutcome, fileName, toMarkdown, parseSnapshot, emptyIndex, indexAdd, indexClose } from './snapshot.js';

SETTING_SECTIONS.push((c, plugin) => {
  const s = plugin.settings;
  new Setting(c).setName('復盤資料夾').setDesc(`每筆單（真錢與影子）的快照筆記存放處，vault 內路徑；預設 ${DEFAULT_DIR}`)
    .addText((t) => t.setPlaceholder(DEFAULT_DIR).setValue(s.reviewDir ?? '').onChange(async (v) => { s.reviewDir = v.trim() || undefined; await plugin.saveSettings(); }));
});

export const reviewDir = (settings) => (settings.reviewDir || DEFAULT_DIR).replace(/\/+$/, '');

async function mkdirs(ad, dir) { // adapter.mkdir 不遞迴
  let cur = '';
  for (const part of dir.split('/')) { cur = cur ? `${cur}/${part}` : part; if (!(await ad.exists(cur))) await ad.mkdir(cur); }
}

export async function loadIndex(app, settings) {
  const ad = app.vault.adapter, p = `${reviewDir(settings)}/index.json`;
  try { if (await ad.exists(p)) { const j = JSON.parse(await ad.read(p)); return { open: j.open || {}, closed: j.closed || [] }; } } catch (e) { /* 壞檔 ⇒ 重建 */ }
  return emptyIndex();
}
async function saveIndex(app, settings, idx) { await app.vault.adapter.write(`${reviewDir(settings)}/index.json`, JSON.stringify(idx, null, 1)); }

async function shot(chart, ad, dir, base) {
  try {
    const lw = chart && (typeof chart.takeScreenshot === 'function' ? chart : chart.chart);
    if (!lw || typeof lw.takeScreenshot !== 'function') return null;
    const canvas = lw.takeScreenshot(), blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return null;
    await mkdirs(ad, `${dir}/assets`);
    const path = `${dir}/assets/${base}.png`;
    await ad.writeBinary(path, await blob.arrayBuffer());
    return path;
  } catch (e) { return null; }
}

/** 寫新筆記（開單時）。input 同 buildSnapshot；opts.chart＝ctx.chart（有就截圖）。回傳 {snap, path}。失敗只 console.warn，不丟例外。 */
export async function writeSnapshot(app, settings, input, opts = {}) {
  try {
    const ad = app.vault.adapter, dir = reviewDir(settings);
    await mkdirs(ad, dir);
    let snap = buildSnapshot(input), name = fileName(snap), k = 1;
    while (await ad.exists(`${dir}/${name}`)) name = fileName(snap).replace(/\.md$/, ` ${++k}.md`);
    const sp = opts.chart ? await shot(opts.chart, ad, dir, name.replace(/\.md$/, '')) : null;
    if (sp) snap = { ...snap, screenshot: sp };
    await ad.write(`${dir}/${name}`, toMarkdown(snap));
    await saveIndex(app, settings, indexAdd(await loadIndex(app, settings), snap, name));
    return { snap, path: name };
  } catch (e) { console.warn('[edge-review] write failed', e); return null; }
}

export async function readSnapshot(app, settings, path) {
  const ad = app.vault.adapter, p = `${reviewDir(settings)}/${path}`;
  return (await ad.exists(p)) ? parseSnapshot(await ad.read(p)) : null;
}

/** 平倉後補結果：重寫筆記（frontmatter、結果段、json），index 移到 closed。 */
export async function finishSnapshot(app, settings, id, outcome) {
  const idx = await loadIndex(app, settings), m = idx.open[id]; if (!m) return false;
  const snap = await readSnapshot(app, settings, m.path); if (!snap) return false;
  await app.vault.adapter.write(`${reviewDir(settings)}/${m.path}`, toMarkdown(applyOutcome(snap, outcome)));
  await saveIndex(app, settings, indexClose(idx, id));
  return true;
}
