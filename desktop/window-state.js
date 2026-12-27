/* ============================================================================
 * desktop/window-state.js — 窗口尺寸/位置/最大化记忆（userData/window-state.json）
 * ----------------------------------------------------------------------------
 * 默认 1440×900，最小 1280×760（T02 规格）。恢复时若落在已断开的显示器上则回退居中。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, screen } = require('electron');

const DEFAULT = Object.freeze({ width: 1440, height: 900, x: undefined, y: undefined, maximized: false });
const MIN = Object.freeze({ width: 1280, height: 760 });

function storeFile() { return path.join(app.getPath('userData'), 'window-state.json'); }

function read() {
  try {
    const s = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    return Object.assign({}, DEFAULT, s || {});
  } catch (e) { return Object.assign({}, DEFAULT); }
}

function write(state) {
  try {
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    fs.writeFileSync(storeFile(), JSON.stringify(state, null, 1), 'utf8');
  } catch (e) { /* 忽略 */ }
}

/** 把记忆的矩形夹到当前某个显示器的可见区域内。 */
function sanitize(state) {
  const out = Object.assign({}, DEFAULT, state);
  out.width = Math.max(MIN.width, out.width | 0);
  out.height = Math.max(MIN.height, out.height | 0);
  if (Number.isFinite(out.x) && Number.isFinite(out.y)) {
    const displays = screen.getAllDisplays();
    const visible = displays.some((d) => {
      const b = d.workArea;
      return out.x < b.x + b.width && out.x + out.width > b.x && out.y < b.y + b.height && out.y + out.height > b.y;
    });
    if (!visible) { out.x = undefined; out.y = undefined; }
  }
  return out;
}

/** 建窗时用：返回 { width, height, x, y, maximized } 供 BrowserWindow。 */
function initial() { return sanitize(read()); }

/** 绑定窗口，自动持久化尺寸/位置/最大化。 */
function track(win) {
  const persist = () => {
    try {
      const maximized = win.isMaximized();
      const bounds = maximized ? (win.__normalBounds || win.getNormalBounds()) : win.getBounds();
      write(Object.assign({}, bounds, { maximized }));
    } catch (e) { /* 窗口可能已销毁 */ }
  };
  win.on('resize', () => { try { if (!win.isMaximized()) win.__normalBounds = win.getBounds(); } catch (e) {} });
  win.on('move', () => { try { if (!win.isMaximized()) win.__normalBounds = win.getBounds(); } catch (e) {} });
  win.on('close', persist);
  return win;
}

module.exports = { DEFAULT, MIN, initial, track, storeFile };
