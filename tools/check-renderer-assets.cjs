/* 检查桌面包内 renderer / core 的关键样式与脚本是否齐备。 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..');
const p = path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar');
const files = asar.listPackage(p).map((s) => s.replace(/\\/g, '/'));

for (const want of [
  '/renderer/index.html',
  '/renderer/desktop.css',
  '/renderer/bg-ui.css',
  '/core/tokens.css',
  '/core/engine.js',
  '/core/app.js',
]) {
  console.log((files.includes(want) ? 'OK   ' : 'FAIL ') + want);
}

console.log('--- style-ish entries ---');
for (const f of files.filter((x) => /\.css$/i.test(x))) console.log(f);

const html = asar.extractFile(p, 'renderer/index.html').toString('utf8');
console.log('--- link tags ---');
for (const line of html.split(/\r?\n/)) {
  if (/<link[^>]+stylesheet/i.test(line)) console.log(line.trim());
}
