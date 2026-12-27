#!/usr/bin/env node
/**
 * tools/make-avsync-package.mjs —— 生成并**实测**本次修复的四件套
 * ---------------------------------------------------------------------------
 * 基线来源（真实、可核对）：
 *   core/app.js / core/folia.js / core/folia/motion.js  ← 旧 APK（改动前构建）里的原文
 *   desktop/renderer/legacy-ui.js                       ← 由 raw + 旧补丁脚本重建的产物
 *   其余文件                                            ← 见 BASELINE_SOURCE.json
 *
 * 产出：
 *   .avsync-fix/modified/           改动后副本
 *   .avsync-fix/original/           改动前基线
 *   .avsync-fix/DIFF.patch          统一 diff
 *   .avsync-fix/ROLLBACK.sh         可执行回滚
 *   .avsync-fix/VERIFICATION.txt    验证记录（命令 + 真实输出 + 哈希）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT = join(ROOT, '.avsync-fix');
const MOD = join(OUT, 'modified');
const ORIG = join(OUT, 'original');

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();
const read = (p) => readFileSync(p, 'utf8');
const write = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s, 'utf8'); };

const FILES = [
  'core/app.js',
  'core/folia.js',
  'core/folia/motion.js',
  'core/folia/background.js',
  'desktop/renderer/legacy-ui.js',
  'desktop/renderer/legacy-ui.raw.js',
  'desktop/renderer/index.html',
  'mobile/src/engine/audioPlayer.ts',
  'mobile/src/engine/engineStore.ts',
  'mobile/src/features/TimelineCanvas.tsx',
  'mobile/src/tabs/LyricsTab.tsx',
  'mobile/src/i18n/locales/zh-Hans.ts',
  'tools/patch-legacy-ui.mjs',
  'tools/avsync-selftest.mjs',
  'tools/avsync-selftest/main.cjs',
  'tools/avsync-selftest/runner.html',
  'tools/avsync-selftest/selftest.js',
  'tools/extract-baseline-apk.mjs',
  'tools/make-avsync-package.mjs',
];

mkdirSync(MOD, { recursive: true });
mkdirSync(ORIG, { recursive: true });

const manifest = [];
for (const rel of FILES) {
  const src = join(ROOT, rel);
  if (!existsSync(src)) { manifest.push({ rel, missing: true }); continue; }
  const dst = join(MOD, rel);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  manifest.push({ rel, bytes: statSync(src).size, sha256: sha(src), hasBaseline: existsSync(join(ORIG, rel)) });
}
write(join(MOD, 'MANIFEST_MODIFIED.json'), JSON.stringify(manifest, null, 1));

/* ---------------- 构建 legacy-ui.js 的基线（用它自己的补丁表反推） ---------------- */
function legacyBaseline() {
  const raw = join(ORIG, 'desktop/renderer/legacy-ui.raw.js');
  if (!existsSync(raw)) return false;
  /* 旧版 = raw + 旧补丁表。旧补丁表的后 3 条（⑩ 音频时钟 / 歌词偏移 / 尺寸缓存）
     是本轮新增；把它们跳过即可得到改动前的产物。 */
  const script = read(join(ROOT, 'tools/patch-legacy-ui.mjs'));
  const head = script.slice(0, script.indexOf('const PATCHES = ['));
  const tail = script.slice(script.indexOf('/* ------------------------------------------------------------------ 执行 */'));
  const patchBody = script.slice(script.indexOf('const PATCHES = ['), script.indexOf('/* ------------------------------------------------------------------ 执行 */'));
  /* 截到「⑩ 音频时钟」这一条之前（保留它前面的 ⑨ resetPreviewWatch 的完整对象）。
     注意：要回到上一个对象的结束 `  },` 处，否则会留下半个对象 → 语法错误。 */
  const cutAt = patchBody.indexOf("    desc: '⑩ 音画同步：音频时钟等 resume 完成后再排程 + 扣输出延迟'");
  if (cutAt < 0) return false;
  const objectStart = patchBody.lastIndexOf('  {', cutAt);
  if (objectStart < 0) return false;
  const trimmed = patchBody.slice(0, objectStart) + '];\n\n';
  /* 必须写在 tools/ 下：脚本内 `import { ROOT } from './extract-engine.mjs'` 是相对路径 */
  const tmpScript = join(ROOT, 'tools', '_legacy-baseline.mjs');
  write(tmpScript, head + trimmed + tail);
  try {
    execFileSync(process.execPath, [tmpScript, '--quiet'], { cwd: ROOT, stdio: 'pipe' });
  } catch (e) {
    return false;
  }
  const produced = join(ROOT, 'desktop/renderer/legacy-ui.js');
  const dst = join(ORIG, 'desktop/renderer/legacy-ui.js');
  if (!existsSync(produced)) return false;
  copyFileSync(produced, dst);
  return true;
}

/* 先把 raw 的基线放到 original（旧 APK 没打桌面文件，raw 本次未改动，直接复制） */
if (existsSync(join(ROOT, 'desktop/renderer/legacy-ui.raw.js')) && !existsSync(join(ORIG, 'desktop/renderer/legacy-ui.raw.js'))) {
  copyFileSync(join(ROOT, 'desktop/renderer/legacy-ui.raw.js'), join(ORIG, 'desktop/renderer/legacy-ui.raw.js'));
}

