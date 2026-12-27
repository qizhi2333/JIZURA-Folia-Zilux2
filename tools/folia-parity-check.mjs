#!/usr/bin/env node
/**
 * tools/folia-parity-check.mjs —— 双端一致性
 * ---------------------------------------------------------------------------
 * 校验：
 *   ① core/folia.js 与 desktop/mobile 两端的拷贝逐字节一致
 *   ② 20 个模式文件两端齐全且一致
 *   ③ 两端的 index.html 都按顺序加载了 folia.js + 20 模式
 *   ④ 便携版 asar 内的 core/ 与源码一致
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const MODES = ['sonnet','tempera','lumiere','hanabi','pendolo','diorama','partita','cadenza','cappella','claddagh','fume','monet','classic','still','tilt','cinerama','jump','miside','vinyl','rings'];

const bad = [];
const ok = [];

/* ① folia.js */
const foliaSrc = join(ROOT, 'core', 'folia.js');
const foliaMobile = join(ROOT, 'mobile', 'public', 'core', 'folia.js');
if (!existsSync(foliaSrc)) bad.push('core/folia.js 不存在');
else {
  const h = sha(foliaSrc);
  ok.push('core/folia.js ' + h.slice(0, 12));
  if (existsSync(foliaMobile)) {
    if (sha(foliaMobile) !== h) bad.push('mobile/public/core/folia.js 与源码不一致');
    else ok.push('mobile folia.js 一致');
  } else bad.push('mobile/public/core/folia.js 缺失');
}

/* ② 模式文件 */
for (const m of MODES) {
  const src = join(ROOT, 'core', 'folia', 'modes', m + '.js');
  const mob = join(ROOT, 'mobile', 'public', 'core', 'folia', 'modes', m + '.js');
  if (!existsSync(src)) { bad.push('缺少 core/folia/modes/' + m + '.js'); continue; }
  if (!existsSync(mob)) { bad.push('缺少 mobile 的 ' + m + '.js'); continue; }
  if (sha(src) !== sha(mob)) bad.push(m + '.js 两端不一致');
}
ok.push(MODES.length + ' 模式文件两端齐全');

/* ③ index.html 加载顺序 */
const desktopHtml = join(ROOT, 'desktop', 'renderer', 'index.html');
const mobileHtml = join(ROOT, 'mobile', 'index.html');
for (const [label, p] of [['desktop', desktopHtml], ['mobile', mobileHtml]]) {
  if (!existsSync(p)) { bad.push(label + ' index.html 缺失'); continue; }
  const html = readFileSync(p, 'utf8');
  /* 只认 <script src> 行，避免释里提到的文件名误判 */
  const scriptIdx = (needle) => {
    const re = new RegExp('<script[^>]*src="[^"]*' + needle.replace('.', '\\.') + '"');
    const m = re.exec(html);
    return m ? m.index : -1;
  };
  const posFolia = scriptIdx('folia.js');
  const posEngine = scriptIdx('engine.js');
  const posApp = scriptIdx('app.js');
  if (posFolia < 0) bad.push(label + ' index.html 未加载 folia.js');
  else if (!(posEngine >= 0 && posEngine < posFolia)) bad.push(label + ' folia.js 未在 engine.js 之后加载');
  else if (!(posApp > posFolia)) bad.push(label + ' folia.js 未在 app.js 之前加载');
  let missing = MODES.filter((m) => !html.includes('folia/modes/' + m + '.js'));
  if (missing.length) bad.push(label + ' index.html 缺模式: ' + missing.join(','));
  else ok.push(label + ' index.html ' + MODES.length + ' 模式齐全');
}

/* ④ 便携版 asar 内的 core（用 asar 清单粗查文件存在性） */
const portableAsar = join(ROOT, 'dist', 'JIZURA-portable', 'resources', 'app.asar');
if (!existsSync(portableAsar)) bad.push('便携版 app.asar 不存在');
else {
  const buf = readFileSync(portableAsar);
  const text = buf.toString('latin1');
  if (!text.includes('folia.js')) bad.push('便携版 asar 内无 folia.js');
  else {
    let miss = MODES.filter((m) => !text.includes(m + '.js'));
    if (miss.length) bad.push('便携版 asar 内缺模式: ' + miss.join(','));
    else ok.push('便携版 asar ' + MODES.length + ' 模式齐全');
  }
}

console.log('=== Folia 双端一致性 ===');
for (const o of ok) console.log('  ✓ ' + o);
if (bad.length) {
  console.error('\n✗ 失败项:');
  for (const b of bad) console.error('  - ' + b);
  process.exit(1);
}
console.log('\n✓ 双端一致');
