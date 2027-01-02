/* desktop/updater.js — Git Releases / 静态仓库 热更新（electron-updater generic provider） */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, ipcMain, BrowserWindow, shell, net } = require('electron');
const {
  fetchReleaseNotes,
  DEFAULT_REPO_WEB_URL,
  DEFAULT_RELEASES_API_URL,
  DEFAULT_TOTAL_TIMEOUT_MS,
} = require('./release-notes-parser.cjs');

const RELEASE_NOTES_TTL_MS = 10 * 60 * 1000;
let releaseNotesCache = { at: 0, releases: [] };
let releaseNotesInFlight = null;

function getReleaseNotesCacheFile() {
  try { return path.join(app.getPath('userData'), 'release-notes-cache.json'); } catch (e) { return null; }
}

async function loadDiskReleaseNotesCache() {
  const file = getReleaseNotesCacheFile();
  if (!file) return null;
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && Array.isArray(parsed.releases) && parsed.releases.length) {
      return { at: Number(parsed.at) || 0, releases: parsed.releases };
    }
  } catch (e) {}
  return null;
}

async function saveDiskReleaseNotesCache(releases, at) {
  const file = getReleaseNotesCacheFile();
  if (!file) return;
  try {
    fs.writeFileSync(file, JSON.stringify({ at: at || Date.now(), releases }, null, 2), 'utf8');
  } catch (e) {}
}

function createNetFetchText() {
  return async function (url, reqOpts) {
    const opts = reqOpts || {};
    const headers = opts.headers || { 'User-Agent': 'JIZURA-Desktop', 'Accept': '*/*' };
    const budget = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TOTAL_TIMEOUT_MS;
    let timer = null;
    const controller = new AbortController();
    if (opts.signal) {
      if (opts.signal.aborted) controller.abort();
      else if (typeof opts.signal.addEventListener === 'function') {
        opts.signal.addEventListener('abort', function () { controller.abort(); }, { once: true });
      }
    }
    timer = setTimeout(function () { controller.abort(); }, Math.max(500, budget));
    try {
      const resp = await net.fetch(url, { headers, signal: controller.signal, redirect: 'follow' });
      if (!resp || !resp.ok) return { status: resp ? resp.status : 0, text: '' };
      return { status: resp.status, text: await resp.text() };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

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
  ipcMain.handle('updater:release-notes-list', async (_e, payload) => {
    const req = payload && typeof payload === 'object' ? payload : {};
    const forceRefresh = req.forceRefresh === true;
    // 默认绝不调用 GitHub REST API（规避匿名 60 次/小时限额导致的 403）；
    // 仅显式请求或环境变量开启时才允许在非 API 端点失败后用带 Accept 的 API 请求兜底。
    const allowApiFallback = req.allowApiFallback === true || process.env.JIZURA_RELEASE_NOTES_API_FALLBACK === '1';

    // 内存缓存命中（10 分钟 TTL）且非强制刷新时直接返回
    if (!forceRefresh && Array.isArray(releaseNotesCache.releases) && releaseNotesCache.releases.length &&
        Date.now() - releaseNotesCache.at < RELEASE_NOTES_TTL_MS) {
      return { ok: true, releases: releaseNotesCache.releases };
    }

    // 磁盘缓存新鲜（10 分钟内）时写入内存后直接返回，跨进程重启也避免重复请求
    if (!forceRefresh && (!Array.isArray(releaseNotesCache.releases) || !releaseNotesCache.releases.length)) {
      const disk = await loadDiskReleaseNotesCache();
      if (disk && disk.releases.length && Date.now() - disk.at < RELEASE_NOTES_TTL_MS) {
        releaseNotesCache = { at: disk.at, releases: disk.releases };
        return { ok: true, releases: releaseNotesCache.releases };
      }
    }

    if (releaseNotesInFlight && !forceRefresh) return releaseNotesInFlight;
    releaseNotesInFlight = (async function () {
      try {
        return await fetchReleaseNotes({
          fetchText: createNetFetchText(),
          cache: releaseNotesCache,
          now: function () { return Date.now(); },
          repoWebUrl: DEFAULT_REPO_WEB_URL,
          cacheTtlMs: forceRefresh ? 0 : RELEASE_NOTES_TTL_MS,
          totalTimeoutMs: DEFAULT_TOTAL_TIMEOUT_MS,
          loadDiskCache: loadDiskReleaseNotesCache,
          saveDiskCache: saveDiskReleaseNotesCache,
          allowApiFallback,
          apiUrl: DEFAULT_RELEASES_API_URL,
        });
      } catch (e) {
        return { ok: false, releases: [] };
      } finally {
        releaseNotesInFlight = null;
      }
    })();
    return releaseNotesInFlight;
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
