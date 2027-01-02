/* tools/video-compress-test.mjs — Issue #7 视频压缩码率模型与 FFmpeg 后端测试
 *
 * 运行：node tools/video-compress-test.mjs
 * 纯函数测试零外部依赖无条件执行；真实 FFmpeg 集成测试探测到可用 ffmpeg + libx264 时执行，否则打印 SKIP。
 */
'use strict';

import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* -------------------------------------------------------------------------- */
/* 加载被测模块（兼容 CJS 与 package.json type=module 下的 UMD 经典脚本）       */
/* -------------------------------------------------------------------------- */

function loadCoreModule() {
  const file = path.join(ROOT, 'core', 'video-compress.js');
  try {
    const r = require(file);
    if (r && typeof r.resolveCompressConfig === 'function') return r;
  } catch (_err) {}
  return null;
}

let JVC = loadCoreModule();
if (!JVC) {
  await import(pathToFileURL(path.join(ROOT, 'core', 'video-compress.js')).href);
  JVC = globalThis.JVC;
}
if (!JVC || typeof JVC.videoBitrateFor !== 'function') {
  throw new Error('无法加载 core/video-compress.js');
}

const desktopMod = require(path.join(ROOT, 'desktop', 'video-compress.js'));
const {
  compressFile,
  compressBuffer,
  compressOptionsFromProject,
  probeVideo,
  buildFfmpegArgs,
  parseProgressChunk,
  parseDurationFromStderr,
  findFfmpeg,
  findFfprobe,
} = desktopMod;

/* -------------------------------------------------------------------------- */
/* 测试计数器                                                                  */
/* -------------------------------------------------------------------------- */

let purePassed = 0;
let pureFailed = 0;
const failures = [];

async function pureTest(name, fn) {
  try {
    await fn();
    purePassed += 1;
    console.log('  PASS  ' + name);
  } catch (err) {
    pureFailed += 1;
    failures.push({ name, err });
    console.error('  FAIL  ' + name + ' -> ' + (err && err.message || err));
  }
}

/* 与 core/engine.js J.videoBitrate 完全一致的参考公式 */
function refBaseBitrate(w, h, fps, quality) {
  const want = w * h * fps * (quality === 'max' ? 0.42 : quality === 'high' ? 0.28 : 0.16);
  const px = w * h, cap = px <= 2.2e6 ? 40e6 : px <= 3.8e6 ? 60e6 : 90e6;
  return Math.round(Math.min(want, cap));
}

/* -------------------------------------------------------------------------- */
/* 1. core/video-compress.js 纯函数测试                                        */
/* -------------------------------------------------------------------------- */

console.log('\n[1] core/video-compress.js 纯函数测试');

await pureTest('defaultCompressConfig 默认字段与值正确', () => {
  assert.deepEqual(JVC.defaultCompressConfig(), {
    mode: 'off', targetMB: 100, downscale: false, stripGrain: false, codec: 'auto',
  });
  assert.deepEqual(JVC.MODES, ['off', 'light', 'balanced', 'small', 'customSize']);
});

await pureTest('resolveCompressConfig 脏输入回退（null/undefined/数字/字符串）', () => {
  assert.deepEqual(JVC.resolveCompressConfig(null), JVC.defaultCompressConfig());
  assert.deepEqual(JVC.resolveCompressConfig(undefined), JVC.defaultCompressConfig());
  assert.deepEqual(JVC.resolveCompressConfig(12345), JVC.defaultCompressConfig());
  assert.equal(JVC.resolveCompressConfig('light').mode, 'light');
  assert.deepEqual(JVC.resolveCompressConfig('bad-mode'), JVC.defaultCompressConfig());
});

await pureTest('resolveCompressConfig mode / codec 白名单与非法回退', () => {
  assert.equal(JVC.resolveCompressConfig({ mode: 'bogus' }).mode, 'off');
  for (const m of JVC.MODES) assert.equal(JVC.resolveCompressConfig({ mode: m }).mode, m);
  assert.equal(JVC.resolveCompressConfig({ codec: 'h265' }).codec, 'h265');
  assert.equal(JVC.resolveCompressConfig({ codec: 'h264' }).codec, 'h264');
  assert.equal(JVC.resolveCompressConfig({ codec: 'av1' }).codec, 'auto');
  assert.equal(JVC.resolveCompressConfig({ codec: null }).codec, 'auto');
});

await pureTest('resolveCompressConfig targetMB 边界 clamp 与回退', () => {
  assert.equal(JVC.resolveCompressConfig({ targetMB: 0.5 }).targetMB, 100);
  assert.equal(JVC.resolveCompressConfig({ targetMB: 0 }).targetMB, 100);
  assert.equal(JVC.resolveCompressConfig({ targetMB: -5 }).targetMB, 100);
  assert.equal(JVC.resolveCompressConfig({ targetMB: NaN }).targetMB, 100);
  assert.equal(JVC.resolveCompressConfig({ targetMB: Infinity }).targetMB, 100);
  assert.equal(JVC.resolveCompressConfig({ targetMB: 'abc' }).targetMB, 100);
  assert.equal(JVC.resolveCompressConfig({ targetMB: 20000 }).targetMB, 8192);
  assert.equal(JVC.resolveCompressConfig({ targetMB: 500 }).targetMB, 500);
});

await pureTest('resolveCompressConfig downscale / stripGrain 布尔化', () => {
  const c = JVC.resolveCompressConfig({ downscale: 1, stripGrain: 'yes' });
  assert.equal(c.downscale, true);
  assert.equal(c.stripGrain, true);
  const c2 = JVC.resolveCompressConfig({ downscale: 0, stripGrain: '' });
  assert.equal(c2.downscale, false);
  assert.equal(c2.stripGrain, false);
});

await pureTest('baseVideoBitrate 与参考 J.videoBitrate 全组合一致', () => {
  for (const [w, h] of [[640, 360], [1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]]) {
    for (const fps of [24, 30, 60]) {
      for (const q of ['standard', 'high', 'max', undefined]) {
        assert.equal(JVC.baseVideoBitrate(w, h, fps, q), refBaseBitrate(w, h, fps, q));
      }
    }
  }
});

await pureTest('videoBitrateFor mode=off 对 4 分辨率 × 3 质量逐值等于 J.videoBitrate', () => {
  for (const [w, h] of [[640, 360], [1280, 720], [1920, 1080], [3840, 2160]]) {
    for (const q of ['standard', 'high', 'max']) {
      for (const fps of [30, 60]) {
        assert.equal(JVC.videoBitrateFor(w, h, fps, q, { mode: 'off' }, 60), refBaseBitrate(w, h, fps, q));
      }
    }
  }
});

