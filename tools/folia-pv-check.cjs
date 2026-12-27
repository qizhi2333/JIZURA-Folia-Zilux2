'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const ROOT = path.resolve(__dirname, '..');
const appProtocol = require(path.join(ROOT, 'desktop', 'app-protocol'));
appProtocol.registerScheme();
app.setPath('userData', path.join(os.tmpdir(), 'jizura-folia-pv-' + Date.now()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await app.whenReady(); appProtocol.handle(ROOT);
  const fo = require(path.join(ROOT, 'desktop', 'folia-orig.js')); await fo.register();
  const nf = require(path.join(ROOT, 'desktop', 'nt-float.js'));
  const win = new BrowserWindow({ show: true, width: 1440, height: 920, webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  nf.attach(win, { fileProtocol: false });
  await win.loadURL(appProtocol.urlFor('desktop/renderer/index.html', ''));
  await sleep(4200);
  await win.webContents.executeJavaScript(`(async()=>{
    window.JIZURA_APP.actions.setFoliaMode('sonnet');
    window.JIZURA_APP.actions.setRenderMode('folia');
    await new Promise(r=>setTimeout(r,1800));
    document.getElementById('btnFloatPreview').click();
  })()`);
  await sleep(3500);
  const pvWin = BrowserWindow.getAllWindows().find(w => w.getURL().includes('nt-float.html') && w.getURL().includes('preview'));
  let pv = null, mainState = null;
  if (pvWin) {
    pv = await pvWin.webContents.executeJavaScript(`({
      hasIframe: !!document.getElementById('ntFloatFoliaFrame'),
      iframeSrc: (document.getElementById('ntFloatFoliaFrame') || {}).src || '',
      iframeVisible: document.getElementById('ntFloatFoliaFrame') && getComputedStyle(document.getElementById('ntFloatFoliaFrame')).display,
      imgVisible: getComputedStyle(document.getElementById('ntFloatImg')).display
    })`);
    fs.writeFileSync(path.join(ROOT, 'tools', '.bugfix-shots', '05-folia-preview-float.png'), (await pvWin.capturePage()).toPNG());
    await pvWin.webContents.executeJavaScript(`document.getElementById('ntFloatReopenMainPv').click()`);
    await sleep(1200);
  }
  mainState = await win.webContents.executeJavaScript(`({ keepOpen: document.getElementById('viewport').classList.contains('nt-preview-keep-open'), vpDisplay: getComputedStyle(document.getElementById('viewport')).display, mainIframeDisplay: getComputedStyle(document.getElementById('foliaOrigFrame')).display })`);
  fs.writeFileSync(path.join(ROOT, 'tools', '.bugfix-shots', '06-folia-both-open.png'), (await win.capturePage()).toPNG());
  console.log('FOLIA_PV_RESULT ' + JSON.stringify({ pv, mainState }));
  process.kill(process.pid, 'SIGKILL');
})();
setTimeout(() => { console.log('TIMEOUT'); process.kill(process.pid, 'SIGKILL'); }, 60000);
