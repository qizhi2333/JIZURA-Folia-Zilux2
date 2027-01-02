/* ============================================================================
 * desktop/asr.js — 本地语音识别字幕（Whisper large-v3 / SenseVoice / Demucs）
 * ----------------------------------------------------------------------------
 * 完全离线：
 *   - 主进程把输入音频临时解码成 WAV（ffmpeg），交给随包附带的 jizura-asr.exe；
 *   - 默认使用常驻 worker（jizura-asr.exe --serve，JSON-lines 协议），模型只加载一次；
 *   - 旧版 exe 不支持 --serve 时自动退回单次调用模式；
 *   - exe 不可用且配置了 JIZURA_ASR_PYTHON 或系统有 python 时，可用 python 运行
 *     desktop/asr-cli.py --serve（开发环境）；
 *   - 结果按 输入 sha256 + 模型/工具文件 size/mtime + 语言/separate 参数 缓存在
 *     userData/asr-cache（或 os.tmpdir()/asr-cache），带容量上限和 LRU 清理；
 *   - payload.force === true 绕过缓存；
 *   - 取消会结束 ffmpeg/单次识别子进程树，并向 worker 发 cancel；协作取消失败则
 *     Windows 下用 taskkill /PID x /T /F 结束 worker 进程树，临时目录全部清理。
 *
 * transcribe(payload) 返回结构向后兼容：
 *   {ok,language,model,duration,segments:[{start,end,text,words?}],srt,vtt,lrc,log,engine}
 *   engine: 'sensevoice' | 'whisper' | 'demucs+whisper'
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { app, ipcMain, dialog, shell, BrowserWindow } = require('electron');
const { installModelZip, installModelFolder } = require('./model-package');

const LANGS = {
  auto: { whisper: 'auto', label: '自动' },
  zh: { whisper: 'zh', label: '中文' },
  yue: { whisper: 'yue', label: '粤语' },
  en: { whisper: 'en', label: 'English' },
  ja: { whisper: 'ja', label: '日本語' }
};

const CACHE_VERSION = 'asr-v2';

/* currentProc 现在真正持有当前任务：{ cancelled, children:Set, tempDirs:[], worker, phase, ... } */
let currentProc = null;
let lastLog = [];
let currentSender = null;

/* 常驻 worker 状态 */
let worker = null;
let workerStarting = null;
let workerUnsupported = false;
let pythonWorkerFailed = false;
let nextId = 1;
let pythonCache;

/* -------------------------------------------------------------------------- */
/* 基础日志 / 进度 / 路径                                                     */
/* -------------------------------------------------------------------------- */

function pushLog(line) {
  const s = String(line == null ? '' : line).trim();
  if (!s) return;
  lastLog.push(s);
  if (lastLog.length > 80) lastLog.shift();
}

function sendProgress(percent, stage, detail) {
  if (!currentSender || currentSender.isDestroyed()) return;
  try {
    currentSender.send('jz:asr-progress', {
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      stage: String(stage || ''),
      detail: detail ? String(detail) : ''
    });
  } catch (e) { /* 窗口关闭时忽略 */ }
}

function modelConfigFile() {
  try { return path.join(app.getPath('userData'), 'asr-model-dir.json'); } catch (e) { return null; }
}
function defaultExternalModelDir() {
  try { return path.join(app.getPath('userData'), 'asr-models'); } catch (e) { return path.join(os.tmpdir(), 'jizura-asr-models'); }
}
function readCustomModelDir() {
  const f = modelConfigFile();
  if (!f) return '';
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j && typeof j.dir === 'string' ? j.dir : ''; } catch (e) { return ''; }
}
function writeCustomModelDir(dir) {
  const f = modelConfigFile();
  if (!f) return false;
  try { fs.writeFileSync(f, JSON.stringify({ dir: dir ? path.resolve(dir) : '' }, null, 2), 'utf8'); return true; } catch (e) { return false; }
}
/*
 * 模型根目录（模型一律外置，安装包不捆绑 ONNX 模型权重）：
 *   1. 用户在 asr-model-dir.json 指定的自定义目录
 *   2. 默认外部目录 %APPDATA%\JIZURA\asr-models（userData/asr-models）
 *   3. 显式环境变量 JIZURA_MODEL_DIR（开发/测试覆盖；开发态可指向仓库的 .build-tools/asr）
 *      （若未设 JIZURA_MODEL_DIR，显式指定的 JIZURA_ASR_DIR 作为开发态模型目录兜底，
 *        方便开发者在同一目录存放运行组件与模型；生产环境两者都不设。）
 * 注意：process.resourcesPath/asr 与 .build-tools/asr 只作为「运行组件」（jizura-asr.exe / ffmpeg.exe）
 *       的来源，不再作为默认模型目录，避免安装目录里的残留/测试模型掩盖外置模型状态。
 */
function modelRoots() {
  const out = [];
  const custom = readCustomModelDir();
  if (custom) out.push(path.resolve(custom));
  out.push(defaultExternalModelDir());
  if (process.env.JIZURA_MODEL_DIR) out.push(path.resolve(process.env.JIZURA_MODEL_DIR));
  else if (process.env.JIZURA_ASR_DIR) out.push(path.resolve(process.env.JIZURA_ASR_DIR));
  return out;
}

/* 运行组件目录：只放 jizura-asr.exe / ffmpeg.exe 等可执行组件，不在这里找模型权重。 */
function roots() {
  const out = [];
  if (process.env.JIZURA_ASR_DIR) out.push(path.resolve(process.env.JIZURA_ASR_DIR));
  if (process.resourcesPath) out.push(path.join(process.resourcesPath, 'asr'));
  out.push(path.join(__dirname, '..', '.build-tools', 'asr'));
  out.push(path.join(__dirname, '..', 'asr'));
  return out;
}

function isSenseComplete(dir) {
  return fs.existsSync(path.join(dir, 'sensevoice', 'model.int8.onnx'))
    && fs.existsSync(path.join(dir, 'sensevoice', 'tokens.txt'));
}
function isWhisperComplete(dir) {
  const w = path.join(dir, 'whisper');
  return fs.existsSync(path.join(w, 'large-v3-encoder.int8.onnx'))
    && fs.existsSync(path.join(w, 'large-v3-decoder.int8.onnx'))
    && fs.existsSync(path.join(w, 'large-v3-tokens.txt'));
}
function probeModelDir(dir) {
  const d = dir && path.resolve(dir);
  const sensevoice = !!(d && isSenseComplete(d));
  const whisper = !!(d && isWhisperComplete(d));
  const demucs = !!(d && fs.existsSync(path.join(d, 'separate', 'htdemucs.onnx')));
  const vad = !!(d && fs.existsSync(path.join(d, 'vad', 'silero_vad_v5.onnx')));
  return { dir: d || '', sensevoice, whisper, demucs, vad, ready: sensevoice || whisper };
}
function modelStatusSnapshot() {
  const activeDir = findModelDir();
  const active = probeModelDir(activeDir);
  // 逐个根目录汇总可用模型（例如自定义目录只有 SenseVoice、默认目录有 Whisper 时仍能如实显示）
  const merged = { sensevoice: false, whisper: false, demucs: false, vad: false };
  for (const root of modelRoots()) {
    for (const candidate of [root, path.join(root, 'asr-models')]) {
      const p = probeModelDir(candidate);
      merged.sensevoice = merged.sensevoice || p.sensevoice;
      merged.whisper = merged.whisper || p.whisper;
      merged.demucs = merged.demucs || p.demucs;
      merged.vad = merged.vad || p.vad;
    }
  }
  return {
    ok: true,
    modelDir: activeDir,
    defaultModelDir: defaultExternalModelDir(),
    customModelDir: readCustomModelDir(),
    sensevoice: merged.sensevoice,
    whisper: merged.whisper,
    demucs: merged.demucs,
    vad: merged.vad,
    installed: { sensevoice: merged.sensevoice, whisper: merged.whisper, demucs: merged.demucs, vad: merged.vad },
    activeModelDirStatus: active,
    anyModelReady: merged.sensevoice || merged.whisper
  };
}
function hasModelFilesIn(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  return isSenseComplete(dir) || isWhisperComplete(dir);
}
function findModelDir() {
  const rootsM = modelRoots();
  for (const d of rootsM) if (hasModelFilesIn(d)) return path.resolve(d);
  // 兼容用户把模型包手动解压成了嵌套一层 asr-models 子目录
  for (const d of rootsM) {
    const nested = d ? path.join(d, 'asr-models') : '';
    if (nested && fs.existsSync(nested) && hasModelFilesIn(nested)) return nested;
  }
  return defaultExternalModelDir();
}

