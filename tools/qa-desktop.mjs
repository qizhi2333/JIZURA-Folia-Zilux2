#!/usr/bin/env node
/**
 * tools/qa-desktop.mjs —— QA 桌面验收探针 runner
 * ---------------------------------------------------------------------------
 * 启动 Electron 跑 tools/qa-probe/main.cjs，解析 JZ_QA_RESULT 一行 JSON 并落盘。
 * 不修改任何被测代码。
 *
 * 用法：
 *   node tools/qa-desktop.mjs                 # app:// 协议
 *   node tools/qa-desktop.mjs --file-protocol # file:// 协议
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MAIN = resolve(__dirname, 'qa-probe', 'main.cjs');
const OUT_DIR = resolve(__dirname, '.qa-out');

const require = createRequire(import.meta.url);
let electronBin = null;
try { electronBin = require('electron'); } catch (e) {
  console.error('✗ 未找到 electron，请先在仓库根 npm install');
  process.exit(1);
}
if (typeof electronBin !== 'string' || !existsSync(electronBin)) {
  console.error('✗ electron 可执行文件不存在：' + electronBin);
  process.exit(1);
}

const extra = process.argv.slice(2).filter((a) => a !== '--');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;   // ★ 本机预设该变量会让 electron 退化为 node

const child = spawn(electronBin, [MAIN, ...extra], { stdio: ['inherit', 'pipe', 'pipe'], env, windowsHide: true });

let outBuf = '';
child.stdout.on('data', (d) => { outBuf += d.toString('utf8'); });
child.stderr.on('data', (d) => { const s = d.toString('utf8'); if (!/GPU process|gpu_data_manager|console-message|Security Warning|unsafe-eval|electronjs\.org|renderer_init/.test(s)) process.stderr.write(s); });

child.on('exit', () => {
  const m = outBuf.match(/JZ_QA_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) { console.error('✗ 未捕获 JZ_QA_RESULT'); process.exit(2); }
  let parsed;
  try { parsed = JSON.parse(m[1]); } catch (e) { console.error('✗ 结果 JSON 解析失败：' + e.message); process.exit(2); }
  mkdirSync(OUT_DIR, { recursive: true });
  const tag = extra.includes('--file-protocol') ? 'file' : 'app';
  const f = resolve(OUT_DIR, `qa-${tag}.json`);
  writeFileSync(f, JSON.stringify(parsed, null, 1), 'utf8');

  // 紧凑摘要
  const groups = { renderer: parsed.results || {}, main: parsed.main || {} };
  let pass = 0; let fail = 0; const failed = [];
  console.log(`\n== QA 桌面探针 [${parsed.protocol}] ==`);
  console.log(`  bootReady=${parsed.bootReady}  secureContext=${parsed.secureContext}  url=${parsed.url || ''}`);
  if (parsed.error) console.log('  ✗ error: ' + parsed.error);
  for (const [g, obj] of Object.entries(groups)) {
    for (const [name, r] of Object.entries(obj)) {
      if (r.ok) { pass++; console.log(`  ✓ ${g}.${name}`); }
      else { fail++; failed.push(`${g}.${name}`); console.log(`  ✗ ${g}.${name}  ${JSON.stringify(r.detail)}`); }
    }
  }
  console.log(`\n  通过 ${pass} / 失败 ${fail}`);
  if (failed.length) console.log('  失败项：' + failed.join(', '));
  console.log('  结果已写出：' + f);
  process.exit(fail === 0 && parsed.ok ? 0 : 3);
});

child.on('error', (err) => { console.error('✗ 启动 electron 失败：' + err.message); process.exit(1); });
