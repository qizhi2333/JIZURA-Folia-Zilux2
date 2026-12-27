#!/usr/bin/env node
/** tools/video-probe.mjs —— 视频背景可行性探针 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MAIN = resolve(__dirname, 'video-probe', 'main.cjs');
const ELECTRON = [process.env.JZ_ELECTRON_EXE || '', resolve(ROOT, '.build-tools', 'electron-runtime', 'electron.exe')].find((p) => p && existsSync(p));
if (!ELECTRON) { console.error('✗ 找不到 Electron'); process.exit(2); }
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(ELECTRON, [MAIN], { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
let out = '', err = '';
child.stdout.on('data', (d) => { out += d.toString('utf8'); });
child.stderr.on('data', (d) => { err += d.toString('utf8'); });
child.on('exit', () => {
  const m = out.match(/JZ_VIDEO_PROBE (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) { console.error('✗ 未捕获结果'); if (err) console.error(err.slice(0, 2000)); process.exit(2); }
  let r;
  try { r = JSON.parse(m[1]); } catch (e) { console.error('✗ 解析失败'); process.exit(2); }
  console.log(JSON.stringify(r, null, 1));
  process.exit(r.error ? 1 : 0);
});
