#!/usr/bin/env node
/**
 * tools/publish-apk.mjs —— 把构建出的 APK 复制到 dist/ 分发位置
 * 用法：node tools/publish-apk.mjs
 */
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'mobile', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const DST = join(ROOT, 'dist', 'JIZURA-android-1.2.0-fixed.apk');

if (!existsSync(SRC)) {
  console.error('✗ 找不到 APK：' + SRC);
  process.exit(1);
}
copyFileSync(SRC, DST);
const sha = createHash('sha256').update(readFileSync(DST)).digest('hex').toUpperCase();
console.log('✓ APK 已发布：' + DST);
console.log('  ' + statSync(DST).size + ' B  sha256=' + sha);
