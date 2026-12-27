#!/usr/bin/env node
/**
 * tools/portable-smoke.mjs —— 便携版真实启动冒烟
 * ---------------------------------------------------------------------------
 * 直接启动 dist/JIZURA-portable/JIZURA.exe（--smoke-export 模式），验证：
 *   ① 窗口能起来、core/ 经典脚本全部加载（含 folia.js + 20 模式）
 *   ② Folia 面板 DOM 已挂载（#foliaPanel / #btnFoliaRandom）
 *   ③ 切到 Folia 模式后能真实导出 MP4
 *
 * 用法：node tools/portable-smoke.mjs
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const EXE = join(ROOT, 'dist', 'JIZURA-portable', 'JIZURA.exe');
if (!existsSync(EXE)) { console.error('✗ 找不到便携版: ' + EXE); process.exit(1); }

const OUT = join(ROOT, '.folia-check', 'portable');
mkdirSync(OUT, { recursive: true });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const foliaIdx = process.argv.indexOf('--folia');
const FOLIA_MODE = foliaIdx >= 0 ? (process.argv[foliaIdx + 1] || 'sonnet') : null;
const extraArgs = FOLIA_MODE ? [`--smoke-folia=${FOLIA_MODE}`] : [];

const child = spawn(EXE, ['--smoke-export', `--smoke-out=${OUT}`, '--smoke-res=360', '--smoke-fps=24', ...extraArgs], {
  cwd: dirname(EXE),
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let out = '', err = '';
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { err += d; });

const timer = setTimeout(() => {
  try { child.kill('SIGKILL'); } catch (e) {}
}, 90000);
const code = await new Promise((r) => child.on('exit', (c, s) => r(c == null ? s : c)));
clearTimeout(timer);

const m = /JZ_SMOKE_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/.exec(out);
let result = null;
if (m) { try { result = JSON.parse(m[1]); } catch (e) {} }
/* 探针由主进程从 webContents 求值后并入结果（renderer console 在 Windows 上不进 stdio） */
const probe = result && result.foliaProbe ? result.foliaProbe : null;
const foliaAttached = result ? !!result.foliaAttached : false;

console.log('exit=' + code);
if (result) {
  console.log('冒烟结果: ' + JSON.stringify(result, null, 2));
} else {
  console.log('--- stdout tail ---');
  console.log(out.slice(-1500));
  console.log('--- stderr tail ---');
  console.log(err.slice(-1500));
}

/* 校验产物 */
const files = existsSync(OUT) ? readdirSync(OUT) : [];
console.log('输出目录文件: ' + (files.length ? files.join(', ') : '(空)'));
if (probe) console.log('Folia 面板探针: ' + JSON.stringify(probe));
console.log('Folia 渲染挂载: ' + (foliaAttached ? 'YES' : 'NO'));

const bad = [];
if (!result) bad.push('未拿到 JZ_SMOKE_RESULT');
else if (!result.ok) bad.push('冒烟失败: ' + (result.error || result.fileError || '?'));

const mp4 = files.find((f) => f.endsWith('.mp4'));
if (mp4) {
  const p = join(OUT, mp4);
  const size = statSync(p).size;
  const head = readFileSync(p).subarray(0, 12).toString('latin1');
  console.log('MP4: ' + mp4 + ' ' + size + ' B, head=' + JSON.stringify(head));
  if (!head.includes('ftyp')) bad.push('MP4 头非法');
  if (size < 2000) bad.push('MP4 过小');
} else {
  bad.push('没有 MP4 产物');
}

if (FOLIA_MODE) {
  if (!probe) bad.push('未拿到 Folia 面板探针（面板可能没挂载）');
  else {
    if (!probe.panel) bad.push('Folia 面板未挂载');
    if (!probe.randomBtn) bad.push('Folia 随机按钮未挂载');
    if (probe.runtimeModes < 20) bad.push('Folia 运行时模式数 ' + probe.runtimeModes + ' < 20');
  }
  if (!foliaAttached) bad.push('plan.folia 未挂载（渲染层没接管）');
}

if (bad.length) {
  console.error('\n✗ 便携版冒烟失败:');
  for (const b of bad) console.error('  - ' + b);
  process.exit(1);
}
console.log('\n✓ 便携版启动 + 导出通过');
