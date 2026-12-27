#!/usr/bin/env node
/**
 * tools/verify-builds.mjs —— 校验最终打包产物里确实是本轮修复后的代码
 * ---------------------------------------------------------------------------
 * 检查项：
 *   1. 桌面便携版 app.asar：core/app.js、core/folia.js、legacy-ui.js、index.html
 *   2. Android APK：assets/public/core/*、assets/public/assets/*.js
 *   3. 所有产物里的核心文件与源码逐字节一致
 *
 * 用法：node tools/verify-builds.mjs
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, '.avsync-fix', '_verify-builds');
const sha = (b) => createHash('sha256').update(b).digest('hex').toUpperCase();
const shaFile = (p) => sha(readFileSync(p));

let failures = 0;
const ok = (m) => console.log('  ✓ ' + m);
const bad = (m) => { failures++; console.error('  ✗ ' + m); };

/* ------------------------------------------------------------ 桌面便携版 */
function checkPortable() {
  console.log('== 桌面便携版（app.asar）==');
  const asar = join(ROOT, 'dist', 'JIZURA-portable', 'resources', 'app.asar');
  if (!existsSync(asar)) { bad('缺少 ' + asar); return; }

  /* asar 是「JSON 头 + 拼接内容」；按文件名定位后直接比对源码字节。
     这里用 asar 官方格式的简化解析：在原始 buffer 中按文件名与 size 搜索。 */
  const buf = readFileSync(asar);
  const checks = [
    ['core/app.js', 'core/app.js'],
    ['core/folia.js', 'core/folia.js'],
    ['core/folia/motion.js', 'core/folia/motion.js'],
    ['renderer/legacy-ui.js', 'desktop/renderer/legacy-ui.js'],
    ['renderer/index.html', 'desktop/renderer/index.html'],
  ];
  for (const [nameInAsar, rel] of checks) {
    const src = readFileSync(join(ROOT, rel));
    const idx = buf.indexOf(src);
    if (idx >= 0) ok(nameInAsar + ' 与源码逐字节一致（' + src.length + 'B）');
    else bad(nameInAsar + ' 在 asar 里找不到与源码一致的内容');
  }
  /* 反向：asar 里不应还残留旧版的标志性片段 */
  const text = buf.toString('latin1');
  const stale = [];
  if (text.includes('ctx: null, src: null, startAt: 0, base: 0, rate: 1, gain: null, vol: 0.8, muted: false,') &&
      !text.includes('readLatency')) stale.push('旧版 AP 音频时钟');
  if (!text.includes('lyricOffset')) stale.push('缺少 lyricOffset');
  if (stale.length) bad('asar 仍是旧代码：' + stale.join('、'));
  else ok('asar 含新代码标记（readLatency / lyricOffset）');
}

/* ------------------------------------------------------------ Android APK */
function unzip(apk, entry, dest) {
  const ps = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    "$z=[System.IO.Compression.ZipFile]::OpenRead('" + apk + "')",
    "$e=$z.Entries | Where-Object { $_.FullName -eq '" + entry + "' } | Select-Object -First 1",
    "if($e -ne $null){ [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, '" + dest + "', $true) }",
    '$z.Dispose()',
  ].join('; ');
  mkdirSync(dirname(dest), { recursive: true });
  execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'pipe' });
  return existsSync(dest);
}

function checkApk() {
  console.log('');
  console.log('== Android APK ==');
  const apk = join(ROOT, 'mobile', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  if (!existsSync(apk)) { bad('缺少 APK：' + apk); return; }
  console.log('  APK: ' + apk + '  ' + readFileSync(apk).length + 'B  sha256=' + shaFile(apk));

  const pairs = [
    ['assets/public/core/app.js', 'core/app.js'],
    ['assets/public/core/folia.js', 'core/folia.js'],
    ['assets/public/core/folia/motion.js', 'core/folia/motion.js'],
  ];
  for (const [entry, rel] of pairs) {
    const dest = join(TMP, entry.replace(/\//g, '_'));
    if (!unzip(apk, entry, dest)) { bad('APK 内缺少 ' + entry); continue; }
    const a = shaFile(dest);
    const b = shaFile(join(ROOT, rel));
    if (a === b) ok(entry + ' 与源码一致');
    else bad(entry + ' 与源码不一致（' + a.slice(0, 12) + ' vs ' + b.slice(0, 12) + '）');
  }

  /* 前端 bundle：确认含新动作 */
  const bundleEntry = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem;' +
    "$z=[System.IO.Compression.ZipFile]::OpenRead('" + apk + "');" +
    "$z.Entries | Where-Object { $_.FullName -like 'assets/public/assets/*.js' } | ForEach-Object { $_.FullName };" +
    '$z.Dispose()',
  ], { encoding: 'utf8' }).trim().split('\n')[0].trim();
  if (!bundleEntry) { bad('APK 内找不到前端 bundle'); return; }
  const dest = join(TMP, 'bundle.js');
  unzip(apk, bundleEntry, dest);
  const bundle = readFileSync(dest, 'utf8');
  const markers = {
    setLyricOffset: '歌词偏移动作',
    outputLatency: '音频输出延迟补偿',
    armed: 'resume 期间时钟保护',
  };
  for (const [k, label] of Object.entries(markers)) {
    if (bundle.includes(k)) ok('bundle 含 ' + label + '（' + k + '）');
    else bad('bundle 缺少 ' + label + '（' + k + '）');
  }
  console.log('  bundle: ' + bundleEntry + '  ' + bundle.length + 'B');
}

rmSync(TMP, { recursive: true, force: true });
checkPortable();
checkApk();

console.log('');
if (failures) {
  console.error('✗ 产物校验失败 ' + failures + ' 项');
  process.exit(1);
}
console.log('✓ 两端产物均含本轮修复代码');
