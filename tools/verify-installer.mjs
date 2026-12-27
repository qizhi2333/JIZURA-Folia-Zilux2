#!/usr/bin/env node
/**
 * tools/verify-installer.mjs —— 校验安装包 / 单文件便携版里装的是新代码
 * ---------------------------------------------------------------------------
 * electron-builder 的产物是自解压 exe，asar 被封在压缩流里。
 * 做法：用 7z 列出并抽取 resources/app.asar，再核对里面的 core 文件哈希。
 *
 * 依赖：electron-builder 自带的 7za（.build-tools 或 electron-builder Cache）。
 * 用法：node tools/verify-installer.mjs
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();

/* 找 7za 可执行文件 */
const SEVEN_ZIP_CANDIDATES = [
  join(ROOT, '.build-tools', 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'),
  join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', '7zip@1.0.0', '7zip-win-x64-1nrf7', 'bin', '7za.exe'),
  join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', '7zip@1.0.0', '7zip-win-x64-me3aj', 'bin', '7za.exe'),
];
let sevenZip = null;
for (const c of SEVEN_ZIP_CANDIDATES) if (existsSync(c)) { sevenZip = c; break; }
if (!sevenZip) {
  /* 兜底：在 electron-builder cache 下递归找 */
  const base = join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache');
  if (existsSync(base)) {
    const walk = (d, depth) => {
      if (sevenZip || depth > 4) return;
      for (const e of require('node:fs').readdirSync(d, { withFileTypes: true })) {
        const f = join(d, e.name);
        if (e.isDirectory()) walk(f, depth + 1);
        else if (/^7za?\.exe$/i.test(e.name)) { sevenZip = f; return; }
      }
    };
    walk(base, 0);
  }
}
if (!sevenZip) {
  console.error('✗ 找不到 7za.exe（electron-builder 的 7zip 组件），无法解包校验');
  process.exit(2);
}
console.log('7za: ' + sevenZip);

const TARGETS = [
  ['安装版', join(DIST, 'JIZURA-Setup-1.2.0.exe')],
  ['单文件便携版', join(DIST, 'JIZURA-portable-1.2.0.exe')],
];

let failures = 0;
const ok = (m) => console.log('  ✓ ' + m);
const bad = (m) => { failures++; console.error('  ✗ ' + m); };

for (const [label, exe] of TARGETS) {
  console.log('\n== ' + label + ' ==');
  if (!existsSync(exe)) { bad('缺少 ' + exe); continue; }
  console.log('  ' + exe + '  ' + (statSync(exe).size / 1048576).toFixed(1) + ' MB  sha256=' + sha(exe).slice(0, 16) + '…');

  const tmp = mkdtempSync(join(tmpdir(), 'verify-inst-'));
  try {
    /* 列出内容，找 app.asar */
    let listing = '';
    try {
      listing = execFileSync(sevenZip, ['l', '-ba', exe], { encoding: 'latin1', maxBuffer: 32 * 1024 * 1024 });
    } catch (e) {
      bad('7za 无法列出该文件：' + (e.message || e));
      continue;
    }
    const asarLine = listing.split('\n').find((l) => /app\.asar/i.test(l));
    if (!asarLine) { bad('包里找不到 app.asar'); continue; }
    /* 7z 列表里文件名是最后一列 */
    const asarEntry = asarLine.trim().split(/\s+/).pop();
    ok('找到 asar 条目：' + asarEntry);

    execFileSync(sevenZip, ['x', '-y', '-o' + tmp, exe, asarEntry], { stdio: 'pipe' });
    const extracted = join(tmp, asarEntry.replace(/\//g, '\\'));
    if (!existsSync(extracted)) { bad('解包后未找到 ' + extracted); continue; }
    const asarSize = statSync(extracted).size;
    ok('app.asar 已解出：' + asarSize + ' B');

    /* asar 里的 core 文件与源码逐字节比对 */
    const buf = readFileSync(extracted);
    const PAIRS = [
      ['core/app.js', 'core/app.js'],
      ['core/folia.js', 'core/folia.js'],
      ['core/custom-bg.js', 'core/custom-bg.js'],
      ['core/folia/background.js', 'core/folia/background.js'],
      ['renderer/bg-ui.js', 'desktop/renderer/bg-ui.js'],
      ['renderer/bg-ui.css', 'desktop/renderer/bg-ui.css'],
      ['renderer/legacy-ui.js', 'desktop/renderer/legacy-ui.js'],
    ];
    for (const [entry, rel] of PAIRS) {
      const src = readFileSync(join(ROOT, rel));
      if (buf.indexOf(src) >= 0) ok(entry + ' 与源码逐字节一致（' + src.length + ' B）');
      else bad(entry + ' 与源码不一致（asar 内是旧内容）');
    }
    /* 本轮性能修复的标记 */
    const text = buf.toString('latin1');
    if (text.includes('ditherTile')) ok('含本轮抖动平铺优化（ditherTile）');
    else bad('缺少 ditherTile —— 是性能优化前的版本');
    if (text.includes('readLatency')) ok('含上一轮音频延迟补偿（readLatency）');
    else bad('缺少 readLatency');
    if (text.includes('customPhoto') && text.includes('custom-bg')) ok('含自定义背景（customPhoto / custom-bg）');
    else bad('缺少自定义背景模块');
    /* JPG 支持：过滤器必须把 image/* 展开出 jpg，且 MIME 表里有 .jpg */
    if (text.includes('jpg') && text.includes('image/jpeg')) ok('含 JPG 支持（image/jpeg + jpg 扩展名）');
    else bad('缺少 JPG 支持 —— 打开文件对话框可能过滤掉 .jpg');
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

console.log('');
if (failures) { console.error('✗ 校验失败 ' + failures + ' 项'); process.exit(1); }
console.log('✓ 两个安装产物均含最新代码');
