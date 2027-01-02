#!/usr/bin/env node
/**
 * tools/runtime-deps-packaging-test.mjs
 * Pure Node regression test for runtime npm packages staging into app.asar (Issue #32).
 * Never runs full NSIS packaging; verifies staging logic and required post-pack gates.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mod = await import(pathToFileURL(path.join(ROOT, 'scripts', 'build-desktop.mjs')).href);

const results = [];
function test(name, fn) {
  try { fn(); results.push(true); console.log('  PASS  ' + name); }
  catch (e) { results.push(false); console.error('  FAIL  ' + name + ' -> ' + (e && e.message)); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-rt-deps-test-'));
try {
  // 1. electron-builder.yml must include explicit mapping for staged runtime node_modules
  test('electron-builder.yml maps staged runtime node_modules into app.asar node_modules', () => {
    const yml = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8');
    assert.ok(yml.includes('from: .pkg-runtime/node_modules'), 'files list missing staged .pkg-runtime/node_modules mapping');
    assert.ok(/to:\s*node_modules/.test(yml), 'staged runtime mapping must target app.asar node_modules');
  });

  // 2. .gitignore must ignore staging directory
  test('.gitignore ignores desktop/.pkg-runtime/', () => {
    const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    assert.ok(gi.split(/\r?\n/).some((l) => l.trim() === 'desktop/.pkg-runtime/' || l.trim() === '.pkg-runtime/'), '.gitignore missing .pkg-runtime ignore');
  });

  // 3. Closure collection resolves electron-updater and all transitive dependencies from root or desktop
  test('collectRuntimeDependencyClosure collects electron-updater + transitive closure without missing packages', () => {
    const closure = mod.collectRuntimeDependencyClosure(['electron-updater']);
    const names = closure.map((c) => c.name);
    for (const req of ['electron-updater', 'builder-util-runtime', 'fs-extra', 'js-yaml', 'semver', 'lazy-val', 'tiny-typed-emitter']) {
      assert.ok(names.includes(req), `closure missing expected dependency ${req}`);
    }
    // Assert every declared production dependency is present in the closure
    const nameSet = new Set(names);
    for (const item of closure) {
      const pj = JSON.parse(fs.readFileSync(path.join(item.dir, 'package.json'), 'utf8'));
      for (const dep of Object.keys(pj.dependencies || {})) {
        assert.ok(nameSet.has(dep), `transitive dependency ${dep} of ${item.name} missing from closure`);
      }
    }
    console.log('    -> closure contains ' + names.length + ' packages: ' + names.slice(0, 6).join(', ') + '...');
  });

  // 4. Static check: build-desktop.mjs runs post-pack real Electron require gate on app.asar
  test('build-desktop.mjs enforces post-pack real Electron require(electron-updater) gate', () => {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', 'build-desktop.mjs'), 'utf8');
    assert.ok(src.includes('verifyElectronUpdaterInAsar'), 'missing verifyElectronUpdaterInAsar function');
    assert.ok(src.includes("require('electron-updater')") || src.includes("req('electron-updater')"), 'must call require("electron-updater") inside Electron');
    assert.ok(src.includes('ELECTRON_UPDATER_ASAR_LOAD_OK'), 'must check load marker from Electron');
    assert.ok(/stageRuntimeNodeModules\(/.test(src), 'stageAll must call stageRuntimeNodeModules');
  });

  // 5. Desktop updater.js actually requires electron-updater (guaranteeing gate covers a real runtime need)
  test('desktop/updater.js depends on electron-updater at runtime', () => {
    const src = fs.readFileSync(path.join(ROOT, 'desktop', 'updater.js'), 'utf8');
    assert.ok(src.includes("require('electron-updater')"), 'desktop/updater.js no longer requires electron-updater?');
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r).length;
if (failed) { console.error(`RUNTIME DEPS PACKAGING TEST FAIL: ${failed} failed`); process.exit(1); }
console.log(`RUNTIME DEPS PACKAGING TEST PASS (${results.length}/${results.length})`);
