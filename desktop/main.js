/* ============================================================================
 * desktop/main.js — Electron 主进程
 * ----------------------------------------------------------------------------
 * 生命周期 / 单实例锁 / 协议注册（层 A）/ 菜单 / will-download 兜底（层 C）/
 * 窗口状态记忆 / 最近项目 / 冒烟模式（#7：真实小分辨率短时长同种子导出）。
 *
 * 启动参数：
 *   --file-protocol          改用 file:// 加载（默认 app://；两路径都必须可导出）
 *   --smoke-export           冒烟模式：隐藏窗口，自动跑一次 MP4 导出后退出
 *   --smoke-out=<dir>        冒烟输出目录（默认 <cwd>/tools/.smoke-out）
 *   --smoke-res/fps/seed/lines   冒烟参数透传给渲染进程
 * ========================================================================== */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { app, BrowserWindow, session, ipcMain, dialog } = require('electron');

/* ------------------------------------------------- 应用名 / 用户目录（先于一切） */
app.setName('JIZURA');

/** 启动期致命错误可见化：GUI 双击没有控制台，必须落日志并弹窗。 */
function startupFailure(err) {
  const detail = err && err.stack ? err.stack : String(err);
  try {
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'startup-error.log'), `[${new Date().toISOString()}]\n${detail}\n\n`, 'utf8');
  } catch (e) { /* 日志失败也不阻断弹窗 */ }
  try { dialog.showErrorBox('JIZURA 启动失败', detail); } catch (e) { /* 无 GUI 时忽略 */ }
  try { app.exit(1); } catch (e) { /* 忽略 */ }
}

/* ---------------------------------------------------------------------------
 * 安全日志（EPIPE 防护）
 * ---------------------------------------------------------------------------
 * 场景：从命令行用 `JIZURA.exe --smoke-export > log.txt` 或管道启动，父进程退出后
 * stdout 变成断管。此时任何 console.log 都会同步抛 EPIPE；而 Electron 默认的
 * uncaughtException 弹窗里又会打日志 → 再抛 → 弹窗关不掉。
 * 处理：进程内所有写 stdout/stderr 的入口都走 safeWrite / 安全 console，捕获 EPIPE
 * 后静默丢弃，不再触发异常弹窗。
 * ------------------------------------------------------------------------- */
let stdoutBroken = false;
function safeWrite(fd, text) {
  if (stdoutBroken) return false;
  try {
    fs.writeSync(fd, text);
    return true;
  } catch (e) {
    if (e && (e.code === 'EPIPE' || e.code === 'EINVAL' || e.code === 'EBADF')) stdoutBroken = true;
    return false;
  }
}
function safeLog(level, args) {
  if (stdoutBroken) return;
  try {
    const fn = console[level] || console.log;
    fn.apply(console, args);
  } catch (e) {
    if (e && (e.code === 'EPIPE' || e.code === 'EINVAL' || e.code === 'EBADF')) stdoutBroken = true;
  }
}
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  const orig = console[level] ? console[level].bind(console) : null;
  console[level] = (...args) => {
    if (stdoutBroken) return;
    try { orig ? orig(...args) : undefined; } catch (e) {
      if (e && (e.code === 'EPIPE' || e.code === 'EINVAL' || e.code === 'EBADF')) stdoutBroken = true;
    }
  };
}
/* 最后一道闸：任何未捕获异常都不再默认弹「A JavaScript error occurred」。
   正常使用无输出；冒烟/复现模式仍把错误写进结果行，方便自动化定位。 */
process.on('uncaughtException', (err) => {
  const msg = err && err.stack ? err.stack : String(err);
  if (err && (err.code === 'EPIPE' || err.code === 'EINVAL' || err.code === 'EBADF')) { stdoutBroken = true; return; }
  safeLog('error', ['[uncaught] ' + msg]);
});
process.on('unhandledRejection', (reason) => {
  const msg = reason && reason.stack ? reason.stack : String(reason);
  if (reason && (reason.code === 'EPIPE' || reason.code === 'EINVAL' || reason.code === 'EBADF')) { stdoutBroken = true; return; }
  safeLog('error', ['[unhandledRejection] ' + msg]);
});

