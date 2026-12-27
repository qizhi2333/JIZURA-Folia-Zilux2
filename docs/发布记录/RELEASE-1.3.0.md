# JIZURA × Folia 1.3.0 交付记录

生成时间：2026-11-14

## 本轮内容

- 引擎升级到上游 JIZURA v0.13.0：部件 860 → 1,715（+855），新增 `追加分2`（默认关闭）。
- 桌面端补齐「使用新增特效 2」开关与「追2」徽标；旧项目默认不启用。
- 新增本地语音识别字幕：中文 / 粤语 / 英语 / 日语 / 自动。
  - 桌面：`jizura-asr.exe`（SenseVoice + sherpa-onnx）本地推理，不上传音频。
  - 安卓：`JizuraAsr` Capacitor 插件；模型随 APK 内置，首次识别时解压到应用私有目录。
- 版本号统一为 1.3.0。

## 产物

| 类型 | 路径 |
|---|---|
| Windows 安装版 | `dist/JIZURA-Setup-1.3.0.exe` |
| Windows 便携版（单文件） | `dist/JIZURA-portable-1.3.0.exe` |
| Windows 便携目录 | `dist/JIZURA-portable/JIZURA.exe` |
| 安卓 APK | `dist/JIZURA-android-1.3.0.apk` |

## 已实测

- 引擎注册表：总计 1,715 件；`x2=855`；默认 `extra2=false`。
- SenseVoice 官方样本 yue/zh/ja/en 四语识别结果正确。
- 桌面成品内 `jizura-asr.exe` 对 `yue.wav` 输出：
  `呢几个字都表达唔到我想讲嘅意思。`（SRT 0.000 → 5.148s 已生成）。
- Windows 便携版启动 + Folia 导出冒烟通过：H.264 MP4 435,161 B，`ftyp` 合法。
- 安卓 APK：`versionCode=4` / `versionName=1.3.0`，包内含 `assets/asr/model.int8.onnx` 与 `arm64-v8a` 等 JNI。

## 未执行 / 已知限制

- **安卓真机识别未验收**：ADB 安装传输过慢，本轮按用户要求停止；未在 V2343A 上实际点按测试。
- Windows 安装包未做代码签名（无证书），SmartScreen 会提示。
- 粤语不是 Whisper 的原生独立语言；本版已改用 SenseVoice（`zh-en-ja-ko-yue`）作为唯一识别引擎。
- AE 面板未同步到本封装版（本版只更新浏览器/桌面/安卓壳）。

## 复现命令

```powershell
cd <项目目录>

# 桌面
node scripts\build-folia-portable.mjs
node desktop\node_modules\electron-builder\cli.js --win --prepackaged dist\JIZURA-portable --config .build-tools\electron-builder.yml --config.directories.output=dist
node tools\portable-smoke.mjs --folia sonnet

# 安卓
cd mobile
..\node_modules\.bin\vite.cmd build
node ..\node_modules\@capacitor\cli\bin\capacitor sync android
cd ..
node scripts\build-android-embedded.mjs
```
