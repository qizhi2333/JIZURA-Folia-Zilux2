/* 直接调用桌面 ASR 的打包实现，验证带前奏的多句音频被分成多段且起点不为 0。 */
'use strict';

const path = require('node:path');
const Module = require('node:module');

const ROOT = path.resolve(__dirname, '..');
const SAMPLE = path.join(ROOT, '.build-tools', 'asr', 'segment-smoke.wav');
const ASR_DIR = path.join(ROOT, '.build-tools', 'asr');

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { app: {}, ipcMain: {}, dialog: {}, BrowserWindow: {} };
  return originalLoad.call(this, request, parent, isMain);
};

process.env.JIZURA_ASR_DIR = ASR_DIR;
const asr = require(path.join(ROOT, 'desktop', 'asr.js'));

asr.transcribe({ path: SAMPLE, language: 'auto', threads: 4 })
  .then((r) => {
    const starts = (r.segments || []).map((s) => Number(s.start.toFixed(3)));
    const ok = r.ok === true && r.segments.length >= 2 && starts.some((t) => t > 1.0);
    console.log(JSON.stringify({
      ok,
      duration: r.duration,
      segmentCount: r.segments.length,
      starts,
      texts: r.segments.map((s) => s.text),
      lrc: r.lrc,
    }, null, 2));
    process.exitCode = ok ? 0 : 1;
  })
  .catch((e) => {
    console.error('SEGMENT_SMOKE_FAIL', e && e.stack ? e.stack : String(e));
    process.exitCode = 1;
  });
