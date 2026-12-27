/* eslint-disable no-console */
/**
 * tools/bg-selftest/main.cjs —— 自定义背景真实渲染验收
 * 在 Electron（无 GPU）里加载真实 core + 真实 IndexedDB，跑：
 *   ① 旧工程（无 background）像素哈希 = 基线
 *   ② 导入两张纯色图 → 默认背景覆盖
 *   ③ 分段边界（第 0-1 行红、第 2 行蓝）
 *   ④ native / Folia 两条渲染路径都能看到背景
 *   ⑤ 导出前预加载（J.exportMP4 包装）
 *   ⑥ 240 帧性能增量
 */
const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');

const RUNNER = join(__dirname, 'runner.html');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');

let win = null;
let finished = false;
const consoleLines = [];
function done(payload) {
  if (finished) return;
  finished = true;
  if (payload && typeof payload === 'object' && consoleLines.length) payload.console = consoleLines.slice(-20);
  try { console.log('JZ_BG_SELFTEST ' + JSON.stringify(payload)); }
  catch (e) { console.log('JZ_BG_SELFTEST ' + JSON.stringify({ error: String(e) })); }
  setTimeout(() => { try { win && win.destroy(); } catch {} app.quit(); }, 80);
}

app.whenReady().then(async () => {
  win = new BrowserWindow({
    show: false, width: 1300, height: 800,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.webContents.on('render-process-gone', (_e, d) => done({ error: 'render-process-gone: ' + JSON.stringify(d) }));
  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    consoleLines.push(`[${level}] ${message} (${String(sourceId).split('/').pop()}:${line})`);
  });
  win.webContents.on('preload-error', (_e, p, err) => consoleLines.push('[preload-error] ' + p + ' :: ' + err));
  try {
    await win.loadFile(RUNNER);
  } catch (e) {
    done({ error: 'loadFile 失败: ' + (e && e.message ? e.message : e) });
    return;
  }
  setTimeout(async () => {
    try {
      const which = process.env.JZ_BG_IMAGE === '1'
        ? 'window.__runImageFormatSelftest'
        : (process.env.JZ_BG_VIDEO === '1' ? 'window.__runBgVideoSelftest' : 'window.__runBgSelftest');
      const r = await win.webContents.executeJavaScript(which + ' ? ' + which + '() : Promise.resolve({error:"selftest 未加载"})', true);
      done(r);
    } catch (e) {
      done({ error: 'executeJavaScript 失败: ' + (e && e.message ? e.message : e) });
    }
  }, 120);
});

process.on('uncaughtException', (e) => done({ error: 'uncaught: ' + (e && e.message ? e.message : e) }));
