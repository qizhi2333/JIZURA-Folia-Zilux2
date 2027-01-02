#!/usr/bin/env node
/**
 * tools/build-core.mjs
 * ---------------------------------------------------------------------------
 * Deterministic core asset builder.
 *
 * Inputs (source of truth):
 *   - upstream/src/*.js                     upstream engine + UI modules
 *   - upstream/app/style.css                stylesheet
 *   - upstream/app/english.js               English part labels
 *   - upstream/app/i18n_zh_hans.py          zh-Hans UI / EXPORT / STYLES / MOODS / SAMPLE
 *   - upstream/app/chinese_hans.js          zh-Hans part labels
 *   - upstream/VERSION                      @VERSION@ substitution
 *   - upstream/zh-hans/index.html           localized snapshot (muxer vendor slice + baseline cross-check)
 *   - tools/engine-patches/*.mjs            ordered local engine patches
 *   - tools/patch-legacy-ui.mjs             legacy UI adaptation patches
 *
 * Outputs:
 *   - core/tokens.css
 *   - core/mp4-muxer.js
 *   - core/engine.js
 *   - desktop/renderer/legacy-ui.raw.js
 *   - desktop/renderer/legacy-ui.js
 *
 * CLI: node tools/build-core.mjs [--quiet]
 * API: buildCore({ write = true } = {}) -> { artifacts, baseline, lines, source, enginePatches }
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, REGIONS, sliceLines } from './extract-engine.mjs';
import { applyLegacyPatches } from './patch-legacy-ui.mjs';
import p010 from './engine-patches/010-vis-end-cut-time.mjs';
import p020 from './engine-patches/020-export-frame-hook.mjs';
import p030 from './engine-patches/030-transparent-export.mjs';

export const UPSTREAM = resolve(ROOT, 'upstream');
export const HTML_SNAPSHOT = resolve(UPSTREAM, 'zh-hans', 'index.html');

export const ENGINE_PATCHES = Object.freeze([p010, p020, p030].slice().sort((a, b) => a.id.localeCompare(b.id)));

export const OUTPUT_FILES = Object.freeze([
  { key: 'css', file: 'core/tokens.css' },
  { key: 'muxer', file: 'core/mp4-muxer.js' },
  { key: 'engine', file: 'core/engine.js' },
  { key: 'uiRaw', file: 'desktop/renderer/legacy-ui.raw.js' },
  { key: 'ui', file: 'desktop/renderer/legacy-ui.js' },
]);

export function sha256(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

function normLf(s) {
  return s.replace(/\r\n/g, '\n');
}

function readUtf8Lf(p) {
  return normLf(readFileSync(p, 'utf8'));
}

/* --------------------------------------------------------------------- */
/* Python literal reader (only the subset used by upstream/app/i18n_*.py)  */
/* --------------------------------------------------------------------- */

function skipPySpace(src, i) {
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue; }
    if (c === '#') {
      const nl = src.indexOf('\n', i);
      i = nl < 0 ? src.length : nl;
      continue;
    }
    break;
  }
  return i;
}

function isPyQuoteStart(src, i) {
  if (src[i] === "'" || src[i] === '"') return true;
  return /[rRuUbB]/.test(src[i] || '') && (src[i + 1] === "'" || src[i + 1] === '"');
}

function parsePyString(src, start) {
  let i = start;
  let prefix = '';
  while (i < src.length && /[rRuUbB]/.test(src[i])) { prefix += src[i]; i++; }
  const q = src[i];
  if (q !== "'" && q !== '"') throw new Error(`Expected Python string at offset ${i}`);
  const triple = src.slice(i, i + 3) === q + q + q;
  const delim = triple ? q + q + q : q;
  i += delim.length;
  const raw = prefix.toLowerCase().includes('r');
  let out = '';
  while (i < src.length) {
    if (src.startsWith(delim, i)) return { value: out, end: i + delim.length };
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      const next = src[i + 1];
      if (raw) {
        if (next === delim) out += delim;
        else out += ch + next;
        i += 2;
        continue;
      }
      const simple = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"', '0': '\0', '\n': '' };
      if (next in simple) { out += simple[next]; i += 2; continue; }
      if (next === 'x') { out += String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16)); i += 4; continue; }
      if (next === 'u') { out += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)); i += 6; continue; }
      out += ch + next;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  throw new Error('Unterminated Python string literal');
}

