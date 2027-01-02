#!/usr/bin/env node
/**
 * scripts/dev.mjs
 * ---------------------------------------------------------------------------
 * Rebuild deterministic core assets and launch Electron against this checkout's
 * `desktop/` directory (absolute path), forwarding stdio and exit code.
 *
 * Usage:
 *   npm run dev
 *   npm run dev -- --file-protocol
 *   npm run dev -- --smoke-export
 *
 * Also watches tools/engine-patches and upstream/src for edits and re-runs
 * buildCore in place (restart Electron to pick up changed JS).
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCore } from '../tools/build-core.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.JIZURA_ROOT ? resolve(process.env.JIZURA_ROOT) : resolve(__dirname, '..');
const DESKTOP = resolve(ROOT, 'desktop');

function resolveElectronBin() {
  const anchors = [
    import.meta.url,
    new URL('../desktop/package.json', import.meta.url).href,
  ];
  for (const anchor of anchors) {
    try {
      const req = createRequire(anchor);
      const bin = req('electron');
      if (typeof bin === 'string' && existsSync(bin)) return bin;
    } catch { /* try next anchor */ }
  }
  throw new Error('Electron executable not found. Run npm install in the repository root first.');
}

function main() {
  console.log('▸ build-core');
  buildCore({ write: true, quiet: false });

  const electronBin = resolveElectronBin();
  const extra = process.argv.slice(2).filter((a) => a !== '--');
  const args = [DESKTOP, ...extra];

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (!env.ELECTRON_MIRROR) env.ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';

  console.log(`▸ electron ${DESKTOP}${extra.length ? ' ' + extra.join(' ') : ''}`);

  // Simple debounce watcher: rebuild generated assets on upstream/patch edits.
  const watchers = [];
  let rebuildTimer = null;
  let rebuilding = false;
  let pending = false;
  const scheduleRebuild = (reason) => {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      if (rebuilding) { pending = true; return; }
      rebuilding = true;
      try {
        console.log(`▸ change detected (${reason}) -> running build-core`);
        buildCore({ write: true, quiet: true });
        console.log('✓ build-core updated core/ and legacy-ui.js (restart dev Electron to reload JS)');
      } catch (err) {
        console.error('✗ build-core rebuild failed:', err && err.message ? err.message : err);
      } finally {
        rebuilding = false;
        if (pending) { pending = false; scheduleRebuild('queued'); }
      }
    }, 200);
  };

  const watchTargets = [
    [resolve(ROOT, 'tools', 'engine-patches'), 'tools/engine-patches'],
    [resolve(ROOT, 'upstream', 'src'), 'upstream/src'],
  ];
  if (!process.argv.includes('--no-watch')) {
    for (const [dir, label] of watchTargets) {
      try {
        const w = watch(dir, { persistent: false }, (_event, filename) => {
          scheduleRebuild(`${label}/${filename || '*'}`);
        });
        watchers.push(w);
      } catch (err) {
        console.warn(`⚠ watch unavailable for ${label}: ${err.message}`);
      }
    }
  }

  const child = spawn(electronBin, args, { cwd: ROOT, stdio: 'inherit', env, windowsHide: false });

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (rebuildTimer) clearTimeout(rebuildTimer);
    for (const w of watchers) w.close();
    if (child.exitCode === null && child.signalCode === null) {
      try {
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        } else {
          child.kill('SIGTERM');
        }
      } catch { /* already exited */ }
    }
  };

  child.on('exit', (code, signal) => {
    cleanup();
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code == null ? 0 : code);
  });

  child.on('error', (err) => {
    console.error('✗ failed to launch electron:', err.message);
    cleanup();
    process.exit(1);
  });

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      cleanup();
      process.exit(0);
    });
  }
  process.on('exit', cleanup);
}

try {
  main();
} catch (err) {
  console.error('✗ dev failed:', err && err.stack ? err.stack : err);
  process.exit(1);
}
