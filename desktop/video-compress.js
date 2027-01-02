/* desktop/video-compress.js — 桌面端可选视频二次压缩后端（FFmpeg）
 *
 * 纯逻辑函数（buildFfmpegArgs / parseProgressChunk / parseDurationFromStderr / probeVideo / compressFile）
 * 不依赖 Electron，可在纯 Node 测试环境直接 require 与调用。
 * register() 由主进程显式调用（懒 require electron），挂载 jz:vcompress-* IPC。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

let electronRef = null;
try {
  if (process.versions && process.versions.electron) {
    const e = require('electron');
    if (e && typeof e === 'object' && e.ipcMain) electronRef = e;
  }
} catch (_err) {}

function getElectron() {
  if (electronRef) return electronRef;
  try {
    const e = require('electron');
    if (e && typeof e === 'object' && e.ipcMain) {
      electronRef = e;
      return electronRef;
    }
  } catch (_err) {}
  return null;
}

/* -------------------------------------------------------------------------- */
/* 可执行文件定位                                                              */
/* -------------------------------------------------------------------------- */

function exeName(name) {
  return process.platform === 'win32' ? name + '.exe' : name;
}

function candidateFfmpegPaths() {
  const out = [];
  if (process.env.JIZURA_FFMPEG) out.push(process.env.JIZURA_FFMPEG);
  const bin = exeName('ffmpeg');
  if (process.resourcesPath) out.push(path.join(process.resourcesPath, 'asr', bin));
  out.push(path.resolve(__dirname, '..', '.build-tools', 'asr', bin));
  return out;
}

function candidateFfprobePaths() {
  const out = [];
  if (process.env.JIZURA_FFPROBE) out.push(process.env.JIZURA_FFPROBE);
  const bin = exeName('ffprobe');
  if (process.resourcesPath) out.push(path.join(process.resourcesPath, 'asr', bin));
  out.push(path.resolve(__dirname, '..', '.build-tools', 'asr', bin));
  return out;
}

function firstExistingPath(list) {
  for (const p of list) {
    if (!p) continue;
    try { if (fs.existsSync(p) && fs.statSync(p).isFile()) return p; } catch (_err) {}
  }
  return null;
}

function getCoreJvc() {
  const candidates = [
    path.join(__dirname, 'core', 'video-compress.js'),
    path.join(__dirname, '..', 'core', 'video-compress.js'),
    path.resolve(process.cwd(), 'core', 'video-compress.js'),
  ];
  for (const file of candidates) {
    try {
      const m = require(file);
      if (m && typeof m.resolveCompressConfig === 'function') return m;
      if (globalThis.JVC && typeof globalThis.JVC.resolveCompressConfig === 'function') return globalThis.JVC;
    } catch (_err) {}
  }
  if (globalThis.JVC && typeof globalThis.JVC.resolveCompressConfig === 'function') return globalThis.JVC;
  return null;
}

function fallbackResolveCompressConfig(input) {
  const modes = ['off', 'light', 'balanced', 'small', 'customSize'];
  const raw = input && typeof input === 'object' ? input : (typeof input === 'string' ? { mode: input } : {});
  const mode = modes.indexOf(raw.mode) !== -1 ? raw.mode : 'off';
  let targetMB = Number(raw.targetMB);
  if (!Number.isFinite(targetMB) || targetMB < 1) targetMB = 100;
  targetMB = Math.min(8192, targetMB);
  return {
    mode,
    targetMB,
    downscale: Boolean(raw.downscale),
    stripGrain: Boolean(raw.stripGrain),
    codec: ['auto', 'h264', 'h265'].indexOf(raw.codec) !== -1 ? raw.codec : 'auto',
  };
}

/**
 * 将渲染层的 project.compress 配置映射为 FFmpeg 压缩参数（纯函数，可单测）。
 * - off        → 不压缩
 * - light      → crf-clear, crf=21
 * - balanced   → crf-clear, crf=24
 * - small      → crf-clear, crf=27
 * - customSize → target-size（两遍编码，需要有效时长）
 */
