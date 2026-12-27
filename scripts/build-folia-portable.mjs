#!/usr/bin/env node
/**
 * scripts/build-folia-portable.mjs —— 一键重打 Windows 便携版
 * ---------------------------------------------------------------------------
 * 本机 electron-builder 的 root node_modules 已被清理，但 dist/win-unpacked 的
 * Electron 运行时完整可用。因此本脚本用「解包 asar → 换入新代码 → 重打 asar →
 * 复制进运行时」的方式产出便携版，全程不联网、不重装依赖。
 *
 * 前置：dist/win-unpacked/ 存在（旧便携版的解包运行时）
 * 用法：node scripts/build-folia-portable.mjs
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const TOOLS = join(ROOT, '.build-tools');
const ASAR_MOD = join(TOOLS, 'node_modules', '@electron', 'asar', 'lib', 'asar.js');
const RUNTIME = join(ROOT, 'dist', 'win-unpacked');
const OUT = join(ROOT, 'dist', 'JIZURA-portable');
const STAGE = join(TOOLS, 'app-extract');
const ASAR_OUT = join(TOOLS, 'app.asar');

/* 运行时来源：优先 dist/win-unpacked（electron-builder 的解包目录）；
   它被清理掉时，回退到 dist/JIZURA-portable —— 两者是同构的 Electron 运行时，
   便携版目录本来就带完整运行时，可原样当种子复制。 */
const RUNTIME_FALLBACK = join(ROOT, 'dist', 'JIZURA-portable');

if (!existsSync(ASAR_MOD)) {
  console.error('✗ 缺少 @electron/asar。请先执行：');
  console.error('  cd .build-tools && npm install @electron/asar@4.3.1 --registry=https://registry.npmmirror.com');
  process.exit(1);
}
const runtimeSrc = existsSync(RUNTIME) ? RUNTIME
  : existsSync(join(RUNTIME_FALLBACK, 'JIZURA.exe')) ? RUNTIME_FALLBACK
  : null;
if (!runtimeSrc) {
  console.error('✗ 缺少 Electron 运行时：既无 ' + RUNTIME + ' 也无 ' + RUNTIME_FALLBACK);
  process.exit(1);
}

const asar = await import(pathToFileURL(ASAR_MOD).href);
const log = (m) => console.log('▸ ' + m);

/* 1) 准备干净的暂存目录：从旧便携版 asar 解包，或从空目录起 */
const seedAsar = join(runtimeSrc, 'resources', 'app.asar');
if (existsSync(STAGE)) rmSync(STAGE, { recursive: true, force: true });
if (existsSync(seedAsar)) {
  log('解包现有 app.asar');
  asar.extractAll(seedAsar, STAGE);
} else {
  mkdirSync(STAGE, { recursive: true });
}

/* 2) 换入新代码 */
log('复制 core/');
cpSync(join(ROOT, 'core'), join(STAGE, 'core'), { recursive: true });
log('复制 renderer/');
cpSync(join(ROOT, 'desktop', 'renderer'), join(STAGE, 'renderer'), { recursive: true });
/* package.json 必须一起换：electron-builder 从 asar 内读 name/version 做安装包元数据，
   不换会一直显示旧版本号（实测踩过：1.2.0 的包内 app.asar 仍是 1.0.0）。 */
for (const f of ['main.js', 'preload.js', 'asr.js', 'app-protocol.js', 'ipc-file.js', 'ipc-project.js', 'menu.js', 'recent.js', 'window-state.js', 'package.json']) {
  cpSync(join(ROOT, 'desktop', f), join(STAGE, f));
}

/* 3) 重打 asar */
log('重打 app.asar');
await asar.createPackage(STAGE, ASAR_OUT);
const asarSize = statSync(ASAR_OUT).size;

/* 4) 组装便携版目录
   ★ 自举安全：runtimeSrc 可能就是 OUT 本身（win-unpacked 被清理后的回退路径）。
     所以先复制到临时目录，再整体替换 OUT —— 绝不先删来源再复制。 */
log('复制 Electron 运行时');
const TMP_OUT = join(TOOLS, 'portable-build');
if (existsSync(TMP_OUT)) rmSync(TMP_OUT, { recursive: true, force: true });
cpSync(runtimeSrc, TMP_OUT, { recursive: true });
cpSync(ASAR_OUT, join(TMP_OUT, 'resources', 'app.asar'));

/* 语音识别资源：whisper-cli / SenseVoice 模型 / ffmpeg 必须放在 resources/asr，
   否则安装包只有按钮、没有可用后端。 */
const ASR_SRC = join(ROOT, '.build-tools', 'asr');
if (existsSync(join(ASR_SRC, 'jizura-asr.exe'))) {
  log('复制 ASR 资源');
  const asrDst = join(TMP_OUT, 'resources', 'asr');
  /* 目标目录必须重建：上一版可能含 Whisper 模型，单纯覆盖会留下几百 MB 死资源。 */
  if (existsSync(asrDst)) rmSync(asrDst, { recursive: true, force: true });
  mkdirSync(asrDst, { recursive: true });
  for (const f of ['jizura-asr.exe', 'ffmpeg.exe']) {
    if (existsSync(join(ASR_SRC, f))) cpSync(join(ASR_SRC, f), join(asrDst, f));
  }
  if (existsSync(join(ASR_SRC, 'sensevoice'))) {
    mkdirSync(join(asrDst, 'sensevoice'), { recursive: true });
    for (const f of ['model.int8.onnx', 'tokens.txt']) {
      if (existsSync(join(ASR_SRC, 'sensevoice', f))) cpSync(join(ASR_SRC, 'sensevoice', f), join(asrDst, 'sensevoice', f));
    }
  }
}

/* 冒烟跑完可能残留 JIZURA.exe 进程占住目录（Windows 不允许删除运行中的文件），
   先结束它们再替换；只匹配本工程 dist 下的进程，不动用户其它实例。 */
if (existsSync(OUT)) {
  try {
    spawnSync('taskkill', ['/F', '/IM', 'JIZURA.exe'], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 600));
  } catch (e) { /* ignore */ }
  try {
    rmSync(OUT, { recursive: true, force: true });
  } catch (e) {
    console.error(' 无法重建 ' + OUT + '：' + e.message);
    console.error('  请先关闭正在运行的 JIZURA 便携版再重试。');
    rmSync(TMP_OUT, { recursive: true, force: true });
    process.exit(1);
  }
}
cpSync(TMP_OUT, OUT, { recursive: true });
rmSync(TMP_OUT, { recursive: true, force: true });
/* ★ 同步回 win-unpacked：electron-builder --prepackaged 打安装包时用的是这个目录，
   不同步会导致 Setup.exe/portable.exe 里仍是旧 asar（实测踩过：安装包里只有 15 模式）。
   win-unpacked 不存在时跳过（清理后只产便携版；需要安装包时先恢复该目录）。 */
if (existsSync(RUNTIME) && runtimeSrc !== RUNTIME) {
  cpSync(ASAR_OUT, join(RUNTIME, 'resources', 'app.asar'));
}

/* 5) 校验 */
const check = spawnSync(process.execPath, [join(ROOT, 'tools', 'folia-parity-check.mjs')], { stdio: 'inherit' });

console.log('\n✓ 便携版已生成');
console.log('  ' + join(OUT, 'JIZURA.exe'));
console.log('  app.asar: ' + asarSize + ' B');
if (check.status !== 0) {
  console.error('\n✗ 一致性检查未通过');
  process.exit(1);
}
