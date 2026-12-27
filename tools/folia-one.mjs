#!/usr/bin/env node
/**
 * tools/folia-one.mjs —— 单独渲染一个 Folia 模式的大图
 * 用法：node tools/folia-one.mjs <modeId> [--t 1.2] [--out DIR] [--palette nocturne]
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
const mode = args[0];
if (!mode) { console.error('用法: node tools/folia-one.mjs <modeId>'); process.exit(1); }
const tIdx = args.indexOf('--t');
const T = tIdx >= 0 ? parseFloat(args[tIdx + 1]) : 1.2;
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? resolve(args[outIdx + 1]) : join(ROOT, '.folia-check');
mkdirSync(OUT, { recursive: true });
const pIdx = args.indexOf('--palette');
const PAL = pIdx >= 0 ? args[pIdx + 1] : '';

const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const browser = BROWSERS.find((p) => existsSync(p));
if (!browser) { console.error('✗ 找不到 Edge/Chrome'); process.exit(1); }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

const MODES = ['sonnet','tempera','lumiere','hanabi','pendolo','diorama','partita','cadenza','cappella','claddagh','fume','monet','classic','still','tilt','cinerama','jump','miside','vinyl','rings'];
const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#000}canvas{display:block}</style></head><body>
<canvas id="cv" width="1280" height="720"></canvas>
<script src="/core/mp4-muxer.js"></script>
<script src="/core/engine.js"></script>
<script src="/core/folia.js"></script>
<script src="/core/folia/motion.js"></script>
<script src="/core/folia/background.js"></script>
${MODES.map((m) => `<script src="/core/folia/modes/${m}.js"></script>`).join('\n')}
<script>
window.addEventListener('load', () => setTimeout(() => {
  const J = window.J, cv = document.getElementById('cv'), ctx = cv.getContext('2d');
  const R = new J.Renderer();
  const base = J.defaultProject();
  base.lyrics = '[00:00.40]夜明けの色を覚えてる\\n[00:04.40]ほどけた声が遠くで鳴った\\n[00:08.40]ねえ、まだ間に合うかな';
  base.title = 'FOLIA'; base.artist = 'K0wAret'; base.aspect = '16:9';
  const def = J.FOLIA.MODES['${mode}'];
  const proj = Object.assign({}, base, {
    mode: 'folia', foliaMode: '${mode}', foliaSeed: 20261025,
    foliaParams: J.FOLIA.defaultParams('${mode}'),
    foliaPalette: '${PAL}' || (def.palettes || ['nocturne'])[0],
  });
  const plan = J.plan(proj, null);
  J.FOLIA.attach(plan, proj);
  R.frame(ctx, plan, ${T}, { scale: cv.width / plan.W });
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
const profile = mkdtempSync(join(tmpdir(), 'folia-one-'));
const png = join(OUT, 'folia-' + mode + '.png');
const child = spawn(browser, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
  '--virtual-time-budget=20000', '--run-all-compositor-stages-before-draw',
  '--force-device-scale-factor=1', '--window-size=1300,760',
  `--user-data-dir=${profile}`, `--screenshot=${png}`, `http://127.0.0.1:${port}/`,
], { stdio: ['ignore', 'pipe', 'pipe'] });
let err = '';
child.stderr.on('data', (d) => { err += d; });
const code = await new Promise((r) => child.on('exit', r));
server.close();
try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
if (code !== 0 || !existsSync(png)) { console.error('✗ 失败 exit=' + code); console.error(err.slice(-1000)); process.exit(1); }
console.log('✓ ' + png + ' (' + Math.round(statSync(png).size / 1024) + ' KB)');
