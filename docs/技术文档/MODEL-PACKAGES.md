# 独立模型包格式、目录结构与导入契约

JIZURA 桌面端与移动端安装包只携带运行组件（桌面端 `jizura-asr.exe` / `ffmpeg.exe` 随安装包提供），不捆绑 ONNX 模型权重。模型权重以独立的 `.zip` 分包通过网盘或群文件分发，用户在软件内一键导入。

## 1. 模型目录与运行组件目录分离

桌面端把「模型根目录」与「运行组件目录」完全分开：

### 模型查找（`modelRoots()`）

仅按以下顺序探测，不再默认读取 `process.resourcesPath/asr` 或仓库 `.build-tools/asr`：

1. `userData/asr-model-dir.json` 中用户手动指定的自定义目录（`{"dir": "..."}`）；
2. 默认安装目录 `path.join(app.getPath('userData'), 'asr-models')`（Windows 通常为 `%APPDATA%\JIZURA\asr-models`）；
3. 显式环境变量 `JIZURA_MODEL_DIR`（开发/测试覆盖；若未设 `JIZURA_MODEL_DIR` 但显式设置了开发用 `JIZURA_ASR_DIR`，作为开发态兼容兜底）。

模型根目录下的标准目录结构：

```text
asr-models/
├─ sensevoice/
│  ├─ model.int8.onnx
│  └─ tokens.txt
├─ whisper/
│  ├─ large-v3-encoder.int8.onnx
│  ├─ large-v3-decoder.int8.onnx
│  └─ large-v3-tokens.txt
├─ separate/
│  └─ htdemucs.onnx
└─ vad/
   └─ silero_vad_v5.onnx
```

- `sensevoice/model.int8.onnx` + `sensevoice/tokens.txt` 构成基础识别能力。
- `whisper/` 三个文件齐全时，桌面端优先使用 Whisper large-v3；有 `separate/htdemucs.onnx` 时可开启人声分离，有 `vad/silero_vad_v5.onnx` 时可开启语音活动切分。
- 用户若手动多套了一层 `asr-models/`（如 `<root>/asr-models/sensevoice/...`），查找时也会探测该嵌套位置。

### 运行组件查找（`roots()` / `findAsrDir()`）

只查找 `jizura-asr.exe` 与 `ffmpeg.exe`：

1. 显式环境变量 `JIZURA_ASR_DIR`；
2. `process.resourcesPath/asr`（安装目录 `resources/asr`，只放运行组件）；
3. 开发态 `<repo>/.build-tools/asr` 与 `<repo>/asr`。

传给 `jizura-asr.exe` / `asr-cli.py` 的参数严格区分层级：

- `--model-dir`：Whisper / 人声分离传 `<modelDir>/whisper`，SenseVoice 传 `<modelDir>/sensevoice`；
- `--separate-model`：`<modelDir>/separate/htdemucs.onnx`；
- `--vad`：`<modelDir>/vad/silero_vad_v5.onnx`；
- ffmpeg / jizura-asr 可执行文件本身始终从运行组件目录 `runDir` 取。

## 2. 标准分包列表与生成工具

分包工具：`scripts/pack-models.mjs`（纯 Node 内置模块，无第三方 npm 依赖）。

| 分包 ID | 输出 zip 文件名 | 包含内容 | 适用平台 |
| --- | --- | --- | --- |
| `mobile-sensevoice` | `JIZURA-Model-Mobile-SenseVoice.zip` | `sensevoice/model.int8.onnx`、`sensevoice/tokens.txt` | Windows / Android 通用 |
| `pc-whisper` | `JIZURA-Model-PC-Whisper-LargeV3.zip` | `whisper/` 下 encoder、decoder、tokens 共 3 个文件 | Windows |
| `extra-separate-vad` | `JIZURA-Model-Extra-Separation-VAD.zip` | `separate/htdemucs.onnx`、`vad/silero_vad_v5.onnx` | Windows |
| `full` | `JIZURA-Model-Full-Bundle.zip` | 以上全部 7 个模型文件（`--full` 或 `--bundle full`） | Windows |

生成命令：

