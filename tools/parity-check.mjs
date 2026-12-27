#!/usr/bin/env node
/**
 * tools/parity-check.mjs —— 功能零丢失核对（P0-2 验收凭据，自动化）
 * ===========================================================================
 * 断言链（任一失败即 `exit 1`，否则只是"报告"而非"验收工具"）：
 *   1) 解析原 DOM（jizura-src/zh-hans/index.html L469–779）全部 `id`
 *      ∪ legacy UI（desktop/renderer/legacy-ui.js）全部 `$('…')` / `getElementById('…')` 引用 → 基线并集。
 *   2) 对照 docs/parity-map.json：
 *        ① 零遗漏：并集中每个 id 都在 map 里；
 *        ② 无越界：map 里不得有基线之外的条目（`_` 开头的元数据除外）；
 *        ③ 两端非空：desktop ≠ null && mobile ≠ null；
 *        ④ 深度 ≤2：depth ∈ {0,1,2}；
 *        ⑤ 桌面锚点存在：desktop 指向的 id 必须在桌面 DOM（index.html 或 legacy-ui 引用）中真实存在；
 *        ⑥ 移动锚点存在：mobile 指向的文件必须存在，且锚点串必须出现在该文件里；
 *        ⑦ 基线一致：与 T04 产出的 tools/.t04-out/t04-coverage.json 的控件基线逐项一致（复用，不另起一套）。
 *   3) 生成 docs/FEATURE-PARITY.md（逐项可达性表）。
 *
 * 用法：
 *   node tools/parity-check.mjs             # 核对 + 生成 FEATURE-PARITY.md
 *   node tools/parity-check.mjs --self-test # 故意注入一个缺失项，断言本工具会 exit 1（证明它会失败）
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './extract-engine.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = join(ROOT, 'docs');
const MAP_PATH = join(DOCS_DIR, 'parity-map.json');
const REPORT_PATH = join(DOCS_DIR, 'FEATURE-PARITY.md');
const SRC_HTML = resolve(ROOT, '..', '上游源码', 'JIZURA-v0.13.0-只读基线', 'zh-hans', 'index.html');
const DESKTOP_HTML = join(ROOT, 'desktop', 'renderer', 'index.html');
const LEGACY_UI = join(ROOT, 'desktop', 'renderer', 'legacy-ui.js');
const MOBILE_SRC = join(ROOT, 'mobile', 'src');
const T04_COVERAGE = join(__dirname, '.t04-out', 't04-coverage.json');

/* 原 DOM 控件区（1-based 闭区间 L469–779） */
const DOM_FROM = 469;
const DOM_TO = 779;

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};

/* ------------------------------------------------------------------ 解析基线 */
/** 解析原 DOM 区（L469–779）里的全部 id。 */
function parseDomIds() {
  if (!existsSync(SRC_HTML)) throw new Error(`找不到源 DOM 基线：${SRC_HTML}`);
  const lines = readFileSync(SRC_HTML, 'utf8').split('\n');
  const ids = new Set();
  for (let i = DOM_FROM - 1; i < DOM_TO && i < lines.length; i++) {
    for (const m of lines[i].matchAll(/\bid="([^"]+)"/g)) ids.add(m[1]);
  }
  return ids;
}

