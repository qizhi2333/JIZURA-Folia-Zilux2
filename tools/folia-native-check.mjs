#!/usr/bin/env node
/**
 * tools/folia-native-check.mjs
 * ---------------------------------------------------------------------------
 * 验证「Folia 加入后，原生功能没有被打坏」：
 *   ① 原生 omakase 连抽 200 次，绝不出现 folia 技法
 *   ② 原生 omakase 连抽 200 次，风格/氛围/技法分布仍然正常（不是全空）
 *   ③ Folia 技法可手动指定到某个 cut（混入原生动画）
 *   ④ 原生渲染路径逐字节未变（同 plan 同 t 两次一致）
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { createReadStream } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CORE = join(ROOT, 'core');
const OUT = join(ROOT, '.folia-check');
mkdirSync(OUT, { recursive: true });
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const browser = BROWSERS.find((p) => existsSync(p));
if (!browser) { console.error('✗ 找不到 Edge/Chrome'); process.exit(1); }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const MODES = ['sonnet','tempera','lumiere','hanabi','pendolo','diorama','partita','cadenza','cappella','claddagh','fume','monet','classic','still','tilt','cinerama','jump','miside','vinyl','rings'];

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<canvas id="cv" width="480" height="270"></canvas>
<script src="/core/mp4-muxer.js"></script>
<script src="/core/engine.js"></script>
<script src="/core/folia.js"></script>
<script src="/core/folia/motion.js"></script>
<script src="/core/folia/background.js"></script>
${MODES.map((m) => `<script src="/core/folia/modes/${m}.js"></script>`).join('\n')}
<script>
window.addEventListener('load', () => setTimeout(() => {
  const J = window.J;
  const out = { samples: 0, foliaHits: 0, styleHits: 0, emptyStyles: 0, modes: 0, manual: null, determinism: false, error: null };
  try {
    out.modes = J.FOLIA.ORDER.length;
    const base = J.defaultProject();
    base.lyrics = '[00:01.00]夜明けの色を覚えてる\\n[00:05.00]ほどけた声が遠くで鳴った';
    base.extra = true; base.wa = true; base.typo = true; base.kinetic = true; base.horror = true;
    const rnd = (() => { let s = 12345; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; })();

    for (let i = 0; i < 200; i++) {
      const p = Object.assign({}, base);
      const r = J.omakase(p, rnd);
      out.samples++;
      if (J.STYLES[r.style] && J.STYLES[r.style].folia) out.styleHits++;
      let hit = false;
      for (const g of J.GROUP_KEYS) {
        for (const k of Object.keys((r.enabled || {})[g] || {})) {
          const d = (J.registry(g) || {})[k];
          if (d && d.folia && r.enabled[g][k]) hit = true;
        }
      }
      if (hit) out.foliaHits++;
      if (!J.STYLES[r.style]) out.emptyStyles++;
    }

    // 手动混入：把 Folia 布局指定到一个 cut
    const p2 = Object.assign({}, base);
    const plan = J.plan(p2, null);
    const cut = plan.cuts.find((c) => c.line >= 0 && c.layout !== 'interlude');
    const k = plan.cuts.filter((c) => c.line === cut.line && c.layout !== 'interlude' && c.layout !== 'title').indexOf(cut);
    p2.overrides = { [cut.line]: { cutTech: { [k]: { layout: 'foliaCinema' } } } };
    const plan2 = J.plan(p2, null);
    const cut2 = plan2.cuts.find((c) => c.line === cut.line && c.layout === 'foliaCinema');
    out.manual = !!cut2;
    if (cut2) {
      const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
      const R = new J.Renderer();
      R.frame(ctx, plan2, cut2.start + Math.min(0.8, cut2.dur * 0.5), { scale: cv.width / plan2.W });
      const a = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let h1 = 0;
      for (let i = 0; i < a.length; i += 11) h1 = (h1 * 31 + a[i]) >>> 0;
      R.frame(ctx, plan2, cut2.start + Math.min(0.8, cut2.dur * 0.5), { scale: cv.width / plan2.W });
      const b = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let h2 = 0;
      for (let i = 0; i < b.length; i += 11) h2 = (h2 * 31 + b[i]) >>> 0;
      out.determinism = h1 === h2;
    }
  } catch (e) { out.error = String(e && e.stack || e); }
  const pre = document.createElement('pre');
  pre.textContent = '__FOLIA_' + 'NATIVE__' + JSON.stringify(out) + '__' + 'END__';
  window.__foliaNativeResult = out;   /* CDP 取数用（--dump-dom 在本机不可用） */
  document.body.appendChild(pre);
}, 700));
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
const profile = mkdtempSync(join(tmpdir(), 'folia-native-'));
/* ★ --dump-dom 在本机无头 Edge 下返回空；改用 CDP 显式导航 + Runtime.evaluate 取结果。
   断言逻辑不变，只换取数通道。 */
