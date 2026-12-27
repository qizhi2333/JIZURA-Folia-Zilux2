#!/usr/bin/env node
/**
 * tools/qa-random-dedup.mjs
 * ---------------------------------------------------------------------------
 * 量化「随机生成」的重复度 —— 用数字证明改动前后是否变好，而不是主观判断。
 *
 * 两条被测路径：
 *   A. baseline  —— 直接调引擎 `J.omakase(project, rnd)` 并写回（= 改动前
 *                   core/app.js 的行为：抽一次、无避让）。使用确定性 PRNG 注入，
 *                   因此**同种子同结果**，可复现。
 *   B. current   —— 走真实生产路径 `JIZURA_APP.actions.omakase()`（改动后
 *                   core/app.js 内的「避让重抽」逻辑在此生效）。把沙箱的
 *                   Math.random 换成同一个确定性 PRNG，保证可复现。
 *
 * 每次随机生成后统计 5 个「外观维度」的指纹：
 *   style      风格
 *   mood       氛围
 *   styleMood  风格×氛围
 *   look       风格×氛围×配色            （最接近「看起来像不像同一支片子」）
 *   layout     编排里出现最多的前 4 个布局（排过序，顺序无关）
 *
 * 输出：唯一值数、最热占比、窗口重复率（最近 W 次内撞车比例）。
 *
 * 用法：
 *   node tools/qa-random-dedup.mjs                # 默认 N=200，跑 A/B 对比
 *   node tools/qa-random-dedup.mjs --n 400
 *   node tools/qa-random-dedup.mjs --extra        # 打开「新增特效」开关后测
 *   node tools/qa-random-dedup.mjs --only A       # 只跑 baseline
 */

import { makeSandbox, loadCore } from './harness.mjs';
import vm from 'node:vm';

/* ------------------------------ 参数解析 ------------------------------ */
const argv = process.argv.slice(2);
const argOf = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const N = Math.max(1, parseInt(argOf('n', '200'), 10) || 200);
const EXTRA = argv.includes('--extra');           // 打开「新增特效」（追加分）开关
const ONLY = argOf('only', '').toUpperCase();     // 'A' | 'B' | ''
const SEED = 20261005;                            // 确定性 PRNG 种子（可复现）
const WINDOW = 5;                                 // 窗口重复率：最近 W 次内是否撞车

/* ------------------------------ 确定性 PRNG ------------------------------ */
/** mulberry32 —— 32 位状态、均匀分布、纯函数式推进，无平台依赖。 */
function mulberry32(a) {
  let s = a >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------ 指纹 ------------------------------ */
/** 从 (project, plan) 提取一次随机结果的外观指纹。 */
function fingerprint(J, p, plan) {
  const cuts = (plan && plan.cuts) || [];
  const hist = {};
  for (const c of cuts) { const k = c.layout || '?'; hist[k] = (hist[k] || 0) + 1; }
  const top = Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 4).map((e) => e[0]).sort().join('+');
  const accentOn = !!(p.colors && p.colors.accentOn);
  const pal = accentOn ? [p.colors.accent, p.colors.ghostA, p.colors.ghostB].join(',') : '@' + p.style;
  const mood = p.mood || '(none)';
  return {
    style: p.style,
    mood,
    pal,
    layout: top,
    keySM: p.style + '|' + mood,
    keyLook: p.style + '|' + mood + '|' + pal,
  };
}

/* ------------------------------ 统计 ------------------------------ */
/** 对一组指纹序列算重复度指标。 */
function stats(rows, keyName) {
  const counts = new Map();
  for (const r of rows) counts.set(r[keyName], (counts.get(r[keyName]) || 0) + 1);
  let top = '', topN = 0;
  for (const [k, v] of counts) if (v > topN) { topN = v; top = k; }
  // 窗口重复率：第 i 次的结果是否出现在前 WINDOW 次里
  let hits = 0;
  for (let i = 0; i < rows.length; i++) {
    for (let j = Math.max(0, i - WINDOW); j < i; j++) {
      if (rows[j][keyName] === rows[i][keyName]) { hits++; break; }
    }
  }
  return {
    unique: counts.size,
    topShare: rows.length ? topN / rows.length : 0,
    topKey: top,
    topN,
    winRepeat: rows.length ? hits / rows.length : 0,
  };
}

function report(rows) {
  const dims = [
    ['style', '风格'],
    ['mood', '氛围'],
    ['keySM', '风格×氛围'],
    ['keyLook', '风格×氛围×配色'],
    ['layout', '布局组合(前4)'],
  ];
  const lines = [];
  lines.push('    维度'.padEnd(26) + '唯一值'.padStart(8) + '最热占比'.padStart(10) + '窗口重复率'.padStart(12));
  for (const [k, label] of dims) {
    const s = stats(rows, k);
    lines.push(('    ' + label).padEnd(26)
      + String(s.unique).padStart(8)
      + (s.topShare * 100).toFixed(1).padStart(9) + '%'
      + (s.winRepeat * 100).toFixed(1).padStart(11) + '%');
  }
  return lines.join('\n');
}

/* ------------------------------ 运行 A：baseline ------------------------------ */
function runBaseline() {
  const sandbox = makeSandbox();
  const { loadErrors } = loadCore(sandbox);
  if (loadErrors.length) throw new Error('load: ' + loadErrors.join(' | '));
  const J = sandbox.J;
  const p = J.defaultProject();
  if (EXTRA) p.extra = true;
  const rnd = mulberry32(SEED);
  const rows = [];
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const r = J.omakase(p, rnd);
    Object.assign(p, r);
    const plan = J.plan(p, null);
    rows.push(fingerprint(J, p, plan));
  }
  return { rows, ms: Date.now() - t0 };
}