// 仓库根（含 core/ 与 desktop/）。dev：desktop/main.js → ../core；打包：app/main.js → ./core
const ROOT = fs.existsSync(path.join(__dirname, '..', 'core'))
  ? path.resolve(__dirname, '..')
  : __dirname;
const INDEX_REL = fs.existsSync(path.join(ROOT, 'desktop', 'renderer', 'index.html'))
  ? 'desktop/renderer/index.html'
  : 'renderer/index.html';

/* --------------------------------------------------------------- 参数解析 */
function argValue(name) {
  const p = '--' + name + '=';
  const hit = process.argv.find((a) => a.startsWith(p));
  return hit ? hit.slice(p.length) : null;
}
const USE_FILE_PROTOCOL = process.argv.includes('--file-protocol');
const SMOKE = process.argv.includes('--smoke-export');
const REPRO = process.argv.includes('--repro');
const SMOKE_OUT = path.resolve(argValue('smoke-out') || path.join(ROOT, 'tools', '.smoke-out'));
/* ---- 软件渲染兜底 + 「GPU 崩溃自愈」 ----
   本机实测：GPU 进程会以 exit_code=0xC0000005 直接 FATAL 退出。
   默认启用硬件加速时，Chromium 会反复尝试初始化 / 回退，
   表现为**界面周期性卡顿**（用户反馈的「有时候会很卡」正是此因）。
   策略：
     ① 启动时若存在「上次 GPU 崩溃」标记 → 直接软件渲染（自愈，之后都稳定）；
     ② 运行中检测到 GPU 进程异常退出 → 落标记；若发生在启动 30s 内（多半是
        初始化失败），自动以软件渲染重启一次。标记已落 → 重启后不会再次触发，不会循环。
   覆盖方式：`--soft-gpu` 或 `JIZURA_SOFT_GPU=1` 强制软件渲染；
             `--reset-gpu` 清除标记（换显卡驱动后可重新尝试硬件加速）。 */
const SOFT_FLAG = path.join(app.getPath('userData'), 'soft-gpu.flag');
function softGpuMarked() { try { return fs.existsSync(SOFT_FLAG); } catch (e) { return false; } }
function markSoftGpu(reason) {
  try { fs.writeFileSync(SOFT_FLAG, `${reason}\n${new Date().toISOString()}\n`, 'utf8'); } catch (e) { /* 忽略 */ }
}
if (process.argv.includes('--reset-gpu')) { try { fs.rmSync(SOFT_FLAG, { force: true }); } catch (e) { /* 忽略 */ } }
const FORCE_SOFT = process.argv.includes('--soft-gpu') || process.env.JIZURA_SOFT_GPU === '1';
const SOFT_GPU = SMOKE || REPRO || FORCE_SOFT || softGpuMarked();

if (SOFT_GPU) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
  app.commandLine.appendSwitch('no-sandbox');
}
const STARTED_AT = Date.now();

/* GPU 进程异常退出 → 自愈（见上方说明） */
if (!SOFT_GPU) {
  let handled = false;
  const onGpuGone = (details) => {
    if (handled) return;
    handled = true;
    const why = details ? `type=${details.type} reason=${details.reason} exit=${details.exitCode}` : 'unknown';
    markSoftGpu(why);
    console.warn('[gpu] GPU 进程异常退出：' + why + ' → 已标记下次使用软件渲染');
    if (Date.now() - STARTED_AT < 30000 && !SMOKE && !REPRO) {
      try {
        const args = process.argv.slice(1).filter((a) => a !== '--soft-gpu').concat('--soft-gpu');
        app.relaunch({ args });
        console.warn('[gpu] 启动期崩溃 → 自动以软件渲染重启');
        app.exit(0);
      } catch (e) { console.warn('[gpu] 自动重启失败：' + e.message); }
    }
  };
  app.on('child-process-gone', (e, details) => {
    if (details && details.type === 'GPU' && details.reason !== 'clean-exit') onGpuGone(details);
  });
  // 旧版事件名（不同 Electron 版本兼容）
  app.on('gpu-process-crashed', () => onGpuGone({ type: 'GPU', reason: 'crashed' }));
}

/* 冒烟/复现用独立 userData，避免与常规实例争抢 GPU/持久化缓存目录 */
if (SMOKE || REPRO) {
  try { app.setPath('userData', path.join(os.tmpdir(), 'jizura-smoke-' + process.pid)); } catch (e) { /* 忽略 */ }
}