function findAsrDir() {
  /* 显式指定 JIZURA_ASR_DIR 时，只要里面有 ffmpeg 或 exe 就直接采用（仅作运行组件目录）。 */
  if (process.env.JIZURA_ASR_DIR) {
    const d = path.resolve(process.env.JIZURA_ASR_DIR);
    const hasFf = fs.existsSync(path.join(d, 'ffmpeg.exe')) || fs.existsSync(path.join(d, 'ffmpeg'));
    const hasExe = fs.existsSync(path.join(d, 'jizura-asr.exe')) || fs.existsSync(path.join(d, 'jizura-asr'));
    if (hasFf || hasExe) return d;
  }
  const executables = ['jizura-asr.exe', 'jizura-asr', 'whisper-cli.exe', 'whisper-cli'];
  for (const d of roots()) {
    for (const name of executables) {
      if (fs.existsSync(path.join(d, name))) return d;
    }
  }
  /* 没有 exe 但仍有 ffmpeg/模型时也返回目录，便于 Python 回退。 */
  for (const d of roots()) {
    if (fs.existsSync(path.join(d, 'ffmpeg.exe')) || fs.existsSync(path.join(d, 'ffmpeg'))) return d;
  }
  return null;
}

function findExe(dir, names) {
  for (const n of names) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function ffmpegArgs(input, output) {
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', input,
    '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
    output
  ];
}

/* -------------------------------------------------------------------------- */
/* 字幕格式（返回结构兼容）                                                    */
/* -------------------------------------------------------------------------- */

