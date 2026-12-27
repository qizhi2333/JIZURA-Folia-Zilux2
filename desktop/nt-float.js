/* ============================================================================
 * desktop/nt-float.js — 原生浮动窗口（双屏友好）：时间轴 / 预览画面
 * ----------------------------------------------------------------------------
 * 为什么不用 Document PiP：Electron 下 Document PiP 窗口不稳定（打开即关、0x0）。
 * 这里用独立 BrowserWindow（可自由拖到副屏 / 最大化 / 置顶），页面 nt-float.html：
 *   ?type=timeline  复用 timeline2.js + 数据模型（迷你 JIZURA_APP shim）
 *   ?type=preview   只显示主窗口推来的 JPEG 帧（≈12fps 镜像）
 * 数据流：
 *   主窗口渲染进程 ──ntf:snapshot（timeline 文档 / project 摘要 / 播放状态）──▶ 本模块 ──▶ 浮窗
 *   主窗口渲染进程 ──ntf:frame（JPEG dataURL）──▶ 本模块 ──▶ 预览浮窗
 *   浮窗 ──ntf:action（setDoc / seek / toggle）──▶ 本模块 ──▶ 主窗口
 * ========================================================================== */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { BrowserWindow, ipcMain, app, screen } = require('electron');
const appProtocol = require('./app-protocol');

const ROOT = fs.existsSync(path.join(__dirname, '..', 'core')) ? path.resolve(__dirname, '..') : __dirname;
const PAGE_REL = fs.existsSync(path.join(ROOT, 'desktop', 'renderer', 'nt-float.html'))
  ? 'desktop/renderer/nt-float.html'
  : 'renderer/nt-float.html';

let mainWin = null;
let fileProtocol = false;
let bound = false;
let tlWin = null, pvWin = null;
let lastSnap = null, lastFrame = null, mainSnapSeq = 0;

function isMain(e) { return !!mainWin && !mainWin.isDestroyed() && e.sender === mainWin.webContents; }
function isTl(e) { return !!tlWin && !tlWin.isDestroyed() && e.sender === tlWin.webContents; }
function isPv(e) { return !!pvWin && !pvWin.isDestroyed() && e.sender === pvWin.webContents; }

function loadPage(win, type) {
  const query = '?type=' + type;
  if (fileProtocol) win.loadFile(path.join(ROOT, PAGE_REL), { search: query });
  else {
    /* urlFor(rel, query) 会把 query 原样拼在 ? 之后，因此不要自带前导 ? */
    win.loadURL(appProtocol.urlFor(PAGE_REL, 'type=' + type));
  }
}
function preloadPath() { return path.join(__dirname, 'preload.js'); }

function makeFloat(type, w, h, title) {
  const win = new BrowserWindow({
    width: w, height: h, minWidth: type === 'timeline' ? 700 : 320, minHeight: type === 'timeline' ? 200 : 180,
    title, backgroundColor: '#17191e', autoHideMenuBar: true, show: false,
    webPreferences: { preload: preloadPath(), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false }
  });
  try { win.setMenu(null); } catch (e) {}
  win.once('ready-to-show', () => { win.show(); });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  loadPage(win, type);
  win.on('closed', () => {
    if (type === 'timeline') { tlWin = null; notifyMain({ type, open: false }); }
    else { pvWin = null; notifyMain({ type, open: false }); }
  });
  return win;
}
function notifyMain(payload) {
  try { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('ntf:window', payload); } catch (e) {}
}