```bash
# 默认生成前三个分包到 ../模型发布包（不会写入仓库）
node scripts/pack-models.mjs

# 只打某个包 / 输出到指定目录 / 开启 deflate level 1 / 加外层目录前缀
node scripts/pack-models.mjs --only mobile-sensevoice --out <out-dir>
node scripts/pack-models.mjs --bundle pc-whisper,extra-separate-vad --deflate
```

打包器实现细节：

- 默认 `method = 0 (store)`：int8 ONNX 已高度压缩，store 速度最快且避免 STORE + EXT descriptor 在 Android `ZipInputStream` 上的兼容问题；可选 `--deflate` 使用 `method = 8`（deflate level 1）。
- 所有条目（包括中文名 `安装说明.txt`）统一设置 general purpose flag `0x0800`（UTF-8 文件名），不开启 data descriptor（bit 3 = 0），本地文件头中直接写入准确的 `crc32` 与大小。
- 源文件按 4 MiB 块流式计算 SHA256、CRC32 与字节数，再流式写入 zip，不全量载入内存；打包过程中二次核对字节数与 CRC32。
- 当条目偏移/大小超过 32 位范围或条目数达到 65535 时，自动写 ZIP64 extra、ZIP64 EOCD 与 ZIP64 locator。
- 输出目录同时生成 `SHA256SUMS.txt` 与 `模型下载说明.md`。注意：单独使用 `--only` 测试时，请在临时目录输出，以免覆盖仓库外正式发布的完整 `SHA256SUMS.txt`。

## 3. ZIP 内部布局与 `manifest.json` 契约

每个模型包根目录包含：

- `manifest.json`（必需的标准契约文件）
- `安装说明.txt`（中文说明，UTF-8）
- `manifest.json` 中声明的模型文件（位于 `sensevoice/`、`whisper/`、`separate/`、`vad/` 子目录下）

### `manifest.json` Schema

```json
{
  "schemaVersion": 1,
  "bundleId": "mobile-sensevoice",
  "version": "2.2.7",
  "files": [
    {
      "path": "sensevoice/model.int8.onnx",
      "bytes": 239233841,
      "sha256": "<64 位小写十六进制 sha256>"
    }
  ]
}
```

字段约束：

- `schemaVersion`：必须为数字 `1`，其它版本一律拒绝导入。
- `bundleId`：字符串，可选标识（`mobile-sensevoice` / `pc-whisper` / `extra-separate-vad` / `full`）。
- `version`：字符串，生成该包时的软件版本号（仅作记录，模型格式兼容时不随版本失效）。
- `files`：非空数组，每项：
  - `path`：POSIX 风格相对路径，必须通过 `validateEntryPath` 且不得含反斜杠归一化歧义，首段必须是 `sensevoice`、`whisper`、`separate`、`vad` 之一（禁止声明 `manifest.json` 自身或模型目录外的文件）；
  - `bytes`：非负安全整数，必须与实际文件字节数完全一致；
  - `sha256`：64 位**小写**十六进制字符串，导入时用 `crypto.timingSafeEqual` 做常量时间比对。

## 4. 导入器安全与合并规则（`desktop/model-package.js`）

导出接口：

- `validateEntryPath(relPath)`：校验并规范化条目相对路径。
- `readZipEntries(zipPath)`：读取中央目录元数据（`fileName`、`method`、`compressedSize`、`uncompressedSize`、`crc32`、`localHeaderOffset`、`externalAttrs`、`generalPurposeFlag`），不读文件内容。
- `installModelZip(zipPath, targetRoot, opts)`：导入 `.zip` 到目标模型目录。
- `installModelFolder(sourceDir, targetRoot, opts)`：导入用户手动解压好的目录到目标模型目录。

安全校验：

