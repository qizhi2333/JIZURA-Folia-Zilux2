/* 校验最终 APK 的四 ABI 同时包含 sherpa JNI 与 onnxruntime。 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const APK = path.join(ROOT, 'dist', 'JIZURA-android-1.3.3.apk');
const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];
const NAMES = ['libsherpa-onnx-jni.so', 'libonnxruntime.so'];

if (!fs.existsSync(APK)) {
  console.error('FAIL APK 不存在：' + APK);
  process.exit(1);
}

/* 用 PowerShell 的 .NET ZipFile 读取条目，避免额外依赖。 */
const script = `Add-Type -AssemblyName System.IO.Compression.FileSystem
$z=[System.IO.Compression.ZipFile]::OpenRead('${APK.replace(/'/g, "''")}')
$z.Entries | ForEach-Object { $_.FullName }
$z.Dispose()`;
const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
if (r.status !== 0) {
  console.error('FAIL 读取 APK：' + (r.stderr || ''));
  process.exit(1);
}
const entries = (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
let bad = 0;
for (const abi of ABIS) {
  for (const name of NAMES) {
    const want = `lib/${abi}/${name}`;
    const ok = entries.includes(want);
    console.log((ok ? 'OK   ' : 'FAIL ') + want);
    if (!ok) bad++;
  }
}
console.log('native entries=' + entries.filter((e) => e.startsWith('lib/')).length);
console.log(bad ? 'RESULT FAIL ' + bad : 'RESULT PASS');
process.exitCode = bad ? 1 : 0;
