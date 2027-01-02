/* ============================================================================
 * desktop/ipc-file.js — 落盘桥（层 B 核心）：系统保存对话框 + 定位写
 * ----------------------------------------------------------------------------
 * IPC 频道（契约见 ARCHITECTURE §1.4 / §3.4）：
 *   jz:pick-save   → dialog.showSaveFile → 建句柄 → {id, name, path}
 *   jz:write       → fh.write(buf, 0, len, pos)；pos += len
 *   jz:seek        → 更新 pos
 *   jz:truncate    → fh.truncate(size)；pos = size
 *   jz:close       → fh.sync() + fh.close()；记忆目录；回传绝对路径
 *   jz:abort       → fh.close() + 删除半成品；记忆目录
 *   jz:save-file   → 小文件一次性落盘（PNG ZIP / LRC / WAV / JSON）→ 'saved' | 'declined'
 *   jz:open-file   → 打开文件 → {name, bytes, type} | null
 *
 * ★ 冒烟模式（--smoke-export）：setSmokeOut(dir) 后所有保存直接写该目录、不弹对话框，
 *   使自动化能在无人值守下跑完整条落盘链（#7 要求）。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ipcMain, dialog, shell, BrowserWindow, app } = require('electron');

const sessions = new Map();     // id -> { fh, pos, path }
let seq = 0;
let lastExportDir = null;
let smokeOut = null;

/* --------------------------------------------------------------- 配置 */
function ensureSmokeOutDir(dir) {
  const insideAsar = (p) => /(?:^|[\\/])[^\\/]+\.asar([\\/]|$)/i.test(String(p || ''));
  let target = dir ? path.resolve(dir) : '';
  if (!target || insideAsar(target)) {
    try { target = path.join(app.getPath('temp'), 'jizura-smoke-out'); }
    catch (e) { target = path.join(require('node:os').tmpdir(), 'jizura-smoke-out'); }
  }
  try {
    fs.mkdirSync(target, { recursive: true });
    if (fs.statSync(target).isDirectory()) return target;
  } catch (e) { /* fall back to os temp below */ }
  const fallback = path.join(require('node:os').tmpdir(), 'jizura-smoke-out');
  fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}
function setSmokeOut(dir) {
  smokeOut = dir ? ensureSmokeOutDir(dir) : null;
}
function isSmoke() { return !!smokeOut; }
function getLastExportDir() { return lastExportDir; }
function rememberDir(p) { try { lastExportDir = path.dirname(p); } catch (e) { /* 忽略 */ } }

const MIME = {
  '.json': 'application/json', '.lrc': 'text/plain', '.txt': 'text/plain',
  '.mp4': 'video/mp4', '.wav': 'audio/wav', '.zip': 'application/zip',
  /* ★ 图片：只列 .png 会让 .jpg 落到 application/octet-stream，
     上层按 MIME 判类型时会把 JPG 当成「不是图片」直接拒掉。 */
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.jpe': 'image/jpeg', '.jfif': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
  '.avif': 'image/avif', '.heic': 'image/heic', '.heif': 'image/heif',
  '.tif': 'image/tiff', '.tiff': 'image/tiff', '.svg': 'image/svg+xml',
  /* 视频 */
  '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4',
  '.ogv': 'video/ogg', '.mkv': 'video/x-matroska',
  '.ttf': 'font/ttf', '.otf': 'font/otf'
};
function mimeOf(p) { return MIME[path.extname(p).toLowerCase()] || 'application/octet-stream'; }

/** FSA types 数组 → Electron filters。 */
function filtersFromTypes(types) {
  const out = [];
  for (const t of (types || [])) {
    const exts = [];
    for (const k of Object.keys(t.accept || {})) for (const e of (t.accept[k] || [])) exts.push(String(e).replace(/^\./, ''));
    if (exts.length) out.push({ name: t.description || 'File', extensions: exts });
  }
  if (!out.length) out.push({ name: '所有文件', extensions: ['*'] });
  return out;
}