function toSrt(segments) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const ts = (t) => {
    const ms = Math.max(0, Math.round(t * 1000));
    return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
  };
  return segments.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.end)}\n${s.text}`).join('\n\n') + (segments.length ? '\n' : '');
}

function toVtt(segments) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const ts = (t) => {
    const ms = Math.max(0, Math.round(t * 1000));
    return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
  };
  return 'WEBVTT\n\n' + segments.map((s) => `${ts(s.start)} --> ${ts(s.end)}\n${s.text}`).join('\n\n') + '\n';
}

function toLrc(segments) {
  const ts = (t) => {
    const ms = Math.max(0, Math.round(t * 1000));
    return `[${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(Math.floor((ms % 1000) / 10)).padStart(2, '0')}]`;
  };
  return segments.map((s) => `${ts(s.start)}${s.text}`).join('\n') + (segments.length ? '\n' : '');
}

function normalizeWords(words) {
  if (!Array.isArray(words) || !words.length) return null;
  const out = [];
  for (const w of words) {
    if (!w || typeof w.text !== 'string') continue;
    const text = w.text.trim();
    if (!text) continue;
    let start = Number(w.start);
    let end = Number(w.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end < start) end = start;
    out.push({ start: Math.max(0, Math.round(start * 1000) / 1000), end: Math.round(end * 1000) / 1000, text });
  }
  return out.length ? out : null;
}

function sanitizeSegments(segments) {
  const out = [];
  for (const s of Array.isArray(segments) ? segments : []) {
    if (!s) continue;
    const text = typeof s.text === 'string' ? s.text.trim() : '';
    if (!text) continue;
    let start = Number(s.start);
    let end = Number(s.end);
    if (!Number.isFinite(start)) start = 0;
    if (!Number.isFinite(end)) end = start;
    if (start < 0) start = 0;
    if (end < start) end = start;
    const seg = { start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000, text };
    if (s.words !== undefined) {
      const words = normalizeWords(s.words);
      if (words) seg.words = words; // 拿不到词时间就不输出 words 字段
    }
    out.push(seg);
  }
  return out;
}

function finalizeResult(raw, plan) {
  const segments = sanitizeSegments(raw && raw.segments);
  if (!segments.length) throw new Error('识别结果为空');
  let duration = Number(raw && raw.duration);
  if (!Number.isFinite(duration) || duration < 0) duration = segments.length ? segments[segments.length - 1].end : 0;
  const res = {
    ok: true,
    language: (raw && raw.language) || plan.langKey,
    model: (raw && raw.model) || (plan.kind === 'whisper' ? 'whisper-large-v3-int8' : 'sensevoice-int8'),
    duration: Math.round(duration * 1000) / 1000,
    segments,
    srt: toSrt(segments),
    vtt: toVtt(segments),
    lrc: toLrc(segments),
    log: lastLog.slice(-8),
    engine: plan.engine
  };
  if (raw && raw.timings && typeof raw.timings === 'object') res.timings = raw.timings;
  if (plan.kind === 'whisper') res.separated = !!plan.effectiveSeparate;
  return res;
}

/* -------------------------------------------------------------------------- */
/* 进程树终止（Windows: taskkill /PID x /T /F）                               */
/* -------------------------------------------------------------------------- */

function killPidTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 8000 });
      if (r && r.error) {
        try { process.kill(pid); } catch (e) { /* 已退出 */ }
      }
    } else {
      try { process.kill(pid, 'SIGKILL'); } catch (e) { /* 已退出 */ }
    }
  } catch (e) { /* 已退出 */ }
}

function cancelledError() {
  const e = new Error('已取消');
  e.cancelled = true;
  return e;
}

function throwIfCancelled(job) {
  if (job && job.cancelled) throw cancelledError();
}

/* -------------------------------------------------------------------------- */
/* 工具探测 / Python 回退                                                      */
/* -------------------------------------------------------------------------- */

function ensureTools() {
  const runDir = findAsrDir();
  if (!runDir) {
    throw new Error('未找到本地识别运行组件（jizura-asr.exe / ffmpeg.exe）。请重新安装 JIZURA 主程序（模型与运行组件分开存放，重装不会删除已导入的模型）。');
  }
  const ffmpeg = findExe(runDir, ['ffmpeg.exe', 'ffmpeg']);
  const exe = findExe(runDir, ['jizura-asr.exe', 'jizura-asr']);
  if (!ffmpeg) throw new Error('运行组件缺少 ffmpeg.exe（请重新安装 JIZURA 主程序）：' + runDir);
  if (!exe && !detectPython()) {
    throw new Error('运行组件缺少 jizura-asr.exe 且未找到可用的 Python 回退环境（请重新安装 JIZURA 主程序）：' + runDir);
  }
  const modelDir = findModelDir();
  return { dir: runDir, runDir, modelDir, ffmpeg, exe, sense: exe };
}

function cliSourcePath() {
  const p = path.join(__dirname, 'asr-cli.py');
  return fs.existsSync(p) ? p : null;
}

function detectPython() {
  if (pythonCache !== undefined) return pythonCache;
  pythonCache = null;
  try {
    const cli = cliSourcePath();
    if (!cli) return pythonCache;
    const candidates = [];
    const envPy = process.env.JIZURA_ASR_PYTHON;
    if (envPy) candidates.push({ cmd: envPy, baseArgs: [], explicit: true });
    candidates.push({ cmd: 'python', baseArgs: [], explicit: false });
    for (const c of candidates) {
      if (/[\\/]/.test(c.cmd) && !fs.existsSync(c.cmd)) continue;
      try {
        const r = spawnSync(c.cmd, [...c.baseArgs, '--version'], { windowsHide: true, timeout: 6000, encoding: 'utf8' });
        if (r && r.status === 0) {
          pythonCache = { cmd: c.cmd, baseArgs: c.baseArgs, cli, explicit: c.explicit };
          break;
        }
      } catch (e) { /* 尝试下一个 */ }
    }
  } catch (e) { /* 无 Python */ }
  return pythonCache;
}

/* -------------------------------------------------------------------------- */
/* 常驻 worker：jizura-asr --serve JSON-lines                                 */
/* -------------------------------------------------------------------------- */

function setWorkerRef(w, on) {
  if (!w || !w.child) return;
  try { on ? w.child.ref() : w.child.unref(); } catch (e) { /* ignore */ }
  for (const s of [w.child.stdin, w.child.stdout, w.child.stderr]) {
    try {
      if (s && typeof s.unref === 'function') {
        if (on) { if (typeof s.ref === 'function') s.ref(); } else s.unref();
      }
    } catch (e) { /* ignore */ }
  }
}

function rejectPending(w, err) {
  if (!w || !w.pending) return;
  const entries = Array.from(w.pending.values());
  w.pending.clear();
  for (const p of entries) {
    try { p.reject(err); } catch (e) { /* ignore */ }
  }
}

function handleWorkerMsg(w, msg, onReady) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'ready') { onReady(); return; }
  if (msg.type === 'log') { pushLog(msg.msg); return; }
  if (msg.type === 'cancelled') {
    // 协作式取消已在 worker 内生效。为保证取消后没有残留子进程（也避免下次请求排队），
    // 收到请求对应的 cancelled 事件后立即结束 worker 进程树；下一次请求会重新启动 worker。
    const job = currentProc;
    if (job && job.worker === w && job.cancelled) {
      if (job.cancelTimer) { clearTimeout(job.cancelTimer); job.cancelTimer = null; }
      detachWorker(w, cancelledError());
      job.worker = null;
    }
    return;
  }
  if (msg.type === 'progress') {
    if (currentProc && currentProc.worker === w && !currentProc.cancelled) handleWorkerProgress(currentProc, msg);
    return;
  }
  const id = msg.id;
  if (id != null && w.pending && w.pending.has(id)) {
    const p = w.pending.get(id);
    w.pending.delete(id);
    if (msg.type === 'result') {
      if (msg.ok === false) { const e = new Error(msg.error || '识别失败'); e.cancelled = !!msg.cancelled; p.reject(e); }
      else p.resolve(msg);
    } else if (msg.type === 'error') {
      const e = new Error(msg.error || '识别失败');
      e.cancelled = !!msg.cancelled;
      p.reject(e);
    } else {
      p.resolve(msg);
    }
    return;
  }
  if (msg.type === 'error') pushLog(msg.error || 'worker 错误');
}

function spawnWorker(spec, tools) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(spec.cmd, spec.args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: Object.assign({}, process.env, { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' })
      });
    } catch (e) {
      reject(e);
      return;
    }
    const w = {
      child, spec, dir: tools.dir, pid: child.pid, pending: new Map(),
      buf: '', errBuf: '', ready: false, exited: false, loaded: new Set()
    };
    let settled = false;
    const timeoutMs = spec.kind === 'python' ? 35000 : 20000;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { killPidTree(child.pid); } catch (e) { /* ignore */ }
      const e = new Error('识别进程启动超时');
      e.code = 'WORKER_TIMEOUT';
      reject(e);
    }, timeoutMs);
    const onReady = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      w.ready = true;
      resolve(w);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      w.buf += chunk;
      let idx;
      while ((idx = w.buf.indexOf('\n')) >= 0) {
        const line = w.buf.slice(0, idx).trim();
        w.buf = w.buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch (e) { continue; }
        handleWorkerMsg(w, msg, onReady);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => {
      w.errBuf = (w.errBuf + d).slice(-3000);
      for (const line of String(d).split(/\r?\n/)) {
        const s = line.trim();
        if (s) pushLog(s.slice(0, 300));
      }
    });
    child.stdin.on('error', () => { /* 进程已退出时忽略 EPIPE */ });
    child.on('error', (err) => {
      w.exited = true;
      if (worker === w) worker = null;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
      rejectPending(w, new Error('识别进程错误：' + err.message));
    });
    child.on('exit', (code, signal) => {
      w.exited = true;
      clearTimeout(timer);
      if (worker === w) worker = null;
      const tail = w.errBuf.trim().split(/\r?\n/).slice(-2).join(' | ');
      const err = new Error('识别进程已退出（code ' + code + (signal ? ' ' + signal : '') + '）' + (tail ? '：' + tail : ''));
      if (!settled) {
        settled = true;
        err.code = 'WORKER_UNSUPPORTED'; // 旧版 exe 不认识 --serve 会立刻退出
        reject(err);
      }
      rejectPending(w, err);
    });
  });
}

function workerRequest(w, msg, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!w || w.exited) { reject(new Error('识别进程已退出')); return; }
    const id = String(nextId++);
    let timer = null;
    const cleanup = () => { if (timer) { clearTimeout(timer); timer = null; } };
    w.pending.set(id, {
      resolve: (v) => { cleanup(); resolve(v); },
      reject: (e) => { cleanup(); reject(e); }
    });
    if (timeoutMs) {
      timer = setTimeout(() => {
        if (w.pending.has(id)) {
          w.pending.delete(id);
          reject(new Error('识别进程响应超时'));
        }
      }, timeoutMs);
    }
    try {
      w.child.stdin.write(JSON.stringify(Object.assign({}, msg, { id })) + '\n');
    } catch (e) {
      w.pending.delete(id);
      cleanup();
      reject(e);
    }
  });
}

function sendWorkerCancel(w) {
  if (!w || w.exited) return;
  try { w.child.stdin.write(JSON.stringify({ type: 'cancel', id: String(nextId++) }) + '\n'); } catch (e) { /* ignore */ }
}

async function ensureWorker(job, tools) {
  if (worker && !worker.exited && worker.dir === tools.dir) {
    setWorkerRef(worker, true);
    return worker;
  }
  if (workerStarting) {
    const w = await workerStarting;
    if (w) setWorkerRef(w, true);
    return w;
  }
  const py = detectPython();
  const forcePy = process.env.JIZURA_ASR_FORCE_PYTHON === '1';
  if (workerUnsupported && !(py && py.explicit && !pythonWorkerFailed)) {
    return null; // 旧版 exe：走单次调用模式
  }

  const trySpec = async (spec) => {
    const w = await spawnWorker(spec, tools);
    w.dir = tools.dir;
    worker = w;
    setWorkerRef(w, true);
    pushLog('worker 就绪（' + spec.kind + '，pid ' + w.pid + '）');
    return w;
  };
  const pySpec = (py) => ({ cmd: py.cmd, args: [...py.baseArgs, py.cli, '--serve'], kind: 'python' });

  workerStarting = (async () => {
    const attempts = [];
    if (tools.exe) attempts.push({ spec: { cmd: tools.exe, args: ['--serve'], kind: 'exe' }, kind: 'exe' });
    if (py && (forcePy || !tools.exe)) attempts.push({ spec: pySpec(py), kind: 'python' });
    if (py && py.explicit && !forcePy) attempts.push({ spec: pySpec(py), kind: 'python' });
    if (!attempts.length) {
      throw new Error('未找到 jizura-asr.exe，且没有可用的 Python 运行 asr-cli.py：' + tools.dir);
    }
    let lastErr = null;
    for (const a of attempts) {
      try {
        return await trySpec(a.spec);
      } catch (e) {
        lastErr = e;
        if (e && e.code === 'WORKER_UNSUPPORTED') {
          if (a.kind === 'exe' && !workerUnsupported) {
            workerUnsupported = true;
            pushLog('检测到旧版 jizura-asr（不支持 --serve），改试其他启动方式');
          } else if (a.kind === 'python') {
            pythonWorkerFailed = true;
          }
          continue;
        }
        if (a.kind === 'python') pythonWorkerFailed = true;
        pushLog('worker 启动失败（' + a.kind + '）：' + (e && e.message ? e.message : String(e)));
      }
    }
    if (workerUnsupported) {
      pushLog('退回单次调用模式');
      return null;
    }
    throw lastErr || new Error('识别进程无法启动');
  })();
  try {
    const w = await workerStarting;
    if (w) setWorkerRef(w, true);
    return w;
  } finally {
    workerStarting = null;
  }
}

function handleWorkerProgress(job, msg) {
  const stage = msg.stage;
  const pct = Math.max(0, Math.min(100, Number.isFinite(Number(msg.percent)) ? Number(msg.percent) : Math.round((Number(msg.frac) || 0) * 100)));
  const detail = msg.detail || msg.msg || '';
  if (!currentSender) return; // 直接调用 transcribe 时无窗口，不刷
  if (job.phase === 'separate') {
    if (stage === 'separate') sendProgress(12 + pct * 0.18, '人声分离', detail);
    else if (stage === 'vad') sendProgress(30 + pct * 0.04, 'VAD', detail);
    else if (stage === 'asr') sendProgress(34 + pct * 0.58, '逐段识别', detail);
    else if (stage === 'finalize') sendProgress(93, '整理', detail);
    return;
  }
  if (stage === 'vad') sendProgress(20 + pct * 0.10, 'VAD', detail);
  else if (stage === 'asr') sendProgress(30 + pct * 0.62, '逐段识别', detail);
  else if (stage === 'finalize') sendProgress(94, '整理', detail);
  else if (stage === 'done') sendProgress(99, '完成', detail);
  else if (stage === 'load') sendProgress(15, '逐段识别', detail);
}

/* -------------------------------------------------------------------------- */
/* 缓存：userData/asr-cache（或 tmp/asr-cache），容量上限 + 最旧清理           */
/* -------------------------------------------------------------------------- */

function cacheRoot() {
  if (process.env.JIZURA_ASR_CACHE_DIR) return path.resolve(process.env.JIZURA_ASR_CACHE_DIR);
  let base = '';
  try {
    if (app && typeof app.getPath === 'function') base = app.getPath('userData');
  } catch (e) { /* 测试或非 Electron 环境 */ }
  if (!base) base = os.tmpdir();
  return path.join(base, 'asr-cache');
}

function maxCacheBytes() {
  const mb = Number(process.env.JIZURA_ASR_CACHE_MAX_MB);
  return (Number.isFinite(mb) && mb > 0 ? mb : 512) * 1024 * 1024;
}

function pruneCacheNow() {
  try {
    const root = cacheRoot();
    const maxBytes = maxCacheBytes();
    const maxAgeMs = 14 * 24 * 3600 * 1000;
    const now = Date.now();
    let freed = 0;
    for (const sub of ['results', 'separated']) {
      const dir = path.join(root, sub);
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (name.includes('.tmp-')) continue;
        const p = path.join(dir, name);
        try {
          const st = fs.statSync(p);
          if (!st.isFile()) continue;
          if (now - st.mtimeMs > maxAgeMs) {
            freed += st.size;
            fs.rmSync(p, { force: true });
          }
        } catch (_) {}
      }
    }
    pruneCache(root, maxBytes, new Set());
    return freed;
  } catch (_) { return 0; }
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('data', (d) => h.update(d));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

function statSig(files) {
  return files.map((f) => {
    try {
      const s = fs.statSync(f);
      return [path.basename(f), s.size, Math.round(s.mtimeMs)];
    } catch (e) {
      return [path.basename(f), 0, 0];
    }
  });
}

function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  fs.writeFileSync(tmp, JSON.stringify(obj));
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(file, { force: true }); } catch (_) { /* ignore */ }
    fs.renameSync(tmp, file);
  }
}

function readJsonFile(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function touchFile(file) {
  try { const now = new Date(); fs.utimesSync(file, now, now); } catch (e) { /* ignore */ }
}

function pruneCache(root, maxBytes, protectedFiles) {
  try {
    const protect = protectedFiles || new Set();
    const files = [];
    for (const sub of ['results', 'separated']) {
      const dir = path.join(root, sub);
      if (!fs.existsSync(dir)) continue;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!ent.isFile() || ent.name.includes('.tmp-')) continue;
        const p = path.join(dir, ent.name);
        try {
          const st = fs.statSync(p);
          files.push({ path: p, size: st.size, mtimeMs: st.mtimeMs });
        } catch (e) { /* ignore */ }
      }
    }
    let total = files.reduce((a, b) => a + b.size, 0);
    if (total <= maxBytes) return 0;
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let removed = 0;
    for (const f of files) {
      if (total <= maxBytes) break;
      if (protect.has(f.path)) continue;
      try {
        fs.rmSync(f.path, { force: true });
        total -= f.size;
        removed++;
      } catch (e) { /* ignore */ }
    }
    return removed;
  } catch (e) {
    return 0;
  }
}

function saveResultCache(file, result, root, protectedSet) {
  try {
    writeJsonAtomic(file, result);
    pruneCache(root, maxCacheBytes(), protectedSet);
    return true;
  } catch (e) {
    pushLog('结果缓存写入跳过：' + (e && e.message ? e.message : String(e)));
    return false;
  }
}

function promoteFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  fs.copyFileSync(src, tmp);
  try {
    fs.renameSync(tmp, dest);
  } catch (e) {
    try { fs.rmSync(dest, { force: true }); } catch (_) { /* ignore */ }
    fs.renameSync(tmp, dest);
  }
  return dest;
}

/* -------------------------------------------------------------------------- */
/* 引擎规划（模型/参数 → 缓存键）                                             */
/* -------------------------------------------------------------------------- */

function makePlan(payload, tools) {
  const langKey = LANGS[payload.language] ? payload.language : 'auto';
  const threads = Math.max(1, Math.min(16, +(payload.threads || 4)));
  const mDir = tools.modelDir || findModelDir();
  const whisperDir = path.join(mDir, 'whisper');
  const demucsModel = path.join(mDir, 'separate', 'htdemucs.onnx');
  const vadModel = path.join(mDir, 'vad', 'silero_vad_v5.onnx');
  const senseDir = path.join(mDir, 'sensevoice');
  const hasWhisper = fs.existsSync(path.join(whisperDir, 'large-v3-encoder.int8.onnx'));
  const hasDemucs = fs.existsSync(demucsModel);
  const hasVad = fs.existsSync(vadModel);
  const hasSense = fs.existsSync(path.join(senseDir, 'model.int8.onnx')) && fs.existsSync(path.join(senseDir, 'tokens.txt'));
  const wantSep = payload.separate !== false;
  let kind;
  if (hasWhisper) kind = 'whisper';
  else if (hasSense) kind = 'sensevoice';
  else throw new Error('尚未安装语音模型（安装包不附带模型）。请点击「导入模型包 (.zip)」安装模型，或点「指定模型文件夹」选择已解压的模型目录。');
  const effectiveSeparate = kind === 'whisper' && wantSep && hasDemucs;
  const engine = kind === 'whisper' ? (effectiveSeparate ? 'demucs+whisper' : 'whisper') : 'sensevoice';
  const modelFiles = kind === 'whisper'
    ? [path.join(whisperDir, 'large-v3-encoder.int8.onnx'), path.join(whisperDir, 'large-v3-decoder.int8.onnx'), path.join(whisperDir, 'large-v3-tokens.txt')]
    : [path.join(senseDir, 'model.int8.onnx'), path.join(senseDir, 'tokens.txt')];
  if (hasVad) modelFiles.push(vadModel);
  if (effectiveSeparate) modelFiles.push(demucsModel);
  const toolFiles = [];
  if (tools.exe) toolFiles.push(tools.exe);
  const cli = cliSourcePath();
  if (cli) toolFiles.push(cli);
  const keyData = {
    v: CACHE_VERSION, kind, lang: langKey, separate: effectiveSeparate,
    model: statSig(modelFiles), tool: statSig(toolFiles)
  };
  return {
    langKey, threads, kind, engine, effectiveSeparate,
    whisperDir, demucsModel, vadModel, senseDir, hasDemucs, hasVad, hasSense,
    keyData,
    sepKeyData: { v: CACHE_VERSION, demucs: statSig([demucsModel]) }
  };
}

function assignCacheKeys(plan, inputSha) {
  plan.inputSha = inputSha;
  plan.resultKey = crypto.createHash('sha256').update(inputSha + '\n' + JSON.stringify(plan.keyData)).digest('hex');
  plan.sepKey = crypto.createHash('sha256').update(inputSha + '\nsep\n' + JSON.stringify(plan.sepKeyData)).digest('hex');
  const root = cacheRoot();
  plan.cacheRoot = root;
  plan.resultFile = path.join(root, 'results', plan.resultKey + '.json');
  plan.sepFile = path.join(root, 'separated', plan.sepKey + '.wav');
}

/* -------------------------------------------------------------------------- */
/* 子进程执行器（ffmpeg / 单次 exe），可取消                                  */
/* -------------------------------------------------------------------------- */

function runFfmpeg(job, exe, args) {
  return new Promise((resolve, reject) => {
    if (job.cancelled) { reject(cancelledError()); return; }
    const child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    job.children.add(child);
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    child.on('error', (err) => {
      job.children.delete(child);
      reject(job.cancelled ? cancelledError() : new Error('ffmpeg 启动失败：' + err.message));
    });
    child.on('close', (code) => {
      job.children.delete(child);
      if (job.cancelled) { reject(cancelledError()); return; }
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg 解码失败（退出码 ${code}）${stderr ? '：' + stderr.trim().split(/\r?\n/).slice(-2).join(' | ') : ''}`));
    });
  });
}

