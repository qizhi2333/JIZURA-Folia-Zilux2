# JIZURA 1.3.3 — 逐句分段识别 + 双端进度

日期：2026-11-14

## 修复内容

### 只识别出一句、且落在前奏

- 根因：1.3.2 把整首音频作为**一个** OfflineStream 送入 SenseVoice，
  返回的唯一 segment 固定为 `start=0, end=总时长`，因此 LRC 只有一句，
  并且时间落在 0 秒。
- 修复：
  - 桌面端新增 `desktop/asr-segment.js`，对 ffmpeg 转出的 16k mono WAV
    做 20ms RMS 能量分段（自适应阈值、静音合并、最短 0.8s、最长 12s）；
  - 每个语音段分别调用 `jizura-asr.exe`，过滤空结果，按真实起点生成 LRC/SRT；
  - Android 在 PCM 层实现同一套分段（Java `detectSpeechRanges`），
    后续逐段识别并返回真实时间。

验证（带 3 秒前奏 + 两段人声的测试音频，15.74 秒）：

```
[00:03.80]呢几个字都表达唔到，我想讲嘅。
[00:10.76]开饭时间早上9点至下午5点。
```

该结果由最终 `dist/win-unpacked/resources/app.asar` 内提取的
`asr.js` + `asr-segment.js` 实际跑出，不是源目录代码。

### Android `libonnxruntime.so` 缺失

- 根因：`com.bihe0832.android:lib-sherpa-onnx:6.25.21` 的 AAR 只带
  `libsherpa-onnx-jni.so`；运行时依赖 `lib-onnx:6.16.7` 提供的
  `libonnxruntime.so`，但项目只把 AAR 放进 `libs/`，Gradle 没有把
  传递依赖的原生库合并进 APK。
- 修复：`scripts/stage-onnxruntime.mjs` 从 `lib-onnx` AAR 抽取四个 ABI 的
  `libonnxruntime.so`，复制到 `mobile/android/app/src/main/jniLibs/`。
- 验证：`tools/check-native-libs.cjs` 检查 APK 内 4 ABI × 2 库全部存在。

### 可视化进度

- 桌面 ASR 内联面板：语言选择、阶段文字、百分比、进度条、取消/关闭；
  不再使用 `window.prompt` / `window.confirm`；
- 主进程 `desktop/asr.js` 通过 `jz:asr-progress` 推送
  「检查语音模型 → 解码音频 → 分段识别（n/N）→ 整理字幕 → 完成」；
- Android 插件通过 `asrProgress` 事件推送同一套阶段百分比，
  `LyricsTab` 渲染进度条；Java 端在模型检查、解码、每段识别、
  整理字幕、完成时发事件。

## 产物

| 产物 | 字节数 | SHA256 |
|---|---:|---|
| `JIZURA-Setup-1.3.3.exe` | 353,146,694 | `CA45E10278FB7D30769665356DBDA9C8268EBFCE3C8EF6B42F942084073328CF` |
| `JIZURA-portable-1.3.3.exe` | 352,993,554 | `2F3D6C014CDAABC247CB7E061EA653A3390DAA3336324A116DCCD7E0437AFDC7` |
| `JIZURA-android-1.3.3.apk` | 254,542,846 | `81C590A34682379974E81461C2413EEE42F4A888B0495A437DC624DB91751F49` |

APK：`versionCode=7`、`versionName=1.3.3`。

## 未执行

- Android 真机完整歌曲识别尚未执行（需要重新连 ADB 并由用户手动安装）。
- 桌面 GUI 点击链路尚未再次自动点按（上轮 CDP WebSocket 连接卡住），
  但最终 asar 的分段 ASR 后端已用真实音频验证。
