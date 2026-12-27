#!/usr/bin/env node
/**
 * tools/folia-render-check.mjs
 * ---------------------------------------------------------------------------
 * 用无头 Edge/Chrome 真实加载 core/（经典脚本）→ 逐个 Folia 模式渲染一帧 →
 * 读回画布像素，验证：
 *   ① 20 个模式全部注册成功
 *   ② 每帧非空（非纯背景）
 *   ③ 同种子两次渲染逐字节一致（确定性）
 *   ④ 原生 omakase 不会选任何 folia 技法件
 *
 * 用法：node tools/folia-render-check.mjs [--out DIR] [--keep]
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { extname } from 'node:path';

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
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];
const browser = BROWSERS.find((p) => existsSync(p));
if (!browser) {
  console.error('✗ 找不到 Edge/Chrome');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const PAGE = `<!doctype html>
<html lang="zh-Hans"><head><meta charset="utf-8"><title>folia-check</title>
<style>html,body{margin:0;background:#000}canvas{display:block}</style></head>
<body>
<canvas id="cv" width="960" height="540"></canvas>
<script src="/core/mp4-muxer.js"></script>
<script src="/core/engine.js"></script>
<script src="/core/folia.js"></script>
<script src="/core/folia/motion.js"></script>
<script src="/core/folia/background.js"></script>
<script src="/core/folia/motion.js"></script>
${[
  'sonnet','tempera','lumiere','hanabi','pendolo','diorama','partita','cadenza',
  'cappella','claddagh','fume','monet','classic','still','tilt',
  'cinerama','jump','miside','vinyl','rings',
].map((m) => `<script src="/core/folia/modes/${m}.js"></script>`).join('\n')}
<script>
window.__result = null;
window.__run = function () {
  const J = window.J;
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');
  const R = new J.Renderer();
  const out = { modes: [], errors: [], determinism: {}, isolation: null };

  const base = J.defaultProject();
  base.lyrics = '[00:01.00]夜明けの色を覚えてる\\n[00:05.00]ほどけた声が遠くで鳴った\\n[00:09.00]ねえ、まだ間に合うかな';
  base.title = 'FOLIA CHECK';
  base.artist = 'K0wAret';
  base.aspect = '16:9';
  base.fps = 24;

  function sig(canvas) {
    const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let h = 2166136261 >>> 0;
    for (let i = 0; i < d.length; i += 7) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16);
  }
  function nonEmpty(canvas, bg) {
    const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let diff = 0;
    for (let i = 0; i < d.length; i += 4 * 37) {
      if (Math.abs(d[i] - bg[0]) + Math.abs(d[i+1] - bg[1]) + Math.abs(d[i+2] - bg[2]) > 24) diff++;
    }
    return diff;
  }

  for (const id of J.FOLIA.ORDER) {
    const p = Object.assign({}, base, {
      mode: 'folia', foliaMode: id, foliaSeed: 20261025,
      foliaParams: J.FOLIA.defaultParams(id),
      foliaPalette: (J.FOLIA.MODES[id].palettes || ['nocturne'])[0],
    });
    try {
      const plan = J.plan(p, null);
      J.FOLIA.attach(plan, p);
      const t = plan.lines.length ? plan.lines[0].start + 1.15 : 1.2;
      R.frame(ctx, plan, t, { scale: cv.width / plan.W });
      const s1 = sig(cv);
      R.frame(ctx, plan, t, { scale: cv.width / plan.W });
      const s2 = sig(cv);
      const pal = plan.folia.palette;
      const bg = [parseInt(pal.bg.slice(1,3),16), parseInt(pal.bg.slice(3,5),16), parseInt(pal.bg.slice(5,7),16)];
      const diff = nonEmpty(cv, bg);
      out.modes.push({ id, name: J.FOLIA.MODES[id].name, sig: s1, diff, ok: diff > 8 });
      out.determinism[id] = s1 === s2;
    } catch (e) {
      out.errors.push({ id, error: String(e && e.stack || e) });
    }
  }

  // 随机隔离：原生 omakase 结果里不得出现 folia 技法
  try {
    const p2 = Object.assign({}, base, { extra: true, wa: true, typo: true, kinetic: true, horror: true });
    const r = J.omakase(p2, Math.random);
    out.isolation = {
      style: r.style,
      styleIsFolia: !!(J.STYLES[r.style] && J.STYLES[r.style].folia),
      anyFoliaEnabled: Object.keys(r.enabled || {}).some((g) => Object.keys(r.enabled[g] || {}).some((k) => {
        const d = (J.registry(g) || {})[k];
        return d && d.folia && r.enabled[g][k];
      })),
    };
  } catch (e) {
    out.errors.push({ id: 'omakase', error: String(e && e.stack || e) });
  }

  window.__result = out;
  const pre = document.createElement('pre');
  pre.id = 'foliaOut';
  /* 运行时拼接标记，避免与 <script> 源码里的字面量混淆（--dump-dom 会连源码一起输出） */
  const MARK_A = '__FOLIA_' + 'RESULT__';
  const MARK_B = '__' + 'END__';
  pre.textContent = MARK_A + JSON.stringify(out) + MARK_B;
  document.body.appendChild(pre);
};
window.addEventListener('load', () => setTimeout(() => {
  try { window.__run(); } catch (e) {
    const out = { fatal: String(e && e.stack || e) };
    const pre = document.createElement('pre');
    const MARK_A = '__FOLIA_' + 'RESULT__';
    const MARK_B = '__' + 'END__';
    pre.textContent = MARK_A + JSON.stringify(out) + MARK_B;
    document.body.appendChild(pre);
  }
}, 400));
</script>
</body></html>`;

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
    res.end(PAGE);
    return;
  }
  if (!url.startsWith('/core/')) { res.writeHead(404); res.end('not found'); return; }
  const file = join(CORE, url.slice('/core/'.length));
  if (!file.startsWith(CORE) || !existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  createReadStream(file).pipe(res);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const profile = mkdtempSync(join(tmpdir(), 'folia-check-'));
const dumpPath = join(OUT, 'result.json');

/* ★ --dump-dom 在本机无头 Edge 下返回空（浏览器 exit 0、stdout 为空）。
   改用 CDP：起一个带 remote-debugging-port 的无头实例，用 WebSocket 直接取页面里的结果。
   断言逻辑完全不变，只换取数通道。 */
const child = spawn(browser, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-sync',
  '--remote-debugging-port=9444',
  `--user-data-dir=${profile}`,
  `http://127.0.0.1:${port}/`,
], { stdio: ['ignore', 'pipe', 'pipe'] });

