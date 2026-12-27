# 自定义背景（可分段）

> 生成时间：2026-10-26T01:38:21.578Z

## 功能

- **全曲默认背景**：所有未单独分段的歌词行都用这张图；不设置时完全跟随风格自带背景。
- **按歌词行分段**：每段绑定起始行 → 结束行。改歌词、拖行时间、调歌词偏移后，分段自动跟着走，不会错位。
- **每段参数**：铺满 / 完整显示、透明度、压暗、模糊、淡入淡出秒数。
- **图片 / 视频都支持**：图片导入时压到最长边 2560、转 WebP；视频原文件存 IndexedDB（不重编码），自动抽帧做缩略图。
- **格式兼容**：JPG / JPEG / PNG / WebP / GIF / BMP / AVIF / HEIC / TIFF / SVG 都能导入；类型判断同时看 MIME 与扩展名，宿主给 `application/octet-stream` 或空 MIME 也不影响。
- **视频专属参数**：起点秒数、播放速度（0.25×–3×）、循环；背景视频一律静音，音轨只走歌曲。
- **帧精确**：视频背景不是把 `<video>` 塞进渲染循环（那样导出会不同步），而是**按帧解码到离屏 canvas 缓存**，渲染时同步 `drawImage`。预览后台补帧、导出逐帧 `await`。
- **存储**：项目 JSON 只存 id，不会把 localStorage 撑爆；换机后自动回退风格背景并标注「素材缺失」。
- **图片缺失**：换机 / 清理浏览器数据后自动回退风格背景，面板里标注「图片缺失」。
- **两套渲染都支持**：原生动画走 `J.BG.customPhoto`，Folia 走 `F.customBg`；20 个 Folia 模式都会保留背景并继续绘制文字/光效。

## 接入点（`core/engine.js` 一字未改）

| 层 | 文件 | 作用 |
| --- | --- | --- |
| 数据/IO | `core/custom-bg.js` | IndexedDB 图片库、压缩、分段归一化、native/Folia 绘制、导出前预加载 |
| 项目字段 | `core/app.js` | `project.background` 归一化与持久化、`replan()` 落到 `cut.bg/bgP`、撤销/方案历史 |
| Folia | `core/folia.js` | 模式绘制前铺背景图；拦截模式自带的整屏不透明底色 |
| 桌面 UI | `desktop/renderer/bg-ui.js` + `.css` | 独立面板，不动 `legacy-ui.js` |
| 移动 UI | `mobile/src/features/BackgroundPanel.tsx` | 「风格」页新增「背景」分段 |

## 实测（`node tools/bg-selftest-check.mjs` / `--video`）

结果文件：`.bg-check/bg-selftest.json`

- ✅ 旧工程与空背景 native 像素一致 — `9DECE2B79326AAB9 vs 9DECE2B79326AAB9`
- ✅ 旧工程与空背景 Folia 像素一致 — `3F3D2B1381B82DB9 vs 3F3D2B1381B82DB9`
- ✅ 图片导入后已解码 — `574B / 568B`
- ✅ native 默认背景显示（左上角红色占优） — `{"r":185,"g":3,"b":3,"a":255}`
- ✅ native 分段红线内红色占优 — `{"r":182,"g":2,"b":2,"a":255}`
- ✅ native 分段切到蓝线蓝色占优 — `{"r":0,"g":0,"b":220,"a":255}`
- ✅ Folia 背景可见（左上角偏红） — `{"r":209,"g":0,"b":0,"a":255}`
- ✅ Folia 中央仍能绘制内容（非纯背景色） — `{"r":180,"g":46,"b":42,"a":255}`
- ✅ Folia 模式 sonnet 背景可见且有内容 — `red=81% sd=26.3 changed=true`
- ✅ Folia 模式 tempera 背景可见且有内容 — `red=92% sd=41.9 changed=true`
- ✅ Folia 模式 hanabi 背景可见且有内容 — `red=74% sd=43.9 changed=true`
- ✅ Folia 模式 lumiere 背景可见且有内容 — `red=91% sd=23.4 changed=true`
- ✅ Folia 模式 cinerama 背景可见且有内容 — `red=38% sd=33.2 changed=true`
- ✅ Folia 模式 partita 背景可见且有内容 — `red=100% sd=12.9 changed=true`
- ✅ Folia 模式 cadenza 背景可见且有内容 — `red=100% sd=9.0 changed=true`
- ✅ Folia 模式 cappella 背景可见且有内容 — `red=96% sd=9.9 changed=true`
- ✅ Folia 模式 jump 背景可见且有内容 — `red=98% sd=16.0 changed=true`
- ✅ Folia 模式 claddagh 背景可见且有内容 — `red=93% sd=11.2 changed=true`
- ✅ Folia 模式 fume 背景可见且有内容 — `red=100% sd=16.3 changed=true`
- ✅ Folia 模式 monet 背景可见且有内容 — `red=98% sd=29.0 changed=true`
- ✅ Folia 模式 pendolo 背景可见且有内容 — `red=100% sd=10.7 changed=true`
- ✅ Folia 模式 miside 背景可见且有内容 — `red=99% sd=14.4 changed=true`
- ✅ Folia 模式 classic 背景可见且有内容 — `red=99% sd=17.3 changed=true`
- ✅ Folia 模式 vinyl 背景可见且有内容 — `red=84% sd=22.8 changed=true`
- ✅ Folia 模式 diorama 背景可见且有内容 — `red=97% sd=23.0 changed=true`
- ✅ Folia 模式 still 背景可见且有内容 — `red=99% sd=16.2 changed=true`
- ✅ Folia 模式 rings 背景可见且有内容 — `red=100% sd=15.2 changed=true`
- ✅ Folia 模式 tilt 背景可见且有内容 — `red=73% sd=28.3 changed=true`
- ✅ 导出前预加载可解析全部背景图 — `loaded=2`
- ✅ native 背景单帧增量 < 2ms — `p95 29 → 26.8`
- ✅ Folia 背景单帧增量 < 3ms — `p95 1.4 → 1.2`
- ✅ 真实 MP4 导出成功且输出非空 — `bytes=474716 codec=H.264 High`
- ✅ 导出使用的 plan 背景图仍生效（蓝占优） — `checked at export resolution`
- ✅ 导出的 MP4 解码回帧后背景仍可见（蓝占优） — `1280×720 1.25s blue=81%`

