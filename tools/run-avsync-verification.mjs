#!/usr/bin/env node
/**
 * tools/run-avsync-verification.mjs —— 跑完整验证并把真实结果写进 VERIFICATION.txt
 * ---------------------------------------------------------------------------
 * 顺序（每一道都记录：命令 / 退出码 / 原始 stdout 摘要）：
 *   1. 语法检查（core/app.js / core/folia.js / legacy-ui.js）
 *   2. 音画同步自检（21 项）
 *   3. 冒烟（24 项）
 *   4. Folia 20 模式渲染（确定性 + 随机隔离）
 *   5. 原生隔离（200 次 omakase）
 *   6. 双端一致
 *   7. Folia 导出链路
 *   8. 回滚实测（改回原文 → 校验哈希 → 再改回修改版）
 *
 * 用法：node tools/run-avsync-verification.mjs [--skip-folia]
 */
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT = join(ROOT, '.avsync-fix');
const VER = join(OUT, 'VERIFICATION.txt');
const skipFolia = process.argv.includes('--skip-folia');

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();
const lines = [];
const records = [];

function log(s) { console.log(s); lines.push(s); }

function run(label, cmd, args, opts = {}) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: opts.timeout || 300000 });
  const ms = Date.now() - t0;
  const code = r.status == null ? -1 : r.status;
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  const tail = out.split('\n').slice(-(opts.tail || 30)).join('\n');
  const ok = code === 0;
  log('');
  log('------------------------------------------------------------');
  log('$ ' + cmd + ' ' + args.join(' '));
  log('exit=' + code + '  耗时=' + ms + 'ms  ' + (ok ? 'PASS' : 'FAIL'));
  if (tail) {
    log('--- 输出（末尾 ' + (opts.tail || 30) + ' 行）---');
    log(tail);
  }
  records.push({ label, cmd: cmd + ' ' + args.join(' '), exit: code, ms, ok });
  return { code, out, ok };
}

/* ------------------------------------------------------------ 标题与清单 */
log('音画同步修复 —— 验证记录');
log('生成时间: ' + new Date().toISOString());
log('Node: ' + process.version + '  平台: ' + process.platform + ' ' + process.arch);
log('');
log('== 改动文件（sha256）==');
const MANIFEST = join(OUT, 'modified', 'MANIFEST_MODIFIED.json');
if (existsSync(MANIFEST)) {
  const m = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  for (const f of m) {
    if (f.missing) continue;
    log((f.hasBaseline ? '[改] ' : '[新] ') + f.rel.padEnd(46) + f.bytes + 'B  ' + f.sha256);
  }
}

/* ------------------------------------------------------------ 1. 语法 */
log('');
log('== 1. 语法检查 ==');
let okAll = true;
for (const rel of ['core/app.js', 'core/folia.js', 'desktop/renderer/legacy-ui.js', 'tools/avsync-selftest.mjs', 'tools/patch-legacy-ui.mjs']) {
  if (!existsSync(join(ROOT, rel))) { log('SKIP ' + rel); continue; }
  const r = run('syntax:' + rel, process.execPath, ['--check', rel], { tail: 5 });
  okAll = okAll && r.ok;
}

/* ------------------------------------------------------------ 2. 同步自检 */
log('');
log('== 2. 音画同步 / 歌词时序自检（21 项）==');
{
  const r = run('avsync-selftest', process.execPath, ['tools/avsync-selftest.mjs'], { tail: 28 });
  okAll = okAll && r.ok;
}

/* ------------------------------------------------------------ 3. 冒烟 */
log('');
log('== 3. core 加载冒烟（24 项）==');
{
  const r = run('smoke-load', process.execPath, ['tools/smoke-load.mjs'], { tail: 8 });
  okAll = okAll && r.ok;
}

