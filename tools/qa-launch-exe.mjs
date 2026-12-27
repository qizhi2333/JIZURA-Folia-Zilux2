#!/usr/bin/env node
/**
 * tools/qa-launch-exe.mjs —— 实际启动**打包产出的 exe** 并验证它能打开。
 * ---------------------------------------------------------------------------
 * 用产出的 exe 跑一次「冒烟导出」（--smoke-export）：能打印 JZ_SMOKE_RESULT
 * 且 ok:true，即证明该 exe 能真正启动、加载渲染进程、跑通导出（= 能打开可用）。
 *
 * 环境坑（见 desktop/main.js 注释与工程经验）：
 *   · 必须先 delete ELECTRON_RUN_AS_NODE，否则 electron 退化为纯 Node（app undefined）。
 *   · 无 GPU：--disable-gpu --no-sandbox（main.js 内部也会补，这里显式传更稳）。
 *   · 宿主里 app.exit()/process.exit() 被中和，进程靠 main.js 内部 SIGKILL 自终止；
 *     因此本脚本以「捕获 JZ_SMOKE_RESULT」为准，超时则强杀并判失败。
 *
 * 用法：node tools/qa-launch-exe.mjs "<exe 路径>" [--file-protocol]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const exe = process.argv[2];
if (!exe || !existsSync(exe)) { console.error('✗ 用法：node tools/qa-launch-exe.mjs "<exe 路径>" [--file-protocol]'); process.exit(1); }
const fileProto = process.argv.includes('--file-protocol');
const OUT = resolve(ROOT, 'tools', '.launch-out');
mkdirSync(OUT, { recursive: true });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;                 // ★ 关键
env.JIZURA_SOFT_GPU = '1';

const args = ['--smoke-export', `--smoke-out=${OUT}`, '--disable-gpu', '--no-sandbox'];
if (fileProto) args.push('--file-protocol');

console.log(`▸ 启动产出 exe：${exe}`);
console.log(`  args: ${args.join(' ')}`);

const child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
let outBuf = '';
let result = null;
child.stdout.on('data', (d) => { const s = d.toString('utf8'); outBuf += s; const m = outBuf.match(/JZ_SMOKE_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/); if (m) { try { result = JSON.parse(m[1]); } catch (e) { /* 半截 */ } } });
child.stderr.on('data', (d) => { const s = d.toString('utf8'); if (!/GPU process|gpu_data_manager|Security Warning|unsafe-eval|electronjs\.org|renderer_init/.test(s)) process.stderr.write(s); });

const timer = setTimeout(() => { console.error('✗ 超时（90s）未拿到 JZ_SMOKE_RESULT'); try { child.kill('SIGKILL'); } catch (e) {} process.exit(3); }, 90000);

child.on('exit', (code, signal) => {
  clearTimeout(timer);
  if (!result) { console.error(`✗ exe 退出但无结果（code=${code} signal=${signal}）`); process.exit(2); }
  console.log(`JZ_LAUNCH_RESULT ${JSON.stringify(result)}`);
  console.log(result.ok ? '✓ exe 实际启动成功（冒烟导出 ok:true）' : '✗ exe 启动但冒烟失败');
  process.exit(result.ok ? 0 : 4);
});
child.on('error', (err) => { clearTimeout(timer); console.error('✗ 启动失败：' + err.message); process.exit(1); });
