#!/usr/bin/env node
/** tools/inspect-dist.mjs —— 盘点 dist/ 内容（只读） */
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');

if (!existsSync(DIST)) {
  console.log('dist/ 不存在');
  process.exit(0);
}

console.log('== dist/ 内容 ==');
const entries = readdirSync(DIST, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
for (const e of entries) {
  const p = join(DIST, e.name);
  const st = statSync(p);
  if (e.isDirectory()) {
    let files = 0, bytes = 0;
    const walk = (d) => {
      for (const c of readdirSync(d, { withFileTypes: true })) {
        const f = join(d, c.name);
        if (c.isDirectory()) walk(f);
        else { files++; bytes += statSync(f).size; }
      }
    };
    walk(p);
    console.log('  [DIR]  ' + e.name.padEnd(24) + files + ' files, ' + (bytes / 1048576).toFixed(1) + ' MB');
  } else {
    console.log('         ' + e.name.padEnd(34) + (st.size / 1048576).toFixed(1).padStart(8) + ' MB   ' +
      st.mtime.toISOString().slice(0, 19).replace('T', ' '));
  }
}

console.log('');
console.log('== 关键子路径 ==');
const CHECKS = [
  'JIZURA-portable/JIZURA.exe',
  'JIZURA-portable/resources/app.asar',
  'win-unpacked/JIZURA.exe',
  'win-unpacked/resources/app.asar',
];
for (const rel of CHECKS) {
  const p = join(DIST, rel);
  if (existsSync(p)) {
    const st = statSync(p);
    const h = createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();
    console.log('  OK   ' + rel.padEnd(38) + (st.size / 1048576).toFixed(1) + ' MB  ' + st.mtime.toISOString().slice(0, 19).replace('T', ' ') + '  ' + h.slice(0, 16) + '…');
  } else {
    console.log('  MISS ' + rel);
  }
}