/* ------------------------------------------------------------ 4~7. Folia */
if (!skipFolia) {
  log('');
  log('== 4. Folia 20 模式渲染 + 确定性 + 随机隔离 ==');
  {
    const r = run('folia-render-check', process.execPath, ['tools/folia-render-check.mjs'], { tail: 26 });
    okAll = okAll && r.ok;
  }
  log('');
  log('== 5. 原生随机隔离（200 次 omakase）+ 手动混入 ==');
  {
    const r = run('folia-native-check', process.execPath, ['tools/folia-native-check.mjs'], { tail: 12 });
    okAll = okAll && r.ok;
  }
  log('');
  log('== 6. 双端核心文件一致性 ==');
  {
    const r = run('folia-parity-check', process.execPath, ['tools/folia-parity-check.mjs'], { tail: 12 });
    okAll = okAll && r.ok;
  }
  log('');
  log('== 7. Folia 导出链路（真出 MP4）==');
  {
    const r = run('folia-export-check', process.execPath, ['tools/folia-export-check.mjs'], { tail: 14, timeout: 600000 });
    okAll = okAll && r.ok;
  }
} else {
  log('');
  log('== 4~7. Folia 回归：本次跳过（--skip-folia）==');
}

/* ------------------------------------------------------------ 8. 回滚实测 */
log('');
log('== 8. 回滚实测（modified → original → 校验 → 再应用 modified）==');
{
  const rel = 'core/app.js';
  const modPath = join(OUT, 'modified', rel);
  const origPath = join(OUT, 'original', rel);
  const livePath = join(ROOT, rel);
  let ok = true;
  let detail = '';
  if (!existsSync(modPath) || !existsSync(origPath)) {
    ok = false; detail = '缺少 modified 或 original 副本';
  } else {
    const modSha = sha(modPath);
    const origSha = sha(origPath);
    copyFileSync(origPath, livePath);
    const restoredSha = sha(livePath);
    const syntax = spawnSync(process.execPath, ['--check', rel], { cwd: ROOT, encoding: 'utf8' });
    copyFileSync(modPath, livePath);
    const reappliedSha = sha(livePath);
    ok = restoredSha === origSha && reappliedSha === modSha && syntax.status === 0;
    detail = [
      'modified  sha256=' + modSha,
      'original  sha256=' + origSha,
      'restored  sha256=' + restoredSha + (restoredSha === origSha ? '  ✓ 与原文一致' : '  ✗'),
      'restored 语法检查 exit=' + syntax.status,
      'reapplied sha256=' + reappliedSha + (reappliedSha === modSha ? '  ✓ 已恢复修改版' : '  ✗'),
    ].join('\n');
  }
  log('');
  log('$ cp .avsync-fix/original/' + rel + ' ' + rel + ' && sha256 校验 && cp .avsync-fix/modified/' + rel + ' ' + rel);
  log(detail);
  log('结论: ' + (ok ? 'PASS（回滚可精确还原原始字节，且可再应用）' : 'FAIL'));
  records.push({ label: 'rollback:' + rel, cmd: 'cp original → verify → cp modified', exit: ok ? 0 : 1, ms: 0, ok });
  okAll = okAll && ok;
}

/* ------------------------------------------------------------ 汇总 */
log('');
log('============================================================');
log('汇总：' + records.filter((r) => r.ok).length + '/' + records.length + ' 项通过');
for (const r of records) log('  ' + (r.ok ? '✓' : '✗') + ' ' + r.label + '  (exit=' + r.exit + ', ' + r.ms + 'ms)');
log('');
log('总判定: ' + (okAll ? 'ALL PASS' : 'HAS FAILURE'));

/* 追加到 VERIFICATION.txt（保留 make-avsync-package 写的头部） */
const head = existsSync(VER) ? readFileSync(VER, 'utf8') : '';
writeFileSync(VER, head + '\n\n' + lines.join('\n') + '\n', 'utf8');
console.log('\n已写入 ' + VER);
process.exit(okAll ? 0 : 1);