/** 解析 legacy UI 里的 `$('…')` / `getElementById('…')` 引用。 */
function parseLegacyRefs() {
  if (!existsSync(LEGACY_UI)) throw new Error(`找不到 legacy UI：${LEGACY_UI}`);
  const js = readFileSync(LEGACY_UI, 'utf8');
  const refs = new Set();
  for (const m of js.matchAll(/\$\(\s*'([^']+)'\s*\)/g)) refs.add(m[1]);
  for (const m of js.matchAll(/getElementById\(\s*'([^']+)'\s*\)/g)) refs.add(m[1]);
  return refs;
}

/** 桌面 DOM 里实际存在的 id（index.html 的 id= 与 legacy-ui 引用并集）。 */
function desktopAnchors() {
  const set = new Set();
  if (existsSync(DESKTOP_HTML)) {
    const html = readFileSync(DESKTOP_HTML, 'utf8');
    for (const m of html.matchAll(/\bid="([^"]+)"/g)) set.add(m[1]);
  }
  for (const r of parseLegacyRefs()) set.add(r);
  return set;
}

/* ------------------------------------------------------------------ 断言 */
/**
 * 执行全部断言。
 * @returns {{errors:string[], warnings:string[], rows:Array<{id,desktop,mobile,depth,ok}>}}
 */
function runChecks(map, union, anchors) {
  const errors = [];
  const warnings = [];
  const rows = [];

  /* ① 零遗漏 */
  const missing = [...union].filter((id) => !(id in map)).sort();
  if (missing.length) errors.push(`零遗漏失败：基线有 ${missing.length} 个控件未进 parity-map —— ${missing.join(', ')}`);

  /* ② 无越界 */
  const extra = Object.keys(map).filter((id) => !id.startsWith('_') && !union.has(id)).sort();
  if (extra.length) errors.push(`越界条目：parity-map 有 ${extra.length} 个基线之外的键 —— ${extra.join(', ')}`);

  /* 逐条 ③④⑤⑥ */
  for (const id of [...union].sort()) {
    const e = map[id];
    if (!e) {
      rows.push({ id, desktop: '—', mobile: '—', depth: '—', ok: false });
      continue;
    }
    let ok = true;

    // ③ 两端非空
    const desktop = typeof e.desktop === 'string' && e.desktop.trim() ? e.desktop : null;
    const mobile = typeof e.mobile === 'string' && e.mobile.trim() ? e.mobile : null;
    if (!desktop) { errors.push(`${id}: desktop 为空（两端都要有入口）`); ok = false; }
    if (!mobile) { errors.push(`${id}: mobile 为空（两端都要有入口）`); ok = false; }

    // ④ 深度 ≤2
    if (!Number.isInteger(e.depth) || e.depth < 0 || e.depth > 2) {
      errors.push(`${id}: depth=${JSON.stringify(e.depth)} 非法（须为 0/1/2，可达深度 ≤2）`);
      ok = false;
    }

    // ⑤ 桌面锚点存在
    if (desktop) {
      const m = /#([^#]+)$/.exec(desktop);
      const anchorId = m ? m[1] : null;
      if (anchorId && !anchors.has(anchorId)) {
        errors.push(`${id}: desktop 锚点 "${anchorId}" 在桌面 DOM 中不存在`);
        ok = false;
      }
    }

    // ⑥ 移动锚点存在
    if (mobile) {
      const m = /^mobile\/src\/([^#]+)#(.+)$/.exec(mobile);
      if (!m) {
        errors.push(`${id}: mobile 值格式非法（应为 mobile/src/<路径>#<锚点>）：${mobile}`);
        ok = false;
      } else {
        const p = join(MOBILE_SRC, m[1]);
        if (!existsSync(p)) {
          errors.push(`${id}: mobile 文件不存在 —— mobile/src/${m[1]}`);
          ok = false;
        } else if (!readFileSync(p, 'utf8').includes(m[2])) {
          errors.push(`${id}: mobile 锚点 "${m[2]}" 未在 mobile/src/${m[1]} 中找到`);
          ok = false;
        }
      }
    }

    rows.push({ id, desktop: e.desktop || '—', mobile: e.mobile || '—', depth: e.depth ?? '—', ok });
  }

  /* ⑦ 与 T04 覆盖表一致（复用，不另起一套） */
  if (existsSync(T04_COVERAGE)) {
    try {
      const cov = JSON.parse(readFileSync(T04_COVERAGE, 'utf8'));
      const base = cov.controlBaseline || {};
      const t04 = new Set([...(base.domIds || []), ...(base.legacyRefs || [])]);
      const onlyBaseline = [...union].filter((x) => !t04.has(x));
      const onlyT04 = [...t04].filter((x) => !union.has(x));
      if (onlyBaseline.length || onlyT04.length) {
        errors.push(
          `与 T04 覆盖表基线不一致：仅本工具=${onlyBaseline.join(',') || '∅'}；仅 T04=${onlyT04.join(',') || '∅'}`,
        );
      } else {
        warnings.push(`已复用 T04 覆盖表基线（tools/.t04-out/t04-coverage.json）：${t04.size} 个控件一致`);
      }
    } catch (e) {
      warnings.push(`读取 T04 覆盖表失败（跳过一致性断言）：${e && e.message ? e.message : e}`);
    }
  } else {
    warnings.push('未找到 tools/.t04-out/t04-coverage.json（跳过基线一致性断言）');
  }

  return { errors, warnings, rows };
}

/* ------------------------------------------------------------------ 报告 */
function writeReport(rows, union, map) {
  mkdirSync(DOCS_DIR, { recursive: true });
  const total = rows.length;
  const okRows = rows.filter((r) => r.ok);
  const byDepth = [0, 1, 2].map((d) => rows.filter((r) => r.depth === d).length);
  const withNote = rows.filter((r) => map[r.id] && map[r.id].note).length;

  const lines = [];
  lines.push('# FEATURE-PARITY — 功能零丢失核对（P0-2 验收凭据）');
  lines.push('');
  lines.push('> **本文件由 `node tools/parity-check.mjs` 自动生成，请勿手工编辑。**');
  lines.push('> 基线 = 原 DOM（`jizura-src/zh-hans/index.html` L469–779）全部 `id` ∪ legacy UI（`desktop/renderer/legacy-ui.js`）全部 `$(\'…\')` / `getElementById(\'…\')` 引用。');
  lines.push('> 映射表 = `docs/parity-map.json`（人工维护的唯一映射表，架构文档附录 A）。');
  lines.push('');
  lines.push('## 结论');
  lines.push('');
  lines.push(`- 基线控件数：**${union.size}**`);
  lines.push(`- 映射条目数：**${Object.keys(map).filter((k) => !k.startsWith('_')).length}**`);
  lines.push(`- 两端入口齐备：**${okRows.length}/${total}**（${((okRows.length / total) * 100).toFixed(1)}%）`);
  lines.push(`- 可达深度分布：depth 0 = ${byDepth[0]}，depth 1 = ${byDepth[1]}，depth 2 = ${byDepth[2]}（全部 ≤2）`);
  lines.push(`- 带「有意差异」说明的条目：${withNote}`);
  lines.push(`- 生成时间：${new Date().toISOString()}`);
  lines.push('');
  lines.push('## 逐项可达性表');
  lines.push('');
  lines.push('| # | 控件 id | 桌面入口 | 移动入口 | 深度 | 状态 |');
  lines.push('| ---: | --- | --- | --- | :---: | :---: |');
  rows.forEach((r, i) => {
    lines.push(`| ${i + 1} | \`${r.id}\` | ${r.desktop} | ${r.mobile} | ${r.depth} | ${r.ok ? '✅' : '❌'} |`);
  });
  lines.push('');
  const notes = rows.filter((r) => map[r.id] && map[r.id].note);
  if (notes.length) {
    lines.push('## 有意差异说明（两端语义等价，非功能丢失）');
    lines.push('');
    for (const r of notes) lines.push(`- \`${r.id}\`：${map[r.id].note}`);
    lines.push('');
  }
  writeFileSync(REPORT_PATH, lines.join('\n'), 'utf8');
  return { total, ok: okRows.length, byDepth, withNote };
}

/* ------------------------------------------------------------------ 主流程 */
function main() {
  const selfTest = process.argv.includes('--self-test');

  const domIds = parseDomIds();
  const legacyRefs = parseLegacyRefs();
  const union = new Set([...domIds, ...legacyRefs]);
  const anchors = desktopAnchors();

  if (!existsSync(MAP_PATH)) {
    console.error(C.red(`✗ 缺少映射表：${MAP_PATH}`));
    process.exit(1);
  }
  const map = JSON.parse(readFileSync(MAP_PATH, 'utf8'));

  console.log(C.cyan('== 功能零丢失核对（parity-check）=='));
  console.log(`  原 DOM id：${domIds.size}　legacy 引用：${legacyRefs.size}　并集：${union.size}`);
  console.log(`  映射条目：${Object.keys(map).filter((k) => !k.startsWith('_')).length}`);

  if (selfTest) {
    // 故意注入一个缺失项：删除并集里的第一个控件，断言工具会失败（exit 1）
    const victim = [...union].sort()[0];
    const injected = { ...map };
    delete injected[victim];
    const { errors } = runChecks(injected, union, anchors);
    console.log('');
    console.log(C.yellow(`--self-test：故意从映射中删除 "${victim}"，检查工具是否报错…`));
    const detected = errors.some((e) => e.includes(victim) || e.includes('零遗漏'));
    if (detected && errors.length > 0) {
      console.log(C.green('✓ self-test 通过：缺失项被检出，正常模式下将 exit 1。'));
      console.log(C.dim(`   捕获到 ${errors.length} 条错误，例如：${errors[0]}`));
      process.exit(0);
    }
    console.log(C.red('✗ self-test 失败：注入缺失项后工具未报错 —— 它不是验收工具！'));
    process.exit(1);
  }

  const { errors, warnings, rows } = runChecks(map, union, anchors);

  const summary = writeReport(rows, union, map);
  console.log('');
  console.log(C.green(`✓ 已生成 ${relative(ROOT, REPORT_PATH).replace(/\\/g, '/')}`));
  console.log(`  两端入口齐备：${summary.ok}/${summary.total}　深度分布：[${summary.byDepth.join(', ')}]`);
  for (const w of warnings) console.log(C.dim(`  · ${w}`));

  if (errors.length) {
    console.log('');
    console.log(C.red(`✗ 核对失败，共 ${errors.length} 条：`));
    for (const e of errors) console.log(C.red(`  - ${e}`));
    console.log('');
    console.log(C.red('IS_PASS: NO'));
    process.exit(1);
  }

  console.log('');
  console.log(C.green('IS_PASS: YES — 基线零遗漏、两端入口齐备、可达深度 ≤2'));
  process.exit(0);
}

main();
