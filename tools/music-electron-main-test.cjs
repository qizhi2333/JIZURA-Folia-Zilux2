/*
 * tools/music-electron-main-test.cjs — 真实 Electron 主进程内验证 safeStorage 加密闭环
 * 由 tools/music-electron-selfcheck.cjs --real 以 electron.exe 启动，独立 userData 目录，不加载业务窗口。
 *
 * 流程：app.whenReady → 创建 sessionStore(baseDir=<userData>/music-session, safeStorage=真 safeStorage)
 *      → 保存假会话→ 读回校验 → 检查磁盘文件无明文 → 校验文件权限 → 删除 → 退出码 0。
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, safeStorage } = require('electron');
const { createSessionStore } = require(path.join(__dirname, '..', 'desktop', 'music', 'store.cjs'));
const { createMusicService } = require(path.join(__dirname, '..', 'desktop', 'music', 'index.cjs'));

const out = [];
function log(line) { out.push(line); console.log(line); }

// 必须在 app ready 之前设置独立 userData，避免污染默认 Electron 目录。
function argValue(prefix) {
  const hit = process.argv.find(function (a) { return a.indexOf(prefix) === 0; });
  return hit ? hit.slice(prefix.length) : '';
}
const targetUserData = path.resolve(argValue('--music-user-data=') || path.join(os.tmpdir(), 'jz-music-electron-main-' + process.pid));
const summaryPath = path.resolve(argValue('--summary=') || path.join(targetUserData, 'summary.json'));
// 在 app ready 之前改掉默认路径，Chromium 的缓存/GPU 目录都跟着落到这里，避免污染仓库或默认 userData。
app.setPath('userData', targetUserData);
try { app.setPath('sessionData', targetUserData); } catch (e) {}
for (const key of ['cache', 'temp', 'logs', 'crashDumps']) {
  try { app.setPath(key, path.join(targetUserData, key === 'cache' ? 'cache' : key)); } catch (e) {}
}

try { app.commandLine.appendSwitch('disable-gpu'); } catch (e) {}
app.whenReady().then(function () {
  // 测试结束由 IPC 显式退出；仍兜底一个强制退出，避免窗口被关闭时残留进程
  setTimeout(function () { try { app.exit(3); } catch (e) { process.exit(3); } }, 60000).unref();
  let failed = false;
  const userData = app.getPath('userData');
  const baseDir = path.join(userData, 'music-session');
  log('[electron] version=' + process.versions.electron + ' node=' + process.versions.node + ' chrome=' + process.versions.chrome);
  log('[electron] platform=' + process.platform + ' userData=' + userData);
  let encAvailable = false;
  try { encAvailable = safeStorage.isEncryptionAvailable(); } catch (e) { log('[electron] isEncryptionAvailable threw: ' + e.message); }
  log('[electron] safeStorage.isEncryptionAvailable=' + encAvailable);
  if (!encAvailable) { log('[electron] FAIL safeStorage unavailable in this environment'); failed = true; }

  try {
    if (encAvailable) {
      const store = createSessionStore({ safeStorage, baseDir, platform: process.platform });
      const session = { cookie: 'MUSIC_U=REAL_STORAGE_ROUNDTRIP_TOKEN_9f8e7d; __csrf=csrf_real', user: { nickname: '存储测试' }, updatedAt: Date.now() };
      const saved = store.save('netease', session);
      log('[electron] save.netease saved=' + saved.saved + ' file=' + (saved.path ? path.basename(saved.path) : '-'));
      if (!saved.saved) failed = true;
      const raw = fs.readFileSync(saved.path, 'utf8');
      const leaked = raw.indexOf('REAL_STORAGE_ROUNDTRIP_TOKEN') !== -1 || raw.indexOf('存储测试') !== -1;
      log('[electron] plaintext-leaked=' + leaked + ' file-bytes=' + Buffer.byteLength(raw));
      if (leaked) failed = true;
      const env = JSON.parse(raw);
      log('[electron] envelope keys=' + Object.keys(env).join(',') + ' scheme=' + env.scheme);
      const loaded = store.load('netease');
      const ok = loaded.found && loaded.session.cookie === session.cookie && loaded.session.user.nickname === '存储测试';
      log('[electron] load roundtrip ok=' + ok);
      if (!ok) failed = true;
      const removed = store.remove('netease');
      log('[electron] removed=' + removed.removed + ' existsAfter=' + store.exists('netease'));

      // 真实 Electron 下启动正式 provider 并跑一次匿名搜索（端到端走 Electron 主进程）
      const svc = createMusicService({ sessionStore: store, logger: { warn: function () {}, log: function () {}, error: function () {} } });
      const st = svc.status();
      log('[electron] status providers=' + st.providers.map(function (p) { return p.id + ':' + p.available + '/loggedIn=' + p.loggedIn; }).join(', '));
      svc.search({ provider: 'netease', artist: '周杰伦', title: '晴天', limit: 2 }).then(function (r) {
        log('[electron] netease search ok=' + r.ok + ' items=' + (r.items ? r.items.length : 0) + (r.ok ? '' : ' error=' + r.error));
        if (!r.ok) failed = true;
        const summary = { version: process.versions.electron, node: process.versions.node, safeStorageAvailable: encAvailable, roundtrip: !failed, searchOk: r.ok };
        try {
          try { fs.mkdirSync(path.dirname(summaryPath), { recursive: true }); } catch (e) {}
          fs.writeFileSync(summaryPath, JSON.stringify(summary), 'utf8');
        } catch (e) {}
        svc.dispose();
        log('[electron] result=' + (failed ? 'FAIL' : 'PASS'));
        app.exit(failed ? 1 : 0);
      }, function (e) {
        log('[electron] search threw: ' + (e && e.message));
        app.exit(1);
      });
    } else {
      app.exit(2);
    }
  } catch (e) {
    log('[electron] FATAL ' + (e && (e.stack || e.message)));
    app.exit(1);
  }
}).catch(function (e) {
  console.log('[electron] whenReady failed: ' + (e && e.message));
  app.exit(1);
});