function compressOptionsFromProject(input, opts) {
  const jvc = getCoreJvc();
  const cfg = jvc ? jvc.resolveCompressConfig(input) : fallbackResolveCompressConfig(input);
  const o = opts || {};
  const out = {
    mode: cfg.mode,
    stripGrain: Boolean(cfg.stripGrain),
    preset: 'crf-clear',
  };
  if (cfg.mode === 'off') return out;
  if (cfg.mode === 'light') out.crf = 21;
  else if (cfg.mode === 'balanced') out.crf = 24;
  else if (cfg.mode === 'small') out.crf = 27;
  else if (cfg.mode === 'customSize') {
    out.preset = 'target-size';
    out.targetMB = cfg.targetMB;
  }
  if (cfg.downscale) {
    const w = Number(o.width) || 0;
    const h = Number(o.height) || 0;
    let dims = null;
    if (w > 0 && h > 0) {
      dims = jvc && typeof jvc.effectiveDimensions === 'function'
        ? jvc.effectiveDimensions(w, h, w / h, cfg)
        : [Math.max(2, Math.round(w / 2) * 2), Math.max(2, Math.round(h / 2) * 2)];
    }
    if (dims && dims[0] > 0 && dims[1] > 0) out.resolution = dims;
  }
  return out;
}

function findFfmpeg() {
  return firstExistingPath(candidateFfmpegPaths()) || 'ffmpeg';
}

function findFfprobe() {
  return firstExistingPath(candidateFfprobePaths()) || 'ffprobe';
}

/* -------------------------------------------------------------------------- */
/* 参数构造与进度解析（纯函数）                                                 */
/* -------------------------------------------------------------------------- */

function clampInt(v, lo, hi, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

function buildFfmpegArgs(opts) {
  const o = opts || {};
  const inputPath = String(o.inputPath || '');
  const outputPath = String(o.outputPath || '');
  const preset = o.preset || 'crf-clear';
  const stripGrain = Boolean(o.stripGrain);
  const pass = o.pass === 2 ? 2 : 1;

  const args = ['-hide_banner', '-y', '-i', inputPath];
  const filters = [];
  if (Array.isArray(o.resolution) && o.resolution.length >= 2) {
    const tw = Math.round(Number(o.resolution[0]));
    const th = Math.round(Number(o.resolution[1]));
    if (Number.isFinite(tw) && Number.isFinite(th) && tw > 0 && th > 0) {
      filters.push('scale=' + tw + ':' + th + ':flags=lanczos');
    }
  }
  if (stripGrain) filters.push('hqdn3d=1.5:1.5:4:4');
  if (filters.length) args.push('-vf', filters.join(','));

  args.push('-progress', 'pipe:1', '-nostats');

  if (preset === 'crf-hevc') {
    const crf = clampInt(o.crf, 20, 36, 26);
    args.push(
      '-c:v', 'libx265', '-preset', 'medium', '-crf', String(crf),
      '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart', outputPath
    );
  } else if (preset === 'target-size') {
    const rawMb = Number(o.targetMB);
    const targetMB = Number.isFinite(rawMb) && rawMb > 0 ? rawMb : 100;
    const rawDur = Number(o.duration);
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 1;
    const totalKbps = Math.max(200, Math.round((targetMB * 8192 / Math.max(1, duration)) * 0.94));
    const videoKbps = Math.max(80, totalKbps - 128);
    const passLogFile = o.passLogFile ? String(o.passLogFile) : path.join(os.tmpdir(), 'jizura-vcompress-passlog');

    if (pass === 1) {
      const nullOut = o.pass1Output
        ? String(o.pass1Output)
        : (process.platform === 'win32' ? 'NUL' : '/dev/null');
      args.push(
        '-c:v', 'libx264', '-preset', 'slow', '-b:v', videoKbps + 'k',
        '-pass', '1', '-passlogfile', passLogFile,
        '-pix_fmt', 'yuv420p',
        '-an', '-f', 'mp4', nullOut
      );
    } else {
      args.push(
        '-c:v', 'libx264', '-preset', 'slow', '-b:v', videoKbps + 'k',
        '-pass', '2', '-passlogfile', passLogFile,
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart', outputPath
      );
    }
  } else {
    // crf-clear（默认）
    const crf = clampInt(o.crf, 18, 32, 23);
    args.push(
      '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf),
      '-tune', 'animation', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart', outputPath
    );
  }
  return args;
}

function parseProgressChunk(line) {
  const out = {};
  const s = String(line == null ? '' : line);
  let m = s.match(/(?:^|[\r\n\s])out_time_(?:us|ms)\s*=\s*(-?\d+(?:\.\d+)?)/);
  if (!m) m = s.match(/^out_time_(?:us|ms)\s*=\s*(-?\d+(?:\.\d+)?)/);
  if (m) {
    const seconds = Number(m[1]) / 1e6;
    out.seconds = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
    return out;
  }
  m = s.match(/(?:^|[\r\n\s])out_time\s*=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (m) {
    out.seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    return out;
  }
  m = s.match(/(?:^|[\r\n\s])progress\s*=\s*(continue|end)\b/);
  if (m) {
    out.progress = m[1];
    out.done = m[1] === 'end';
    return out;
  }
  m = s.match(/(?:^|[\r\n\s])speed\s*=\s*([0-9.]+)x/);
  if (m) {
    out.speed = Number(m[1]);
    return out;
  }
  return out;
}

function parseDurationFromStderr(stderr) {
  const s = String(stderr || '');
  const dm = s.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const duration = dm ? (Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3])) : 0;
  let width = 0, height = 0;
  const vm = s.match(/Video:\s*[^\r\n]*?\s(\d{2,5})x(\d{2,5})(?:\s|\[|,)/);
  if (vm) { width = Number(vm[1]); height = Number(vm[2]); }
  const bm = s.match(/bitrate:\s*(\d+)\s*kb\/s/);
  return {
    duration: Number.isFinite(duration) ? duration : 0,
    durationKnown: Boolean(dm && duration > 0),
    width,
    height,
    bitrateKbps: bm ? Number(bm[1]) : 0,
  };
}

/* -------------------------------------------------------------------------- */
/* 媒体探测                                                                   */
/* -------------------------------------------------------------------------- */

function runProbeProcess(exe, args, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '', stderr = '', timedOut = false;
    let proc;
    const finish = (code, spawnError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, spawnError: spawnError || null });
    };
    try {
      proc = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      finish(-1, String(err && err.message || err));
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill(); } catch (_err) {}
    }, timeoutMs || 8000);
    if (timer.unref) timer.unref();
    if (proc.stdout) proc.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    if (proc.stderr) proc.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    proc.on('error', (err) => finish(-1, String(err && err.message || err)));
    proc.on('close', (code) => finish(code == null ? -1 : code));
  });
}