function runOneShot(job, exe, args, onProgress) {
  return new Promise((resolve, reject) => {
    if (job.cancelled) { reject(cancelledError()); return; }
    const child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    job.children.add(child);
    let stdout = '';
    let stderr = '';
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-4000);
      buf += d;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (l.startsWith('{"progress"')) {
          try {
            const j = JSON.parse(l);
            if (onProgress) onProgress(Number(j.frac) || 0, j.progress || j.msg || '');
          } catch (e) { /* ignore */ }
        } else if (l) pushLog(l.slice(0, 300));
      }
    });
    child.on('error', (err) => {
      job.children.delete(child);
      reject(job.cancelled ? cancelledError() : new Error('识别进程启动失败：' + err.message));
    });
    child.on('close', (code) => {
      job.children.delete(child);
      if (job.cancelled) { reject(cancelledError()); return; }
      if (code === 0) resolve(stdout);
      else reject(new Error(`外部进程退出码 ${code}${stderr ? '：' + stderr.trim().split(/\r?\n/).slice(-3).join(' | ') : ''}`));
    });
  });
}

/* -------------------------------------------------------------------------- */
/* 旧版 exe 单次调用回退                                                       */
/* -------------------------------------------------------------------------- */

function legacyResultFromFile(raw, plan) {
  if (!raw || raw.ok === false) throw new Error((raw && raw.error) || '识别失败');
  return finalizeResult(raw, plan);
}

