/* ============================================================================
 * desktop/timeline-window.js — 浮动时间轴的独立窗口（主进程）
 * ----------------------------------------------------------------------------
 * 为什么是独立窗口：主窗口里的 position:fixed 元素超出窗口边界后会被操作系统
 * 裁切（CSS 无解）。双屏用户要把它拖到副屏，只能用一个顶层 BrowserWindow。
 *
 * 数据流（主窗口渲染进程是唯一数据源）：
 *   主窗口 renderer ──jz:tl-state（≤30Hz 快照）──▶ 本模块 ──▶ 时间轴窗口
 *   时间轴窗口 ──jz:tl-action────────────────────▶ 本模块 ──▶ 主窗口 renderer
 *   主窗口 renderer ──jz:tl-open / jz:tl-reset / jz:tl-close──▶ 本模块
 *
 * 窗口位置记忆：userData/timeline-window.json。恢复时若矩形不落在任何一块
 * 显示器上（被拖出屏幕 / 显示器已拔掉）→ 复位到主窗口右侧。
 * ========================================================================== */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { BrowserWindow, ipcMain, screen, app } = require('electron');
const appProtocol = require('./app-protocol');

const TITLE = 'JIZURA — 时间轴';
const DEFAULT_SIZE = Object.freeze({ width: 960, height: 340 });
const MIN_SIZE = Object.freeze({ width: 420, height: 200 });
const EDGE_GAP = 16;
const SAVE_DELAY_MS = 400;

/** 时间轴窗口唯一允许发往主窗口的动作（其余一律丢弃）。 */
const ACTION_TYPES = Object.freeze([
  'seek', 'pause', 'pushEdit', 'flushSave',
  'setLineTime', 'setLineDuration', 'addInterlude', 'updateInterlude', 'removeInterlude',
]);

// 仓库根（含 core/ 与 desktop/）。dev：desktop/timeline-window.js → ../core；打包：app/timeline-window.js → __dirname
const ROOT = fs.existsSync(path.join(__dirname, '..', 'core')) ? path.resolve(__dirname, '..') : __dirname;
const PAGE_REL = fs.existsSync(path.join(ROOT, 'desktop', 'renderer', 'timeline.html'))
  ? 'desktop/renderer/timeline.html'
  : 'renderer/timeline.html';

let mainWin = null;
let tlWin = null;
let fileProtocol = false;
let quitting = false;
let handlersBound = false;
let saveTimer = null;

/* ------------------------------------------------------------------ 持久化 */
function storeFile() { return path.join(app.getPath('userData'), 'timeline-window.json'); }

function readSaved() {
  try {
    const s = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    return s && Number.isFinite(s.x) && Number.isFinite(s.y) ? s : null;
  } catch (e) { return null; }
}

function saveNow() {
  if (!tlWin || tlWin.isDestroyed() || tlWin.isMaximized()) return;
  try {
    const b = tlWin.getNormalBounds();
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    fs.writeFileSync(storeFile(), JSON.stringify({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }), 'utf8');
  } catch (e) { /* 窗口可能已销毁；位置记忆失败不影响功能 */ }
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
}

/* ------------------------------------------------------------- 纯函数（可单测） */
/** 矩形是否与任意一块显示器的工作区有交集（支持负坐标副屏）。 */
function boundsVisible(b, displays) {
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.width) || !Number.isFinite(b.height)) return false;
  return (displays || []).some((d) => {
    const a = d.workArea || d.bounds || {};
    return b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y;
  });
}

/** 默认位置：主窗口右侧（放不下则贴其左侧，再不行取主窗口左上角）。尺寸夹在 [MIN, 所在屏]。 */
function defaultBounds(main, displays) {
  const list = displays && displays.length ? displays : [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];
  const mb = main && Number.isFinite(main.x) ? main : { x: list[0].workArea.x, y: list[0].workArea.y, width: 0, height: 0 };
  const target = list.find((d) => {
    const a = d.workArea || d.bounds;
    return mb.x < a.x + a.width && mb.x + mb.width > a.x && mb.y < a.y + a.height && mb.y + mb.height > a.y;
  }) || list[0];
  const a = target.workArea || target.bounds;
  const width = Math.max(MIN_SIZE.width, Math.min(DEFAULT_SIZE.width, a.width));
  const height = Math.max(MIN_SIZE.height, Math.min(DEFAULT_SIZE.height, a.height));
  let x = mb.x + mb.width + EDGE_GAP;
  let y = mb.y;
  if (x + width > a.x + a.width) {
    x = mb.x - width - EDGE_GAP;
  }
  if (x < a.x) {
    /* 左右都放不下（主窗口几乎占满整屏）：放屏幕右下角 */
    x = a.x + a.width - width;
    y = a.y + a.height - height;
  }
  x = Math.max(a.x, Math.min(x, a.x + a.width - width));
  y = Math.max(a.y, Math.min(y, a.y + a.height - height));
  return { x: Math.round(x), y: Math.round(y), width, height };
}

