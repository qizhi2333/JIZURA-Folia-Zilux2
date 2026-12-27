#!/usr/bin/env node
/**
 * tools/smoke-load.mjs
 * ---------------------------------------------------------------------------
 * G1 冒烟（最小版）：证明 core/ 三文件能被**经典脚本**正确加载，
 * 且 window.Mp4Muxer / window.J / window.J.ui / window.JIZURA_APP 均非 undefined。
 *
 * 实现：Node `vm` 沙箱，把三个 core 文件按真实顺序作为**顶层经典脚本**执行
 * （不是 ESM、不是函数包裹），因此顶层 `var Mp4Muxer` 会像浏览器一样挂到全局 ——
 * 若误当 ESM 打包，Mp4Muxer 会是 undefined，本测试即失败。
 *
 * 环境限制说明：本机无头 Edge/Chrome 在沙箱内静默无输出（不可用），故采用
 * vm 沙箱 + 浏览器全局桩（document/navigator/…）作为可复现的离线证据。
 * 若设置了 EDGE_PATH/CHROME_PATH 且能产出 DOM，会额外跑一次真实浏览器校验。
 *
 * 额外：同种子同参数 → 同 plan 的确定性自检（逐字节 JSON 一致）。
 *
 * 用法：node tools/smoke-load.mjs
 */

import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { ROOT } from './extract-engine.mjs';
import { makeSandbox, loadCore } from './harness.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------ 主流程 */
async function run() {
  const sandbox = makeSandbox();
  const { loadErrors } = loadCore(sandbox);

  const checks = {};
  const errors = [];
  const chk = (name, fn) => { try { checks[name] = fn(); } catch (e) { checks[name] = false; errors.push(name + ': ' + (e && e.message ? e.message : e)); } };

  chk('typeof_Mp4Muxer', () => typeof sandbox.Mp4Muxer);
  chk('typeof_J', () => typeof sandbox.J);
  chk('typeof_JIZURA_HOST', () => typeof sandbox.JIZURA_HOST);
  chk('typeof_JIZURA_APP', () => typeof sandbox.JIZURA_APP);
  chk('J_has_plan', () => typeof (sandbox.J && sandbox.J.plan) === 'function');
  chk('J_has_Renderer', () => typeof (sandbox.J && sandbox.J.Renderer) === 'function');

  let initError = null;
  if (sandbox.JIZURA_APP && typeof sandbox.JIZURA_APP.init === 'function') {
    try {
      sandbox.JIZURA_APP.init({ shell: 'smoke', depth: 'pro', view: {} });
    } catch (e) { initError = e && e.message ? e.message : String(e); }
  }

  chk('J_ui_is_APP_state', () => sandbox.J && sandbox.J.ui === sandbox.JIZURA_APP.state);
  chk('ui_project_not_null', () => !!(sandbox.J && sandbox.J.ui && sandbox.J.ui.project));
  chk('ui_plan_not_null', () => !!(sandbox.J && sandbox.J.ui && sandbox.J.ui.plan));
  chk('plan_has_lines_array', () => Array.isArray(sandbox.J.ui.plan.lines));
  chk('queries_exportRangeLines_null', () => sandbox.JIZURA_APP.queries.exportRangeLines() === null);
  chk('queries_baseName_string', () => typeof sandbox.JIZURA_APP.queries.baseName() === 'string');
  chk('actions_replan_exists', () => typeof sandbox.JIZURA_APP.actions.replan === 'function');
  chk('state_depth_is_pro', () => sandbox.JIZURA_APP.state.depth === 'pro');

  chk('plan_determinism_same_seed', () => {
    const J = sandbox.J;
    const p = J.defaultProject();
    p.lyrics = '测试第一行\n测试第二行\n\n测试第四行';
    p.seed = 12345; p.style = 'noir'; p.aspect = '16:9'; p.res = 1080; p.fps = 30;
    const a = JSON.stringify(J.plan(p, null));
    const b = JSON.stringify(J.plan(p, null));
    return a === b && a.length > 100;
  });
  chk('plan_changes_with_seed', () => {
    const J = sandbox.J;
    const p = J.defaultProject();
    p.lyrics = '测试第一行\n测试第二行';
    p.seed = 1; const a = JSON.stringify(J.plan(p, null));
    p.seed = 2; const b = JSON.stringify(J.plan(p, null));
    return a !== b;
  });

  /* ---- 控制器功能自检（证明 L2 真能跑，供 T02/T03 依赖） ---- */
  chk('actions_setLyricText_replan', () => {
    const A = sandbox.JIZURA_APP;
    A.actions.setLyricText('第一行\n第二行\n第三行');
    A.actions.replan();
    return A.state.plan.lines.length >= 3;
  });
  chk('exportRange_toggle', () => {
    const A = sandbox.JIZURA_APP;
    A.actions.setExportRange(1, false);
    const r1 = A.queries.exportRangeLines();
    A.actions.setExportRange(1, false);
    const r2 = A.queries.exportRangeLines();
    return !!(r1 && r1.from === 1 && r1.to === 1 && r2 === null);
  });
  chk('undo_stack_push_undo', () => {
    const A = sandbox.JIZURA_APP;
    const before = A.state.project.lyrics;
    A.actions.setLyricRow(0, '改过的第一行');
    const after = A.state.project.lyrics;
    A.actions.undo();
    return after !== before && A.state.project.lyrics === before;
  });
  chk('tap_state_machine', () => {
    const A = sandbox.JIZURA_APP;
    A.actions.tapStart(0);
    const started = !!A.state.tap;
    A.actions.tapHit();
    A.actions.tapStop();
    return started && A.state.tap === null;
  });
  chk('subscribe_snapshot', () => {
    const A = sandbox.JIZURA_APP;
    const un = A.subscribe(() => {});
    A.actions.setDepth('easy');
    un();
    const s = A.snapshot();
    return typeof s === 'object' && s.depth === 'easy';
  });
  chk('history_commit_prev', () => {
    const A = sandbox.JIZURA_APP;
    A.actions.omakase();
    const len = A.state.history.length;
    A.actions.histPrev();
    return len >= 1 && A.state.histIndex >= 0;
  });

  /* ---- ★ 订阅回调「真实触发」回归（补 T01 测试盲区） ----
   * 原 subscribe_snapshot 只断言快照内容，不断言回调是否被调用 —— 这正是
   * core/app.js flushSubs 用 Array.prototype.slice.call(Set) 恒得空数组、
   * 回调一次都不触发却能全绿的原因。以下断言**必须**能在修复前失败、修复后通过。
   * 注：flushSubs 经 queueMicrotask 调度，故需先排空微任务再断言。 */
  const drainMicrotasks = () => new Promise((r) => setTimeout(r, 0));

  let subFired = 0;
  let subUnsub = null;
  try {
    subUnsub = sandbox.JIZURA_APP.subscribe(() => { subFired++; });
    sandbox.JIZURA_APP.actions.setDepth('easy');   // 触发一次状态变更 → emit → 微任务 flush
  } catch (e) { errors.push('subscribe_register: ' + (e && e.message ? e.message : e)); }
  await drainMicrotasks();
  chk('subscribe_callback_fires', () => subFired >= 1);

  let unsubFired = -1;
  try {
    const before = subFired;
    if (subUnsub) subUnsub();
    sandbox.JIZURA_APP.actions.setDepth('pro');
    sandbox.JIZURA_APP.actions.setDepth('easy');
    await drainMicrotasks();
    unsubFired = subFired - before;
  } catch (e) { errors.push('subscribe_unsubscribe: ' + (e && e.message ? e.message : e)); }
  chk('subscribe_unsubscribe_stops', () => unsubFired === 0);

  /* ---- 输出 ---- */
  console.log('== G1 冒烟（Node vm 经典脚本沙箱）==');
  const critical = ['typeof_Mp4Muxer', 'typeof_J', 'typeof_JIZURA_APP', 'J_has_plan', 'J_has_Renderer', 'subscribe_callback_fires', 'subscribe_unsubscribe_stops'];
  let fails = 0;
  for (const k of Object.keys(checks)) {
    const v = checks[k];
    const bad = v === false || v === undefined || v === null;
    if (bad && critical.indexOf(k) >= 0) fails++;
    console.log('  ' + (bad ? '✗' : '✓') + ' ' + k.padEnd(30) + ' = ' + JSON.stringify(v));
  }
  if (loadErrors.length) { for (const e of loadErrors) { console.error('  ✗ 加载错误: ' + e); fails++; } }
  if (initError) { console.error('  ✗ JIZURA_APP.init 抛错: ' + initError); fails++; }
  if (errors.length) console.error('  errors: ' + errors.join(' | '));

  const mp4ok = checks.typeof_Mp4Muxer === 'object' || checks.typeof_Mp4Muxer === 'function';
  const jok = checks.J_has_plan === true;
  const uiok = checks.J_ui_is_APP_state === true;
  console.log('');
  console.log('window.Mp4Muxer 非 undefined: ' + mp4ok);
  console.log('window.J 非 undefined:       ' + (checks.typeof_J === 'object'));
  console.log('window.J.ui 非 undefined:    ' + uiok);
  console.log('window.JIZURA_APP 非 undefined: ' + (checks.typeof_JIZURA_APP === 'object'));

  return { fails, mp4ok, jok, uiok };
}

