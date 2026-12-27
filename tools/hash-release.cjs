/* 输出 1.3.1 三份交付物的字节数与 SHA256（发布记录用）。 */
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
for (const name of [
  'JIZURA-Setup-1.3.3.exe',
  'JIZURA-portable-1.3.3.exe',
  'JIZURA-android-1.3.3.apk',
]) {
  const file = path.join(ROOT, 'dist', name);
  if (!fs.existsSync(file)) {
    console.log(name + '\tMISSING');
    process.exitCode = 1;
    continue;
  }
  const bytes = fs.statSync(file).size;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();
  console.log(`${name}\t${bytes}\t${hash}`);
}