async function transcribeLegacy(job, tools, plan, input, payload) {
  if (!tools.exe) throw new Error('未找到 jizura-asr.exe：' + tools.dir);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jizura-asr-'));
  job.tempDirs.push(tmp);
  const lang = plan.langKey;
  const threads = String(plan.threads);
  pushLog('单次调用模式（旧版 jizura-asr）');
  let result;
  if (plan.kind === 'whisper') {
    let srcWav;
    if (plan.effectiveSeparate) {
      srcWav = path.join(tmp, 'src44.wav');
      sendProgress(4, '解码', 'ffmpeg 解码 44.1 kHz 立体声');
      await runFfmpeg(job, tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-vn', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', srcWav]);
    } else {
      srcWav = path.join(tmp, 'src16.wav');
      sendProgress(4, '解码', 'ffmpeg 解码 16 kHz 单声道');
      await runFfmpeg(job, tools.ffmpeg, ffmpegArgs(input, srcWav));
    }
    throwIfCancelled(job);
    const outPath = path.join(tmp, 'out.json');
    const args = [
      '--engine', plan.effectiveSeparate ? 'separate' : 'whisper',
      '--audio', srcWav,
      '--language', lang,
      '--model-dir', plan.whisperDir,
      '--out', outPath,
      '--threads', threads
    ];
    if (plan.effectiveSeparate) args.push('--separate-model', plan.demucsModel);
    if (plan.hasVad) args.push('--vad', plan.vadModel);
    sendProgress(15, plan.effectiveSeparate ? '人声分离' : '逐段识别', 'Whisper large-v3 单次识别');
    const stdout = await runOneShot(job, tools.exe, args, (frac, stage) => {
      const label = (stage === 'separate' || stage === '人声分离') ? '人声分离'
        : (stage === 'vad' || stage === '检测人声片段') ? 'VAD' : '逐段识别';
      sendProgress(12 + Math.max(0, Math.min(1, frac)) * 78, label, label);
    });
    throwIfCancelled(job);
    let summary = null;
    try {
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      if (lines.length) summary = JSON.parse(lines[lines.length - 1]);
    } catch (e) { /* ignore */ }
    const outFile = (summary && summary.out) || outPath;
    let raw = readJsonFile(outFile);
    if (!raw && summary && Array.isArray(summary.segments) && typeof summary.segments[0] === 'string') {
      // 若 exe 把完整 payload 直接打印到 stdout（部分老构建）
      raw = summary;
    }
    sendProgress(93, '整理', '整理字幕');
    result = legacyResultFromFile(raw, plan);
  } else {
    /* SenseVoice 单次模式：每个能量语音窗一次 exe（老 exe 不支持 --vad）。 */
    const wav = path.join(tmp, 'audio.wav');
    sendProgress(4, '解码', 'ffmpeg 解码 16 kHz 单声道');
    await runFfmpeg(job, tools.ffmpeg, ffmpegArgs(input, wav));
    throwIfCancelled(job);
    let readWavPcm, detectSpeechSegments;
    try {
      const seg = require('./asr-segment');
      readWavPcm = seg.readWavPcm;
      detectSpeechSegments = seg.detectSpeechSegments;
    } catch (e) {
      throw new Error('缺少 desktop/asr-segment.js：' + e.message);
    }
    const parsed = readWavPcm(wav);
    let ranges = detectSpeechSegments(parsed.pcm);
    if (!ranges.length) ranges = [{ start: 0, end: parsed.duration }];
    pushLog('SenseVoice: 能量分段得到 ' + ranges.length + ' 个语音窗');
    sendProgress(20, 'VAD', '能量分段 ' + ranges.length + ' 段');
    const segments = [];
    for (let i = 0; i < ranges.length; i++) {
      throwIfCancelled(job);
      const range = ranges[i];
      const chunk = path.join(tmp, 'seg-' + i + '.wav');
      const outChunk = path.join(tmp, 'seg-' + i + '.json');
      const startLabel = Math.max(0, range.start);
      const endLabel = Math.max(startLabel + 0.05, range.end);
      await runFfmpeg(job, tools.ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-ss', startLabel.toFixed(3), '-to', endLabel.toFixed(3),
        '-i', wav, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', chunk
      ]);
      await runOneShot(job, tools.exe, [
        '--engine', 'sensevoice',
        '--audio', chunk,
        '--language', lang,
        '--model-dir', plan.senseDir,
        '--out', outChunk,
        '--threads', threads
      ]);
      throwIfCancelled(job);
      const one = readJsonFile(outChunk);
      if (!one || !one.ok) {
        if (one && one.error && /识别结果为空/.test(one.error)) continue;
        throw new Error((one && one.error) || 'SenseVoice 识别失败');
      }
      const text = String((one.segments && one.segments[0] && one.segments[0].text) || '').trim();
      if (text) segments.push({ start: range.start, end: range.end, text });
      sendProgress(25 + Math.round((i + 1) / ranges.length * 65), '逐段识别', '分段识别（' + (i + 1) + '/' + ranges.length + '）');
    }
    sendProgress(93, '整理', '整理字幕');
    result = finalizeResult({
      ok: true, language: lang, model: 'sensevoice-int8', duration: parsed.duration,
      segments, engine: 'sensevoice'
    }, plan);
  }
  throwIfCancelled(job);
  result.cached = false;
  saveResultCache(plan.resultFile, result, plan.cacheRoot, new Set([plan.resultFile]));
  sendProgress(100, '完成');
  return result;
}

