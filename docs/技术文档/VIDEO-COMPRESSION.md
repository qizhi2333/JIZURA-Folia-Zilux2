# 可选视频压缩（Issue #7）码率模型与桌面 FFmpeg 后端

本文记录可选视频压缩模块的数据契约、纯计算 API、桌面 FFmpeg 后端接口与 IPC 通道。当前分支**只交付独立模块与测试，尚未接线到导出面板 / `desktop/main.js` / `preload.js`**，供后续集成 PR 直接挂载。

## 1. 文件清单

| 文件 | 运行环境 | 说明 |
| --- | --- | --- |
| `core/video-compress.js` | 浏览器 / 手机 WebView / Node（UMD） | 压缩配置规范化、码率与降分辨率纯计算，零 DOM / Node 内置依赖 |
| `desktop/video-compress.js` | Electron 主进程 / Node（CommonJS） | `buildFfmpegArgs`、`probeVideo`、`compressFile` 及 `jz:vcompress-*` IPC |
| `tools/video-compress-test.mjs` | Node ≥ 18.18（ESM） | 纯函数断言 + 可选真实 FFmpeg 集成测试 |

运行测试：

```bash
node tools/video-compress-test.mjs
```

## 2. 项目配置字段契约 `project.compress`

后续集成时建议将用户配置持久化在项目 JSON 的 `compress` 字段：

```json
{
  "mode": "off",
  "targetMB": 100,
  "downscale": false,
  "stripGrain": false,
  "codec": "auto"
}
```

字段说明：

| 字段 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `mode` | `'off'` / `'light'` / `'balanced'` / `'small'` / `'customSize'` | `'off'` | 压缩档位；不在白名单时回退 `'off'` |
| `targetMB` | 有限正数，钳制在 `[1, 8192]` | `100` | `customSize` 模式的目标文件体积（MiB）。非正数、`NaN`、`<1` 时回退 `100`；`>8192` 截断为 `8192` |
| `downscale` | boolean | `false` | 是否按长边阶梯降一档分辨率（输出宽高强制偶数） |
| `stripGrain` | boolean | `false` | 是否开启去噪滤镜 `hqdn3d=1.5:1.5:4:4`（动漫/高噪点素材降低码率膨胀） |
| `codec` | `'auto'` / `'h264'` / `'h265'` | `'auto'` | 偏好编码器；其他值回退 `'auto'`。桌面后端 `crf-hevc` 预设使用 `libx265` |

`resolveCompressConfig(input)` 容忍 `null`、`undefined`、数字、字符串（字符串视为 `{ mode: input }`）及非完整对象，始终返回上面 5 个字段的合法副本。

## 3. `core/video-compress.js` API

UMD 加载行为：

- 浏览器经典脚本 `<script src=".../core/video-compress.js"></script>`：挂 `window.JVC`。若 `window.J` 已存在，追加 `J.videoBitrateCompressed(w, h, fps, quality, compress, durationSec)`，**不覆盖**原 `J.videoBitrate`。
- Node：CommonJS 下 `module.exports` 导出；在根包 `"type": "module"` 作用域下，模块体在 ESM 中执行并同步挂到 `globalThis.JVC`。

导出方法：

| 方法 | 返回 | 说明 |
| --- | --- | --- |
| `MODES` | 数组 | `['off', 'light', 'balanced', 'small', 'customSize']` |
| `defaultCompressConfig()` | object | 默认配置 |
| `resolveCompressConfig(input)` | object | 规范化配置 |
| `baseVideoBitrate(w, h, fps, quality)` | number (bps) | 与 `J.videoBitrate` 公式 100% 一致：`want = w*h*fps*(max:0.42 / high:0.28 / 其他:0.16)`，`cap` 按像素数取 `40e6 / 60e6 / 90e6`，返回 `Math.round(Math.min(want, cap))` |
| `audioBitrateFor(compress)` | number (bps) | `off`→`192000`；`small`→`96000`；其余（`light`/`balanced`/`customSize`）→`128000` |
| `videoBitrateFor(w, h, fps, quality, compress, durationSec)` | number (bps) | 压缩后视频目标码率；`off` 原样返回 `baseVideoBitrate` |
| `effectiveDimensions(w, h, aspect, compress)` | `[w, h]` | 按 `downscale` 计算降一档后的偶数宽高 |
| `estimateOutputBytes(w, h, fps, quality, compress, durationSec)` | number (bytes) | `((videoBps + audioBps) * durationSec / 8) * 1.03`（含 3% 容器开销）；按 `effectiveDimensions` 计算后尺寸估算 |
| `buildCompressVideoFilter(compress)` | string | `stripGrain` 为真返回 `'hqdn3d=1.5:1.5:4:4'`，否则 `''` |
| `buildScaleFilter(w, h, aspect)` | string | 生成 `scale=<偶数宽>:<偶数高>`，无效尺寸返回 `''` |

### 码率表（压缩模式）