/** 记忆的位置 → 实际建窗位置：可见则沿用（尺寸夹到所在屏内），否则用默认位置。 */
function sanitizeBounds(saved, main, displays) {
  if (saved && boundsVisible(saved, displays)) {
    const hit = (displays || []).find((d) => {
      const w = d.workArea || d.bounds;
      return saved.x < w.x + w.width && saved.x + saved.width > w.x && saved.y < w.y + w.height && saved.y + saved.height > w.y;
    });
    const a = hit ? (hit.workArea || hit.bounds) : { width: Infinity, height: Infinity };
    return {
      x: Math.round(saved.x), y: Math.round(saved.y),
      width: Math.max(MIN_SIZE.width, Math.min(Math.round(saved.width) || DEFAULT_SIZE.width, a.width)),
      height: Math.max(MIN_SIZE.height, Math.min(Math.round(saved.height) || DEFAULT_SIZE.height, a.height)),
    };
  }
  return defaultBounds(main, displays);
}

/* -------------------------------------------------------------------- IPC */
function isMainSender(e) { return !!mainWin && !mainWin.isDestroyed() && e.sender === mainWin.webContents; }
function isTlSender(e) { return !!tlWin && !tlWin.isDestroyed() && e.sender === tlWin.webContents; }

/** 只放行白名单动作；数字参数必须有限，间奏补丁只允许 start/end。 */
function sanitizeAction(a) {
  if (!a || typeof a.type !== 'string' || ACTION_TYPES.indexOf(a.type) < 0) return null;
  const args = Array.isArray(a.args) ? a.args.slice(0, 3) : [];
  for (let i = 0; i < args.length; i++) {
    const v = args[i];
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    if (v !== null && typeof v !== 'number' && typeof v !== 'string' && typeof v !== 'boolean' && typeof v !== 'object') return null;
    if (typeof v === 'object' && v !== null) {
      if (a.type !== 'updateInterlude' || Array.isArray(v)) return null;
      const clean = {};
      for (const k of Object.keys(v)) {
        if ((k === 'start' || k === 'end') && typeof v[k] === 'number' && Number.isFinite(v[k])) clean[k] = v[k];
      }
      args[i] = clean;
    }
  }
  return { type: a.type, args };
}

/** 通知主窗口渲染进程「时间轴窗口开/关」，开时它立即推一帧快照并开始 30Hz 跟随。 */
function notifyOpen(open) {
  if (!mainWin || mainWin.isDestroyed()) return;
  try { mainWin.webContents.send('jz:tl-open-changed', !!open); } catch (e) { /* 主窗口可能正在销毁 */ }
}

function bindIpc() {
  if (handlersBound) return;
  handlersBound = true;

  ipcMain.handle('jz:tl-open', (e) => { if (!isMainSender(e)) return false; open(); return true; });
  ipcMain.handle('jz:tl-close', (e) => { if (!isTlSender(e) && !isMainSender(e)) return false; hide(); return true; });
  ipcMain.handle('jz:tl-reset', (e) => { if (!isTlSender(e) && !isMainSender(e)) return false; reset(); return true; });
  ipcMain.handle('jz:tl-bounds', (e) => {
    if (!isTlSender(e) && !isMainSender(e)) return null;
    return tlWin && !tlWin.isDestroyed() ? Object.assign({ visible: tlWin.isVisible() }, tlWin.getBounds()) : null;
  });
  /* 仅自动化测试用：显式带 --remote-debugging-port 启动时才注册，正式包不暴露。 */
  if (process.argv.indexOf('--remote-debugging-port') >= 0 || process.argv.some((a) => /^--remote-debugging-port=/.test(a))) {
    ipcMain.handle('jz:tl-debug-bounds', (e, b) => {
      if (!isMainSender(e) || !tlWin || tlWin.isDestroyed()) return null;
      if (b && typeof b === 'object') tlWin.setBounds({ x: b.x | 0, y: b.y | 0, width: tlWin.getBounds().width, height: tlWin.getBounds().height });
      return tlWin.getBounds();
    });
  }

  ipcMain.on('jz:tl-state', (e, snap) => {
    if (!isMainSender(e) || !snap || typeof snap !== 'object') return;
    if (!tlWin || tlWin.isDestroyed() || !tlWin.isVisible()) return;   // 隐藏时不转发，省 IPC
    try { tlWin.webContents.send('jz:tl-state', snap); } catch (err) { /* 忽略 */ }
  });

  ipcMain.on('jz:tl-action', (e, a) => {
    const clean = sanitizeAction(a);
    if (!clean || !isTlSender(e) || !mainWin || mainWin.isDestroyed()) return;
    try { mainWin.webContents.send('jz:tl-action', clean); } catch (err) { /* 忽略 */ }
  });
}