await pureTest('off > light > balanced > small 在 1080p30 严格单调递减', () => {
  for (const q of ['high', 'max']) {
    const off = JVC.videoBitrateFor(1920, 1080, 30, q, { mode: 'off' }, 60);
    const light = JVC.videoBitrateFor(1920, 1080, 30, q, { mode: 'light' }, 60);
    const bal = JVC.videoBitrateFor(1920, 1080, 30, q, { mode: 'balanced' }, 60);
    const sm = JVC.videoBitrateFor(1920, 1080, 30, q, { mode: 'small' }, 60);
    assert.ok(off > light && light > bal && bal > sm, `${off} > ${light} > ${bal} > ${sm}`);
  }
});

await pureTest('off > light > balanced > small 在 1080p60 严格单调递减', () => {
  for (const q of ['high', 'max']) {
    const off = JVC.videoBitrateFor(1920, 1080, 60, q, { mode: 'off' }, 60);
    const light = JVC.videoBitrateFor(1920, 1080, 60, q, { mode: 'light' }, 60);
    const bal = JVC.videoBitrateFor(1920, 1080, 60, q, { mode: 'balanced' }, 60);
    const sm = JVC.videoBitrateFor(1920, 1080, 60, q, { mode: 'small' }, 60);
    assert.ok(off > light && light > bal && bal > sm, `${off} > ${light} > ${bal} > ${sm}`);
  }
});

await pureTest('videoBitrateFor 不超过原 base 码率（standard 低码率不反向抬高）', () => {
  const baseStd = refBaseBitrate(1280, 720, 30, 'standard');
  const lightStd = JVC.videoBitrateFor(1280, 720, 30, 'standard', { mode: 'light' });
  assert.ok(lightStd <= baseStd);
  // 极低源基准（640x480@15 standard → base=737,280 < 720p 下限 800,000）时必须截断回 base，不能抬高
  const tinyBase = refBaseBitrate(640, 480, 15, 'standard');
  assert.equal(tinyBase, 737280);
  for (const m of ['light', 'balanced', 'small']) {
    assert.equal(JVC.videoBitrateFor(640, 480, 15, 'standard', { mode: m }), tinyBase);
  }
});

await pureTest('customSize（50MB / 120s）estimateOutputBytes 比例落在 [0.85, 1.05]', () => {
  const cfg = { mode: 'customSize', targetMB: 50 };
  const est = JVC.estimateOutputBytes(1920, 1080, 30, 'high', cfg, 120);
  const ratio = est / (50 * 1024 * 1024);
  assert.ok(ratio >= 0.85 && ratio <= 1.05, 'ratio=' + ratio.toFixed(4));
});

await pureTest('customSize 无有效 durationSec 时回退 balanced 且不 NaN', () => {
  for (const badDur of [undefined, null, 0, -10, NaN, Infinity, 'bad']) {
    const br = JVC.videoBitrateFor(1920, 1080, 30, 'high', { mode: 'customSize', targetMB: 50 }, badDur);
    const fellBack = JVC.videoBitrateFor.lastFallback;
    const bal = JVC.videoBitrateFor(1920, 1080, 30, 'high', { mode: 'balanced' }, badDur);
    assert.ok(Number.isFinite(br) && br > 0);
    assert.equal(br, bal);
    assert.equal(fellBack, true);
  }
});

await pureTest('effectiveDimensions 长边阶梯（3840→1920，2560→1280，1920→1280）', () => {
  assert.deepEqual(JVC.effectiveDimensions(3840, 2160, 16 / 9, { downscale: true }), [1920, 1080]);
  assert.deepEqual(JVC.effectiveDimensions(2560, 1440, 16 / 9, { downscale: true }), [1280, 720]);
  assert.deepEqual(JVC.effectiveDimensions(1920, 1080, 16 / 9, { downscale: true }), [1280, 720]);
});

await pureTest('effectiveDimensions 中低分辨率阶梯（1280→854，≤854 不变）', () => {
  assert.deepEqual(JVC.effectiveDimensions(1280, 720, 16 / 9, { downscale: true }), [854, 480]);
  assert.deepEqual(JVC.effectiveDimensions(1024, 576, 16 / 9, { downscale: true }), [854, 480]);
  assert.deepEqual(JVC.effectiveDimensions(854, 480, 16 / 9, { downscale: true }), [854, 480]);
  assert.deepEqual(JVC.effectiveDimensions(640, 360, 16 / 9, { downscale: true }), [640, 360]);
});

await pureTest('effectiveDimensions downscale=false 或奇数输入均输出偶数', () => {
  assert.deepEqual(JVC.effectiveDimensions(1919, 1079, null, { downscale: false }), [1920, 1080]);
  assert.deepEqual(JVC.effectiveDimensions(1919, 1079, 16 / 9, { downscale: true }), [1280, 720]);
  for (const [w, h] of [[3841, 2159], [2561, 1439], [1279, 721], [853, 479]]) {
    const [ew, eh] = JVC.effectiveDimensions(w, h, null, { downscale: true });
    assert.equal(ew % 2, 0, 'ew even');
    assert.equal(eh % 2, 0, 'eh even');
  }
});

await pureTest('effectiveDimensions 竖屏按比例缩放且长边为竖向长边', () => {
  const [w, h] = JVC.effectiveDimensions(1080, 1920, 9 / 16, { downscale: true });
  assert.equal(w, 720);
  assert.equal(h, 1280);
});

await pureTest('audioBitrateFor 各档音频码率符合契约', () => {
  assert.equal(JVC.audioBitrateFor({ mode: 'off' }), 192000);
  assert.equal(JVC.audioBitrateFor({ mode: 'light' }), 128000);
  assert.equal(JVC.audioBitrateFor({ mode: 'balanced' }), 128000);
  assert.equal(JVC.audioBitrateFor({ mode: 'small' }), 96000);
  assert.equal(JVC.audioBitrateFor({ mode: 'customSize' }), 128000);
  assert.equal(JVC.audioBitrateFor(null), 192000);
});

await pureTest('estimateOutputBytes 与码率估算公式一致（含 3% 容器开销）', () => {
  const dur = 10;
  const v = JVC.videoBitrateFor(1280, 720, 30, 'high', { mode: 'light' });
  const a = JVC.audioBitrateFor({ mode: 'light' });
  assert.equal(
    JVC.estimateOutputBytes(1280, 720, 30, 'high', { mode: 'light' }, dur),
    Math.round(((v + a) * dur / 8) * 1.03)
  );
});

