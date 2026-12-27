#!/usr/bin/env node
/**
 * scripts/setup-asr.mjs — 准备本地语音识别组件（Windows x64）
 * ---------------------------------------------------------------------------
 * 依赖：whisper.cpp（ggml-org）whisper-cli.exe + ffmpeg.exe + ggml 模型。
 * 所有文件放到 .build-tools/asr/，打包时随 extraResources 一起进安装包。
 *
 * 用法：
 *   node scripts/setup-asr.mjs                 # 下载 base 模型（约 142 MB）
 *   node scripts/setup-asr.mjs --model small   # 下载 small（约 466 MB）
 *   node scripts/setup-asr.mjs --force         # 已存在也重新下载
 *
 * 镜像：默认 hf-mirror.com；可用 JIZURA_ASR_MIRROR 覆盖。
 * ========================================================================== */
import { createWriteStream, existsSync, mkdirSync, statSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..');
const OUT = join(ROOT, '.build-tools', 'asr');
const MODELS = join(OUT, 'models');
const FFMPEG_SRC = 'C:\\rea-env\\vup-asr\\ff\\ffmpeg-master-latest-win64-gpl\\bin\\ffmpeg.exe';
const MIRROR = process.env.JIZURA_ASR_MIRROR || 'https://hf-mirror.com';

const args = process.argv.slice(2);
const force = args.includes('--force');
const modelArg = (() => {
  const i = args.indexOf('--model');
  if (i >= 0 && args[i + 1]) return args[i + 1];
  const m = args.find((a) => a.startsWith('--model='));
  return m ? m.split('=')[1] : 'base';
})();
const modelFile = `ggml-${modelArg}.bin`;

function log(m) { console.log('▸ ' + m); }
function quoteWin(s) { return '"' + String(s).replace(/"/g, '\\"') + '"'; }
function buildRoot() { return join(os.tmpdir(), 'jizura-asr-build'); }
function findVsDevCmd() {
  try {
    const vswhere = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe';
    const inst = execFileSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], { encoding: 'utf8' })
      .trim().split(/\r?\n/)[0];
    if (!inst) return null;
    const p = join(inst, 'Common7', 'Tools', 'VsDevCmd.bat');
    return existsSync(p) ? p : null;
  } catch {
    return null;
  }
}
function fail(m) { console.error('✗ ' + m); process.exit(1); }

async function download(url, dest) {
  if (existsSync(dest) && !force) {
    log(`已存在，跳过：${dest} (${statSync(dest).size} B)`);
    return;
  }
  log('下载：' + url);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  const total = +(res.headers.get('content-length') || 0);
  let got = 0;
  const tmp = dest + '.part';
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    got += chunk.length;
    if (total && got % (8 * 1024 * 1024) < chunk.length) {
      process.stdout.write(`\r  ${(got / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MiB`);
    }
  });
  await pipeline(body, createWriteStream(tmp));
  process.stdout.write('\n');
  renameSync(tmp, dest);
}

