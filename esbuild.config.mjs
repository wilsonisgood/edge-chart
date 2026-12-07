// node esbuild.config.mjs                → 先把 styles/*.css 串成 styles.css，再產出 dist/{main.js,manifest.json,styles.css}
// node esbuild.config.mjs --install PATH → 另外複製到 <vault>/.obsidian/plugins/edge-chart/
import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

await esbuild.build({
  entryPoints: ['src/main.js'], bundle: true, format: 'cjs', platform: 'browser', target: 'es2020',
  external: ['obsidian', 'electron'], outfile: 'dist/main.js', minify: true, legalComments: 'none',
  banner: { js: '/* Edge Chart — bundled with lightweight-charts (Apache-2.0, TradingView) */' },
});
// styles/*.css 依檔名排序串成根目錄 styles.css（產物，不進 git）
const css = fs.readdirSync('styles').filter((f) => f.endsWith('.css')).sort().map((f) => fs.readFileSync(path.join('styles', f), 'utf8')).join('\n');
fs.writeFileSync('styles.css', css);
for (const f of ['manifest.json', 'styles.css']) fs.copyFileSync(f, path.join('dist', f));
const i = process.argv.indexOf('--install');
if (i > 0) {
  const vault = process.argv[i + 1];
  if (!vault) throw new Error('usage: --install <vault path>');
  const dst = path.join(vault, '.obsidian', 'plugins', 'edge-chart');
  fs.mkdirSync(dst, { recursive: true });
  for (const f of ['main.js', 'manifest.json', 'styles.css']) fs.copyFileSync(path.join('dist', f), path.join(dst, f));
  console.log('installed →', dst);
}
console.log('built dist/main.js', (fs.statSync('dist/main.js').size / 1024).toFixed(0), 'KB');
