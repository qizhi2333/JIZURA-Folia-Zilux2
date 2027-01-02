#!/usr/bin/env node
/**
 * tools/cache-cleanup-test.mjs
 * Pure Node unit tests for desktop/cache-cleanup.js — verifies that pure caches are removed
 * while user data (Local Storage project autosave, IndexedDB image library, models, sessions)
 * and other applications' updater caches are strictly preserved.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { cleanUserDataCaches, cleanUpdaterCache, runStartupCleanup } = require(path.join(ROOT, 'desktop', 'cache-cleanup.js'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-cache-test-'));
try {
  const userData = path.join(tmp, 'userData');
  const writeFile = (rel, content = 'x') => {
    const p = path.join(userData, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
    return p;
  };

  for (const d of ['Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'ShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUPersistentCache', 'Service Worker/CacheStorage', 'WebStorage/2/CacheStorage', 'WebStorage/37/CacheStorage']) {
    writeFile(d + '/cache-entry.bin', 'cached-data');
  }

  const keepRelFiles = [
    'Local Storage/leveldb/000003.log',
    'Local Storage/leveldb/CURRENT',
    'WebStorage/2/IndexedDB/indexeddb.leveldb/000003.log',
    'IndexedDB/app_jizura_0.indexeddb.leveldb/000004.log',
    'IndexedDB/app_jizura_0.indexeddb.blob/1/00/1',
    'Session Storage/000003.log',
    'Service Worker/Database/000003.log',
    'asr-models/zh/model.onnx',
    'asr-models/zh/tokens.txt',
    'music-session/netease.json',
    'asr-model-dir.json',
    'gpu-health.json',
    'window-state.json',
    'recent.json',
    'update-config.json',
    'pending-whatsnew.json',
    'release-notes-cache.json',
    'Preferences',
    'Local State',
    'WebStorage/QuotaManager',
    'WebStorage/QuotaManager-journal',
  ];
  for (const rel of keepRelFiles) writeFile(rel, 'USER-DATA:' + rel);

  const r = cleanUserDataCaches(userData);
  assert.ok(r.removed > 0, 'should remove cache entries');

  for (const d of ['Cache', 'Code Cache', 'GPUCache', 'Service Worker/CacheStorage', 'WebStorage/2/CacheStorage', 'WebStorage/37/CacheStorage']) {
    assert.equal(fs.readdirSync(path.join(userData, d)).length, 0, `${d} must be emptied`);
  }
  for (const rel of keepRelFiles) {
    const p = path.join(userData, rel);
    assert.ok(fs.existsSync(p), `user data must NOT be deleted: ${rel}`);
    assert.equal(fs.readFileSync(p, 'utf8'), 'USER-DATA:' + rel, `user data content must be unchanged: ${rel}`);
  }

  const localAppData = path.join(tmp, 'LocalAppData');
  const jzUpdater = path.join(localAppData, '@jizuradesktop-updater');
  const otherUpdater = path.join(localAppData, 'folia-major-updater');
  for (const d of [jzUpdater, otherUpdater]) fs.mkdirSync(path.join(d, 'pending'), { recursive: true });

  fs.writeFileSync(path.join(jzUpdater, 'installer.exe'), 'OLD-INSTALLER-EXE'.repeat(100));
  fs.writeFileSync(path.join(jzUpdater, 'pending', 'JIZURA-Setup-2.2.8.exe'), 'STALE-2.2.8-INSTALLER');
  fs.writeFileSync(path.join(jzUpdater, 'pending', 'JIZURA-Setup-2.2.8.exe.blockmap'), 'STALE-BLOCKMAP');
  fs.writeFileSync(path.join(jzUpdater, 'pending', 'package-update.yml'), 'version: 2.2.8\nfileName: JIZURA-Setup-2.2.8.exe\npath: JIZURA-Setup-2.2.8.exe\n');

  fs.writeFileSync(path.join(otherUpdater, 'installer.exe'), 'OTHER-APP-INSTALLER');
  fs.writeFileSync(path.join(otherUpdater, 'pending', 'Folia-Setup-1.0.0.exe'), 'OTHER-APP-PENDING');

  const u1 = cleanUpdaterCache({ localAppData, currentVersion: '2.2.9', appName: '@jizura/desktop', resourcesPath: path.join(tmp, 'nonexistent-resources'), nowMs: Date.now() + 3600 * 1000 });
  assert.ok(u1.freed > 0);
  assert.equal(fs.existsSync(path.join(jzUpdater, 'installer.exe')), false, 'orphan installer.exe must be removed');
  assert.equal(fs.existsSync(path.join(jzUpdater, 'pending', 'JIZURA-Setup-2.2.8.exe')), false, 'stale 2.2.8 installer must be removed');
  assert.equal(fs.existsSync(path.join(jzUpdater, 'pending', 'JIZURA-Setup-2.2.8.exe.blockmap')), false, 'stale blockmap must be removed');
  assert.equal(fs.existsSync(path.join(jzUpdater, 'pending', 'package-update.yml')), false, 'orphan package-update.yml must be removed');
  assert.ok(fs.existsSync(path.join(otherUpdater, 'installer.exe')), 'other app installer.exe must NOT be touched');
  assert.ok(fs.existsSync(path.join(otherUpdater, 'pending', 'Folia-Setup-1.0.0.exe')), 'other app pending installer must NOT be touched');

  fs.mkdirSync(path.join(jzUpdater, 'pending'), { recursive: true });
  const curInst = path.join(jzUpdater, 'pending', 'JIZURA-Setup-2.2.9.exe');
  const realCurBytes = Buffer.alloc(4096, 0x5a);
  fs.writeFileSync(curInst, realCurBytes);
  fs.writeFileSync(path.join(jzUpdater, 'pending', 'package-update.yml'), 'version: 2.2.9\nfileName: JIZURA-Setup-2.2.9.exe\n');
  fs.writeFileSync(path.join(jzUpdater, 'installer.exe'), 'FRESH-COPIED-INSTALLER');

  const u2 = cleanUpdaterCache({ localAppData, currentVersion: '2.2.9', appName: '@jizura/desktop', nowMs: Date.now() + 3600 * 1000 });
  assert.equal(u2.freed, 0, 'should not delete anything when valid current installer is pending');
  assert.ok(fs.existsSync(curInst), 'current version pending installer must be preserved');
  assert.equal(fs.readFileSync(curInst).length, realCurBytes.length);
  assert.ok(fs.existsSync(path.join(jzUpdater, 'installer.exe')), 'installer.exe linked to active pending update must be preserved');

  let clearCacheCalled = false;
  const stats = await runStartupCleanup({
    app: {
      getPath: () => userData,
      getVersion: () => '2.2.9',
      getName: () => '@jizura/desktop',
    },
    session: {
      defaultSession: {
        clearCache: async () => { clearCacheCalled = true; },
      },
    },
    asr: { pruneCacheNow: () => 123 },
  });
  assert.equal(clearCacheCalled, true, 'session.defaultSession.clearCache must be called');
  assert.ok(stats && typeof stats.userDataFreed === 'number');
  assert.ok(fs.existsSync(path.join(userData, 'Local Storage/leveldb/000003.log')));
  assert.ok(fs.existsSync(path.join(userData, 'IndexedDB/app_jizura_0.indexeddb.leveldb/000004.log')));

  console.log('cache-cleanup-test: PASS');
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}
