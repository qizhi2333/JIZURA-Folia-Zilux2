#!/usr/bin/env node
/**
 * tools/folia-shots.mjs —— 真实 Electron 渲染 20 个 Folia 模式并输出 PNG 截图
 * 用法：node tools/folia-shots.mjs [--out DIR]
 */
import { existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? resolve(args[outIdx + 1]) : __dirname;
mkdirSync(OUT, { recursive: true });

const cands = [
  process.env.JZ_ELECTRON_EXE || '',
  resolve(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
  resolve(ROOT, '.build-tools', 'electron-runtime', 'electron.exe'),
].filter(Boolean);
const electron = cands.find((p) => existsSync(p));
if (!electron) { console.error('✗ 找不到 electron.exe'); process.exit(2); }

const main = resolve(__dirname, 'folia-shots-main.cjs');
if (!existsSync(main)) { console.error('✗ 缺少 ' + main); process.exit(2); }

const env = { ...process.env, FOLIA_SHOTS_OUT: OUT };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electron, [main], { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
let stdout = '', stderr = '';
child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
child.on('error', (e) => { console.error('✗ 启动失败: ' + e.message); process.exit(2); });
child.on('exit', (code) => {
  const m = stdout.match(/JZ_FOLIA_SHOTS (\{[\s\S]*\})\s*(?:\r?\n|$)/);
  if (!m) {
    console.error('✗ 未捕获 JZ_FOLIA_SHOTS (exit=' + code + ')');
    console.error(stderr.slice(-1500));
    process.exit(2);
  }
  let r;
  try { r = JSON.parse(m[1]); } catch (e) { console.error('✗ 结果解析失败: ' + e.message); process.exit(2); }
  writeFileSync(join(OUT, 'folia-shots.json'), JSON.stringify(r, null, 2), 'utf8');
  if (r.error) { console.error('✗ ' + r.error); process.exit(2); }
  console.log('== Folia Electron 截图结果 (' + r.width + '×' + r.height + ') ==');
  let bad = 0;
  for (const m2 of r.modes) {
    const kb = Math.round(statSync(m2.file).size / 1024);
    const ok = m2.deterministic && m2.diffSamples > 20;
    if (!ok) bad++;
    console.log(
      `  ${m2.id.padEnd(10)} ${String(m2.name).padEnd(6)} ${kb.toString().padStart(4)}KB  t=${m2.t}  det=${m2.deterministic}  diff=${m2.diffSamples}  ${ok ? 'ok' : '⚠'}`,
    );
  }
  console.log('  sonnet 时间序列: ' + r.sonnetSeq.map((s) => `t=${s.t}:${s.hash}`).join('  '));
  console.log('  全部通过: ' + (bad === 0) + '  模式数: ' + r.modes.length);
  process.exit(bad === 0 ? 0 : 1);
});
