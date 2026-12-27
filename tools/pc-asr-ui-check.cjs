/* PC 内联 ASR 面板验收：真实启动 -> 点击按钮 -> 读面板/语言/进度状态。 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const http = require('node:http');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'JIZURA.exe');
const USERDATA = path.join(os.tmpdir(), 'jz-asr-ui-' + process.pid);
const PORT = 9336;

spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-Process -Name JIZURA -ErrorAction SilentlyContinue | Stop-Process -Force"], { encoding: 'utf8' });
spawnSync('cmd.exe', ['/c', 'start', '', EXE, '--user-data-dir=' + USERDATA, '--soft-gpu', '--remote-debugging-port=' + PORT], { cwd: ROOT, windowsHide: true });

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function getJson(url) { return new Promise((resolve, reject) => { http.get(url, (res) => { let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } }); }).on('error', reject); }); }
function rpc(ws, id, method, params) { return new Promise((resolve) => { const h = (ev) => { const m = JSON.parse(ev.data); if (m.id === id) { ws.removeEventListener('message', h); resolve(m); } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id, method, params })); }); }
async function evalJs(ws, id, expression) { const m = await rpc(ws, id, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return m.result && m.result.result ? m.result.result.value : null; }

(async () => {
  let targets = null;
  for (let i = 0; i < 25; i++) {
    await sleep(1000);
    try { targets = await getJson('http://127.0.0.1:' + PORT + '/json/list'); if (targets && targets.some((t) => t.type === 'page')) break; } catch (_) {}
  }
  if (!targets) { console.log('FAIL no target'); process.exitCode = 2; return; }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket open timeout')), 8000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); }, { once: true });
    ws.addEventListener('error', (e) => { clearTimeout(t); rej(e); }, { once: true });
  });

  const before = await Promise.race([evalJs(ws, 1, `JSON.stringify({
    panelExists: !!document.getElementById('asrPanel'),
    panelHidden: document.getElementById('asrPanel') ? document.getElementById('asrPanel').hidden : null,
    buttonExists: !!document.getElementById('btnAsr'),
    progressBarExists: !!document.getElementById('asrBar'),
    langs: document.querySelectorAll('.asr-lang').length,
    jzNativeType: typeof window.jzNative,
    hasProgressApi: !!(window.jzNative && typeof window.jzNative.onAsrProgress === 'function'),
    cssRules: [...document.styleSheets].map(s => { try { return s.cssRules.length; } catch(e) { return -1; } })
  })`), sleep(8000).then(() => 'EVAL_TIMEOUT')]);
  console.log('BEFORE ' + before);
  const clicked = await Promise.race([evalJs(ws, 2, `document.getElementById('btnAsr').click(); 'clicked'`), sleep(8000).then(() => 'CLICK_TIMEOUT')]);
  console.log('CLICK ' + clicked);
  await sleep(800);
  const after = await Promise.race([evalJs(ws, 3, `JSON.stringify({
    panelHidden: document.getElementById('asrPanel').hidden,
    stage: document.getElementById('asrStage').textContent,
    percent: document.getElementById('asrPercent').textContent,
    pickDisabled: document.getElementById('asrPick').disabled,
    langPressed: [...document.querySelectorAll('.asr-lang')].map(b => ({lang:b.dataset.lang,on:b.getAttribute('aria-pressed')})),
    panelRect: (() => { const r=document.getElementById('asrPanel').getBoundingClientRect(); return {w:Math.round(r.width),h:Math.round(r.height)}; })(),
    hasConfirmInline: !!document.getElementById('asrConfirm')
  })`), sleep(8000).then(() => 'EVAL_TIMEOUT')]);
  console.log('AFTER ' + after);
  const lang = await Promise.race([evalJs(ws, 4, `(async () => { const b=document.querySelector('.asr-lang[data-lang="yue"]'); b.click(); return document.querySelector('.asr-lang[data-lang="yue"]').getAttribute('aria-pressed'); })()`), sleep(8000).then(() => 'LANG_TIMEOUT')]);
  console.log('LANG_YUE_PRESSED ' + lang);
  ws.close();
  spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-Process -Name JIZURA -ErrorAction SilentlyContinue | Stop-Process -Force"], { encoding: 'utf8' });
  try { fs.rmSync(USERDATA, { recursive: true, force: true }); } catch (_) {}
})();