async function main() {
  mkdirSync(MODELS, { recursive: true });

  /* 1) whisper.cpp 预编译二进制：GitHub release 没有资产，改为从源码构建。
   * ★ 本机踩过：MinGW + ccache 在含中文的源码路径下会抛
   *   filesystem error: Cannot convert character sequence: Illegal byte sequence。
   *   因此统一在纯 ASCII 的临时目录用 Visual Studio（MSVC）构建，
   *   构建完成后再复制回 .build-tools/asr/。 */
  const cli = join(OUT, 'whisper-cli.exe');
  if (!existsSync(cli) || force) {
    const buildRoot = join(os.tmpdir(), 'jizura-asr-build');
    const srcDir = join(buildRoot, 'whisper.cpp');
    const build = join(buildRoot, 'build');
    if (!existsSync(srcDir) || force) {
      log('克隆 whisper.cpp 源码到 ASCII 临时目录（仅构建用，不进安装包）');
      mkdirSync(buildRoot, { recursive: true });
      execFileSync('git', ['clone', '--depth', '1', 'https://gh-proxy.com/https://github.com/ggml-org/whisper.cpp.git', srcDir], { stdio: 'inherit' });
    }
    log('构建 whisper.cpp（MSVC Release）');
    const vs = findVsDevCmd();
    const cmakeArgs = ['-S', srcDir, '-B', build, '-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release', '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_EXAMPLES=ON'];
    if (vs) {
      const bat = join(buildRoot, 'build-asr.cmd');
      const lines = [
        '@echo off',
        'call "' + vs + '" >nul',
        'if errorlevel 1 exit /b 1',
        'cmake ' + cmakeArgs.map((a) => '"' + a + '"').join(' '),
        'if errorlevel 1 exit /b 1',
        'cmake --build "' + build + '" --config Release --target whisper-cli'
      ];
      writeFileSync(bat, lines.join('\r\n') + '\r\n', 'utf8');
      execFileSync('cmd.exe', ['/d', '/c', bat], { stdio: 'inherit' });
    } else {
      execFileSync('cmake', cmakeArgs, { stdio: 'inherit' });
      execFileSync('cmake', ['--build', build, '--config', 'Release', '--target', 'whisper-cli'], { stdio: 'inherit' });
    }
    const candidates = [
      join(build, 'bin', 'Release', 'whisper-cli.exe'),
      join(build, 'bin', 'whisper-cli.exe'),
      join(build, 'Release', 'whisper-cli.exe')
    ];
    const hit = candidates.find(existsSync);
    if (!hit) fail('构建完成但找不到 whisper-cli.exe，检查 cmake 输出');
    execFileSync('powershell', ['-NoProfile', '-Command', `Copy-Item -LiteralPath '${hit}' -Destination '${cli}' -Force`], { stdio: 'inherit' });
  }
  log('whisper-cli: ' + cli + ' (' + statSync(cli).size + ' B)');

  /* 2) ffmpeg：优先复用本机现成的静态构建。 */
  const ff = join(OUT, 'ffmpeg.exe');
  if (!existsSync(ff) || force) {
    if (existsSync(FFMPEG_SRC)) {
      log('复制 ffmpeg：' + FFMPEG_SRC);
      execFileSync('powershell', ['-NoProfile', '-Command', `Copy-Item -LiteralPath '${FFMPEG_SRC}' -Destination '${ff}' -Force`], { stdio: 'inherit' });
    } else {
      log('下载 ffmpeg（gyan.dev essentials）');
      const zip = join(OUT, 'ffmpeg.zip');
      await download('https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip', zip);
      execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${join(OUT, 'ff')}' -Force`], { stdio: 'inherit' });
      const found = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-ChildItem '${join(OUT, 'ff')}' -Recurse -Filter ffmpeg.exe | Select-Object -First 1).FullName`], { encoding: 'utf8' }).trim();
      if (!found) fail('解压后找不到 ffmpeg.exe');
      execFileSync('powershell', ['-NoProfile', '-Command', `Copy-Item -LiteralPath '${found}' -Destination '${ff}' -Force`], { stdio: 'inherit' });
    }
  }
  log('ffmpeg: ' + ff + ' (' + statSync(ff).size + ' B)');

  /* 3) 模型 */
  const model = join(MODELS, modelFile);
  await download(`${MIRROR}/ggerganov/whisper.cpp/resolve/main/${modelFile}`, model);

  /* 4) 依赖 DLL：whisper-cli 同目录的 DLL 一并复制 */
  const dlls = ['ggml.dll', 'ggml-base.dll', 'ggml-cpu.dll', 'whisper.dll', 'ggml-vulkan.dll'];
  for (const d of dlls) {
    for (const p of [join(buildRoot(), 'build', 'bin', 'Release', d), join(buildRoot(), 'build', 'bin', d)]) {
      if (existsSync(p)) { execFileSync('powershell', ['-NoProfile', '-Command', `Copy-Item -LiteralPath '${p}' -Destination '${join(OUT, d)}' -Force`], { stdio: 'inherit' }); break; }
    }
  }

  /* 5) 自检 */
  try {
    const v = execFileSync(cli, ['--help'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (!/usage|whisper/i.test(v)) log('whisper-cli 输出异常，但文件已就位');
  } catch (e) {
    const out = String(e.stdout || '') + String(e.stderr || '');
    if (!/usage|whisper/i.test(out)) fail('whisper-cli 无法运行：' + (e.message || e));
  }
  log('完成：' + OUT);
}

main().catch((e) => fail(e && e.stack ? e.stack : String(e)));
