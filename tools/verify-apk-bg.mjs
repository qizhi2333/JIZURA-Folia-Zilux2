#!/usr/bin/env node
/** tools/verify-apk-bg.mjs —— 确认 APK 内包含自定义背景模块与面板代码 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APK = join(ROOT, 'dist', 'JIZURA-android-1.2.0-fixed.apk');
const SEVEN_ZIP = [
  join(ROOT, '.build-tools', 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'),
  join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', '7zip@1.0.0', '7zip-win-x64-1nrf7', 'bin', '7za.exe'),
  join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', '7zip@1.0.0', '7zip-win-x64-me3aj', 'bin', '7za.exe'),
].find((p) => existsSync(p));

if (!existsSync(APK)) { console.error('✗ 找不到 APK：' + APK); process.exit(2); }
if (!SEVEN_ZIP) { console.error('✗ 找不到 7za.exe'); process.exit(2); }

console.log('APK: ' + APK);
console.log('  ' + (statSync(APK).size / 1048576).toFixed(1) + ' MB  sha256=' +
  createHash('sha256').update(readFileSync(APK)).digest('hex').toUpperCase().slice(0, 16) + '…');

const listing = execFileSync(SEVEN_ZIP, ['l', '-ba', APK], { encoding: 'latin1', maxBuffer: 64 * 1024 * 1024 });
/* 7z 在 Windows 下列出的是反斜杠路径，统一成正斜杠再比对 */
const files = listing.split(/\r?\n/)
  .map((l) => l.trim().split(/\s+/).pop())
  .filter(Boolean)
  .map((f) => f.replace(/\\/g, '/'));
let failures = 0;
const need = [
  'assets/public/core/custom-bg.js',
  'assets/public/core/app.js',
  'assets/public/core/folia.js',
  'assets/public/index.html',
];
for (const want of need) {
  const hit = files.find((f) => f === want || f.endsWith('/' + want));
  if (hit) console.log('  ✓ ' + want);
  else { failures++; console.error('  ✗ 缺少 ' + want); }
}

const bundle = files.find((f) => /assets\/public\/assets\/index-.*\.js$/.test(f));
if (!bundle) { failures++; console.error('  ✗ 找不到前端 bundle'); }
else console.log('  ✓ ' + bundle.replace(/^.*assets\/public\//, ''));

if (failures) { console.error('\n✗ APK 校验失败 ' + failures + ' 项'); process.exit(1); }
console.log('\n✓ APK 含自定义背景模块');
