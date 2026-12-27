#!/usr/bin/env node
/** tools/mobile-bg-check.mjs —— 移动端 bundle 自定义背景验收 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MAIN = resolve(__dirname, 'mobile-bg-check', 'main.cjs');
const DIST = resolve(ROOT, 'mobile', 'dist', 'index.html');
const ELECTRON = [process.env.JZ_ELECTRON_EXE || '', resolve(ROOT, '.build-tools', 'electron-runtime', 'electron.exe')].find((p) => p && existsSync(p));
if (!ELECTRON) { console.error('✗ 找不到 Electron'); process.exit(2); }
if (!existsSync(DIST)) { console.error('✗ 缺少 mobile/dist（先 cd mobile && npm run build）'); process.exit(2); }

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(ELECTRON, [MAIN], { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
let out = '', err = '';
child.stdout.on('data', (d) => { out += d.toString('utf8'); });
child.stderr.on('data', (d) => { err += d.toString('utf8'); });
child.on('error', (e) => { console.error('✗ 启动失败：' + e.message); process.exit(2); });
child.on('exit', () => {
  const m = out.match(/JZ_MOBILE_BG (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) { console.error('✗ 未捕获结果'); if (err) console.error(err.slice(0, 2000)); process.exit(2); }
  let r;
  try { r = JSON.parse(m[1]); } catch (e) { console.error('✗ 解析失败：' + e.message); process.exit(2); }
  if (r.error) { console.error('✗ ' + r.error); process.exit(2); }
  let bad = 0;
  console.log('\n== 移动端自定义背景验收 ==');
  for (const c of (r.checks || [])) { if (!c.pass) bad++; console.log((c.pass ? '  ✓ ' : '  ✗ ') + c.name + (c.detail ? '  [' + c.detail + ']' : '')); }
  process.exit(bad ? 1 : 0);
});
