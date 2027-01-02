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
  const duration = probe && probe.ok ? Number(probe.duration) || 0 : 0;
  if (preset === 'target-size' && (!probe || !probe.ok || !(duration > 0))) {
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
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_err) {}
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
  probeVideo,
  buildFfmpegArgs,
  parseProgressChunk,
  parseDurationFromStderr,
  findFfmpeg,
  findFfprobe,
  isRegistered: () => registered,
  _internals: { resolveTargetOutput, runFfmpegStage },
};
