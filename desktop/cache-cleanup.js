/* ============================================================================
 * desktop/cache-cleanup.js — 桌面端启动缓存清理（只清纯缓存，严格保护用户数据）
 * ----------------------------------------------------------------------------
 * 调用时机：必须在 app.whenReady() 之后、主窗口 BrowserWindow 创建之前执行，
 *           避免运行中的 Chromium 存储配额数据库 / 缓存索引与磁盘删除冲突。
 *
 * 会清理（纯缓存，可自动重建或本地重新拉取）：
 *   · userData 下的 Cache / Code Cache / GPUCache / GrShaderCache / ShaderCache /
 *     DawnGraphiteCache / DawnWebGPUCache / GPUPersistentCache
 *   · userData/Service Worker/CacheStorage（保留 Service Worker 注册信息与脚本缓存）
 *   · userData/WebStorage/<分区>/CacheStorage（内嵌 Folia / Zilux2 的 workbox-precache
 *     离线网页副本；保留各分区的 IndexedDB 与 QuotaManager 配额数据库）
 *   · session.defaultSession.clearCache()（刷新网络栈内存缓存索引）
 *   · %LOCALAPPDATA%/<JIZURA updater 缓存目录> 中非当前版本的安装包残留、孤儿
 *     package-update.yml 以及无有效 pending 包时的旧 installer.exe
 *   · asr-cache 语音识别结果缓存按上限清理（默认上限 512MB）
 *
 * 绝不触碰：
 *   · Local Storage（歌词工程自动保存 jizura.project.v1、主题、已读公告标记等）
 *   · IndexedDB（自定义背景图片库 jizura-bg 等）、Session Storage
 *   · QuotaManager / Local State / Preferences / 任意 *.json 配置与状态文件
 *   · asr-models（语音识别模型）、music-session（音乐平台登录密文）
 *   · 其他软件的 updater 缓存目录
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const USERDATA_CACHE_DIRS = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'GrShaderCache',
  'ShaderCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GPUPersistentCache',
  path.join('Service Worker', 'CacheStorage'),
];

function rmInside(dir) {
  let freed = 0, removed = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return { freed, removed }; }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    try {
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) continue;
      let size = st.isDirectory() ? dirBytes(p) : st.size;
      fs.rmSync(p, { recursive: true, force: false, maxRetries: 1, retryDelay: 30 });
      freed += size; removed++;
    } catch (_) { /* locked by a live process: skip safely */ }
  }
  return { freed, removed };
}

function dirBytes(p) {
  let total = 0;
  try {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) return 0;
    if (!st.isDirectory()) return st.size;
    for (const n of fs.readdirSync(p)) total += dirBytes(path.join(p, n));
  } catch (_) {}
  return total;
}

function parseSemverFromName(name) {
  const m = String(name || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!m) return '';
  return m[1] + '.' + m[2] + '.' + m[3];
}

function readUpdaterCacheDirName(resourcesPath) {
  if (resourcesPath) {
    try {
      const yml = fs.readFileSync(path.join(resourcesPath, 'app-update.yml'), 'utf8');
      const m = yml.match(/^\s*updaterCacheDirName:\s*['"]?([^'"\r\n]+?)['"]?\s*$/m);
      if (m && m[1]) return path.basename(m[1].trim());
    } catch (_) {}
  }
  return '';
}

/**
 * 清理 JIZURA 自身的 updater 下载缓存目录（只处理目录名含 jizura 且以 -updater 结尾的直接子目录）。
 */
