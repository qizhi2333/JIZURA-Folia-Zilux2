/* 对构建产物做真实 ASR 冒烟：
 *   - 从 dist/win-unpacked/resources/app.asar 提取实际打包的 asr.js；
 *   - 使用 dist/win-unpacked/resources/asr 内的 exe/模型；
 *   - 识别仓库内的粤语测试音，输出 JSON，不依赖系统 Python。
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..');
const PACKAGED_ASR = path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'asr');
const APP_ASAR = path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar');
const SAMPLE = path.join(ROOT, '.build-tools', 'asr', 'sensevoice', 'test_wavs', 'yue.wav');

/* asr.js 只为 IPC 注册引用 electron；transcribe 不需要窗口对象。
   打桩后可在纯 Node 里测试同一份打包代码，不启动 GUI。 */
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return { app: {}, ipcMain: {}, dialog: {}, BrowserWindow: {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jizura-asr-smoke-'));
const asrPath = path.join(temp, 'asr-under-test.cjs');
try {
  fs.writeFileSync(asrPath, asar.extractFile(APP_ASAR, 'asr.js'));
  process.env.JIZURA_ASR_DIR = PACKAGED_ASR;
  const asr = require(asrPath);
  asr.transcribe({ path: SAMPLE, language: 'yue', threads: 4 })
    .then((result) => {
      const text = (result.segments || []).map((s) => s.text).join('');
      const ok = result.ok === true && text.includes('呢几个字') && text.includes('意思');
      console.log(JSON.stringify({
        ok,
        engine: result.engine,
        language: result.language,
        duration: result.duration,
        text,
        lrc: result.lrc,
        dir: asr.findAsrDir(),
        log: result.log,
      }, null, 2));
      process.exitCode = ok ? 0 : 1;
    })
    .catch((e) => {
      console.error('ASR_SMOKE_FAIL', e && e.stack ? e.stack : String(e));
      process.exitCode = 1;
    })
    .finally(() => {
      try { fs.rmSync(temp, { recursive: true, force: true }); } catch (_) {}
    });
} catch (e) {
  try { fs.rmSync(temp, { recursive: true, force: true }); } catch (_) {}
  console.error('ASR_SMOKE_FAIL', e && e.stack ? e.stack : String(e));
  process.exitCode = 1;
}
