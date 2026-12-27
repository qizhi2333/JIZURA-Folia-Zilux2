/* 启动 Electron（解包版），用 CDP 读取真实页面里的样式表、脚本与布局状态。 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'JIZURA.exe');
const USERDATA = path.join(os.tmpdir(), 'jz-ui-check-' + process.pid);
const PORT = 9333;

spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-Process -Name JIZURA -ErrorAction SilentlyContinue | Stop-Process -Force"], { encoding: 'utf8' });

const child = spawn('cmd.exe', ['/c', 'start', '', EXE, '--user-data-dir=' + USERDATA, '--soft-gpu', '--remote-debugging-port=' + PORT], {
  cwd: ROOT,
  windowsHide: true,
});
child.unref();

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(s)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}
function wsEval(ws, expression) {
  return new Promise((resolve, reject) => {
    let id = 1;
    let out = '';
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id === id) {
        try {
          const r = JSON.parse(m.result.result.value);
          resolve(r);
        } catch (e) { resolve(m.result && m.result.result ? m.result.result.value : m); }
      }
    };
    ws.onerror = reject;
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
  });
}

(async () => {
  let targets = null;
  for (let i = 0; i < 25; i++) {
    await sleep(1000);
    try {
      targets = await getJson('http://127.0.0.1:' + PORT + '/json/list');
      if (targets && targets.some((t) => t.type === 'page')) break;
    } catch (_) { /* 等调试端口 */ }
  }
  if (!targets) {
    console.log('UI_CHECK_FAIL no debugger target');
    process.exitCode = 2;
    return;
  }
  const page = targets.find((t) => t.type === 'page');
  console.log('PAGE_URL ' + page.url);
  console.log('PAGE_TITLE ' + page.title);

  /* Node 22+ 内置 WebSocket。 */
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const expr = `(() => {
    const linkHrefs = [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.href);
    const sheets = [...document.styleSheets].map(s => {
      let count = -1;
      try { count = s.cssRules ? s.cssRules.length : -2; } catch (e) { count = -3; }
      return { href: s.href, rules: count };
    });
    const bar = document.querySelector('.bar');
    const work = document.querySelector('.work');
    return JSON.stringify({
      readyState: document.readyState,
      links: linkHrefs,
      sheets,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      barDisplay: bar ? getComputedStyle(bar).display : null,
      barBg: bar ? getComputedStyle(bar).backgroundColor : null,
      workDisplay: work ? getComputedStyle(work).display : null,
      appGrid: document.querySelector('#app') ? getComputedStyle(document.querySelector('#app')).display : null,
      engineLoaded: typeof window.JIZURA_APP !== 'undefined',
      mp4MuxerLoaded: typeof window.Mp4Muxer !== 'undefined',
      viewCanvas: !!document.querySelector('#view'),
      coreScripts: [...document.scripts].filter(s => s.src.includes('/core/')).length,
    });
  })()`;
  const result = await wsEval(ws, expr);
  console.log('UI_STATE ' + (typeof result === 'string' ? result : JSON.stringify(result)));
  ws.close();
  spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-Process -Name JIZURA -ErrorAction SilentlyContinue | Stop-Process -Force"], { encoding: 'utf8' });
  await sleep(500);
  try { fs.rmSync(USERDATA, { recursive: true, force: true }); } catch (_) {}
})();
