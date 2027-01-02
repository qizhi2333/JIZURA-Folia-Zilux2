#!/usr/bin/env node
/**
 * scripts/build-desktop.mjs
 * ---------------------------------------------------------------------------
 * Deterministic Windows desktop packaging entry point.
 *
 *   1. Runs buildCore({ write: true }) so core/engine.js & legacy-ui.js exist.
 *   2. Stages core/ into desktop/core (excluding pre-v013 backups, source maps,
 *      model files) and dereferenced kugoumusicapi (+ runtime dependency closure)
 *      into .pkg-stage/music-vendor/ so extraResources copies real files only.
 *   3. Runs electron-builder with the tracked root electron-builder.yml and
 *      --projectDir desktop (produces app.asar with root main.js, core/*, etc.).
 *   4. Verifies zero model weights in staged dirs, built trees, app.asar headers
 *      and NSIS archives: no *.onnx or *tokens.txt anywhere; resources/asr may
 *      contain only jizura-asr.exe and ffmpeg.exe.
 *
 * Usage:
 *   node scripts/build-desktop.mjs                 # full NSIS installer
 *   node scripts/build-desktop.mjs -- --dir        # unpacked directory only
 *   node scripts/build-desktop.mjs --keep-stage    # keep staged dirs after pack
 *   node scripts/build-desktop.mjs --verify-only   # run checks on existing dist/
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, readSync, realpathSync, rmSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { buildCore } from '../tools/build-core.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DESKTOP = resolve(ROOT, 'desktop');
const CORE_SRC = resolve(ROOT, 'core');
const CORE_STAGE = resolve(DESKTOP, 'core');
const PKG_STAGE = resolve(ROOT, '.pkg-stage');
const RUNTIME_STAGE = resolve(DESKTOP, '.pkg-runtime');
const RUNTIME_STAGE_NM = resolve(RUNTIME_STAGE, 'node_modules');
const KUGOU_DEPS_STAGE = resolve(PKG_STAGE, 'kugou-deps');
const DIST = resolve(ROOT, 'dist');
const CONFIG_PATH = resolve(ROOT, 'electron-builder.yml');

const ALLOWED_ASR_FILES = new Set(['jizura-asr.exe', 'ffmpeg.exe']);
const REQUIRED_ASR_FILES = ['jizura-asr.exe', 'ffmpeg.exe'];
const KEEP_STAGE = process.argv.includes('--keep-stage');
const VERIFY_ONLY = process.argv.includes('--verify-only');

const requireFromRoot = createRequire(import.meta.url);

function isForbiddenModelFile(name) {
  const lower = String(name).toLowerCase();
  return lower.endsWith('.onnx') || lower === 'tokens.txt' || lower.endsWith('-tokens.txt');
}

export function assertNoForbiddenModels(dir) {
  if (!existsSync(dir)) return;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    if (!lstatSync(cur).isDirectory()) continue;
    for (const ent of readdirSync(cur, { withFileTypes: true })) {
      const p = join(cur, ent.name);
      if (isForbiddenModelFile(ent.name)) {
        throw new Error(`Forbidden model file in staged tree: ${relative(ROOT, p)}`);
      }
      if (ent.isDirectory()) stack.push(p);
    }
  }
}

function realpathOrSelf(p) {
  try { return realpathSync(p); } catch { return p; }
}

/**
 * Recursively copy src -> dest dereferencing symlinks/junctions, so the staged
 * tree contains plain files/directories only (never Windows junctions/symlinks).
 */
function copyDereferenced(src, dest) {
  const realSrc = realpathOrSelf(src);
  if (!existsSync(realSrc)) throw new Error(`Stage source missing: ${relative(ROOT, src)}`);
  if (lstatSync(realSrc).isDirectory()) {
    mkdirSync(dest, { recursive: true });
    const entries = readdirSync(realSrc, { withFileTypes: true })
      .map((e) => e.name)
      .filter((n) => n !== '.git' && n !== '__MACOSX' && !n.startsWith('._'))
      .sort();
    for (const name of entries) {
      copyDereferenced(join(realSrc, name), join(dest, name));
    }
  } else {
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(realSrc, dest, { force: true });
  }
}