/* -------------------------------------------------------------------------- */
/* 常驻 worker 识别路径                                                        */
/* -------------------------------------------------------------------------- */

function modelSig(kind, modelDir, lang, threads) {
  return kind + '|' + modelDir + '|' + (kind === 'whisper' ? lang : '') + '|' + threads;
}

async function transcribeWithWorker(job, tools, plan, input, payload, w) {
  job.worker = w;
  job.workerPid = w.pid;
  setWorkerRef(w, true);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jizura-asr-'));
  job.tempDirs.push(tmp);
  const lang = plan.langKey;
  const threads = plan.threads;
  let audioPath = null;
  let transcriberEngine = plan.kind;
  let raw = null;

  if (plan.kind === 'whisper' && plan.effectiveSeparate) {
    const sepFile = plan.sepFile;
    if (!payload.force && fs.existsSync(sepFile)) {
      pushLog('人声分离：复用缓存人声');
      sendProgress(15, '人声分离', '复用缓存人声');
      touchFile(sepFile);
      audioPath = sepFile;
      transcriberEngine = 'whisper';
    } else {
      const src44 = path.join(tmp, 'src44.wav');
      sendProgress(4, '解码', 'ffmpeg 解码 44.1 kHz 立体声');
      await runFfmpeg(job, tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-vn', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', src44]);
      throwIfCancelled(job);
      sendProgress(12, '人声分离', '开始人声分离');
      const sepOut = path.join(tmp, 'vocals16.wav');
      job.phase = 'separate';
      raw = await workerRequest(w, {
        type: 'transcribe', engine: 'separate', audio: src44, language: lang,
        modelDir: plan.whisperDir, threads, separateModel: plan.demucsModel,
        vad: plan.hasVad ? plan.vadModel : '', separatedOut: sepOut
      });
      job.phase = 'normal';
      w.loaded.add(modelSig('whisper', plan.whisperDir, lang, threads));
      if (fs.existsSync(sepOut)) {
        try {
          promoteFile(sepOut, sepFile);
          pushLog('人声分离产物已缓存');
          pruneCache(plan.cacheRoot, maxCacheBytes(), new Set([sepFile]));
        } catch (e) {
          pushLog('缓存人声分离失败：' + (e && e.message ? e.message : String(e)));
        }
      }
    }
  } else {
    const src16 = path.join(tmp, 'src16.wav');
    sendProgress(4, '解码', 'ffmpeg 解码 16 kHz 单声道');
    await runFfmpeg(job, tools.ffmpeg, ffmpegArgs(input, src16));
    audioPath = src16;
  }
  throwIfCancelled(job);

  if (!raw) {
    const modelDir = transcriberEngine === 'whisper' ? plan.whisperDir : plan.senseDir;
    const sig = modelSig(transcriberEngine, modelDir, transcriberEngine === 'whisper' ? lang : '', threads);
    if (!w.loaded.has(sig)) {
      sendProgress(15, '逐段识别', transcriberEngine === 'whisper' ? '加载 Whisper large-v3' : '加载 SenseVoice');
      const ld = await workerRequest(w, {
        type: 'load', engine: transcriberEngine, modelDir, language: lang, threads,
        separateModel: plan.effectiveSeparate ? plan.demucsModel : ''
      });
      if (ld && ld.ok !== false) w.loaded.add(sig);
      pushLog((transcriberEngine === 'whisper' ? 'Whisper' : 'SenseVoice') + ' 模型就绪' + (ld && ld.loadMs != null ? ' ' + ld.loadMs + ' ms' : ''));
    }
    throwIfCancelled(job);
    sendProgress(20, '逐段识别', transcriberEngine === 'whisper' ? '开始识别' : '检测语音窗');
    job.phase = 'normal';
    raw = await workerRequest(w, {
      type: 'transcribe', engine: transcriberEngine, audio: audioPath, language: lang,
      modelDir, threads, vad: plan.hasVad ? plan.vadModel : '',
      separateModel: plan.effectiveSeparate ? plan.demucsModel : ''
    });
  }
  throwIfCancelled(job);
  if (!raw || raw.ok === false) throw new Error((raw && raw.error) || '识别失败');
  sendProgress(96, '整理', '生成字幕与缓存');
  const result = finalizeResult(raw, plan);
  result.cached = false;
  saveResultCache(plan.resultFile, result, plan.cacheRoot, new Set([plan.resultFile]));
  sendProgress(100, '完成');
  return result;
}

