/* eslint-disable no-console */
/**
 * tools/folia-shots-main.cjs —— Electron 主进程：逐模式真实渲染并保存 PNG
 */
const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { writeFileSync } = require('node:fs');

const RUNNER = join(__dirname, 'folia-shots-runner.html');
const OUT = process.env.FOLIA_SHOTS_OUT || __dirname;

let win = null;
let finished = false;
function done(payload) {
  if (finished) return;
  finished = true;
  try { console.log('JZ_FOLIA_SHOTS ' + JSON.stringify(payload)); }
  catch (e) { console.log('JZ_FOLIA_SHOTS ' + JSON.stringify({ error: String(e) })); }
  setTimeout(() => { try { win && win.destroy(); } catch (e) {} app.quit(); }, 60);
}

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');

app.whenReady().then(async () => {
  win = new BrowserWindow({
    show: false, width: 1300, height: 820,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.webContents.on('render-process-gone', (_e, d) => done({ error: 'render-process-gone: ' + JSON.stringify(d) }));
  try {
    await win.loadFile(RUNNER);
  } catch (e) {
    done({ error: 'loadFile: ' + (e && e.message ? e.message : e) });
    return;
  }
  setTimeout(async () => {
    try {
      const ready = await win.webContents.executeJavaScript('window.__ready === true', true);
      if (!ready) { done({ error: 'runner 未就绪' }); return; }
      const order = await win.webContents.executeJavaScript('window.J.FOLIA.ORDER', true);
      const results = [];
      for (const id of order) {
        const r = await win.webContents.executeJavaScript('window.__shot(' + JSON.stringify(id) + ', 1.0)', true);
        if (!r || !r.png) { done({ error: id + ': 无 png', results }); return; }
        const file = join(OUT, 'folia-' + id + '.png');
        const b64 = String(r.png).replace(/^data:image\/png;base64,/, '');
        writeFileSync(file, Buffer.from(b64, 'base64'));
        delete r.png;
        r.file = file;
        results.push(r);
        await new Promise((res) => setTimeout(res, 30));
      }
      /* 额外：sonnet 三个时间点截图（验证运镜推进） */
      const seq = [];
      for (const off of [0.2, 1.6, 2.8]) {
        const r = await win.webContents.executeJavaScript('window.__shot("sonnet", ' + off + ')', true);
        const file = join(OUT, 'folia-sonnet-t' + String(off).replace('.', '_') + '.png');
        writeFileSync(file, Buffer.from(String(r.png).replace(/^data:image\/png;base64,/, ''), 'base64'));
        delete r.png;
        seq.push({ file, hash: r.hash, diff: r.diffSamples, t: r.t });
      }
      done({ width: 1280, height: 720, modes: results, sonnetSeq: seq });
    } catch (e) {
      done({ error: 'executeJavaScript: ' + (e && e.stack ? e.stack : e) });
    }
  }, 120);
});

process.on('uncaughtException', (e) => done({ error: 'uncaught: ' + (e && e.message ? e.message : e) }));
