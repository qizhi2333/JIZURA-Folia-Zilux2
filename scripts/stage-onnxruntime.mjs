#!/usr/bin/env node
/* 把 lib-onnx AAR 里的 libonnxruntime.so 复制到 app/src/main/jniLibs/。
 *
 * 背景：com.bihe0832.android:lib-sherpa-onnx:6.25.21 的 AAR 只包含
 * libsherpa-onnx-jni.so；它运行时 dlopen("libonnxruntime.so")，而该库由
 * 依赖 lib-onnx:6.16.7 提供。只把 sherpa AAR 放进 libs/ 会得到
 * "dlopen failed: library libonnxruntime.so not found"。
 *
 * 用法：node scripts/stage-onnxruntime.mjs [--aar=path/to/lib-onnx.aar]
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AAR = process.argv.slice(2).find((a) => a.startsWith('--aar='))?.slice(6)
  || join(ROOT, '.build-tools', 'android-asr', 'lib-onnx-6.16.7.aar');
const OUT = join(ROOT, 'mobile', 'android', 'app', 'src', 'main', 'jniLibs');
const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];

if (!existsSync(AAR)) {
  console.error('✗ 找不到 lib-onnx AAR：' + AAR);
  process.exit(1);
}

const zip = join(ROOT, '.build-tools', 'android-asr', '.onnx-extract.zip');
cpSync(AAR, zip);
const staging = join(ROOT, '.build-tools', 'android-asr', '.onnx-extract');
mkdirSync(staging, { recursive: true });

/* PowerShell Expand-Archive 是 Windows 上无需额外依赖的解压方式。 */
execFileSync('powershell.exe', [
  '-NoProfile', '-Command',
  `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${staging.replace(/'/g, "''")}' -Force`,
], { stdio: 'inherit' });

for (const abi of ABIS) {
  const src = join(staging, 'jni', abi, 'libonnxruntime.so');
  if (!existsSync(src)) {
    console.error('✗ AAR 缺少 ' + abi + '/libonnxruntime.so');
    process.exitCode = 1;
    continue;
  }
  const dstDir = join(OUT, abi);
  mkdirSync(dstDir, { recursive: true });
  cpSync(src, join(dstDir, 'libonnxruntime.so'));
  console.log('✓ ' + abi + '/libonnxruntime.so  ' + readFileSync(src).length + ' bytes');
}

writeFileSync(join(OUT, 'README.txt'),
  'libonnxruntime.so 来源于 com.bihe0832.android:lib-onnx:6.16.7（sherpa-onnx 的运行时依赖）。\n',
  'utf8');