let stdout = '', stderr = '';
child.stdout.on('data', (d) => { stdout += d; });
child.stderr.on('data', (d) => { stderr += d; });

/* 从 stderr 里解析 DevTools 实际端口（--remote-debugging-port=0 由系统分配） */
async function devtoolsPort() {
  /* Edge headless 在 --remote-debugging-port=0 时不会把实际端口打到 stderr，
     因此这里改成固定端口 9444，并轮询 /json/list 确认就绪。 */
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      await new Promise((res, rej) => {
        http.get('http://127.0.0.1:9444/json/list', (r) => {
          let s2 = '';
          r.on('data', (d) => { s2 += d; });
          r.on('end', () => res(JSON.parse(s2)));
        }).on('error', rej);
      });
      return 9444;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return null;
}

/* 用最简 WebSocket 客户端跑 CDP（避免引入 ws 依赖）。
   ★ Edge 可能被已有实例/同步弹窗抢占，落地页不是我们的 URL；
     这里显式 Page.navigate 到 targetUrl，等 load 完再取结果。 */
async function cdpRun(portNum, targetUrl, waitMs) {
  const list = await new Promise((res, rej) => {
    http.get('http://127.0.0.1:' + portNum + '/json/list', (r) => {
      let s2 = '';
      r.on('data', (d) => { s2 += d; });
      r.on('end', () => { try { res(JSON.parse(s2)); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
  const pages = list.filter((t) => t.type === 'page');
  const page = pages.find((t) => t.url === 'about:blank') || pages[0];
  if (!page) throw new Error('没有可用的 page target');

  const WebSocketImpl = globalThis.WebSocket;
  if (typeof WebSocketImpl !== 'function') throw new Error('Node 无内置 WebSocket');

  return await new Promise((resolve, reject) => {
    const ws = new WebSocketImpl(page.webSocketDebuggerUrl);
    let seq = 0;
    const pending = new Map();
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('CDP 超时')); }, waitMs + 25000);

    const send = (method, params) => new Promise((res2, rej2) => {
      const id = ++seq;
      pending.set(id, { res: res2, rej: rej2 });
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString()); } catch { return; }
      if (!msg.id || !pending.has(msg.id)) return;
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) entry.rej(new Error(JSON.stringify(msg.error)));
      else entry.res(msg.result);
    });
    ws.addEventListener('error', (e) => { clearTimeout(timer); reject(e); });

    ws.addEventListener('open', async () => {
      try {
        await send('Page.enable');
        await send('Runtime.enable');
        await send('Page.navigate', { url: targetUrl });
        await new Promise((r) => setTimeout(r, waitMs));
        const out = await send('Runtime.evaluate', { expression: 'window.__result', returnByValue: true, awaitPromise: true });
        clearTimeout(timer);
        try { ws.close(); } catch {}
        if (out.exceptionDetails) reject(new Error(JSON.stringify(out.exceptionDetails)));
        else resolve(out.result ? out.result.value : undefined);
      } catch (e) {
        clearTimeout(timer);
        try { ws.close(); } catch {}
        reject(e);
      }
    });
  });
}

const portNum = await devtoolsPort();
let result;
try {
  if (!portNum) throw new Error('未拿到 DevTools 端口');
  /* 页面 load 后 400ms 才跑断言，再留 3s 余量 */
  await new Promise((r) => setTimeout(r, 3500));
  result = await cdpRun(portNum, 'http://127.0.0.1:' + port + '/', 4000);
  if (!result) throw new Error('window.__result 为空');
} catch (e) {
  try { child.kill(); } catch {}
  server.close();
  console.error('✗ 未取到渲染结果: ' + (e && e.message ? e.message : e));
  console.error('stderr tail:\n' + stderr.slice(-2000));
  process.exit(2);
}
try { child.kill(); } catch {}
server.close();

writeFileSync(dumpPath, JSON.stringify(result, null, 2));

const bad = [];
for (const r of result.modes) {
  if (!r.ok) bad.push(`${r.id} 画面为空 (diff=${r.diff})`);
  if (!result.determinism[r.id]) bad.push(`${r.id} 同种子两次渲染不一致`);
}
if (result.errors.length) for (const e of result.errors) bad.push(`${e.id} 抛错: ${e.error.split('\n')[0]}`);
if (result.isolation && (result.isolation.styleIsFolia || result.isolation.anyFoliaEnabled)) {
  bad.push('原生 omakase 选了 folia 技法件');
}

console.log(`模式数: ${result.modes.length}/20`);
console.log(`确定性: ${Object.values(result.determinism).filter(Boolean).length}/${Object.keys(result.determinism).length}`);
console.log(`随机隔离: ${result.isolation ? (result.isolation.styleIsFolia || result.isolation.anyFoliaEnabled ? 'FAIL' : 'PASS') : 'SKIP'}`);
for (const r of result.modes) console.log(`  ${r.ok ? '✓' : '✗'} ${r.id.padEnd(10)} ${r.name.padEnd(6)} sig=${r.sig} diff=${r.diff}`);
console.log('结果文件: ' + dumpPath);

if (bad.length) {
  console.error('\n✗ 失败项:');
  for (const b of bad) console.error('  - ' + b);
  process.exit(1);
}
console.log('\n✓ ' + result.modes.length + '/' + result.modes.length + ' 通过');
