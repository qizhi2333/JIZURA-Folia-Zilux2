#!/usr/bin/env node
/**
 * tools/t04b-entries-check.mjs
 * ---------------------------------------------------------------------------
 * T04b —— 「9 个由壳自行实现的原版入口」等价性**执行**验证。
 *
 * 背景：映射审计（CONTROLLER-FIDELITY-AUDIT.md §5.1）列出 9 个原版参数入口**控制器未提供 action**、
 * 须由壳自行实现。审计的"基本等价"是**阅读结论**；本脚本把「原版 handler 逻辑」与「移动端 .tsx
 * 中的逻辑」各自抽成纯函数，在**同一输入**上执行并深比较**产出 project 的差异**，给出可复现证据。
 *
 * 原版逻辑来源（逐字抄写）：jizura-src/zh-hans/index.html
 *   - 风格磁贴 37173 / 字体角色 37205 / 颜色值 37222 / 颜色开关 37945
 *   - 单技术项 37607 / 技术组批量 37611-37618 / 高级开关组 37925-37931
 *   - 本机字体名 37954-37961 / 字体文件导入 37963-37971
 * 移动端逻辑来源：mobile/src/{features/StyleGrid.tsx, features/TechLists.tsx,
 *   sheets/ColorSheet.tsx, sheets/AdvancedSheet.tsx, sheets/FontSheet.tsx}
 *
 * 口径：只比较「对 project 的写入」是否逐字节一致（UI 重绘/信号类副作用不计入）。
 * 用法：node tools/t04b-entries-check.mjs
 */

import { resolve } from 'node:path';
import { ROOT } from './extract-engine.mjs';
import { makeSandbox, loadCore } from './harness.mjs';

const sandbox = makeSandbox();
const { loadErrors } = loadCore(sandbox);
const J = sandbox.J;

const clone = (o) => JSON.parse(JSON.stringify(o));
const jj = (o) => JSON.stringify(o);
const newFx = () => ({ remember: 0, replan: 0, commit: 0, flushSave: 0, replanSoon: [], syncUI: 0 });

let pass = 0;
const fails = [];
function eq(entry, label, origProject, mobileProject, origFx, mobileFx) {
  const same = jj(origProject) === jj(mobileProject);
  if (same) { pass++; return true; }
  fails.push({ entry, label, orig: origProject, mobile: mobileProject, origFx, mobileFx });
  return false;
}

/* =========================================================================
 * 1) 风格磁贴 —— StyleGrid.pickStyle  vs  index.html:37173
 * ====================================================================== */
function origPickStyle(project, k, fx) { fx.remember++; project.style = k; project.colors.enabled = false; fx.syncUI++; fx.replan++; fx.commit++; }
function mobilePickStyle(project, k, fx) { fx.remember++; project.style = k; project.colors.enabled = false; fx.replan++; fx.commit++; }

/* 2) 字体角色 —— FontSheet.pick  vs  index.html:37205 */
function origPickRole(project, role, value, fx) { if (value) project.fonts[role] = value; else delete project.fonts[role]; fx.replan++; }
function mobilePickRole(project, role, value, fx) { if (value) project.fonts[role] = value; else delete project.fonts[role]; fx.replan++; fx.flushSave++; }

/* 3) 颜色值输入 —— ColorSheet.setColor  vs  index.html:37222-37226 */
function origSetColor(project, flag, k, value, fx) { const c = project.colors; c[k] = value.toUpperCase(); if (!c[flag]) c[flag] = true; fx.replanSoon.push(60); }
function mobileSetColor(project, flag, k, value, fx) { const c = project.colors; c[k] = value.toUpperCase(); if (!c[flag]) c[flag] = true; fx.replanSoon.push(60); }

/* 4) 颜色开关 —— ColorSheet.toggle  vs  index.html:37945-37949 */
function origColorToggle(project, scheme, flag, keys, checked, fx) {
  fx.remember++; const c = project.colors; c[flag] = checked;
  if (c[flag]) for (const [k] of keys) if (!c[k]) c[k] = scheme[k];
  fx.replan++; fx.commit++;
}
function mobileColorToggle(project, scheme, flag, keys, fx) {
  fx.remember++; const c = project.colors; c[flag] = !c[flag];
  if (c[flag] && scheme) for (const [k] of keys) if (!c[k]) c[k] = scheme[k];
  fx.replan++; fx.commit++;
}

