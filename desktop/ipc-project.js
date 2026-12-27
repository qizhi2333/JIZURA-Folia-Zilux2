/* ============================================================================
 * desktop/ipc-project.js — 项目打开/保存、最近项目读写、系统通知
 * ----------------------------------------------------------------------------
 *   jz:recent       → 最近项目列表（已清理失效路径）
 *   jz:recent-add   → 追加一条最近项目
 *   jz:notify       → 导出完成系统通知
 *   jz:open-project → 选 .json 项目 → 解析后回传对象（并记入最近）
 *   jz:save-project → 把项目 JSON 写到用户选定路径（并记入最近）
 *
 * 注：通用文件打开/保存（音频、LRC、ZIP、WAV）由 ipc-file.js 负责；此处专注「项目」语义。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ipcMain, dialog, BrowserWindow, Notification, app } = require('electron');
const recent = require('./recent');
const fileBridge = require('./ipc-file');

function register() {
  ipcMain.handle('jz:recent', async () => recent.list());

  ipcMain.handle('jz:recent-add', async (_evt, payload) => {
    const { path: p, name } = payload || {};
    return recent.add(p, name);
  });

  ipcMain.on('jz:notify', (_evt, payload) => {
    const { title, body } = payload || {};
    try {
      if (Notification.isSupported()) new Notification({ title: title || 'JIZURA', body: body || '' }).show();
    } catch (e) { /* 通知失败不影响导出 */ }
  });

  ipcMain.handle('jz:open-project', async (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    const r = await dialog.showOpenDialog(win, {
      title: '打开项目',
      properties: ['openFile'],
      filters: [{ name: 'JIZURA 项目', extensions: ['json'] }, { name: '所有文件', extensions: ['*'] }]
    });
    if (r.canceled || !r.filePaths.length) return null;
    const p = r.filePaths[0];
    try {
      const text = await fs.promises.readFile(p, 'utf8');
      const json = JSON.parse(text);
      fileBridge.rememberDir(p);
      recent.add(p, path.basename(p));
      return { path: p, name: path.basename(p), json };
    } catch (e) {
      return { error: '无法打开项目：' + ((e && e.message) || String(e)) };
    }
  });

  ipcMain.handle('jz:save-project', async (evt, payload) => {
    const { json, name } = payload || {};
    const text = typeof json === 'string' ? json : JSON.stringify(json, null, 1);
    let target;
    if (fileBridge.isSmoke()) {
      target = fileBridge.defaultPath(name || 'project.jizura.json');
      fs.mkdirSync(path.dirname(target), { recursive: true });
    } else {
      const win = BrowserWindow.fromWebContents(evt.sender);
      const r = await dialog.showSaveDialog(win, {
        title: '保存项目',
        defaultPath: fileBridge.defaultPath(name || 'project.jizura.json'),
        filters: [{ name: 'JIZURA 项目', extensions: ['json'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation']
      });
      if (r.canceled || !r.filePath) return 'declined';
      target = r.filePath;
    }
    try {
      await fs.promises.writeFile(target, text, 'utf8');
      fileBridge.rememberDir(target);
      recent.add(target, path.basename(target));
      return 'saved';
    } catch (e) { return 'declined'; }
  });

  /* 供主进程内部（如「打开最近」菜单）复用 */
  ipcMain.handle('jz:open-project-path', async (_evt, p) => {
    try {
      const text = await fs.promises.readFile(p, 'utf8');
      const json = JSON.parse(text);
      recent.add(p, path.basename(p));
      return { path: p, name: path.basename(p), json };
    } catch (e) { return { error: '无法打开：' + ((e && e.message) || String(e)) }; }
  });
}

module.exports = { register };