function fallbackProbeFromFfmpeg(ffmpeg, filePath, sizeBytes) {
  return runProbeProcess(ffmpeg, ['-hide_banner', '-i', filePath], 10000).then((r) => {
    if (r.spawnError) {
      return { ok: false, error: 'FFmpeg 启动失败：' + r.spawnError };
    }
    const info = parseDurationFromStderr(r.stderr);
    return {
      ok: true,
      duration: info.duration,
      durationKnown: info.durationKnown,
      width: info.width,
      height: info.height,
      sizeBytes: sizeBytes,
      bitrateKbps: info.bitrateKbps,
    };
  });
}

async function probeVideo(filePath) {
  const target = String(filePath || '');
  let sizeBytes = 0;
  try {
    const st = fs.statSync(target);
    if (!st.isFile()) return { ok: false, error: '不是有效文件：' + target };
    sizeBytes = st.size;
  } catch (err) {
    return { ok: false, error: '无法读取文件：' + String(err && err.message || err) };
  }

  const ffmpeg = findFfmpeg();
  const localProbe = firstExistingPath(candidateFfprobePaths().filter(p => path.isAbsolute(p)));
  const pathProbe = process.env.JIZURA_FFPROBE || localProbe || findFfprobe();

  let probedDuration = null;
  if (pathProbe) {
    const pr = await runProbeProcess(pathProbe, [
      '-v', 'error', '-show_entries', 'format=duration,size', '-of', 'json', target,
    ], 8000);
    if (pr.code === 0) {
      try {
        const j = JSON.parse(pr.stdout || '{}');
        const dur = Number(j && j.format && j.format.duration);
        if (Number.isFinite(dur) && dur >= 0) probedDuration = dur;
      } catch (_err) {}
    }
  }
  const fb = await fallbackProbeFromFfmpeg(ffmpeg, target, sizeBytes);
  if (!fb.ok) return fb;
  if (probedDuration !== null) {
    return {
      ok: true,
      duration: probedDuration,
      durationKnown: probedDuration > 0,
      width: fb.width,
      height: fb.height,
      sizeBytes: fb.sizeBytes,
      bitrateKbps: fb.bitrateKbps || 0,
    };
  }
  return fb;
}

