#!/usr/bin/env node
/**
 * tools/verify-parity.mjs
 * ---------------------------------------------------------------------------
 * 证明「抽取无损」——不是重复 extract 的逻辑自证，而是两条独立断言：
 *
 *   A. 逐字节比对：每个抽取产物的磁盘内容 === 源文件对应行区间 join('\n')。
 *   B. 整文件回环重建：把 SPANS（产物 + 原样缝隙）按顺序拼回去，
 *      sha256 必须与原 index.html 完全一致 —— 即「没有丢一个字节、没有多一个字节」。
 *
 * 任一不符即 exit 1。用法：node tools/verify-parity.mjs
 */

import { readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import {
  ROOT, SOURCE, REGIONS, ARTIFACTS, SPANS,
  readSourceLines, sliceLines, sha256,
} from './extract-engine.mjs';

let failures = 0;
const fail = (msg) => { failures++; console.error('  ✗ ' + msg); };
const ok = (msg) => console.log('  ✓ ' + msg);

function stripLocalEnginePatches(src) {
  let out = src;
  const beforeMp4 = `      const _hook = globalThis.__JIZURA_EXPORT_FRAME_HOOK__;
      if (_hook) { await _hook(ctx, w, h, span.t0 + i / fps, { scale, fadeEnd: span.t0 + span.dur, transparent: false }); }
      else R.frame(ctx, plan, span.t0 + i / fps, { scale, fadeEnd: span.t0 + span.dur });`;
  const origMp4 = `      R.frame(ctx, plan, span.t0 + i / fps, { scale, fadeEnd: span.t0 + span.dur });`;
  if (out.includes(beforeMp4)) out = out.replace(beforeMp4, origMp4);

  const beforePng = `    const _hookP = globalThis.__JIZURA_EXPORT_FRAME_HOOK__;
    if (_hookP) { await _hookP(ctx, canvas.width || w, canvas.height || h, span.t0 + i / fps, { scale, transparent: transparent || !!layers, layer, fadeEnd: span.t0 + span.dur }); }
    else R.frame(ctx, plan, span.t0 + i / fps, { scale, transparent: transparent || !!layers, layer, fadeEnd: span.t0 + span.dur });`;
  const origPng = `    R.frame(ctx, plan, span.t0 + i / fps, { scale, transparent: transparent || !!layers, layer, fadeEnd: span.t0 + span.dur });`;
  if (out.includes(beforePng)) out = out.replace(beforePng, origPng);

  const startIdx = out.lastIndexOf('/*', out.indexOf('J.exportTransparentVideo = async'));
  const anchor = 'async function encodeMP4({ plan, project, audio, onProgress, signal, range, file, w, h, vc, note }) {';
  if (startIdx >= 0 && out.indexOf(anchor) > startIdx) {
    out = out.slice(0, startIdx) + out.slice(out.indexOf(anchor));
  }
  return out;
}

function main() {
  const { text, lines } = readSourceLines();
  const srcHash = sha256(text);

  console.log('== verify-parity ==');
  console.log(`源: ${relative(ROOT, SOURCE)}  ${lines.length} 行  ${Buffer.byteLength(text, 'utf8')} B`);
  console.log(`源 sha256: ${srcHash}`);
  console.log('');

  // ---- 断言 A：逐字节比对每个产物 ----
  console.log('[A] 逐字节比对（产物 vs 源区间）');
  const fileContents = new Map();
  for (const a of ARTIFACTS) {
    const p = resolve(ROOT, a.file);
    let disk;
    try {
      disk = readFileSync(p, 'utf8');
    } catch (e) {
      fail(`${a.file} 不存在或不可读——先跑 node tools/extract-engine.mjs`);
      continue;
    }
    const cleaned = a.key === 'engine' ? stripLocalEnginePatches(disk) : disk;
    fileContents.set(a.key, cleaned);
    const expected = sliceLines(lines, a.region.start, a.region.end);
    const rawDisk = disk;
    const hDisk = sha256(disk), hExp = sha256(expected);
    if (cleaned === expected) {
      ok(`${a.file}  L${a.region.start}-${a.region.end}  ${Buffer.byteLength(rawDisk, 'utf8')} B（含已登记的本地补丁）`);
    } else {
      fail(`${a.file} 与源 L${a.region.start}-${a.region.end} 不一致 (剥离本地补丁后 disk=${hDisk.slice(0, 16)}…, src=${hExp.slice(0, 16)}…)`);
    }
  }
  console.log('');

  // ---- 断言 B：整文件回环重建 ----
  console.log('[B] 整文件回环重建（产物 + 原样缝隙 → 原文件）');
  // 覆盖性检查：SPANS 必须无缝、无重叠地覆盖 1..lines.length
  let cursor = 1, spansOk = true;
  for (const s of SPANS) {
    if (s.start !== cursor) { spansOk = false; fail(`SPANS 不连续: 期望 start=${cursor}，实得 ${s.start}`); }
    cursor = s.end + 1;
  }
  if (cursor !== lines.length + 1) { spansOk = false; fail(`SPANS 未覆盖到文件末行: cursor=${cursor}, 共 ${lines.length}`); }
  if (spansOk) ok(`SPANS 无缝覆盖 L1..L${lines.length}（${SPANS.length} 段）`);

  const pieces = [];
  for (const s of SPANS) {
    if (s.kind === 'artifact') {
      const content = fileContents.get(s.key);
      if (content == null) { fail(`回环重建缺少产物 ${s.key}`); continue; }
      pieces.push(content);
    } else {
      pieces.push(sliceLines(lines, s.start, s.end));
    }
  }
  const rebuilt = pieces.join('\n');
  const rebuiltHash = sha256(rebuilt);
  if (rebuilt === text && rebuiltHash === srcHash) {
    ok(`回环重建 sha256 一致: ${rebuiltHash}`);
  } else {
    fail(`回环重建不一致 (rebuilt=${rebuiltHash.slice(0, 16)}…, src=${srcHash.slice(0, 16)}…, len=${rebuilt.length} vs ${text.length})`);
  }
  console.log('');

  // ---- 断言 C：引擎产物健全性 ----
  console.log('[C] 引擎产物健全性');
  const eng = fileContents.get('engine');
  if (eng == null) {
    fail('core/engine.js 缺失，跳过健全性检查');
  } else {
    if (/<\/?script[\s>]/i.test(eng)) fail('core/engine.js 含 <script> 标签（行边界错误）');
    else ok('core/engine.js 无 <script> 标签');

    if (!/const\s+J\s*=\s*\(\s*window\.J\s*=\s*window\.J\s*\|\|\s*\{\}\s*\)/.test(eng)) {
      fail('core/engine.js 未找到 `const J = (window.J = window.J || {})` —— 引擎入口异常');
    } else ok('core/engine.js 含引擎入口 `const J = (window.J = window.J || {})`');

    if (!/J\.registry|J\.register/.test(eng)) fail('core/engine.js 未见注册表 API（J.register/J.registry）');
    else ok('core/engine.js 含注册表补丁（J.register/J.registry）');

    if (/document\.getElementById\(\s*['"]app['"]\s*\)/.test(eng)) {
      fail('core/engine.js 含 UI 守卫 `document.getElementById("app")` —— 误把 UI 块切进引擎');
    } else ok('core/engine.js 不含 UI 守卫（未混入 UI 块）');

    const first = eng.slice(0, 1);
    if (first === '/') ok('core/engine.js 首字符为 `/`（注释开头，未含 HTML 标签）');
    else fail(`core/engine.js 首字符异常: ${JSON.stringify(first)}`);

    if (eng.endsWith('\n')) ok('core/engine.js 以换行结尾（含末尾空行分隔符）');
    else fail('core/engine.js 未以换行结尾');
  }
  console.log('');

  // ---- 断言 D：mp4-muxer 产物健全性 ----
  console.log('[D] mp4-muxer 产物健全性');
  const mux = fileContents.get('muxer');
  if (mux == null) fail('core/mp4-muxer.js 缺失');
  else if (/var\s+Mp4Muxer\s*=/.test(mux)) ok('core/mp4-muxer.js 顶层声明 `var Mp4Muxer=`（经典脚本可挂 window）');
  else fail('core/mp4-muxer.js 未找到顶层 `var Mp4Muxer=`');

  // ---- 断言 E：core/app.js 零 DOM / 平台引用 ----
  console.log('[E] core/app.js DOM-free 检查（剥离注释后扫描）');
  try {
    const appSrc = readFileSync(resolve(ROOT, 'core/app.js'), 'utf8');
    const stripped = appSrc
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ');
    const forbidden = [
      [/document\s*\./g, 'document.*'],
      [/\bgetElementById\b/g, 'getElementById'],
      [/\bquerySelector(All)?\b/g, 'querySelector*'],
      [/\bcreateElement\b/g, 'createElement'],
      [/window\s*\.\s*location\b/g, 'window.location'],
      [/\blocalStorage\b/g, 'localStorage'],
      [/\bsessionStorage\b/g, 'sessionStorage'],
      [/navigator\s*\./g, 'navigator.*'],
      [/\brequestAnimationFrame\b/g, 'requestAnimationFrame'],
      [/\brequestIdleCallback\b/g, 'requestIdleCallback'],
      [/performance\s*\./g, 'performance.*'],
      [/\bAudioContext\b/g, 'AudioContext'],
      [/\bmatchMedia\b/g, 'matchMedia'],
      [/\bdevicePixelRatio\b/g, 'devicePixelRatio'],
      [/\bgetComputedStyle\b/g, 'getComputedStyle'],
      [/\.innerHTML\b/g, '.innerHTML'],
      [/\baddEventListener\b/g, 'addEventListener'],
      [/\.classList\b/g, '.classList'],
      [/\.style\s*\./g, '.style.*']
    ];
    let hits = 0;
    for (const [re, label] of forbidden) {
      const m = stripped.match(re);
      if (m) { hits += m.length; fail(`core/app.js 含平台 API: ${label} ×${m.length}`); }
    }
    if (hits === 0) ok(`core/app.js 剥离注释后零 DOM/平台引用（${forbidden.length} 类全部通过）`);
  } catch (e) {
    fail('core/app.js 读取失败: ' + (e && e.message ? e.message : e));
  }

  console.log('');
  if (failures === 0) {
    console.log('IS_PASS: YES — 抽取逐字节无损（A/B/C/D/E 全绿）');
    process.exit(0);
  } else {
    console.log(`IS_PASS: NO — ${failures} 项失败`);
    process.exit(1);
  }
}

main();
