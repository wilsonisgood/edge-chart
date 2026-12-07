// 條件組合器的瀏覽器測試殼：右側邊欄 view＋同頁一張 ChartPanel 驗「組」標記（⛔ 不進正式打包）
// npx esbuild dev/combo-harness.js --bundle --format=esm --alias:obsidian=./dev/obsidian-shim.js --outfile=dev/combo-harness.bundle.js
import Plugin from '../src/main.js';
import { ChartPanel, loadData, ERIC_TREND, ERIC_SWING } from '../src/chart.js';
import { applyComboMarkers } from '../src/combo/engine.js';
import { COMBO_VIEW } from '../src/combo/view.js';

// shim 缺的 workspace API 在這裡自補
const leaf = { setViewState: async (s) => console.log('[shim] setViewState', s) };
const app = { vault: { adapter: { exists: async () => false, read: async () => '{}' } },
  workspace: { getLeavesOfType: () => [], getRightLeaf: () => leaf, getLeaf: () => leaf, revealLeaf() {} } };
const plugin = new Plugin(app);
const views = {};
plugin.registerView = (t, f) => { views[t] = f; }; // shim 只留最後一個 factory ⇒ 這裡全收
await plugin.onload();
const view = views[COMBO_VIEW]({ app });
await view.onOpen();

const head = document.getElementById('chart-head');
const panel = new ChartPanel(document.getElementById('chart'), { hidden: [ERIC_TREND, ERIC_SWING] });
async function drawChart() {
  const c = (plugin.settings.combos || []).find((x) => x.showOnChart);
  if (!c) { head.textContent = '（沒有「在圖上顯示」的組合）'; return; }
  head.textContent = `${c.sym} ${c.tf}｜組合標記：${c.name}`;
  const D = await loadData(plugin.api, 'none', c.sym, c.tf);
  panel.render({ D, tf: c.tf, stratName: 'none', R: null, live: null });
  panel.fit(300);
  await applyComboMarkers(plugin, panel, { sym: c.sym, tf: c.tf, D });
  window.__marks = panel.extraMarks;
}
plugin.comboBus.addEventListener('change', () => drawChart().catch((e) => console.error(e)));
await drawChart();
Object.assign(window, { __plugin: plugin, __view: view, __panel: panel, __drawChart: drawChart });
