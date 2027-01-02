#!/usr/bin/env node
/**
 * tools/perf-baseline.mjs — 可入库的桌面端性能基线工具（真实 Electron 环境）
 * ---------------------------------------------------------------------------
 * 工作方式：
 *   1. 在 os.tmpdir() 下创建独立临时目录 `jz-perf-<rand>/`，写入 CommonJS 入口 main.cjs
 *      （避免 `electron -e` 内联脚本的引号转义/挂起问题）与独立 userData 子目录；
 *   2. spawn electron 直接指向该临时 main.cjs（不带 --smoke-export，避免自动触发 MP4 导出）；
 *   3. 临时 main.cjs 注册与桌面端一致的 app:// 协议、IPC handler（含 timelineWindow.attach、
 *      ntFloat.attach 注册的 jz:tl-* / ntf:*），再加载 desktop/renderer/index.html；
 *   4. 测量完成后主进程输出单行标记 JSON 并退出 Electron；外层 Node 进程确保杀掉自己
 *      spawn 的 PID 进程树（Windows: taskkill /PID <pid> /T /F），并删除整个临时目录。
 *
 * 核心指标（稳定、不依赖外部音频设备或原版引擎推流）：
 *   ① appReadyMs：JIZURA_APP.state.plan 首次就绪耗时 ms（相对页面 performance.now 起点）；
 *   ② replan：50 / 200 行 LRC 歌词下 replan() 的 avg / P50 / P95 / min / max ms（JZ_PERF_FAST=1 时减轮次）；
 *   ③ subscribeModeSwitch：切换 mode 后 JIZURA_APP.subscribe 快照通知次数（验证事件订阅有效）；
 *   ④ timelineSyncIpc：开启独立时间轴浮窗同步场景下播放窗口内 jz:tl-state IPC 消息计数。
 * 可选观测指标（optional: true，依赖原版引擎/GPU/音频环境，不参与 ok 判定）：
 *   - nativePlayback：native 模式播放 rAF FPS；
 *   - foliaBackgroundPushAfterSwitch：FOLIA_ORIG.stats.sent 推送计数（暂停态时钟签名不变时不推流属正常）。
 *
 * 用法：
 *   node tools/perf-baseline.mjs [--out <dir>] [--file-protocol] [--soft-gpu] [--timeout <ms>]
 *   JZ_PERF_FAST=1 node tools/perf-baseline.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT, 'desktop');
const INDEX_HTML = path.join(DESKTOP_DIR, 'renderer', 'index.html');
const RESULT_PREFIX = 'JZ_PERF_BASELINE ';

const argv = process.argv.slice(2);
function argValue(name, fallback) {
  const i = argv.indexOf(name);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  return fallback;
}
const OUT_DIR = argValue('--out', '');
const USE_FILE_PROTOCOL = argv.includes('--file-protocol');
const FORCE_SOFT_GPU = argv.includes('--soft-gpu');
const FAST = process.env.JZ_PERF_FAST === '1';
const TIMEOUT_MS = Math.max(30000, Number(argValue('--timeout', FAST ? '90000' : '180000')) || 180000);
const RESULT_FILE = OUT_DIR
  ? path.join(path.resolve(OUT_DIR), 'perf-baseline.json')
  : path.join(os.tmpdir(), `jz-perf-baseline-${Date.now()}-${process.pid}`, 'perf-baseline.json');

if (!fs.existsSync(INDEX_HTML)) {
  console.error('✗ 找不到桌面入口页面：' + path.relative(ROOT, INDEX_HTML));
  process.exit(2);
}

const require = createRequire(import.meta.url);
let electronBin = process.env.JZ_ELECTRON_EXE || '';
if (!electronBin) {
  try { electronBin = require('electron'); } catch (e) { electronBin = ''; }
}
if (typeof electronBin !== 'string' || !fs.existsSync(electronBin)) {
  console.error('✗ 找不到 Electron 可执行文件（可通过环境变量 JZ_ELECTRON_EXE 指定 electron.exe 路径）');
  process.exit(2);
}

/* 临时目录只放 CommonJS main.cjs / userData / result.json；结束时统一清理 */
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-perf-'));
const PROBE_MAIN = path.join(TMP_DIR, 'main.cjs');
const USER_DATA = path.join(TMP_DIR, 'userData');
const RESULT_JSON_TMP = path.join(TMP_DIR, 'result.json');

