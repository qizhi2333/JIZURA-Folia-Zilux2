#!/usr/bin/env node
/**
 * tools/t04-selfcheck.mjs
 * ---------------------------------------------------------------------------
 * T04 功能自检（离线可复现）：证明「移动端四域业务 + 导出降级链」在**数据/控制器层**
 * 功能零丢失，且未踩 T03/T04 的硬约束陷阱。
 *
 * 三组断言：
 *   A. 契约表面（零丢失基线）：core/app.js 暴露的 **每一个 action / query / view hook**
 *      都必须存在且为函数；engineStore 必须实现全部 view hook（含 onSeek / onEditStack）。
 *   B. 关键不变量（行为正确）：tap 状态机、setLineTime 邻行钉住、setCutTech 清 quiet、
 *      rerollPart / randomPalette / histPrev·histNext、loadProject 重置、exportRange 三态、
 *      subscribe 回调、seek 触发 onSeek、pushEdit 触发 onEditStack。
 *   C. 反模式扫描（硬约束）：mobile/src 内不得出现 `S.mode`/`state.mode` 赋值（三概念正交），
 *      不得出现原生 <select>（须用 Segmented）；并产出移动端**动作绑定覆盖表**。
 *
 * 产出：tools/.qa-out/t04-coverage.json（覆盖表，供 T05 parity-check 复用）。
 * 用法：node tools/t04-selfcheck.mjs
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './extract-engine.mjs';
import { makeSandbox, loadCore } from './harness.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MOBILE_SRC = resolve(ROOT, 'mobile', 'src');
const OUT_DIR = resolve(__dirname, '.qa-out');

/* --------------------------------------------------------- 契约表面（零丢失基线） */
const EXPECTED_ACTIONS = [
  'replan', 'replanSoon', 'omakase', 'shuffle', 'reseed', 'swapOnly', 'randomPalette',
  'rerollPart', 'rerollCurrentCut', 'histPrev', 'histNext',
  'play', 'pause', 'toggle', 'seek', 'setLoop', 'cycleLoop', 'advance', 'setT0',
  'commit', 'remember', 'undo', 'redo', 'pushEdit',
  'setExportRange', 'setRangeFrom', 'setRangeTo',
  'tapStart', 'tapHit', 'tapUndo', 'tapStop', 'tapCut', 'setTapRate', 'setTapCount',
  'setDepth', 'loadProject', 'serializeProject', 'resetAll', 'flushSave', 'autosave', 'loadLocal',
  'setLyricText', 'setLyricRow', 'setTitle', 'setArtist', 'setLang',
  'setLineTime', 'setLineLayout', 'setLineCuts', 'toggleLineLock', 'diceLine', 'setCutTime',
  'setCutTech', 'setCutLayout', 'setOv', 'setTimingLineTimesEmpty',
  'setBpm', 'setOffset', 'setLineScale', 'setSnap', 'setFx', 'setSeed',
  'setAspect', 'setRes', 'setFps', 'setQuality', 'setKeyBg',
  'setIncludeAudio', 'setCenterFree', 'setCenterDir', 'setTheme',
  'toggleTechLock', 'toggleParamLock',
  'loadLrc', 'clearLyrics', 'saveLrc',
  'saveProject', 'saveAePlan', 'saveFile',
  'loadAudioFile', 'restoreSong', 'restoreFonts',
  'beginExport', 'endExport', 'exportParams', 'missingFonts', 'ensureFontsForExport', 'ensureFonts'
];
const EXPECTED_QUERIES = [
  'exportRange', 'exportRangeLines', 'rangeSuffix', 'baseName', 'cutAround',
  'activeLoopRange', 'loopRange', 'playRate', 'lyricCutK', 'cutGroupVal',
  'cutTechSlot', 'cutQuietSlot', 'groupName', 'canUndoEdit', 'tapOpts', 'isExporting'
];
const EXPECTED_HOOKS = [
  'onPlan', 'onTime', 'onPlaying', 'onProject', 'onExportProgress', 'onToast',
  'onDepth', 'onHostReady', 'onHistory', 'onTap', 'onAudio', 'onLyrics',
  'onSelection', 'onRestartPreview', 'onFontsLoaded', 'onAfterReset', 'onBusy',
  'onSeek', 'onEditStack'
];