/* -------------------------------------------------------------------------- */
/* 进程执行与取消                                                             */
/* -------------------------------------------------------------------------- */

function killProcessTree(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode) return;
  const pid = proc.pid;
  if (process.platform === 'win32') {
    try {
      if (pid) spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else proc.kill();
    } catch (_err) {
      try { proc.kill(); } catch (_e) {}
    }
  } else {
    try { proc.kill('SIGKILL'); } catch (_err) {}
  }
}

function runFfmpegStage(ffmpeg, args, ctx) {
  return new Promise((resolve) => {
    if (ctx.cancelled || (ctx.signal && ctx.signal.aborted)) {
      ctx.cancelled = true;
      resolve({ code: -1, cancelled: true, stderrTail: '' });
      return;
    }

    let proc;
    try {
      proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ code: -1, cancelled: false, stderrTail: String(err && err.message || err) });
      return;
    }

    ctx.proc = proc;
    ctx.procs.add(proc);
    let stderrTail = '';
    let stdoutLineBuf = '';
    let speed = '';
    let done = false;

    const finish = (code, spawnErr) => {
      if (done) return;
      done = true;
      ctx.procs.delete(proc);
      if (ctx.proc === proc) ctx.proc = null;
      const cancelled = Boolean(ctx.cancelled || (ctx.signal && ctx.signal.aborted));
      if (spawnErr && !stderrTail) stderrTail = String(spawnErr);
      resolve({ code: code == null ? -1 : code, cancelled, stderrTail });
    };

    const onAbort = () => {
      ctx.cancelled = true;
      killProcessTree(proc);
    };
    if (ctx.signal) {
      if (ctx.signal.aborted) onAbort();
      else ctx.signal.addEventListener('abort', onAbort, { once: true });
    }

    const emitLine = (line) => {
      if (!line) return;
      const p = parseProgressChunk(line);
      if (typeof p.speed === 'number') speed = p.speed.toFixed(1) + 'x';
      if (typeof p.seconds === 'number') {
        const dur = ctx.duration > 0 ? ctx.duration : 0;
        const rawRatio = dur > 0 ? Math.min(1, Math.max(0, p.seconds / dur)) : 0;
        let percent;
        if (ctx.totalPasses === 2) {
          percent = ctx.passIndex === 1
            ? Math.round(rawRatio * 45)
            : 45 + Math.round(rawRatio * 54);
          percent = Math.min(99, Math.max(0, percent));
        } else {
          percent = Math.min(99, Math.max(0, Math.round(rawRatio * 100)));
        }
        if (ctx.onProgress) {
          try {
            ctx.onProgress({
              percent,
              stage: ctx.totalPasses === 2 ? ('第' + ctx.passIndex + '遍编码') : '压缩中',
              speed,
              seconds: p.seconds,
            });
          } catch (_err) {}
        }
      }
    };

    proc.stdout.on('data', (d) => {
      stdoutLineBuf += d.toString('utf8');
      const parts = stdoutLineBuf.split(/\r?\n/);
      stdoutLineBuf = parts.pop() || '';
      for (const ln of parts) emitLine(ln.trim());
    });
    proc.stderr.on('data', (d) => {
      stderrTail = (stderrTail + d.toString('utf8')).slice(-4000);
    });
    proc.on('error', (err) => finish(-1, String(err && err.message || err)));
    proc.on('close', (code) => {
      if (ctx.signal) ctx.signal.removeEventListener('abort', onAbort);
      if (stdoutLineBuf) emitLine(stdoutLineBuf.trim());
      finish(code, null);
    });
  });
}

