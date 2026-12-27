#!/usr/bin/env node
/**
 * tools/sync-core-public.mjs —— 把 core/ 同步到 mobile/public/core（构建期镜像）
 * 用法：node tools/sync-core-public.mjs
 */
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'core');
const DST = join(ROOT, 'mobile', 'public', 'core');

function cp(a, b) {
  mkdirSync(b, { recursive: true });
  for (const e of readdirSync(a, { withFileTypes: true })) {
    const x = join(a, e.name);
    const y = join(b, e.name);
    if (e.isDirectory()) cp(x, y);
    else copyFileSync(x, y);
  }
}

cp(SRC, DST);
console.log('✓ core/ → mobile/public/core 已同步');