function parsePyValue(src, start) {
  let i = skipPySpace(src, start);
  if (isPyQuoteStart(src, i)) {
    let val = '';
    while (true) {
      i = skipPySpace(src, i);
      if (!isPyQuoteStart(src, i)) break;
      const r = parsePyString(src, i);
      val += r.value;
      i = r.end;
    }
    return { value: val, end: i };
  }
  if (src[i] === '{') {
    i++;
    const map = new Map();
    while (true) {
      i = skipPySpace(src, i);
      if (src[i] === '}') return { value: map, end: i + 1 };
      const k = parsePyValue(src, i);
      i = skipPySpace(src, k.end);
      if (src[i] !== ':') throw new Error(`Expected ':' in Python dict at offset ${i}`);
      const v = parsePyValue(src, i + 1);
      map.set(k.value, v.value);
      i = skipPySpace(src, v.end);
      if (src[i] === ',') { i++; continue; }
      if (src[i] === '}') return { value: map, end: i + 1 };
      throw new Error(`Expected ',' or '}' in Python dict at offset ${i}`);
    }
  }
  if (src[i] === '(' || src[i] === '[') {
    const close = src[i] === '(' ? ')' : ']';
    i++;
    const arr = [];
    while (true) {
      i = skipPySpace(src, i);
      if (src[i] === close) return { value: arr, end: i + 1 };
      const v = parsePyValue(src, i);
      arr.push(v.value);
      i = skipPySpace(src, v.end);
      if (src[i] === ',') { i++; continue; }
      if (src[i] === close) return { value: arr, end: i + 1 };
      throw new Error(`Expected ',' or '${close}' in Python sequence at offset ${i}`);
    }
  }
  throw new Error(`Unsupported Python literal at offset ${i}: ${JSON.stringify(src.slice(i, i + 30))}`);
}

export function parsePyModuleAssignments(text) {
  const src = normLf(text);
  const result = {};
  let i = 0;
  while (i < src.length) {
    i = skipPySpace(src, i);
    if (i >= src.length) break;
    const m = /^([A-Za-z_]\w*)\s*=\s*/.exec(src.slice(i));
    if (!m) {
      const nl = src.indexOf('\n', i);
      i = nl < 0 ? src.length : nl + 1;
      continue;
    }
    const v = parsePyValue(src, i + m[0].length);
    result[m[1]] = v.value;
    i = v.end;
  }
  return result;
}

function pyJsonString(s) {
  // Python json.dumps(..., ensure_ascii=False) for strings
  return JSON.stringify(s);
}

function pyJsonSequence(arr) {
  return '[' + arr.map(pyJsonString).join(', ') + ']';
}

function pyJsonDict(map, valuesAreLists) {
  const parts = [];
  for (const [k, v] of map.entries()) {
    parts.push(pyJsonString(k) + ': ' + (valuesAreLists ? pyJsonSequence(v) : pyJsonString(v)));
  }
  return '{' + parts.join(', ') + '}';
}

function replaceCopy(source, glossary) {
  if (!glossary || typeof glossary[Symbol.iterator] !== 'function') return source;
  const entries = [...glossary.entries()].sort((a, b) => [...b[0]].length - [...a[0]].length);
  let s = source;
  for (const [from, to] of entries) s = s.split(from).join(to);
  return s;
}

export function buildNamesJs(i18n) {
  return '(() => {\n  const S = ' + pyJsonDict(i18n.STYLES, true) + ';\n' +
    '  for (const [k, [n, d]] of Object.entries(S)) if (J.STYLES[k]) { J.STYLES[k].name = n; J.STYLES[k].desc = d; }\n' +
    '  const M = ' + pyJsonDict(i18n.MOODS, false) + ';\n' +
    '  for (const [k, n] of Object.entries(M)) if (J.MOODS[k]) J.MOODS[k].name = n;\n' +
    '  J.SAMPLE_LYRICS = ' + pyJsonString(i18n.SAMPLE) + ';\n})();\n';
}

/* --------------------------------------------------------------------- */
/* Source composition from upstream/src/*.js                              */
/* --------------------------------------------------------------------- */

export function composeFromUpstreamSources() {
  const version = normLf(readFileSync(resolve(UPSTREAM, 'VERSION'), 'utf8')).trim();
  const i18n = parsePyModuleAssignments(readFileSync(resolve(UPSTREAM, 'app', 'i18n_zh_hans.py'), 'utf8'));
  const srcDir = resolve(UPSTREAM, 'src');
  const files = readdirSync(srcDir).filter(f => f.endsWith('.js')).sort();
  const uiFiles = files.filter(f => f === '12_ui.js');
  if (uiFiles.length !== 1) throw new Error(`Expected exactly one 12_ui.js in upstream/src, found ${uiFiles.length}`);
  const engineFiles = files.filter(f => f !== '12_ui.js');

  const prep = (name) => {
    let s = readUtf8Lf(resolve(srcDir, name)).split('@VERSION@').join(version);
    if (name.endsWith('12_ui.js')) s = replaceCopy(s, i18n.UI);
    else if (name.endsWith('11_export.js')) s = replaceCopy(s, i18n.EXPORT);
    return s;
  };

  const enLabels = readUtf8Lf(resolve(UPSTREAM, 'app', 'english.js'));
  const namesJs = buildNamesJs(i18n);
  const chLabels = readUtf8Lf(resolve(UPSTREAM, 'app', 'chinese_hans.js'));
  const engineBase = engineFiles.map(prep).join('\n') + '\n' + enLabels + '\n' + namesJs + '\n' + chLabels;
  const uiRaw = prep('12_ui.js').replace(/\n$/, '');
  const css = readUtf8Lf(resolve(UPSTREAM, 'app', 'style.css'));

  return { engineBase, uiRaw, css, version, engineFiles, uiFile: '12_ui.js' };
}

