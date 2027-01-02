#!/usr/bin/env node
/**
 * scripts/run-electron.mjs
 * ---------------------------------------------------------------------------
 * 启动 Electron 桌面壳。
 *
 * ★ 本机（sandbox 环境）预设了 ELECTRON_RUN_AS_NODE=1，会让 electron.exe
 *   退化为纯 Node 运行时报 `app is undefined`。**必须在 spawn 之前删除该变量**，
 *   且只对子进程生效（不改全局环境）。
 *
 * 用法：
 *   node scripts/run-electron.mjs                    # app:// 默认
 *   node scripts/run-electron.mjs -- --file-protocol # file:// 兜底路径
 *   node scripts/run-electron.mjs -- --smoke-export --smoke-out=tools/.smoke-out
 */
import { spawn, spawnSync } from 'node:child_process';
import { buildCore } from '../tools/build-core.mjs';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
// ROOT defaults to this checkout/worktree; optional JIZURA_ROOT env var overrides it.
const ROOT = process.env.JIZURA_ROOT ? resolve(process.env.JIZURA_ROOT) : resolve(__dirname, '..');
const DESKTOP = resolve(ROOT, 'desktop');

// Ensure deterministic core assets exist before launching the desktop shell.
try {
  buildCore({ write: true, quiet: true });
} catch (e) {
  console.error('✗ build-core 失败：' + (e && e.message ? e.message : e));
  process.exit(1);
}

/* 解析 electron 可执行文件路径（npm 装的是“路径导出”包） */
const require = createRequire(import.meta.url);
let electronBin = null;
try {
  electronBin = require('electron');
} catch (e) {
  console.error('✗ 未找到 electron。请先在仓库根执行：npm install');
  console.error('  （.npmrc 已配置 electron_mirror=https://npmmirror.com/mirrors/electron/）');
  process.exit(1);
}
if (typeof electronBin !== 'string' || !existsSync(electronBin)) {
  console.error('✗ electron 可执行文件不存在：' + electronBin);
  process.exit(1);
}

/* ★ 关键：删掉 ELECTRON_RUN_AS_NODE，否则 electron 退化为 node */
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (!env.ELECTRON_MIRROR) env.ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';

/* 透传 `--` 之后的参数 */
const extra = process.argv.slice(2).filter((a) => a !== '--');
const args = [DESKTOP, ...extra];

console.log(`▸ electron ${DESKTOP}${extra.length ? ' ' + extra.join(' ') : ''}`);

/**
 * ★ 本机（sandbox 沙箱）实测：Electron 主进程的 `app.exit()/app.quit()/
 *   process.exit()/process.abort()` **全部被中和为 no-op**，进程不会退出；
 *   唯一可靠的终止手段是 `process.kill(process.pid, 'SIGKILL')`（→ TerminateProcess）。
 *   但 SIGKILL 会让父进程看到 signal、拿不到退出码 0。
 *
 *   因此这里改为 **pipe 捕获子进程输出并转发**，同时解析冒烟约定的
 *   `JZ_SMOKE_RESULT {json}` 行：只要拿到了 ok:true 的结果，无论子进程是
 *   正常退出还是被硬杀，wrapper 都返回 0（ok:false 返回 2）。这样 CI/自动化
 *   可以用退出码判断，而不受宿主退出语义影响。
 */
const child = spawn(electronBin, args, { stdio: ['inherit', 'pipe', 'pipe'], env, windowsHide: false });

let outBuf = '';
let sawResult = null;
function scanResult() {
  const m = outBuf.match(/JZ_SMOKE_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) return;
  try { sawResult = JSON.parse(m[1]); } catch (e) { /* 半截 JSON，等下一块 */ }
}

child.stdout.on('data', (d) => { process.stdout.write(d); outBuf += d.toString('utf8'); scanResult(); });
child.stderr.on('data', (d) => { process.stderr.write(d); });

child.on('exit', (code, signal) => {
  scanResult();
  if (sawResult) {
    if (!sawResult.ok) console.error('✗ 冒烟失败：' + (sawResult.error || sawResult.fileError || '未知错误'));
    process.exit(sawResult.ok ? 0 : 2);
  }
  if (signal) { console.error('✗ electron 被信号终止：' + signal); process.exit(1); }
  process.exit(code == null ? 0 : code);
});
child.on('error', (err) => { console.error('✗ 启动 electron 失败：' + err.message); process.exit(1); });

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    try {
      if (process.platform === 'win32' && child.pid) {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } else if (child.exitCode === null) {
        child.kill(sig);
      }
    } catch { /* already exited */ }
  });
}
