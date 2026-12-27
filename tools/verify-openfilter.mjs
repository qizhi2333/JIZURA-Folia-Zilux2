#!/usr/bin/env node
/**
 * tools/verify-openfilter.mjs —— 校验桌面「打开文件」对话框的过滤器
 * 直接 require desktop/ipc-file.js 里的 filtersFromAccept（不启动 Electron），
 * 确认 image/* 展开成真实扩展名、jpg 在列表里。
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(join(ROOT, 'desktop', 'ipc-file.js'), 'utf8');

/* 只抽 MIME_EXTS + filtersFromAccept，避开 electron 依赖 */
const start = SRC.indexOf('/* MIME 通配 → 扩展名');
const end = SRC.indexOf('function defaultPath');
if (start < 0 || end < 0) { console.error('✗ 无法定位 filtersFromAccept'); process.exit(2); }
const snippet = SRC.slice(start, end);
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(snippet + '\nthis.__f = filtersFromAccept;', sandbox);
const f = sandbox.__f;

let failures = 0;
const ok = (m) => console.log('  ✓ ' + m);
const bad = (m) => { failures++; console.error('  ✗ ' + m); };

console.log('== 打开文件过滤器 ==');
const one = f('image/*,video/*');
const exts = one[0] && one[0].extensions ? one[0].extensions : [];
console.log('  ' + JSON.stringify(one));

for (const e of ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'mp4', 'webm', 'mov']) {
  if (exts.includes(e)) ok('包含 .' + e);
  else bad('缺少 .' + e);
}
if (one.some((x) => x.name === '所有文件')) ok('保留「所有文件」兜底');
else bad('缺少「所有文件」兜底');
if (exts.includes('*')) bad('过滤器退化成「所有文件」——image/* 没被展开');
else ok('未退化：image/* 已展开为具体扩展名');

console.log('');
if (failures) { console.error('✗ 失败 ' + failures + ' 项'); process.exit(1); }
console.log('✓ 文件选择器允许选 JPG');
