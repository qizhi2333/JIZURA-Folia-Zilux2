# 可选视频压缩（Issue #7）码率模型与桌面 FFmpeg 后端

本文记录可选视频压缩模块的数据契约、纯计算 API、桌面 FFmpeg 后端接口、IPC 通道，以及桌面渲染层的完整接线方式（导出面板控件、`J.exportMP4` 导出后自动二次压缩、「压缩已有视频」模态工具）。

当前分支已接入：

- `desktop/preload.js`：暴露 `window.jzNative.vcompress`（位于 `alphaExport` 块之后的独立 `vcompress` 属性块）。
- `desktop/renderer/index.html`：在 `./updater-ui.js`（位于 `core/engine.js`、`core/app.js`、`legacy-ui.js`、`desktop-host.js` 之后）之后依次加载 `../../core/video-compress.js` 与 `./video-compress-ui.js`。
- `desktop/renderer/video-compress-ui.js`：经典非模块 IIFE 脚本，负责导出面板注入、状态持久化与订阅、`J.exportMP4` 包装、「压缩已有视频」弹窗和 `vcompress-file` 菜单命令订阅。

主进程 `desktop/main.js` 与菜单 `desktop/menu.js` 由主控统一挂载（见 §5 的精确两行代码）。

## 1. 文件清单

| 文件 | 运行环境 | 说明 |
| --- | --- | --- |
| `core/video-compress.js` | 浏览器 / 手机 WebView / Node（UMD） | 压缩配置规范化、码率与降分辨率纯计算，零 DOM / Node 内置依赖 |
| `desktop/video-compress.js` | Electron 主进程 / Node（CommonJS） | `buildFfmpegArgs`、`probeVideo`、`compressFile`、`compressBuffer`、`compressOptionsFromProject` 及 `jz:vcompress-*` IPC |
| `desktop/preload.js` | Electron preload（CommonJS） | 在 `alphaExport` 后新增 `vcompress` 属性块，暴露 `window.jzNative.vcompress` |
| `desktop/renderer/index.html` | 桌面渲染页面 | 在 `updater-ui.js` 后引入 `core/video-compress.js` 与 `video-compress-ui.js`（仅加 2 行 script） |
| `desktop/renderer/video-compress-ui.js` | 桌面渲染进程（经典 IIFE） | 导出面板压缩控件、配置持久化与订阅、导出自动压缩包装、已有视频压缩弹窗 |
| `tools/video-compress-test.mjs` | Node ≥ 18.18（ESM） | 纯函数断言 + 真实 FFmpeg 集成测试（含 `compressBuffer` 与 IPC buffer 测试） |
| `tools/video-compress-ui-test.mjs` | Node ≥ 18.18（ESM） | 纯 Node `vm` + DOM 桩测试（无需 Electron / FFmpeg），校验 UI、导出包装、弹窗与 IPC/preload 通道一致性 |

运行测试：

```bash
node tools/video-compress-test.mjs
node tools/video-compress-ui-test.mjs
```

可选：通过环境变量 `JIZURA_FFMPEG` 指定 ffmpeg 可执行文件路径；未设置时按 §4 顺序探测（PATH 中的 `ffmpeg` 或 `.build-tools/asr/`）。

## 2. 项目配置字段契约 `project.compress`

配置持久化在项目 JSON 的 `compress` 字段（同时由 `JIZURA_APP.actions.autosave()` 写入本地存储 `jizura.project.v1`，并镜像一份用户默认偏好到 `localStorage['jizura.compress']`）：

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

