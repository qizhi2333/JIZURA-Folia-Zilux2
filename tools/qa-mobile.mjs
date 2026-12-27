#!/usr/bin/env node
/**
 * tools/qa-mobile.mjs —— 移动端运行时探针 runner
 * 启动 Electron 加载 mobile/dist，驱动真实 React 壳并回传结果。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MAIN = resolve(__dirname, 'qa-probe', 'mobile-main.cjs');
const OUT_DIR = resolve(__dirname, '.qa-out');

const require = createRequire(import.meta.url);
let electronBin = null;
try { electronBin = require('electron'); } catch (e) { console.error('✗ 未找到 electron'); process.exit(1); }
if (typeof electronBin !== 'string' || !existsSync(electronBin)) { console.error('✗ electron 不存在'); process.exit(1); }

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electronBin, [MAIN], { stdio: ['inherit', 'pipe', 'pipe'], env, windowsHide: true });

let outBuf = '';
child.stdout.on('data', (d) => { outBuf += d.toString('utf8'); });
child.stderr.on('data', (d) => { const s = d.toString('utf8'); if (!/GPU process|gpu_data_manager|Security Warning|unsafe-eval|electronjs\.org|renderer_init/.test(s)) process.stderr.write(s); });

child.on('exit', () => {
  const m = outBuf.match(/JZ_QA_MOBILE_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) { console.error('✗ 未捕获 JZ_QA_MOBILE_RESULT'); process.exit(2); }
  let parsed;
  try { parsed = JSON.parse(m[1]); } catch (e) { console.error('✗ JSON 解析失败：' + e.message); process.exit(2); }
  mkdirSync(OUT_DIR, { recursive: true });
  const f = resolve(OUT_DIR, 'qa-mobile.json');
  writeFileSync(f, JSON.stringify(parsed, null, 1), 'utf8');

  let pass = 0; let fail = 0; const failed = [];
  console.log('\n== QA 移动端运行时探针 ==');
  console.log(`  bootReady=${parsed.bootReady}  url=${parsed.url || ''}`);
  if (parsed.error) console.log('  ✗ error: ' + parsed.error);
  for (const [name, r] of Object.entries(parsed.results || {})) {
    if (r.ok) { pass++; console.log(`  ✓ ${name}  ${JSON.stringify(r.detail)}`); }
    else { fail++; failed.push(name); console.log(`  ✗ ${name}  ${JSON.stringify(r.detail)}`); }
  }
  if ((parsed.consoleErrors || []).length) {
    console.log(`  ⚠ renderer console errors (${parsed.consoleErrors.length}):`);
    parsed.consoleErrors.slice(0, 10).forEach((e) => console.log('    - ' + String(e).slice(0, 200)));
  }
  console.log(`\n  通过 ${pass} / 失败 ${fail}`);
  if (failed.length) console.log('  失败项：' + failed.join(', '));
  console.log('  结果已写出：' + f);
  process.exit(fail === 0 && parsed.ok ? 0 : 3);
});
child.on('error', (err) => { console.error('✗ 启动失败：' + err.message); process.exit(1); });