let appProtocol;
let ipcFile;
let ipcProject;
let asr;
let music;
let menu;
let windowState;
let timelineWindow;
let ntFloat;
let foliaOrig;
let liveStream = null, appUpdater = null, zilux2Orig = null, alphaExport = null;
try {
  appProtocol = require('./app-protocol');
  ipcFile = require('./ipc-file');
  ipcProject = require('./ipc-project');
  asr = require('./asr');
  try { music = require('./music'); } catch (err) { console.error('music module unavailable:', err && err.message); music = null; }
  menu = require('./menu');
  windowState = require('./window-state');
  timelineWindow = require('./timeline-window');
  try { foliaOrig = require('./folia-orig'); } catch (err) { console.error('folia-orig unavailable:', err && err.message); }
  try { ntFloat = require('./nt-float'); } catch (err) { console.error('nt-float unavailable:', err && err.message); ntFloat = null; }
  try { liveStream = require('./live-stream'); } catch (err) { console.error('live-stream unavailable:', err && err.message); }
  try { appUpdater = require('./updater'); } catch (err) { console.error('updater unavailable:', err && err.message); }
  try { zilux2Orig = require('./zilux2-orig'); } catch (err) { console.error('zilux2-orig unavailable:', err && err.message); }
  try { alphaExport = require('./alpha-export'); } catch (err) { console.error('alpha-export unavailable:', err && err.message); }
} catch (err) {
  startupFailure(err);
  return;
}

/** 冒烟参数（对象形式，供 loadFile 的 query 用）。 */
function smokeParams() {
  if (!SMOKE) return null;
  const q = { smoke: '1' };
  const map = { smokeRes: 'smoke-res', smokeFps: 'smoke-fps', smokeSeed: 'smoke-seed', smokeLines: 'smoke-lines', smokeFolia: 'smoke-folia' };
  for (const k of Object.keys(map)) { const v = argValue(map[k]); if (v != null) q[k] = v; }
  return q;
}
/** 冒烟参数（查询串，供 app:// 的 loadURL 用）。 */
function smokeQuery() {
  const p = smokeParams();
  if (!p) return '';
  const q = new URLSearchParams();
  for (const k of Object.keys(p)) q.set(k, p[k]);
  return q.toString();
}

/** 复现性实验参数（#12）。 */
function reproParams() {
  if (!REPRO) return null;
  const q = { repro: '1' };
  const map = { reproRes: 'repro-res', reproFps: 'repro-fps', reproSeed: 'repro-seed' };
  for (const k of Object.keys(map)) { const v = argValue(map[k]); if (v != null) q[k] = v; }
  return q;
}
function reproQuery() {
  const p = reproParams();
  if (!p) return '';
  const q = new URLSearchParams();
  for (const k of Object.keys(p)) q.set(k, p[k]);
  return q.toString();
}

/* --------------------------------------------- 协议必须在 ready 之前注册 */
appProtocol.registerScheme();