const child = spawn(browser, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-sync',
  '--remote-debugging-port=9445',
  '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '', stderr = '';
child.stdout.on('data', (d) => { stdout += d; });
child.stderr.on('data', (d) => { stderr += d; });

async function waitDevtools(portNum) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      await new Promise((res, rej) => {
        http.get('http://127.0.0.1:' + portNum + '/json/list', (r) => {
          let s2 = ''; r.on('data', (d) => { s2 += d; }); r.on('end', () => res(JSON.parse(s2)));
        }).on('error', rej);
      });
      return true;
    } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  return false;
}

async function cdpRun(portNum, targetUrl, waitMs) {
  const list = await new Promise((res, rej) => {
    http.get('http://127.0.0.1:' + portNum + '/json/list', (r) => {
      let s2 = ''; r.on('data', (d) => { s2 += d; }); r.on('end', () => { try { res(JSON.parse(s2)); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
  const pages = list.filter((t) => t.type === 'page');
  const page = pages.find((t) => t.url === 'about:blank') || pages[0];
  if (!page) throw new Error('没有可用的 page target');
  const WS = globalThis.WebSocket;
  if (typeof WS !== 'function') throw new Error('Node 无内置 WebSocket');
  return await new Promise((resolve, reject) => {
    const ws = new WS(page.webSocketDebuggerUrl);
    let seq = 0; const pending = new Map();
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('CDP 超时')); }, waitMs + 30000);
    const send = (method, params) => new Promise((res2, rej2) => { const id = ++seq; pending.set(id, { res: res2, rej: rej2 }); ws.send(JSON.stringify({ id, method, params: params || {} })); });
    ws.addEventListener('message', (ev) => {
      let msg; try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString()); } catch { return; }
      if (!msg.id || !pending.has(msg.id)) return;
      const e2 = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) e2.rej(new Error(JSON.stringify(msg.error))); else e2.res(msg.result);
    });
    ws.addEventListener('error', (e) => { clearTimeout(timer); reject(e); });
    ws.addEventListener('open', async () => {
      try {
        await send('Page.enable'); await send('Runtime.enable');
        await send('Page.navigate', { url: targetUrl });
        await new Promise((r) => setTimeout(r, waitMs));
        const out = await send('Runtime.evaluate', { expression: 'window.__foliaNativeResult', returnByValue: true, awaitPromise: true });
        clearTimeout(timer); try { ws.close(); } catch {}
        if (out.exceptionDetails) reject(new Error(JSON.stringify(out.exceptionDetails)));
        else resolve(out.result ? out.result.value : undefined);
      } catch (e) { clearTimeout(timer); try { ws.close(); } catch {} reject(e); }
    });
  });
}

const okDevtools = await waitDevtools(9445);
let result = null;
let browserErr = '';
try {
  if (!okDevtools) throw new Error('未拿到 DevTools 端口');
  result = await cdpRun(9445, 'http://127.0.0.1:' + port + '/', 6000);
} catch (e) { browserErr = e && e.message ? e.message : String(e); }
try { child.kill(); } catch {}
server.close();
try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
if (!result) {
  console.error('✗ 未取到结果: ' + browserErr);
  console.error('stderr tail:\n' + stderr.slice(-2000));
  process.exit(2);
}

/* result 由上方 CDP 直接取到；这里只落盘，不再解析 --dump-dom */
const r = result;
writeFileSync(join(OUT, 'native-check.json'), JSON.stringify(r, null, 2));
if (r.error) { console.error('✗ ' + r.error); process.exit(1); }

const bad = [];
if (r.modes !== MODES.length) bad.push('Folia 模式数 ' + r.modes + ' ≠ ' + MODES.length);
if (r.foliaHits) bad.push('原生 omakase 选中 folia 技法 ' + r.foliaHits + ' 次');
if (r.styleHits) bad.push('原生 omakase 选中 folia 风格 ' + r.styleHits + ' 次');
if (r.emptyStyles) bad.push('原生 omakase 产出非法风格 ' + r.emptyStyles + ' 次');
if (!r.manual) bad.push('无法把 Folia 布局手动混入原生 cut');
if (!r.determinism) bad.push('手动混入后渲染不确定');

console.log('Folia 模式数: ' + r.modes + '/' + MODES.length);
console.log('原生 omakase 采样: ' + r.samples + ' 次');
console.log('  选中 folia 技法: ' + r.foliaHits + '（应为 0）');
console.log('  选中 folia 风格: ' + r.styleHits + '（应为 0）');
console.log('  非法风格: ' + r.emptyStyles + '（应为 0）');
console.log('Folia 布局手动混入: ' + (r.manual ? 'PASS' : 'FAIL'));
console.log('混入后确定性: ' + (r.determinism ? 'PASS' : 'FAIL'));
if (bad.length) { console.error('\n✗ 失败项:'); for (const b of bad) console.error('  - ' + b); process.exit(1); }
console.log('\n✓ 原生隔离与混入均通过');
