#!/usr/bin/env node
/**
 * tools/extract-engine.mjs
 * ---------------------------------------------------------------------------
 * 从原始单文件 `jizura-src/zh-hans/index.html` 按**行号边界**抽取三层共享资产。
 *
 * 设计要点（务必遵守，勿改成手工复制粘贴）：
 *   1. 幂等、可重跑：源码更新后重跑即可，抽取过程可审计。
 *   2. 只做「切片」，不改一个字节：抽出的文件 = 源文件对应行区间 join('\n')。
 *      → 任何行内空白 / 缩进 / BOM 之外的内容都逐字节保留。
 *   3. HTML 包裹标签（<style>/</style>、<script>/</script>）**不进**产出文件，
 *      它们被留在「非抽取区间」里，由 verify-parity.mjs 做整文件回环重建校验。
 *
 * 三层边界（★ 已对源码逐行核实，注意与架构文档 §1.1 的 off-by-one）：
 *   - L1  引擎：           789 .. 35754
 *   - L1b 注册表补丁：     35755 .. 36250
 *   - L2  共享控制器：     新写 core/app.js（非抽取，见 core/app.js）
 *   - L3  视图（原 UI）：  36251 .. 38194  → desktop/renderer/legacy-ui.js（T02 适配）
 *   另有：mp4-muxer  781..786 → core/mp4-muxer.js
 *         CSS 令牌   24..466  → core/tokens.css
 *
 * 架构文档写「L1 = 788–35755」，但 L788 是 `<script>` 开标签、L35755 是注册表注释块
 * 首行；含 HTML 标签会产出非法 JS，且 34,967 行只能由 789..35755 得到。故此处按
 * **内容边界**取 789..36250（引擎+注册表补丁，共 35,462 行）。详见回传说明。
 *
 * 用法：node tools/extract-engine.mjs [--quiet]
 */

import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(__dirname, '..');
export const SOURCE = resolve(ROOT, 'upstream', 'zh-hans', 'index.html');

/**
 * 源文件行区间（1-based，闭区间）。这些常量是唯一事实来源，
 * verify-parity.mjs 直接 import 复用，避免两处漂移。
 */
export const REGIONS = Object.freeze({
  /** <style> 标签体（L23 = `<style>`，L467 = `</style>`） */
  css: Object.freeze({ start: 24, end: 496 }),
  /** mp4-muxer 脚本体（L780 = `<script>`，L787 = `</script>`） */
  muxer: Object.freeze({ start: 861, end: 864 }),
  /** L1 引擎 + L1b 注册表补丁（L788 = `<script>`；止于 UI 注释块之前的空行） */
  engine: Object.freeze({ start: 868, end: 59280 }),
  /** L3 原编辑器 UI（`/* JIZURA — editor UI *​/` 注释块 + 完整 IIFE；L38196 = `</script>`） */
  ui: Object.freeze({ start: 59281, end: 61799 }),
});

/** 抽取产物：源区间 → 目标文件（相对 ROOT）。 */
export const ARTIFACTS = Object.freeze([
  { key: 'css', file: 'core/tokens.css', region: REGIONS.css, note: '设计令牌 + 桌面布局 CSS' },
  { key: 'muxer', file: 'core/mp4-muxer.js', region: REGIONS.muxer, note: 'mp4-muxer v5.2.2（MIT），顶层 var Mp4Muxer' },
  { key: 'engine', file: 'core/engine.js', region: REGIONS.engine, note: 'JIZURA 引擎 + 注册表补丁（逐字节）' },
  { key: 'ui', file: 'desktop/renderer/legacy-ui.raw.js', region: REGIONS.ui, note: '原编辑器 UI（逐字节原样；T02 用 tools/patch-legacy-ui.mjs 产出 legacy-ui.js）' },
]);

/** 覆盖整份源文件的连续行区间（抽取产物 + 原样保留的「缝隙」）。 */
export const SPANS = Object.freeze([
  { start: 1, end: 22, kind: 'raw', note: 'doctype/head' },
  { start: 23, end: 23, kind: 'raw', note: '<style>' },
  { start: 24, end: 496, kind: 'artifact', key: 'css' },
  { start: 497, end: 860, kind: 'raw', note: 'style end + DOM + script open' },
  { start: 861, end: 864, kind: 'artifact', key: 'muxer' },
  { start: 865, end: 867, kind: 'raw', note: 'script close/open' },
  { start: 868, end: 59280, kind: 'artifact', key: 'engine' },
  { start: 59281, end: 61799, kind: 'artifact', key: 'ui' },
  { start: 61800, end: 61804, kind: 'raw', note: 'ui end + closing tags' },
]);

/** 读取源文件并按 '\n' 切分（保留行内所有字节）。 */
export function readSourceLines(sourcePath = SOURCE) {
  const rawText = readFileSync(sourcePath, 'utf8');
  const text = rawText.replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  return { text, lines };
}

/** 取 [start,end] 闭区间（1-based）的原文，行间用 '\n' 连接（不含末尾换行）。 */
export function sliceLines(lines, start, end) {
  if (start < 1 || end > lines.length || start > end) {
    throw new RangeError(`sliceLines 越界: [${start}, ${end}] (共 ${lines.length} 行)`);
  }
  return lines.slice(start - 1, end).join('\n');
}

export function sha256(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

function main() {
  const quiet = process.argv.includes('--quiet');
  const log = (...a) => { if (!quiet) console.log(...a); };

  const { text, lines } = readSourceLines();
  log(`源文件: ${relative(ROOT, SOURCE)}`);
  log(`  总行数: ${lines.length}  总字节: ${Buffer.byteLength(text, 'utf8')}  sha256: ${sha256(text).slice(0, 12)}…`);
  log('');

  const report = [];
  for (const a of ARTIFACTS) {
    const content = sliceLines(lines, a.region.start, a.region.end);
    const out = resolve(ROOT, a.file);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, content, 'utf8');
    const bytes = Buffer.byteLength(content, 'utf8');
    const rows = content.split('\n').length;
    report.push({ file: a.file, start: a.region.start, end: a.region.end, rows, bytes, sha256: sha256(content) });
    log(`✓ ${a.file.padEnd(30)} L${a.region.start}-${a.region.end}  ${String(rows).padStart(6)} 行  ${String(bytes).padStart(9)} B  ${sha256(content).slice(0, 12)}…  (${a.note})`);
  }

  // 边界健全性：产物不得含 HTML 包裹标签，避免产出非法 JS/CSS。
  for (const a of ARTIFACTS) {
    const content = readFileSync(resolve(ROOT, a.file), 'utf8');
    if (/<\/?script[\s>]/i.test(content)) throw new Error(`${a.file} 含 <script> 标签——行边界错误`);
    if (/<\/?style[\s>]/i.test(content)) throw new Error(`${a.file} 含 <style> 标签——行边界错误`);
  }

  log('');
  log(`共写出 ${ARTIFACTS.length} 个抽取产物。`);
  log('提示：core/app.js、core/host.js、core/engine-globals.d.ts 为手写文件，不由本脚本生成。');
  return report;
}

// 仅在作为入口运行时执行 main()（被 import 时只导出常量/函数）。
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (err) {
    console.error('✗ extract-engine 失败:', err && err.message ? err.message : err);
    process.exit(1);
  }
}