/* CommonJS 探针主进程：写入临时目录由 electron 直接执行（无内联 -e 转义） */
const MAIN_CJS = String.raw`
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

const ROOT = process.env.JZ_PERF_ROOT;
const DESKTOP_DIR = path.join(ROOT, 'desktop');
const TMP_DIR = process.env.JZ_PERF_TMP;
const USER_DATA = process.env.JZ_PERF_USERDATA;
const RESULT_JSON_TMP = process.env.JZ_PERF_RESULT_JSON;
const USE_FILE_PROTOCOL = process.env.JZ_PERF_FILE_PROTOCOL === '1';
const FORCE_SOFT_GPU = process.env.JZ_PERF_FORCE_SOFT_GPU === '1';
const FAST = process.env.JZ_PERF_FAST === '1';
const RESULT_PREFIX = ${JSON.stringify(RESULT_PREFIX)};
const WATCHDOG_MS = Number(process.env.JZ_PERF_INNER_TIMEOUT || 120000);

app.setName('JIZURA-PerfBaseline');
try { app.setPath('userData', USER_DATA); } catch (e) {}
try { fs.mkdirSync(USER_DATA, { recursive: true }); } catch (e) {}
if (FORCE_SOFT_GPU) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
}

const appProtocol = require(path.join(DESKTOP_DIR, 'app-protocol.js'));
if (!USE_FILE_PROTOCOL) appProtocol.registerScheme();

let mainWin = null;
let finished = false;
let timelineWindow = null;
let ntFloat = null;
let foliaOrig = null;
let zilux2Orig = null;
let ipcFile = null;

/* 主进程侧精确统计从渲染进程发来的指定 IPC 消息条数 */
const mainReceived = { 'jz:tl-state': 0, 'ntf:snapshot': 0, 'folia-orig:push': 0 };

function safeJson(v) {
  try { return JSON.stringify(v); } catch (e) { return JSON.stringify({ ok: false, error: String(e) }); }
}

function disposeModules() {
  try { if (timelineWindow) timelineWindow.destroy(); } catch (e) {}
  try { if (ntFloat) ntFloat.closeAll(); } catch (e) {}
  try { if (foliaOrig) foliaOrig.dispose(); } catch (e) {}
  try { if (zilux2Orig) zilux2Orig.dispose(); } catch (e) {}
  try { if (ipcFile) ipcFile.dispose(); } catch (e) {}
}

function finishAndExit(payload, code) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  try { fs.writeFileSync(RESULT_JSON_TMP, safeJson(payload), 'utf8'); } catch (e) {}
  try { fs.writeSync(1, RESULT_PREFIX + safeJson(payload) + '\n'); } catch (e) {}
  disposeModules();
  try { BrowserWindow.getAllWindows().forEach((w) => { try { w.destroy(); } catch (e) {} }); } catch (e) {}
  setTimeout(() => {
    try { app.exit(code); } catch (e) {}
    setTimeout(() => { try { process.exit(code); } catch (e) {} }, 200).unref();
  }, 350);
}

const watchdog = setTimeout(() => {
  finishAndExit({ ok: false, error: 'inner watchdog timeout after ' + WATCHDOG_MS + 'ms' }, 3);
}, WATCHDOG_MS);

app.whenReady().then(async () => {
  try {
    if (!USE_FILE_PROTOCOL) appProtocol.handle(ROOT);

    // 1) 与 desktop/main.js 对齐的本地 IPC 模块（不 attach updater，避免任何自动更新网络请求）
    ipcFile = require(path.join(DESKTOP_DIR, 'ipc-file.js'));
    ipcFile.register();
    if (typeof ipcFile.setSmokeOut === 'function') ipcFile.setSmokeOut(path.join(TMP_DIR, 'smoke-out'));
    require(path.join(DESKTOP_DIR, 'ipc-project.js')).register();
    try { require(path.join(DESKTOP_DIR, 'asr.js')).register(); } catch (e) { console.warn('[perf] asr register skipped:', e.message); }
    try { require(path.join(DESKTOP_DIR, 'music.js')).register(); } catch (e) { console.warn('[perf] music register skipped:', e.message); }
    try { foliaOrig = require(path.join(DESKTOP_DIR, 'folia-orig.js')); await foliaOrig.register(); } catch (e) { console.warn('[perf] folia-orig register skipped:', e.message); }
    try { zilux2Orig = require(path.join(DESKTOP_DIR, 'zilux2-orig.js')); await zilux2Orig.register(); } catch (e) { console.warn('[perf] zilux2-orig register skipped:', e.message); }

    // 补齐桌面端在 updater 上的 IPC（不注册自动检查/联网行为）
    for (const [channel, fn] of [
      ['updater:status', () => ({ ok: true, isPackaged: false, updatedFromInstall: null, state: { status: 'idle', currentVersion: app.getVersion() }, config: { autoCheck: false, feedUrl: '' } })],
      ['updater:ack-whatsnew', () => true],
      ['updater:release-notes-list', () => ({ ok: true, releases: [] })],
      ['updater:config', () => ({ autoCheck: false, feedUrl: '' })],
      ['updater:check', () => ({ ok: false, error: 'disabled-in-perf-probe' })],
    ]) {
      try { ipcMain.handle(channel, fn); } catch (e) { /* 已注册则忽略 */ }
    }
    ipcMain.on('jz:notify', () => {});
    ipcMain.on('jz:smoke-done', () => {});
    ipcMain.on('jz:repro-done', () => {});

    // 2) 创建主窗口（独立临时 userData，不触碰用户桌面窗口与配置）
    const win = new BrowserWindow({
      width: 1280,
      height: 820,
      x: 0,
      y: 0,
      show: true,
      skipTaskbar: true,
      autoHideMenuBar: true,
      backgroundColor: '#0f1115',
      webPreferences: {
        preload: path.join(DESKTOP_DIR, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        webSecurity: true,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    mainWin = win;
    try { win.setMenu(null); } catch (e) {}

    // 3) 挂载产品真实的 timelineWindow / ntFloat 模块（提供 jz:tl-bounds / jz:tl-open / jz:tl-state 转发）
    timelineWindow = require(path.join(DESKTOP_DIR, 'timeline-window.js'));
    timelineWindow.attach(win, { fileProtocol: USE_FILE_PROTOCOL });
    timelineWindow.hookDisplayEvents();
    try {
      ntFloat = require(path.join(DESKTOP_DIR, 'nt-float.js'));
      ntFloat.attach(win, { fileProtocol: USE_FILE_PROTOCOL });
    } catch (e) { console.warn('[perf] nt-float attach skipped:', e.message); }
    try { zilux2Orig && zilux2Orig.register(win); } catch (e) {}

    win.webContents.on('ipc-message', (_e, channel) => {
      if (Object.prototype.hasOwnProperty.call(mainReceived, channel)) mainReceived[channel]++;
    });

    // 非必需推流/导出接口的无害兜底（不影响 timelineWindow 已注册的 handler）
    const fallbackInvoke = (ch, val) => { try { ipcMain.handle(ch, () => val); } catch (e) {} };
    fallbackInvoke('live:start', { ok: false, error: 'disabled-in-perf-probe' });
    fallbackInvoke('live:stop', { ok: true });
    fallbackInvoke('live:status', { ok: true, running: false });
    ipcMain.on('live:state', () => {});
    fallbackInvoke('alpha-export:start', { ok: false });
    fallbackInvoke('alpha-export:write', { ok: false });
    fallbackInvoke('alpha-export:finish', { ok: false });
    fallbackInvoke('alpha-export:cancel', { ok: true });
    fallbackInvoke('alpha-export:save-as', { ok: false });
    try { ipcMain.handle('jz:refresh-menu', () => true); } catch (e) {}

    win.webContents.on('render-process-gone', (_e, details) => {
      finishAndExit({ ok: false, error: 'render-process-gone: ' + safeJson(details) }, 2);
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
      console.error('[perf] did-fail-load:', code, desc, url);
    });

    const t0 = Date.now();
    if (USE_FILE_PROTOCOL) {
      await win.loadFile(path.join(DESKTOP_DIR, 'renderer', 'index.html'));
    } else {
      await win.loadURL(appProtocol.urlFor('desktop/renderer/index.html', ''));
    }
    const navMs = Date.now() - t0;

    // 4) 页面内测量脚本（普通字符串数组拼接，CommonJS 文件里无需嵌套模板字符串）
    const runPagePhase = (phaseBody) => win.webContents.executeJavaScript(
      '(async () => {\n' +
      '  const FAST = ' + JSON.stringify(FAST) + ';\n' +
      '  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));\n' +
      '  const round2 = (n) => Math.round(n * 100) / 100;\n' +
      '  const percentile = (arr, p) => { if (!arr.length) return 0; const s = arr.slice().sort((a, b) => a - b); return round2(s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * p) - 1))]); };\n' +
      '  const summarize = (samples) => { const avg = samples.reduce((a, b) => a + b, 0) / (samples.length || 1); const s = samples.slice().sort((a, b) => a - b); return { samples: samples.length, avgMs: round2(avg), p50Ms: percentile(samples, 0.5), p95Ms: percentile(samples, 0.95), minMs: round2(s[0] || 0), maxMs: round2(s[s.length - 1] || 0) }; };\n' +
      '  const A = window.JIZURA_APP.actions;\n' +
      '  const S = window.JIZURA_APP.state;\n' +
      '  const makeLrc = (n) => Array.from({ length: n }, (_, i) => { const t = i * 2.2 + 0.8; const mm = String(Math.floor(t / 60)).padStart(2, "0"); const ss = (t % 60).toFixed(2).padStart(5, "0"); return "[" + mm + ":" + ss + "]性能基线歌词第 " + (i + 1) + " 行 Benchmark lyric sample line for layout planning"; }).join("\\n");\n' +
      phaseBody + '\n})()',
      true,
    );

    const out = { ok: false, error: '', metrics: {}, optionalMetrics: {} };
    try {
      await win.webContents.executeJavaScript(
        'try { localStorage.setItem("jizura.tourDone", "1"); } catch (e) {}' +
        'try { localStorage.setItem("jz.updater.whatsNewSeen", "2.2.6"); } catch (e) {} true;',
        true,
      );

      // ① appReadyMs：启动到 JIZURA_APP.state.plan 就绪
      out.metrics.appReadyMs = await win.webContents.executeJavaScript(
        '(async () => { const deadline = performance.now() + 30000; while (!(window.JIZURA_APP && window.JIZURA_APP.state && window.JIZURA_APP.state.plan)) { if (performance.now() > deadline) throw new Error("JIZURA_APP.state.plan not ready within 30s"); await new Promise((r) => setTimeout(r, 20)); } return Math.round(performance.now() * 100) / 100; })()',
        true,
      );

      await win.webContents.executeJavaScript(
        '(async () => {' +
        '  await new Promise((r) => setTimeout(r, ' + (FAST ? 350 : 900) + '));' +
        '  try { const tour = document.getElementById("tour"); if (tour && !tour.hidden) { const skip = tour.querySelector(".tour-skip, .tour-close, button"); if (skip) skip.click(); else tour.hidden = true; } } catch (e) {}' +
        '  try { window.JIZURA_APP.actions.pause(); window.JIZURA_APP.actions.setRenderMode("native"); } catch (e) {}' +
        '  await new Promise((r) => setTimeout(r, 350)); return true;' +
        '})()',
        true,
      );

      // ② 50 / 200 行歌词下 replan() 平均与 P95
      const lineCounts = FAST ? [50] : [50, 200];
      const iters = FAST ? 6 : 20;
      out.metrics.replan = {};
      for (const nLines of lineCounts) {
        const res = await runPagePhase(
          '  const samples = [];\n' +
          '  A.loadLrc(makeLrc(' + nLines + '));\n' +
          '  await sleep(320); A.pause(); A.setRenderMode("native");\n' +
          '  for (let w = 0; w < 3; w++) A.replan();\n' +
          '  await sleep(80);\n' +
          '  for (let i = 0; i < ' + iters + '; i++) { const t0 = performance.now(); A.replan(); samples.push(performance.now() - t0); }\n' +
          '  return Object.assign(summarize(samples), { lineCount: (S.plan && S.plan.lines && S.plan.lines.length) || 0 });\n',
        );
        out.metrics.replan['lines' + nLines] = res;
      }

      // ③ 切换 mode 后快照通知次数（验证事件订阅有效、退订生效）
      out.metrics.subscribeModeSwitch = await runPagePhase(
        '  let notifyCount = 0; const seenModes = [];\n' +
        '  const unsub = window.JIZURA_APP.subscribe(() => { notifyCount++; seenModes.push(S.project.mode); });\n' +
        '  await sleep(80); notifyCount = 0; seenModes.length = 0;\n' +
        '  A.setRenderMode("folia"); await sleep(120); const afterFolia = notifyCount;\n' +
        '  A.setRenderMode("zilux2"); await sleep(120); const afterZilux2 = notifyCount;\n' +
        '  A.setRenderMode("native"); await sleep(120); const totalAfterThree = notifyCount;\n' +
        '  unsub(); await sleep(60);\n' +
        '  if (A.setFoliaMode) A.setFoliaMode("sonnet");\n' +
        '  A.setRenderMode("folia"); await sleep(80); A.setRenderMode("native"); await sleep(80);\n' +
        '  const afterUnsub = notifyCount - totalAfterThree;\n' +
        '  return { notificationsAfterSwitchToFolia: afterFolia, cumulativeAfterSwitchToZilux2: afterZilux2, cumulativeAfterSwitchBackToNative: totalAfterThree, notificationsAfterUnsubscribe: afterUnsub, observedModes: Array.from(new Set(seenModes)), passed: afterFolia >= 1 && afterZilux2 >= 2 && totalAfterThree >= 3 && afterUnsub === 0 };\n',
      );

      // ④ 开启时间轴浮窗同步场景下 IPC 消息计数（主进程侧精确计数 jz:tl-state）
      await win.webContents.executeJavaScript('(async () => { await window.jzNative.timeline.open(); return true; })()', true);
      await new Promise((r) => setTimeout(r, FAST ? 500 : 900)); // 等浮窗窗口加载并触发 onOpenChanged(true)
      const tlBounds = await win.webContents.executeJavaScript('window.jzNative.timeline.bounds()', true);
      const winAfterOpen = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length;
      const tlC0 = mainReceived['jz:tl-state'];
      const durationMs = FAST ? 900 : 2000;
      await win.webContents.executeJavaScript(
        '(async () => { const A = window.JIZURA_APP.actions; A.seek(0.5); A.play(); await new Promise((r) => setTimeout(r, ' + durationMs + ')); A.pause(); return true; })()',
        true,
      );
      const tlC1 = mainReceived['jz:tl-state'];
      await win.webContents.executeJavaScript('(async () => { await window.jzNative.timeline.close(); return true; })()', true);
      await new Promise((r) => setTimeout(r, 350));
      const tlC2 = mainReceived['jz:tl-state'];
      const during = Math.max(0, tlC1 - tlC0);
      out.metrics.timelineSyncIpc = {
        windowOpened: winAfterOpen >= 2,
        browserWindowCountWhileOpen: winAfterOpen,
        durationMs,
        tlStateIpcMessagesDuringPlayback: during,
        tlStateIpcPerSecond: Math.round((during / (durationMs / 1000)) * 100) / 100,
        tlStateIpcAfterWindowClosed: Math.max(0, tlC2 - tlC1),
        tlBoundsWhileOpen: tlBounds,
        handlerPresent: true,
      };

      // 面板首渲与切换后的非空 DOM 校验（去轮询回归保护）
      out.metrics.panelSanity = await win.webContents.executeJavaScript(
        '(function(){ const fp = document.getElementById("foliaPanel"); const fm = document.getElementById("foliaModes"); const zc = document.getElementById("zilux2Panel"); return { foliaPanelPresent: !!fp, foliaModeCards: fm ? fm.children.length : 0, zilux2PanelPresent: !!zc, foliaProbe: window.__JZ_FOLIA_PROBE || null, zilux2Probe: window.__JZ_ZILUX2_PROBE || null }; })()',
        true,
      );

      // Optional：nativePlayback（rAF FPS 受软件渲染/GPU 环境影响，不卡通过阈值）
      try {
        out.optionalMetrics.nativePlayback = await runPagePhase(
          '  A.setRenderMode("native"); A.seek(0.5); A.play();\n' +
          '  const frames = [];\n' +
          '  await new Promise((resolve) => { let prev = performance.now(); const start = prev; const step = (now) => { frames.push(now - prev); prev = now; if (now - start >= (FAST ? 600 : 1500)) resolve(); else requestAnimationFrame(step); }; requestAnimationFrame(step); });\n' +
          '  A.pause();\n' +
          '  const durSec = frames.reduce((a, b) => a + b, 0) / 1000;\n' +
          '  return { optional: true, durationMs: Math.round(durSec * 1000), fps: round2(durSec > 0 ? Math.max(0, frames.length - 1) / durSec : 0), frameDeltaP95Ms: percentile(frames.slice(1), 0.95) };\n',
        );
      } catch (e) { out.optionalMetrics.nativePlayback = { optional: true, error: String((e && e.message) || e) }; }

      // Optional：原版 Folia 推流计数（切到 folia 后预热稳定再开窗口；切回前读终点，避免同 tick 采样差恒为 0）
      try {
        out.optionalMetrics.foliaBackgroundPushAfterSwitch = await runPagePhase(
          '  A.setRenderMode("folia"); A.seek(1.0); A.play();\n' +
          '  const folia = window.FOLIA_ORIG;\n' +
          '  const hasStats = !!(folia && folia.stats);\n' +
          '  const readSent = () => hasStats ? (Number(folia.stats.sent) || 0) : 0;\n' +
          '  await sleep(FAST ? 1000 : 2200); // 预热原版 iframe 加载与首次 config\n' +
          '  const b0 = readSent();\n' +
          '  const winMs = FAST ? 900 : 2000;\n' +
          '  await sleep(winMs);\n' +
          '  const b1 = readSent(); // 切回 native 之前读，确保窗口内有真实的 tick 间隔\n' +
          '  A.pause(); A.setRenderMode("native");\n' +
          '  const a0 = readSent();\n' +
          '  await sleep(FAST ? 500 : 1200);\n' +
          '  const a1 = readSent();\n' +
          '  return { optional: true, statsAvailable: hasStats, skipped: !hasStats, measureWindowMs: winMs, foliaSendsBeforeSwitch: Math.max(0, b1 - b0), foliaSendsPer2sNormalized: Math.round((b1 - b0) * (2000 / winMs)), backgroundSendsAfterSwitch: Math.max(0, a1 - a0), lastMsg: hasStats ? folia.stats.lastMsg : "" };\n',
        );
      } catch (e) { out.optionalMetrics.foliaBackgroundPushAfterSwitch = { optional: true, error: String((e && e.message) || e) }; }

      out.ok = !!(out.metrics.subscribeModeSwitch && out.metrics.subscribeModeSwitch.passed);
      if (!out.ok) out.error = 'subscribeModeSwitch verification did not pass: ' + JSON.stringify(out.metrics.subscribeModeSwitch);
    } catch (e) {
      out.error = (e && e.stack) ? String(e.stack) : String(e);
    }

    finishAndExit(Object.assign({
      protocol: USE_FILE_PROTOCOL ? 'file://' : 'app://',
      fastMode: FAST,
      forceSoftGpuArg: FORCE_SOFT_GPU,
      hardwareAccelerationDisabled: app.commandLine.hasSwitch('disable-gpu') || !app.isHardwareAccelerationEnabled(),
      navMs,
      measuredAt: new Date().toISOString(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: process.platform + '-' + process.arch,
    }, out), out.ok ? 0 : 2);
  } catch (err) {
    finishAndExit({ ok: false, error: (err && err.stack) ? err.stack : String(err) }, 2);
  }
}).catch((err) => {
  finishAndExit({ ok: false, error: String((err && err.stack) || err) }, 2);
});

app.on('window-all-closed', () => {
  if (!finished) finishAndExit({ ok: false, error: 'all windows closed unexpectedly before baseline finished' }, 2);
});
`;