function resolveTargetOutput(inputPath, requested, overwrite) {
  const dir = path.dirname(inputPath);
  const ext = path.extname(inputPath);
  const base = path.basename(inputPath, ext);
  const defaultOut = path.join(dir, base + '_compressed.mp4');
  const desired = requested ? path.resolve(String(requested)) : defaultOut;
  if (overwrite || !fs.existsSync(desired)) return desired;
  let idx = 1;
  for (;;) {
    const stem = desired.replace(/\.mp4$/i, '');
    const candidate = stem + '-' + idx + '.mp4';
    if (!fs.existsSync(candidate)) return candidate;
    idx += 1;
  }
}

function moveFileIntoPlace(src, dest) {
  try {
    fs.renameSync(src, dest);
    return;
  } catch (_err) {}
  fs.copyFileSync(src, dest);
  try { fs.unlinkSync(src); } catch (_err) {}
}

/* -------------------------------------------------------------------------- */
/* 压缩核心（纯 Node 可调用）                                                  */
/* -------------------------------------------------------------------------- */

async function compressFile(opts, hooks) {
  const o = opts || {};
  const h = hooks || {};
  const onProgress = typeof h.onProgress === 'function' ? h.onProgress : null;
  const signal = o.signal || h.signal || null;

  const inputPath = String(o.inputPath || '');
  if (!inputPath || !fs.existsSync(inputPath)) {
    return { ok: false, error: '找不到输入文件：' + inputPath };
  }
  const preset = ['crf-clear', 'crf-hevc', 'target-size'].indexOf(o.preset) !== -1 ? o.preset : 'crf-clear';
  const totalPasses = preset === 'target-size' ? 2 : 1;

  const probe = await probeVideo(inputPath);
  if (signal && signal.aborted) {
    return { ok: false, cancelled: true, error: '已取消压缩' };
  }
  const probedDuration = probe && probe.ok ? Number(probe.duration) || 0 : 0;
  const optDuration = Number(o.durationSec);
  const duration = (Number.isFinite(optDuration) && optDuration > 0) ? optDuration : probedDuration;
  if (preset === 'target-size' && !(duration > 0)) {
    return { ok: false, error: '无法读取视频时长，无法计算目标码率' };
  }

  const targetOut = resolveTargetOutput(inputPath, o.outputPath, Boolean(o.overwrite));
  const tmpDir = path.join(os.tmpdir(), 'jizura-vcompress-' + crypto.randomBytes(6).toString('hex'));
  try { fs.mkdirSync(tmpDir, { recursive: true }); } catch (err) {
    return { ok: false, error: '无法创建临时目录：' + String(err && err.message || err) };
  }
  const tmpOut = path.join(tmpDir, 'out.mp4');
  const passLogFile = path.join(tmpDir, 'ffmpeg-pass.log');
  const ffmpeg = findFfmpeg();
  let effectiveRes = null;
  if (Array.isArray(o.resolution) && o.resolution.length >= 2) {
    const tw = Math.max(2, Math.round(Number(o.resolution[0]) / 2) * 2);
    const th = Math.max(2, Math.round(Number(o.resolution[1]) / 2) * 2);
    if (Number.isFinite(tw) && Number.isFinite(th)) {
      const pw = probe && probe.width ? Number(probe.width) : 0;
      const ph = probe && probe.height ? Number(probe.height) : 0;
      if (!pw || !ph || tw < pw || th < ph) effectiveRes = [tw, th];
    }
  }
  const ctx = {
    cancelled: false,
    signal,
    proc: null,
    procs: new Set(),
    duration,
    totalPasses,
    passIndex: 1,
    onProgress,
  };

  const cleanupTmp = () => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }); } catch (_err) {}
  };
  const emitProgress = (percent, stage) => {
    if (!onProgress) return;
    try { onProgress({ percent, stage, speed: '' }); } catch (_err) {}
  };

  try {
    emitProgress(0, totalPasses === 2 ? '第1遍编码' : '压缩中');

    for (let pass = 1; pass <= totalPasses; pass += 1) {
      ctx.passIndex = pass;
      if (ctx.cancelled || (signal && signal.aborted)) {
        cleanupTmp();
        return { ok: false, cancelled: true, error: '已取消压缩' };
      }
      const args = buildFfmpegArgs({
        inputPath,
        outputPath: tmpOut,
        preset,
        targetMB: o.targetMB,
        crf: o.crf,
        duration: duration || o.duration || 10,
        resolution: effectiveRes,
        stripGrain: Boolean(o.stripGrain),
        pass,
        passLogFile,
      });
      const res = await runFfmpegStage(ffmpeg, args, ctx);
      if (res.cancelled || ctx.cancelled || (signal && signal.aborted)) {
        cleanupTmp();
        return { ok: false, cancelled: true, error: '已取消压缩' };
      }
      if (res.code !== 0) {
        cleanupTmp();
        const passHint = totalPasses === 2 ? '（第' + pass + '遍）' : '';
        return {
          ok: false,
          error: '压缩失败' + passHint + '（ffmpeg 退出码 ' + res.code + '）：' + String(res.stderrTail || '').slice(-500),
        };
      }
    }

    const originalBytes = fs.statSync(inputPath).size;
    if (!fs.existsSync(tmpOut)) {
      cleanupTmp();
      return { ok: false, error: '压缩失败：ffmpeg 未生成输出文件' };
    }
    const newBytes = fs.statSync(tmpOut).size;

    if (newBytes >= originalBytes) {
      cleanupTmp();
      return {
        ok: true,
        largerThanOriginal: true,
        originalBytes,
        outputBytes: newBytes,
        savedBytes: 0,
        savedPercent: 0,
        message: '压缩后的体积不小于原文件，已保留原文件未做替换。',
      };
    }

    emitProgress(99, '正在写入文件');
    moveFileIntoPlace(tmpOut, targetOut);
    cleanupTmp();
    return {
      ok: true,
      outputPath: targetOut,
      originalBytes,
      outputBytes: newBytes,
      savedBytes: originalBytes - newBytes,
      savedPercent: Math.round((1 - newBytes / originalBytes) * 1000) / 10,
    };
  } catch (err) {
    for (const p of ctx.procs) killProcessTree(p);
    cleanupTmp();
    if (ctx.cancelled || (signal && signal.aborted)) {
      return { ok: false, cancelled: true, error: '已取消压缩' };
    }
    return { ok: false, error: '压缩异常：' + String(err && err.message || err) };
  }
}

