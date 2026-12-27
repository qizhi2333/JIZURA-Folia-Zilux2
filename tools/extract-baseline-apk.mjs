#!/usr/bin/env node
/**
 * tools/extract-baseline-apk.mjs —— 从**改动前**的旧 APK 提取原始基线
 * ---------------------------------------------------------------------------
 * dist/JIZURA-android-1.2.0.apk（本轮修复前构建）里打包了当时的
 *   assets/public/core/*            → core/ 原文
 *   assets/public/*.html            → 桌面/移动壳页面
 * 用它们作为 .avsync-fix/original/ 的基线，比「反向猜原文」可靠。
 *
 * 用法：node tools/extract-baseline-apk.mjs <apk 路径>
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT = join(ROOT, '.avsync-fix', 'original');
const APK = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'dist', 'JIZURA-android-1.2.0.apk');

if (!existsSync(APK)) {
  console.error('✗ 找不到基线 APK：' + APK);
  process.exit(2);
}

/** 用 PowerShell 的 ZipFile 解出单个条目（避免引入解压依赖）。 */
function extract(entry, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  const ps = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    "$z=[System.IO.Compression.ZipFile]::OpenRead('" + APK + "')",
    "$e=$z.Entries | Where-Object { $_.FullName -eq '" + entry + "' } | Select-Object -First 1",
    "if($e -eq $null){ Write-Output 'NOT_FOUND'; $z.Dispose(); exit 0 }",
    "[System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, '" + dest + "', $true)",
    "$z.Dispose()",
  ].join('; ');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim();
  return out !== 'NOT_FOUND' && existsSync(dest);
}

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();

/* 条目 → 还原到的源码路径 */
const MAP = [
  ['assets/public/core/app.js', 'core/app.js'],
  ['assets/public/core/folia.js', 'core/folia.js'],
  ['assets/public/core/folia/motion.js', 'core/folia/motion.js'],
  ['assets/public/core/folia/background.js', 'core/folia/background.js'],
  ['assets/public/core/host.js', 'core/host.js'],
  ['assets/public/index.html', 'mobile/index.html'],
];

const rows = [];
for (const [entry, rel] of MAP) {
  const dest = join(OUT, rel);
  const ok = extract(entry, dest);
  rows.push({ entry, rel, ok, sha: ok ? sha(dest) : '' });
}

for (const r of rows) {
  console.log((r.ok ? 'OK   ' : 'MISS ') + r.entry + ' → ' + r.rel + (r.ok ? '  ' + r.sha.slice(0, 16) + '…' : ''));
}

/* 打印可核对信息：基线里不应出现本次新增标识 */
const appPath = join(OUT, 'core/app.js');
if (existsSync(appPath)) {
  const t = readFileSync(appPath, 'utf8');
  console.log('');
  console.log('基线 core/app.js 检查：');
  console.log('  contains splitWordTags = ' + t.includes('splitWordTags') + '（应为 false）');
  console.log('  contains lyricOffset   = ' + t.includes('lyricOffset') + '（应为 false）');
  console.log('  contains lastAdvanceEmit = ' + t.includes('lastAdvanceEmit') + '（应为 false）');
}
const foliaPath = join(OUT, 'core/folia.js');
if (existsSync(foliaPath)) {
  const t = readFileSync(foliaPath, 'utf8');
  console.log('基线 core/folia.js 检查：');
  console.log('  contains alignWordTimes = ' + t.includes('alignWordTimes') + '（应为 false）');
  console.log('  contains _fitCache      = ' + t.includes('_fitCache') + '（应为 false）');
}

writeFileSync(join(OUT, 'BASELINE_SOURCE.json'), JSON.stringify({ apk: APK, rows }, null, 1), 'utf8');