/* 5) 单技术项 —— TechLists.setEn  vs  index.html:37607 */
function origSetEn(project, g, k, checked, fx) { const en = project.enabled[g]; en[k] = checked; project.mood = null; fx.replanSoon.push(60); }
function mobileSetEn(project, g, k, on, fx) { if (!project.enabled[g]) project.enabled[g] = {}; project.enabled[g][k] = on; project.mood = null; fx.replanSoon.push(60); }

/* 6) 技术组批量 —— TechLists.bulk  vs  index.html:37611-37618（★ 关键：保底用 items 全量） */
function origBulk(project, g, action, shown, items, fx) {
  const en = project.enabled[g];
  for (const k of shown) en[k] = action === 'on' ? true : action === 'off' ? false : en[k] === false;
  if (g === 'layout' && !items.some((k) => en[k] !== false)) en.center = true;
  if (g === 'enter') en.cut = true; if (g === 'exit') en.cut = true; if (g === 'hold') en.still = true;
  if (g === 'treat') en.none = true; if (g === 'bg') en.none = true; if (g === 'cam') en.push = true;
  project.mood = null; fx.replan++;
}
function mobileBulk(project, g, action, shown, allKeys, fx) {
  const en = (project.enabled[g] = project.enabled[g] || {});
  for (const k of shown) en[k] = action === 'on' ? true : action === 'off' ? false : en[k] === false;
  if (g === 'layout' && !allKeys.some((k) => en[k] !== false)) en.center = true;
  if (g === 'enter') en.cut = true; if (g === 'exit') en.cut = true; if (g === 'hold') en.still = true;
  if (g === 'treat') en.none = true; if (g === 'bg') en.none = true; if (g === 'cam') en.push = true;
  project.mood = null; fx.replan++;
}
/* 仅用于证明「修复前(用 shown)会不一致」的对照实现（不参与判定） */
function mobileBulkBeforeFix(project, g, action, shown, fx) {
  const en = (project.enabled[g] = project.enabled[g] || {});
  for (const k of shown) en[k] = action === 'on' ? true : action === 'off' ? false : en[k] === false;
  if (g === 'layout' && !shown.some((k) => en[k] !== false)) en.center = true;   // ← 旧：用 shown
  if (g === 'enter') en.cut = true; if (g === 'exit') en.cut = true; if (g === 'hold') en.still = true;
  if (g === 'treat') en.none = true; if (g === 'bg') en.none = true; if (g === 'cam') en.push = true;
  project.mood = null; fx.replan++;
}

/* 7) 高级开关组 —— AdvancedSheet.setFlag  vs  index.html:37925-37931 */
function origSetFlag(project, key, checked, fx) { fx.remember++; project[key] = checked; fx.replan++; fx.commit++; fx.flushSave++; }
function mobileSetFlag(project, key, on, fx) { fx.remember++; project[key] = on; fx.replan++; fx.commit++; fx.flushSave++; }

/* 8) 本机字体名 —— FontSheet.addLocal  vs  index.html:37954-37961 */
const LOCAL_WEIGHT = /bold|太|black|heavy|w[6-9]|[6-9]00/i;
function origAddLocal(project, name, fx) {
  const key = 'local_' + name.replace(/\s+/g, '_');
  const weight = LOCAL_WEIGHT.test(name) ? 700 : 400;
  project.userFonts = (project.userFonts || []).filter((u) => u.key !== key).concat([{ key, label: name + '（本机）', family: name, weight }]);
  project.fonts.display = key; fx.replan++;
  return { key, weight };
}
function mobileAddLocal(project, name, role, fx) {
  const key = 'local_' + name.replace(/\s+/g, '_');
  const weight = LOCAL_WEIGHT.test(name) ? 700 : 400;
  project.userFonts = (project.userFonts || []).filter((u) => u.key !== key).concat([{ key, label: name + '（本机）', family: name, weight }]);
  project.fonts[role] = key; fx.replan++; fx.flushSave++;
  return { key, weight };
}

/* 9) 字体文件导入 —— FontSheet.importFile  vs  index.html:37963-37971 */
function origImportFile(project, uf, fx) { project.userFonts = (project.userFonts || []).filter((x) => x.key !== uf.key).concat([uf]); project.fonts.display = uf.key; fx.replan++; fx.flushSave++; }
function mobileImportFile(project, uf, role, fx) { project.userFonts = (project.userFonts || []).filter((x) => x.key !== uf.key).concat([uf]); project.fonts[role] = uf.key; fx.replan++; fx.flushSave++; }

/* =========================================================================
 * 用例
 * ====================================================================== */
