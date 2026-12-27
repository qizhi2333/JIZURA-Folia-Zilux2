#!/usr/bin/env node
/**
 * tools/folia-perf-check.mjs —— 20 个 Folia 模式的逐帧真实耗时基准
 * ---------------------------------------------------------------------------
 * 目的：找出「哪几个模式卡」，而不是凭感觉猜。
 *
 * 在真实 Electron 渲染进程里（与产品同一条 core/ 加载链）对每个模式：
 *   · 在 1280×720 预览尺寸下连续渲染 N 帧（覆盖 0..12s，含入场/保持/退场）
 *   · 记录每帧 Renderer.frame 的耗时，统计 avg / p95 / max
 *   · 再跑一遍 fast=1（预览降级路径），给出降级后的耗时与收益
 *
 * 判定口径（60fps 预算 16.7ms）：
 *   avg  > 16.7ms 或 p95 > 25ms → 该模式在弱机上会掉帧
 *
 * 用法：node tools/folia-perf-check.mjs [--frames 120] [--out DIR]
 * 退出码：0 = 跑完（不因慢而失败，慢是数据）；2 = 环境/启动失败
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MAIN = resolve(__dirname, 'folia-perf', 'main.cjs');
const OUT_DIR = resolve(__dirname, '.qa-out');

const args = process.argv.slice(2);
const framesIdx = args.indexOf('--frames');
const FRAMES = framesIdx >= 0 ? parseInt(args[framesIdx + 1], 10) || 120 : 120;
const PROFILE = args.includes('--profile');
const OPS = args.includes('--ops');
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? resolve(args[outIdx + 1]) : resolve(ROOT, '.folia-perf');

const CANDIDATES = [
  process.env.JZ_ELECTRON_EXE || '',
  resolve(ROOT, '.build-tools', 'electron-runtime', 'electron.exe'),
].filter(Boolean);
let electronBin = null;
for (const c of CANDIDATES) if (existsSync(c)) { electronBin = c; break; }
if (!electronBin) {
  try {
    const r = (await import('node:module')).createRequire(import.meta.url)('electron');
    if (typeof r === 'string' && existsSync(r)) electronBin = r;
  } catch { /* ignore */ }
}
if (!electronBin) {
  console.error('✗ 找不到 Electron 运行时（设置 JZ_ELECTRON_EXE，或先构建便携版）');
  process.exit(2);
}
if (!existsSync(MAIN)) {
  console.error('✗ 缺少 harness：' + MAIN);
  process.exit(2);
}

const env = { ...process.env, JZ_PERF_FRAMES: String(FRAMES), JZ_PERF_OUT: OUT, JZ_PERF_PROFILE: PROFILE ? '1' : '0', JZ_PERF_OPS: OPS ? '1' : '0' };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBin, [MAIN], { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
let out = '';
let err = '';
child.stdout.on('data', (d) => { out += d.toString('utf8'); });
child.stderr.on('data', (d) => { err += d.toString('utf8'); });
child.on('error', (e) => { console.error('✗ 启动失败：' + e.message); process.exit(2); });

child.on('exit', () => {
  const m = out.match(/JZ_FOLIA_PERF (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) {
    console.error('✗ 未捕获 JZ_FOLIA_PERF');
    if (err) console.error(err.slice(0, 3000));
    process.exit(2);
  }
  let r;
  try { r = JSON.parse(m[1]); } catch (e) { console.error('✗ 结果解析失败：' + e.message); process.exit(2); }
  mkdirSync(OUT, { recursive: true });
  const f = resolve(OUT, 'folia-perf.json');
  writeFileSync(f, JSON.stringify(r, null, 1), 'utf8');

  if (r.error) { console.error('✗ ' + r.error); process.exit(2); }

  if (r.profile || r.ops) {
    if (r.ops) {
      console.log('\n== Folia 慢模式 Canvas2D 调用次数（' + r.width + '×' + r.height + '，' + r.frames + ' 帧）==');
      for (const m of r.ops.modes) {
        console.log('\n  [' + m.id + ']  ' + m.msPerFrame + ' ms/帧');
        const e = Object.entries(m.ops).filter(([, v]) => v > 0.05).sort((a, b) => b[1] - a[1]);
        for (const [k, v] of e) console.log('    ' + k.padEnd(22) + v.toString().padStart(8) + ' /帧');
      }
      const f2 = resolve(OUT, 'folia-ops.json');
      mkdirSync(OUT, { recursive: true });
      writeFileSync(f2, JSON.stringify(r, null, 1), 'utf8');
      console.log('\n  结果已写出：' + f2);
      process.exit(0);
    }
    console.log('\n== Folia 慢模式耗时拆解（' + r.width + '×' + r.height + '，' + r.frames + ' 帧）==');
    for (const m of r.profile.modes) {
      console.log('\n  [' + m.id + ']  ' + m.totalMsPerFrame + ' ms/帧   shadowBlur文本=' + m.shadowTextsPerFrame + '/帧   filter=' + m.filterOpsPerFrame + '/帧');
      for (const f of m.fns) {
        if (f.msPerFrame < 0.05) continue;
        console.log('    ' + f.k.padEnd(11) + f.perFrame.toString().padStart(7) + ' 次/帧  ' +
          f.msPerFrame.toFixed(2).padStart(7) + ' ms/帧  ' + f.ratio.toFixed(1).padStart(5) + '%');
      }
    }
    const f = resolve(OUT, 'folia-profile.json');
    mkdirSync(OUT, { recursive: true });
    writeFileSync(f, JSON.stringify(r, null, 1), 'utf8');
    console.log('\n  结果已写出：' + f);
    process.exit(0);
  }

  console.log('\n== Folia 逐模式帧耗时（' + r.width + '×' + r.height + '，' + r.frames + ' 帧/模式）==');
  console.log('  预算：60fps = 16.7ms/帧；avg 超过即掉帧\n');
  console.log('  ' + 'mode'.padEnd(10) + 'avg'.padStart(8) + 'p95'.padStart(8) + 'max'.padStart(8) +
    'fast-avg'.padStart(10) + '  判定');
  console.log('  ' + '-'.repeat(62));
  const slow = [];
  for (const m of r.modes) {
    const f2 = m.avg > 16.7 || m.p95 > 25;
    if (f2) slow.push(m.id);
    console.log('  ' + m.id.padEnd(10) +
      m.avg.toFixed(1).padStart(8) +
      m.p95.toFixed(1).padStart(8) +
      m.max.toFixed(1).padStart(8) +
      (m.fastAvg == null ? '-' : m.fastAvg.toFixed(1)).padStart(10) +
      '  ' + (f2 ? '⚠ 慢' : 'ok'));
  }
  console.log('');
  if (slow.length) {
    console.log('  慢模式：' + slow.join('、'));
  } else {
    console.log('  全部在预算内');
  }
  console.log('  结果已写出：' + f);
  process.exit(0);
});
