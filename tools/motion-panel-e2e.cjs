'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const ROOT = path.resolve(__dirname, '..');
const appProtocol = require(path.join(ROOT, 'desktop', 'app-protocol'));
appProtocol.registerScheme();
app.setPath('userData', path.join(os.tmpdir(), 'jizura-mp-e2e-' + Date.now()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await app.whenReady(); appProtocol.handle(ROOT);
  const nf = require(path.join(ROOT, 'desktop', 'nt-float.js'));
  const win = new BrowserWindow({ show: true, width: 1440, height: 900, webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  nf.attach(win, { fileProtocol: false });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(String(m).slice(0, 200)); });
  await win.loadURL(appProtocol.urlFor('desktop/renderer/index.html', ''));
  await sleep(3600);
  const out = await win.webContents.executeJavaScript(`(async()=>{
    const A = window.JIZURA_APP, NT = window.NT, sleep = ms => new Promise(r => setTimeout(r, ms));
    const r = {};
    A.actions.loadLrc('[00:01.00]女娲娘娘手一抖手一抖\\n[00:04.50]捏了个凡夫不入流');
    await sleep(500);
    const lc = NT.lyricClipsOf(A.state.timeline)[0];
    const cid = lc.id;
    r.panelExists = !!window.NTMotionPanel;
    // Simulate dblclick on lyric clip element in DOM
    window.NTUI.renderAll();
    const clipEl = document.querySelector('.nt-clip.kind-lyric[data-clip-id="' + cid + '"]') || document.querySelector('.nt-clip.kind-lyric');
    if (clipEl) {
      const ev = new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 });
      clipEl.dispatchEvent(ev);
    }
    await sleep(800);
    r.openAfterDblClick = window.NTMotionPanel.isOpen();
    r.cardCount = document.querySelectorAll('#ntMotionPanel .ntmp-card[data-mp-pick]').length;
    r.groupBtns = Array.from(document.querySelectorAll('#ntMotionPanel [data-mp-group]')).map(b => b.textContent.trim());
    r.hasStage = !!document.getElementById('ntMpStage');
    return r;
  })()`);
  // Take screenshot of layout panel with animations running
  await sleep(900);
  const shotDir = path.join(ROOT, 'tools', '.bugfix-shots');
  fs.mkdirSync(shotDir, { recursive: true });
  fs.writeFileSync(path.join(shotDir, '07-motion-panel-layout.png'), (await win.capturePage()).toPNG());

  // Click enter group & pick a specific enter animation card
  const r2 = await win.webContents.executeJavaScript(`(async()=>{
    const A = window.JIZURA_APP, NT = window.NT, sleep = ms => new Promise(r => setTimeout(r, ms));
    const r = {};
    const enterTab = document.querySelector('#ntMotionPanel [data-mp-group="enter"]');
    enterTab.click(); await sleep(900);
    r.enterCards = document.querySelectorAll('#ntMotionPanel .ntmp-card[data-mp-pick]').length;
    const cards = Array.from(document.querySelectorAll('#ntMotionPanel .ntmp-card[data-mp-pick]'));
    const pickBtn = cards.find(b => b.getAttribute('data-mp-pick') === 'type') || cards[3] || cards[0];
    const pickedKey = pickBtn.getAttribute('data-mp-pick');
    pickBtn.click(); await sleep(600);
    const lc = NT.lyricClipsOf(A.state.timeline)[0];
    r.pickedKey = pickedKey;
    r.lockedEnter = lc.lockedItems && lc.lockedItems.enter;
    // Verify compiled local plan actually uses this enter for cut 0
    const secs = (A.state.plan.timeline && A.state.plan.timeline.sections) || [];
    const sec = secs.find(s => s.id === lc.id);
    r.compiledEnters = sec ? sec.local.cuts.map(c => c.enter) : [];
    // Test targeting cut #2 via cutTech when cuts >= 2
    const chK = document.querySelector('#ntMotionPanel [data-mp-cuts="2"]');
    if (chK) { chK.click(); await sleep(300); }
    const k2 = document.querySelector('#ntMotionPanel [data-mp-k="1"]');
    if (k2) { k2.click(); await sleep(200); }
    const camTab = document.querySelector('#ntMotionPanel [data-mp-group="cam"]');
    if (camTab) { camTab.click(); await sleep(500); }
    const camCards = Array.from(document.querySelectorAll('#ntMotionPanel .ntmp-card[data-mp-pick]'));
    const cc2 = camCards.find(b => b.getAttribute('data-mp-pick') !== '') || camCards[2];
    const ckKey = cc2.getAttribute('data-mp-pick');
    cc2.click(); await sleep(600);
    const lc2 = NT.lyricClipsOf(A.state.timeline)[0];
    r.cutTechKey = ckKey;
    r.liCutTech = lc2.lockedItems.cutTech || null;
    r.secCuts2 = (sec => sec ? sec.local.cuts.map(c => ({ lay: c.layout, cam: c.cam, enter: c.enter })) : null)(A.state.plan.timeline.sections.find(s => s.id === lc2.id));
    r.projectLyricsUnchanged = A.state.project.lyrics.includes('女娲娘娘手一抖');
    window.NTMotionPanel.close();
    r.closedAfterEscLike = !window.NTMotionPanel.isOpen();
    return r;
  })()`);

  // Test inside FLOAT timeline window too!
  await win.webContents.executeJavaScript('window.jzNative.ntFloat.open("timeline")');
  await sleep(2200);
  const tlWin = BrowserWindow.getAllWindows().find(w => w.getURL().includes('nt-float.html') && w.getURL().includes('timeline'));
  let floatMp = null;
  if (tlWin) {
    floatMp = await tlWin.webContents.executeJavaScript(`(async()=>{
      const NT = window.NT, A = window.JIZURA_APP, sleep = ms => new Promise(r => setTimeout(r, ms));
      const lc = NT.lyricClipsOf(A.state.timeline)[0];
      const cEl = document.querySelector('.nt-clip.kind-lyric[data-clip-id="' + lc.id + '"]');
      if (cEl) cEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      await sleep(900);
      const open = window.NTMotionPanel && window.NTMotionPanel.isOpen();
      const cards = open ? document.querySelectorAll('#ntMotionPanel .ntmp-card[data-mp-pick]').length : 0;
      const hasJ = !!window.J && typeof window.J.previewPlan === 'function';
      if (open) {
        const btn = document.querySelector('#ntMotionPanel [data-mp-group="hold"]'); if (btn) btn.click();
        await sleep(700);
      }
      const stagePixel = document.getElementById('ntMpStage') ? document.getElementById('ntMpStage').getContext('2d').getImageData(200, 135, 1, 1).data[0] : -1;
      window.NTMotionPanel.close();
      return { open, cards, hasJ, stagePixel, floatCardsAfterSwitch: document.querySelectorAll('#ntMotionPanel .ntmp-card').length };
    })()`);
  }
  console.log('MOTION_PANEL_E2E ' + JSON.stringify({ main: out, apply: r2, float: floatMp, errs: errs.slice(0, 5) }, null, 1));
  process.kill(process.pid, 'SIGKILL');
})();
setTimeout(() => { console.log('TIMEOUT'); process.kill(process.pid, 'SIGKILL'); }, 90000);
