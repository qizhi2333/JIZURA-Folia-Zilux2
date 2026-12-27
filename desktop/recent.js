/* ============================================================================
 * desktop/recent.js — 最近项目（userData/recent.json，最多 10 条，含失效清理）
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const MAX = 10;

function storeFile() { return path.join(app.getPath('userData'), 'recent.json'); }

function readRaw() {
  try {
    const j = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    return Array.isArray(j) ? j.filter((r) => r && typeof r.path === 'string') : [];
  } catch (e) { return []; }
}

function writeRaw(list) {
  try {
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    fs.writeFileSync(storeFile(), JSON.stringify(list, null, 1), 'utf8');
  } catch (e) { /* 落盘失败不影响主流程 */ }
}

/** 返回仍存在的最近项目（顺带清理失效路径）。 */
function list() {
  const raw = readRaw();
  const alive = raw.filter((r) => { try { return fs.existsSync(r.path); } catch (e) { return false; } });
  if (alive.length !== raw.length) writeRaw(alive);
  return alive.slice(0, MAX);
}

/** 追加/前移一条最近项目。 */
function add(p, name) {
  if (!p) return list();
  const raw = readRaw().filter((r) => r.path !== p);
  raw.unshift({ name: name || path.basename(p), path: p, at: Date.now() });
  writeRaw(raw.slice(0, MAX));
  return list();
}

function clear() { writeRaw([]); return []; }

module.exports = { list, add, clear, MAX, storeFile };