await pureTest('buildCompressVideoFilter / buildScaleFilter 辅助函数输出正确', () => {
  assert.equal(JVC.buildCompressVideoFilter({ stripGrain: true }), 'hqdn3d=1.5:1.5:4:4');
  assert.equal(JVC.buildCompressVideoFilter({ stripGrain: false }), '');
  assert.equal(JVC.buildScaleFilter(1920, 1080), 'scale=1920:1080');
  assert.equal(JVC.buildScaleFilter(0, 0), '');
});

await pureTest('UMD 经典脚本在模拟 window 环境挂载 window.JVC 与 J.videoBitrateCompressed', () => {
  const code = fs.readFileSync(path.join(ROOT, 'core', 'video-compress.js'), 'utf8');
  const fakeJ = { videoBitrate: () => 123456789 };
  const sandbox = { window: { J: fakeJ }, console };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  const w = sandbox.window;
  assert.ok(w.JVC && typeof w.JVC.videoBitrateFor === 'function');
  assert.equal(fakeJ.videoBitrate(), 123456789, '原 J.videoBitrate 未被覆盖');
  assert.equal(typeof fakeJ.videoBitrateCompressed, 'function');
  assert.equal(
    fakeJ.videoBitrateCompressed(1920, 1080, 30, 'high', { mode: 'light' }, 60),
    w.JVC.videoBitrateFor(1920, 1080, 30, 'high', { mode: 'light' }, 60)
  );
});

/* -------------------------------------------------------------------------- */
/* 2. desktop/video-compress.js 参数与解析测试                                 */
/* -------------------------------------------------------------------------- */

console.log('\n[2] desktop/video-compress.js buildFfmpegArgs / 进度解析测试');

await pureTest('crf-clear 默认参数包含 libx264 / crf 23 / tune animation / faststart', () => {
  const args = buildFfmpegArgs({ inputPath: 'in.mp4', outputPath: 'out.mp4', preset: 'crf-clear' });
  const valAfter = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  assert.ok(args.includes('libx264'));
  assert.equal(valAfter('-crf'), '23');
  assert.equal(valAfter('-tune'), 'animation');
  assert.equal(valAfter('-movflags'), '+faststart');
  assert.equal(valAfter('-progress'), 'pipe:1');
  assert.ok(args.includes('-nostats'));
  assert.equal(args[args.length - 1], 'out.mp4');
});

await pureTest('crf-clear 无 stripGrain 且无 resolution 时不加 -vf', () => {
  const args = buildFfmpegArgs({ inputPath: 'in.mp4', outputPath: 'out.mp4', preset: 'crf-clear' });
  assert.ok(!args.includes('-vf'));
});

await pureTest('crf-clear stripGrain 与 resolution 生成合并 -vf', () => {
  const args = buildFfmpegArgs({
    inputPath: 'in.mp4', outputPath: 'out.mp4', preset: 'crf-clear',
    stripGrain: true, resolution: [1280, 720],
  });
  const i = args.indexOf('-vf');
  assert.ok(i >= 0);
  assert.ok(args[i + 1].includes('hqdn3d'));
  assert.ok(args[i + 1].includes('scale=1280:720'));
});

await pureTest('crf 范围 clamp（crf-clear 18..32）', () => {
  const lo = buildFfmpegArgs({ inputPath: 'a', outputPath: 'b', preset: 'crf-clear', crf: 5 });
  const hi = buildFfmpegArgs({ inputPath: 'a', outputPath: 'b', preset: 'crf-clear', crf: 99 });
  assert.equal(lo[lo.indexOf('-crf') + 1], '18');
  assert.equal(hi[hi.indexOf('-crf') + 1], '32');
});

await pureTest('crf-hevc 包含 libx265 与 hvc1，默认 crf 26', () => {
  const args = buildFfmpegArgs({ inputPath: 'in.mp4', outputPath: 'out.mp4', preset: 'crf-hevc' });
  assert.ok(args.includes('libx265'));
  assert.ok(args.includes('hvc1'));
  assert.equal(args[args.indexOf('-crf') + 1], '26');
  assert.ok(args.includes('aac') && args.includes('128k'));
});

await pureTest('target-size pass=1 参数含 -pass 1 / -passlogfile / -b:v / -an / NUL 且无 -c:a aac', () => {
  const args = buildFfmpegArgs({
    inputPath: 'in.mp4', outputPath: 'out.mp4', preset: 'target-size',
    targetMB: 100, duration: 120, pass: 1, passLogFile: '/tmp/plog',
    pass1Output: '/tmp/pass1-null.mp4',
  });
  assert.equal(args[args.indexOf('-pass') + 1], '1');
  assert.equal(args[args.indexOf('-passlogfile') + 1], '/tmp/plog');
  assert.ok(args.includes('-b:v'));
  assert.ok(args.includes('-an'));
  assert.ok(!args.includes('aac'));
  assert.equal(args[args.length - 1], '/tmp/pass1-null.mp4');
});

await pureTest('target-size pass=1 默认输出 NUL（win32）或 /dev/null（其他平台）', () => {
  const args = buildFfmpegArgs({
    inputPath: 'in.mp4', outputPath: 'out.mp4', preset: 'target-size',
    targetMB: 100, duration: 60, pass: 1,
  });
  assert.equal(args[args.length - 1], process.platform === 'win32' ? 'NUL' : '/dev/null');
});

await pureTest('target-size pass=2 参数含 -pass 2 / -c:a aac / faststart / outputPath', () => {
  const args = buildFfmpegArgs({
    inputPath: 'in.mp4', outputPath: 'final.mp4', preset: 'target-size',
    targetMB: 100, duration: 120, pass: 2, passLogFile: '/tmp/plog',
  });
  assert.equal(args[args.indexOf('-pass') + 1], '2');
  assert.equal(args[args.indexOf('-passlogfile') + 1], '/tmp/plog');
  const kbps = Number(args[args.indexOf('-b:v') + 1].replace('k', ''));
  assert.ok(kbps > 0);
  assert.ok(args.includes('aac') && args.includes('128k'));
  assert.ok(args.includes('+faststart'));
  assert.equal(args[args.length - 1], 'final.mp4');
});

await pureTest('parseProgressChunk 解析 out_time_us / out_time_ms / progress', () => {
  assert.equal(parseProgressChunk('out_time_us=2500000').seconds, 2.5);
  assert.equal(parseProgressChunk('out_time_ms=1500000').seconds, 1.5);
  assert.equal(parseProgressChunk('progress=end').progress, 'end');
  assert.equal(parseProgressChunk('progress=end').done, true);
  assert.equal(parseProgressChunk('progress=continue').done, false);
  assert.deepEqual(parseProgressChunk('frame=123'), {});
});

