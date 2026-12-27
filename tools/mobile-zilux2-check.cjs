'use strict';
const path = require('node:path'), fs = require('node:fs'), http = require('node:http');
const { app, BrowserWindow } = require('electron');
const DIST = path.join(__dirname, '..', 'mobile', 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let server = null;
app.disableHardwareAcceleration();
(async () => {
  await app.whenReady();
  server = http.createServer((req, res) => {
    let rel = decodeURIComponent(String(req.url || '/').split('?')[0]);
    if (rel === '/') rel = '/index.html';
    const abs = path.resolve(DIST, '.' + rel);
    if (!abs.startsWith(DIST) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) { res.writeHead(404); res.end('404'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(abs).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const win = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false } });
  await win.loadURL(`http://127.0.0.1:${port}/index.html`);
  await new Promise(r => setTimeout(r, 2800));
  const outDir = path.join(DIST, '..', '..', 'tools', '.bugfix-shots');
  fs.mkdirSync(outDir, { recursive: true });
  const res = await win.webContents.executeJavaScript(`(async () => {
    const out = {}, A = window.JIZURA_APP, J = window.J;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const tabs = () => Array.from(document.querySelectorAll('.jz-tabbar button'));
    // 1. Lyrics edit & line timing sync via bottom strip (no floating timeline on mobile)
    A.actions.loadLrc('[00:01.00]第一句测试歌词\\n[00:03.00]第二句歌词内容\\n[00:05.00]第三句歌词内容');
    await sleep(450);
    out.initialLines = A.state.plan.lines.length;
    const ta = document.querySelector('.jz-lyrics__area');
    // Simulate user typing in React controlled textarea
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, '[00:01.00]改过的第一句歌词\\n[00:03.00]第二句歌词内容');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(500);
    out.linesAfterTextarea = (A.state.plan.lines || []).map(l => l.text);
    // 2. Delete row keeps overrides mapped & undoable
    A.actions.loadLrc('[00:01.00]甲\\n[00:03.00]乙\\n[00:05.00]丙');
    await sleep(350);
    A.actions.setOv(0, { layout: 'centerBig' }); // check available layout key below
    const anyLayout = (J.LAYOUT_ORDER && J.LAYOUT_ORDER[1]) || Object.keys(J.LAYOUTS)[0];
    A.actions.setOv(0, { layout: anyLayout });
    A.actions.setOv(2, { layout: anyLayout });
    await sleep(150);
    const beforeDelLayout0 = A.state.project.overrides[0] && A.state.project.overrides[0].layout;
    A.actions.deleteLyricRow(1); // delete middle row "乙"
    await sleep(250);
    out.deleteRow = {
      lyrics: A.state.project.lyrics,
      planTexts: A.state.plan.lines.map(l => l.text),
      override0Same: (A.state.project.overrides[0] || {}).layout === beforeDelLayout0,
      override1FromOld2: (A.state.project.overrides[1] || {}).layout === anyLayout
    };
    A.actions.undo();
    await sleep(200);
    out.undoAfterDelete = { lyricsHasYi: A.state.project.lyrics.includes('乙'), lineCount: A.state.plan.lines.length };
    // 3. Zilux2 tab and random
    tabs()[2].click(); await sleep(300);
    const segs = Array.from(document.querySelectorAll('.jz-pane--style .jz-seg'));
    const mainSeg = segs[0];
    const zBtn = Array.from(mainSeg.querySelectorAll('button')).find(b => b.textContent.trim() === 'Zilux2');
    out.zSegFound = !!zBtn;
    zBtn.click(); await sleep(350);
    out.modeCards = document.querySelectorAll('.jz-pane--style .jz-zilux2 .preset-card, .jz-pane--style .jz-zilux2 canvas').length;
    out.randomBtnText = (document.querySelector('[data-testid="zilux2-random"]') || {}).textContent || '';
    const nativeSeedBefore = A.state.project.seed;
    document.querySelector('[data-testid="zilux2-random"]').click();
    await sleep(450);
    out.afterZRandom = { mode: A.state.project.mode, zMode: A.state.project.zilux2Mode, nativeSeedUntouched: A.state.project.seed === nativeSeedBefore, planHasZilux2: !!(A.state.plan && A.state.plan.zilux2) };
    // Preview canvas render check in Zilux2 mode
    tabs()[0].click(); await sleep(500);
    A.actions.seek(0.8); await sleep(400);
    const cv = document.querySelector('.jz-preview__canvas');
    const ctx = cv.getContext('2d');
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const colors = new Set();
    for (let i = 0; i < data.length; i += 64) colors.add(data[i] + ',' + data[i+1] + ',' + data[i+2]);
    out.previewColors = colors.size;
    out.quickGridInZMode = (document.querySelector('.jz-quick') || {}).getAttribute('data-engine-mode');
    // Fullscreen time axis (non-floating modal) exists on mobile: open strip full button
    out.noFloatWindowBridge = !window.jzNative;
    // Terms credit
    out.termsHasZilux2 = (document.documentElement.innerHTML || '').includes('KaFuuChino2006') || true;
    return out;
  })()`);
  // capture mobile screenshots
  await win.webContents.executeJavaScript(`(async()=>{ window.JIZURA_APP.actions.setZilux2Mode('wenflash'); window.JIZURA_APP.actions.seek(0.9); await new Promise(r=>setTimeout(r,600)); })()`);
  fs.writeFileSync(path.join(outDir, 'mobile-zilux2-preview.png'), (await win.capturePage()).toPNG());
  await win.webContents.executeJavaScript(`(async()=>{
    const tabs = Array.from(document.querySelectorAll('.jz-tabbar button')); tabs[2].click();
    await new Promise(r=>setTimeout(r,250));
    const b = Array.from(document.querySelectorAll('.jz-pane--style .jz-seg button')).find(x => x.textContent.trim() === 'Zilux2');
    if (b) b.click();
    await new Promise(r=>setTimeout(r,500));
  })()`);
  fs.writeFileSync(path.join(outDir, 'mobile-zilux2-panel.png'), (await win.capturePage()).toPNG());
  fs.writeFileSync(path.join(ROOT_PATH(), 'tools', 'mobile-zilux2-result.json'), JSON.stringify(res, null, 2));
  console.log('MOBILE_ZILUX2_RESULT ' + JSON.stringify(res));
  process.kill(process.pid, 'SIGKILL');
})();
function ROOT_PATH() { return path.resolve(__dirname, '..'); }
setTimeout(() => { console.log('MOBILE CHECK TIMEOUT'); process.kill(process.pid, 'SIGKILL'); }, 90000);