/* -------------------------------------------------------------------------- */
/* 字节流压缩（内存 Blob → 系统临时文件 → compressFile → 字节返回，临时目录必清理） */
/* -------------------------------------------------------------------------- */

const MAX_BUFFER_INPUT_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB

function toInputBuffer(inputBytes) {
  if (inputBytes == null) return null;
  if (Buffer.isBuffer(inputBytes)) {
    return Buffer.from(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength);
  }
  if (inputBytes instanceof Uint8Array) {
    return Buffer.from(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength);
  }
  if (inputBytes instanceof ArrayBuffer) {
    return Buffer.from(new Uint8Array(inputBytes));
  }
  if (ArrayBuffer.isView(inputBytes)) {
    return Buffer.from(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength);
  }
  return null;
}

function removeDirRobust(dir) {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  } catch (_err) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_e) {}
  }
}

/**
 * 压缩内存中的 MP4 字节，返回压缩后的字节（不落用户目录）。
 * @param {Buffer|Uint8Array|ArrayBuffer} inputBytes
 * @param {object} opts - { compress, preset, crf, targetMB, resolution, stripGrain, width, height, durationSec, signal }
 * @param {object} hooks - { onProgress(info), signal }
 */
async function compressBuffer(inputBytes, opts = {}, hooks = {}) {
  const o = opts || {};
  const h = hooks || {};
  const signal = o.signal || h.signal || null;
  const onProgress = typeof h.onProgress === 'function' ? h.onProgress : null;

  const buf = toInputBuffer(inputBytes);
  if (!buf || buf.byteLength <= 0) {
    return { ok: false, error: '压缩输入为空或类型不受支持（需要 Uint8Array / Buffer / ArrayBuffer）' };
  }
  if (buf.byteLength > MAX_BUFFER_INPUT_BYTES) {
    return { ok: false, error: '视频过大（超过 4GB 内存压缩上限），请使用文件路径压缩' };
  }
  if (signal && signal.aborted) {
    return { ok: false, cancelled: true, error: '已取消压缩' };
  }

  const originalBytes = buf.length;
  const rawCompress = o.compress !== undefined ? o.compress : null;
  const mapped = compressOptionsFromProject(rawCompress, {
    width: o.width,
    height: o.height,
  });
  const mode = mapped.mode;

  // 显式 compress 配置时按 compress 模式驱动；未传 compress 时兼容直接传 preset/crf/targetMB 调用
  let preset, crf, targetMB, stripGrain, resolution;
  if (o.compress !== undefined && o.compress !== null) {
    if (mode === 'off') {
      return {
        ok: true,
        bytes: buf,
        originalBytes,
        outputBytes: originalBytes,
        savedPercent: 0,
        largerThanOriginal: false,
        skipped: true,
      };
    }
    preset = mapped.preset;
    crf = mapped.crf;
    targetMB = mapped.targetMB;
    stripGrain = mapped.stripGrain;
    resolution = mapped.resolution || null;
  } else {
    preset = ['crf-clear', 'crf-hevc', 'target-size'].indexOf(o.preset) !== -1 ? o.preset : 'crf-clear';
    crf = o.crf;
    targetMB = o.targetMB;
    stripGrain = Boolean(o.stripGrain);
    resolution = Array.isArray(o.resolution) ? o.resolution : (mapped.resolution || null);
  }

  // 分辨率降档：compress.downscale 为真且未显式给 width/height 时，稍后 probe 源尺寸再算一次
  const jvcCore = getCoreJvc();
  const cfgObj = rawCompress !== null ? (jvcCore ? jvcCore.resolveCompressConfig(rawCompress) : fallbackResolveCompressConfig(rawCompress)) : null;

  const tmpDir = path.join(os.tmpdir(), 'jizura-vbuf-' + crypto.randomBytes(6).toString('hex'));
  const inputPath = path.join(tmpDir, 'input.mp4');
  const outputPath = path.join(tmpDir, 'out.mp4');

  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(inputPath, buf);
    if (signal && signal.aborted) {
      return { ok: false, cancelled: true, error: '已取消压缩' };
    }

    let durationSec = Number(o.durationSec);
    if (preset === 'target-size' && !(Number.isFinite(durationSec) && durationSec > 0)) {
      const p = await probeVideo(inputPath);
      durationSec = p && p.ok ? Number(p.duration) || 0 : 0;
    }
    if (cfgObj && cfgObj.downscale && !resolution) {
      const p = await probeVideo(inputPath);
      if (p && p.ok && p.width > 0 && p.height > 0) {
        if (jvcCore && typeof jvcCore.effectiveDimensions === 'function') {
          resolution = jvcCore.effectiveDimensions(p.width, p.height, p.width / p.height, cfgObj);
        }
      }
    }

    const res = await compressFile({
      inputPath,
      outputPath,
      overwrite: true,
      preset,
      crf,
      targetMB,
      durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined,
      resolution,
      stripGrain,
      signal,
    }, { onProgress, signal });

    if (!res || !res.ok) {
      return res || { ok: false, error: '压缩失败' };
    }
    if (res.largerThanOriginal) {
      return {
        ok: true,
        bytes: buf,
        originalBytes,
        outputBytes: originalBytes,
        attemptedBytes: res.outputBytes,
        savedPercent: 0,
        largerThanOriginal: true,
      };
    }

    const outBuf = fs.readFileSync(res.outputPath || outputPath);
    return {
      ok: true,
      bytes: outBuf,
      originalBytes,
      outputBytes: outBuf.length,
      savedPercent: typeof res.savedPercent === 'number'
        ? res.savedPercent
        : Math.round((1 - outBuf.length / originalBytes) * 1000) / 10,
      largerThanOriginal: false,
    };
  } catch (err) {
    if (signal && signal.aborted) return { ok: false, cancelled: true, error: '已取消压缩' };
    return { ok: false, error: '压缩异常：' + String(err && err.message || err) };
  } finally {
    removeDirRobust(tmpDir);
  }
}

