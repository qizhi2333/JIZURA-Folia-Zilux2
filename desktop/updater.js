/* desktop/updater.js — Git Releases / 静态仓库 热更新（electron-updater generic provider） */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, ipcMain, BrowserWindow, shell, net } = require('electron');

let cfgFile = null;
function getCfgFile() {
  if (!cfgFile) cfgFile = path.join(app.getPath('userData'), 'update-config.json');
  return cfgFile;
}
function defaultFeedUrl() {
  // 默认占位：用户可在界面填写 GitHub Releases 仓库（owner/repo）或自建静态服务器的 update/ 目录
  return process.env.JIZURA_UPDATE_FEED || 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/latest/download';
}
function readConfig() {
  try { const j = JSON.parse(fs.readFileSync(getCfgFile(), 'utf8')); return { feedUrl: j.feedUrl || defaultFeedUrl(), autoCheck: j.autoCheck !== false }; }
  catch (e) { return { feedUrl: defaultFeedUrl(), autoCheck: true }; }
}
function saveConfig(c) {
  const next = { feedUrl: String(c.feedUrl || defaultFeedUrl()).trim(), autoCheck: !!c.autoCheck };
  try { fs.writeFileSync(getCfgFile(), JSON.stringify(next, null, 2), 'utf8'); } catch (e) {}
  return next;
}

let autoUpdater = null, initialized = false, bound = false, mainWinRef = null;
function currentAppVersion() {
  if (app.isPackaged) return app.getVersion();
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || app.getVersion(); } catch (e) { return app.getVersion(); }
}
let state = { status: 'idle', percent: 0, version: '', currentVersion: currentAppVersion(), message: '', error: '', updateInfo: null };

function flagPath() { return path.join(app.getPath('userData'), 'pending-whatsnew.json'); }
function writeUpdateFlag(ver) {
  try { fs.writeFileSync(flagPath(), JSON.stringify({ version: ver, prev: currentAppVersion(), at: Date.now() }), 'utf8'); } catch (e) {}
}
function consumeUpdateFlag() {
  try {
    if (!fs.existsSync(flagPath())) return null;
    const j = JSON.parse(fs.readFileSync(flagPath(), 'utf8'));
    return { version: String(j && j.version || ''), prev: String(j && j.prev || '') };
  } catch (e) { return null; }
}
function clearUpdateFlag() { try { fs.unlinkSync(flagPath()); } catch (e) {} }

function sendStatus() {
  state.currentVersion = currentAppVersion();
  const win = mainWinRef || BrowserWindow.getAllWindows()[0];
  try { if (win && !win.isDestroyed()) win.webContents.send('updater:status', state); } catch (e) {}
}

function initAutoUpdater() {
  if (initialized) return autoUpdater;
  initialized = true;
  try {
    const { autoUpdater: au } = require('electron-updater');
    autoUpdater = au;
    au.autoDownload = false;
    au.autoInstallOnAppQuit = true;
    au.logger = null;
    if (!app.isPackaged) au.forceDevUpdateConfig = false;

    au.on('checking-for-update', () => { state.status = 'checking'; state.error = ''; sendStatus(); });
    au.on('update-available', (info) => { state.status = 'available'; state.version = info.version || ''; state.updateInfo = info; state.percent = 0; sendStatus(); });
    au.on('update-not-available', () => { state.status = 'latest'; state.message = '当前已是最新版本'; sendStatus(); });
    au.on('download-progress', (p) => { state.status = 'downloading'; state.percent = Math.round((p.percent || 0) * 10) / 10; state.message = `${Math.round(p.bytesPerSecond / 1024)} KB/s`; sendStatus(); });
    au.on('update-downloaded', (info) => { state.status = 'downloaded'; state.version = info.version || state.version; state.percent = 100; sendStatus(); });
    au.on('error', (err) => { state.status = 'error'; state.error = (err && err.message) ? String(err.message) : String(err); sendStatus(); });

    applyFeed(readConfig().feedUrl);
  } catch (e) {
    state.status = 'error'; state.error = '热更新组件加载失败：' + String(e && e.message || e); sendStatus();
  }
  return autoUpdater;
}

