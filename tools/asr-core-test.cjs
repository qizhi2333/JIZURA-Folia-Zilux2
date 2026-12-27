/* ASR 链路自测（真实执行，不伪造识别准确率）
 *
 * 用法：
 *   node tools/asr-core-test.cjs
 *
 * 覆盖：
 *   1) Python 单元：VAD 窗/长窗低能量切分/短窗合并/token→words（import desktop/asr-cli.py）
 *   2) Python 协议：python desktop/asr-cli.py --serve，合成音频 + 真模型样例
 *      - ready/ready；load 只加载一次；两次 transcribe 都返回 JSON；
 *      - 取消返回 cancelled:true 且 worker 仍存活；EOF 退出码 0
 *   3) electron-free 调用 desktop/asr.js（stub electron）：
 *      - 常驻 worker（JIZURA_ASR_FORCE_PYTHON=1）两次识别 + 模型不重载
 *      - 缓存命中（第二次 cached:true 且很快）、force 绕过缓存、容量清理
 *      - 取消（返回/抛出 cancelled，临时目录清理，worker 被杀，下一次可重新启动）
 *      - 旧版 exe 不支持 --serve 时退回单次调用（若提供 JZ_LEGACY_EXE 或当前 exe 不支持）
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const ASR_DIR = path.join(ROOT, '.build-tools', 'asr');
const PY = process.env.JIZURA_ASR_PYTHON || 'python';
const CLI = path.join(ROOT, 'desktop', 'asr-cli.py');
const TEST_WAV = path.join(ASR_DIR, 'sensevoice', 'test_wavs', 'zh.wav');
const results = [];
function record(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
}
function pyEnv(extra) {
  return Object.assign({}, process.env, { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }, extra || {});
}

/* ---------------------------------------------------------------- 1. Python 单测 */
function testPythonUnit() {
  const code = `
import sys, io, os, wave, json, math
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
sys.path.insert(0, "desktop")
import importlib.util
spec = importlib.util.spec_from_file_location("asrcli", "desktop/asr-cli.py")
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
import numpy as np
out = {}
# 合成 20s 音：每 3s 中 1.2s 用 220Hz 正弦（模拟语音段），其余静音；采样 16k
sr = 16000
t = np.arange(int(1.2 * sr), dtype=np.float32) / sr
tone = (0.25 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
x = np.zeros(20 * sr, dtype=np.float32)
for k in range(6):
    a = int((k * 3.0 + 0.6) * sr)
    x[a:a + len(tone)] += tone
db, step = m.frame_energy_db(x)
out["frame_db_len"] = len(db); out["frame_step"] = step
ws = m.energy_segments(x)
out["energy_windows"] = ws
out["energy_window_count"] = len(ws)
long = [(0.0, 30.0)]
cut = m.cut_long_windows(long, x, max_win=12.0, min_len=0.6)
out["cut_long"] = cut
out["cut_long_ok"] = len(cut) >= 3 and all(b - a <= 12.0001 for a, b in cut) and abs(cut[0][0]) < 1e-6 and all(abs(cut[i][0] - cut[i-1][1]) < 1e-6 for i in range(1, len(cut)))
merged = m.merge_short_windows([(0.0, 0.5), (0.9, 1.4), (5.0, 7.0)], min_len=1.0, max_gap=0.8, max_merged=12.0)
out["merged"] = merged
out["merge_ok"] = len(merged) == 2 and abs(merged[0][1] - 1.4) < 1e-6
words = m.group_tokens_to_words(["开", "放", "时", "间", " ", "早", "上"], [0.1, 0.3, 0.5, 0.7, 0.9, 1.1, 1.3], 1.5, offset=2.0)
out["words"] = words
out["words_ok"] = len(words) >= 4 and words[0]["start"] >= 2.0 and words[-1]["end"] <= 3.5 + 1e-6
out["words_empty_on_mismatch"] = (m.group_tokens_to_words(["a", "b"], [], 1.0) == [])
out["words_empty_on_len_mismatch"] = (m.group_tokens_to_words(["a", "b"], [0.1], 1.0) == [])
print(json.dumps(out, ensure_ascii=False))
`;
  const r = spawnSync(PY, ['-'], { input: code, encoding: 'utf8', cwd: ROOT, env: pyEnv(), timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  if (r.status !== 0) {
    record('python-unit', false, (r.stderr || r.stdout || '').slice(-500));
    return null;
  }
  let j = null;
  try { j = JSON.parse((r.stdout || '').trim().split(/\r?\n/).pop()); } catch (e) { /* ignore */ }
  if (!j) { record('python-unit', false, 'no json output: ' + (r.stdout || '').slice(-200)); return null; }
  record('unit.frame_energy', j.frame_db_len > 0 && j.frame_step === 0.02, `frames=${j.frame_db_len} step=${j.frame_step}`);
  record('unit.energy_windows', j.energy_window_count >= 4, `count=${j.energy_window_count} first=${JSON.stringify(j.energy_windows.slice(0, 2))}`);
  record('unit.cut_long_windows', j.cut_long_ok, JSON.stringify(j.cut_long));
  record('unit.merge_short_windows', j.merge_ok, JSON.stringify(j.merged));
  record('unit.group_tokens_to_words', j.words_ok && j.words_empty_on_mismatch && j.words_empty_on_len_mismatch, JSON.stringify(j.words));
  return j;
}

/* ---------------------------------------------------------------- 2. Python 协议 */
function testPythonProtocol() {
  return new Promise((resolve) => {
    const p = spawn(PY, [CLI, '--serve'], { cwd: ROOT, env: pyEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const events = [];
    let buf = '';
    let stderr = '';
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        try { events.push(JSON.parse(line)); } catch (e) { events.push({ type: '__bad', raw: line.slice(0, 120) }); }
      }
    });
    p.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    const send = (o) => { try { p.stdin.write(JSON.stringify(o) + '\n'); } catch (e) { /* exited */ } };
    const waitFor = (pred, timeout = 120000) => new Promise((res) => {
      const t0 = Date.now();
      const tick = () => {
        const hit = events.find(pred);
        if (hit) return res(hit);
        if (Date.now() - t0 > timeout) return res(null);
        setTimeout(tick, 25);
      };
      tick();
    });
    (async () => {
      const ready = await waitFor((e) => e.type === 'ready', 15000);
      record('proto.ready', !!ready, ready ? `pid=${ready.pid}` : stderr.slice(-200));
      if (!ready) { try { p.kill(); } catch (e) {} return resolve(); }
      send({ id: 'L', type: 'load', engine: 'sensevoice', modelDir: path.join(ASR_DIR, 'sensevoice'), language: 'zh', threads: 8 });
      const ld = await waitFor((e) => e.type === 'loaded' && e.id === 'L', 60000);
      record('proto.load', !!(ld && ld.ok), ld ? `loadMs=${ld.loadMs}` : 'timeout');
      const wav = TEST_WAV;
      const common = { type: 'transcribe', audio: wav, engine: 'sensevoice', modelDir: path.join(ASR_DIR, 'sensevoice'), language: 'zh', threads: 8, vad: path.join(ASR_DIR, 'vad', 'silero_vad_v5.onnx') };
      send(Object.assign({ id: 'T1' }, common));
      const r1 = await waitFor((e) => e.type === 'result' && e.id === 'T1', 60000);
      send(Object.assign({ id: 'T2' }, common));
      const r2 = await waitFor((e) => e.type === 'result' && e.id === 'T2', 60000);
      record('proto.transcribe-1', !!(r1 && r1.ok && r1.segments && r1.segments.length), r1 ? `text=${r1.segments[0].text} words=${(r1.segments[0].words || []).length} ms=${r1.timings && r1.timings.asrMs}` : 'timeout');
      record('proto.transcribe-2', !!(r2 && r2.ok && r2.segments && r2.segments.length), r2 ? `text=${r2.segments[0].text} words=${(r2.segments[0].words || []).length} ms=${r2.timings && r2.timings.asrMs}` : 'timeout');
      const win = r1 && r1.segments && r1.segments[0];
      record('proto.word-timestamps', !!(win && win.words && win.words.length && win.words[0].start >= win.start - 0.001 && win.words[win.words.length - 1].end <= win.end + 0.001), win ? `seg=${win.start}-${win.end} words=${JSON.stringify(win.words.slice(0, 2))}` : '');
      send({ id: 'P', type: 'ping' });
      const pong = await waitFor((e) => e.type === 'pong' && e.id === 'P', 10000);
      record('proto.model-loaded-once', !!(pong && pong.models === 1), pong ? `models=${pong.models}` : 'timeout');
      // 取消：启动 Whisper（慢）后立即 cancel
      send({ id: 'W', type: 'transcribe', audio: wav, engine: 'whisper', modelDir: path.join(ASR_DIR, 'whisper'), language: 'zh', threads: 4 });
      await new Promise((r) => setTimeout(r, 400));
      send({ id: 'C', type: 'cancel' });
      const wc = await waitFor((e) => (e.type === 'error' && e.id === 'W') || (e.type === 'result' && e.id === 'W'), 60000);
      record('proto.cancel', !!(wc && wc.type === 'error' && wc.cancelled === true), wc ? `type=${wc.type} cancelled=${wc.cancelled} err=${wc.error || ''}` : 'timeout');
      // 取消后 worker 仍可服务
      send(Object.assign({ id: 'T3' }, common));
      const r3 = await waitFor((e) => e.type === 'result' && e.id === 'T3', 60000);
      record('proto.after-cancel-alive', !!(r3 && r3.ok && r3.segments && r3.segments.length), r3 ? `text=${r3.segments[0].text}` : 'timeout');
      // EOF 退出
      try { p.stdin.end(); } catch (e) {}
      const code = await new Promise((res) => { const t = setTimeout(() => { try { p.kill(); } catch (e) {} res(null); }, 10000); p.once('exit', (c) => { clearTimeout(t); res(c); }); });
      record('proto.eof-exit-0', code === 0, `exit=${code}`);
      resolve();
    })().catch((e) => { record('proto.exception', false, e && e.stack ? e.stack : String(e)); try { p.kill(); } catch (_) {} resolve(); });
  });
}

/* ---------------------------------------------------------------- 3. asr.js 测试 */
function loadAsrModule() {
  const orig = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return { app: { on() {}, getPath() { return ''; } }, ipcMain: { handle() {} }, dialog: {}, BrowserWindow: {} };
    return orig.call(this, req, parent, isMain);
  };
  try {
    const p = require.resolve(path.join(ROOT, 'desktop', 'asr.js'));
    delete require.cache[p];
    return require(p);
  } finally {
    Module._load = orig;
  }
}

