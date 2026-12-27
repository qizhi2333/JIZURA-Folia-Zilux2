#!/usr/bin/env node
/**
 * tools/bg-selftest-check.mjs —— 自定义背景真实渲染 / 性能验收
 * 用法：node tools/bg-selftest-check.mjs
 * 退出码：0 = 全部通过；1 = 有失败项；2 = 环境/启动失败
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const MAIN = resolve(__dirname, 'bg-selftest', 'main.cjs');
const OUT_DIR = resolve(ROOT, '.bg-check');

const CANDIDATES = [process.env.JZ_ELECTRON_EXE || '', resolve(ROOT, '.build-tools', 'electron-runtime', 'electron.exe')].filter(Boolean);
let electronBin = null;
for (const c of CANDIDATES) if (existsSync(c)) { electronBin = c; break; }
if (!electronBin) {
  try {
    const r = (await import('node:module')).createRequire(import.meta.url)('electron');
    if (typeof r === 'string' && existsSync(r)) electronBin = r;
  } catch { /* ignore */ }
}
if (!electronBin) { console.error('✗ 找不到 Electron 运行时'); process.exit(2); }
if (!existsSync(MAIN)) { console.error('✗ 缺少 harness：' + MAIN); process.exit(2); }

const VIDEO = process.argv.includes('--video');
const IMAGE = process.argv.includes('--image');
const env = { ...process.env, JZ_BG_VIDEO: VIDEO ? '1' : '0', JZ_BG_IMAGE: IMAGE ? '1' : '0' };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBin, [MAIN], { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
let out = '';
let err = '';
child.stdout.on('data', (d) => { out += d.toString('utf8'); });
child.stderr.on('data', (d) => { err += d.toString('utf8'); });
child.on('error', (e) => { console.error('✗ 启动失败：' + e.message); process.exit(2); });
child.on('exit', () => {
  const m = out.match(/JZ_BG_SELFTEST (\{[\s\S]*?\})\s*(?:\n|$)/);
  if (!m) {
    console.error('✗ 未捕获 JZ_BG_SELFTEST');
    if (err) console.error(err.slice(0, 3000));
    process.exit(2);
  }
  let r;
  try { r = JSON.parse(m[1]); } catch (e) { console.error('✗ 结果解析失败：' + e.message); process.exit(2); }
  mkdirSync(OUT_DIR, { recursive: true });
  const f = resolve(OUT_DIR, IMAGE ? 'bg-image-selftest.json' : (VIDEO ? 'bg-video-selftest.json' : 'bg-selftest.json'));
  writeFileSync(f, JSON.stringify(r, null, 1), 'utf8');
  if (r.error) {
    console.error('✗ ' + r.error);
    if (r.console) for (const l of r.console) console.error('  ' + l);
    process.exit(2);
  }
  let bad = 0;
  console.log('\n== 自定义背景验收' + (IMAGE ? '（图片格式）' : VIDEO ? '（视频）' : '') + ' ==');
  for (const c of (r.checks || [])) {
    if (!c.pass) bad++;
    console.log((c.pass ? '  ✓ ' : '  ✗ ') + c.name + (c.detail ? '  [' + c.detail + ']' : ''));
  }
  if (r.perf) {
    const p = r.perf;
    console.log('\n== 性能（1280×720，无 GPU）==');
    if (p.nativeNoBg) console.log(`  native 无背景  p95 ${p.nativeNoBg.p95}ms  avg ${p.nativeNoBg.avg}ms`);
    if (p.nativeWithBg) console.log(`  native 有背景  p95 ${p.nativeWithBg.p95}ms  avg ${p.nativeWithBg.avg}ms`);
    if (p.foliaNoBg) console.log(`  Folia  无背景  p95 ${p.foliaNoBg.p95}ms  avg ${p.foliaNoBg.avg}ms`);
    if (p.foliaWithBg) console.log(`  Folia  有背景  p95 ${p.foliaWithBg.p95}ms  avg ${p.foliaWithBg.avg}ms`);
  }
  if (r.framePng && /^data:image\/png;base64,/.test(r.framePng)) {
    try {
      const f = resolve(OUT_DIR, 'video-frame.png');
      writeFileSync(f, Buffer.from(r.framePng.split(',')[1], 'base64'));
      console.log('  渲染帧截图：' + f);
    } catch (e) { /* ignore */ }
  }
  console.log('\n结果文件：' + f);
  process.exit(bad ? 1 : 0);
});