function baseProject() {
  return {
    style: 'noir', mood: null, seed: 1, aspect: '16:9',
    fonts: { display: '', serif: '', body: '' },
    userFonts: [],
    colors: { enabled: false, accentOn: false, bg: '#000000', fg: '#ffffff', sub: '#888888', accent: '#ff0000', ghostA: '#00ff00', ghostB: '#0000ff' },
    enabled: {}, extra: false, wa: true, unify: false, typeset: false,
  };
}
const BASE_KEYS = [['bg'], ['fg'], ['sub']];
const ACCENT_KEYS = [['accent'], ['ghostA'], ['ghostB']];

const results = {};

/* 1) 风格磁贴 */
{
  let ok = true;
  for (const k of ['noir', 'pop', 'ink', 'zen']) {
    const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
    origPickStyle(p1, k, f1); mobilePickStyle(p2, k, f2);
    ok = eq('风格磁贴', 'style=' + k, p1, p2, f1, f2) && ok;
  }
  results['风格磁贴 pickStyle'] = ok;
}

/* 2) 字体角色 */
{
  let ok = true;
  for (const role of ['display', 'serif', 'body']) for (const v of ['', 'gothic_black', 'mincho']) {
    const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
    origPickRole(p1, role, v, f1); mobilePickRole(p2, role, v, f2);
    ok = eq('字体角色', `${role}=${v || '(空)'}`, p1, p2, f1, f2) && ok;
  }
  results['字体角色 pick'] = ok;
}

/* 3) 颜色值输入（含「首次自动开 flag」与「已开不覆盖 flag」两种） */
{
  let ok = true;
  const cases = [
    { flag: 'enabled', key: 'bg', value: '#123456', pre: false },
    { flag: 'enabled', key: 'fg', value: '#abcdef', pre: true },
    { flag: 'accentOn', key: 'accent', value: '#ff00aa', pre: false },
  ];
  for (const c of cases) {
    const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
    p1.colors[c.flag] = c.pre; p2.colors[c.flag] = c.pre;
    origSetColor(p1, c.flag, c.key, c.value, f1); mobileSetColor(p2, c.flag, c.key, c.value, f2);
    ok = eq('颜色值', `${c.key}=${c.value}(${c.flag}:${c.pre})`, p1, p2, f1, f2) && ok;
  }
  results['颜色值 setColor'] = ok;
}

/* 4) 颜色开关（开→补齐缺键 / 关） */
{
  let ok = true;
  const scheme = J.STYLES.noir.schemes[0];
  for (const flag of ['enabled', 'accentOn']) {
    for (const pre of [false, true]) {
      const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
      p1.colors[flag] = pre; p2.colors[flag] = pre;
      if (flag === 'enabled') { p1.colors.bg = ''; p2.colors.bg = ''; }
      const keys = flag === 'enabled' ? BASE_KEYS : ACCENT_KEYS;
      origColorToggle(p1, scheme, flag, keys, !pre, f1);   // 原版读 e.target.checked（= 新值）
      mobileColorToggle(p2, scheme, flag, keys, f2);        // 移动端 !c[flag]
      ok = eq('颜色开关', `${flag}:${pre}→${!pre}`, p1, p2, f1, f2) && ok;
    }
  }
  results['颜色开关 toggle'] = ok;
}

/* 5) 单技术项 */
{
  let ok = true;
  for (const g of ['layout', 'enter', 'treat', 'fx']) for (const checked of [true, false]) {
    const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
    p1.enabled[g] = { a: true }; p2.enabled[g] = { a: true };
    p1.mood = 'x'; p2.mood = 'x';
    origSetEn(p1, g, 'a', checked, f1); mobileSetEn(p2, g, 'a', checked, f2);
    ok = eq('单技术项', `${g}.a=${checked}`, p1, p2, f1, f2) && ok;
  }
  results['单技术项 setEn'] = ok;
}