- `opts`：`{ inputPath, preset, targetMB, crf, resolution, stripGrain, durationSec, outputPath, overwrite = false, signal }`（传入有效 `durationSec > 0` 时优先用作 `target-size` 的目标时长计算，否则使用 `probeVideo` 探测时长）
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
| `jz:vcompress-start-buffer` | invoke → result | 入参 `{ bytes: Uint8Array, compress?, durationSec?, width?, height? }`（或传 `preset`/`crf`/`targetMB`）；调用 `compressBuffer`，**与 `jz:vcompress-start` 共用同一个 `currentJob` 单任务锁**；进度通过 `jz:vcompress-progress` 推送 |
| `jz:vcompress-progress` | main → renderer (`event.sender.send`) | `{ percent, stage, speed, seconds? }`（发送前检查 `sender` 非空且未销毁） |
| `jz:vcompress-cancel` | invoke → result | 中止当前任务（文件任务或 buffer 任务通用），返回 `{ ok: true }` |
| `jz:vcompress-open-folder` | invoke → result | 入参 `{ filePath }`；调用 `shell.showItemInFolder` 打开并选中文件 |

### `compressOptionsFromProject(input, opts)`（纯函数）

将 `project.compress` 映射为 `compressFile` 可用的 FFmpeg 预设参数：

| `compress.mode` | `preset` | `crf` / `targetMB` | 其他 |
| --- | --- | --- | --- |
| `off` | — | — | 返回 `{ mode: 'off' }`（不压缩） |
| `light` | `crf-clear` | `crf = 21` | `stripGrain = compress.stripGrain` |
| `balanced` | `crf-clear` | `crf = 24` | `stripGrain = compress.stripGrain` |
| `small` | `crf-clear` | `crf = 27` | `stripGrain = compress.stripGrain` |
| `customSize` | `target-size` | `targetMB = compress.targetMB` | 需要有效 `durationSec`（未提供时自动 `probeVideo` 探测） |

当 `compress.downscale === true` 且 `opts.width` / `opts.height` 有效时，调用 `JVC.effectiveDimensions` 计算降一档偶数尺寸并写入 `resolution`；若调用方未传 `width`/`height`，`compressBuffer` 会先从临时输入文件 `probeVideo` 读取源宽高再计算 `resolution`。

### `compressBuffer(inputBytes, opts, hooks)`（async，纯 Node 可调用）

- `inputBytes`：支持 `Buffer` / `Uint8Array` / `ArrayBuffer`（其他 TypedArray/DataView 亦兼容）。空输入返回 `{ ok: false, error }`；超过 4 GiB（`4 * 1024^3` 字节）返回 `{ ok: false, error: '视频过大…请使用文件路径压缩' }`。
- 工作方式：把输入写入 `os.tmpdir()/jizura-vbuf-<rand>/input.mp4`，调用 `compressFile` 输出到同目录 `out.mp4`（`overwrite: true`），读取结果字节后在 `finally` 中**无条件递归删除整个 `tmpDir`**（`jizura-vcompress-*` 内部编码临时目录亦由 `compressFile` 清理）。
- 返回值：
  - `mode === 'off'`：不启动 FFmpeg、不建临时目录，直接返回 `{ ok: true, skipped: true, bytes: 原字节, originalBytes, outputBytes: originalBytes, savedPercent: 0, largerThanOriginal: false }`。
  - 压缩产物更小：`{ ok: true, bytes: Buffer, originalBytes, outputBytes, savedPercent, largerThanOriginal: false }`。
  - 压缩产物不小于原文件（`largerThanOriginal`）：保留原字节返回 `{ ok: true, bytes: 原字节, originalBytes, outputBytes: originalBytes, attemptedBytes, savedPercent: 0, largerThanOriginal: true }`，绝不返回更大的文件。
  - 取消：`{ ok: false, cancelled: true, error: '已取消压缩' }`（同样清理全部临时目录）。

## 5. 桌面端接线说明

### 5.1 主控需在 `desktop/main.js` 补加的两处代码

在 `desktop/main.js` 顶部的可选模块 `require` 块（与 `alphaExport` 同级，约第 185 行附近）加：

```js
let videoCompress = null; // 或并入 let ... alphaExport = null, videoCompress = null;
try { videoCompress = require('./video-compress'); } catch (err) { console.error('video-compress unavailable:', err && err.message); videoCompress = null; }
```

在 `app.whenReady()` 中 `alphaExport.register(mainWin)` 同一处加：