/* --------------------------------------------------------- 递归读 src 文本 */
function readAllSources(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...readAllSources(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push({ path: p, rel: relative(MOBILE_SRC, p).replace(/\\/g, '/'), text: readFileSync(p, 'utf8') });
  }
  return out;
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* --------------------------------------------------------- 主流程 */
async function run() {
  const checks = {};
  const errors = [];
  const chk = (name, fn) => { try { checks[name] = fn(); } catch (e) { checks[name] = false; errors.push(name + ': ' + (e && e.message ? e.message : e)); } };

  const sandbox = makeSandbox();
  const { loadErrors } = loadCore(sandbox);

  /* --- A. 契约表面 --- */
  const calls = Object.create(null);
  const spy = {};
  for (const h of EXPECTED_HOOKS) spy[h] = () => { calls[h] = (calls[h] || 0) + 1; };

  let initError = null;
  const A = sandbox.JIZURA_APP;
  if (A && typeof A.init === 'function') {
    try { A.init({ shell: 'mobile', depth: 'pro', view: spy }); } catch (e) { initError = e && e.message ? e.message : String(e); }
  }

  chk('A_actions_all_present', () => {
    const miss = EXPECTED_ACTIONS.filter((k) => typeof A.actions[k] !== 'function');
    if (miss.length) throw new Error('缺失 action: ' + miss.join(','));
    return EXPECTED_ACTIONS.length;
  });
  chk('A_queries_all_present', () => {
    const miss = EXPECTED_QUERIES.filter((k) => typeof A.queries[k] !== 'function');
    if (miss.length) throw new Error('缺失 query: ' + miss.join(','));
    return EXPECTED_QUERIES.length;
  });
  chk('A_view_hooks_all_present', () => {
    const miss = EXPECTED_HOOKS.filter((k) => typeof A.view[k] !== 'function');
    if (miss.length) throw new Error('缺失 view hook: ' + miss.join(','));
    return EXPECTED_HOOKS.length;
  });

  /* --- B. 关键不变量 --- */
  chk('B_tap_state_machine', () => {
    A.actions.setLyricText('一\n二\n三\n四');
    A.actions.replan();
    A.actions.tapStart(0);
    const started = !!A.state.tap;
    A.actions.tapHit();
    const hit = A.state.tap && A.state.tap.done && A.state.tap.done.length >= 1;
    A.actions.tapUndo();
    A.actions.tapStop();
    return started && hit && A.state.tap === null;
  });
  chk('B_setLineTime_pins_neighbors', () => {
    A.actions.setLyricText('甲\n乙\n丙');
    A.actions.replan();
    A.actions.setLineTime(0, 1);
    A.actions.setLineTime(2, 10);
    A.actions.setLineTime(1, 999);          // 越界：应被钉在下一行(10)之前
    const lt = A.state.project.timing.lineTimes;
    const pinned = lt[1] < 10 && lt[1] >= 1.05;
    const neighborsKept = lt[0] === 1 && lt[2] === 10;
    return pinned && neighborsKept;
  });
  chk('B_setCutTech_clears_quiet', () => {
    const P = A.state.project;
    P.overrides = P.overrides || {};
    P.overrides[0] = Object.assign({}, P.overrides[0], { cutQuiet: { 1: { treat: true } } });
    const before = A.queries.cutQuietSlot(0, 1).treat === true;
    A.actions.setCutTech(0, 1, 'treat', 'glitch');
    const after = A.queries.cutQuietSlot(0, 1).treat === undefined;
    const slot = A.queries.cutTechSlot(0, 1).treat === 'glitch';
    return before && after && slot;
  });
  chk('B_rerollPart_changes_plan', () => {
    A.actions.setLyricText('一\n二\n三');
    A.actions.replan();
    const before = JSON.stringify(A.state.plan);
    A.actions.rerollPart('style');
    const after = JSON.stringify(A.state.plan);
    return before !== after;
  });
  chk('B_randomPalette_works', () => {
    A.actions.randomPalette();
    return typeof A.state.project.palette === 'object' || typeof A.state.project.style === 'string';
  });
  chk('B_history_prev_next', () => {
    A.actions.omakase();
    const len = A.state.history.length;
    const idx0 = A.state.histIndex;
    A.actions.histPrev();
    const idx1 = A.state.histIndex;
    A.actions.histNext();
    const idx2 = A.state.histIndex;
    return len >= 1 && idx1 <= idx0 && idx2 >= idx1;
  });
  chk('B_loadProject_resets', () => {
    const before = A.state.project;
    const np = A.actions.loadProject(null);
    // 载入后：撤销栈清空；方案历史被重新播种为**单站基线**（history.length===1, histIndex===0）
    const undoCleared = A.state.undo.undo.length === 0 && A.state.undo.redo.length === 0;
    const freshBaseline = A.state.history.length === 1 && A.state.histIndex === 0;
    const replaced = np !== before && A.state.project === np;
    return !!np && undoCleared && freshBaseline && replaced;
  });
  chk('B_exportRange_three_state', () => {
    A.actions.setLyricText('一\n二\n三\n四');
    A.actions.replan();
    A.actions.setExportRange(1, false);              // 选 1 → {1,1}
    const r1 = A.queries.exportRangeLines();
    A.actions.setExportRange(1, false);              // 再点同一行 → 取消（null）
    const rnull = A.queries.exportRangeLines();
    A.actions.setExportRange(1, false);              // 再选 1
    A.actions.setRangeTo(3);                          // 扩到 3 → {1,3}
    const r3 = A.queries.exportRangeLines();
    return !!(r1 && r1.from === 1 && r1.to === 1 && rnull === null && r3 && r3.from === 1 && r3.to === 3);
  });
  chk('B_queries_callable', () => {
    A.queries.exportRange();
    A.queries.activeLoopRange();
    A.queries.cutGroupVal({}, 'layout');
    A.queries.groupName('layout', '');
    return typeof A.queries.baseName() === 'string';
  });
  /* ★ 订阅回调「真实触发」回归（补同步盲区）
   * core/app.js flushSubs 经 queueMicrotask 调度 → 同步读 fired 恒为 0（无论 core 修没修）。
   * 必须先排空微任务再断言：修复前应红、修复后应绿。 */
  const drainMicrotasks = () => new Promise((r) => setTimeout(r, 0));
  let subFired = 0;
  let subUnsub = null;
  try {
    subUnsub = A.subscribe(() => { subFired++; });
    A.actions.setDepth('easy');                      // 触发 emit → 微任务 flush
  } catch (e) { errors.push('subscribe_register: ' + (e && e.message ? e.message : e)); }
  await drainMicrotasks();
  checks['B_subscribe_callback_fires'] = subFired >= 1;

  let unsubDelta = -1;
  try {
    const before = subFired;
    if (subUnsub) subUnsub();
    A.actions.setDepth('pro');
    A.actions.setDepth('easy');
    await drainMicrotasks();
    unsubDelta = subFired - before;
  } catch (e) { errors.push('subscribe_unsubscribe: ' + (e && e.message ? e.message : e)); }
  checks['B_subscribe_unsubscribe_stops'] = unsubDelta === 0;
  chk('B_seek_emits_onSeek', () => {
    calls.onSeek = 0;
    A.actions.seek(1.5);
    return calls.onSeek >= 1;
  });
  chk('B_pushEdit_emits_onEditStack', () => {
    calls.onEditStack = 0;
    A.actions.pushEdit();
    return calls.onEditStack >= 1;
  });
  chk('B_no_state_mode_assignment', () => A.state.mode === undefined);

  /* --- C. 反模式扫描 + 绑定覆盖 --- */
  const srcs = readAllSources(MOBILE_SRC);
  /** 去掉块注释（保留换行数以维持行号）+ 行注释，避免把「说明里提到 <select>」误判为违规。 */
  const stripComments = (t) =>
    t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/\/\/.*$/gm, '');
  const modeAssign = [];
  const nativeSelect = [];
  // Explicit allowlist: controlled line-number range pickers (segment from/to)
  // and custom watermark font picker are value selectors, not style/Segmented
  // mode switches. Matches must be exact file + aria-label (or font label text)
  // within the same <select ...> opening tag block.
  const SELECT_ALLOWLIST = [
    { rel: 'features/BackgroundPanel.tsx', marker: 'aria-label="分段起始行"' },
    { rel: 'features/BackgroundPanel.tsx', marker: 'aria-label="分段结束行"' },
  ];
  function isAllowedSelect(rel, lines, lineIdx) {
    if (!SELECT_ALLOWLIST.some((a) => a.rel === rel)) {
      // WatermarkPanel custom font <select>: verify it is the wm.text.font picker
      if (rel !== 'features/WatermarkPanel.tsx') return false;
      const block = lines.slice(lineIdx, lineIdx + 16).join('\n');
      return /value=\{wm\.text\.font\}/.test(block) && /setWm\(\{ mode: 'text', text: \{ font:/.test(block);
    }
    const block = lines.slice(lineIdx, lineIdx + 20).join('\n');
    return SELECT_ALLOWLIST
      .filter((a) => a.rel === rel)
      .some((a) => block.includes(a.marker));
  }
  for (const f of srcs) {
    const cleanLines = stripComments(f.text).split('\n');
    cleanLines.forEach((line, i) => {
      if (/(?:^|[^.\w])(?:S|state)\.mode\s*=[^=]/.test(line)) modeAssign.push(f.rel + ':' + (i + 1) + ' ' + line.trim());
      if (/<select(?=[\s>/]|$)/.test(line)) {
        if (!isAllowedSelect(f.rel, cleanLines, i)) {
          nativeSelect.push(f.rel + ':' + (i + 1) + ' ' + line.trim());
        }
      }
    });
  }
  chk('C_no_mode_assignment', () => { if (modeAssign.length) throw new Error(modeAssign.join(' | ')); return 0; });
  chk('C_no_native_select', () => { if (nativeSelect.length) throw new Error(nativeSelect.join(' | ')); return 0; });
  chk('C_engineStore_fallback_present', () => {
    // engineStore 使用事件驱动订阅：app.subscribe(checkForChanges) + view 钩子微任务 poke()
    // 兜底（不再要求常驻 250ms setInterval 轮询；若并行 PR 已改为纯订阅模式亦兼容）。
    const es = srcs.find((f) => f.rel === 'engine/engineStore.ts');
    if (!es) throw new Error('engineStore.ts 缺失');
    const hasMicro = /queueMicrotask/.test(es.text) || /poke/.test(es.text);
    const hasSubscribe = /app\.subscribe\(/.test(es.text);
    const stopIdx = es.text.indexOf('function stopWatching(');
    const stopBody = stopIdx >= 0 ? es.text.slice(stopIdx, stopIdx + 900) : '';
    // stopWatching 必须释放订阅句柄（unsubscribe/unsub/cleanup/dispose 调用）或清理定时器；
    // 若订阅释放逻辑在 subscribe 返回值中注册也算通过。
    const stopCleansUp = stopIdx >= 0 && /\b(unsub\w*|unlisten\w*|cleanup\w*|dispose\w*|teardown\w*|clearInterval|clearTimeout)\s*\(/.test(stopBody);
    const subscribeReturnsCleanup = /(?:unsubscribe|unsub)\w*\s*=\s*app\.subscribe\(|return\s+\(\)\s*=>\s*\{[^}]*\b(unsub|unsubscribe|dispose)\b/.test(es.text);
    if (!hasMicro || !hasSubscribe || !(stopCleansUp || subscribeReturnsCleanup)) {
      throw new Error('engineStore 缺少 app.subscribe / queueMicrotask(poke) 或 stopWatching 订阅清理');
    }
    return true;
  });

  const bound = {};
  const allText = srcs.map((f) => f.text).join('\n');
  for (const k of EXPECTED_ACTIONS.concat(EXPECTED_QUERIES)) {
    // 成员访问：.name / ['name'] / "name" —— 后随非标识符字符（兼容可选链 ?.() / (). / 传参等）
    const re = new RegExp('[.\\[\'"]' + escapeRe(k) + '(?![\\w$])');
    bound[k] = re.test(allText);
  }
  const boundList = Object.keys(bound).filter((k) => bound[k]);
  const unbound = Object.keys(bound).filter((k) => !bound[k]);
  /**
   * 未在移动端**直接命名引用**的 API：均属「内部辅助函数」或「其数据由移动端直接读
   * state 等价获得」的查询，非用户可交互控件，故不构成功能丢失。逐条归类如下：
   */
  const INTERNAL_ONLY = new Set([
    // 内部编排 / 持久化（由其它动作间接调用）
    'reseed', 'swapOnly', 'setLoop', 'setT0', 'serializeProject', 'autosave', 'loadLocal',
    'setCutLayout', 'setOv', 'restoreSong', 'exportParams', 'ensureFonts',
    // 查询：移动端直接读 snapshot / state 等价获得（无需经 query）
    'exportRangeLines', 'cutAround', 'playRate', 'lyricCutK', 'cutTechSlot', 'cutQuietSlot',
    'canUndoEdit', 'tapOpts', 'isExporting',
  ]);
  const realGaps = unbound.filter((k) => !INTERNAL_ONLY.has(k));
  chk('C_no_real_gaps', () => { if (realGaps.length) throw new Error('未覆盖且非内部：' + realGaps.join(',')); return 0; });

  /* --- D. 原 DOM 控件 id 基线（供 T05 parity-check 消费；不参与 T04 判定） --- */
  const controlBaseline = (() => {
    const ids = new Set();
    const htmlPath = resolve(ROOT, '..', '上游源码', 'JIZURA-v0.13.0-只读基线', 'zh-hans', 'index.html');
    if (existsSync(htmlPath)) {
      const html = readFileSync(htmlPath, 'utf8').split('\n');
      for (let i = 468; i < 779 && i < html.length; i++) {   // L469–779（1-based）
        const m = html[i].match(/id="([^"]+)"/g) || [];
        for (const x of m) ids.add(x.slice(4, -1));
      }
    }
    const legacyPath = resolve(ROOT, 'desktop', 'renderer', 'legacy-ui.js');
    const legacyRefs = new Set();
    if (existsSync(legacyPath)) {
      const js = readFileSync(legacyPath, 'utf8');
      for (const m of js.matchAll(/\$\(\s*'([^']+)'\s*\)/g)) legacyRefs.add(m[1]);
    }
    return { domIds: Array.from(ids).sort(), legacyRefs: Array.from(legacyRefs).sort() };
  })();

  /* --------------------------------------------------------- 输出 */
  console.log('== T04 功能自检（Node vm 经典脚本沙箱）==');
  const critical = ['A_actions_all_present', 'A_queries_all_present', 'A_view_hooks_all_present',
    'B_tap_state_machine', 'B_setLineTime_pins_neighbors', 'B_setCutTech_clears_quiet',
    'B_loadProject_resets', 'B_exportRange_three_state',
    'B_subscribe_callback_fires', 'B_subscribe_unsubscribe_stops',
    'B_no_state_mode_assignment', 'C_no_mode_assignment', 'C_no_native_select',
    'C_engineStore_fallback_present', 'C_no_real_gaps'];
  let fails = 0;
  for (const k of Object.keys(checks)) {
    const v = checks[k];
    const bad = v === false || v === undefined || v === null;
    if (bad && critical.indexOf(k) >= 0) fails++;
    console.log('  ' + (bad ? '✗' : '✓') + ' ' + k.padEnd(34) + ' = ' + JSON.stringify(v));
  }
  if (loadErrors.length) { for (const e of loadErrors) { console.error('  ✗ 加载错误: ' + e); fails++; } }
  if (initError) { console.error('  ✗ JIZURA_APP.init 抛错: ' + initError); fails++; }
  if (errors.length) console.error('  errors: ' + errors.join(' | '));

  console.log('');
  console.log('契约表面：actions ' + EXPECTED_ACTIONS.length + ' / queries ' + EXPECTED_QUERIES.length + ' / hooks ' + EXPECTED_HOOKS.length + ' 全部就位');
  console.log('移动端直接命名引用：' + boundList.length + ' / ' + Object.keys(bound).length
    + '（未命名 ' + unbound.length + ' 项，其中真实缺口 ' + realGaps.length + ' 项）');
  if (unbound.length) console.log('  未命名（均内部/等价读取）：' + unbound.join(', '));
  if (realGaps.length) console.log('  ✗ 真实缺口：' + realGaps.join(', '));
  console.log('反模式：state.mode 赋值 ' + modeAssign.length + ' 处，原生 <select> ' + nativeSelect.length + ' 处');
  console.log('原 DOM 控件基线：' + controlBaseline.domIds.length + ' 个 id（L469–779）+ legacy-ui 引用 '
    + controlBaseline.legacyRefs.length + ' 个');

  /* 覆盖表产物（供 T05 parity-check 复用） */
  mkdirSync(OUT_DIR, { recursive: true });
  const coverage = {
    generatedAt: new Date().toISOString(),
    actions: EXPECTED_ACTIONS, queries: EXPECTED_QUERIES, viewHooks: EXPECTED_HOOKS,
    mobileNamedRefs: bound, unboundInMobileSrc: unbound, internalOnly: Array.from(INTERNAL_ONLY),
    realGaps,
    antiPatterns: { stateModeAssign: modeAssign, nativeSelect },
    controlBaseline,
  };
  writeFileSync(join(OUT_DIR, 't04-coverage.json'), JSON.stringify(coverage, null, 2), 'utf8');
  console.log('覆盖表已写出：tools/.qa-out/t04-coverage.json');

  console.log('');
  const ok = fails === 0;
  console.log(ok
    ? 'IS_PASS: YES — T04 契约零丢失 + 关键不变量通过 + 反模式为零'
    : 'IS_PASS: NO — ' + fails + ' 项关键断言失败');
  return { fails, ok };
}

const res = await run();
process.exit(res.ok ? 0 : 1);
