#!/usr/bin/env node
/**
 * tools/packaged-files-test.mjs
 * Pure Node guard test: every local module required by main-process entry files and every
 * <script src> referenced by desktop/renderer/index.html must be packaged by electron-builder.yml.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = path.join(ROOT, 'desktop');

function parseSimpleFilesList(ymlText) {
  const lines = ymlText.split(/\r?\n/);
  const out = [];
  let inFiles = false;
  for (const line of lines) {
    if (/^files:\s*$/.test(line)) { inFiles = true; continue; }
    if (inFiles && /^[A-Za-z_][\w-]*:/.test(line)) break;
    if (inFiles) {
      const m = line.match(/^\s*-\s+(.+?)\s*(?:#.*)?$/);
      if (m) out.push(m[1].replace(/^['"]|['"]$/g, ''));
    }
  }
  return out;
}

function patternToRegExp(pattern) {
  // electron-builder glob subset: ** = any depth, * = within one segment
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        i++;
        if (pattern[i + 1] === '/') { i++; re += '(?:.*/)?'; } else { re += '.*'; }
      } else {
        re += '[^/]*';
      }
    } else if ('\\.^$+?()[]{}|'.includes(c)) {
      re += '\\' + c;
    } else {
      re += c;
    }
  }
  return new RegExp('^' + re + '$');
}

function isMatched(relPath, patterns) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return patterns.some((p) => patternToRegExp(p.replace(/\\/g, '/')).test(norm));
}

function existsAnyLocal(baseNoExt) {
  const candidates = [
    baseNoExt,
    baseNoExt + '.js',
    baseNoExt + '.cjs',
    baseNoExt + '.mjs',
    baseNoExt + '.py',
    path.join(baseNoExt, 'index.js'),
    path.join(baseNoExt, 'index.cjs'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

const ymlPath = path.join(ROOT, 'electron-builder.yml');
assert.ok(fs.existsSync(ymlPath), 'root electron-builder.yml must be tracked and present');
const patterns = parseSimpleFilesList(fs.readFileSync(ymlPath, 'utf8'));
assert.ok(patterns.length > 10, 'electron-builder.yml files list parsed non-empty');

const missing = [];
let checkedMain = 0;

// 1. Top-level local requires in desktop/main.js
const mainSrc = fs.readFileSync(path.join(DESKTOP, 'main.js'), 'utf8');
for (const m of mainSrc.matchAll(/require\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)) {
  const spec = m[1];
  const resolved = existsAnyLocal(path.join(DESKTOP, spec));
  assert.ok(resolved, `main.js requires missing local module ./${spec}`);
  const relAsar = path.relative(DESKTOP, resolved).replace(/\\/g, '/');
  // Stage layout: desktop/main.js is at asar root, desktop/core is at asar root/core
  const relInStage = relAsar.startsWith('core/') ? relAsar : relAsar;
  checkedMain++;
  if (!isMatched(relInStage, patterns)) missing.push(`main.js require ./${spec} -> ${relAsar}`);
}

// 2. Renderer index.html <script src="...">
// In packaged asar: renderer entry is renderer/index.html (desktop/renderer/index.html staged at root).
// In dev mode: entry is desktop/renderer/index.html; both resolve ../../core/x to /core/x after URL normalization.
const indexHtml = fs.readFileSync(path.join(DESKTOP, 'renderer', 'index.html'), 'utf8');
const BUILD_CORE_GENERATED = new Set([
  'renderer/legacy-ui.js',
  'renderer/legacy-ui.raw.js',
  'core/engine.js',
  'core/mp4-muxer.js',
  'core/tokens.css',
]);
let checkedScripts = 0;
for (const m of indexHtml.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/g)) {
  const src = m[1].split('?')[0];
  if (/^https?:\/\//i.test(src)) continue;
  // Emulate browser URL resolution from packaged entry /renderer/index.html
  const urlResolved = new URL(src, 'app://jizura/renderer/index.html');
  const relAsar = decodeURIComponent(urlResolved.pathname).replace(/^\/+/, '');
  // On-disk source location (for existence check): core/* lives at ROOT/core/*, renderer/* at desktop/renderer/*
  const absOnDisk = relAsar.startsWith('core/')
    ? path.join(ROOT, relAsar)
    : path.join(DESKTOP, relAsar);
  checkedScripts++;
  if (!isMatched(relAsar, patterns)) {
    missing.push(`index.html script ${src} -> ${relAsar} not matched by electron-builder.yml files`);
  } else if (!fs.existsSync(absOnDisk) && !BUILD_CORE_GENERATED.has(relAsar)) {
    missing.push(`index.html script source missing on disk: ${src} (expected ${relAsar})`);
  }
}

// 3. video-compress service registration in main.js & menu entry
const videoCompressPath = path.join(DESKTOP, 'video-compress.js');
if (fs.existsSync(videoCompressPath)) {
  assert.ok(mainSrc.includes("require('./video-compress')"), 'main.js must require ./video-compress when desktop/video-compress.js exists');
  assert.ok(mainSrc.includes('videoCompress.register('), 'main.js must call videoCompress.register(...)');
  const menuSrc = fs.readFileSync(path.join(DESKTOP, 'menu.js'), 'utf8');
  assert.ok(menuSrc.includes("'vcompress-file'"), "menu.js must include the 'vcompress-file' menu command");
}

// 4. extraResources must not bundle model weights
const yml = fs.readFileSync(ymlPath, 'utf8');
const extraBlock = (yml.match(/extraResources:[\s\S]*?(?=\n[a-zA-Z]+:|$)/) || [''])[0];
assert.ok(!/\.onnx/i.test(extraBlock), 'extraResources must not include .onnx model weights');
assert.ok(!/tokens\.txt/i.test(extraBlock), 'extraResources must not include model tokens.txt');

assert.deepEqual(missing, [], 'Unpackaged files referenced by main/index.html:\n' + missing.join('\n'));
console.log(`PACKAGED FILES TEST PASS: checked ${checkedMain} main.js local requires and ${checkedScripts} index.html script tags; zero unpackaged references, zero bundled models.`);
