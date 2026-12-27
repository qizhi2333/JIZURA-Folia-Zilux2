/* 1.3.1 自检：确认桌面 asar 使用新探测逻辑、资源齐备、移动端修复已进产物。 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..');
const problems = [];
function check(ok, label, detail) {
  console.log((ok ? 'OK   ' : 'FAIL ') + label + (detail ? '  ' + detail : ''));
  if (!ok) problems.push(label);
}

const unpacked = path.join(ROOT, 'dist', 'win-unpacked');
const appAsar = path.join(unpacked, 'resources', 'app.asar');
check(fs.existsSync(appAsar), 'app.asar 存在');

const entries = asar.listPackage(appAsar).map((s) => s.replace(/\\/g, '/'));
check(entries.includes('/asr.js'), 'app.asar 内 asr.js 存在');
check(entries.includes('/main.js'), 'app.asar 内 main.js 存在');
check(!entries.some((s) => s.includes('node_modules')), 'app.asar 未混入 node_modules');

const asrSource = asar.extractFile(appAsar, 'asr.js').toString('utf8');
check(asrSource.includes('jizura-asr.exe'), '桌面 ASR 探测包含 jizura-asr.exe');
check(asrSource.includes("if (fs.existsSync(path.join(d, name))) return d;"), '桌面 ASR 按候选文件名探测');
check(!asrSource.includes("fs.existsSync(path.join(d, 'whisper-cli.exe')) ||"), '桌面 ASR 不再只认 whisper-cli');

const resourceDir = path.join(unpacked, 'resources', 'asr');
const wanted = [
  ['jizura-asr.exe', 39_000_000],
  ['ffmpeg.exe', 160_000_000],
  [path.join('sensevoice', 'model.int8.onnx'), 230_000_000],
  [path.join('sensevoice', 'tokens.txt'), 300_000],
];
for (const [rel, min] of wanted) {
  const p = path.join(resourceDir, rel);
  const ok = fs.existsSync(p) && fs.statSync(p).size >= min;
  check(ok, 'resources/asr/' + rel.replace(/\\/g, '/'), ok ? String(fs.statSync(p).size) : '缺失或过小');
}

const apk = path.join(ROOT, 'dist', 'JIZURA-android-1.3.3.apk');
check(fs.existsSync(apk), '安卓 APK 1.3.3 存在');
if (fs.existsSync(apk)) {
  check(fs.statSync(apk).size > 180_000_000, 'APK 体积包含内置模型');
  const aapt = path.join('C:', 'rea-env', 'android-sdk', 'build-tools', '34.0.0', 'aapt2.exe');
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(aapt, ['dump', 'badging', apk], { encoding: 'utf8' });
  const badging = r.stdout || '';
  check(badging.includes("versionName='1.3.3'"), 'APK versionName=1.3.3');
  check(badging.includes("versionCode='7'"), 'APK versionCode=7');
}

const lyrics = fs.readFileSync(path.join(ROOT, 'mobile', 'src', 'tabs', 'LyricsTab.tsx'), 'utf8');
check(lyrics.includes('JizuraAsr.pickAudio()'), '移动端 ASR 走原生 pickAudio');
check(!lyrics.includes('URL.createObjectURL(file)'), '移动端不再把 blob: 交给 MediaExtractor');

const java = fs.readFileSync(path.join(ROOT, 'mobile', 'android', 'app', 'src', 'main', 'java', 'com', 'jizura', 'app', 'JizuraAsrPlugin.java'), 'utf8');
check(java.includes('public void pickAudio'), '原生插件提供 pickAudio');
check(java.includes('@ActivityCallback'), '原生插件注册 ActivityCallback');
check(!java.includes('downloadModel'), '未完成的下载分支已移除');
check(java.includes('new OfflineModelConfig()'), 'SenseVoice 使用无参构造避免 null 参数');
check(!java.includes('new OfflineModelConfig(\n                    null'), '未再向 Kotlin 构造器传 null');
check(java.includes('new OfflineRecognizer(null, cfg)'), '识别器按文件模型路径初始化');
check(java.includes('detectSpeechRanges'), 'Android 使用能量分段逐句识别');
check(java.includes('texts.size() > 0') || java.includes('texts.isEmpty()'), 'Android 输出多段字幕');

console.log(problems.length ? '\nRESULT FAIL ' + problems.length : '\nRESULT PASS');
process.exitCode = problems.length ? 1 : 0;
