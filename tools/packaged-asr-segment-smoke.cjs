/* 从最终 app.asar 提取 asr.js/asr-segment.js，跑带前奏多句测试音频。 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const os = require('node:os');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..');
const ASAR = path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar');
const RES = path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'asr');
const SAMPLE = path.join(ROOT, '.build-tools', 'asr', 'segment-smoke.wav');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-packaged-asr-'));

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { app: {}, ipcMain: {}, dialog: {}, BrowserWindow: {} };
  return originalLoad.call(this, request, parent, isMain);
};

for (const f of ['asr.js', 'asr-segment.js']) {
  fs.writeFileSync(path.join(TMP, f), asar.extractFile(ASAR, f));
}
process.env.JIZURA_ASR_DIR = RES;
const asr = require(path.join(TMP, 'asr.js'));

asr.transcribe({ path: SAMPLE, language: 'auto', threads: 4 })
  .then((r) => {
    const starts = (r.segments || []).map((s) => Number(s.start.toFixed(2)));
    const ok = r.ok && r.segments.length >= 2 && starts.some((s) => s > 1);
    console.log(JSON.stringify({ ok, count: r.segments.length, starts, lrc: r.lrc }, null, 2));
    process.exitCode = ok ? 0 : 1;
  })
  .catch((e) => {
    console.error('PACKAGED_ASR_FAIL', e && e.stack ? e.stack : String(e));
    process.exitCode = 1;
  })
  .finally(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} });
