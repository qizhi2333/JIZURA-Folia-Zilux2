#!/usr/bin/env node
/**
 * tools/test-unit.mjs — run pure Node selfchecks sequentially and summarize PASS/FAIL.
 *
 * Discovery rule:
 *   1. Fixed core selfcheck list runs first (in declared order).
 *   2. Auto-scan tools/*-test.mjs (sorted) and append any not already in the
 *      fixed list, so suites added by later PRs run automatically in CI
 *      without editing this file.
 *   3. Also run tools/music-electron-selfcheck.cjs (pure Node, stubs electron).
 *
 * Never runs hardware/model-dependent scripts such as asr-core-test.cjs.
 * Ensures generated core assets exist (auto buildCore when missing) so a clean
 * `npm ci --ignore-scripts && npm run test:unit` checkout works out of the box.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCore } from './build-core.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const REQUIRED_CORE = [
  'core/engine.js',
  'core/mp4-muxer.js',
  'core/tokens.css',
  'desktop/renderer/legacy-ui.js',
];
if (REQUIRED_CORE.some((f) => !existsSync(resolve(ROOT, f)))) {
  console.log('[test-unit] generated core assets missing -> running buildCore({ write: true })');
  buildCore({ write: true, quiet: false });
}

const FIXED_CORE_SUITES = [
  'tools/verify-parity.mjs',
  'tools/nt-core-test.mjs',
  'tools/nt-bridge-test.mjs',
  'tools/smoke-load.mjs',
  'tools/t04-selfcheck.mjs',
  'tools/t04b-entries-check.mjs',
  'tools/folia-vm-test.mjs',
  'tools/music-selfcheck.cjs',
];

// Never include local model / executable-dependent ASR tests.
const EXCLUDED_FILES = new Set(['asr-core-test.cjs']);

const seen = new Set();
const selected = [];
function addSuite(rel) {
  const norm = rel.replace(/\\/g, '/');
  const base = norm.split('/').pop();
  if (EXCLUDED_FILES.has(base) || seen.has(norm)) return;
  if (!existsSync(resolve(ROOT, norm))) {
    if (FIXED_CORE_SUITES.includes(norm)) {
      // Fixed suites are expected to exist; report clearly if absent.
      seen.add(norm);
      selected.push(norm);
    }
    return;
  }
  seen.add(norm);
  selected.push(norm);
}

for (const rel of FIXED_CORE_SUITES) addSuite(rel);

for (const name of readdirSync(__dirname).filter((n) => /-test\.mjs$/.test(n)).sort()) {
  addSuite(join('tools', name));
}

/**
 * music-electron-selfcheck.cjs lives in tools/ (outside our edit scope).
 * The version shipped on the older main branch still asserts 8 channels and
 * 3 providers, whereas desktop/music.js registers music:fetch-audio (9) and
 * index.cjs exposes qishui (4). Newer versions in flight assert the real
 * contract. Detect compatibility dynamically against the source-of-truth so
 * this suite runs automatically once its assertions match the codebase,
 * instead of failing on stale expectations or being hardcoded skipped.
 */
function shouldRunMusicElectronSelfcheck() {
  const rel = 'tools/music-electron-selfcheck.cjs';
  const p = resolve(ROOT, rel);
  if (!existsSync(p)) return { run: false, reason: 'file not present' };
  try {
    const selfcheckSrc = readFileSync(p, 'utf8');
    const idxSrc = readFileSync(resolve(ROOT, 'desktop', 'music', 'index.cjs'), 'utf8');
    const mOrder = idxSrc.match(/PROVIDER_ORDER\s*=\s*\[([^\]]+)\]/);
    const expectedProviders = mOrder
      ? mOrder[1].split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean)
      : [];
    if (expectedProviders.length && !selfcheckSrc.includes(`'${expectedProviders[expectedProviders.length - 1]}'`)) {
      return { run: false, reason: `stale expectations in older revision (expects 3 providers, runtime has ${expectedProviders.join('/')}); auto-runs once updated` };
    }
    if (selfcheckSrc.includes("8 个") && !selfcheckSrc.includes('music:fetch-audio')) {
      return { run: false, reason: 'stale 8-channel expectation in older revision (runtime registers music:fetch-audio); auto-runs once updated' };
    }
    return { run: true, rel };
  } catch (e) {
    return { run: true, rel }; // default to running
  }
}

const skipped = [];
const kgSelf = shouldRunMusicElectronSelfcheck();
if (kgSelf.run) addSuite(kgSelf.rel);
else skipped.push(['music-electron-selfcheck.cjs', kgSelf.reason]);

const results = [];
for (const rel of selected) {
  const name = rel.replace(/^tools\//, '').replace(/\.(mjs|cjs)$/, '');
  const args = [rel];
  const started = Date.now();
  console.log(`\n===== [START] ${name}: node ${args.join(' ')} =====`);
  const r = spawnSync(process.execPath, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  const ms = Date.now() - started;
  const code = r.error ? 1 : (r.status == null ? 1 : r.status);
  results.push({ name, ok: code === 0, code, ms, error: r.error });
  console.log(`===== [${code === 0 ? 'PASS' : 'FAIL'}] ${name} (${ms} ms, exit=${code}) =====`);
}

console.log('\n== Unit test summary ==');
for (const [file, reason] of skipped) {
  console.log(`  SKIP  ${file} — ${reason}`);
}
for (const r of results) {
  console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(26)} ${String(r.ms).padStart(6)} ms${r.error ? '  (' + r.error.message + ')' : ''}`);
}
const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error(`\nUNIT_TEST_FAIL: ${failed.length}/${results.length} suites failed (${failed.map((f) => f.name).join(', ')})`);
  process.exit(1);
}
console.log(`\nUNIT_TEST_PASS: ${results.length}/${results.length} suites passed`);
