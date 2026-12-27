#!/usr/bin/env node
/**
 * scripts/build-desktop.mjs
 * ---------------------------------------------------------------------------
 * 调 electron-builder 打包 Windows 桌面端。
 *   · 输出：dist/JIZURA-Setup-<version>.exe 与 dist/JIZURA-portable-<version>.exe
 *   · 只对子进程注入镜像环境变量，不改全局；镜像指向 npmmirror。
 *
 * 用法：
 *   node scripts/build-desktop.mjs            # 完整打包
 *   node scripts/build-desktop.mjs --dir      # 仅解包（快，用于冒烟/验证）
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

// 用 node 直接执行 electron-builder 的 CLI 入口，而不是调 node_modules/.bin 里的外壳：
// Windows 的 .cmd 外壳必须经 shell 执行，而 shell 下含空格的路径会被 cmd.exe 在空格处切断
// （例如 C:\Users\...\sandbox AI\... → 'C:\Users\...\sandbox' 不是内部或外部命令）。
// 走 JS 入口 + process.execPath 可彻底绕开 shell 引号问题，路径含空格也安全。
const cli = resolve(ROOT, 'node_modules', 'electron-builder', 'cli.js');
if (!existsSync(cli)) {
  console.error('✗ 未找到 electron-builder。请先在仓库根执行：npm install');
  process.exit(1);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.ELECTRON_MIRROR = env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/';
env.ELECTRON_BUILDER_BINARIES_MIRROR = env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/';

const extra = process.argv.slice(2).filter((a) => a !== '--');
// ★ 2026-10-16：加 --project-dir desktop/，让 electron-builder 以桌面壳为项目目录。
//   这样 files 规则（main.js / renderer/** / ../core/**）才成立，
//   asar 里才会有根级 main.js 作为 app 入口（否则报 entry file index.js is corrupted）。
const DESKTOP = resolve(ROOT, 'desktop');

/* electron-builder 以 --projectDir desktop 为根：`../core/**` 这种跨出 projectDir
   的 files glob 会被过滤掉（实测 asar 内只有 renderer，没有 core/tokens.css 与 engine.js，
   页面因此无样式且脚本 404）。构建前把 core/ 镜像到 desktop/core/，打包后再清理，
   确保 app.asar 内路径为 core/*，与 renderer/index.html 的 ../../core/* 相对引用一致。 */
const CORE_SRC = resolve(ROOT, 'core');
const CORE_STAGE = resolve(DESKTOP, 'core');
const CLEANUP = process.argv.includes('--keep-stage') ? false : true;
mkdirSync(CORE_STAGE, { recursive: true });
cpSync(CORE_SRC, CORE_STAGE, {
  recursive: true,
  force: true,
  filter: (src) => !/[\\/]engine\.js\.pre-v\d+$/.test(src),
});
console.log('▸ core/ → desktop/core/ 已暂存');

const args = [cli, '--projectDir', DESKTOP, '--config', resolve(ROOT, '.build-tools', 'electron-builder.yml'), '--win', ...extra];

console.log('▸ electron-builder ' + extra.join(' '));
const child = spawn(process.execPath, args, {
  cwd: ROOT,
  stdio: 'inherit',
  env
});

child.on('exit', (code) => {
  if (CLEANUP) {
    try { rmSync(CORE_STAGE, { recursive: true, force: true }); } catch (e) { console.warn('⚠ 清理 desktop/core 失败：' + e.message); }
  }
  if (code === 0) {
    console.log('\n✓ 打包完成。产物在 dist/：');
    console.log('   · JIZURA-Setup-<version>.exe');
  } else {
    console.error('\n✗ 打包失败（exit ' + code + '）。');
  }
  process.exit(code == null ? 1 : code);
});
child.on('error', (err) => { console.error('✗ 启动 electron-builder 失败：' + err.message); process.exit(1); });