```js
try { if (videoCompress) videoCompress.register(mainWin); } catch (e) { console.error('video-compress register failed:', e && e.message); }
```

（若已把 `videoCompress` 并入第 170 行的 `let ... alphaExport = null, videoCompress = null;`，则只需 `try { videoCompress = require('./video-compress'); } catch ...` 与上面一行 `register` 调用。`register(mainWin)` 本身幂等，重复调用会先 `removeHandler` 再重新挂载全部 6 个 handler。）

### 5.2 主控需在 `desktop/menu.js` 加的菜单项

按现有 `C(label, command)` 约定添加：

```js
C('🗜 压缩已有视频…', 'vcompress-file'),
```

菜单点击后经 `send(win, 'vcompress-file')` → `webContents.send('jz:command', 'vcompress-file')` → `preload.js` 的 `onCommand(fn)` 广播到渲染进程。`video-compress-ui.js` 已通过 `window.jzNative.onCommand` 订阅 `name === 'vcompress-file'`，自动打开「压缩已有视频」弹窗（注意：它独立于 `desktop-host.js` 的 `handleCommand`，因此不会受 `desktop-host.js` `switch` 无该 case 影响）。

### 5.3 preload 暴露的 `window.jzNative.vcompress`

```js
window.jzNative.vcompress = {
  pick: () => Promise,                    // → { ok, canceled, filePath, sizeBytes }
  probe: (inputPath) => Promise,          // → probeVideo 结果
  startFile: (opts) => Promise,           // → jz:vcompress-start（inputPath, preset, crf, targetMB, resolution, stripGrain...）
  startBuffer: (payload) => Promise,      // → jz:vcompress-start-buffer（bytes: Uint8Array, compress, durationSec, width, height）
  cancel: () => Promise,                  // → { ok: true }
  openFolder: (filePath) => Promise,      // → { ok: true }
  onProgress: (fn) => () => {},           // 订阅 jz:vcompress-progress，返回取消订阅函数
};
```

### 5.4 导出面板控件与持久化

`video-compress-ui.js` 启动后在 `#outQuality` 所在的 `.fields` 网格容器**之后**插入整块 `#vcPanel`（避免 grid 三列自动重排导致原下拉框错位）：

- `#vcMode`：5 个档位下拉框（`off` / `light` / `balanced` / `small` / `customSize`），默认 `off`。
- `#vcTargetMB`：目标大小（MB）数字框，仅 `customSize` 时显示。
- `#vcDownscale`（降低一档分辨率）、`#vcStripGrain`（去颗粒降噪）：`off` 时禁用并置灰。
- `#vcEstimate`：当 `S.plan` / `project` 可算出时长与 `J.outputSize` 时，用 `JVC.estimateOutputBytes` 显示预估压缩体积与原码率估算体积对比。
- `#btnVcompressExisting`：「🗜 压缩已有视频…」按钮。

持久化逻辑：

1. 任一控件 `change` 时用 `JVC.resolveCompressConfig` 规范化后写入当前 `JIZURA_APP.state.project.compress`（含 `{ mode, targetMB, downscale, stripGrain, codec: 'auto' }`）。
2. 调用 `JIZURA_APP.actions.autosave()`（控制器内 700ms 防抖写入 `jizura.project.v1`），同时写入 `localStorage['jizura.compress']` 作为新项目/无字段项目的默认回退。
3. 订阅 `JIZURA_APP.subscribe` 并辅以 1.5s 低频同步（定时器 `unref()`，不阻止退出），打开旧项目或切换项目时自动同步控件值并刷新预估。

### 5.5 `J.exportMP4` 导出后自动二次压缩包装

`legacy-ui.js` 的 `runExport` 在点击导出时动态调用 `J.exportMP4({ plan, project: proj, ... })`，`video-compress-ui.js` 加载在 `legacy-ui.js` / `desktop-host.js` 之后，将 `window.J.exportMP4` 替换为包装函数（原函数保存在闭包与 `J.__vcOriginalExportMP4`）。

