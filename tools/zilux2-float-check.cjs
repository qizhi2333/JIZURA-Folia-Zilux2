'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const ROOT = path.resolve(__dirname, '..');
const appProtocol = require(path.join(ROOT, 'desktop', 'app-protocol'));
appProtocol.registerScheme();
app.setPath('userData', path.join(os.tmpdir(), 'jizura-z2-test-' + Date.now()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await app.whenReady(); appProtocol.handle(ROOT);
  const nf = require(path.join(ROOT, 'desktop', 'nt-float.js'));
  const win = new BrowserWindow({ show: true, width: 1440, height: 900, webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  nf.attach(win, { fileProtocol: false });
  await win.loadURL(appProtocol.urlFor('desktop/renderer/index.html', ''));
  await sleep(3500);
  const rZ = await win.webContents.executeJavaScript(`(async()=>{
    const A = window.JIZURA_APP, J = window.J, sleep = ms => new Promise(r => setTimeout(r, ms));
    const r = {};
    A.actions.loadLrc('[00:01.00]女娲娘娘手一抖\\n[00:04.00]捏了个凡夫不入流\\n[00:08.00]月老见我直摆手');
    await sleep(450);
    A.actions.setRenderMode('zilux2');
    A.actions.setZilux2Mode('wenflash');
    await sleep(450);
    r.planHasZilux2 = !!(A.state.plan && A.state.plan.zilux2);
    // seek into active line and check pixels rendered on main canvas via renderer.frame
    A.actions.pause(); A.actions.seek(1.5);
    await sleep(600);
    const cv = document.getElementById('view');
    const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    const setC = new Set();
    for (let i = 0; i < data.length; i += 32) setC.add(data[i] + ',' + data[i+1] + ',' + data[i+2]);
    r.distinctColorsAt1_5s = setC.size;
    // Test shuffle & omakase & rerollPart routing
    const seedBefore = A.state.project.zilux2Seed, modeBefore = A.state.project.zilux2Mode;
    A.actions.shuffle();
    await sleep(300);
    r.shuffleChanged = A.state.project.zilux2Seed !== seedBefore || A.state.project.zilux2Mode !== modeBefore;
    r.modeAfterShuffle = A.state.project.mode;
    A.actions.rerollPart('style');
    await sleep(300);
    r.rerollPartChanged = A.state.project.mode === 'zilux2';
    A.actions.omakase();
    await sleep(300);
    r.omakaseMode = A.state.project.mode;
    return r;
  })()`);
  const shotDir = path.join(ROOT, 'tools', '.bugfix-shots');
  fs.mkdirSync(shotDir, { recursive: true });
  await win.capturePage().then(img => fs.writeFileSync(path.join(shotDir, '10-zilux2-in-timeline.png'), img.toPNG()));

  // Preview float: transport moves & timeline expands
  await win.webContents.executeJavaScript(`window.jzNative.ntFloat.open('preview')`);
  await sleep(1800);
  const mainLayout = await win.webContents.executeJavaScript(`(function(){
    const vp = document.getElementById('viewport');
    const tr = document.querySelector('.col-stage .transport');
    const dock = document.getElementById('ntDock');
    return { vpDisplay: getComputedStyle(vp).display, trDisplay: getComputedStyle(tr).display, dockTop: dock.getBoundingClientRect().top, dockHeight: Math.round(dock.getBoundingClientRect().height), winH: window.innerHeight };
  })()`);
  const pvWin = BrowserWindow.getAllWindows().find(w => w.getURL().includes('nt-float.html') && w.getURL().includes('preview'));
  let pvCheck = null;
  if (pvWin) {
    await sleep(1200);
    pvCheck = await pvWin.webContents.executeJavaScript(`({
      hasTransport: !!document.getElementById('ntFloatTransport'),
      playBtnText: (document.getElementById('ntTrPlay')||{}).textContent || '',
      hasScrub: !!document.getElementById('ntTrScrub'),
      hasLoop: !!document.getElementById('ntTrLoop'),
      hasVol: !!document.getElementById('ntTrVol')
    })`);
    await pvWin.capturePage().then(img => fs.writeFileSync(path.join(shotDir, '11-preview-float-with-transport.png'), img.toPNG()));
  }
  fs.writeFileSync(path.join(ROOT, 'tools', 'zilux2-float-transport-check.json'), JSON.stringify({ z: rZ, mainLayout, pvCheck }, null, 2));
  console.log('Z2_FLOAT_CHECK ' + JSON.stringify({ z: rZ, mainLayout, pvCheck }));
  process.kill(process.pid, 'SIGKILL');
})();
setTimeout(() => { console.log('TIMEOUT'); process.kill(process.pid, 'SIGKILL'); }, 90000);
