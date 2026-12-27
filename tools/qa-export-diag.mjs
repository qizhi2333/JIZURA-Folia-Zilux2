#!/usr/bin/env node
/**
 * tools/qa-export-diag.mjs —— 导出根因回归 runner
 * ---------------------------------------------------------------------------
 * 跑 tools/qa-probe/export-diag.cjs，覆盖两条通路并断言：
 *
 *  场景 ① webcodecs_confirm（桌面/新机通路 + 「有音频名无音频」二次确认）
 *    · window.confirm **不再被调用**（原生弹窗在 Android WebView 下不可靠）
 *    · 出现**应用内**确认框，点确认后导出能继续并产出 MP4
 *    · 结果抽屉**真实可见**（挂载 ≠ 可见；用 getBoundingClientRect 断言落在视口内）
 *
 *  场景 ② device_mediarecorder（**真机通路**：无 WebCodecs + Capacitor 相册）
 *    · 导出**成功**（出现结果抽屉 / 产出非空 Blob / 或已写入相册）
 *    · **没有**任何 AbortController.abort 调用（若被意外中止，说明存在静默取消）
 *    · 结果抽屉**真实可见**
 *    · 录制结束不残留离屏画布
 *
 * 结果优先从文件读取（子进程在沙箱里只能用 SIGKILL 自终止，stdout 可能丢）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MAIN = resolve(__dirname, 'qa-probe', 'export-diag.cjs');
const OUT_DIR = resolve(__dirname, '.qa-out');
const RAW_FILE = resolve(OUT_DIR, 'qa-export-diag.raw.json');
const OUT_FILE = resolve(OUT_DIR, 'qa-export-diag.json');
const TIMEOUT_MS = Number(process.env.JZ_DIAG_TIMEOUT_MS || 300000);

const require = createRequire(import.meta.url);
let electronBin = null;
try { electronBin = require('electron'); } catch (e) { console.error('✗ 未找到 electron'); process.exit(1); }
if (typeof electronBin !== 'string' || !existsSync(electronBin)) { console.error('✗ electron 不存在'); process.exit(1); }

// 清掉上一轮结果，避免把旧结果误当成本轮
try { mkdirSync(OUT_DIR, { recursive: true }); if (existsSync(RAW_FILE)) writeFileSync(RAW_FILE, '', 'utf8'); } catch (e) { /* 忽略 */ }

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electronBin, [MAIN], { stdio: ['inherit', 'pipe', 'pipe'], env, windowsHide: true });

let outBuf = '';
child.stdout.on('data', (d) => { outBuf += d.toString('utf8'); });
child.stderr.on('data', (d) => {
  const s = d.toString('utf8');
  if (!/GPU process|gpu_data_manager|Security Warning|unsafe-eval|electronjs\.org|renderer_init|console-message/.test(s)) process.stderr.write(s);
});

let finished = false;
const timer = setTimeout(() => {
  if (finished) return;
  console.error(`\n⚠ 子进程 ${TIMEOUT_MS}ms 未退出，强制终止并尝试读取已落地结果…`);
  try { child.kill('SIGKILL'); } catch (e) { /* 忽略 */ }
  // 给 SIGKILL 一点时间
  setTimeout(() => finish('timeout'), 1500);
}, TIMEOUT_MS);

child.on('exit', () => { if (!finished) finish('exit'); });
child.on('error', (err) => { console.error('✗ 启动失败：' + err.message); process.exit(1); });