1. **EOCD / ZIP64 / 中央目录解析**：只扫描文件尾部，读取 Central Directory，条目大小、CRC32 与偏移均以中央目录为准，支持带 data descriptor（`flag & 8`）的 zip；自动识别 ZIP64 EOCD 与条目 ZIP64 extra。
2. **Zip-Slip 防护**：拒绝绝对路径、`C:` 盘符（含 `C:foo`）、`\` 开头 UNC、`..` 或 `.` 段、空段（`a//b`）、NUL 与控制字符、ADS 冒号、Windows 保留设备名（`CON`/`NUL`/`COM1` 等）以及以点或空格结尾的路径段。在写入任何文件前一次性预检全部条目。
3. **特殊条目与加密拒绝**：`(externalAttrs >>> 16) & 0o170000 === 0o120000` 判定为符号链接并拒绝；拒绝非普通文件（设备/FIFO 等）；拒绝加密 flag 与非 0/8 压缩方法；拒绝重复路径与文件/目录同名冲突。
4. **流式解压与防 Zip Bomb**：每个文件用 `fs.createReadStream(zipPath, { start, end })` 按精确压缩区间读取，`method === 8` 经 `zlib.createInflateRaw()` 解压，`method === 0` 直接透传；流式 `Transform` 实时计数，一旦超过单文件上限（默认 4 GiB）或总解压上限（默认 8 GiB）立即中止。落盘后核对实际字节数与 ZIP CRC32。
5. **包根剥离**：支持模型文件直接位于包根、`asr-models/` 前缀、任意单层包装目录前缀及组合嵌套，导入后统一映射为 `<targetRoot>/sensevoice/...` 等标准结构。
6. **临时目录与原子合并**：先解压到 `targetRoot/.partial-<random>`，通过 `manifest.json` 大小 + SHA256 复核（无 `manifest.json` 的旧式包则要求 SenseVoice 或 Whisper 完整且体积达到最小合理阈值）后，**只合并本次包内已校验的模型文件**（`manifest.json`、`安装说明.txt` 不拷入模型根目录）。覆盖同名文件用临时文件 rename / 原子替换，绝不删除 `targetRoot` 下其它已有模型目录。任何失败都在 `finally` 中删除 `.partial-*` 目录。
7. **目标目录符号链接防护**：合并前逐级检查目标目录组件，`lstat` 若为符号链接（含 junction）直接拒绝写入，防止写出目标目录之外。
8. **同目标串行锁**：同一 `targetRoot` 的多次导入按调用顺序串行执行，避免并发写冲突。

## 5. 桌面 IPC 与前端桥接契约

`desktop/preload.js` 暴露给 `window.jzNative` 的方法、`desktop/asr.js` 注册的 IPC 通道与 `nt-asr-ui.js` 的调用一一对应：

| `window.jzNative` 方法 | IPC 通道 | 说明 |
| --- | --- | --- |
| `asrStatus()` | `jz:asr-status` | 返回 `ok`、`modelReady`、`runReady`、`runtime`、`modelStatus`、`modelDir`、`defaultModelDir` 等 |
| `asrModelStatus()` | `jz:asr-model-status` | 返回模型安装状态与运行组件就绪状态 |
| `asrSetModelDir(dir)` | `jz:asr-set-model-dir` | 设置自定义模型根目录并关闭常驻 worker |
| `asrOpenModelDir()` | `jz:asr-open-model-dir` | 在资源管理器打开默认模型目录 |
| `asrInstallModelZip(zipPath)` | `jz:asr-install-model-zip` | 导入 `.zip`（不传路径时弹出文件选择框），成功后 `shutdownWorker()` 热重载 |
| `asrImportModelFolder(folderPath)` | `jz:asr-import-model-folder` | 导入已解压的模型目录（不传路径时弹出目录选择框） |
| `asrPickAudio()` / `asrTranscribe(p)` / `asrCancel()` | `jz:asr-pick-audio` / `jz:asr-transcribe` / `jz:asr-cancel` | 音频选择与识别控制 |
| `onAsrProgress(fn)` | 事件 `jz:asr-progress` | 导入过程发送 `{ kind: 'model-import', percent, stage }`，识别过程发送普通进度 |
| `onAsrModelChanged(fn)` | 事件 `jz:asr-model-changed` | 模型导入完成后推送最新状态 |

## 6. 测试

```bash
# 纯 Node 模型分包/导入/安全/桥接一致性测试（真实包不可用时自动 SKIP 真实包测试）
node tools/model-package-test.mjs

# 指定任意真实模型 zip 做导入集成验证
set JIZURA_TEST_MODEL_ZIP=D:\path\to\JIZURA-Model-Mobile-SenseVoice.zip
node tools/model-package-test.mjs

# 完整 ASR 链路 25 项测试（开发机通过 JIZURA_ASR_DIR 指向同时含 ffmpeg 与模型的开发目录）
set JIZURA_ASR_DIR=<repo>\.build-tools\asr
node tools/asr-core-test.cjs all
```