/* ------------------------------------------------------------- 窗口生命周期 */
function create() {
  const displays = screen.getAllDisplays();
  const bounds = sanitizeBounds(readSaved(), mainWin && !mainWin.isDestroyed() ? mainWin.getBounds() : null, displays);
  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    frame: true,                 // 原生标题栏：系统级跨屏拖动 / 贴靠 / 最大化都可靠
    parent: null,                // 不属于主窗口：可独立放到副屏，也不抢主窗口的单实例锁
    backgroundColor: '#14161b',
    title: TITLE,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false   // 被别的窗口盖住时播放头仍要跟随
    }
  });
  try { win.setMenu(null); } catch (e) { /* 非 Windows 桌面可能无菜单 */ }

  win.once('ready-to-show', () => { if (!quitting) win.show(); });
  win.on('page-title-updated', (e) => e.preventDefault());
  /* 关闭 = 隐藏（重开即时）；真正销毁只发生在退出 / 主窗口关闭时。 */
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    saveNow();
    win.hide();
    notifyOpen(false);
  });
  win.on('closed', () => { if (tlWin === win) tlWin = null; notifyOpen(false); });
  win.on('move', saveSoon);
  win.on('resize', saveSoon);
  win.on('show', () => notifyOpen(true));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('did-fail-load', (_e, code, desc) => console.error(`✗ 时间轴窗口加载失败 ${code} ${desc}`));

  if (fileProtocol) win.loadFile(path.join(ROOT, PAGE_REL));
  else win.loadURL(appProtocol.urlFor(PAGE_REL));
  return win;
}

function open() {
  if (quitting) return;
  bindIpc();
  if (!tlWin || tlWin.isDestroyed()) tlWin = create();
  else { tlWin.show(); tlWin.focus(); }
  notifyOpen(true);
}

function hide() {
  if (!tlWin || tlWin.isDestroyed()) return;
  saveNow();
  tlWin.hide();
  notifyOpen(false);
}

/** 复位：放回主窗口右侧的默认位置与大小（拖到屏幕外 / 显示器拔掉后用）。 */
function reset() {
  if (!tlWin || tlWin.isDestroyed()) return false;
  if (tlWin.isMaximized()) tlWin.unmaximize();
  tlWin.setBounds(defaultBounds(mainWin && !mainWin.isDestroyed() ? mainWin.getBounds() : null, screen.getAllDisplays()));
  saveNow();
  tlWin.show();
  tlWin.focus();
  notifyOpen(true);
  return true;
}

function destroy() {
  clearTimeout(saveTimer);
  quitting = true;
  if (tlWin && !tlWin.isDestroyed()) {
    const w = tlWin;
    tlWin = null;
    try { w.destroy(); } catch (e) { /* 忽略 */ }
  }
}

/** 绑定主窗口；重复调用（macOS activate 重建）只换引用，不重复注册 IPC。 */
function attach(win, opts) {
  mainWin = win;
  fileProtocol = !!(opts && opts.fileProtocol);
  quitting = false;
  bindIpc();
  if (!win) return;
  win.once('closed', () => { if (mainWin === win) mainWin = null; destroy(); });
}

/** 显示器被拔掉：窗口若已不在任何屏幕上，直接复位，避免「看不见又点不到」。 */
function onDisplayRemoved() {
  if (!tlWin || tlWin.isDestroyed() || !tlWin.isVisible()) return;
  if (!boundsVisible(tlWin.getBounds(), screen.getAllDisplays())) {
    tlWin.setBounds(defaultBounds(mainWin && !mainWin.isDestroyed() ? mainWin.getBounds() : null, screen.getAllDisplays()));
    saveNow();
  }
}
let displayHooked = false;
function hookDisplayEvents() {
  if (displayHooked) return;
  displayHooked = true;
  screen.on('display-removed', onDisplayRemoved);
}

module.exports = {
  attach, open, hide, reset, destroy, hookDisplayEvents,
  // 供单测 / 诊断
  boundsVisible, defaultBounds, sanitizeBounds, sanitizeAction, ACTION_TYPES, storeFile,
  get isOpen() { return !!tlWin && !tlWin.isDestroyed() && tlWin.isVisible(); },
};