fs.writeFileSync(PROBE_MAIN, MAIN_CJS, 'utf8');
const syntaxCheck = spawnSync(process.execPath, ['--check', PROBE_MAIN], { encoding: 'utf8' });
if (syntaxCheck.status !== 0) {
  console.error('✗ 生成的临时 main.cjs 语法检查失败：\n' + syntaxCheck.stderr);
  try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch (e) {}
  process.exit(2);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.JIZURA_NO_GPU_RELAUNCH = '1';
env.JZ_PERF_ROOT = ROOT;
env.JZ_PERF_TMP = TMP_DIR;
env.JZ_PERF_USERDATA = USER_DATA;
env.JZ_PERF_RESULT_JSON = RESULT_JSON_TMP;
env.JZ_PERF_INNER_TIMEOUT = String(Math.max(25000, TIMEOUT_MS - 8000));
if (USE_FILE_PROTOCOL) env.JZ_PERF_FILE_PROTOCOL = '1';
if (FORCE_SOFT_GPU) env.JZ_PERF_FORCE_SOFT_GPU = '1';
if (FAST) env.JZ_PERF_FAST = '1';

const childArgs = [
  PROBE_MAIN,
  '--user-data-dir=' + USER_DATA,
  '--disk-cache-dir=' + path.join(USER_DATA, 'Cache'),
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=Translate',
  '--mute-audio',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
];

let child = null;
let killStarted = false;

function killChildTree() {
  if (!child || !child.pid) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  killStarted = true;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
    } catch (e) { /* 忽略 */ }
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch (e) {}
    try { child.kill('SIGKILL'); } catch (e) {}
  }
}