/** "accept" 字符串（.json,audio/*）→ Electron filters。 */
/* MIME 通配 → 扩展名（Electron 的 filters 只认扩展名） */
const MIME_EXTS = {
  'image/*': ['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'webp', 'gif', 'bmp', 'avif', 'heic', 'heif', 'tif', 'tiff'],
  'video/*': ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv'],
  'audio/*': ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'],
};
function filtersFromAccept(accept) {
  const exts = [];
  for (const tok of String(accept || '').split(',')) {
    const t = tok.trim();
    if (!t) continue;
    /* ★ MIME 通配不能直接丢：丢掉后 filters 会退化成「所有文件」，
       用户看不出能选什么。这里展开成扩展名。 */
    if (t.includes('/')) {
      const k = t.toLowerCase();
      if (MIME_EXTS[k]) for (const e of MIME_EXTS[k]) if (!exts.includes(e)) exts.push(e);
      continue;
    }
    exts.push(t.replace(/^\./, ''));
  }
  if (!exts.length) return [{ name: '所有文件', extensions: ['*'] }];
  return [{ name: '支持的文件', extensions: exts }, { name: '所有文件', extensions: ['*'] }];
}

function dirUsable(dir) {
  if (!dir || typeof dir !== 'string') return false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch (e) { return false; }
}
function safeDefaultDir() {
  const candidates = [];
  if (lastExportDir) candidates.push(lastExportDir);
  for (const k of ['downloads', 'desktop', 'documents', 'videos', 'music', 'userData', 'temp']) {
    try { candidates.push(app.getPath(k)); } catch (e) { /* 忽略 */ }
  }
  try { if (process.env.USERPROFILE) candidates.push(process.env.USERPROFILE); } catch (e) {}
  candidates.push(require('node:os').tmpdir());
  for (const c of candidates) if (dirUsable(c)) return c;
  return path.parse(process.cwd()).root || 'C:\\';
}
function defaultPath(name) {
  const cleanName = String(name || 'jizura.bin').replace(/[\/:*?"<>|]+/g, '_');
  return path.join(safeDefaultDir(), cleanName);
}
async function showSaveDialogSafe(win, opts) {
  try {
    return await dialog.showSaveDialog(win, opts);
  } catch (e1) {
    const retry = Object.assign({}, opts, { defaultPath: path.join(safeDefaultDir(), path.basename(opts.defaultPath || 'jizura.mp4')) });
    try { return await dialog.showSaveDialog(win, retry); }
    catch (e2) {
      const target = path.join(safeDefaultDir(), path.basename(retry.defaultPath));
      return { canceled: false, filePath: target, fallback: true };
    }
  }
}

function toBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes instanceof ArrayBuffer) return Buffer.from(bytes);
  if (ArrayBuffer.isView(bytes)) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Buffer.from(bytes || []);
}

/* --------------------------------------------------------------- 注册 */
function register() {
  ipcMain.handle('jz:pick-save', async (evt, payload) => {
    const { suggestedName, types } = payload || {};
    let target;
    if (smokeOut) {
      smokeOut = ensureSmokeOutDir(smokeOut);
      target = path.join(smokeOut, suggestedName || 'smoke.mp4');
    } else {
      const win = BrowserWindow.fromWebContents(evt.sender);
      const r = await showSaveDialogSafe(win, {
        title: '保存文件',
        defaultPath: defaultPath(suggestedName),
        filters: filtersFromTypes(types),
        properties: ['createDirectory', 'showOverwriteConfirmation']
      });
      if (r.canceled || !r.filePath) return { id: null, name: null, path: null, canceled: true };
      target = r.filePath;
    }
    let fh;
    try { fh = await fs.promises.open(target, 'w+'); }
    catch (e) { return { id: null, name: null, path: null, error: (e && e.message) || String(e) }; }
    const id = 'fs' + (++seq);
    sessions.set(id, { fh, pos: 0, path: target });
    return { id, name: path.basename(target), path: target };
  });

  ipcMain.handle('jz:write', async (_evt, id, bytes, position) => {
    const s = sessions.get(id);
    if (!s) throw new Error('写入会话不存在：' + id);
    const buf = toBuffer(bytes);
    if (typeof position === 'number' && isFinite(position)) s.pos = position;
    const r = await s.fh.write(buf, 0, buf.length, s.pos);
    s.pos += r.bytesWritten;
    return r.bytesWritten;
  });

  ipcMain.handle('jz:seek', async (_evt, id, pos) => {
    const s = sessions.get(id);
    if (!s) throw new Error('写入会话不存在：' + id);
    s.pos = Math.max(0, pos | 0);
    return s.pos;
  });

  ipcMain.handle('jz:truncate', async (_evt, id, size) => {
    const s = sessions.get(id);
    if (!s) throw new Error('写入会话不存在：' + id);
    const n = Math.max(0, size | 0);
    await s.fh.truncate(n);
    s.pos = n;
    return n;
  });

  ipcMain.handle('jz:close', async (_evt, id) => {
    const s = sessions.get(id);
    if (!s) return { path: null };
    try { await s.fh.sync(); } catch (e) { /* 某些 FS 不支持 sync */ }
    try { await s.fh.close(); } catch (e) { /* 已关闭 */ }
    sessions.delete(id);
    rememberDir(s.path);
    try { shell.showItemInFolder(s.path); } catch (e) {}
    return { path: s.path };
  });

  ipcMain.handle('jz:abort', async (_evt, id) => {
    const s = sessions.get(id);
    if (!s) return { path: null };
    try { await s.fh.close(); } catch (e) { /* 忽略 */ }
    try { await fs.promises.unlink(s.path); } catch (e) { /* 半成品可能不存在 */ }
    sessions.delete(id);
    rememberDir(s.path);
    return { path: s.path };
  });

  ipcMain.handle('jz:save-file', async (evt, payload) => {
    const { name, bytes } = payload || {};
    let target;
    if (smokeOut) {
      fs.mkdirSync(smokeOut, { recursive: true });
      target = path.join(smokeOut, name || 'out.bin');
    } else {
      const win = BrowserWindow.fromWebContents(evt.sender);
      const r = await showSaveDialogSafe(win, {
        title: '保存文件',
        defaultPath: defaultPath(name),
        filters: filtersFromTypes([]),
        properties: ['createDirectory', 'showOverwriteConfirmation']
      });
      if (r.canceled || !r.filePath) return 'declined';
      target = r.filePath;
    }
    try {
      await fs.promises.writeFile(target, toBuffer(bytes));
      rememberDir(target);
      try { shell.showItemInFolder(target); } catch (e) {}
      return 'saved';
    } catch (e) { return 'declined'; }
  });

  ipcMain.handle('jz:open-file', async (evt, payload) => {
    const { accept } = payload || {};
    const win = BrowserWindow.fromWebContents(evt.sender);
    const r = await dialog.showOpenDialog(win, { title: '打开文件', properties: ['openFile'], filters: filtersFromAccept(accept) });
    if (r.canceled || !r.filePaths.length) return null;
    const p = r.filePaths[0];
    try {
      const data = await fs.promises.readFile(p);
      rememberDir(p);
      return { name: path.basename(p), bytes: new Uint8Array(data), type: mimeOf(p), path: p };
    } catch (e) { return null; }
  });
}

/** 关闭时清理未关闭的写入会话（避免残留半成品句柄）。 */
async function dispose() {
  for (const [id, s] of sessions) {
    try { await s.fh.close(); } catch (e) { /* 忽略 */ }
    sessions.delete(id);
  }
}

module.exports = {
  safeDefaultDir, defaultPath, register, dispose, setSmokeOut, ensureSmokeOutDir, isSmoke, rememberDir, getLastExportDir, defaultPath };