像素下限保护（`minFloor`）按原始像素数判定：

| 原始分辨率像素数 | 最低码率保护 |
| --- | --- |
| `w*h <= 921600`（≤720p） | `800,000` bps |
| `w*h <= 2073600`（≤1080p） | `1,400,000` bps |
| 更高分辨率 | `2,400,000` bps |

通用档位公式：`Math.min(base, Math.max(minFloor, Math.min(capBps, Math.round(w*h*fps*bpp))))`（保证不超过源 `quality` 对应的基准码率）。

| `mode` | `bpp` | 码率上限 `capBps` | 说明 |
| --- | --- | --- | --- |
| `light` | `0.14` | `18,000,000` | 轻度压缩，保留画质 |
| `balanced` | `0.09` | `10,000,000` | 均衡压缩 |
| `small` | `0.05` | `5,000,000` | 小体积优先，音频 96 kbps |
| `customSize` | — | `baseVideoBitrate` | `totalBps = targetMB * 8 * 1024 * 1024 / durationSec * 0.94`；`videoBps = Math.max(200000, Math.round(totalBps - audioBitrate))`，再与 `base` 取 `min` |

`customSize` 缺少有效正数 `durationSec` 时，回退按 `balanced` 公式计算，同时将 `videoBitrateFor.lastFallback` 置为 `true` 供 UI 提示。

### 分辨率降档阶梯（`effectiveDimensions`）

仅当 `downscale` 为真时生效；按 `max(w, h)` 判定长边：

| 原始长边 | 目标长边 | 示例（16:9 横屏） |
| --- | --- | --- |
| `> 2560` | `1920` | 3840×2160 → 1920×1080 |
| `1281 ~ 2560` | `1280` | 2560×1440 → 1280×720；1920×1080 → 1280×720 |
| `855 ~ 1280` | `854` | 1280×720 → 854×480 |
| `<= 854` | 不变 | 640×360 → 640×360 |

短边按 `aspect`（未传时用 `w/h`）等比缩放后四舍五入为偶数；竖屏同理以高度为长边。

## 4. `desktop/video-compress.js` API 与 FFmpeg 预设

模块顶层不硬依赖 Electron（仅在 Electron 主进程环境或调用 `register()` 时获取 `electron`），纯 Node 可直接 `require`。

### 可执行文件查找顺序

- `findFfmpeg()`：
  1. `process.env.JIZURA_FFMPEG`（存在时）
  2. `process.resourcesPath/asr/ffmpeg[.exe]`（打包产物，存在时）
  3. `path.resolve(__dirname, '..', '.build-tools', 'asr', 'ffmpeg[.exe]')`（常规仓库根目录下，存在时）
  4. `'ffmpeg'`（PATH 回退）
- `findFfprobe()`：优先 `process.env.JIZURA_FFPROBE`，其次 `process.resourcesPath/asr/ffprobe` 或 `.build-tools/asr/ffprobe`（存在时），最后 PATH 的 `ffprobe`。`probeVideo` 在 ffprobe 缺失或失败时自动回退解析 `ffmpeg -hide_banner -i <file>` 的 stderr（`Duration` / `Video:` 分辨率 / `bitrate:`），时长不可知时 `duration: 0, durationKnown: false`。

### `buildFfmpegArgs(opts)` 预设

公共开头：`['-hide_banner', '-y', '-i', inputPath]`。
可选滤镜（逗号拼接成单个 `-vf`）：`scale=<tw>:<th>:flags=lanczos`（仅传 `resolution:[tw,th]` 时；`compressFile` 会先与探测到的源分辨率比较，小于源尺寸才下发以避免放大）、`hqdn3d=1.5:1.5:4:4`（`stripGrain` 为真时）。
输出前统一插入 `['-progress', 'pipe:1', '-nostats']` 用于进度采集。

| `preset` | 视频编码参数 | 音频参数 | 输出 |
| --- | --- | --- | --- |
| `crf-clear` | `-c:v libx264 -preset slow -crf <18..32，默认23> -tune animation -pix_fmt yuv420p` | `-c:a aac -b:a 128k` | `-movflags +faststart <outputPath>` |
| `crf-hevc` | `-c:v libx265 -preset medium -crf <20..36，默认26> -tag:v hvc1 -pix_fmt yuv420p` | `-c:a aac -b:a 128k` | `-movflags +faststart <outputPath>` |
| `target-size` pass 1 | `-c:v libx264 -preset slow -b:v <videoKbps>k -pass 1 -passlogfile <log> -pix_fmt yuv420p` | `-an`（不编码音频） | `-f mp4 NUL`（win32）/ `/dev/null`（非 win32），可用 `opts.pass1Output` 覆盖 |
| `target-size` pass 2 | `-c:v libx264 -preset slow -b:v <videoKbps>k -pass 2 -passlogfile <log> -pix_fmt yuv420p` | `-c:a aac -b:a 128k` | `-movflags +faststart <outputPath>` |