let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  killChildTree();
  for (let attempt = 0; attempt < 5; attempt++) {
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); break; } catch (e) {
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150); } catch (_) {}
    }
  }
  if (fs.existsSync(TMP_DIR)) {
    console.warn('⚠ 临时目录清理未完成（可能仍被系统句柄短暂占用）：' + TMP_DIR);
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { cleanup(); process.exit(130); });
}
process.on('exit', () => { try { killChildTree(); } catch (e) {} });

console.log(`▸ 启动 Electron 性能基线探针（协议 ${USE_FILE_PROTOCOL ? 'file://' : 'app://'}${FAST ? '，JZ_PERF_FAST=1 快速模式' : ''}，超时 ${TIMEOUT_MS}ms）`);
console.log(`  临时运行目录: ${TMP_DIR}`);

const startedAt = Date.now();
const result = await new Promise((resolve) => {
  let outBuf = '';
  let errBuf = '';
  let settled = false;

  const finish = (payload, code) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve({
      payload,
      code,
      stderrTail: errBuf.slice(-2500),
      stdoutTail: outBuf.slice(-2000),
    });
  };

  const tryParseBuffer = (buf) => {
    const lines = buf.split(/\r?\n/);
    for (const line of lines) {
      const idx = line.indexOf(RESULT_PREFIX);
      if (idx < 0) continue;
      const raw = line.slice(idx + RESULT_PREFIX.length).trim();
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (e) { /* 半行 */ }
    }
    return null;
  };

  const timer = setTimeout(() => {
    finish({ ok: false, error: `perf-baseline timed out after ${TIMEOUT_MS}ms` }, 2);
  }, TIMEOUT_MS);

  try {
    child = spawn(electronBin, childArgs, {
      cwd: TMP_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
  } catch (err) {
    finish({ ok: false, error: 'spawn failed: ' + ((err && err.message) || String(err)) }, 2);
    return;
  }

  child.stdout.on('data', (d) => {
    outBuf += d.toString('utf8');
    if (outBuf.length > 1024 * 1024) outBuf = outBuf.slice(-512 * 1024);
    const p = tryParseBuffer(outBuf);
    if (p) finish(p, p.ok ? 0 : 2);
  });
  child.stderr.on('data', (d) => {
    errBuf += d.toString('utf8');
    if (errBuf.length > 1024 * 1024) errBuf = errBuf.slice(-512 * 1024);
  });
  child.on('error', (err) => {
    finish({ ok: false, error: 'electron spawn error: ' + ((err && err.message) || String(err)) }, 2);
  });
  child.on('exit', (code, signal) => {
    if (settled) return;
    if (fs.existsSync(RESULT_JSON_TMP)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(RESULT_JSON_TMP, 'utf8'));
        finish(parsed, parsed && parsed.ok ? 0 : 2);
        return;
      } catch (e) {}
    }
    const p = tryParseBuffer(outBuf);
    if (p) { finish(p, p.ok ? 0 : 2); return; }
    finish({ ok: false, error: `electron exited prematurely (code=${code}, signal=${signal})` }, code || 2);
  });
});

