#!/usr/bin/env node
/**
 * tools/verify-parity.mjs
 * ---------------------------------------------------------------------------
 * Pure read-only parity verification for deterministic core builds.
 *
 *   1. Runs buildCore({ write: false }) in memory and compares byte-for-byte
 *      against on-disk artifacts (core/* and desktop/renderer/legacy-ui*.js).
 *      Reports first differing line and context snippet on mismatch -> exit 1.
 *   2. Asserts engine.js sanity and local patch markers:
 *      - J.exportTransparentVideo = async
 *      - two export frame hooks (__JIZURA_EXPORT_FRAME_HOOK__)
 *      - __lineDur anti-rebound logic
 *      - no <script> tags
 *   3. Asserts baseline extraction from upstream/src and HTML anchors are equal.
 *   4. DOM-free scan of core/app.js (section E).
 *
 * Never writes any file in core/ or desktop/.
 *
 * Usage:
 *   node tools/verify-parity.mjs
 *   node tools/verify-parity.mjs --self-test
 */

import { readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './extract-engine.mjs';
import { buildCore, sha256, OUTPUT_FILES } from './build-core.mjs';

function toLf(s) {
  return s.replace(/\r\n/g, '\n');
}

export function describeMismatch(file, expected, actual) {
  const expLines = toLf(expected).split('\n');
  const actLines = toLf(actual).split('\n');
  const max = Math.max(expLines.length, actLines.length);
  for (let i = 0; i < max; i++) {
    const e = expLines[i];
    const a = actLines[i];
    if (e !== a) {
      const eText = e === undefined ? '<EOF>' : JSON.stringify(e.slice(0, 160));
      const aText = a === undefined ? '<EOF>' : JSON.stringify(a.slice(0, 160));
      return `${file}: first difference at line ${i + 1}\n    expected: ${eText}\n    actual:   ${aText}`;
    }
  }
  return `${file}: line content matches after LF normalization, but raw bytes differ ` +
    `(expected ${Buffer.byteLength(expected)} B sha256=${sha256(expected).slice(0, 16)}…, ` +
    `actual ${Buffer.byteLength(actual)} B sha256=${sha256(actual).slice(0, 16)}…)`;
}

export function compareArtifacts(expectedMap, actualMap) {
  const problems = [];
  for (const [file, expected] of Object.entries(expectedMap)) {
    const actual = actualMap[file];
    if (typeof actual !== 'string') {
      problems.push(`${file}: missing or unreadable on disk (run npm run build:core)`);
      continue;
    }
    if (!Buffer.from(expected, 'utf8').equals(Buffer.from(actual, 'utf8'))) {
      problems.push(describeMismatch(file, expected, actual));
    }
  }
  return problems;
}

function checkEngineSanity(eng, fail, ok) {
  if (eng == null) {
    fail('core/engine.js missing — skipping engine sanity checks');
    return;
  }
  if (/<\/?script[\s>]/i.test(eng)) fail('core/engine.js contains a <script> tag');
  else ok('core/engine.js has no <script> tags');

  if (!eng.includes('J.exportTransparentVideo = async')) {
    fail('core/engine.js is missing `J.exportTransparentVideo = async` (patch 030-transparent-export not applied)');
  } else ok('core/engine.js contains J.exportTransparentVideo = async');

  const hookMarker = '__JIZURA_EXPORT_FRAME_HOOK__';
  // Each hook site references the global once (`const _hook... = globalThis.__JIZURA_EXPORT_FRAME_HOOK__`).
  const directHookRefs = (eng.match(/globalThis\.__JIZURA_EXPORT_FRAME_HOOK__/g) || []).length;
  if (directHookRefs !== 3) {
    fail(`core/engine.js expected 3 hook references (2 in export frame hooks + 1 in transparent export), got ${directHookRefs}`);
  } else if (directHookRefs < 2) {
    fail('core/engine.js missing the two export frame hooks');
  } else {
    ok('core/engine.js contains the two export frame hooks (MP4 + PNG, plus 1 in transparent export)');
  }

  if (!eng.includes('__lineDur') || !eng.includes('visEnd = Math.max(visEnd')) {
    fail('core/engine.js missing __lineDur / cutTime visEnd anti-rebound logic (patch 010-vis-end-cut-time not applied)');
  } else ok('core/engine.js contains cutTime / __lineDur visEnd anti-rebound logic');

  if (!/const\s+J\s*=\s*\(\s*window\.J\s*=\s*window\.J\s*\|\|\s*\{\}\s*\)/.test(eng)) {
    fail('core/engine.js missing `const J = (window.J = window.J || {})` entry');
  } else ok('core/engine.js contains engine entry `const J = (window.J = window.J || {})`');

  if (!/J\.registry|J\.register/.test(eng)) fail('core/engine.js missing registry API (J.register/J.registry)');
  else ok('core/engine.js contains registry API');

  if (/document\.getElementById\(\s*['"]app['"]\s*\)/.test(eng)) {
    fail('core/engine.js contains UI guard `document.getElementById("app")` (UI block leaked into engine)');
  } else ok('core/engine.js contains no UI guard');
}

function checkAppDomFree(fail, ok) {
  try {
    const appSrc = readFileSync(resolve(ROOT, 'core/app.js'), 'utf8');
    const stripped = appSrc
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ');
    const forbidden = [
      [/document\s*\./g, 'document.*'],
      [/\bgetElementById\b/g, 'getElementById'],
      [/\bquerySelector(All)?\b/g, 'querySelector*'],
      [/\bcreateElement\b/g, 'createElement'],
      [/window\s*\.\s*location\b/g, 'window.location'],
      [/\blocalStorage\b/g, 'localStorage'],
      [/\bsessionStorage\b/g, 'sessionStorage'],
      [/navigator\s*\./g, 'navigator.*'],
      [/\brequestAnimationFrame\b/g, 'requestAnimationFrame'],
      [/\brequestIdleCallback\b/g, 'requestIdleCallback'],
      [/performance\s*\./g, 'performance.*'],
      [/\bAudioContext\b/g, 'AudioContext'],
      [/\bmatchMedia\b/g, 'matchMedia'],
      [/\bdevicePixelRatio\b/g, 'devicePixelRatio'],
      [/\bgetComputedStyle\b/g, 'getComputedStyle'],
      [/\.innerHTML\b/g, '.innerHTML'],
      [/\baddEventListener\b/g, 'addEventListener'],
      [/\.classList\b/g, '.classList'],
      [/\.style\s*\./g, '.style.*'],
    ];
    let hits = 0;
    for (const [re, label] of forbidden) {
      const m = stripped.match(re);
      if (m) { hits += m.length; fail(`core/app.js contains platform API: ${label} ×${m.length}`); }
    }
    if (hits === 0) ok(`core/app.js DOM-free check passed (${forbidden.length} categories, comments stripped)`);
  } catch (e) {
    fail('core/app.js read failed: ' + (e && e.message ? e.message : e));
  }
}

export function runVerify() {
  let failures = 0;
  const fail = (msg) => { failures++; console.error('  ✗ ' + msg); };
  const ok = (msg) => console.log('  ✓ ' + msg);

  console.log('== verify-parity (read-only) ==');

  const built = buildCore({ write: false, quiet: true });

  console.log('[A] Byte-for-byte comparison (disk vs in-memory buildCore)');
  const actual = {};
  for (const { file } of OUTPUT_FILES) {
    try {
      actual[file] = readFileSync(resolve(ROOT, file), 'utf8');
    } catch {
      actual[file] = undefined;
    }
  }
  const cmpProblems = compareArtifacts(built.artifacts, actual);
  if (cmpProblems.length) {
    for (const p of cmpProblems) fail(p);
  } else {
    for (const { file } of OUTPUT_FILES) {
      ok(`${file}  ${Buffer.byteLength(actual[file], 'utf8')} B  sha256=${sha256(actual[file]).slice(0, 16)}…`);
    }
  }

  console.log('[B] Baseline consistency (upstream/src composition vs snapshot anchors)');
  if (built.baseline.engine.length > 0 && built.lfArtifacts.css === built.baseline.css && built.lfArtifacts.uiRaw === built.baseline.ui) {
    ok('CSS and raw UI come from upstream sources and match snapshot anchors byte-for-byte');
  } else {
    fail('Baseline CSS/UI mismatch between upstream/src and HTML anchors');
  }
  if (built.baseline.muxer && !/<\/?script[\s>]/i.test(built.baseline.muxer)) {
    ok(`Muxer slice extracted by anchors (${built.baseline.muxer.length} chars, no <script> tag)`);
  } else {
    fail('Muxer baseline slice missing or contains <script> tag');
  }

  console.log('[C] Engine artifact sanity and required local patches');
  checkEngineSanity(built.artifacts['core/engine.js'], fail, ok);

  console.log('[D] mp4-muxer artifact sanity');
  const mux = built.artifacts['core/mp4-muxer.js'];
  if (/var\s+Mp4Muxer\s*=/.test(mux)) ok('core/mp4-muxer.js declares top-level `var Mp4Muxer=`');
  else fail('core/mp4-muxer.js missing top-level `var Mp4Muxer=`');

  console.log('[E] core/app.js DOM-free check (comments stripped)');
  checkAppDomFree(fail, ok);

  console.log('');
  if (failures === 0) {
    console.log('IS_PASS: YES — read-only verify passed (A/B/C/D/E all green)');
    return 0;
  }
  console.log(`IS_PASS: NO — ${failures} check(s) failed`);
  return 1;
}

function selfTest() {
  console.log('== verify-parity --self-test ==');
  const built = buildCore({ write: false, quiet: true });
  const clean = {};
  for (const { file } of OUTPUT_FILES) clean[file] = built.artifacts[file];

  const baselineProblems = compareArtifacts(built.artifacts, clean);
  if (baselineProblems.length) {
    console.error('  ✗ self-test baseline unexpectedly failed:', baselineProblems.join('\n'));
    return 1;
  }

  // Mutate one character in each artifact in memory (no disk writes) and assert detection.
  for (const { file } of OUTPUT_FILES) {
    const orig = clean[file];
    const at = Math.floor(orig.length / 2);
    const replacement = orig[at] === 'x' ? 'y' : 'x';
    const mutated = orig.slice(0, at) + replacement + orig.slice(at + 1);
    const copy = { ...clean, [file]: mutated };
    const problems = compareArtifacts(built.artifacts, copy);
    if (problems.length === 0 || !problems[0].includes(file) || !problems[0].includes('line ')) {
      console.error(`  ✗ self-test failed to detect in-memory mutation for ${file}:`, problems);
      return 1;
    }
    console.log(`  ✓ detected mutation in ${file}: ${problems[0].split('\n')[0]}`);
  }

  // Also verify missing file detection.
  const missingCopy = { ...clean, 'core/engine.js': undefined };
  if (compareArtifacts(built.artifacts, missingCopy).length === 0) {
    console.error('  ✗ self-test failed to detect missing core/engine.js');
    return 1;
  }

  console.log('SELF_TEST_PASS: all in-memory mutations rejected (zero disk writes)');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const code = process.argv.includes('--self-test') ? selfTest() : runVerify();
  process.exit(code);
}
