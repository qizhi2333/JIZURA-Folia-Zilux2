# JIZURA-Folia-Zilux2

把歌词、音乐与画面变成一部动态歌词 MV。整合 **JIZURA** 多轨时间轴与原生动画引擎、**原版 Folia 舞台** 与 **原版 Zilux2 舞台**，支持 Windows 桌面端与 Android 手机端。

> ⚠ **Android 手机端说明（纯半成品 / 早期测试版）**：目前**使用测试人数不多**，也许**还有很多 Bug 没有发现**；同时 PC 端大量功能**并没有同步到手机端**，整体属于**纯半成品**，请谨慎用于正式出片。若需稳定制作，请优先使用 PC（Windows）版本。

## 界面与效果预览

![主界面与多轨时间轴](docs/screenshots/preview-1-workspace.png)

![Zilux2 月落星阶舞台](docs/screenshots/preview-2-moonfall.png)

## 核心功能

- **多轨时间轴编辑**：音频波形轨、预设轨、歌词轨自由拖动、裁切、分割、复制与撤销；支持一键重抽片段。
- **自由浮动窗口**：时间轴和预览画面都可弹出为独立窗口拖到副屏；预览浮动时底部自带播放控制栏，时间轴自动占满主窗口空间。
- **三套动画引擎自由切换**：原生动态文字引擎、原版 Folia 舞台、原版 Zilux2 舞台（文闪 / 重合 / 拼合 / 零散 / AM 样式 / 话语 / 月落星阶 / 糖果飞行 / 房间 / 纯字 / 唱片），各自独立随机与配色，互不干扰。
- **可视化镜头动画面板**：双击时间轴歌词块或预设块即可打开动画面板，实时预览效果缩略图并直接套用或微调单个镜头。
- **音乐导入与本地识别**：支持本地音乐文件导入、音乐平台搜歌导入音频与歌词（网易云 / QQ / 酷狗），也支持本地离线语音识别自动打轴。
- **透明导出与绿幕导出**：支持导出带 Alpha 通道的 WebM（VP9）与 MOV（QuickTime / ProRes 4444）透明视频、透明 PNG 序列，以及绿幕/黑幕 MP4。
- **流数据实时上屏**：支持通过 HTTP / WebSocket / UDP / MIDI 将外部实时文本推送到画面上屏。
- **在线热更新**：内置应用内检查更新功能，后续新版本可直接在软件内一键升级（识别模型独立存放，升级不会丢失模型）。

## 本地构建说明

- 安装依赖后运行 `npm run build:core` 会从 `upstream/src/*.js`、中文词条与补丁模块确定性生成 `core/engine.js`、`core/tokens.css`、`core/mp4-muxer.js` 与 `desktop/renderer/legacy-ui*.js`（均为 gitignored 构建产物）。
- `npm run verify` 只做只读内存比对，不写入 `core/` 或 `desktop/`；`npm run check` 会依次执行 `build:core`、`verify`、单元自检与移动端类型检查。
- `npm run test:unit` 会在缺少生成产物时自动先执行 `build:core`，再串行运行纯 Node 自检套件（并自动纳入仓库中存在的可选扩展测试）。
- `npm run extract` 仅用于显式导入新的上游快照行区间，日常构建不要使用。
- `npm run dev` 会先执行 `build:core` 再启动桌面端 Electron，并监听补丁与上游源码变更自动重建。
- `npm run build:desktop` 使用仓库根目录的 `electron-builder.yml`：打包前自动执行 `build:core` 并暂存 `core/` 与 `vendor/kugoumusicapi`（含运行时依赖闭包、解引用符号链接），打包后校验安装产物不包含任何 `.onnx` / `tokens.txt` 模型文件，`resources/asr` 仅含 `jizura-asr.exe` 与 `ffmpeg.exe`。

## 下载与安装

### 1. 下载软件
前往 [Releases 发布页](https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases) 下载最新版本的 Windows 安装包：
- **安装版**：`JIZURA-Setup-x.y.z.exe`，双击按向导安装即可。
- **Android 版**：`JIZURA-android-x.y.z.apk`（如提供），传输到手机安装。

