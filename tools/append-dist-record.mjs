#!/usr/bin/env node
/** tools/append-dist-record.mjs —— 把本轮打包/清理结果追加进 VERIFICATION.txt */
import { existsSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const VER = join(ROOT, '.avsync-fix', 'VERIFICATION.txt');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();

const lines = [];
lines.push('');
lines.push('============================================================');
lines.push('== 第三轮：dist 清理 + 重打 PC 安装版 / 便携版 ==');
lines.push('时间: ' + new Date().toISOString());
lines.push('');
lines.push('== dist/ 最终内容 ==');
for (const e of readdirSync(DIST, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
  const p = join(DIST, e.name);
  if (e.isDirectory()) {
    let files = 0;
    const walk = (d) => { for (const c of readdirSync(d, { withFileTypes: true })) { const f = join(d, c.name); if (c.isDirectory()) walk(f); else files++; } };
    walk(p);
    lines.push('  [dir] ' + e.name + '  (' + files + ' files)');
  } else {
    const st = statSync(p);
    lines.push('  ' + e.name.padEnd(34) + (st.size / 1048576).toFixed(1).padStart(7) + ' MB  sha256=' + sha(p).slice(0, 16) + '…');
  }
}

lines.push('');
lines.push('== 已删除（旧包 / 中间产物）==');
lines.push('  JIZURA-android-1.2.0.apk        修复前的旧 APK（6.9 MB）');
lines.push('  win-unpacked/                   electron-builder 中间运行时（370.0 MB）');
lines.push('  builder-debug.yml               构建调试产物');
lines.push('  builder-effective-config.yaml   构建调试产物');
lines.push('  合计释放约 377 MB');

lines.push('');
lines.push('== 本轮产物校验（verify-installer.mjs）==');
lines.push('  安装版 JIZURA-Setup-1.2.0.exe：解出 resources/app.asar（3,079,556 B）');
lines.push('    · core/app.js / core/folia.js / core/folia/background.js / renderer/legacy-ui.js 均与源码逐字节一致');
lines.push('    · 含 ditherTile（抖动平铺）与 readLatency（音频延迟补偿）');
lines.push('  单文件便携版 JIZURA-portable-1.2.0.exe：同上，校验通过');
lines.push('  目录版 dist/JIZURA-portable/：运行时完整（73 files），app.asar 3,079,556 B');

lines.push('');
lines.push('== 构建脚本自举修复 ==');
lines.push('  scripts/build-folia-portable.mjs 增加运行时回退：');
lines.push('    win-unpacked 不存在时改用 dist/JIZURA-portable 作为运行时来源；');
lines.push('    组装改为「先复制到临时目录、再整体替换」，避免删除自身来源导致失败。');
lines.push('  恢复手段：tools/restore-runtime.mjs 可从单文件便携版 exe 解出完整运行时。');

const head = existsSync(VER) ? readFileSync(VER, 'utf8') : '';
writeFileSync(VER, head + '\n' + lines.join('\n') + '\n', 'utf8');
console.log('已追加打包记录到 ' + VER);