/* --------------------------------------------------------------------- */
/* Anchor-based slicing of upstream/zh-hans/index.html (no line numbers)  */
/* --------------------------------------------------------------------- */

function lineIndexWhere(lines, pred, from = 0, label = 'line') {
  for (let i = from; i < lines.length; i++) {
    if (pred(lines[i], i)) return i;
  }
  throw new Error(`Anchor not found in HTML snapshot: ${label}`);
}

export function extractByAnchors(htmlText) {
  const text = normLf(htmlText);
  const lines = text.split('\n');
  const offsets = new Array(lines.length);
  let pos = 0;
  for (let i = 0; i < lines.length; i++) {
    offsets[i] = pos;
    pos += lines[i].length + 1;
  }
  const lineStart = (idx) => offsets[idx];
  const lineEnd = (idx) => offsets[idx] + lines[idx].length;

  // 1. CSS: <style> ... <style> newline, starts at `:root {` line, ends before `</style>` line
  const styleOpenL = lineIndexWhere(lines, (l) => l.trim() === '<style>', 0, '<style>');
  const cssStartL = lineIndexWhere(lines, (l) => l === ':root {', styleOpenL + 1, ':root {');
  const cssCloseL = lineIndexWhere(lines, (l) => l.trim() === '</style>', cssStartL, '</style>');
  const css = text.slice(lineStart(cssStartL), lineEnd(cssCloseL - 1));

  // 2. Muxer: line containing `var Mp4Muxer=` through last non-blank line before next `</script>`
  const muxStartL = lineIndexWhere(lines, (l) => l.includes('var Mp4Muxer='), 0, 'var Mp4Muxer=');
  const muxCloseL = lineIndexWhere(lines, (l) => l.trim() === '</script>', muxStartL, 'muxer </script>');
  let muxEndL = muxCloseL - 1;
  while (muxEndL > muxStartL && lines[muxEndL] === '') muxEndL--;
  const muxer = text.slice(lineStart(muxStartL), lineEnd(muxEndL));

  // 3. Engine: `/* ====` block whose banner is `JIZURA — util:` up to line before `JIZURA — editor UI` block
  const isBanner = (title) => (l, i) => l.startsWith('/* ====') && (lines[i + 1] || '').includes(title);
  const engStartL = lineIndexWhere(lines, isBanner('JIZURA — util:'), 0, 'JIZURA — util: banner');
  const uiStartL = lineIndexWhere(lines, isBanner('JIZURA — editor UI'), engStartL + 1, 'JIZURA — editor UI banner');
  const engine = text.slice(lineStart(engStartL), lineEnd(uiStartL - 1));

  // 4. UI: UI banner line through last non-blank line before its closing `</script>`
  const uiCloseL = lineIndexWhere(lines, (l) => l.trim() === '</script>', uiStartL, 'ui </script>');
  let uiEndL = uiCloseL - 1;
  while (uiEndL > uiStartL && lines[uiEndL] === '') uiEndL--;
  const ui = text.slice(lineStart(uiStartL), lineEnd(uiEndL));

  return {
    css,
    muxer,
    engine,
    ui,
    lineNumbers: {
      css: [cssStartL + 1, cssCloseL],
      muxer: [muxStartL + 1, muxEndL + 1],
      engine: [engStartL + 1, uiStartL],
      ui: [uiStartL + 1, uiEndL + 1],
    },
    totalLines: lines.length,
  };
}

export function applyEnginePatches(engineBase, patches = ENGINE_PATCHES) {
  const seen = new Set();
  let out = engineBase;
  for (const p of patches) {
    if (!p || typeof p.id !== 'string' || typeof p.apply !== 'function') {
      throw new Error('Invalid engine patch module: expected { id, description, apply }');
    }
    if (seen.has(p.id)) throw new Error(`Duplicate engine patch id: ${p.id}`);
    seen.add(p.id);
    const next = p.apply(out);
    if (typeof next !== 'string' || next.length === 0) throw new Error(`Engine patch ${p.id} returned invalid output`);
    out = next;
  }
  return out;
}