**不压缩直接透传（行为 100% 不变）的条件（满足任一）：**

- `!o.project || !o.project.compress`；
- `o.project.compress.mode === 'off'`；
- URL 查询参数带 `smoke=1`（`?smoke=1` 或 `&smoke=1`，覆盖桌面冒烟测试）；
- 显式设置 `window.__JZ_DISABLE_COMPRESS__ = true`；
- 当前环境未暴露 `window.jzNative.vcompress.startBuffer`（非 Electron 桥）。

**启用压缩时的流程：**

1. `o.file == null`（常规「导出 MP4」按钮）：先 `await orig(o)` 得到原始 `r` 与 `r.blob`。
2. 订阅 `vcompress.onProgress` 更新 `.exp-box` 的 `.exp-text` 与 `.exp-bar`（同时回调 `o.onProgress`），显示「正在压缩视频…（xx%）」；并监听 `o.signal` 的 `abort` 自动调用 `vcompress.cancel()`。
3. 调用 `vcompress.startBuffer({ bytes: new Uint8Array(await r.blob.arrayBuffer()), compress: cfg, durationSec: J.exportSpan(o.plan, o.range).dur, width, height })`（`width`/`height` 优先取 `J.outputSize(o.project)`）。
4. 成功变小：返回 `Object.assign({}, r, { blob: new Blob([res.bytes], { type: 'video/mp4' }), size: res.bytes.length, codec: r.codec + '・已压缩(-' + savedPercent + '%)' })`，随后 `legacy-ui` 原有的 `J.saveFile` 保存逻辑原样落盘（走系统保存对话框）。
5. `res.largerThanOriginal`：保留原 `r.blob`，`codec` 追加 `・原文件已足够小`。
6. `res.cancelled`：抛出 `name === 'AbortError'`、消息为「已取消视频压缩」的错误，由 `runExport` 的 `catch` 展示且不写半成品；其他失败抛出中文错误 `视频压缩失败：<error>`。`finally` 中取消进度订阅。
7. `o.file` 存在（「MP4（大型视频用，直接保存为文件）」）：已打开的 `FileSystemWritableFileStream` 无法中途换路径，因此先 `orig(Object.assign({}, o, { file: null }))` 在内存导出原始 Blob → 压缩得到 `finalBlob` → `await o.file.seek(0); await o.file.truncate(0); await o.file.seek(0); await o.file.write(finalBlob); await o.file.close()`（多一次 `seek(0)` 兼容主进程 `truncate` 把游标移到末尾的实现），返回 `{ ...r2, blob: null, size: finalBlob.size, toFile: true }`。

### 5.6 「压缩已有视频」弹窗

- 打开入口：`#btnVcompressExisting` 点击，或收到菜单命令 `vcompress-file`。
- 元素 ID 统一以 `vcModal` 开头（遮罩 `#vcModalOverlay`，不与现有弹窗冲突），深色主题内联样式 + `var(--panel)` / `var(--text)` 变量自适应亮暗主题。
- 「选择视频文件…」调 `pick()` 后自动 `probe(filePath)` 显示文件大小、时长、分辨率。
- 预设：`crf-clear`（H.264，默认 CRF 23，范围 18~32）、`crf-hevc`（H.265，默认 CRF 26，范围 20~36，附老播放器兼容性提示）、`target-size`（目标大小 MB 默认 50，两遍编码）。
- 可选项：降低分辨率（仅当长边 > 1280 时按等比压到长边 1280 的偶数尺寸）、去颗粒降噪。
- 完成后显示 `原 X.X MB → 新 Y.Y MB（节省 Z%）`、输出路径及「打开所在文件夹」按钮（原文件不被覆盖，输出名为 `<原名>_compressed.mp4` 或自动 `-1` 后缀）；若 `largerThanOriginal` 则提示已保留原文件。
- 任务运行中点击「关闭」：弹出 `confirm` 询问是否取消任务并关闭；确认则调用 `vcompress.cancel()`，取消则留在弹窗继续等待。