/* -------------------------------------------------------------------------- */
/* transcribe 主入口                                                           */
/* -------------------------------------------------------------------------- */

async function transcribeInner(payload, job) {
  const input = payload && payload.path;
  if (!input || !fs.existsSync(input)) throw new Error('音频文件不存在：' + input);
  sendProgress(2, '检查语音组件');
  const tools = ensureTools();
  const plan = makePlan(payload, tools);
  pushLog((plan.kind === 'whisper' ? 'Whisper large-v3' : 'SenseVoice') + ' · ' + plan.langKey + (plan.effectiveSeparate ? ' · 人声分离' : ''));
  sendProgress(3, '解码', '计算输入校验');
  let inputSha;
  try { inputSha = await sha256File(input); }
  catch (e) { throw new Error('读取音频失败：' + (e && e.message ? e.message : String(e))); }
  throwIfCancelled(job);
  assignCacheKeys(plan, inputSha);

  if (!payload.force) {
    const hit = readJsonFile(plan.resultFile);
    if (hit && hit.ok === true && Array.isArray(hit.segments) && hit.segments.length) {
      touchFile(plan.resultFile);
      pushLog('缓存命中：跳过解码/分离/识别');
      sendProgress(100, '完成', '缓存命中');
      return Object.assign({}, hit, { cached: true, log: [...(hit.log || []).slice(-6), '缓存命中'] });
    }
  }

  const w = await ensureWorker(job, tools);
  if (w && job.cancelled) {
    // 取消发生在 worker 启动/加载期间：此时 worker 刚就绪，直接结束其进程树，
    // 下次请求再重新启动，保证取消后没有残留子进程在后台继续解码。
    detachWorker(w, cancelledError());
    job.worker = null;
    throw cancelledError();
  }
  if (!w) return transcribeLegacy(job, tools, plan, input, payload);
  return transcribeWithWorker(job, tools, plan, input, payload, w);
}

async function transcribe(payload) {
  if (currentProc) return { ok: false, error: '已有识别任务在进行' };
  const job = {
    cancelled: false, children: new Set(), tempDirs: [], worker: null,
    workerPid: null, phase: 'normal', settled: false, cancelTimer: null
  };
  currentProc = job;
  lastLog = [];
  if (worker) setWorkerRef(worker, true);
  try {
    return await transcribeInner(payload || {}, job);
  } catch (e) {
    if (job.cancelled && e && !e.cancelled) e.cancelled = true;
    throw e;
  } finally {
    job.settled = true;
    if (job.cancelTimer) { clearTimeout(job.cancelTimer); job.cancelTimer = null; }
    for (const child of Array.from(job.children)) {
      try { if (!child.killed) killPidTree(child.pid); } catch (e) { /* ignore */ }
    }
    job.children.clear();
    for (const d of job.tempDirs) {
      try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
    job.tempDirs.length = 0;
    job.worker = null;
    if (currentProc === job) currentProc = null;
    if (worker && !worker.exited) setWorkerRef(worker, false);
  }
}

/* -------------------------------------------------------------------------- */
/* 取消：真实杀掉子进程树 + 通知 worker + 清理临时目录                         */
/* -------------------------------------------------------------------------- */

function detachWorker(w, err) {
  if (worker === w) worker = null;
  rejectPending(w, err || new Error('识别进程已终止'));
  try { killPidTree(w.pid); } catch (e) { /* ignore */ }
}

function cancelCurrent() {
  const job = currentProc;
  if (!job) return { ok: true, cancelled: false };
  job.cancelled = true;
  if (job.workerPid && (!job.worker || worker !== job.worker)) {
    // 上一轮已拆掉引用但 pid 记录仍在：确保整棵进程树被清理。
    try { killPidTree(job.workerPid); } catch (e) { /* ignore */ }
  }
  for (const child of Array.from(job.children)) {
    try { killPidTree(child.pid); } catch (e) { /* ignore */ }
  }
  job.children.clear();
  const w = job.worker;
  if (w && !w.exited) {
    // 先发协作式 cancel（让 Python 侧尽快释放/关闭协议），随后立即结束整棵 worker 进程树，
    // 保证取消返回时没有后台推理残留；下一次请求会重新拉起 worker。
    sendWorkerCancel(w);
    pushLog('取消：终止识别进程树 pid ' + w.pid);
    detachWorker(w, cancelledError());
    job.worker = null;
  }
  return { ok: true, cancelled: true };
}

async function shutdownWorker() {
  const w = worker;
  worker = null;
  if (currentProc && currentProc.worker === w) currentProc.worker = null;
  if (!w || w.exited) return;
  try { w.child.stdin.write(JSON.stringify({ type: 'shutdown', id: String(nextId++) }) + '\n'); } catch (e) { /* ignore */ }
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
    const timer = setTimeout(() => { try { killPidTree(w.pid); } catch (e) { /* ignore */ } finish(); }, 1500);
    w.child.once('exit', finish);
  });
  rejectPending(w, new Error('识别进程已关闭'));
}

/* -------------------------------------------------------------------------- */
/* IPC 注册（preload 通道保持不变）                                            */
/* -------------------------------------------------------------------------- */