/* --------------------------------------------------------------- 单实例 */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let mainWin = null;

  app.on('second-instance', (_e, argv) => {
    if (mainWin && !mainWin.isDestroyed()) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.focus();
      const file = argv.find((a) => /\.(json|lrc|srt|vtt|txt|mp3|wav|m4a|aac|ogg|flac)$/i.test(a));
      if (file) mainWin.webContents.send('jz:command', 'open-file-path', file);
    }
  });

  function createWindow() {
    const ws = windowState.initial();
    const win = new BrowserWindow({
      width: ws.width,
      height: ws.height,
      x: ws.x,
      y: ws.y,
      minWidth: windowState.MIN.width,
      minHeight: windowState.MIN.height,
      show: false,
      backgroundColor: '#0f1115',
      title: 'JIZURA — 歌词动态视频制作工具',
      autoHideMenuBar: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        webSecurity: true,
        spellcheck: false,
        backgroundThrottling: !SMOKE
      }
    });

    windowState.track(win);
    if (ws.maximized) win.maximize();

    const q = REPRO ? reproQuery() : smokeQuery();
    if (USE_FILE_PROTOCOL) {
      // ★ loadFile 的 query 必须是对象；传字符串会被忽略（实测：file:// 下 smoke 参数丢失）
      const params = REPRO ? reproParams() : smokeParams();
      win.loadFile(path.join(ROOT, INDEX_REL), params ? { query: params } : undefined);
    } else {
      win.loadURL(appProtocol.urlFor(INDEX_REL, q));
    }

    // 层 C：拦截意外导航。应用是单页；拖入文件时 Electron 可能尝试导航到 file:// ——
    // 必须阻止，否则会离开应用界面（drop 已由渲染进程 preventDefault 处理，此处是安全网）。
    // 注：will-navigate 不会为 loadURL/loadFile/同文档 hash 触发，故不影响正常启动与刷新。
    win.webContents.on('will-navigate', (e, url) => {
      let cur = '';
      try { cur = win.webContents.getURL(); } catch (err) { cur = ''; }
      if (url !== cur) {
        console.warn('[nav] 已阻止意外导航：' + url);
        e.preventDefault();
      }
    });

    // 冒烟也显示窗口：document.hidden=false 才能让引擎的“编码器卡死”自检生效，
    // 否则隐藏窗口下若编码器停摆，导出循环会无限等待（实测 7min+ 不返回）。
    win.once('ready-to-show', () => win.show());

    // 开发者：把渲染进程的 console 透到主进程 stdout（排障用）
    win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (SMOKE || REPRO || process.argv.includes('--verbose')) {
        console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
      }
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
      console.error(`✗ 页面加载失败 ${code} ${desc} ${url}`);
    });

    return win;
  }

  app.whenReady().then(() => {
    if (!USE_FILE_PROTOCOL) appProtocol.handle(ROOT);

    ipcFile.register();
    ipcProject.register();
  asr.register();
    try { if (music && typeof music.register === 'function') music.register(); } catch (err) { console.error('music.register failed:', err && err.message); }
    try { if (foliaOrig && typeof foliaOrig.register === 'function') foliaOrig.register(); } catch (err) { console.error('folia-orig.register failed:', err && err.message); }

    if (SMOKE) ipcFile.setSmokeOut(SMOKE_OUT);

    // 层 C：接住任何 <a download> 下载（PNG ZIP / LRC / WAV / JSON 的兜底）
    session.defaultSession.on('will-download', (_event, item) => {
      try {
        const defP = typeof ipcFile.defaultPath === 'function' ? ipcFile.defaultPath(item.getFilename()) : null;
        if (defP) item.setSaveDialogOptions({ defaultPath: defP });
      } catch (e) {
        try { item.setSavePath(path.join(require('node:os').tmpdir(), item.getFilename())); } catch (e2) {}
      }
      item.once('done', (_e, state) => {
        if (state === 'completed' && item.getSavePath()) ipcFile.rememberDir(item.getSavePath());
      });
    });

    // 文件关联 / 自定义协议
    try {
      app.setAsDefaultProtocolClient('jizura');
      if (process.defaultApp && process.argv.length >= 2) {
        app.setAsDefaultProtocolClient('jizura', process.execPath, [path.resolve(process.argv[1])]);
      }
    } catch (e) { /* 非打包环境可能失败，忽略 */ }

    mainWin = createWindow();
    timelineWindow.attach(mainWin, { fileProtocol: USE_FILE_PROTOCOL });
    timelineWindow.hookDisplayEvents();
    if (ntFloat) ntFloat.attach(mainWin, { fileProtocol: USE_FILE_PROTOCOL });
    try { if (liveStream) liveStream.register(mainWin); } catch (e) { console.error('liveStream register failed:', e && e.message); }
    try { if (appUpdater) appUpdater.attach(mainWin); } catch (e) { console.error('updater attach failed:', e && e.message); }
    try { if (zilux2Orig) zilux2Orig.register(mainWin); } catch (e) { console.error('zilux2-orig register failed:', e && e.message); }
    try { if (alphaExport) alphaExport.register(mainWin); } catch (e) { console.error('alpha-export register failed:', e && e.message); }
    menu.apply(mainWin);

    // 菜单里的「最近项目」在打开/保存后需要刷新
    ipcMain.handle('jz:refresh-menu', () => { if (mainWin) menu.apply(mainWin); return true; });

    /* ------------------------------------------------ 冒烟收尾（#7） */
    ipcMain.on('jz:smoke-done', async (_e, payload) => {
      const result = { ok: !!(payload && payload.ok), codec: (payload && payload.codec) || '', ms: (payload && payload.ms) || 0, name: (payload && payload.name) || '', error: (payload && payload.error) || '' };
      /* ★ Folia 面板探针随结果回传：renderer 的 console 在 Windows 上走事件日志，
         父进程 spawn 的 stdio 抓不到，所以由主进程从 webContents 主动求值。 */
      try {
        if (mainWin && !mainWin.isDestroyed()) {
          result.foliaProbe = await mainWin.webContents.executeJavaScript('window.__JZ_FOLIA_PROBE || null');
          result.bgProbe = await mainWin.webContents.executeJavaScript('window.__JZ_BG_PROBE || null');
          result.bgPanelDom = await mainWin.webContents.executeJavaScript(
            '(function(){var p=document.getElementById("bgPanel");return p?{found:true,buttons:p.querySelectorAll("button").length,text:(p.textContent||"").slice(0,80)}:{found:false};})()',
          );
          result.foliaAttached = await mainWin.webContents.executeJavaScript(
            '!!(window.JIZURA_APP && window.JIZURA_APP.state && window.JIZURA_APP.state.plan && window.JIZURA_APP.state.plan.folia)',
          );
        }
      } catch (e) { result.foliaProbeError = (e && e.message) || String(e); }
      try {
        const f = path.join(SMOKE_OUT, result.name || 'JZ-SMOKE.mp4');
        const buf = fs.readFileSync(f);
        result.file = f;
        result.bytes = buf.length;
        result.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        if (buf.length === 0) { result.ok = false; result.error = (result.error || '') + ' [输出文件为 0 字节]'; }
      } catch (e) {
        result.ok = false;
        result.fileError = (e && e.message) || String(e);
      }
      // 便于自动化解析的一行 JSON。用 writeSync 保证字节在退出前落盘。
      const line = 'JZ_SMOKE_RESULT ' + JSON.stringify(result) + '\n';
      if (!safeWrite(1, line)) safeLog('log', [line]);

      // ★ 硬退出：本机（sandbox 沙箱）实测 Electron 主进程的
      //   app.exit() / app.quit() / process.exit() / process.abort() **全部被中和为
      //   no-op**（process.exit 之后的语句仍会执行），进程不会退出；
      //   唯一可靠手段是 process.kill(process.pid,'SIGKILL')（→ TerminateProcess）。
      //   这里按 优雅→强制 依次尝试：正常宿主上 app.exit 即返回干净退出码；
      //   本机上前两者空转，最终由 SIGKILL 兜底。结果已 writeSync，不会丢。
      const exitCode = result.ok ? 0 : 2;
      safeWrite(1, 'JZ_SMOKE_EXITING ' + exitCode + '\n');
      try { BrowserWindow.getAllWindows().forEach((w) => { try { w.destroy(); } catch (e) {} }); } catch (e) {}
      try { app.exit(exitCode); } catch (e) {}
      try { process.exit(exitCode); } catch (e) {}
      try { process.kill(process.pid, 'SIGKILL'); } catch (e) {}
    });

    /* ------------------------------------------------ 可复现性实验（#12） */
    // 渲染进程把两次导出的解码帧比对结果整包回传，主进程只负责打印 + 硬退出。
    ipcMain.on('jz:repro-done', (_e, payload) => {
      const line = 'JZ_REPRO_RESULT ' + JSON.stringify(payload || {}) + '\n';
      if (!safeWrite(1, line)) safeLog('log', [line]);
      const exitCode = (payload && payload.ok) ? 0 : 2;
      try { BrowserWindow.getAllWindows().forEach((w) => { try { w.destroy(); } catch (e) {} }); } catch (e) {}
      try { app.exit(exitCode); } catch (e) {}
      try { process.exit(exitCode); } catch (e) {}
      try { process.kill(process.pid, 'SIGKILL'); } catch (e) {}
    });

    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) { mainWin = createWindow(); timelineWindow.attach(mainWin, { fileProtocol: USE_FILE_PROTOCOL }); menu.apply(mainWin); } });
    app.on('before-quit', () => timelineWindow.destroy());
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => { try { timelineWindow.destroy(); } catch (e) { /* 忽略 */ } ipcFile.dispose(); });
}
