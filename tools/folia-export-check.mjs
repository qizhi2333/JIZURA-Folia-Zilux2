#!/usr/bin/env node
/**
 * tools/folia-export-check.mjs
 * ---------------------------------------------------------------------------
 * 真实走 J.exportMP4 导出一段 Folia 视频，验证：
 *   ① 导出成功、文件非空
 *   ② MP4 头合法（ftyp）
 *   ③ 导出帧确实来自 Folia（与原生渲染结果不同）
 *
 * 用法：node tools/folia-export-check.mjs [--mode sonnet] [--out DIR]
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const modeIdx = args.indexOf('--mode');
const MODE = modeIdx >= 0 ? args[modeIdx + 1] : 'sonnet';
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? resolve(args[outIdx + 1]) : join(ROOT, '.folia-check');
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
<canvas id="cv" width="640" height="360"></canvas>
<script src="/core/mp4-muxer.js"></script>
<script src="/core/engine.js"></script>
<script src="/core/folia.js"></script>
<script src="/core/folia/motion.js"></script>
<script src="/core/folia/background.js"></script>
${MODES.map((m) => `<script src="/core/folia/modes/${m}.js"></script>`).join('\n')}
<script>
window.__result = null;
window.addEventListener('load', () => setTimeout(async () => {
  const out = { ok: false, step: 'init' };
  try {
    const J = window.J;
    const base = J.defaultProject();
    base.lyrics = '[00:00.00]夜明けの色を覚えてる\\n[00:02.00]ほどけた声が遠くで鳴った';
    base.title = 'FOLIA'; base.artist = 'K0wAret';
    base.aspect = '16:9'; base.res = 360; base.fps = 24;
    base.exportRange = { from: 0, to: 1 };
    const proj = Object.assign({}, base, {
      mode: 'folia', foliaMode: '${MODE}', foliaSeed: 20261025,
      foliaParams: J.FOLIA.defaultParams('${MODE}'),
      foliaPalette: (J.FOLIA.MODES['${MODE}'].palettes || ['nocturne'])[0],
    });
    const plan = J.plan(proj, null);
    J.FOLIA.attach(plan, proj);

    out.step = 'native-vs-folia';
    const R = new J.Renderer();
    const c1 = document.createElement('canvas'); c1.width = 320; c1.height = 180;
    const c2 = document.createElement('canvas'); c2.width = 320; c2.height = 180;
    R.frame(c1.getContext('2d'), plan, 1.2, { scale: 320 / plan.W });
    const nativePlan = Object.assign({}, plan); delete nativePlan.folia;
    R.frame(c2.getContext('2d'), nativePlan, 1.2, { scale: 320 / plan.W });
    const d1 = c1.getContext('2d').getImageData(0, 0, 320, 180).data;
    const d2 = c2.getContext('2d').getImageData(0, 0, 320, 180).data;
    let diff = 0;
    for (let i = 0; i < d1.length; i += 4 * 13) {
      if (Math.abs(d1[i] - d2[i]) + Math.abs(d1[i+1] - d2[i+1]) + Math.abs(d1[i+2] - d2[i+2]) > 20) diff++;
    }
    out.nativeDiff = diff;
    out.step = 'export';

    /* 真实契约：J.exportMP4({plan, project, audio, quality, onProgress}) → {blob, size, codec} */
    const r = await J.exportMP4({
      plan, project: proj, audio: null,
      quality: 'high',
      onProgress: () => {},
    });
    out.step = 'collect';
    out.bytes = r.size || (r.blob ? r.blob.size : 0);
    out.codec = r.codec;
    if (r.blob && r.blob.arrayBuffer) {
      const buf = new Uint8Array(await r.blob.arrayBuffer());
      out.headHex = Array.from(buf.slice(0, 24)).map((b) => b.toString(16).padStart(2, '0')).join(' ');
      out.headAscii = Array.from(buf.slice(0, 24)).map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
      out.ftyp = String.fromCharCode.apply(null, buf.slice(4, 8));
      out.b64 = btoa(String.fromCharCode.apply(null, buf.slice(0, 65536)));
    }
    out.ok = out.bytes > 2000;
    out.step = 'done';
  } catch (e) {
    out.error = String(e && e.stack || e);
  }
  const pre = document.createElement('pre');
  pre.textContent = '__FOLIA_' + 'EXPORT__' + JSON.stringify(out) + '__' + 'END__';
  window.__foliaExportResult = out;
  document.body.appendChild(pre);
}, 600));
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
const profile = mkdtempSync(join(tmpdir(), 'folia-export-'));
/* ★ --dump-dom 在本机无头 Edge 下返回空；改用 CDP 显式导航 + Runtime.evaluate 取结果。 */
const child = spawn(browser, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-sync',
  '--remote-debugging-port=9446',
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
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('CDP 超时')); }, waitMs + 60000);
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
        const out = await send('Runtime.evaluate', { expression: 'window.__foliaExportResult', returnByValue: true, awaitPromise: true });
        clearTimeout(timer); try { ws.close(); } catch {}
        if (out.exceptionDetails) reject(new Error(JSON.stringify(out.exceptionDetails)));
        else resolve(out.result ? out.result.value : undefined);
      } catch (e) { clearTimeout(timer); try { ws.close(); } catch {} reject(e); }
    });
  });
}

const okDevtools = await waitDevtools(9446);
let r = null;
let browserErr = '';
try {
  if (!okDevtools) throw new Error('未拿到 DevTools 端口');
  r = await cdpRun(9446, 'http://127.0.0.1:' + port + '/', 25000);
} catch (e) { browserErr = e && e.message ? e.message : String(e); }
try { child.kill(); } catch {}
server.close();
try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
if (!r) {
  console.error('✗ 未取到导出结果: ' + browserErr);
  console.error('stderr tail:\n' + stderr.slice(-2000));
  process.exit(2);
}

if (!r.ok) {
  console.error('✗ 导出失败: step=' + r.step + ' ' + (r.error || ''));
  process.exit(1);
}
const mp4 = join(OUT, 'folia-' + MODE + '.mp4');
if (r.b64) writeFileSync(mp4, Buffer.from(r.b64, 'base64'));
console.log('模式: ' + MODE);
console.log('Folia vs 原生 像素差: ' + r.nativeDiff);
console.log('导出字节: ' + r.bytes);
console.log('MP4 ftyp: ' + r.ftyp);
console.log('头 24B hex: ' + r.headHex);
console.log('头 24B ascii: ' + r.headAscii);
if (existsSync(mp4)) console.log('样本: ' + mp4 + ' (' + statSync(mp4).size + ' B, 前 64KB)');
if (r.ftyp !== 'ftyp') { console.error('✗ MP4 头非法'); process.exit(1); }
if (!(r.nativeDiff > 50)) { console.error('✗ Folia 与原生渲染几乎相同（未真正接管）'); process.exit(1); }
console.log('\n✓ 导出链路通过');