function register() {
  ipcMain.handle('jz:asr-status', async () => {
    const ms = modelStatusSnapshot();
    const modelRoot = ms.modelDir;
    const defaultDir = defaultExternalModelDir();
    const ok = ms.sensevoice;
    const hasWhisper = ms.whisper;
    const hasDemucs = ms.demucs;
    const hasVad = ms.vad;
    let t = null, runErr = '';
    try { t = ensureTools(); } catch (e) { runErr = (e && e.message) || String(e); }
    const runDir = t ? t.dir : (findAsrDir() || '');
    const hasRuntimeExe = !!(runDir && findExe(runDir, ['jizura-asr.exe', 'jizura-asr']));
    const hasRuntimeFfmpeg = !!(runDir && findExe(runDir, ['ffmpeg.exe', 'ffmpeg']));
    const models = [];
    if (hasWhisper) models.push('whisper-large-v3-int8');
    if (hasDemucs) models.push('demucs-htdemucs');
    if (hasVad) models.push('silero-vad-v5');
    if (ok) models.push('sensevoice-int8');
    const modelReady = ms.anyModelReady;
    const runtimeError = !t ? (runErr || '未找到本地识别运行组件（jizura-asr.exe / ffmpeg.exe）') : '';
    return {
      ok: modelReady && !!t,
      modelReady,
      runReady: !!t,
      runtime: {
        ready: !!t, dir: runDir, exe: hasRuntimeExe, ffmpeg: hasRuntimeFfmpeg, error: runtimeError
      },
      modelStatus: {
        sensevoice: ms.sensevoice, whisper: ms.whisper, demucs: ms.demucs, vad: ms.vad,
        installed: ms.installed, anyModelReady: modelReady, modelDir: modelRoot
      },
      dir: runDir, runDir, modelDir: modelRoot, defaultModelDir: defaultDir, customModelDir: readCustomModelDir(),
      error: !modelReady
        ? ('尚未安装语音模型（安装包不附带模型），请通过网盘/群下载模型包后点击「导入模型包 (.zip)」，或手动解压到 ' + defaultDir)
        : runtimeError,
      engine: hasWhisper ? 'whisper' : 'sensevoice',
      models, separate: hasDemucs, vad: hasVad,
      cacheDir: cacheRoot(),
      worker: worker && !worker.exited ? { running: true, pid: worker.pid, kind: worker.spec.kind } : { running: false }
    };
  });
  ipcMain.handle('jz:asr-model-status', async () => {
    const ms = modelStatusSnapshot();
    const runDir = findAsrDir();
    const runReady = !!runDir
      && !!findExe(runDir, ['ffmpeg.exe', 'ffmpeg'])
      && (!!findExe(runDir, ['jizura-asr.exe', 'jizura-asr']) || !!detectPython());
    return Object.assign({}, ms, { runReady, runDir: runDir || '' });
  });
  ipcMain.handle('jz:asr-set-model-dir', async (evt, dir) => {
    let chosen = dir;
    if (!chosen) {
      const win = BrowserWindow.fromWebContents(evt.sender);
      const r = await dialog.showOpenDialog(win, { title: '选择音频识别模型目录（包含 sensevoice / whisper 文件夹）', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
      chosen = r.filePaths[0];
    }
    if (!hasModelFilesIn(chosen) && hasModelFilesIn(path.join(chosen, 'asr-models'))) chosen = path.join(chosen, 'asr-models');
    writeCustomModelDir(chosen);
    await shutdownWorker();
    return Object.assign({ ok: true }, modelStatusSnapshot());
  });
  ipcMain.handle('jz:asr-open-model-dir', async () => {
    const d = defaultExternalModelDir();
    try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}
    try { await shell.openPath(d); return { ok: true, dir: d }; } catch (e) { return { ok: false, error: String(e) }; }
  });
  ipcMain.handle('jz:asr-install-model-zip', async (evt, zipPath) => {
    let zf = zipPath;
    if (!zf) {
      const win = BrowserWindow.fromWebContents(evt.sender);
      const r = await dialog.showOpenDialog(win, { title: '导入独立模型包 (.zip)', properties: ['openFile'], filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }] });
      if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
      zf = r.filePaths[0];
    }
    const target = defaultExternalModelDir();
    const sender = evt && evt.sender;
    const onProgress = (p) => {
      try {
        if (sender && !sender.isDestroyed()) {
          sender.send('jz:asr-progress', { percent: p.percent, stage: p.stage || '导入模型', detail: '', kind: 'model-import' });
        }
      } catch (_e) { /* 窗口关闭时忽略 */ }
    };
    try {
      const res = await installModelZip(zf, target, { onProgress });
      await shutdownWorker(); // 让常驻 worker 下次识别时热加载新模型
      const ms = modelStatusSnapshot();
      const result = Object.assign({}, res, ms, { ok: true, modelDir: res.modelDir, installed: res.installed, installedTypes: ms.installed });
      try {
        if (sender && !sender.isDestroyed()) sender.send('jz:asr-model-changed', result);
      } catch (_e) { /* ignore */ }
      return result;
    } catch (e) {
      return { ok: false, error: (e && e.message) || '模型包导入失败' };
    }
  });
  ipcMain.handle('jz:asr-import-model-folder', async (evt, folderPath) => {
    let src = folderPath;
    if (!src) {
      const win = BrowserWindow.fromWebContents(evt.sender);
      const r = await dialog.showOpenDialog(win, {
        title: '选择已解压的模型文件夹（包含 sensevoice / whisper 文件夹）',
        properties: ['openDirectory']
      });
      if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
      src = r.filePaths[0];
    }
    const target = defaultExternalModelDir();
    const sender = evt && evt.sender;
    const onProgress = (p) => {
      try {
        if (sender && !sender.isDestroyed()) {
          sender.send('jz:asr-progress', { percent: p.percent, stage: p.stage || '导入模型文件夹', detail: '', kind: 'model-import' });
        }
      } catch (_e) { /* 窗口关闭时忽略 */ }
    };
    try {
      const res = await installModelFolder(src, target, { onProgress });
      await shutdownWorker();
      const ms = modelStatusSnapshot();
      const result = Object.assign({}, res, ms, { ok: true, modelDir: target, installed: res.installed, installedTypes: ms.installed });
      try {
        if (sender && !sender.isDestroyed()) sender.send('jz:asr-model-changed', result);
      } catch (_e) { /* ignore */ }
      return result;
    } catch (e) {
      return { ok: false, error: (e && e.message) || '模型文件夹导入失败' };
    }
  });
  ipcMain.handle('jz:asr-pick-audio', async (evt) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    const r = await dialog.showOpenDialog(win, {
      title: '选择要识别字幕的音频或视频',
      properties: ['openFile'],
      filters: [
        { name: '音频 / 视频', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'mp4', 'mov', 'mkv', 'webm'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (r.canceled || !r.filePaths.length) return null;
    return { path: r.filePaths[0], name: path.basename(r.filePaths[0]) };
  });
  ipcMain.handle('jz:asr-transcribe', async (_evt, payload) => {
    if (currentProc) return { ok: false, error: '已有识别任务在进行' };
    currentSender = _evt.sender;
    try {
      return await transcribe(payload || {});
    } catch (e) {
      const out = { ok: false, error: (e && e.message) || String(e), log: lastLog.slice(-8) };
      if (e && e.cancelled) out.cancelled = true;
      return out;
    } finally {
      currentSender = null;
    }
  });
  ipcMain.handle('jz:asr-cancel', async () => cancelCurrent());
  try {
    if (app && typeof app.on === 'function') {
      app.on('before-quit', () => { try { shutdownWorker(); } catch (e) { /* ignore */ } });
    }
  } catch (e) { /* ignore */ }
}

module.exports = {
  register, LANGS, transcribe, findAsrDir,
  cancel: cancelCurrent,
  shutdown: shutdownWorker,
  cacheRoot,
  pruneCacheNow,
  getWorkerInfo: () => (worker && !worker.exited
    ? { running: true, pid: worker.pid, kind: worker.spec.kind }
    : { running: false, pid: currentProc && currentProc.workerPid || null, cancelling: !!(currentProc && currentProc.cancelled) })
};