await pureTest('模块导出与 IPC 惰性加载：纯 Node require 不抛错且导出齐全', () => {
  assert.equal(typeof desktopMod.register, 'function');
  assert.equal(typeof desktopMod.compressFile, 'function');
  assert.equal(typeof desktopMod.compressBuffer, 'function');
  assert.equal(typeof desktopMod.compressOptionsFromProject, 'function');
  assert.equal(typeof desktopMod.probeVideo, 'function');
  assert.equal(desktopMod.isRegistered(), false);
});

await pureTest('parseDurationFromStderr 解析 Duration / 分辨率 / 码率与未知时长回退', () => {
  const stderr = [
    'Input #0, mov,mp4,m4a,3gp,3g2,mj2, from \'clip.mp4\':',
    '  Duration: 00:02:03.45, start: 0.000000, bitrate: 8421 kb/s',
    '  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 8300 kb/s, 60 fps',
  ].join('\n');
  const r = parseDurationFromStderr(stderr);
  assert.ok(Math.abs(r.duration - 123.45) < 1e-6);
  assert.equal(r.durationKnown, true);
  assert.equal(r.width, 1920);
  assert.equal(r.height, 1080);
  assert.equal(r.bitrateKbps, 8421);
  const empty = parseDurationFromStderr('');
  assert.equal(empty.duration, 0);
  assert.equal(empty.durationKnown, false);
});

await pureTest('compressOptionsFromProject 映射 light/balanced/small 到 crf-clear 21/24/27', () => {
  assert.deepEqual(compressOptionsFromProject({ mode: 'light' }, { width: 1920, height: 1080 }), {
    mode: 'light', stripGrain: false, preset: 'crf-clear', crf: 21,
  });
  assert.deepEqual(compressOptionsFromProject({ mode: 'balanced', stripGrain: true }), {
    mode: 'balanced', stripGrain: true, preset: 'crf-clear', crf: 24,
  });
  assert.deepEqual(compressOptionsFromProject({ mode: 'small' }), {
    mode: 'small', stripGrain: false, preset: 'crf-clear', crf: 27,
  });
});

await pureTest('compressOptionsFromProject customSize / downscale / off 映射正确', () => {
  const custom = compressOptionsFromProject({ mode: 'customSize', targetMB: 80, downscale: true }, { width: 1920, height: 1080 });
  assert.equal(custom.preset, 'target-size');
  assert.equal(custom.targetMB, 80);
  assert.deepEqual(custom.resolution, [1280, 720]);

  const off = compressOptionsFromProject({ mode: 'off', downscale: true, stripGrain: true }, { width: 1920, height: 1080 });
  assert.equal(off.mode, 'off');
  assert.equal(off.resolution, undefined);
});

await pureTest('compressBuffer 纯参数校验：空输入拒绝、off 模式原样返回字节不跑 FFmpeg', async () => {
  const empty = await compressBuffer(new Uint8Array(0), {});
  assert.equal(empty.ok, false);
  assert.ok(empty.error && empty.error.length > 0);

  const notBytes = await compressBuffer('not-bytes', {});
  assert.equal(notBytes.ok, false);

  const src = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4]);
  const r = await compressBuffer(src, { compress: { mode: 'off', downscale: true } });
  assert.equal(r.ok, true);
  assert.equal(r.skipped, true);
  assert.equal(r.originalBytes, src.length);
  assert.equal(r.outputBytes, src.length);
  assert.equal(Buffer.from(r.bytes).compare(Buffer.from(src)), 0);

  const ab = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);
  const r2 = await compressBuffer(ab, { compress: { mode: 'off' } });
  assert.equal(r2.ok, true);
  assert.equal(Buffer.from(r2.bytes).compare(Buffer.from(src)), 0);
});

/* -------------------------------------------------------------------------- */
/* 3. 真实 FFmpeg 集成测试                                                     */
/* -------------------------------------------------------------------------- */

function resolveLocalFfmpegForTest() {
  // 仅通过环境变量或相对路径向上探测，不写死任何机器特定绝对路径
  const candidates = [];
  if (process.env.JIZURA_FFMPEG) candidates.push(process.env.JIZURA_FFMPEG);
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  candidates.push(path.resolve(ROOT, '..', '.build-tools', 'asr', exe));
  candidates.push(path.resolve(ROOT, '..', '..', 'jizura-folia', '.build-tools', 'asr', exe));
  candidates.push(path.resolve(ROOT, '..', 'jizura-folia', '.build-tools', 'asr', exe));
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return findFfmpeg();
}

