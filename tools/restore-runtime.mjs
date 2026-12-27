#!/usr/bin/env node
/**
 * tools/restore-runtime.mjs —— 从单文件便携版 exe 恢复 Electron 运行时目录
 * ---------------------------------------------------------------------------
 * 单文件 portable.exe 是自解压包，内含完整运行时 + resources/app.asar。
 * 解出来后即可作为 dist/win-unpacked 或 dist/JIZURA-portable 的种子。
 *
 * 用法：node tools/restore-runtime.mjs [--out dist/win-unpacked]
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXE = join(ROOT, 'dist', 'JIZURA-portable-1.2.0.exe');
const outIdx = process.argv.indexOf('--out');
const OUT = outIdx >= 0 ? resolve(process.argv[outIdx + 1]) : join(ROOT, 'dist', 'win-unpacked');

if (!existsSync(EXE)) {
  console.error('✗ 找不到单文件便携版：' + EXE);
  process.exit(2);
}

const SEVEN = [
  join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', '7zip@1.0.0', '7zip-win-x64-1nrf7', 'bin', '7za.exe'),
  join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', '7zip@1.0.0', '7zip-win-x64-me3aj', 'bin', '7za.exe'),
].find((p) => existsSync(p));
if (!SEVEN) { console.error('✗ 找不到 7za.exe'); process.exit(2); }

console.log('从 ' + EXE + ' 恢复运行时 → ' + OUT);
if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

execFileSync(SEVEN, ['x', '-y', '-o' + OUT, EXE], { stdio: 'pipe' });

const REQUIRED = ['JIZURA.exe', 'resources/app.asar', 'icudtl.dat', 'resources.pak'];
let allOk = true;
for (const rel of REQUIRED) {
  const p = join(OUT, rel);
  const ok = existsSync(p);
  if (!ok) allOk = false;
  console.log('  ' + (ok ? '✓' : '✗') + ' ' + rel + (ok ? '  ' + statSync(p).size + ' B' : ''));
}
if (!allOk) { console.error('✗ 恢复不完整'); process.exit(1); }

let files = 0;
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) walk(f); else files++; } };
walk(OUT);
console.log('✓ 运行时已恢复（' + files + ' 个文件）');