function applyFeed(feedUrl) {
  const f = String(feedUrl || '').trim();
  if (!autoUpdater || !f) return;
  try {
    if (/github\.com\//i.test(f) && !/\/releases\/(latest|download)\//i.test(f)) {
      const m = f.match(/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
      if (m) { autoUpdater.setFeedURL({ provider: 'github', owner: m[1], repo: m[2] }); return; }
    }
    let url = f;
    if (/github\.com\/[^/]+\/[^/]+\/releases\/latest\/?$/i.test(url)) url = url.replace(/\/$/, '') + '/download';
    autoUpdater.setFeedURL({ provider: 'generic', url });
  } catch (e) { state.error = String(e && e.message || e); }
}

function bindIpc() {
  if (bound) return; bound = true;
  ipcMain.handle('updater:status', async () => { initAutoUpdater(); state.currentVersion = currentAppVersion(); return { state, config: readConfig(), isPackaged: app.isPackaged, updatedFromInstall: (function () { var f = consumeUpdateFlag(); return f ? f.version : ''; })(), prevVersionBeforeUpdate: (function () { var f = consumeUpdateFlag(); return f ? f.prev : ''; })() }; });
  ipcMain.handle('updater:ack-whatsnew', async () => { clearUpdateFlag(); return { ok: true }; });
  ipcMain.handle('updater:config', async (_e, patch) => {
    const cur = readConfig();
    const next = saveConfig(Object.assign({}, cur, patch || {}));
    initAutoUpdater();
    applyFeed(next.feedUrl);
    return next;
  });
  ipcMain.handle('updater:check', async () => {
    const au = initAutoUpdater();
    if (!au || !app.isPackaged) return { ok: false, error: '开发模式下不执行整包热更新（安装正式版后可自动更新）。' };
    applyFeed(readConfig().feedUrl);
    try { await au.checkForUpdates(); return { ok: true }; } catch (e) { state.status = 'error'; state.error = String(e && e.message || e); sendStatus(); return { ok: false, error: state.error }; }
  });
  ipcMain.handle('updater:download', async () => {
    if (!autoUpdater || !app.isPackaged) return { ok: false, error: '请先检查更新（需正式安装版）' };
    try { await autoUpdater.downloadUpdate(); return { ok: true }; } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });
  ipcMain.handle('updater:install', async () => {
    if (!autoUpdater || !app.isPackaged) return { ok: false, error: '非安装版无法自动安装' };
    writeUpdateFlag(state.version || '');
    setImmediate(() => { try { autoUpdater.quitAndInstall(false, true); } catch (e) {} });
    return { ok: true };
  });
  ipcMain.handle('updater:open-releases', async () => {
    const f = readConfig().feedUrl;
    const m = f.match(/(https?:\/\/github\.com\/[^/]+\/[^/]+)/i);
    if (m) await shell.openExternal(m[1] + '/releases');
    else await shell.openExternal(f);
    return { ok: true };
  });
  ipcMain.handle('updater:release-notes-list', async () => {
    try {
      const resp = await net.fetch('https://api.github.com/repos/qizhi2333/JIZURA-Folia-Zilux2/releases?per_page=30', {
        headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'JIZURA-Desktop' }
      });
      if (!resp || !resp.ok) return { ok: false, releases: [] };
      const arr = await resp.json();
      if (!Array.isArray(arr)) return { ok: false, releases: [] };
      return {
        ok: true,
        releases: arr.filter(function (r) { return r && r.tag_name && !r.draft && !r.prerelease; }).map(function (r) {
          return { tag: String(r.tag_name).replace(/^v/i, ''), name: String(r.name || r.tag_name), body: String(r.body || ''), url: String(r.html_url || '') };
        })
      };
    } catch (e) {
      return { ok: false, releases: [] };
    }
  });
}

function attach(win) {
  mainWinRef = win || mainWinRef;
  bindIpc();
  if (!readConfig().autoCheck || !app.isPackaged) return;
  setTimeout(() => {
    const au = initAutoUpdater();
    if (!au) return;
    applyFeed(readConfig().feedUrl);
    try { au.checkForUpdates().catch(() => {}); } catch (e) {}
  }, 12000);
}

module.exports = { attach, readConfig, saveConfig };