/* ------------------------------ 运行 B：真实控制器 ------------------------------ */
function runCurrent() {
  const sandbox = makeSandbox();
  const { loadErrors, context } = loadCore(sandbox);
  if (loadErrors.length) throw new Error('load: ' + loadErrors.join(' | '));
  const J = sandbox.J;
  const A = sandbox.JIZURA_APP;
  A.init({ shell: 'qa', depth: 'pro', view: {} });
  if (EXTRA) A.state.project.extra = true;
  // 把沙箱内的 Math.random 换成确定性 PRNG —— 控制器里的随机全部可复现。
  const rnd = mulberry32(SEED);
  sandbox.__qaRnd = rnd;
  vm.runInContext('Math.random = globalThis.__qaRnd;', context);   // 引擎/控制器都用全局 Math
  const rows = [];
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    A.actions.omakase();
    rows.push(fingerprint(J, A.state.project, A.state.plan));
  }
  const ms = Date.now() - t0;
  return { rows, ms };
}

/* ------------------------------ 确定性自检 ------------------------------ */
/** 同种子（同 rnd 流）跑两遍，指纹序列必须逐字节一致。 */
function checkDeterminism() {
  const a = runCurrent().rows;
  const b = runCurrent().rows;
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  return { ok: sa === sb, len: a.length };
}

/**
 * 关键不变量：避让重抽只改变「抽到哪一组」，不改变 plan 的确定性。
 * 随机生成若干次后，对每个落定的 project 重算两次 plan，必须逐字节一致。
 */
function checkPlanDeterminism() {
  const sandbox = makeSandbox();
  const { loadErrors, context } = loadCore(sandbox);
  if (loadErrors.length) throw new Error('load: ' + loadErrors.join(' | '));
  const J = sandbox.J;
  const A = sandbox.JIZURA_APP;
  A.init({ shell: 'qa', depth: 'pro', view: {} });
  const rnd = mulberry32(SEED + 7);
  sandbox.__qaRnd2 = rnd;
  vm.runInContext('Math.random = globalThis.__qaRnd2;', context);
  let ok = true, checked = 0;
  for (let i = 0; i < 25; i++) {
    A.actions.omakase();
    const p = A.state.project;
    const a = JSON.stringify(J.plan(p, null));
    const b = JSON.stringify(J.plan(p, null));
    if (a !== b || a.length <= 100) ok = false;
    checked++;
  }
  return { ok, checked };
}

/* ------------------------------ 主流程 ------------------------------ */
function main() {
  console.log('== qa-random-dedup ==');
  console.log(`N=${N}  种子=${SEED}  窗口W=${WINDOW}  extra=${EXTRA}`);
  console.log('');

  const results = {};
  if (ONLY !== 'B') {
    const base = runBaseline();
    results.A = base.rows;
    console.log('[A] baseline —— 改动前（引擎 omakase 直调，无避让）');
    console.log(report(results.A));
    console.log(`    用时 ${base.ms} ms / ${N} 次（${(base.ms / N).toFixed(2)} ms/次）`);
    console.log('');
  }
  if (ONLY !== 'A') {
    const cur = runCurrent();
    results.B = cur.rows;
    console.log('[B] current —— 改动后（core/app.js 控制器避让重抽）');
    console.log(report(results.B));
    console.log(`    用时 ${cur.ms} ms / ${N} 次（含避让重抽；${(cur.ms / N).toFixed(2)} ms/次）`);
    console.log('');
  }

  if (results.A && results.B) {
    console.log('== 对比（唯一值越多越好 / 最热占比·窗口重复率越低越好）==');
    const dims = [
      ['style', '风格'], ['mood', '氛围'], ['keySM', '风格×氛围'],
      ['keyLook', '风格×氛围×配色'], ['layout', '布局组合(前4)'],
    ];
    for (const [k, label] of dims) {
      const a = stats(results.A, k), b = stats(results.B, k);
      const du = b.unique - a.unique;
      console.log('  ' + label.padEnd(22)
        + `唯一值 ${String(a.unique).padStart(3)} → ${String(b.unique).padStart(3)} (${du >= 0 ? '+' : ''}${du})`
        + `   最热 ${(a.topShare * 100).toFixed(1)}% → ${(b.topShare * 100).toFixed(1)}%`
        + `   窗口重复 ${(a.winRepeat * 100).toFixed(1)}% → ${(b.winRepeat * 100).toFixed(1)}%`);
    }
    console.log('');
  }

  // 确定性自检：同 rnd 流跑两遍必须完全一致（证明避让逻辑可复现、不引入隐藏随机）
  const det = checkDeterminism();
  const pd = checkPlanDeterminism();
  console.log('== 确定性自检 ==');
  console.log('  同种子（同 rnd 流）两次运行指纹序列一致: ' + det.ok + ` （${det.len} 次）`);
  console.log('  随机生成后 plan 仍同种子同结果（重算两次逐字节一致）: ' + pd.ok + ` （抽检 ${pd.checked} 次）`);
  console.log('');

  const pass = (!results.A || !results.B || (stats(results.B, 'mood').winRepeat <= stats(results.A, 'mood').winRepeat)) && det.ok && pd.ok;
  console.log(pass ? 'IS_PASS: YES — 重复度已量化且确定性保持' : 'IS_PASS: NO');
}

main();
