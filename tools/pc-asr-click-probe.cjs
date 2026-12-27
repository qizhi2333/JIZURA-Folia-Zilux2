/* 在真实 Electron 窗口内点击“语音识别”，记录事件绑定与 IPC 调用。 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'JIZURA.exe');
const USERDATA = path.join(os.tmpdir(), 'jz-asr-click-' + process.pid);
const PORT = 9334;

spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-Process -Name JIZURA -ErrorAction SilentlyContinue | Stop-Process -Force"], { encoding: 'utf8' });
spawnSync('cmd.exe', ['/c', 'start', '', EXE, '--user-data-dir=' + USERDATA, '--soft-gpu', '--remote-debugging-port=' + PORT], { cwd: ROOT, windowsHide: true });

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; });
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

function evalRaw(ws, id, expression, awaitPromise) {
  return new Promise((resolve) => {
    const onMessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id === id) { ws.removeEventListener('message', onMessage); resolve(m.result); }
    };
    ws.addEventListener('message', onMessage);
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: !!awaitPromise } }));
  });
}

(async () => {
  let targets = null;
  for (let i = 0; i < 25; i++) {
    await sleep(1000);
    try {
      targets = await getJson('http://127.0.0.1:' + PORT + '/json/list');
      if (targets && targets.some((t) => t.type === 'page')) break;
    } catch (_) {}
  }
  if (!targets) { console.log('PROBE_FAIL no target'); process.exitCode = 2; return; }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  const setup = await evalRaw(ws, 1, `JSON.stringify((() => {
    const btn = document.getElementById('btnAsr');
    if (!btn) return { button:false };
    const N = window.jzNative;
    const calls = [];
    if (N) {
      for (const k of ['asrStatus','asrPickAudio','asrTranscribe']) {
        const orig = N[k];
        if (typeof orig === 'function') {
          N[k] = function (...args) {
            calls.push({ name:k, args });
            return orig.apply(this,args).then(r => { calls.push({ name:k+':result', value:r }); return r; }).catch(e => { calls.push({ name:k+':error', value:String(e) }); throw e; });
          };
        }
      }
    }
    window.__JZ_ASR_CALLS = calls;
    const promptBefore = window.prompt, confirmBefore = window.confirm;
    window.prompt = (m,d) => { calls.push({ name:'prompt', message:m, def:d }); return 'zh'; };
    window.confirm = (m) => { calls.push({ name:'confirm', message:m }); return true; };
    const work = document.querySelector('.work');
    const before = { linked: !!btn.onclick, hasHandler: !!btn.getAttribute('onclick'), disabled: btn.disabled, workDisplay: work?getComputedStyle(work).display:null, jzNativeType: typeof N };
    btn.click();
    calls.push({ name:'clicked' });
    setTimeout(() => { window.prompt = promptBefore; window.confirm = confirmBefore; }, 1000);
    return { button:true, before, calls };
  })())`, false);
  console.log('SETUP ' + JSON.stringify(setup));

  await sleep(4000);
  const state = await evalRaw(ws, 2, `JSON.stringify({
    calls: window.__JZ_ASR_CALLS || [],
    busyHidden: document.getElementById('jzBusy') ? document.getElementById('jzBusy').hidden : null,
    busyText: document.getElementById('jzBusy') ? document.getElementById('jzBusy').textContent : null,
    toastText: document.getElementById('toast') ? document.getElementById('toast').textContent : null,
    toastHidden: document.getElementById('toast') ? document.getElementById('toast').hidden : null,
    asrButton: document.getElementById('btnAsr') ? document.getElementById('btnAsr').textContent : null,
  })`, false);
  console.log('STATE ' + JSON.stringify(state));
  ws.close();
  spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-Process -Name JIZURA -ErrorAction SilentlyContinue | Stop-Process -Force"], { encoding: 'utf8' });
  try { fs.rmSync(USERDATA, { recursive: true, force: true }); } catch (_) {}
})();