/**
 * Locate a package directory by walking node_modules upward from fromDir
 * (works even for packages whose "exports" map hides ./package.json).
 */
function resolvePackageDir(pkgName, fromDirs) {
  for (const startDir of fromDirs) {
    let cur = realpathOrSelf(startDir);
    for (let i = 0; i < 12; i++) {
      const candidate = join(cur, 'node_modules', ...pkgName.split('/'));
      if (existsSync(join(candidate, 'package.json'))) return realpathOrSelf(candidate);
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    // Also check nested node_modules of kugou if it came from npm install
    try {
      const req = createRequire(join(realpathOrSelf(startDir), 'noop.js'));
      const resolved = req.resolve(pkgName);
      let dir = dirname(resolved);
      while (dir !== dirname(dir)) {
        if (existsSync(join(dir, 'package.json'))) {
          const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
          if (pj.name === pkgName) return realpathOrSelf(dir);
        }
        dir = dirname(dir);
      }
    } catch { /* try next anchor */ }
  }
  throw new Error(`Cannot resolve package "${pkgName}" from ${fromDirs.map((d) => relative(ROOT, d)).join(', ')}`);
}

function collectKugouDependencies(vendorSrc) {
  const pkgJson = JSON.parse(readFileSync(join(vendorSrc, 'package.json'), 'utf8'));
  const rootDirs = [vendorSrc, ROOT, DESKTOP, resolve(ROOT, 'node_modules')];
  // Also consider a locally installed node_modules/kugoumusicapi for nested deps (e.g. express@4)
  const localKugou = resolve(ROOT, 'node_modules', 'kugoumusicapi');
  const kugouSearchDirs = [vendorSrc];
  if (existsSync(localKugou)) kugouSearchDirs.push(realpathOrSelf(localKugou));

  const visited = new Map();
  const queue = Object.keys(pkgJson.dependencies || {}).map((name) => ({
    name,
    searchDirs: [...kugouSearchDirs, ...rootDirs],
  }));
  while (queue.length) {
    const { name, searchDirs } = queue.shift();
    let dir;
    try {
      dir = resolvePackageDir(name, searchDirs);
    } catch (err) {
      throw new Error(`Missing runtime dependency "${name}" for kugoumusicapi: ${err.message}`);
    }
    if (visited.has(name)) continue;
    visited.set(name, { name, dir });
    const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    for (const sub of Object.keys(pj.dependencies || {})) {
      queue.push({ name: sub, searchDirs: [dir, ...searchDirs] });
    }
  }
  return [...visited.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function stageKugouVendor() {
  const vendorSrc = resolve(ROOT, 'vendor', 'kugoumusicapi');
  if (!existsSync(join(vendorSrc, 'package.json'))) {
    throw new Error('vendor/kugoumusicapi/package.json is missing (tracked vendor copy required)');
  }
  const deps = collectKugouDependencies(vendorSrc);
  // extraResources maps:
  //   vendor/kugoumusicapi        -> resources/music-vendor/kugoumusicapi
  //   .pkg-stage/kugou-deps      -> resources/music-vendor/kugoumusicapi/node_modules
  // Staging deps under .pkg-stage/kugou-deps/<pkg> avoids electron-builder's
  // extraResources rule that skips a top-level directory named "node_modules"
  // directly under `from`. All copies are dereferenced (plain files, no symlinks).
  for (const dep of deps) {
    copyDereferenced(dep.dir, join(KUGOU_DEPS_STAGE, ...dep.name.split('/')));
  }
  console.log(`▸ staged ${deps.length} runtime dependencies for kugoumusicapi into .pkg-stage/kugou-deps/`);

  // Pre-pack smoke check: simulate the final installed layout
  //   <tmp>/resources/music-vendor/{kugoumusicapi, @neteasecloudmusicapienhanced, @yakult-green-tea}
  // and require('kugoumusicapi') via NODE_PATH just like desktop/music.js does.
  const tmpRoot = join(tmpdir(), `jz-kugou-stage-verify-${process.pid}-${Date.now()}`);
  try {
    const targetMv = join(tmpRoot, 'resources', 'music-vendor');
    mkdirSync(targetMv, { recursive: true });
    copyDereferenced(vendorSrc, join(targetMv, 'kugoumusicapi'));
    copyDereferenced(KUGOU_DEPS_STAGE, join(targetMv, 'kugoumusicapi', 'node_modules'));
    const probe = spawnSync(process.execPath, [
      '-e',
      "const path=require('node:path'),Module=require('node:module');" +
      "process.env.NODE_PATH=path.resolve(process.argv[1]);Module._initPaths();" +
      "const api=require('kugoumusicapi');if(typeof api.search!=='function')process.exit(2);" +
      "console.log('kugoumusicapi load OK ('+Object.keys(api).length+' exports)');",
      targetMv,
    ], {
      cwd: tmpRoot,
      encoding: 'utf8',
      env: (() => { const e = { ...process.env }; delete e.NODE_PATH; return e; })(),
      windowsHide: true,
    });
    if (probe.status !== 0) {
      throw new Error(`staged kugoumusicapi failed to load with its staged node_modules: ${probe.stderr || probe.stdout}`);
    }
    console.log('▸ staged kugoumusicapi load check:', String(probe.stdout || '').trim());
  } finally {
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}


/**
 * Resolve package directory walking up node_modules from fromDir (dereferences symlinks).
 */
export function resolveRuntimePackageDir(pkgName, fromDir) {
  let cur = resolve(fromDir);
  const searchDirs = [cur];
  // Also try workspace root node_modules explicitly
  searchDirs.push(ROOT);
  for (const start of searchDirs) {
    let d = start;
    while (true) {
      const candidate = join(d, 'node_modules', ...pkgName.split('/'));
      if (existsSync(join(candidate, 'package.json'))) return realpathOrSelf(candidate);
      const parent = dirname(d);
      if (parent === d) break;
      d = parent;
    }
  }
  return null;
}

export function collectRuntimeDependencyClosure(topNames, fromDir = DESKTOP) {
  const result = new Map();
  const queue = topNames.map((name) => ({ name, from: fromDir }));
  while (queue.length) {
    const { name, from } = queue.shift();
    if (result.has(name)) continue;
    const dir = resolveRuntimePackageDir(name, from);
    if (!dir) throw new Error(`Required runtime package "${name}" not found (from ${from})`);
    const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    result.set(name, { name, version: pj.version, dir });
    for (const dep of Object.keys(pj.dependencies || {})) {
      queue.push({ name: dep, from: dir });
    }
  }
  return [...result.values()];
}

/**
 * Stage hoisted runtime dependencies (npm workspaces hoists electron-updater to repo root node_modules,
 * which electron-builder misses when --projectDir is desktop/).
 * Layout follows standard Node resolution: hoist compatible versions to root stage node_modules,
 * nest conflicting versions inside the depending package's own node_modules.
 */
export function stageRuntimeNodeModules(topNames = ['electron-updater'], fromDir = DESKTOP) {
  if (existsSync(RUNTIME_STAGE)) rmSync(RUNTIME_STAGE, { recursive: true, force: true });
  mkdirSync(RUNTIME_STAGE_NM, { recursive: true });

  function copyPkg(srcDir, destDir) {
    mkdirSync(destDir, { recursive: true });
    for (const ent of readdirSync(srcDir, { withFileTypes: true }).map((e) => e.name)) {
      if (ent === 'node_modules' || ent === '.git' || ent === '.bin') continue;
      const s = join(srcDir, ent);
      const d = join(destDir, ent);
      copyDereferenced(s, d);
    }
  }

  function installPkg(name, srcDir, destPkgDir) {
    copyPkg(srcDir, destPkgDir);
    const pj = JSON.parse(readFileSync(join(srcDir, 'package.json'), 'utf8'));
    for (const dep of Object.keys(pj.dependencies || {})) {
      const depSrc = resolveRuntimePackageDir(dep, srcDir);
      if (!depSrc) throw new Error(`Missing dependency "${dep}" required by "${name}"`);
      const depPj = JSON.parse(readFileSync(join(depSrc, 'package.json'), 'utf8'));
      const rootSlot = join(RUNTIME_STAGE_NM, ...dep.split('/'));
      if (!existsSync(join(rootSlot, 'package.json'))) {
        installPkg(dep, depSrc, rootSlot);
      } else {
        const rootV = JSON.parse(readFileSync(join(rootSlot, 'package.json'), 'utf8')).version;
        if (rootV !== depPj.version) {
          installPkg(dep, depSrc, join(destPkgDir, 'node_modules', ...dep.split('/')));
        }
      }
    }
  }

  const closure = collectRuntimeDependencyClosure(topNames, fromDir);
  for (const name of topNames) {
    const src = resolveRuntimePackageDir(name, fromDir);
    if (!src) throw new Error(`Missing top runtime package "${name}"`);
    installPkg(name, src, join(RUNTIME_STAGE_NM, ...name.split('/')));
  }
  assertNoForbiddenModels(RUNTIME_STAGE);
  console.log(`▸ staged ${closure.length} runtime npm package(s) for app.asar (${topNames.join(', ')}) into ${relative(ROOT, RUNTIME_STAGE_NM)}`);
  return closure;
}

/**
 * Post-pack gate: verify from REAL Electron runtime that require('electron-updater')
 * resolves from inside app.asar (including all its transitive deps).
 */
export function verifyElectronUpdaterInAsar(unpackedDir, asarOverridePath) {
  const asarPath = asarOverridePath || join(unpackedDir, 'resources', 'app.asar');
  if (!existsSync(asarPath)) throw new Error('app.asar missing for runtime load test: ' + asarPath);
  // Use the packaged Electron binary itself (its embedded Node + native asar loader) in ELECTRON_RUN_AS_NODE mode.
  // This always works without needing node_modules/electron/dist (e.g. npm ci --ignore-scripts) and runs in <1s.
  const electronExe = join(unpackedDir, process.platform === 'win32' ? 'JIZURA.exe' : 'JIZURA');
  if (!existsSync(electronExe)) throw new Error('Packaged Electron binary missing for runtime load test: ' + electronExe);

  const probeScript = [
    "const path = require('node:path');",
    "const Module = require('node:module');",
    "const asarPath = process.env.JIZURA_TEST_ASAR_PATH;",
    "const origLoad = Module._load;",
    "Module._load = function (req, parent, isMain) {",
    "  if (req === 'electron') {",
    "    return { app: { getVersion: () => '0.0.0-test', getPath: () => process.env.TEMP || '/tmp', isPackaged: true, on: () => {}, whenReady: () => Promise.resolve() } };",
    "  }",
    "  return origLoad.call(this, req, parent, isMain);",
    "};",
    "try {",
    "  const req = Module.createRequire(path.join(asarPath, 'updater.js'));",
    "  const eu = req('electron-updater');",
    "  if (!eu || !eu.autoUpdater || typeof eu.autoUpdater.checkForUpdates !== 'function') {",
    "    console.error('INVALID_ELECTRON_UPDATER_EXPORT'); process.exit(4);",
    "  }",
    "  const ver = req('electron-updater/package.json').version;",
    "  console.log('ELECTRON_UPDATER_ASAR_LOAD_OK version=' + ver);",
    "  process.exit(0);",
    "} catch (e) {",
    "  console.error('ASAR_REQUIRE_FAILED: ' + (e && e.stack || e)); process.exit(3);",
    "}",
  ].join('\n');

  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', JIZURA_TEST_ASAR_PATH: asarPath };
  const r = spawnSync(electronExe, ['-e', probeScript], {
    cwd: unpackedDir,
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
    env,
  });
  const combined = String(r.stdout || '') + '\n' + String(r.stderr || '');
  if (r.status !== 0 || !combined.includes('ELECTRON_UPDATER_ASAR_LOAD_OK')) {
    throw new Error(`electron-updater failed to load from packaged app.asar (exit ${r.status}): ${combined.slice(-1200)}`);
  }
}


export function cleanupStage() {
  if (KEEP_STAGE) return;
  for (const dir of [CORE_STAGE, PKG_STAGE, RUNTIME_STAGE]) {
    try { rmSync(dir, { recursive: true, force: true }); }
    catch (e) { console.warn(`⚠ failed to clean stage ${relative(ROOT, dir)}: ${e.message}`); }
  }
}

/* --------------------------------------------------------------------- */
/* Post-pack zero-model verification                                       */
/* --------------------------------------------------------------------- */

export function readAsarHeader(asarPath) {
  const fd = openSync(asarPath, 'r');
  try {
    const b4 = Buffer.alloc(4);
    readSync(fd, b4, 0, 4, 0);
    if (b4.readUInt32LE(0) !== 4) throw new Error('Invalid asar header pickle size');
    const sizeBuf = Buffer.alloc(4);
    readSync(fd, sizeBuf, 0, 4, 4);
    const headerPickleSize = sizeBuf.readUInt32LE(0);
    const headerBuf = Buffer.alloc(headerPickleSize);
    readSync(fd, headerBuf, 0, headerPickleSize, 8);
    // Pickle layout starting at offset 8:
    //   [0..4]  string pickle size (4 + jsonLength + null terminator + alignment padding)
    //   [4..8]  jsonLength
    //   [8..]   UTF-8 JSON bytes
    const jsonLen = headerBuf.readUInt32LE(4);
    return JSON.parse(headerBuf.toString('utf8', 8, 8 + jsonLen));
  } finally {
    closeSync(fd);
  }
}

export function walkAsarFiles(node, prefix = '') {
  const out = [];
  if (!node || !node.files) return out;
  for (const [name, entry] of Object.entries(node.files)) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (entry.files) out.push(...walkAsarFiles(entry, rel));
    else out.push(rel);
  }
  return out;
}

function findSevenZip() {
  const candidates = [];
  try {
    const sevenZipBin = requireFromRoot('7zip-bin');
    if (sevenZipBin && sevenZipBin.path7za) candidates.push(sevenZipBin.path7za);
  } catch { /* 7zip-bin may be nested */ }
  candidates.push(
    resolve(ROOT, 'node_modules', '7zip-bin', process.platform, process.arch, process.platform === 'win32' ? '7za.exe' : '7za'),
    resolve(ROOT, 'node_modules', 'app-builder-bin'),
  );
  for (const c of candidates.slice(0, -1)) if (c && existsSync(c)) return c;
  const binRoot = resolve(ROOT, 'node_modules', 'app-builder-bin');
  if (existsSync(binRoot)) {
    const stack = [binRoot];
    while (stack.length) {
      const d = stack.pop();
      for (const ent of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, ent.name);
        if (ent.isDirectory()) stack.push(p);
        else if (/^7za?(\.exe)?$/i.test(ent.name)) return p;
      }
    }
  }
  return null;
}

function listArchiveEntries(sevenZip, archivePath) {
  const r = spawnSync(sevenZip, ['l', '-ba', '-slt', archivePath], {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.status !== 0) {
    throw new Error(`7za failed to list archive: exit=${r.status} ${String(r.stderr || '').slice(0, 200)}`);
  }
  const entries = [];
  for (const line of String(r.stdout || '').split(/\r?\n/)) {
    if (line.startsWith('Path = ')) entries.push(line.slice('Path = '.length).replace(/\\/g, '/'));
  }
  return entries;
}

function assertAsarFilesModelFree(label, files) {
  for (const rel of files) {
    if (isForbiddenModelFile(rel.split('/').pop())) {
      throw new Error(`${label}: forbidden model file inside app.asar: ${rel}`);
    }
  }
  if (!files.some((f) => f === 'main.js')) {
    throw new Error(`${label}: app.asar is missing root main.js entry`);
  }
  if (!files.some((f) => f === 'core/engine.js')) {
    throw new Error(`${label}: app.asar is missing core/engine.js`);
  }
}

function verifyBuiltArtifacts() {
  const errors = [];
  const check = (label, fn) => {
    try { fn(); console.log(`  ✓ ${label}`); }
    catch (e) { errors.push(`${label}: ${e.message}`); console.error(`  ✗ ${label}: ${e.message}`); }
  };

  console.log('\n== zero-model verification (post-pack) ==');

  if (existsSync(CORE_STAGE)) {
    check('staged desktop/core contains no model weights', () => assertNoForbiddenModels(CORE_STAGE));
  }
  if (existsSync(KUGOU_DEPS_STAGE)) {
    check('staged .pkg-stage/kugou-deps contains no model weights', () => assertNoForbiddenModels(KUGOU_DEPS_STAGE));
  }

  for (const candidate of [join(DIST, 'win-unpacked'), join(DIST, 'JIZURA-portable')]) {
    if (!existsSync(candidate)) continue;
    check(`${relative(ROOT, candidate)} contains no .onnx / *tokens.txt`, () => assertNoForbiddenModels(candidate));
    const asrDir = join(candidate, 'resources', 'asr');
    if (existsSync(asrDir)) {
      check(`${relative(ROOT, asrDir)} contains only runtime executables`, () => {
        for (const name of readdirSync(asrDir)) {
          if (!ALLOWED_ASR_FILES.has(name.toLowerCase())) {
            throw new Error(`unexpected entry in resources/asr: ${name} (allowed: jizura-asr.exe, ffmpeg.exe)`);
          }
        }
        for (const req of REQUIRED_ASR_FILES) {
          if (!existsSync(join(asrDir, req))) throw new Error(`resources/asr missing ${req}`);
        }
      });
    }
    const asarPath = join(candidate, 'resources', 'app.asar');
    if (existsSync(asarPath)) {
      check(`${relative(ROOT, asarPath)} header has main.js/core and no model files`, () => {
        assertAsarFilesModelFree('app.asar', walkAsarFiles(readAsarHeader(asarPath)));
      });
    }
      check(`${relative(ROOT, asarPath)} runtime loads electron-updater from inside app.asar`, () => {
        const files = walkAsarFiles(readAsarHeader(asarPath));
        if (!files.includes('node_modules/electron-updater/package.json')) {
          throw new Error('app.asar is missing node_modules/electron-updater/package.json');
        }
        verifyElectronUpdaterInAsar(candidate);
      });
  }

  // Only verify the CURRENT version's installer (ignore historical installers left in dist/)
  const currentVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  let expectedNsisName = `JIZURA-Setup-${currentVersion}.exe`;
  const latestYmlPath = join(DIST, 'latest.yml');
  if (existsSync(latestYmlPath)) {
    try {
      const ly = readFileSync(latestYmlPath, 'utf8');
      const mPath = ly.match(/(?:^|\n)path:\s*([^\s]+\.exe)/);
      if (mPath && mPath[1].includes(currentVersion)) expectedNsisName = mPath[1].trim();
    } catch { /* fallback to version-based name */ }
  }
  const nsisFiles = existsSync(join(DIST, expectedNsisName)) ? [join(DIST, expectedNsisName)] : [];
  if (nsisFiles.length > 0) {
    const sevenZip = findSevenZip();
    for (const nsis of nsisFiles) {
      check(`${relative(ROOT, nsis)} NSIS package zero-model check`, () => {
        if (!sevenZip) throw new Error('7za not found to verify NSIS installer contents');
        const outer = listArchiveEntries(sevenZip, nsis);
        for (const rel of outer) {
          if (isForbiddenModelFile(rel.split('/').pop())) {
            throw new Error(`NSIS contains forbidden model file: ${rel}`);
          }
        }
        const asarEntry = outer.find((e) => /(^|\/)app\.asar$/.test(e));
        if (!asarEntry) throw new Error('app.asar not found inside NSIS installer');
        const tmp = join(tmpdir(), `jz-nsis-check-${process.pid}-${Date.now()}`);
        mkdirSync(tmp, { recursive: true });
        try {
          const x = spawnSync(sevenZip, ['x', '-y', `-o${tmp}`, nsis, asarEntry], { stdio: 'pipe', windowsHide: true });
          if (x.status !== 0) throw new Error('failed to extract app.asar from NSIS installer');
          const extracted = join(tmp, ...asarEntry.split('/'));
          assertAsarFilesModelFree('app.asar inside NSIS', walkAsarFiles(readAsarHeader(extracted)));
          const extractedFiles = walkAsarFiles(readAsarHeader(extracted));
          if (!extractedFiles.includes('node_modules/electron-updater/package.json')) {
            throw new Error('app.asar inside NSIS installer is missing node_modules/electron-updater/package.json');
          }
          // Verify the app.asar extracted from the NSIS installer itself loads electron-updater via the packaged Electron binary
          const unpackedDir = join(DIST, 'win-unpacked');
          if (existsSync(join(unpackedDir, 'resources', 'app.asar'))) {
            verifyElectronUpdaterInAsar(unpackedDir, extracted);
          }
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      });
    }
  }

  if (errors.length) {
    console.error(`\n✗ zero-model verification failed (${errors.length} problem(s))`);
    process.exit(1);
  }
  console.log('✓ zero-model verification passed');
}

/* --------------------------------------------------------------------- */
/* Main flow                                                               */
/* --------------------------------------------------------------------- */

async function runPackaging() {
  let cli = resolve(ROOT, 'node_modules', 'electron-builder', 'cli.js');
  try { cli = requireFromRoot.resolve('electron-builder/cli.js'); } catch { /* fallback path */ }
  if (!existsSync(cli)) {
    console.error('✗ electron-builder not found. Run npm install in the repository root first.');
    process.exit(1);
  }
  if (!existsSync(CONFIG_PATH)) {
    console.error('✗ electron-builder.yml not found at repository root.');
    process.exit(1);
  }

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.ELECTRON_MIRROR = env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/';
  env.ELECTRON_BUILDER_BINARIES_MIRROR = env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/';

  const extra = process.argv.slice(2).filter((a) => a !== '--' && a !== '--keep-stage');

  let exitCode = 0;
  try {
    stageAll();

    const args = [
      cli,
      '--projectDir', DESKTOP,
      '--config', CONFIG_PATH,
      '--win',
      ...extra,
    ];

    console.log('▸ electron-builder --projectDir desktop --config electron-builder.yml ' + extra.join(' '));
    exitCode = await new Promise((res) => {
      const child = spawn(process.execPath, args, { cwd: ROOT, stdio: 'inherit', env });
      child.on('exit', (c) => res(c == null ? 1 : c));
      child.on('error', (err) => { console.error('✗ failed to start electron-builder:', err.message); res(1); });
    });
  } finally {
    cleanupStage();
  }

  if (exitCode !== 0) {
    console.error(`\n✗ packaging failed (exit ${exitCode}).`);
    process.exit(exitCode);
  }
  verifyBuiltArtifacts();
  console.log('\n✓ packaging completed. Artifacts in dist/.');
}

export function stageAll() {
  console.log('▸ build-core');
  buildCore({ write: true, quiet: true });

  if (existsSync(CORE_STAGE)) rmSync(CORE_STAGE, { recursive: true, force: true });
  mkdirSync(CORE_STAGE, { recursive: true });
  cpSync(CORE_SRC, CORE_STAGE, {
    recursive: true,
    force: true,
    dereference: true,
    filter: (src) => {
      const rel = relative(CORE_SRC, src).split(sep).join('/');
      if (!rel) return true;
      const name = rel.split('/').pop();
      if (isForbiddenModelFile(name)) return false;
      if (/engine\.js\.pre-v\d+$/i.test(name)) return false;
      if (rel.startsWith('folia-orig/') && /\.(map|bak)$/i.test(name)) return false;
      return true;
    },
  });
  assertNoForbiddenModels(CORE_STAGE);
  console.log('▸ core/ -> desktop/core/ staged');

  if (existsSync(PKG_STAGE)) rmSync(PKG_STAGE, { recursive: true, force: true });
  stageKugouVendor();
  assertNoForbiddenModels(KUGOU_DEPS_STAGE);
  stageRuntimeNodeModules(['electron-updater', 'ws']);
}

const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (!isEntryPoint) {
  // Imported as a module (e.g. staging/zero-model verification tests): no side effects.
} else if (VERIFY_ONLY) {
  verifyBuiltArtifacts();
} else {
  runPackaging().catch((err) => {
    console.error('✗ build-desktop error:', err && err.stack ? err.stack : err);
    try { cleanupStage(); } catch { /* ignore */ }
    process.exit(1);
  });
}
