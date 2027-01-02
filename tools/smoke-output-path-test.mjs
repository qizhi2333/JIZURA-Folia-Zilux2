#!/usr/bin/env node
/**
 * tools/smoke-output-path-test.mjs — verify packaged smoke output never points inside app.asar.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IPC_FILE = path.join(ROOT, 'desktop', 'ipc-file.js');

function loadIpcFileWithMockElectron(mockTempDir) {
  const code = fs.readFileSync(IPC_FILE, 'utf8');
  const m = new Module(IPC_FILE, null);
  m.filename = IPC_FILE;
  m.paths = Module._nodeModulePaths(path.dirname(IPC_FILE));
  const fakeElectron = {
    ipcMain: { handle() {} },
    dialog: {},
    shell: {},
    BrowserWindow: {},
    app: { getPath: (k) => (k === 'temp' ? mockTempDir : mockTempDir) },
  };
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return fakeElectron;
    return origLoad.call(this, req, parent, isMain);
  };
  try {
    m._compile(code, IPC_FILE);
  } finally {
    Module._load = origLoad;
  }
  return m.exports;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-smoke-path-test-'));
try {
  // 1. Packaged scenario: smokeOut points inside app.asar -> must fall back to temp/jizura-smoke-out
  const fakeAsarDir = path.join(tmp, 'resources', 'app.asar', 'tools', '.smoke-out');
  const mod = loadIpcFileWithMockElectron(tmp);
  const out1 = mod.ensureSmokeOutDir(fakeAsarDir);
  assert.ok(!out1.includes('app.asar'), 'resolved smokeOut must not be inside app.asar: ' + out1);
  assert.ok(fs.existsSync(out1) && fs.statSync(out1).isDirectory(), 'fallback directory must exist on disk');
  assert.equal(path.dirname(out1), tmp, 'fallback directory should be directly under temp dir');

  // 2. setSmokeOut + isSmoke consistency
  mod.setSmokeOut(path.join(tmp, 'nested', 'custom'));
  assert.equal(mod.isSmoke(), true);
  assert.ok(fs.existsSync(path.join(tmp, 'nested', 'custom')));
  mod.setSmokeOut(fakeAsarDir);
  assert.equal(mod.isSmoke(), true);
  assert.ok(!path.join(mod.defaultPath('a.mp4')).includes('app.asar'));
  mod.setSmokeOut(null);
  assert.equal(mod.isSmoke(), false);

  // 3. Explicit safe custom dir outside asar is preserved
  const safeCustom = path.join(tmp, 'safe-out');
  assert.equal(mod.ensureSmokeOutDir(safeCustom), path.resolve(safeCustom));

  // 4. main.js static check: no direct unguarded join(ROOT, 'tools', '.smoke-out') assignment
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('function resolveSmokeOutDir('), 'main.js must use guarded resolveSmokeOutDir()');
  assert.ok(!/const SMOKE_OUT\s*=\s*path\.resolve\(argValue\('smoke-out'\)/.test(mainSrc), 'unguarded SMOKE_OUT assignment must be removed');

  console.log('SMOKE OUTPUT PATH TEST PASS (4 scenarios)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
