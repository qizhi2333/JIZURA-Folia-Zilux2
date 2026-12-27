#!/usr/bin/env node
/**
 * tools/folia-sheet.mjs —— 生成 20 个 Folia 模式的联系表（contact sheet）
 * 每格是该模式在歌词行中段的一帧，用于目视检查。
 *
 * 用法：node tools/folia-sheet.mjs [--out DIR]
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { createReadStream } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CORE = join(ROOT, 'core');
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1]) : join(ROOT, '.folia-check');
mkdirSync(OUT, { recursive: true });

const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const browser = BROWSERS.find((p) => existsSync(p));
if (!browser) { console.error('✗ 找不到 Edge/Chrome'); process.exit(1); }

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css' };

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#0a0a0c;font:12px sans-serif;color:#ddd}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding:8px}
.cell{background:#000;border:1px solid #222;border-radius:4px;overflow:hidden}
.cell canvas{width:100%;display:block}
.cell p{margin:0;padding:4px 6px;font-size:11px;color:#aaa}</style></head>
<body><div class="grid" id="grid"></div>
<script src="/core/mp4-muxer.js"></script>
<script src="/core/engine.js"></script>
<script src="/core/folia.js"></script>
<script src="/core/folia/motion.js"></script>
<script src="/core/folia/background.js"></script>
${['sonnet','tempera','lumiere','hanabi','pendolo','diorama','partita','cadenza','cappella','claddagh','fume','monet','classic','still','tilt','cinerama','jump','miside','vinyl','rings']
  .map((m) => `<script src="/core/folia/modes/${m}.js"></script>`).join('\n')}
<script>
window.addEventListener('load', () => setTimeout(() => {
  const J = window.J;
  const grid = document.getElementById('grid');
  const R = new J.Renderer();
  const base = J.defaultProject();
  base.lyrics = '[00:00.40]夜明けの色を覚えてる\\n[00:04.40]ほどけた声が遠くで鳴った\\n[00:08.40]ねえ、まだ間に合うかな';
  base.title = 'FOLIA'; base.artist = 'K0wAret';
  base.aspect = '16:9';
  const out = [];
  for (const id of J.FOLIA.ORDER) {
    const cell = document.createElement('div'); cell.className = 'cell';
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360;
    const p = document.createElement('p'); p.textContent = id + ' · ' + J.FOLIA.MODES[id].name;
    cell.appendChild(cv); cell.appendChild(p); grid.appendChild(cell);
    const def = J.FOLIA.MODES[id];
    const proj = Object.assign({}, base, {
      mode: 'folia', foliaMode: id, foliaSeed: 20261025,
      foliaParams: J.FOLIA.defaultParams(id),
      foliaPalette: (def.palettes || ['nocturne'])[0],
    });
    try {
      const plan = J.plan(proj, null);
      J.FOLIA.attach(plan, proj);
      const line = plan.lines[0];
      const t = line.start + Math.min(1.6, (line.visEnd - line.start) * 0.5);
      R.frame(cv.getContext('2d'), plan, t, { scale: cv.width / plan.W });
      out.push({ id, ok: true });
    } catch (e) {
      out.push({ id, ok: false, err: String(e && e.message || e) });
    }
  }
  const pre = document.createElement('pre');
  pre.id = 'sheetOut';
  pre.textContent = '__FOLIA_' + 'SHEET__' + JSON.stringify(out) + '__' + 'END__';
  document.body.appendChild(pre);
}, 500));
</script></body></html>`;

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/') { res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' }); res.end(PAGE); return; }
  if (!url.startsWith('/core/')) { res.writeHead(404); res.end(); return; }
  const file = join(CORE, url.slice(6));
  if (!file.startsWith(CORE) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const profile = mkdtempSync(join(tmpdir(), 'folia-sheet-'));
const png = join(OUT, 'folia-sheet.png');

const child = spawn(browser, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
  '--virtual-time-budget=20000', '--run-all-compositor-stages-before-draw',
  '--force-device-scale-factor=1',
  `--user-data-dir=${profile}`,
  `--window-size=2200,2100`,
  `--screenshot=${png}`,
  `http://127.0.0.1:${port}/`,
], { stdio: ['ignore', 'pipe', 'pipe'] });

let err = '';
child.stderr.on('data', (d) => { err += d; });
const code = await new Promise((r) => child.on('exit', r));
server.close();
try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}

if (code !== 0 || !existsSync(png)) {
  console.error('✗ 截图失败 exit=' + code);
  console.error(err.slice(-1200));
  process.exit(1);
}
console.log('✓ ' + png + '  (' + Math.round(statSync(png).size / 1024) + ' KB)');
