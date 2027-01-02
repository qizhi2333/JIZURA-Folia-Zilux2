#!/usr/bin/env node
/**
 * tools/test-unit.mjs — run pure Node selfchecks sequentially and summarize PASS/FAIL.
 *
 * Ensures core/engine.js (and generated UI assets) exist first via buildCore when
 * missing, so a clean CI checkout (`npm ci --ignore-scripts && npm run test:unit`)
 * works without manual pre-steps. Optional suites added by later PRs are picked
 * up automatically when their files exist on disk.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCore } from './build-core.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

const REQUIRED_SUITES = [
  'tools/verify-parity.mjs',
  'tools/nt-core-test.mjs',
  'tools/nt-bridge-test.mjs',
  'tools/smoke-load.mjs',
  'tools/t04-selfcheck.mjs',
  'tools/t04b-entries-check.mjs',
  'tools/folia-vm-test.mjs',
  'tools/music-selfcheck.cjs',
];

const OPTIONAL_SUITES = [
  'tools/video-compress-test.mjs',
  'tools/music-security-test.mjs',
  'tools/release-notes-test.mjs',
  'tools/model-package-test.mjs',
  'tools/android-project-test.mjs',
  'tools/gpu-health-test.mjs',
];

const selected = [...REQUIRED_SUITES];
for (const rel of OPTIONAL_SUITES) {
  if (existsSync(resolve(ROOT, rel))) selected.push(rel);
}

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
for (const r of results) {
  console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(26)} ${String(r.ms).padStart(6)} ms${r.error ? '  (' + r.error.message + ')' : ''}`);
}
const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error(`\nUNIT_TEST_FAIL: ${failed.length}/${results.length} suites failed (${failed.map((f) => f.name).join(', ')})`);
  process.exit(1);
}
console.log(`\nUNIT_TEST_PASS: ${results.length}/${results.length} suites passed`);