性能（1280×720，无 GPU，Electron 软件渲染）：

| 场景 | p95 | avg |
| --- | --- | --- |
| native 无背景 | 29 ms | 11.78 ms |
| native 有背景 | 26.8 ms | 12.47 ms |
| Folia 无背景 | 1.4 ms | 1.31 ms |
| Folia 有背景 | 1.2 ms | 0.79 ms |

### 视频背景（`--video`）

- ✅ 视频导入成功（有时长/尺寸/缩略图） — `640×360 3.96s thumb=true`
- ✅ 视频可解码并加载到内存 — `3.96s`
- ✅ 逐帧解码与时间码一致（±1 档容差） — `0.25s→0(期望0) 0.75s→1(期望1) 1.25s→2(期望2) 1.75s→3(期望3) 2.25s→4(期望4) 3.25s→6(期望6)`
- ✅ native 全曲视频背景有画面（非纯黑） — `{"r":176,"g":138,"b":11}`
- ✅ native 全曲背景是彩色视频画面 — `彩色像素占比 97% 档 1`
- ✅ 视频背景随时间变化（整帧差异） — `平均色差 141.18（角落 121）`
- ✅ Folia 视频背景可见 — `{"r":197,"g":11,"b":9} 档 0`
- ✅ 混合：第 2 行之前是图片（蓝） — `{"r":17,"g":16,"b":159}`
- ✅ 混合：第 3 行从图片切到视频（不再是纯蓝） — `{"r":209,"g":12,"b":11} 最近档 0`
- ✅ 视频背景导出成功且非空 — `bytes=915442 codec=H.264 High · 视频背景`
- ✅ 直接调用 J.BG.customPhoto.draw 能画出视频帧 — `pixel=9,198,57`
- ✅ 导出前能解出该时刻的视频帧 — `{"r":13,"g":192,"b":61} maxDelta=329`
- ✅ 导出分辨率下渲染结果有彩色 — `maxDelta=329 avg={"r":13,"g":192,"b":61}`
- ✅ 导出分辨率整帧彩色占比 > 12% — `100% 40,40=rgb(113,179,132) 640,60=rgb(12,199,62) 640,360=rgb(12,202,64) 200,200=rgb(11,190,60) 1100,600=rgb(14,185,57)`
- ✅ 背景确实改变了画面（与无背景帧对比） — `差异像素 99% cut.bg=customPhoto vs spotlight`
- ✅ 导出成片解码回帧后是视频画面（彩色像素占比） — `1280×720 2.00s 彩色 100%`

导出成片解码：1280×720，时长 2.00 s，彩色像素 100%，915442 B / H.264 High · 视频背景

导出成片解码校验：1280×720，时长 1.25 s，背景色占比 81%，474716 B / H.264 High

## 产物

- `dist/JIZURA-Setup-1.2.0.exe` — 106.6 MB — `D45E97584F17135B…`
- `dist/JIZURA-Setup-1.2.0.exe.blockmap` — 0.1 MB — `0221531784DBD6DB…`
- `dist/JIZURA-android-1.2.0-fixed.apk` — 7.1 MB — `3E3AD796C16C25B9…`
- `dist/JIZURA-portable/`（73 files）
- `dist/JIZURA-portable-1.2.0.exe` — 106.5 MB — `C380E269D0005543…`
- `dist/builder-debug.yml` — 0.0 MB — `FF65B279B77314C2…`

## 复现命令

```bash
node tools/bg-selftest-check.mjs        # 渲染 / 分段 / 20 模式 / 导出 / 性能
node tools/bg-selftest-check.mjs --video # 视频背景：导入 / 逐帧精确 / 导出解码验证
node tools/bg-selftest-check.mjs --image # 图片格式：JPG / 无 MIME / 大写扩展名 / PNG / WebP / GIF / BMP
node tools/verify-openfilter.mjs          # 桌面「打开文件」对话框过滤器含 jpg
node tools/mobile-bg-check.mjs          # 移动端 bundle 真实导入 + 渲染
node tools/verify-installer.mjs         # 安装版 / 单文件便携版 asar 逐字节比对
node tools/verify-apk-bg.mjs            # APK 内含自定义背景模块
node scripts/build-folia-portable.mjs   # 重建目录版便携包
```