`target-size` 码率计算（`desktop` 层为纯计算不做 `targetMB` 下限 1 限制，方便测试小目标）：

```
totalKbps = Math.max(200, Math.round((targetMB * 8192 / Math.max(1, duration)) * 0.94))
videoKbps = Math.max(80, totalKbps - 128)
```

### `compressFile(opts, hooks)`（async，纯 Node 可调用）

- `opts`：`{ inputPath, preset, targetMB, crf, resolution, stripGrain, outputPath, overwrite = false, signal }`
- `hooks`：`{ onProgress(info), signal }`（`opts.signal` 或 `hooks.signal` 任一 AbortSignal 均可取消）
- 流程与保护：
  1. 检查 `inputPath` 存在；`probeVideo` 获取 `duration`（`target-size` 模式 `duration <= 0` 直接返回 `{ ok: false, error: '无法读取视频时长，无法计算目标码率' }`）。
  2. 未传 `outputPath` 时默认 `<dir>/<base>_compressed.mp4`；目标已存在且 `!overwrite` 时自动追加 `-1`、`-2` 后缀，绝不覆盖用户既有文件。
  3. 所有编码先写入 `os.tmpdir()/jizura-vcompress-<rand>/out.mp4` 临时目录（两遍 passlog 也在该目录内），不往用户目录写半成品。
  4. 进度映射：单遍 `0–99%`；两遍编码 pass1 映射 `0–45%`，pass2 映射 `45–99%`；`stage` 分别为 `'压缩中'`、`'第1遍编码'`、`'第2遍编码'`。
  5. 取消：收到 `signal` abort 后，Windows 执行 `taskkill /PID <pid> /T /F` 结束 ffmpeg 进程树，非 Windows 发送 `SIGKILL`；等待子进程退出后清理临时目录并返回 `{ ok: false, cancelled: true, error: '已取消压缩' }`。
  6. 退出码非 0 返回 `{ ok: false, error: '压缩失败...' }`（附带 stderr 尾部 500 字符）并清理临时目录。
  7. 产物保护：`newBytes >= originalBytes` 时不写入用户目标路径、删除临时目录，返回 `{ ok: true, largerThanOriginal: true, originalBytes, outputBytes, savedBytes: 0, savedPercent: 0, message }`。
  8. 正常变小时移动/跨盘复制到 `targetOut`，清理临时目录，返回 `{ ok: true, outputPath, originalBytes, outputBytes, savedBytes, savedPercent }`。

### IPC 通道（由主进程 `register(mainWindow)` 挂载）

`register()` 幂等（每次先 `ipcMain.removeHandler` 再 `ipcMain.handle`），返回模块对象本身。

| 通道 | 方向 | 载荷 / 返回 |
| --- | --- | --- |
| `jz:vcompress-pick` | invoke → result | 无入参；返回 `{ ok, canceled, filePath, sizeBytes }`（过滤器 `mp4,mov,webm,mkv`） |
| `jz:vcompress-probe` | invoke → result | 入参 `{ inputPath }`；返回 `probeVideo` 结果 |
| `jz:vcompress-start` | invoke → result | 入参同 `compressFile` 的 `opts`；单任务锁，并发调用返回 `{ ok: false, error: '已有压缩任务正在进行' }` |
| `jz:vcompress-progress` | main → renderer (`event.sender.send`) | `{ percent, stage, speed, seconds? }`（发送前检查 `sender` 非空且未销毁） |
| `jz:vcompress-cancel` | invoke → result | 中止当前任务（若有），返回 `{ ok: true }` |
| `jz:vcompress-open-folder` | invoke → result | 入参 `{ filePath }`；调用 `shell.showItemInFolder` 打开并选中文件 |

## 5. 尚未接线部分（后续 PR 集成清单）

本分支按并行分工约束**未修改任何已有文件**，以下工作由后续集成 PR 完成：

1. **主进程挂载**：在 `desktop/main.js` 中 `require('./video-compress').register(mainWindow)`。
2. **preload 桥接**：在 `desktop/preload.js` 暴露 `pickVideoForCompress` / `probeVideoForCompress` / `startVideoCompress` / `cancelVideoCompress` / `onVideoCompressProgress` / `openVideoInFolder` 等白名单方法（对应 `jz:vcompress-*` 通道）。
3. **前端加载与导出面板**：在 `index.html` 的经典脚本顺序中于 `engine.js` 之后引入 `core/video-compress.js`（WebCodecs 直出路径可直接用 `J.videoBitrateCompressed` 与 `JVC.effectiveDimensions` / `JVC.buildCompressVideoFilter` 实现无二次转码的一遍压缩）。
4. **桌面二次压缩流程**：导出面板选择「导出后再压缩」或「直接桌面压缩」时，调用 `jz:vcompress-start` 并监听 `jz:vcompress-progress` 更新进度条；完成后展示节省比例，并在 `largerThanOriginal` 时提示用户原文件更小已保留。