### 2. 安装本地音频识别模型（可选，仅「语音识别」功能需要）
主安装包为减小体积**不再捆绑约 2.4 GB 的离线识别模型**。如果需要使用「语音识别」把无字幕音频自动打成歌词，请获取独立模型包 `JIZURA-ASR-Models-2.2GB.zip` 后按下方方法安装。

**音频识别与模型开源项目 / 下载地址（供参考或自行获取）：**
- **推理与模型框架（sherpa-onnx）**：https://github.com/k2-fsa/sherpa-onnx
- **官方预训练模型发布页（SenseVoice / Whisper 模型来源）**：https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models
  - SenseVoice 模型直链：https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2
  - Whisper large-v3 模型目录（对应 `whisper/` 下的 `large-v3-encoder.int8.onnx`、`large-v3-decoder.int8.onnx`、`large-v3-tokens.txt`）：解压上述官方页面中 Whisper Large-v3 int8 模型包，并将模型文件重命名放入 `asr-models/whisper/` 目录。
- **人声分离模型（Demucs，对应 `separate/htdemucs.onnx`）**：https://github.com/facebookresearch/demucs
- **语音活动检测模型（Silero VAD，对应 `vad/silero_vad_v5.onnx`）**：https://github.com/snakers4/silero-vad
- 音频编码转码组件 **FFmpeg**：https://ffmpeg.org/ ｜ Windows 构建：https://www.gyan.dev/ffmpeg/builds/

**安装方式（任选一种）：**
> 语音识别完全在本地离线运行，音频不会上传到任何服务器。模型只需安装一次，后续软件热更新无需重复安装。

## 快速上手

1. **导入歌词**：在左侧歌词框粘贴歌词（一行一句，带 `[mm:ss.xx]` 时间戳会自动对齐），或点击「读取 LRC」导入歌词文件；也可以点「音乐平台」直接搜歌自动带入音频和歌词。
2. **选引擎、做随机**：在右侧面板选择「原生动画」「Folia」或「Zilux2」，点击「一键生成」或顶栏「Zilux2 随机 / Folia 随机」快速获得一套编排。
3. **微调镜头**：双击时间轴上的绿色歌词块打开动画面板更换效果；拖动时间轴标尺调整播放位置。
4. **导出视频**：在右侧「导出」页选择比例、分辨率和帧率，点「导出 MP4」；若需要透明底叠加到其它画面上，选择底部「透明导出」面板里的 WebM 或 MOV 格式。

## 基本快捷键与操作

- 双击歌词块 / 预设块：打开可视化动画面板（或快捷修改窗口）。
- 时间轴工具栏「重抽选中」：重新随机选中片段的镜头效果。
- 鼠标滚轮（时间轴上）：横向平移时间轴；按住 `Ctrl` 滚轮缩放时间刻度。
- `Space`：播放 / 暂停；`Ctrl+Z`：撤销；`Ctrl+S`：保存项目文件（`.json`）。

## 署名与致谢

- 整合与移植：**K0wAret**（B站：UID 384439558）
- 感谢三个优秀的开源项目及其作者：
  - **JIZURA** — [hakoniwa](https://github.com/852wa/JIZURA)（MIT License）
  - **Folia** — [chthollyphile](https://github.com/chthollyphile/folia-major)（AGPL-3.0 License）
  - **Zilux2** — [KaFuuChino2006](https://github.com/KaFuuChino2006/Zilux2)（AGPL-3.0 License）

## 许可证与版权声明

- 本整合版按 **GNU Affero General Public License v3.0（AGPL-3.0）** 发布，许可证全文见根目录 [`LICENSE`](LICENSE)，各原项目许可原文见 `LICENSES/` 目录与 [`NOTICE.md`](NOTICE.md)。
- 本软件是非官方整合作品，与上述原项目作者无官方隶属关系。
- 使用本工具制作的视频和图片归制作者所有；所用歌词与音乐的权利归各自权利人所有，请确保你拥有合法使用权。

## 反馈问题

使用中遇到 Bug 或有功能建议，欢迎到本仓库的 [Issues](https://github.com/qizhi2333/JIZURA-Folia-Zilux2/issues) 页面提交。如果觉得好用，欢迎点一个 Star ⭐ 支持一下！