function makeMultiWav(dst) {
  const code = `
import wave, os, sys
src = sys.argv[1]; dst = sys.argv[2]
w = wave.open(src, "rb"); raw = w.readframes(w.getnframes()); sw = w.getsampwidth(); ch = w.getnchannels(); sr = w.getframerate()
assert sw == 2 and ch == 1 and sr == 16000
pad = b"\\x00\\x00" * (sr * 1)
open(dst, "wb").write(b"")
o = wave.open(dst, "wb"); o.setnchannels(1); o.setsampwidth(2); o.setframerate(16000)
o.writeframes(pad + raw + pad + pad + raw + pad); o.close()
`;
  const r = spawnSync(PY, ['-c', code, TEST_WAV, dst], { encoding: 'utf8', env: pyEnv() });
  return r.status === 0 && fs.existsSync(dst);
}

async function testAsrJsWorker() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-asr-js-test-'));
  const cacheDir = path.join(tmpRoot, 'cache');
  const wav = path.join(tmpRoot, 'multi.wav');
  const tempBefore = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('jizura-asr-')).length;
  if (!makeMultiWav(wav)) { record('js.setup', false, 'synthesize wav failed'); return; }
  process.env.JIZURA_ASR_CACHE_DIR = cacheDir;
  process.env.JIZURA_ASR_FORCE_PYTHON = '1';
  delete process.env.JIZURA_ASR_CACHE_MAX_MB;
  const asr = loadAsrModule();
  /* 强制走 SenseVoice 路径：把临时 asr 目录做成仅含 SenseVoice + ffmpeg 的镜像
     （跳过 Whisper），验证分窗时间与词级时间；Whisper 路径由 Python 协议测试覆盖。 */
  /* 放在仓库同盘的 tools 下自建临时目录（结束后删除），便于用 NTFS 硬链接复用 ffmpeg.exe。 */
  const senseOnly = fs.mkdtempSync(path.join(ROOT, 'tools', '.asr-sense-only-'));
  fs.mkdirSync(senseOnly, { recursive: true });
  for (const sub of ['sensevoice', 'vad']) {
    try { fs.symlinkSync(path.join(ASR_DIR, sub), path.join(senseOnly, sub), 'junction'); }
    catch (e) { fs.cpSync(path.join(ASR_DIR, sub), path.join(senseOnly, sub), { recursive: true }); }
  }
  try { fs.linkSync(path.join(ASR_DIR, 'ffmpeg.exe'), path.join(senseOnly, 'ffmpeg.exe')); }
  catch (e) { fs.copyFileSync(path.join(ASR_DIR, 'ffmpeg.exe'), path.join(senseOnly, 'ffmpeg.exe')); }
  try {
    process.env.JIZURA_ASR_DIR = senseOnly;
    let t0 = Date.now();
    const r1 = await asr.transcribe({ path: wav, language: 'zh', threads: 8 });
    const ms1 = Date.now() - t0;
    const wi1 = asr.getWorkerInfo();
    record('js.worker-first', !!(r1 && r1.ok && r1.segments.length >= 2 && r1.engine === 'sensevoice' && r1.vtt && r1.srt && r1.lrc), `engine=${r1.engine} segs=${r1.segments.length} ms=${ms1} text=${r1.segments.map(s => s.text).join(' / ')}`);
    record('js.worker-sensevoice-windows', r1.segments.length >= 2 && r1.segments[1].start > 1.0, `starts=${r1.segments.map(s => s.start)} words0=${(r1.segments[0].words || []).length}`);
    record('js.worker-persistent', !!(wi1.running && wi1.kind === 'python' && wi1.pid), JSON.stringify(wi1));
    t0 = Date.now();
    const r2 = await asr.transcribe({ path: wav, language: 'zh', threads: 8 });
    const ms2 = Date.now() - t0;
    const wi2 = asr.getWorkerInfo();
    record('js.cache-hit', !!(r2.ok && r2.cached === true && ms2 < 1500 && r2.segments.length === r1.segments.length), `cached=${r2.cached} ms=${ms2}`);
    t0 = Date.now();
    const r3 = await asr.transcribe({ path: wav, language: 'zh', threads: 8, force: true });
    const ms3 = Date.now() - t0;
    const wi3 = asr.getWorkerInfo();
    record('js.force-bypass', !!(r3.ok && r3.cached === false && ms3 > 100 && wi3.pid === wi1.pid), `cached=${r3.cached} ms=${ms3} samePid=${wi3.pid === wi1.pid}`);
    record('js.engine-whisper-compat', r1.segments.every((s) => typeof s.start === 'number' && typeof s.end === 'number' && typeof s.text === 'string'), 'segments shape {start,end,text,words?}');
    // 容量清理：把上限压到极小，触发保存后的 prune
    process.env.JIZURA_ASR_CACHE_MAX_MB = '0.0001';
    const r4 = await asr.transcribe({ path: wav, language: 'zh', threads: 8, force: true });
    const left = fs.readdirSync(path.join(cacheDir, 'results')).filter((n) => n.endsWith('.json')).length;
    record('js.cache-prune', r4.ok && left <= 1, `remaining=${left} (旧的最旧文件先被清，最新结果保留 ≤1)`);
    delete process.env.JIZURA_ASR_CACHE_MAX_MB;
    // 取消：拼接 16 份（~90 s，多语音窗），短延迟后 cancel，验证 worker 被杀+临时目录清理
    const longCode = `
import wave, sys
w = wave.open(sys.argv[1], "rb"); raw = w.readframes(w.getnframes())
o = wave.open(sys.argv[2], "wb"); o.setnchannels(1); o.setsampwidth(2); o.setframerate(16000)
o.writeframes(raw * 16); o.close()
`;
    const long16 = path.join(tmpRoot, 'long16.wav');
    spawnSync(PY, ['-c', longCode, TEST_WAV, long16], { encoding: 'utf8', env: pyEnv() });
    const p = asr.transcribe({ path: long16, language: 'zh', threads: 8, force: true });
    const cancelMs = 60;
    setTimeout(() => { asr.cancel(); }, cancelMs);
    let cancelRes = null;
    let cancelErr = null;
    t0 = Date.now();
    try { cancelRes = await p; } catch (e) { cancelErr = e; }
    const cancelElapsed = Date.now() - t0;
    record('js.cancel', !!((cancelErr && cancelErr.cancelled === true) || (cancelRes && cancelRes.cancelled === true)), `err=${cancelErr ? cancelErr.message : ''} cancelled=${cancelErr && cancelErr.cancelled} elapsed=${cancelElapsed}ms res=${cancelRes ? JSON.stringify(cancelRes) : ''}`);
    let wiAfterCancel = asr.getWorkerInfo();
    const tWait = Date.now();
    while (Date.now() - tWait < 2000 && asr.getWorkerInfo().running) await new Promise((r) => setTimeout(r, 50));
    wiAfterCancel = asr.getWorkerInfo();
    record('js.cancel-worker-killed', wiAfterCancel.running === false, JSON.stringify(wiAfterCancel));
    await new Promise((r) => setTimeout(r, 300));
    const leftover = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('jizura-asr-') && n !== 'jizura-asr-pyi' && fs.statSync(path.join(os.tmpdir(), n)).isDirectory());
    record('js.cancel-temp-clean', leftover.length === 0, leftover.join(','));
    // 取消后重新启动 worker 并成功识别
    t0 = Date.now();
    const r5 = await asr.transcribe({ path: TEST_WAV, language: 'zh', threads: 8, force: true });
    record('js.restart-after-cancel', !!(r5.ok && r5.segments.length >= 1), `engine=${r5.engine} ms=${Date.now() - t0} pid=${asr.getWorkerInfo().pid}`);
  } catch (e) {
    record('js.exception', false, e && e.stack ? e.stack : String(e));
  } finally {
    try { await asr.shutdown(); } catch (e) {}
    try { fs.rmSync(senseOnly, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
    delete process.env.JIZURA_ASR_FORCE_PYTHON;
    delete process.env.JIZURA_ASR_CACHE_DIR;
    delete process.env.JIZURA_ASR_DIR;
  }
}

/* 旧版 exe（不支持 --serve）→ 单次调用回退 */
async function testLegacyFallback(legacyExe) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-asr-legacy-test-'));
  const fakeDir = path.join(tmpRoot, 'asr');
  fs.mkdirSync(fakeDir, { recursive: true });
  try {
    fs.copyFileSync(legacyExe, path.join(fakeDir, 'jizura-asr.exe'));
    fs.copyFileSync(path.join(ASR_DIR, 'ffmpeg.exe'), path.join(fakeDir, 'ffmpeg.exe'));
    /* 仅放 SenseVoice + VAD：验证旧 exe 不支持 --serve 时，asr.js 退回
       “JS 能量分段 + 每段单次调用 jizura-asr.exe”的 SenseVoice 单次模式。 */
    for (const sub of ['sensevoice', 'vad']) {
      const src = path.join(ASR_DIR, sub);
      if (fs.existsSync(src)) fs.symlinkSync(src, path.join(fakeDir, sub), 'junction');
    }
    process.env.JIZURA_ASR_DIR = fakeDir;
    process.env.JIZURA_ASR_CACHE_DIR = path.join(tmpRoot, 'cache');
    delete process.env.JIZURA_ASR_FORCE_PYTHON;
    const asr = loadAsrModule();
    const t0 = Date.now();
    const r = await asr.transcribe({ path: TEST_WAV, language: 'zh', threads: 8 });
    record('js.legacy-oneshot-fallback', !!(r && r.ok && r.segments.length >= 1 && r.engine === 'sensevoice'), `engine=${r.engine} segs=${r.segments.length} ms=${Date.now() - t0} text=${r.segments.map(s => s.text).join(' / ')}`);
    record('js.legacy-no-worker', asr.getWorkerInfo().running === false, JSON.stringify(asr.getWorkerInfo()));
    await asr.shutdown();
  } catch (e) {
    record('js.legacy-exception', false, e && e.stack ? e.stack : String(e));
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
    delete process.env.JIZURA_ASR_DIR;
    delete process.env.JIZURA_ASR_CACHE_DIR;
  }
}

/* ---------------------------------------------------------------- main */
(async () => {
  const mode = process.argv[2] || 'all';
  if (mode === 'all' || mode === 'py') {
    testPythonUnit();
    await testPythonProtocol();
  }
  if (mode === 'all' || mode === 'js') {
    await testAsrJsWorker();
  }
  if (mode === 'legacy') {
    const legacy = process.env.JZ_LEGACY_EXE;
    if (!legacy || !fs.existsSync(legacy)) record('js.legacy-setup', false, 'JZ_LEGACY_EXE 未提供或不存在');
    else await testLegacyFallback(legacy);
  }
  if (mode === 'all' && process.env.JZ_LEGACY_EXE && fs.existsSync(process.env.JZ_LEGACY_EXE)) {
    await testLegacyFallback(process.env.JZ_LEGACY_EXE);
  }
  const failed = results.filter((r) => !r.ok);
  console.log('\nSUMMARY total=' + results.length + ' pass=' + (results.length - failed.length) + ' fail=' + failed.length);
  process.exitCode = failed.length ? 1 : 0;
})();