function runSync(exe, args, timeoutMs = 120000) {
  const r = spawnSync(exe, args, {
    windowsHide: true,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  return r;
}

function listVcompressTmpDirs() {
  try {
    return fs.readdirSync(os.tmpdir())
      .filter((n) => n.startsWith('jizura-vcompress-'))
      .map((n) => path.join(os.tmpdir(), n));
  } catch (_err) {
    return [];
  }
}

function listVbufTmpDirs() {
  try {
    return fs.readdirSync(os.tmpdir())
      .filter((n) => n.startsWith('jizura-vbuf-'))
      .map((n) => path.join(os.tmpdir(), n));
  } catch (_err) {
    return [];
  }
}

function isMp4Bytes(bytes) {
  if (!bytes || bytes.length < 12) return false;
  const b = Buffer.from(bytes.buffer || bytes, bytes.byteOffset || 0, bytes.byteLength || bytes.length);
  return b.subarray(4, 8).toString('ascii') === 'ftyp';
}

console.log('\n[3] 真实 FFmpeg 集成测试');

let ffmpegBin = resolveLocalFfmpegForTest();
let ffprobeBin = findFfprobe();
let skipReason = '';
let encodersOut = '';
try {
  const enc = runSync(ffmpegBin, ['-hide_banner', '-encoders'], 15000);
  if (enc.status === 0) {
    encodersOut = enc.stdout || '';
  } else {
    const enc2 = runSync('ffmpeg', ['-hide_banner', '-encoders'], 15000);
    if (enc2.status === 0) {
      ffmpegBin = 'ffmpeg';
      encodersOut = enc2.stdout || '';
    } else {
      skipReason = '未找到可执行的 ffmpeg（' + ffmpegBin + '）';
    }
  }
} catch (err) {
  skipReason = 'ffmpeg 探测异常：' + String(err && err.message || err);
}

if (!skipReason && !encodersOut.includes('libx264')) {
  skipReason = '当前 ffmpeg 未包含 libx264 编码器';
}
if (!skipReason && !encodersOut.includes('aac')) {
  skipReason = '当前 ffmpeg 未包含内置 aac 音频编码器';
}

const prevFfmpegEnv = process.env.JIZURA_FFMPEG;
const prevFfprobeEnv = process.env.JIZURA_FFPROBE;
const testDirs = [];
const integrationStats = {};

try {
  if (skipReason) {
    console.log('  SKIP  ' + skipReason);
  } else {
    process.env.JIZURA_FFMPEG = ffmpegBin;
    if (process.platform !== 'win32' || fs.existsSync(ffprobeBin)) {
      process.env.JIZURA_FFPROBE = ffprobeBin;
    } else {
      delete process.env.JIZURA_FFPROBE;
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jizura-vctest-run-'));
    testDirs.push(workDir);
    const src = path.join(workDir, 'src.mp4');
    const customOut = path.join(workDir, 'crf_out.mp4');

    const gen = runSync(ffmpegBin, [
      '-hide_banner', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '4',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-b:v', '8M', '-minrate', '6M', '-maxrate', '10M',
      '-bufsize', '16M', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-shortest',
      src,
    ]);
    assert.equal(gen.status, 0, '生成测试源视频失败：' + String(gen.stderr || '').slice(-600));

    const srcStat = fs.statSync(src);
    assert.ok(srcStat.size > 1024 * 1024, '测试源应足够大以便压缩出差异，实际 ' + srcStat.size + ' 字节');
    console.log('  源文件生成完成：' + srcStat.size + ' bytes（目标压缩源）');

    integrationStats.sourceBytes = srcStat.size;

    // 3a. probeVideo
    {
      const p = await probeVideo(src);
      assert.equal(p.ok, true, JSON.stringify(p));
      assert.ok(Math.abs(p.duration - 4) < 0.5, 'duration 应接近 4 秒，实际 ' + p.duration);
      assert.ok(p.width === 1280 && p.height === 720, `分辨率 ${p.width}x${p.height}`);
      assert.equal(p.sizeBytes, srcStat.size);
      integrationStats.probe = { duration: p.duration, width: p.width, height: p.height };
      console.log(`  PASS  probeVideo 解析：${p.duration.toFixed(3)}s, ${p.width}x${p.height}`);
    }

    // 3b. crf-clear 单次 CRF 压缩
    {
      const progressEvents = [];
      const res = await compressFile(
        { inputPath: src, preset: 'crf-clear', crf: 28, outputPath: customOut, overwrite: true },
        { onProgress: (info) => progressEvents.push(info) }
      );
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.largerThanOriginal, undefined, '压缩产物应小于源文件：' + JSON.stringify(res));
      assert.ok(fs.existsSync(res.outputPath), '输出文件存在');
      assert.ok(res.outputBytes < res.originalBytes, `outputBytes(${res.outputBytes}) < originalBytes(${res.originalBytes})`);
      assert.ok(progressEvents.length > 0, '应收到 -progress 回调');
      integrationStats.crfClear = {
        before: res.originalBytes,
        after: res.outputBytes,
        savedPercent: res.savedPercent,
        progressCalls: progressEvents.length,
        maxPercent: Math.max(...progressEvents.map(e => e.percent)),
      };
      console.log(`  PASS  crf-clear：${res.originalBytes} -> ${res.outputBytes} bytes（节省 ${res.savedPercent}%，进度回调 ${progressEvents.length} 次）`);
    }

    // 3c. target-size 两遍编码（0.35MB 目标）
    {
      const progressEvents = [];
      const targetBytes = Math.round(0.35 * 1024 * 1024);
      const res = await compressFile(
        { inputPath: src, preset: 'target-size', targetMB: 0.35, outputPath: path.join(workDir, 'target_out.mp4'), overwrite: true },
        { onProgress: (info) => progressEvents.push(info) }
      );
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.ok(fs.existsSync(res.outputPath), '两遍编码输出文件存在');
      const lo = 0.2 * 1024 * 1024, hi = 0.45 * 1024 * 1024;
      assert.ok(
        res.outputBytes >= lo && res.outputBytes <= hi,
        `两遍编码体积 ${res.outputBytes} 不在目标区间 [${Math.round(lo)}, ${Math.round(hi)}]`
      );
      const maxPct = Math.max(...progressEvents.map(e => e.percent));
      assert.ok(maxPct >= 45, '两遍编码进度应跨越 pass1 区间（0-45%），maxPercent=' + maxPct);
      integrationStats.targetSize = {
        before: res.originalBytes,
        after: res.outputBytes,
        targetBytes,
        ratioToTarget: Number((res.outputBytes / targetBytes).toFixed(3)),
        maxPercent: maxPct,
      };
      console.log(`  PASS  target-size（两遍编码）：${res.originalBytes} -> ${res.outputBytes} bytes（目标 0.35MB，比例 ${(res.outputBytes / targetBytes).toFixed(2)}）`);
    }

    // 3d. 不覆盖已有文件（自动追加 -1 后缀）
    {
      const first = await compressFile({ inputPath: src, preset: 'crf-clear', crf: 30, outputPath: path.join(workDir, 'crf_out.mp4') });
      assert.equal(first.ok, true, JSON.stringify(first));
      assert.notEqual(path.resolve(first.outputPath), path.resolve(path.join(workDir, 'crf_out.mp4')), '未传 overwrite 时不应覆盖已存在文件');
      console.log('  PASS  同名冲突自动追加后缀保护：' + path.basename(first.outputPath));
    }

    // 3e. AbortController 取消正在运行的 ffmpeg 子进程
    {
      const beforeDirs = new Set(listVcompressTmpDirs());
      const ac = new AbortController();
      let aborted = false;
      const abortNow = () => {
        if (aborted) return;
        aborted = true;
        ac.abort();
      };
      const timer = setTimeout(abortNow, 3000);
      const t0 = Date.now();
      const res = await compressFile(
        { inputPath: src, preset: 'crf-clear', crf: 16, outputPath: path.join(workDir, 'cancel_out.mp4'), overwrite: true },
        {
          signal: ac.signal,
          onProgress: (info) => {
            // 进入编码进度回调后立刻取消，确保杀的是运行中的 ffmpeg 而非仅探测阶段
            if (info.percent >= 0) abortNow();
          },
        }
      );
      clearTimeout(timer);
      const elapsedMs = Date.now() - t0;
      assert.equal(res.ok, false, '取消应返回 ok:false，实际 ' + JSON.stringify(res));
      assert.equal(res.cancelled, true, '取消应标记 cancelled:true，实际 ' + JSON.stringify(res));
      assert.ok(elapsedMs < 12000, '取消应在合理时间内返回，耗时 ' + elapsedMs + 'ms');
      assert.equal(fs.existsSync(path.join(workDir, 'cancel_out.mp4')), false, '取消后不应生成目标输出文件');

      // 给 taskkill / 文件句柄释放留出短暂缓冲，再核对无新增残留临时目录
      await new Promise((r) => setTimeout(r, 400));
      const afterDirs = listVcompressTmpDirs().filter(d => !beforeDirs.has(d));
      assert.equal(afterDirs.length, 0, '取消后不应残留 jizura-vcompress-* 临时目录：' + afterDirs.join(', '));

      integrationStats.cancel = { elapsedMs, cancelled: res.cancelled, leakedDirs: afterDirs.length };
      console.log(`  PASS  取消压缩：${elapsedMs}ms 内返回 cancelled=true，无残留临时目录`);
    }

    // 3f. 压缩产物不小于原文件时不写入用户目录
    {
      const tiny = path.join(workDir, 'tiny_black.mp4');
      const g2 = runSync(ffmpegBin, [
        '-hide_banner', '-y',
        '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=24',
        '-t', '0.5', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '51', '-pix_fmt', 'yuv420p',
        tiny,
      ]);
      assert.equal(g2.status, 0, '生成极小测试源失败：' + String(g2.stderr || '').slice(-400));
      const tinyDir = path.join(workDir, 'tiny_dir');
      fs.mkdirSync(tinyDir, { recursive: true });
      const tinyIsolated = path.join(tinyDir, 'tiny_black.mp4');
      fs.copyFileSync(tiny, tinyIsolated);
      const res = await compressFile({ inputPath: tinyIsolated, preset: 'crf-clear', crf: 18 });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.largerThanOriginal, true, '极小纯黑源应触发 largerThanOriginal，实际 ' + JSON.stringify(res));
      assert.equal(fs.readdirSync(tinyDir).length, 1, 'largerThanOriginal 时不应在输入目录写任何新文件');
      console.log(`  PASS  largerThanOriginal 保护：源 ${res.originalBytes}B，压缩后 ${res.outputBytes}B，未写入新文件`);
    }

    // 3g. 非法输入内容导致 ffmpeg 非零退出码，返回 error 并清理临时目录
    {
      const bad = path.join(workDir, 'corrupt.mp4');
      fs.writeFileSync(bad, 'not a real mp4 file\n'.repeat(100));
      const res = await compressFile({ inputPath: bad, preset: 'crf-clear' });
      assert.equal(res.ok, false, '损坏文件应返回 ok:false');
      assert.equal(res.cancelled, undefined);
      assert.ok(typeof res.error === 'string' && res.error.length > 0, '应包含 error 描述');
      assert.equal(fs.existsSync(path.join(workDir, 'corrupt_compressed.mp4')), false, '失败时不应留下输出文件');
      console.log('  PASS  损坏输入错误处理：' + res.error.split('\n')[0].slice(0, 90));
    }

    // 3h. probeVideo 在 ffprobe 不可用时回退 ffmpeg stderr 解析
    {
      process.env.JIZURA_FFPROBE = path.join(workDir, 'nonexistent-ffprobe.bin');
      try {
        const p = await probeVideo(src);
        assert.equal(p.ok, true);
        assert.ok(Math.abs(p.duration - 4) < 0.3, 'stderr fallback duration=' + p.duration);
        assert.equal(p.width, 1280);
        assert.equal(p.height, 720);
      } finally {
        if (process.platform !== 'win32' || fs.existsSync(findFfprobe())) process.env.JIZURA_FFPROBE = findFfprobe();
        else delete process.env.JIZURA_FFPROBE;
      }
      console.log('  PASS  probeVideo 无 ffprobe 时回退 ffmpeg stderr 解析');
    }

    // 3i. crf-hevc（若可用）+ 缩小分辨率 + 去噪滤镜端到端
    if (encodersOut.includes('libx265')) {
      const res = await compressFile({
        inputPath: src, preset: 'crf-hevc', crf: 30,
        resolution: [640, 360], stripGrain: true,
        outputPath: path.join(workDir, 'hevc_out.mp4'), overwrite: true,
      });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.ok(!res.largerThanOriginal, 'HEVC 应能压小 8Mbps 源：' + JSON.stringify(res));
      const pp = await probeVideo(res.outputPath);
      assert.equal(pp.width, 640);
      assert.equal(pp.height, 360);
      integrationStats.hevc = { before: res.originalBytes, after: res.outputBytes };
      console.log(`  PASS  crf-hevc + 缩放到 640x360 + 去噪：${res.originalBytes} -> ${res.outputBytes} bytes`);
    } else {
      console.log('  SKIP  crf-hevc（当前 ffmpeg 未含 libx265）');
    }

    // 3j. Electron IPC mock 下 register 幂等、单任务锁、进度推送与 cancel 联动
    {
      const handlers = new Map();
      const fakeElectron = {
        ipcMain: {
          removeHandler(ch) { handlers.delete(ch); },
          handle(ch, fn) {
            if (handlers.has(ch)) throw new Error('重复注册 handler：' + ch);
            handlers.set(ch, fn);
          },
        },
        dialog: { async showOpenDialog() { return { canceled: true, filePaths: [] }; } },
        shell: { showItemInFolder() {} },
      };
      desktopMod.register(null, fakeElectron);
      desktopMod.register(null, fakeElectron); // 幂等重复注册
      assert.equal(handlers.size, 6);
      assert.ok(handlers.has('jz:vcompress-start-buffer'), '必须注册 jz:vcompress-start-buffer');
      assert.equal(desktopMod.isRegistered(), true);

      const sent = [];
      const event = { sender: { isDestroyed: () => false, send: (ch, data) => sent.push({ ch, data }) } };
      const startPromise = handlers.get('jz:vcompress-start')(event, {
        inputPath: src, preset: 'crf-clear', crf: 14,
        outputPath: path.join(workDir, 'ipc_cancel.mp4'), overwrite: true,
      });
      await new Promise((r) => setTimeout(r, 120));
      const concurrent = await handlers.get('jz:vcompress-start')(event, { inputPath: src, preset: 'crf-clear' });
      assert.equal(concurrent.ok, false);
      assert.match(concurrent.error, /已有压缩任务正在进行/);

      const cancelRes = await handlers.get('jz:vcompress-cancel')({}, {});
      assert.deepEqual(cancelRes, { ok: true });
      const firstRes = await startPromise;
      assert.equal(firstRes.ok, false);
      assert.equal(firstRes.cancelled, true);
      assert.ok(sent.some((s) => s.ch === 'jz:vcompress-progress'), 'IPC start 应通过 sender.send 推送进度');
      console.log('  PASS  IPC mock：幂等注册、单任务锁、sender 进度推送与 jz:vcompress-cancel 联动取消');
    }

    // 生成较长的测试源（用于取消测试，避免压缩过快导致取消时已结束）
    const longSrc = path.join(workDir, 'long_src.mp4');
    const longGen = runSync(ffmpegBin, [
      '-hide_banner', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
      '-t', '20',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-shortest',
      longSrc,
    ], 60000);
    assert.equal(longGen.status, 0, '生成取消测试源失败：' + String(longGen.stderr || '').slice(-400));
    const longBytes = fs.readFileSync(longSrc);

    // 3k. compressBuffer：Uint8Array / Buffer / ArrayBuffer 输入均能压小，产物为有效 MP4，临时目录无残留
    {
      const beforeVbuf = new Set(listVbufTmpDirs());
      const beforeVc = new Set(listVcompressTmpDirs());
      const srcBuf = fs.readFileSync(src);
      const progress = [];

      const r1 = await compressBuffer(
        new Uint8Array(srcBuf.buffer, srcBuf.byteOffset, srcBuf.byteLength),
        { compress: { mode: 'balanced', targetMB: 100, downscale: false, stripGrain: false, codec: 'auto' }, durationSec: 4, width: 1280, height: 720 },
        { onProgress: (info) => progress.push(info) }
      );
      assert.equal(r1.ok, true, JSON.stringify(r1));
      assert.ok(r1.bytes instanceof Uint8Array || Buffer.isBuffer(r1.bytes), 'bytes 必须是 Buffer 或 Uint8Array');
      assert.equal(isMp4Bytes(r1.bytes), true, '压缩结果必须是有效 MP4（ftyp 头）');
      assert.ok(r1.outputBytes > 0 && r1.outputBytes < srcBuf.length, `outputBytes(${r1.outputBytes}) 应小于 originalBytes(${srcBuf.length})`);
      assert.equal(r1.originalBytes, srcBuf.length);
      assert.ok(r1.savedPercent > 0 && r1.savedPercent <= 100);
      assert.equal(r1.largerThanOriginal, false);
      assert.ok(progress.length > 0, 'compressBuffer 应转发进度回调');

      // Buffer 直接输入 + customSize（提供 durationSec，targetMB=1 为合法下限）
      const r2 = await compressBuffer(srcBuf, { compress: { mode: 'customSize', targetMB: 1 }, durationSec: 4, width: 1280, height: 720 });
      assert.equal(r2.ok, true, JSON.stringify(r2));
      assert.equal(isMp4Bytes(r2.bytes), true);
      assert.ok(r2.bytes.length < srcBuf.length, `customSize 1MB 产物应小于源：${r2.bytes.length} < ${srcBuf.length}`);

      // 目标体积远大于源（targetMB=100 作用于 3MB 源）→ largerThanOriginal 返回原字节且不报错
      const rBig = await compressBuffer(srcBuf, { compress: { mode: 'customSize', targetMB: 100 }, durationSec: 4, width: 1280, height: 720 });
      assert.equal(rBig.ok, true);
      assert.equal(rBig.largerThanOriginal, true, '目标远大于源时 largerThanOriginal=true');
      assert.equal(Buffer.compare(Buffer.from(rBig.bytes), srcBuf), 0, 'largerThanOriginal 时应返回原始字节');
      assert.equal(rBig.outputBytes, srcBuf.length);

      // ArrayBuffer 输入 + downscale 降一档分辨率
      const ab = srcBuf.buffer.slice(srcBuf.byteOffset, srcBuf.byteOffset + srcBuf.byteLength);
      const r3 = await compressBuffer(ab, {
        compress: { mode: 'small', downscale: true, stripGrain: true },
        durationSec: 4, width: 1280, height: 720,
      });
      assert.equal(r3.ok, true, JSON.stringify(r3));
      assert.equal(isMp4Bytes(r3.bytes), true);
      // 通过临时文件 probe 验证降分辨率确实生效
      const verifyFile = path.join(workDir, 'verify_downscale.mp4');
      fs.writeFileSync(verifyFile, Buffer.from(r3.bytes));
      const vp = await probeVideo(verifyFile);
      assert.equal(vp.ok, true);
      assert.deepEqual([vp.width, vp.height], [854, 480], `downscale 后分辨率应为 854x480，实际 ${vp.width}x${vp.height}`);

      const afterVbuf = listVbufTmpDirs().filter((d) => !beforeVbuf.has(d));
      const afterVc = listVcompressTmpDirs().filter((d) => !beforeVc.has(d));
      assert.equal(afterVbuf.length, 0, 'compressBuffer 后不应残留 jizura-vbuf-* 目录：' + afterVbuf.join(', '));
      assert.equal(afterVc.length, 0, 'compressBuffer 后不应残留 jizura-vcompress-* 目录：' + afterVc.join(', '));
      integrationStats.compressBuffer = { before: srcBuf.length, after: r1.outputBytes, savedPercent: r1.savedPercent };
      console.log(`  PASS  compressBuffer：Uint8Array/Buffer/ArrayBuffer 输入均成功，${srcBuf.length} -> ${r1.outputBytes} bytes（-${r1.savedPercent}%），downscale=854x480，临时目录零残留`);
    }

    // 3l. compressBuffer：off 模式不跑 FFmpeg 直接返回原字节
    {
      const beforeVbuf = new Set(listVbufTmpDirs());
      const srcBuf = fs.readFileSync(src);
      const r = await compressBuffer(srcBuf, { compress: { mode: 'off' } });
      assert.equal(r.ok, true);
      assert.equal(r.skipped, true);
      assert.equal(r.bytes.length, srcBuf.length);
      assert.equal(Buffer.compare(Buffer.from(r.bytes), srcBuf), 0, 'off 模式应原样返回相同字节');
      assert.equal(listVbufTmpDirs().filter((d) => !beforeVbuf.has(d)).length, 0);
      console.log('  PASS  compressBuffer mode=off：字节完全一致且不创建临时目录');
    }

    // 3m. compressBuffer：运行中取消（AbortSignal）返回 cancelled=true 且无临时目录残留
    {
      const beforeVbuf = new Set(listVbufTmpDirs());
      const beforeVc = new Set(listVcompressTmpDirs());
      const ac = new AbortController();
      const t0 = Date.now();
      const p = compressBuffer(longBytes, { preset: 'crf-clear', crf: 18, signal: ac.signal }, {
        onProgress: (info) => {
          if (info && info.percent >= 1) ac.abort();
        },
      });
      // 兜底定时取消（防止编码过快未触发进度回调）
      const fallbackTimer = setTimeout(() => ac.abort(), 1500);
      const res = await p;
      clearTimeout(fallbackTimer);
      const elapsedMs = Date.now() - t0;
      assert.equal(res.ok, false, '取消应返回 ok:false：' + JSON.stringify(res));
      assert.equal(res.cancelled, true, '取消应返回 cancelled:true：' + JSON.stringify(res));
      await new Promise((r) => setTimeout(r, 500));
      const afterVbuf = listVbufTmpDirs().filter((d) => !beforeVbuf.has(d));
      const afterVc = listVcompressTmpDirs().filter((d) => !beforeVc.has(d));
      assert.equal(afterVbuf.length, 0, '取消后 jizura-vbuf-* 必须清空：' + afterVbuf.join(', '));
      assert.equal(afterVc.length, 0, '取消后 jizura-vcompress-* 必须清空：' + afterVc.join(', '));
      console.log(`  PASS  compressBuffer 取消：${elapsedMs}ms 返回 cancelled=true，jizura-vbuf / jizura-vcompress 临时目录零残留`);
    }

    // 3n. IPC jz:vcompress-start-buffer：与 jz:vcompress-start 共用单任务锁 + jz:vcompress-cancel 取消有效
    {
      const handlers = new Map();
      const fakeElectron = {
        ipcMain: {
          removeHandler(ch) { handlers.delete(ch); },
          handle(ch, fn) {
            if (handlers.has(ch)) throw new Error('重复注册 handler：' + ch);
            handlers.set(ch, fn);
          },
        },
        dialog: { async showOpenDialog() { return { canceled: true, filePaths: [] }; } },
        shell: { showItemInFolder() {} },
      };
      desktopMod.register(null, fakeElectron);
      const sent = [];
      const event = { sender: { isDestroyed: () => false, send: (ch, data) => sent.push({ ch, data }) } };

      const beforeVbuf = new Set(listVbufTmpDirs());
      const beforeVc = new Set(listVcompressTmpDirs());

      const bufStartPromise = handlers.get('jz:vcompress-start-buffer')(event, {
        bytes: longBytes,
        compress: { mode: 'light', crf: 18 },
        durationSec: 20, width: 1280, height: 720,
      });
      await new Promise((r) => setTimeout(r, 150));

      // 与 jz:vcompress-start 共享单任务锁：并发启动另一个文件任务或 buffer 任务都必须被拒绝
      const concurrentFile = await handlers.get('jz:vcompress-start')(event, { inputPath: src, preset: 'crf-clear' });
      assert.equal(concurrentFile.ok, false);
      assert.match(concurrentFile.error, /已有压缩任务正在进行/);
      const concurrentBuf = await handlers.get('jz:vcompress-start-buffer')(event, { bytes: longBytes, compress: { mode: 'light' } });
      assert.equal(concurrentBuf.ok, false);
      assert.match(concurrentBuf.error, /已有压缩任务正在进行/);

      const cancelRes = await handlers.get('jz:vcompress-cancel')({}, {});
      assert.deepEqual(cancelRes, { ok: true });
      const bufRes = await bufStartPromise;
      assert.equal(bufRes.ok, false);
      assert.equal(bufRes.cancelled, true, 'jz:vcompress-start-buffer 应被 cancel 取消：' + JSON.stringify(bufRes));
      assert.ok(sent.some((s) => s.ch === 'jz:vcompress-progress'), 'start-buffer 应推送进度到 jz:vcompress-progress');

      await new Promise((r) => setTimeout(r, 500));
      const afterVbuf = listVbufTmpDirs().filter((d) => !beforeVbuf.has(d));
      const afterVc = listVcompressTmpDirs().filter((d) => !beforeVc.has(d));
      assert.equal(afterVbuf.length, 0, 'IPC buffer 取消后不应残留 jizura-vbuf-*');
      assert.equal(afterVc.length, 0, 'IPC buffer 取消后不应残留 jizura-vcompress-*');
      integrationStats.ipcBufferCancel = { cancelled: bufRes.cancelled, leakedVbuf: afterVbuf.length };
      console.log('  PASS  IPC start-buffer：已注册、与 start 共享单任务锁、cancel 取消成功且临时目录零残留');
    }
  }
} catch (err) {
  pureFailed += 1;
  failures.push({ name: '真实 FFmpeg 集成测试', err });
  console.error('  FAIL  真实 FFmpeg 集成测试 -> ' + (err && err.stack || err));
} finally {
  if (prevFfmpegEnv === undefined) delete process.env.JIZURA_FFMPEG;
  else process.env.JIZURA_FFMPEG = prevFfmpegEnv;
  if (prevFfprobeEnv === undefined) delete process.env.JIZURA_FFPROBE;
  else process.env.JIZURA_FFPROBE = prevFfprobeEnv;

  for (const d of testDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {
      console.error('  清理测试目录失败：' + d + ' -> ' + e.message);
    }
  }
}

console.log('\n================ 测试汇总 ================');
console.log(`纯函数与参数构造：${purePassed} 项 PASS，${pureFailed} 项 FAIL`);
if (skipReason) {
  console.log('真实 FFmpeg 集成：SKIP（' + skipReason + '）');
} else if (integrationStats.crfClear) {
  console.log('真实 FFmpeg 集成：已执行');
  console.log(`  - 源文件：${integrationStats.sourceBytes} bytes`);
  console.log(`  - crf-clear：${integrationStats.crfClear.before} -> ${integrationStats.crfClear.after} bytes（-${integrationStats.crfClear.savedPercent}%）`);
  console.log(`  - target-size：${integrationStats.targetSize.before} -> ${integrationStats.targetSize.after} bytes（目标 0.35MB）`);
  console.log(`  - 取消响应：${integrationStats.cancel.elapsedMs} ms，残留临时目录 ${integrationStats.cancel.leakedDirs}`);
} else {
  console.log('真实 FFmpeg 集成：失败（见上方错误）');
}

if (failures.length > 0 || pureFailed > 0) {
  process.exitCode = 1;
  process.exit(1);
}
console.log('ALL PASS');
process.exit(0);