/**
 * Build all core assets in memory and optionally write them to disk.
 * Never mutates upstream sources. Outputs always use LF so builds are
 * byte-identical across platforms and core.autocrlf settings.
 */
export function buildCore({ write = true, quiet = false } = {}) {
  const log = (...args) => { if (!quiet) console.log(...args); };
  const htmlText = readUtf8Lf(HTML_SNAPSHOT);
  const htmlLines = htmlText.split('\n');
  const anchored = extractByAnchors(htmlText);
  const composed = composeFromUpstreamSources();

  // Baseline cross-check: upstream/src composition must equal the HTML anchor baseline byte-for-byte.
  const baselineChecks = [
    ['css', composed.css, anchored.css],
    ['engine', composed.engineBase, anchored.engine],
    ['uiRaw', composed.uiRaw, anchored.ui],
  ];
  for (const [key, fromSrc, fromHtml] of baselineChecks) {
    if (fromSrc !== fromHtml) {
      let i = 0;
      while (i < Math.min(fromSrc.length, fromHtml.length) && fromSrc[i] === fromHtml[i]) i++;
      throw new Error(
        `Baseline mismatch for ${key}: upstream/src composition differs from zh-hans snapshot anchor slice ` +
        `at char ${i} (src=${fromSrc.length} chars, html=${fromHtml.length} chars). ` +
        'Update the upstream snapshot or run npm run extract to inspect.'
      );
    }
  }

  // Cross-check anchor line numbers against historical REGIONS constants (informational + drift visibility).
  const regionMap = { css: REGIONS.css, muxer: REGIONS.muxer, engine: REGIONS.engine, ui: REGIONS.ui };
  for (const key of ['css', 'muxer', 'engine', 'ui']) {
    const [s, e] = anchored.lineNumbers[key];
    const exp = regionMap[key];
    if (s !== exp.start || e !== exp.end) {
      log(`  · anchor drift for ${key}: anchors L${s}-${e} vs legacy REGIONS L${exp.start}-${exp.end} (anchors used)`);
    }
  }

  // Local engine patches are layered strictly on top of the verified baseline.
  const engineLf = applyEnginePatches(composed.engineBase);
  const uiLf = applyLegacyPatches(composed.uiRaw);
  const eol = '\n';

  const lfArtifacts = {
    css: composed.css,
    muxer: anchored.muxer,
    engine: engineLf,
    uiRaw: composed.uiRaw,
    ui: uiLf,
  };

  const artifacts = {};
  const meta = [];
  for (const spec of OUTPUT_FILES) {
    const content = lfArtifacts[spec.key].replace(/\r\n/g, '\n');
    artifacts[spec.file] = content;
    meta.push({
      key: spec.key,
      file: spec.file,
      bytes: Buffer.byteLength(content, 'utf8'),
      lines: content.split(eol).length,
      sha256: sha256(content),
    });
  }

  if (write) {
    for (const m of meta) {
      const out = resolve(ROOT, m.file);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, artifacts[m.file], 'utf8');
    }
  }

  log(`== build-core (${write ? 'write' : 'memory'}) ==`);
  log(`  source: upstream/src (${composed.engineFiles.length} engine modules + ${composed.uiFile}) + app/i18n_zh_hans.py + ${relative(ROOT, HTML_SNAPSHOT)} muxer`);
  log(`  version: ${composed.version}  checkout EOL: ${eol === '\r\n' ? 'CRLF' : 'LF'}`);
  log(`  anchor lines: css L${anchored.lineNumbers.css.join('-')}, muxer L${anchored.lineNumbers.muxer.join('-')}, engine L${anchored.lineNumbers.engine.join('-')}, ui L${anchored.lineNumbers.ui.join('-')} (total ${anchored.totalLines})`);
  log(`  engine baseline matches upstream/src and snapshot slice (${anchored.engine.length} chars)`);
  for (const p of ENGINE_PATCHES) log(`  applied engine patch ${p.id} — ${p.description}`);
  log('  applied legacy UI patches (in-memory applyLegacyPatches)');
  for (const m of meta) log(`  ${write ? 'wrote' : 'built'} ${m.file.padEnd(34)} ${String(m.bytes).padStart(8)} B  sha256 ${m.sha256.slice(0, 16)}…`);
  log('');

  return {
    artifacts,
    lfArtifacts,
    baseline: {
      css: anchored.css,
      muxer: anchored.muxer,
      engine: anchored.engine,
      ui: anchored.ui,
    },
    lineNumbers: anchored.lineNumbers,
    eol,
    meta,
  };
}

function main() {
  const quiet = process.argv.includes('--quiet');
  try {
    buildCore({ write: true, quiet });
  } catch (err) {
    console.error('✗ build-core failed:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
