#!/usr/bin/env node
/** tools/write-bg-record.mjs —— 写自定义背景功能的验收记录 */
import { existsSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const SELFTEST = join(ROOT, '.bg-check', 'bg-selftest.json');
const OUT = join(ROOT, 'docs', 'CUSTOM-BACKGROUND.md');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();

let self = null;
try { self = JSON.parse(readFileSync(SELFTEST, 'utf8')); } catch {}

const lines = [];
lines.push('# 自定义背景（可分段）');
lines.push('');
lines.push('> 生成时间：' + new Date().toISOString());
lines.push('');
lines.push('## 功能');
lines.push('');
lines.push('- **全曲默认背景**：所有未单独分段的歌词行都用这张图；不设置时完全跟随风格自带背景。');
lines.push('- **按歌词行分段**：每段绑定起始行 → 结束行。改歌词、拖行时间、调歌词偏移后，分段自动跟着走，不会错位。');
lines.push('- **每段参数**：铺满 / 完整显示、透明度、压暗、模糊、淡入淡出秒数。');
lines.push('- **图片 / 视频都支持**：图片导入时压到最长边 2560、转 WebP；视频原文件存 IndexedDB（不重编码），自动抽帧做缩略图。');
lines.push('- **格式兼容**：JPG / JPEG / PNG / WebP / GIF / BMP / AVIF / HEIC / TIFF / SVG 都能导入；类型判断同时看 MIME 与扩展名，宿主给 `application/octet-stream` 或空 MIME 也不影响。');
lines.push('- **视频专属参数**：起点秒数、播放速度（0.25×–3×）、循环；背景视频一律静音，音轨只走歌曲。');
lines.push('- **帧精确**：视频背景不是把 `<video>` 塞进渲染循环（那样导出会不同步），而是**按帧解码到离屏 canvas 缓存**，渲染时同步 `drawImage`。预览后台补帧、导出逐帧 `await`。');
lines.push('- **存储**：项目 JSON 只存 id，不会把 localStorage 撑爆；换机后自动回退风格背景并标注「素材缺失」。');
lines.push('- **图片缺失**：换机 / 清理浏览器数据后自动回退风格背景，面板里标注「图片缺失」。');
lines.push('- **两套渲染都支持**：原生动画走 `J.BG.customPhoto`，Folia 走 `F.customBg`；20 个 Folia 模式都会保留背景并继续绘制文字/光效。');
lines.push('');
lines.push('## 接入点（`core/engine.js` 一字未改）');
lines.push('');
lines.push('| 层 | 文件 | 作用 |');
lines.push('| --- | --- | --- |');
lines.push('| 数据/IO | `core/custom-bg.js` | IndexedDB 图片库、压缩、分段归一化、native/Folia 绘制、导出前预加载 |');
lines.push('| 项目字段 | `core/app.js` | `project.background` 归一化与持久化、`replan()` 落到 `cut.bg/bgP`、撤销/方案历史 |');
lines.push('| Folia | `core/folia.js` | 模式绘制前铺背景图；拦截模式自带的整屏不透明底色 |');
lines.push('| 桌面 UI | `desktop/renderer/bg-ui.js` + `.css` | 独立面板，不动 `legacy-ui.js` |');
lines.push('| 移动 UI | `mobile/src/features/BackgroundPanel.tsx` | 「风格」页新增「背景」分段 |');
lines.push('');
lines.push('## 实测（`node tools/bg-selftest-check.mjs` / `--video`）');
lines.push('');
if (self && !self.error) {
  lines.push('结果文件：`.bg-check/bg-selftest.json`');
  lines.push('');
  for (const c of (self.checks || [])) {
    lines.push('- ' + (c.pass ? '✅' : '❌') + ' ' + c.name + (c.detail ? ' — `' + c.detail + '`' : ''));
  }
  if (self.perf) {
    lines.push('');
    lines.push('性能（1280×720，无 GPU，Electron 软件渲染）：');
    lines.push('');
    lines.push('| 场景 | p95 | avg |');
    lines.push('| --- | --- | --- |');
    if (self.perf.nativeNoBg) lines.push('| native 无背景 | ' + self.perf.nativeNoBg.p95 + ' ms | ' + self.perf.nativeNoBg.avg + ' ms |');
    if (self.perf.nativeWithBg) lines.push('| native 有背景 | ' + self.perf.nativeWithBg.p95 + ' ms | ' + self.perf.nativeWithBg.avg + ' ms |');
    if (self.perf.foliaNoBg) lines.push('| Folia 无背景 | ' + self.perf.foliaNoBg.p95 + ' ms | ' + self.perf.foliaNoBg.avg + ' ms |');
    if (self.perf.foliaWithBg) lines.push('| Folia 有背景 | ' + self.perf.foliaWithBg.p95 + ' ms | ' + self.perf.foliaWithBg.avg + ' ms |');
  }
  /* 视频验收结果（如果跑过） */
  let vself = null;
  try { vself = JSON.parse(readFileSync(join(ROOT, '.bg-check', 'bg-video-selftest.json'), 'utf8')); } catch (e) {}
  if (vself && !vself.error) {
    lines.push('');
    lines.push('### 视频背景（`--video`）');
    lines.push('');
    for (const c of (vself.checks || [])) {
      lines.push('- ' + (c.pass ? '✅' : '❌') + ' ' + c.name + (c.detail ? ' — `' + c.detail + '`' : ''));
    }
    if (vself.export && vself.export.decoded) {
      lines.push('');
      lines.push('导出成片解码：' + vself.export.decoded.w + '×' + vself.export.decoded.h +
        '，时长 ' + vself.export.decoded.duration.toFixed(2) + ' s，彩色像素 ' +
        (vself.export.decoded.colored * 100).toFixed(0) + '%，' + vself.export.bytes + ' B / ' + vself.export.codec);
    }
  }
  if (self.export && self.export.decoded) {
    lines.push('');
    lines.push('导出成片解码校验：' + self.export.decoded.w + '×' + self.export.decoded.h +
      '，时长 ' + self.export.decoded.duration.toFixed(2) + ' s，背景色占比 ' +
      (self.export.decoded.blueFrac * 100).toFixed(0) + '%，' + self.export.bytes + ' B / ' + self.export.codec);
  }
} else {
  lines.push('（未找到 `.bg-check/bg-selftest.json`，请先跑 `node tools/bg-selftest-check.mjs`）');
}
lines.push('');
lines.push('## 产物');
lines.push('');
for (const name of readdirSync(DIST).sort()) {
  const p = join(DIST, name);
  const st = statSync(p);
  if (st.isDirectory()) {
    let files = 0;
    const walk = (d) => { for (const c of readdirSync(d, { withFileTypes: true })) { const f = join(d, c.name); if (c.isDirectory()) walk(f); else files++; } };
    walk(p);
    lines.push('- `dist/' + name + '/`（' + files + ' files）');
  } else {
    lines.push('- `dist/' + name + '` — ' + (st.size / 1048576).toFixed(1) + ' MB — `' + sha(p).slice(0, 16) + '…`');
  }
}
lines.push('');
lines.push('## 复现命令');
lines.push('');
lines.push('```bash');
lines.push('node tools/bg-selftest-check.mjs        # 渲染 / 分段 / 20 模式 / 导出 / 性能');
lines.push('node tools/bg-selftest-check.mjs --video # 视频背景：导入 / 逐帧精确 / 导出解码验证');
lines.push('node tools/bg-selftest-check.mjs --image # 图片格式：JPG / 无 MIME / 大写扩展名 / PNG / WebP / GIF / BMP');
lines.push('node tools/verify-openfilter.mjs          # 桌面「打开文件」对话框过滤器含 jpg');
lines.push('node tools/mobile-bg-check.mjs          # 移动端 bundle 真实导入 + 渲染');
lines.push('node tools/verify-installer.mjs         # 安装版 / 单文件便携版 asar 逐字节比对');
lines.push('node tools/verify-apk-bg.mjs            # APK 内含自定义背景模块');
lines.push('node scripts/build-folia-portable.mjs   # 重建目录版便携包');
lines.push('```');

writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
console.log('已写入 ' + OUT);
console.log('  ' + statSync(OUT).size + ' B');