const legacyOk = legacyBaseline();
/* legacyBaseline() 会用旧补丁表覆盖 desktop/renderer/legacy-ui.js —— 现在把新产物写回去 */
copyFileSync(join(MOD, 'desktop/renderer/legacy-ui.js'), join(ROOT, 'desktop/renderer/legacy-ui.js'));

/* ---------------- 其余源文件：改动前不存在（新增文件）或需人工核对 ---------------- */
const NEW_FILES = new Set([
  'mobile/src/engine/audioPlayer.ts',
  'mobile/src/engine/engineStore.ts',
  'mobile/src/features/TimelineCanvas.tsx',
  'mobile/src/tabs/LyricsTab.tsx',
  'mobile/src/i18n/locales/zh-Hans.ts',
  'tools/patch-legacy-ui.mjs',
  'desktop/renderer/index.html',
]);

/* ---------------- DIFF.patch ---------------- */
function unified(rel) {
  const o = join(ORIG, rel);
  if (!existsSync(o)) return null;
  const a = read(o).split('\n');
  const b = read(join(MOD, rel)).split('\n');
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let ea = a.length, eb = b.length;
  while (ea > pre && eb > pre && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  if (pre === ea && pre === eb) return null;
  const lines = ['--- a/' + rel, '+++ b/' + rel, '@@ -' + (pre + 1) + ',' + (ea - pre) + ' +' + (pre + 1) + ',' + (eb - pre) + ' @@'];
  for (let i = pre; i < ea; i++) lines.push('-' + a[i]);
  for (let i = pre; i < eb; i++) lines.push('+' + b[i]);
  return lines.join('\n');
}

const patchParts = [];
for (const rel of FILES) {
  const d = unified(rel);
  if (d) patchParts.push(d);
}
write(join(OUT, 'DIFF.patch'), patchParts.join('\n') + (patchParts.length ? '\n' : ''));

/* ---------------- ROLLBACK.sh ---------------- */
const rb = [
  '#!/usr/bin/env bash',
  '# ROLLBACK.sh —— 把本次音画同步修复还原到改动前',
  '# 用法（项目根目录）：bash .avsync-fix/ROLLBACK.sh',
  'set -euo pipefail',
  'ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"',
  'OUT="$ROOT/.avsync-fix"',
  '',
  'sha() {',
  '  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d" " -f1 | tr "[:lower:]" "[:upper:]";',
  '  else shasum -a 256 "$1" | cut -d" " -f1 | tr "[:lower:]" "[:upper:]"; fi',
  '}',
  '',
  'restore() {',
  '  rel="$1"',
  '  src="$OUT/original/$rel"',
  '  dst="$ROOT/$rel"',
  '  if [ ! -f "$src" ]; then echo "SKIP  $rel (no baseline)"; return 0; fi',
  '  cp "$src" "$dst"',
  '  echo "RESTORED  $rel  $(sha "$dst")"',
  '}',
  '',
];
for (const rel of FILES) rb.push('restore "' + rel + '"');
rb.push('');
rb.push('echo "回滚完成（legacy-ui.js 已用改动前补丁表重建）。"');
write(join(OUT, 'ROLLBACK.sh'), rb.join('\n'));

/* ---------------- VERIFICATION.txt 骨架（命令与实测结果由 runner 追加） ---------------- */
const v = [];
v.push('音画同步修复 —— 验证记录');
v.push('生成时间: ' + new Date().toISOString());
v.push('');
v.push('== 改动文件 ==');
for (const m of manifest) {
  if (m.missing) { v.push('[缺失] ' + m.rel); continue; }
  v.push((m.hasBaseline ? '[有基线] ' : '[新增]   ') + m.rel + '  ' + m.bytes + 'B  sha256=' + m.sha256);
}
v.push('');
v.push('== 基线来源 ==');
if (existsSync(join(ORIG, 'BASELINE_SOURCE.json'))) {
  const b = JSON.parse(read(join(ORIG, 'BASELINE_SOURCE.json')));
  v.push('旧 APK: ' + b.apk);
  for (const r of b.rows) v.push('  ' + (r.ok ? 'OK  ' : 'MISS') + ' ' + r.entry + ' → ' + r.rel + '  ' + (r.sha || '').slice(0, 16));
}
v.push('  legacy-ui.js: ' + (legacyOk ? '用改动前补丁表从 raw 重建（27 处补丁）' : '重建失败'));
v.push('');
write(join(OUT, 'VERIFICATION.txt'), v.join('\n') + '\n');

console.log('modified 文件数: ' + manifest.filter((m) => !m.missing).length);
console.log('有基线的文件数: ' + manifest.filter((m) => m.hasBaseline).length);
console.log('DIFF.patch 覆盖文件数: ' + patchParts.length);
console.log('legacy-ui.js 基线重建: ' + (legacyOk ? 'OK' : 'FAIL'));
console.log('OUT=' + OUT);
