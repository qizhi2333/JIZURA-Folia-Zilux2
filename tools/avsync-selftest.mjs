#!/usr/bin/env node
/**
 * tools/avsync-selftest.mjs —— 音画同步 + 歌词时序回归自检
 * ---------------------------------------------------------------------------
 * 在真实 Electron 渲染进程里加载 core/（经典脚本，与产品同一条加载链），
 * 对本次修复做可复现断言：
 *
 *   A. LRC [offset:±ms] 生效，且 timing.lyricOffset 可叠加
 *   B. 增强 LRC 逐词时间被解析、标签从显示文本里剔除、逐词 start/end 精确
 *   C. 逐词时序不再被 visEnd（原生收镜头点）截断：长句末尾词覆盖到 vocalEnd
 *   D. 音频时钟：resume 竞态不再产生负数/超前；outputLatency 被扣除
 *   E. advance() 不再每帧 emit（节流生效），但 onTime 仍然逐帧
 *   F. Folia fast 降级不改变导出帧（导出不带 fast）
 *
 * 用法：node tools/avsync-selftest.mjs
 * 退出码：0 = 全部通过；1 = 有断言失败；2 = 环境/启动失败
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MAIN = resolve(__dirname, 'avsync-selftest', 'main.cjs');
const OUT_DIR = resolve(__dirname, '.qa-out');
const AP_BUNDLE = resolve(__dirname, 'avsync-selftest', 'audioPlayer.bundle.js');

/* audioPlayer.bundle.js 是 esbuild 中间产物，已纳入清理清单；
   缺失时自动重建，保证自检可独立运行。 */
if (!existsSync(AP_BUNDLE)) {
  try {
    const esbuild = require(resolve(ROOT, 'node_modules', 'esbuild'));
    esbuild.buildSync({
      entryPoints: [resolve(ROOT, 'mobile', 'src', 'engine', 'audioPlayer.ts')],
      bundle: true,
      format: 'iife',
      globalName: 'JZAudioPlayer',
      outfile: AP_BUNDLE,
      target: ['chrome100'],
      logLevel: 'silent',
    });
  } catch (e) {
    console.error('✗ 无法生成 audioPlayer.bundle.js（自检需要 esbuild）：' + (e && e.message ? e.message : e));
    process.exit(2);
  }
}

let electronBin = null;
/* Electron 可执行文件解析顺序：
   ① 环境变量 JZ_ELECTRON_EXE（显式指定）
   ② 已解包的便携版 dist/JIZURA-portable/JIZURA.exe（本机现成，免下载）
   ③ require('electron')（可能触发 npm 下载，慢/离线时不可用） */
const CANDIDATES = [
  process.env.JZ_ELECTRON_EXE || '',
  resolve(ROOT, '.build-tools', 'electron-runtime', 'electron.exe'),
  resolve(ROOT, 'dist', 'JIZURA-portable', 'JIZURA.exe'),
].filter(Boolean);
for (const c of CANDIDATES) {
  if (existsSync(c)) { electronBin = c; break; }
}
if (!electronBin) {
  try {
    const r = require('electron');
    if (typeof r === 'string' && existsSync(r)) electronBin = r;
  } catch {
    /* 忽略：走下面的报错 */
  }
}
if (!electronBin) {
  console.error('✗ 找不到 Electron 可执行文件：请设置 JZ_ELECTRON_EXE，或先构建便携版');
  process.exit(2);
}
if (!existsSync(MAIN)) {
  console.error('✗ 缺少 harness：' + MAIN);
  process.exit(2);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBin, [MAIN], { stdio: ['inherit', 'pipe', 'pipe'], env, windowsHide: true });
let out = '';
let errOut = '';
child.stdout.on('data', (d) => { out += d.toString('utf8'); });
child.stderr.on('data', (d) => { errOut += d.toString('utf8'); });

child.on('error', (err) => {
  console.error('✗ 启动 electron 失败：' + err.message);
  process.exit(2);
});

child.on('exit', (code) => {
  const m = out.match(/JZ_AVSYNC_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) {
    console.error('✗ 未捕获 JZ_AVSYNC_RESULT');
    if (errOut) console.error(errOut.slice(0, 4000));
    process.exit(2);
  }
  let parsed;
  try {
    parsed = JSON.parse(m[1]);
  } catch (e) {
    console.error('✗ 结果 JSON 解析失败：' + e.message);
    process.exit(2);
  }
  mkdirSync(OUT_DIR, { recursive: true });
  const f = resolve(OUT_DIR, 'avsync-selftest.json');
  writeFileSync(f, JSON.stringify(parsed, null, 1), 'utf8');

  console.log('\n== 音画同步 / 歌词时序自检 ==');
  if (parsed.error) console.log('  启动错误：' + parsed.error);
  for (const c of parsed.checks || []) {
    console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}${c.detail ? '  — ' + c.detail : ''}`);
  }
  console.log('  结果已写出：' + f);
  const failed = (parsed.checks || []).filter((c) => !c.ok);
  if (!parsed.ok || failed.length) {
    console.error(`\n✗ 失败 ${failed.length} 项 / 共 ${(parsed.checks || []).length} 项`);
    process.exit(1);
  }
  console.log(`\n✓ 全部通过（${(parsed.checks || []).length} 项）`);
  process.exit(0);
});