if (child && child.exitCode === null && child.signalCode === null) {
  try { child.kill('SIGTERM'); } catch (e) {}
  await new Promise((r) => {
    const t = setTimeout(() => { killChildTree(); r(); }, 2000);
    child.once('exit', () => { clearTimeout(t); r(); });
  });
}
cleanup();

if (result.payload && typeof result.payload === 'object') {
  result.payload.wallTimeMs = Date.now() - startedAt;
}
try {
  fs.mkdirSync(path.dirname(RESULT_FILE), { recursive: true });
  fs.writeFileSync(RESULT_FILE, JSON.stringify(result.payload, null, 2) + '\n', 'utf8');
} catch (err) {
  console.error('✗ 写入结果文件失败：' + ((err && err.message) || err));
}

console.log('\n== JIZURA 性能基线结果 JSON ==');
console.log(JSON.stringify(result.payload, null, 2));

if (result.payload && result.payload.ok) {
  const m = result.payload.metrics || {};
  const o = result.payload.optionalMetrics || {};
  console.log('\n== 性能基线摘要 ==');
  console.log(`  ① appReadyMs（启动到 plan 就绪）          : ${m.appReadyMs} ms (nav=${result.payload.navMs}ms, 协议=${result.payload.protocol}, GPU加速关闭=${result.payload.hardwareAccelerationDisabled})`);
  for (const key of Object.keys(m.replan || {})) {
    const r = m.replan[key];
    console.log(`  ② replan ${String(r.samples)} 次（目标 ${key.replace('lines', '')} 行，实际 ${r.lineCount} 行）: avg=${r.avgMs}ms  P50=${r.p50Ms}ms  P95=${r.p95Ms}ms  min=${r.minMs}ms  max=${r.maxMs}ms`);
  }
  const sub = m.subscribeModeSwitch || {};
  console.log(`  ③ 切 mode 订阅通知验证                     : folia+${sub.notificationsAfterSwitchToFolia} / 累计 zilux2=${sub.cumulativeAfterSwitchToZilux2} / native=${sub.cumulativeAfterSwitchBackToNative} / 退订后+${sub.notificationsAfterUnsubscribe} -> ${sub.passed ? 'PASS' : 'FAIL'}`);
  const tl = m.timelineSyncIpc || {};
  console.log(`  ④ 时间轴浮窗同步 IPC（${tl.durationMs}ms）         : 窗口数=${tl.browserWindowCountWhileOpen}  期间 jz:tl-state=${tl.tlStateIpcMessagesDuringPlayback} 条 (${tl.tlStateIpcPerSecond}/s)，关闭后新增=${tl.tlStateIpcAfterWindowClosed} 条`);
  console.log('  --- optional（不参与通过判定） ---');
  if (o.nativePlayback) console.log(`  [optional] nativePlayback FPS            : ${o.nativePlayback.fps ?? '-'} (P95 帧间隔 ${o.nativePlayback.frameDeltaP95Ms ?? '-'}ms)`);
  if (o.foliaBackgroundPushAfterSwitch) console.log(`  [optional] folia stats.sent               : 切回前 +${o.foliaBackgroundPushAfterSwitch.foliaSendsBeforeSwitch}，切回后 +${o.foliaBackgroundPushAfterSwitch.backgroundSendsAfterSwitch} (lastMsg=${o.foliaBackgroundPushAfterSwitch.lastMsg || '-'})`);
  console.log(`\n结果 JSON 已写入：${RESULT_FILE}`);
  console.log(`临时运行目录已清理：${!fs.existsSync(TMP_DIR)}（${TMP_DIR}）`);
  process.exitCode = 0;
} else {
  console.error('✗ 性能基线执行失败');
  if (result.stderrTail) console.error('  stderr tail:\n' + result.stderrTail);
  console.error(`临时运行目录已清理：${!fs.existsSync(TMP_DIR)}（${TMP_DIR}）`);
  process.exitCode = 2;
}