/* -------------------------------------------------------------------------- */
/* Electron IPC 注册（幂等）                                                  */
/* -------------------------------------------------------------------------- */

let currentJob = null;
let registered = false;

function safeSender(event, channel, payload) {
  try {
    const sender = event && event.sender;
    if (!sender || (typeof sender.isDestroyed === 'function' && sender.isDestroyed())) return;
    sender.send(channel, payload);
  } catch (_err) {}
}

function register(mainWindowOrNull, electronOverride) {
  const e = electronOverride || getElectron();
  if (!e || !e.ipcMain) {
    throw new Error('electron ipcMain 不可用，无法注册 video-compress IPC');
  }
  const { ipcMain, dialog, shell } = e;
  const channels = [
    'jz:vcompress-pick',
    'jz:vcompress-probe',
    'jz:vcompress-start',
    'jz:vcompress-start-buffer',
    'jz:vcompress-cancel',
    'jz:vcompress-open-folder',
  ];
  for (const ch of channels) {
    if (typeof ipcMain.removeHandler === 'function') ipcMain.removeHandler(ch);
  }

  ipcMain.handle('jz:vcompress-pick', async (event) => {
    const win = mainWindowOrNull || (e.BrowserWindow ? e.BrowserWindow.fromWebContents(event.sender) : null);
    const opts = {
      title: '选择要压缩的视频',
      properties: ['openFile'],
      filters: [{ name: '视频文件', extensions: ['mp4', 'mov', 'webm', 'mkv'] }],
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths || !r.filePaths.length) {
      return { ok: false, canceled: true };
    }
    const fp = r.filePaths[0];
    let sizeBytes = 0;
    try { sizeBytes = fs.statSync(fp).size; } catch (_err) {}
    return { ok: true, canceled: false, filePath: fp, sizeBytes };
  });

  ipcMain.handle('jz:vcompress-probe', async (_event, payload) => {
    const inputPath = payload && payload.inputPath;
    if (!inputPath) return { ok: false, error: '缺少 inputPath' };
    return probeVideo(inputPath);
  });

  ipcMain.handle('jz:vcompress-start', async (event, payload) => {
    if (currentJob) return { ok: false, error: '已有压缩任务正在进行' };
    const controller = new AbortController();
    currentJob = { controller, startedAt: Date.now() };
    const opts = Object.assign({}, payload || {}, { signal: controller.signal });
    try {
      const res = await compressFile(opts, {
        signal: controller.signal,
        onProgress: (info) => safeSender(event, 'jz:vcompress-progress', info),
      });
      return res;
    } finally {
      currentJob = null;
    }
  });

  ipcMain.handle('jz:vcompress-start-buffer', async (event, payload) => {
    if (currentJob) return { ok: false, error: '已有压缩任务正在进行' };
    const p = payload || {};
    const controller = new AbortController();
    currentJob = { controller, startedAt: Date.now(), kind: 'buffer' };
    try {
      const res = await compressBuffer(p.bytes, {
        compress: p.compress,
        preset: p.preset,
        crf: p.crf,
        targetMB: p.targetMB,
        stripGrain: p.stripGrain,
        resolution: p.resolution,
        durationSec: p.durationSec,
        width: p.width,
        height: p.height,
        signal: controller.signal,
      }, {
        signal: controller.signal,
        onProgress: (info) => safeSender(event, 'jz:vcompress-progress', info),
      });
      return res;
    } finally {
      currentJob = null;
    }
  });

  ipcMain.handle('jz:vcompress-cancel', async () => {
    if (currentJob && currentJob.controller) {
      try { currentJob.controller.abort(); } catch (_err) {}
    }
    return { ok: true };
  });

  ipcMain.handle('jz:vcompress-open-folder', async (_event, payload) => {
    const fp = payload && payload.filePath;
    if (!fp) return { ok: false, error: '缺少 filePath' };
    try {
      if (shell && typeof shell.showItemInFolder === 'function') shell.showItemInFolder(fp);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
  });

  registered = true;
  return module.exports;
}

module.exports = {
  register,
  compressFile,
  compressBuffer,
  compressOptionsFromProject,
  probeVideo,
  buildFfmpegArgs,
  parseProgressChunk,
  parseDurationFromStderr,
  findFfmpeg,
  findFfprobe,
  isRegistered: () => registered,
  _internals: { resolveTargetOutput, runFfmpegStage, toInputBuffer, MAX_BUFFER_INPUT_BYTES },
};