/* 6) 技术组批量（含「筛选后 shown ⊂ items」的关键回归） */
{
  let ok = true;
  let beforeFixMismatch = 0;   // 统计「修复前会不一致」的用例数（证明修复有意义）
  const groups = ['layout', 'enter', 'exit', 'hold', 'treat', 'bg', 'cam', 'decor', 'fx', 'trans'];
  const itemsByGroup = { layout: ['center', 'a', 'b'], enter: ['cut', 'x'], exit: ['cut', 'y'], hold: ['still', 'z'], treat: ['none', 't1'], bg: ['none', 'b1'], cam: ['push', 'c1'], decor: ['d1'], fx: ['f1'], trans: ['t1'] };
  for (const g of groups) {
    const items = itemsByGroup[g];
    for (const action of ['on', 'off', 'flip']) {
      // 全量 shown = items
      for (const pre of [{}, Object.fromEntries(items.map((k) => [k, true])), Object.fromEntries(items.map((k) => [k, false]))]) {
        const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
        p1.enabled[g] = clone(pre); p2.enabled[g] = clone(pre);
        origBulk(p1, g, action, items, items, f1); mobileBulk(p2, g, action, items, items, f2);
        ok = eq('技术组批量', `${g}/${action}/全量`, p1, p2, f1, f2) && ok;
      }
      // 筛选：shown = 子集（仅首项）。制造「所有 shown 关、但非 shown 项仍开」的场景。
      const shown = [items[0]];
      const pre = Object.fromEntries(items.map((k, i) => [k, i !== 0]));   // 首项关，其余开
      const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
      p1.enabled[g] = clone(pre); p2.enabled[g] = clone(pre);
      origBulk(p1, g, action, shown, items, f1); mobileBulk(p2, g, action, shown, items, f2);
      ok = eq('技术组批量', `${g}/${action}/筛选`, p1, p2, f1, f2) && ok;
      // 对照：修复前实现是否与原地不同（若不同 → 证明本次修复必要）
      const p3 = baseProject(); p3.enabled[g] = clone(pre);
      mobileBulkBeforeFix(p3, g, action, shown, newFx());
      if (jj(p3) !== jj(p1)) beforeFixMismatch++;
    }
  }
  results['技术组批量 bulk'] = ok;
  results['技术组批量 bulk（修复前对照不一致用例数）'] = beforeFixMismatch;
}

/* 7) 高级开关组 */
{
  let ok = true;
  for (const key of ['extra', 'wa', 'typo', 'kinetic', 'horror', 'unify', 'typeset']) for (const on of [true, false]) {
    const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
    origSetFlag(p1, key, on, f1); mobileSetFlag(p2, key, on, f2);
    ok = eq('高级开关组', `${key}=${on}`, p1, p2, f1, f2) && ok;
  }
  results['高级开关组 setSwitch'] = ok;
}

/* 8) 本机字体名（role=display，即原版语义） */
{
  let ok = true;
  const names = ['Bold Display', '太字Gothic', 'NotoSans Black', 'Regular', 'Source Han w700', 'Weight600', ' My  Font '];
  for (const raw of names) {
    const name = raw.trim();
    const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
    const a = origAddLocal(p1, name, f1);
    const b = mobileAddLocal(p2, name, 'display', f2);
    ok = eq('本机字体名', name, p1, p2, f1, f2) && (a.key === b.key && a.weight === b.weight) && ok;
  }
  results['本机字体名 addLocal'] = ok;
}

/* 9) 字体文件导入 */
{
  let ok = true;
  const uf = { key: 'user_abc', label: 'X.ttf', family: 'X', weight: 400 };
  const p1 = baseProject(), p2 = baseProject(), f1 = newFx(), f2 = newFx();
  p1.userFonts = [{ key: 'user_abc', label: 'old' }, { key: 'user_zzz', label: 'keep' }];
  p2.userFonts = clone(p1.userFonts);
  origImportFile(p1, uf, f1); mobileImportFile(p2, uf, 'display', f2);
  ok = eq('字体文件导入', 'uf', p1, p2, f1, f2) && ok;
  results['字体文件导入 importFile'] = ok;
}

/* =========================================================================
 * 输出
 * ====================================================================== */
console.log('== T04b 9 入口等价性执行验证（原版 handler vs 移动端逻辑，深比较 project）==');
if (loadErrors.length) { console.error('  ✗ core 加载错误: ' + loadErrors.join(' | ')); }
let failed = 0;
for (const k of Object.keys(results)) {
  const v = results[k];
  const informational = k.indexOf('修复前对照') >= 0;
  if (informational) { console.log('  · ' + k + ' = ' + v); continue; }
  const bad = v === false;
  if (bad) failed++;
  console.log('  ' + (bad ? '✗' : '✓') + ' ' + k.padEnd(34) + ' = ' + JSON.stringify(v));
}
if (fails.length) {
  console.error('\n不一致用例：');
  for (const f of fails.slice(0, 5)) console.error('  ' + f.entry + ' / ' + f.label + '\n    原版=' + jj(f.orig) + '\n    移动=' + jj(f.mobile));
}
console.log('');
console.log('通过用例：' + pass + '；不一致：' + fails.length);
const okAll = failed === 0 && loadErrors.length === 0;
console.log(okAll ? 'IS_PASS: YES — 9 个壳实现入口与原版产出 project 一致' : 'IS_PASS: NO — ' + failed + ' 个入口存在差异');
process.exit(okAll ? 0 : 1);
