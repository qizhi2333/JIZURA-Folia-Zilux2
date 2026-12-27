#!/usr/bin/env node
/**
 * tools/qa-perf.mjs —— 桌面端「性能优化回归」专项探针 runner
 * ---------------------------------------------------------------------------
 * 启动 Electron 跑 tools/qa-perf/main.cjs，解析 JZ_PERF_RESULT 一行 JSON 并落盘。
 * 不修改任何被测代码。
 *
 * 用法：
 *   node tools/qa-perf.mjs [--file-protocol]
 *   环境变量 JZ_PERF_SAMPLES=N 控制采样次数（默认 5）
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MAIN = resolve(__dirname, 'qa-perf', 'main.cjs');
const OUT_DIR = resolve(__dirname, '.qa-out');

const require = createRequire(import.meta.url);
let electronBin = null;
try { electronBin = require('electron'); } catch (e) {
  console.error('✗ 未找到 electron'); process.exit(1);
}
if (typeof electronBin !== 'string' || !existsSync(electronBin)) { console.error('✗ electron 可执行文件不存在：' + electronBin); process.exit(1); }

const extra = process.argv.slice(2).filter((a) => a !== '--');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBin, [MAIN, ...extra], { stdio: ['inherit', 'pipe', 'pipe'], env, windowsHide: true });

let outBuf = '';
child.stdout.on('data', (d) => { outBuf += d.toString('utf8'); });
child.stderr.on('data', (d) => { const s = d.toString('utf8'); if (!/GPU process|gpu_data_manager|console-message|Security Warning|unsafe-eval|electronjs\.org|renderer_init|DevTools/.test(s)) process.stderr.write(s); });

child.on('exit', () => {
  const m = outBuf.match(/JZ_PERF_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) { console.error('✗ 未捕获 JZ_PERF_RESULT'); process.exit(2); }
  let parsed;
  try { parsed = JSON.parse(m[1]); } catch (e) { console.error('✗ 结果 JSON 解析失败：' + e.message); process.exit(2); }
  mkdirSync(OUT_DIR, { recursive: true });
  const tag = extra.includes('--file-protocol') ? 'file' : 'app';
  const f = resolve(OUT_DIR, `qa-perf-${tag}.json`);
  writeFileSync(f, JSON.stringify(parsed, null, 1), 'utf8');

  console.log(`\n== QA 性能探针 [${parsed.protocol}]  采样 ${parsed.samples} 次 ==`);
  console.log(`  bootReady=${parsed.bootReady}  url=${parsed.url || ''}`);
  if (parsed.error) console.log('  ✗ error: ' + parsed.error);
  const r = parsed.results || {};
  for (const [name, v] of Object.entries(r)) {
    if (name === 'perf_samples') {
      console.log(`  ✓ ${name}`);
      console.log('      fps: ' + v.detail.samples.map((s) => s.fps).join(', ') + `  (avg ${v.detail.fpsAvg} / min ${v.detail.fpsMin} / max ${v.detail.fpsMax})`);
      console.log(`      tickAvgMs avg=${v.detail.tickAvgMsAvg}  tickMaxMs(max)=${v.detail.tickMaxMsMax}`);
      console.log(`      viewMsPerSec avg=${v.detail.viewMsPerSecAvg}  timelineMsPerSec avg=${v.detail.timelineMsPerSecAvg}  otherMsPerSec avg=${v.detail.otherMsPerSecAvg}`);
      console.log(`      drawCallsPerSec avg=${v.detail.drawCallsPerSecAvg}`);
    } else {
      console.log(`  ${v.ok ? '✓' : '✗'} ${name}  ${v.ok ? '' : JSON.stringify(v.detail)}`);
    }
  }
  if (parsed.resize) console.log('  resize → ' + JSON.stringify(parsed.resize));
  console.log('  结果已写出：' + f);
  const allOk = parsed.ok && Object.values(r).every((v) => v.ok);
  process.exit(allOk ? 0 : 3);
});

child.on('error', (err) => { console.error('✗ 启动 electron 失败：' + err.message); process.exit(1); });