function cleanUpdaterCache(opts) {
  opts = opts || {};
  const localAppData = opts.localAppData || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const currentVersion = String(opts.currentVersion || '').trim();
  const resourcesPath = opts.resourcesPath || (typeof process !== 'undefined' ? process.resourcesPath : '');
  const nowMs = opts.nowMs || Date.now();
  const minAgeMs = opts.minAgeMs != null ? opts.minAgeMs : 10 * 60 * 1000;

  const names = new Set();
  const fromYml = readUpdaterCacheDirName(resourcesPath);
  if (fromYml) names.add(fromYml);
  if (opts.appName) {
    const compact = String(opts.appName).replace(/[\\/]/g, '');
    names.add(compact + '-updater');
    names.add(compact.replace(/^@/, '') + '-updater');
  }

  let freed = 0, removedFiles = 0;
  for (const rawName of names) {
    const name = path.basename(rawName);
    const lower = name.toLowerCase();
    if (lower.indexOf('jizura') < 0 || !lower.endsWith('-updater')) continue;
    const dir = path.join(localAppData, name);
    // Guard: must be a direct child of localAppData
    if (path.dirname(path.resolve(dir)) !== path.resolve(localAppData)) continue;
    if (!fs.existsSync(dir)) continue;

    const pendingDir = path.join(dir, 'pending');
    let pendingHasCurrent = false;
    if (fs.existsSync(pendingDir)) {
      for (const ent of fs.readdirSync(pendingDir, { withFileTypes: true })) {
        const fp = path.join(pendingDir, ent.name);
        try {
          if (!ent.isFile()) continue;
          const ver = parseSemverFromName(ent.name);
          // Only touch JIZURA installer artifacts inside pending
          const isPkgFile = /\.(exe|blockmap)$/i.test(ent.name);
          if (!isPkgFile) {
            if (ent.name.toLowerCase() === 'package-update.yml') continue;
            continue;
          }
          if (currentVersion && ver === currentVersion && /\.exe$/i.test(ent.name)) {
            try { if (fs.statSync(fp).size > 1024) pendingHasCurrent = true; } catch (_) {}
            continue; // keep valid installer for current version
          }
          // Stale version installer / blockmap (or unknown version blockmap when installer absent)
          if (ver && currentVersion && ver !== currentVersion) {
            freed += fs.statSync(fp).size; fs.rmSync(fp, { force: true }); removedFiles++;
          } else if (!ver && /\.blockmap$/i.test(ent.name)) {
            // blockmap without matching installer in pending
            const base = fp.replace(/\.blockmap$/i, '');
            if (!fs.existsSync(base)) { freed += fs.statSync(fp).size; fs.rmSync(fp, { force: true }); removedFiles++; }
          }
        } catch (_) {}
      }
      // Remove orphan package-update.yml when its referenced installer no longer exists on disk
      try {
        const metaFile = path.join(pendingDir, 'package-update.yml');
        if (fs.existsSync(metaFile)) {
          const txt = fs.readFileSync(metaFile, 'utf8');
          const m = txt.match(/^\s*fileName:\s*['"]?([^'"\r\n]+?)['"]?\s*$/m) || txt.match(/^\s*path:\s*['"]?([^'"\r\n]+?)['"]?\s*$/m);
          const refFile = m ? path.basename(m[1].trim()) : '';
          if (!refFile || !fs.existsSync(path.join(pendingDir, refFile))) {
            freed += fs.statSync(metaFile).size; fs.rmSync(metaFile, { force: true }); removedFiles++;
          }
        }
      } catch (_) {}
    }

    // installer.exe at cache root is electron-updater's copied installer payload.
    // Only remove when there is no valid pending installer for the current version and it isn't actively written.
    try {
      const inst = path.join(dir, 'installer.exe');
      if (fs.existsSync(inst) && !pendingHasCurrent) {
        const st = fs.statSync(inst);
        if (nowMs - st.mtimeMs > minAgeMs) {
          freed += st.size; fs.rmSync(inst, { force: true }); removedFiles++;
        }
      }
    } catch (_) {}
  }
  return { freed, removedFiles };
}

function cleanUserDataCaches(userDataDir) {
  let freed = 0, removed = 0;
  const merge = (r) => { freed += r.freed; removed += r.removed; };

  for (const rel of USERDATA_CACHE_DIRS) {
    merge(rmInside(path.join(userDataDir, rel)));
  }

  // WebStorage partition directories: clear ONLY CacheStorage inside each numeric/origin partition.
  // Never touch IndexedDB (custom background image library lives there) or QuotaManager.
  const wsDir = path.join(userDataDir, 'WebStorage');
  try {
    for (const ent of fs.readdirSync(wsDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.isSymbolicLink()) continue;
      const cs = path.join(wsDir, ent.name, 'CacheStorage');
      if (fs.existsSync(cs)) merge(rmInside(cs));
    }
  } catch (_) {}

  return { freed, removed };
}

async function runStartupCleanup(opts) {
  opts = opts || {};
  const app = opts.app;
  const sessionMod = opts.session;
  const log = typeof opts.log === 'function' ? opts.log : function () {};
  const stats = { userDataFreed: 0, updaterFreed: 0, asrFreed: 0 };

  if (!app || typeof app.getPath !== 'function') return stats;
  let userData = '';
  try { userData = app.getPath('userData'); } catch (_) { return stats; }

  // 1. Clear userData pure caches synchronously before any BrowserWindow is created.
  try {
    const r = cleanUserDataCaches(userData);
    stats.userDataFreed = r.freed;
  } catch (e) { log('userData cache cleanup skipped: ' + (e && e.message)); }

  // 2. Refresh Electron network stack HTTP cache index (with timeout guard so startup never blocks).
  try {
    const ses = sessionMod && sessionMod.defaultSession;
    if (ses && typeof ses.clearCache === 'function') {
      await Promise.race([
        ses.clearCache(),
        new Promise(function (resolve) { setTimeout(resolve, 3000); }),
      ]);
    }
  } catch (_) {}

  // 3. Clean updater cache residues (stale installers / orphan metadata).
  try {
    const curVer = typeof app.getVersion === 'function' ? app.getVersion() : '';
    const r = cleanUpdaterCache({
      currentVersion: curVer,
      resourcesPath: process.resourcesPath,
      appName: typeof app.getName === 'function' ? app.getName() : '',
    });
    stats.updaterFreed = r.freed;
  } catch (e) { log('updater cache cleanup skipped: ' + (e && e.message)); }

  // 4. Prune ASR result cache asynchronously after startup settles (non-blocking).
  setTimeout(function () {
    try {
      const asr = opts.asr || require('./asr');
      if (asr && typeof asr.pruneCacheNow === 'function') {
        stats.asrFreed = asr.pruneCacheNow() || 0;
      }
    } catch (_) {}
  }, 3000).unref?.();

  if (stats.userDataFreed > 0 || stats.updaterFreed > 0) {
    log('startup cache cleanup freed: userData=' + Math.round(stats.userDataFreed / 1048576) + 'MB, updater=' + Math.round(stats.updaterFreed / 1048576) + 'MB');
  }
  return stats;
}

module.exports = {
  runStartupCleanup,
  cleanUserDataCaches,
  cleanUpdaterCache,
};