function openTimeline() {
  if (tlWin && !tlWin.isDestroyed()) { tlWin.show(); tlWin.focus(); return tlWin; }
  tlWin = makeFloat('timeline', 1200, 420, 'JIZURA — 时间轴（浮动）');
  try {
    // 默认放到主窗口右侧屏幕（若主窗口在主屏，浮窗会出现在其右边缘附近）
    const disp = screen.getDisplayMatching(mainWin && !mainWin.isDestroyed() ? mainWin.getBounds() : screen.getPrimaryDisplay().bounds);
    const wa = disp.workArea;
    tlWin.setPosition(Math.round(wa.x + Math.min(60, wa.width * 0.05)), Math.round(wa.y + wa.height - 460));
  } catch (e) {}
  notifyMain({ type: 'timeline', open: true });
  tlWin.webContents.once('did-finish-load', () => { if (lastSnap) { try { tlWin.webContents.send('ntf:snapshot', lastSnap); } catch (e) {} } });
  return tlWin;
}
function openPreview() {
  if (pvWin && !pvWin.isDestroyed()) { pvWin.show(); pvWin.focus(); return pvWin; }
  pvWin = makeFloat('preview', 800, 450, 'JIZURA — 预览（浮动）');
  notifyMain({ type: 'preview', open: true });
  pvWin.webContents.once('did-finish-load', () => { if (lastFrame) { try { pvWin.webContents.send('ntf:frame', lastFrame); } catch (e) {} } });
  return pvWin;
}
function closeAll() {
  for (const w of [tlWin, pvWin]) { try { if (w && !w.isDestroyed()) w.destroy(); } catch (e) {} }
  tlWin = null; pvWin = null;
}
function attach(win, opts) {
  mainWin = win; fileProtocol = !!(opts && opts.fileProtocol); bound = false; bind();
  if (win) win.once('closed', () => { if (mainWin === win) { mainWin = null; closeAll(); } });
}
function sanitizeAction(a) {
  if (!a || typeof a !== 'object') return null;
  if (a.type === 'seek' && typeof a.t === 'number' && isFinite(a.t)) return { type: 'seek', t: a.t };
  if (a.type === 'toggle') return { type: 'toggle' };
  if (a.type === 'reopenPreview') return { type: 'reopenPreview' };
  if (a.type === 'cycleLoop' || a.type === 'toggleMute' || a.type === 'setVol') return { type: a.type, value: a.value };
  if (a.type === 'setDoc' && a.doc && Array.isArray(a.doc.tracks) && Array.isArray(a.doc.clips)) return { type: 'setDoc', doc: a.doc };
  return null;
}
function bind() {
  if (bound) return; bound = true;
  ipcMain.handle('ntf:open', (e, p) => {
    if (!isMain(e)) return { ok: false };
    const type = (p && p.type) || 'timeline';
    if (type === 'preview') openPreview(); else openTimeline();
    return { ok: true };
  });
  ipcMain.handle('ntf:restore', (e) => {
    /* 浮窗内点“复原”：预览浮窗只复原预览，不动时间轴浮窗；时间轴浮窗按原约定全部复原 */
    if (isPv(e) && tlWin && !tlWin.isDestroyed()) {
      try { pvWin.close(); } catch (err) {}
    } else {
      closeAll();
    }
    try { if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); } } catch (err) {}
    return { ok: true };
  });
  ipcMain.handle('ntf:close', (e, p) => {
    const type = (p && p.type) || (isTl(e) ? 'timeline' : 'preview');
    if (type === 'timeline' && (isTl(e) || isMain(e))) { try { if (tlWin && !tlWin.isDestroyed()) tlWin.close(); } catch (err) {} }
    if (type === 'preview' && (isMain(e) || (pvWin && e.sender === pvWin.webContents))) { try { if (pvWin && !pvWin.isDestroyed()) pvWin.close(); } catch (err) {} }
    return { ok: true };
  });
  ipcMain.on('ntf:snapshot', (e, snap) => {
    if (!isMain(e) || !snap || typeof snap !== 'object') return;
    snap = Object.assign({}, snap, { _mainSeq: ++mainSnapSeq });
    lastSnap = snap;
    try { if (tlWin && !tlWin.isDestroyed()) tlWin.webContents.send('ntf:snapshot', snap); } catch (err) {}
    try { if (pvWin && !pvWin.isDestroyed()) pvWin.webContents.send('ntf:snapshot', snap); } catch (err) {}
  });
  ipcMain.handle('ntf:capture', async (e, rect) => {
    if (!isMain(e) || !mainWin || mainWin.isDestroyed()) return null;
    try {
      const r = rect && typeof rect === 'object' ? {
        x: Math.max(0, Math.round(Number(rect.x) || 0)),
        y: Math.max(0, Math.round(Number(rect.y) || 0)),
        width: Math.max(1, Math.round(Number(rect.width) || 1)),
        height: Math.max(1, Math.round(Number(rect.height) || 1)),
      } : undefined;
      const img = await mainWin.webContents.capturePage(r);
      const png = img.toPNG();
      const dataUrl = 'data:image/png;base64,' + png.toString('base64');
      lastFrame = dataUrl;
      try { if (pvWin && !pvWin.isDestroyed()) pvWin.webContents.send('ntf:frame', dataUrl); } catch (err) {}
      return dataUrl;
    } catch (err) { return null; }
  });
  ipcMain.on('ntf:frame', (e, dataUrl) => {
    if (!isMain(e) || typeof dataUrl !== 'string' || dataUrl.length > 2500000) return;
    lastFrame = dataUrl;
    try { if (pvWin && !pvWin.isDestroyed()) pvWin.webContents.send('ntf:frame', dataUrl); } catch (err) {}
  });
  ipcMain.on('ntf:action', (e, a) => {
    if (!isTl(e) && !isPv(e)) return;
    const clean = sanitizeAction(a); if (!clean) return;
    if (clean.type === 'setDoc' && !isTl(e)) return;
    try { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('ntf:action', clean); } catch (err) {}
  });
  ipcMain.handle('ntf:state', (e) => {
    if (!isTl(e) && !(pvWin && e.sender === pvWin.webContents)) return null;
    return { snap: lastSnap, frame: lastFrame };
  });
}
module.exports = { attach, openTimeline, openPreview, closeAll, bind };
