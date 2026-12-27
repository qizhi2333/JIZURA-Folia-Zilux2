/* 临时验证脚本：用重建后的 exe worker 走 asr.js 的 Whisper/分离/缓存路径。
 * 不属于交付接口，可随时删除。用法：node tools/asr-exe-check.cjs
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const ASR_DIR = path.join(ROOT, '.build-tools', 'asr');
const PY = process.env.JIZURA_ASR_PYTHON || 'python';

function makeSong(dst) {
  const code = `
import wave, numpy as np, sys
d = sys.argv[1]; dst = sys.argv[2]
w = wave.open(d + "/sensevoice/test_wavs/zh.wav", "rb")
x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
sr = 44100; n = int(len(x) / 16000 * sr)
xs = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x)
t = np.arange(n) / sr
tone = 0.15 * np.sin(2 * np.pi * 330 * t) + 0.08 * np.sin(2 * np.pi * 660 * t)
mix = np.stack([xs + tone, xs + tone], axis=1)
pcm = np.clip(mix * 32767, -32768, 32767).astype(np.int16)
o = wave.open(dst, "wb"); o.setnchannels(2); o.setsampwidth(2); o.setframerate(44100); o.writeframes(pcm.tobytes()); o.close()
`;
  return spawnSync(PY, ['-c', code, ASR_DIR, dst], { encoding: 'utf8' });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-exe-check-'));
  const song = path.join(tmp, 'song.wav');
  const r = makeSong(song);
  if (r.status !== 0) { console.error('song gen failed', r.stderr); process.exitCode = 1; return; }
  process.env.JIZURA_ASR_DIR = ASR_DIR;
  process.env.JIZURA_ASR_CACHE_DIR = path.join(tmp, 'cache');
  delete process.env.JIZURA_ASR_FORCE_PYTHON;
  delete process.env.JIZURA_ASR_CACHE_MAX_MB;
  const orig = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return { app: { on() {}, getPath() { return ''; } }, ipcMain: { handle() {} }, dialog: {}, BrowserWindow: {} };
    return orig.call(this, req, parent, isMain);
  };
  const asr = require(path.join(ROOT, 'desktop', 'asr.js'));
  try {
    let t0 = Date.now();
    const r1 = await asr.transcribe({ path: song, language: 'zh', threads: 8, separate: true, force: true });
    console.log('song-separate', r1.ok, r1.engine, r1.model, 'ms=' + (Date.now() - t0), JSON.stringify(r1.segments));
    const wi = asr.getWorkerInfo();
    console.log('worker', JSON.stringify(wi));
    t0 = Date.now();
    const r2 = await asr.transcribe({ path: song, language: 'zh', threads: 8, separate: true, force: true });
    console.log('song-separate-again', r2.ok, 'ms=' + (Date.now() - t0), JSON.stringify(r2.segments));
    t0 = Date.now();
    const r3 = await asr.transcribe({ path: song, language: 'zh', threads: 8, separate: true });
    console.log('song-cache', r3.ok, 'cached=' + r3.cached, 'ms=' + (Date.now() - t0));
    // Whisper without separation on 16k sample
    t0 = Date.now();
    const r4 = await asr.transcribe({ path: path.join(ASR_DIR, 'sensevoice', 'test_wavs', 'zh.wav'), language: 'zh', threads: 8, separate: false, force: true });
    console.log('whisper', r4.ok, r4.engine, 'ms=' + (Date.now() - t0), JSON.stringify(r4.segments), 'hasWords=' + r4.segments.some((s) => 'words' in s));
  } catch (e) {
    console.error('ERR', e && e.stack ? e.stack : e);
    process.exitCode = 1;
  } finally {
    try { await asr.shutdown(); } catch (e) {}
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
})();