function readResult() {
  // ① 文件优先（SIGKILL 下 stdout 可能丢）
  try {
    if (existsSync(RAW_FILE)) {
      const txt = readFileSync(RAW_FILE, 'utf8').trim();
      if (txt) return JSON.parse(txt);
    }
  } catch (e) { /* 落到 stdout */ }
  // ② stdout 兜底
  const m = outBuf.match(/JZ_EXPORT_DIAG (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (m) { try { return JSON.parse(m[1]); } catch (e) { /* 忽略 */ } }
  return null;
}

function finish(reason) {
  if (finished) return;
  finished = true;
  clearTimeout(timer);

  const parsed = readResult();
  if (!parsed) {
    console.error(`✗ 未捕获结果（reason=${reason}）`);
    process.exit(2);
  }

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT_FILE, JSON.stringify(parsed, null, 1), 'utf8');

  const S = parsed.scenarios || {};
  const a = (S.webcodecs_confirm && S.webcodecs_confirm.result) || {};
  const b = (S.device_mediarecorder && S.device_mediarecorder.result) || {};
  const c = (S.spurious_abort && S.spurious_abort.result) || {};
  const d = (S.user_cancel && S.user_cancel.result) || {};
  const e = (S.force_stream_broken_picker && S.force_stream_broken_picker.result) || {};

  const checks = [
    /* 场景 ① */
    ['① 原生 confirm 未被调用', a.nativeConfirmCalls === 0, `nativeConfirmCalls=${a.nativeConfirmCalls}`],
    ['① 应用内确认框出现', a.inAppConfirmAppeared === true, `okLabel=${a.confirmOkLabel || ''}`],
    ['① 确认后产出 MP4', a.blobOk === true, a.captured ? `${a.captured.name} ${a.captured.size}B` : 'no blob'],
    ['① 无失败抽屉', a.sawFail !== true, a.failText || '(none)'],
    ['① 结果抽屉真实可见', a.sheetVisuallyVisible === true, JSON.stringify(a.sheet || null)],
    /* 场景 ②（真机通路） */
    ['② 通路为 mediarecorder', b.capPath === 'mediarecorder', `capPath=${b.capPath}`],
    ['② 导出成功（无失败抽屉）', b.sawFail !== true && b.stage === 'done', `stage=${b.stage} fail=${b.failText || ''}`],
    [
      '② 产出非空产物（Blob 或已入相册）',
      b.blobOk === true || (Array.isArray(b.galleryCalls) && b.galleryCalls.length > 0),
      b.blobOk ? `${b.captured.name} ${b.captured.size}B` : `gallery=${JSON.stringify(b.galleryCalls || [])}`,
    ],
    ['② 结果抽屉真实可见', b.sheetVisuallyVisible === true, JSON.stringify(b.sheet || null)],
    ['② 无意外 abort（无静默取消）', !(b.abortTraces || []).length, `${(b.abortTraces || []).length} 次 abort`],
    ['② 无残留离屏画布', b.leftoverCanvases === 0, `leftover=${b.leftoverCanvases}`],
    ['② 无常驻错误块', b.errorBox !== true, b.errorText || '(none)'],
    /* 场景 ③：非用户主动的中止 → 必须显式报错（不再静默消失） */
    ['③ 确实触发了中止（未产出）', c.sawDone !== true, `sawDone=${c.sawDone} frames=${c.recorderFrameCalls}`],
    ['③ 中止后**不再静默**', c.silent !== true, `silent=${c.silent} errorBox=${c.errorBox} failSheet=${c.sawFail}`],
    ['③ 常驻错误块出现', c.errorBox === true, c.errorText || '(none)'],
    ['③ 错误块含原始错误名 AbortError', /AbortError/.test(String(c.rawText || '') + String(c.errorText || '')), c.rawText || '(none)'],
    /* 场景 ④：用户主动取消 → 温和提示，不报错 */
    ['④ 用户取消出现提示（toast）', !!d.sawToast, `toast=${d.sawToast || '(none)'}`],
    ['④ 用户取消不弹错误块', d.errorBox !== true, d.errorText || '(none)'],
    ['④ 用户取消不弹失败抽屉', d.failSheet !== true, `failSheet=${d.failSheet}`],
    /* 场景 ⑤：★ 真机根因 —— showSaveFilePicker「存在但不可用」
       （1080p 误走流式 → 调用该 API 抛 AbortError → 导出在编码前崩） */
    [
      '⑤ 1080p 不再误走流式（编码能跑完）',
      e.pass_1080_encodes_ok === true,
      `done=${(e.at1080 || {}).sawDone} fail=${(e.at1080 || {}).sawFail} errBox=${(e.at1080 || {}).errorBox}`,
    ],
    [
      '⑤ 1440p 走了流式但该 API 抛 AbortError 仍能导出成功',
      e.pass_survives_broken_picker_at_1440 === true,
      `done=${(e.at1440 || {}).sawDone} fail=${(e.at1440 || {}).sawFail} errBox=${(e.at1440 || {}).errorBox} pickerCalls=${(e.at1440 || {}).pickerCalls}`,
    ],
  ];

  console.log('\n== 导出根因回归（确认框 + 真机 MediaRecorder 通路 + 抽屉可见性）==');
  if (parsed.error) console.log('  ✗ error: ' + parsed.error);
  let fail = 0;
  for (const [name, ok, detail] of checks) {
    if (!ok) fail++;
    console.log(`  ${ok ? '✓' : '✗'} ${name}  ${detail}`);
  }
  if ((a.abortTraces || []).length) {
    console.log(`  ⚠ 场景① abort 调用栈：`);
    a.abortTraces.slice(0, 3).forEach((s) => console.log('    - ' + String(s).slice(0, 300)));
  }
  if ((b.abortTraces || []).length) {
    console.log(`  ⚠ 场景② abort 调用栈：`);
    b.abortTraces.slice(0, 3).forEach((s) => console.log('    - ' + String(s).slice(0, 300)));
  }
  const ce = [...(a.consoleErrors || []), ...(b.consoleErrors || []), ...(parsed.consoleErrors || [])];
  if (ce.length) {
    console.log(`  ⚠ renderer console errors (${ce.length}):`);
    ce.slice(0, 6).forEach((e) => console.log('    - ' + String(e).slice(0, 200)));
  }
  console.log(`\n  ${fail === 0 ? 'IS_PASS: YES' : 'IS_PASS: NO'} — ${fail} 项失败`);
  console.log('  结果已写出：' + OUT_FILE);
  process.exit(fail === 0 ? 0 : 3);
}
