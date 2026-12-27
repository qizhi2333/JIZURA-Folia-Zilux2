#!/usr/bin/env node
/**
 * tools/qa-perf-ab.mjs —— 桌面端「性能优化 A/B 对照」runner（**判定性能变化的首选手段**）
 * ===========================================================================
 * 用途
 *   比较「优化后」与「优化前」两份 legacy-ui 在**同一进程、同一时刻**的播放性能，
 *   抵消本机并发负载漂移。这是判断"某次改动是否真的改变帧率"的**可信方法**——
 *   单次 perf_playback / 前后两次独立运行都不可信（噪声 ±25%，详见 tools/qa-probe/main.cjs 注释）。
 *
 * 原理
 *   同一 Electron 进程内开两个窗口：
 *     A = tools/qa-perf/ab/renderer/index-opt.html   （当前 legacy-ui.js 的副本）
 *     B = tools/qa-perf/ab/renderer/index-deopt.html （重建的"优化前" legacy-ui.deopt.js）
 *   二者共用同一 core/，仅 legacy-ui 不同 → 差异只来自被测优化。
 *   逐轮**交替**采样（A,B → B,A → …），把负载漂移平均到两侧。
 *
 * 用法
 *   node tools/qa-perf-ab.mjs
 *     JZ_AB_ROUNDS=4      采样轮数（默认 4）
 *     JZ_AB_PLAY_MS=2500  每样本播放时长 ms（默认 2500）
 *     JZ_AB_MODE=normal   normal | zoomed（zoomed 放大时间轴，压测标签绘制路径）
 *
 * ★ 何时必须重跑（否则对照会失真）
 *   1) 改动 desktop/renderer/legacy-ui.js 之后 → **先** `node tools/qa-perf/make-ab.mjs`
 *      重新生成 A/B 副本，**再**跑本脚本。（ab/renderer 下是快照，不会自动跟随源码。）
 *   2) 改动 desktop/renderer/index.html 的脚本/样式引用之后同理。
 *   3) 重建"优化前"副本的规则见 tools/qa-perf/make-ab.mjs（依据内联注释忠实回退，非原始文件）。
 *
 * 判读口径
 *   比较 OPT vs DEOPT 的**中位数**；仅当差值超出两侧 [min,max] 区间时才认定有真实变化。
 *   经验：本沙箱内 |Δfps| < 5% 视为噪声内。参考值（4 轮×2.5s，normal）：60.40 vs 61.50（Δ −1.1，噪声内）。
 * ===========================================================================
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MAIN = resolve(__dirname, 'qa-perf', 'ab-probe.cjs');
const OUT_DIR = resolve(__dirname, '.qa-out');

const require = createRequire(import.meta.url);
let electronBin = null;
try { electronBin = require('electron'); } catch (e) { console.error('✗ 未找到 electron'); process.exit(1); }
if (typeof electronBin !== 'string' || !existsSync(electronBin)) { console.error('✗ electron 可执行文件不存在：' + electronBin); process.exit(1); }

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electronBin, [MAIN], { stdio: ['inherit', 'pipe', 'pipe'], env, windowsHide: true });

let outBuf = '';
child.stdout.on('data', (d) => { outBuf += d.toString('utf8'); });
child.stderr.on('data', (d) => { const s = d.toString('utf8'); if (!/GPU process|gpu_data_manager|console-message|Security Warning|unsafe-eval|electronjs\.org|renderer_init|DevTools/.test(s)) process.stderr.write(s); });

child.on('exit', () => {
  const m = outBuf.match(/JZ_AB_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) { console.error('✗ 未捕获 JZ_AB_RESULT'); process.exit(2); }
  let parsed;
  try { parsed = JSON.parse(m[1]); } catch (e) { console.error('✗ 结果 JSON 解析失败：' + e.message); process.exit(2); }
  mkdirSync(OUT_DIR, { recursive: true });
  const f = resolve(OUT_DIR, 'qa-perf-ab.json');
  writeFileSync(f, JSON.stringify(parsed, null, 1), 'utf8');
  if (parsed.error) { console.log('✗ error: ' + parsed.error); process.exit(3); }
  console.log('\n== 性能优化 A/B 对照 ==');
  console.log('  boot:', JSON.stringify(parsed.boot));
  console.log('  OPT  (优化后) stat:', JSON.stringify(parsed.opt.stat));
  console.log('  DEOPT(优化前) stat:', JSON.stringify(parsed.deopt.stat));
  console.log('  Δ(opt-deopt):', JSON.stringify(parsed.delta));
  console.log('  OPT  samples fps:', parsed.opt.samples.map((s) => s.fps).join(', '), ' gcs/s:', parsed.opt.samples.map((s) => s.getComputedStylePerSec).join(', '));
  console.log('  DEOPT samples fps:', parsed.deopt.samples.map((s) => s.fps).join(', '), ' gcs/s:', parsed.deopt.samples.map((s) => s.getComputedStylePerSec).join(', '));
  console.log('  结果已写出：' + f);
  process.exit(parsed.ok ? 0 : 3);
});
child.on('error', (err) => { console.error('✗ 启动 electron 失败：' + err.message); process.exit(1); });
