#!/usr/bin/env node
/** tools/check-portable-tree.mjs —— 确认 portable 目录自带完整运行时（可重建 win-unpacked） */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const P = join(ROOT, 'dist', 'JIZURA-portable');
const U = join(ROOT, 'dist', 'win-unpacked');

const REQUIRED = ['JIZURA.exe', 'resources/app.asar', 'icudtl.dat', 'resources.pak', 'snapshot_blob.bin'];

function check(label, base) {
  console.log('== ' + label + ' ==');
  let allOk = true;
  for (const rel of REQUIRED) {
    const p = join(base, rel);
    const ok = existsSync(p);
    if (!ok) allOk = false;
    console.log('  ' + (ok ? '✓' : '✗') + ' ' + rel + (ok ? '  ' + statSync(p).size + ' B' : ''));
  }
  console.log('  ' + (allOk ? '运行时完整' : '运行时缺失'));
  return allOk;
}

const pok = check('JIZURA-portable', P);
const uok = existsSync(U) ? check('win-unpacked', U) : false;
console.log('');
console.log('portable 可独立作为运行时来源: ' + pok);
console.log('win-unpacked 当前存在: ' + uok);