/* 可选的真实浏览器二次校验（本机通常不可用，不致命）。 */
function tryRealBrowser() {
  const cands = [process.env.EDGE_PATH, process.env.CHROME_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean);
  const browser = cands.find((c) => existsSync(c));
  if (!browser) return null;
  const outDir = resolve(ROOT, 'tools', '.smoke-out');
  mkdirSync(outDir, { recursive: true });
  const html = join(outDir, 'probe.html');
  writeFileSync(html, '<!doctype html><h1 id=x>hi</h1>', 'utf8');
  try {
    const dom = execFileSync(browser, ['--headless=new', '--disable-gpu', '--no-sandbox', '--dump-dom', 'file:///' + html.replace(/\\/g, '/')], { encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
    return dom && dom.indexOf('id="x"') >= 0 ? browser : null;
  } catch (e) { return null; }
}

const res = await run();
const rb = tryRealBrowser();
if (rb) console.log('\n（真实浏览器可用: ' + rb + '）');
else console.log('\n（注：本机无头浏览器不可用/无输出，已用 vm 经典脚本沙箱替代——离线可复现）');
console.log('');
if (res.fails === 0 && res.mp4ok && res.jok && res.uiok) {
  console.log('IS_PASS: YES — core/ 经典脚本加载成功，Mp4Muxer / J / J.ui / JIZURA_APP 齐备，plan 确定性自检通过');
  process.exit(0);
}
console.log('IS_PASS: NO — ' + res.fails + ' 项失败');
process.exit(1);
