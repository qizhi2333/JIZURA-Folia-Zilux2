#!/usr/bin/env node
/** tools/workspace-report.mjs —— 工作区交付物总览 */
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();
const size = (p) => statSync(p).size;

console.log('== 交付产物 ==');
const ARTIFACTS = [
  ['Windows 便携版', 'dist/JIZURA-portable/JIZURA.exe'],
  ['Android APK', 'dist/JIZURA-android-1.2.0-fixed.apk'],
];
for (const [label, rel] of ARTIFACTS) {
  const p = join(ROOT, rel);
  if (existsSync(p)) console.log('  ' + label.padEnd(16) + rel + '\n' + ' '.repeat(20) + size(p) + ' B  sha256=' + sha(p));
  else console.log('  ' + label.padEnd(16) + rel + '  （缺失）');
}

console.log('');
console.log('== 四件套 (.avsync-fix) ==');
const FOUR = [
  ['改动副本目录', '.avsync-fix/modified'],
  ['原始基线目录', '.avsync-fix/original'],
  ['补丁', '.avsync-fix/DIFF.patch'],
  ['回滚脚本', '.avsync-fix/ROLLBACK.sh'],
  ['验证记录', '.avsync-fix/VERIFICATION.txt'],
];
for (const [label, rel] of FOUR) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) { console.log('  ' + label.padEnd(14) + rel + '  （缺失）'); continue; }
  const isDir = statSync(p).isDirectory();
  if (isDir) {
    let n = 0;
    const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) walk(f); else n++; } };
    walk(p);
    console.log('  ' + label.padEnd(14) + rel + '  (' + n + ' files)');
  } else {
    console.log('  ' + label.padEnd(14) + rel + '  ' + size(p) + ' B  sha256=' + sha(p));
  }
}

console.log('');
console.log('== 本轮新增/修改的核心文件 ==');
const CORE = [
  'core/app.js', 'core/folia.js', 'core/folia/background.js',
  'desktop/renderer/legacy-ui.js', 'desktop/renderer/index.html',
  'mobile/src/engine/audioPlayer.ts', 'mobile/src/engine/engineStore.ts',
  'mobile/src/features/TimelineCanvas.tsx', 'mobile/src/tabs/LyricsTab.tsx',
];
for (const rel of CORE) {
  const p = join(ROOT, rel);
  if (existsSync(p)) console.log('  ' + rel.padEnd(44) + size(p) + ' B  ' + sha(p).slice(0, 16) + '…');
}
