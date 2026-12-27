# JIZURA 1.3.1 — 语音识别字幕修复

日期：2026-11-14

## 修复内容

### PC（安装版 / 便携版）

- **根因**：`desktop/asr.js` 的 `findAsrDir()` 仍只探测旧 whisper.cpp 的 `whisper-cli.exe`；
  1.3.0 实际随包附带的识别后端已改为 `jizura-asr.exe` + SenseVoice，导致
  `resources/asr` 明明存在却返回「语音识别组件缺失」。
- **修复**：目录探测改为按 `jizura-asr.exe` → `jizura-asr` → `whisper-cli.exe` → `whisper-cli`
  依次探测；打包配置修正为实际使用的 `.build-tools/electron-builder.yml`。
- **验证**：从 `dist/win-unpacked/resources/app.asar` 提取打包后的 `asr.js`，
  使用 `dist/win-unpacked/resources/asr` 内的 exe/模型，真实识别粤语样本：
  `呢几个字都表达唔到我想讲嘅意思。`（5.148 秒，LRC 正常生成）。

### 安卓

- **根因**：WebView 的 `<input type="file">` 只能给出 `blob:` URL；
  `MediaExtractor` 不支持该协议，真机因此报
  `识别失败：Failed to instantiate extractor.`。
- **修复**：
  1. `JizuraAsrPlugin` 新增原生 SAF 文件选择器 `pickAudio()`，返回真实 `content://` URI；
  2. 移动端「语音识别字幕」改为调用原生选择器，不再把 `blob:` 交给 MediaExtractor；
  3. 模型复制改为 `.part` 临时文件后原子替换，并按内置资产的精确字节数校验完整性，
     防止旧版中断复制留下的残模被误判为可用；
  4. 移除未完成的 `downloadModel` 分支（模型已内置，运行不需要联网）。
- **验证**：
  - `npm --prefix mobile run build`：TypeScript + Vite 构建通过；
  - `npx cap sync android`：Web 资源与插件同步通过；
  - `node scripts/build-android-embedded.mjs`：Java 编译与 APK 打包成功；
  - `aapt2 dump badging`：`versionName=1.3.1`、`versionCode=5`；
  - `tools/check-asr-package.cjs`：20 项包内/接口/资源检查全部 PASS。
- **未执行**：安卓真机点击识别。按用户要求停止 ADB 推包，由用户自行安装测试。

## 产物

| 产物 | 字节数 | SHA256 |
|---|---:|---|
| `JIZURA-Setup-1.3.1.exe` | 352,241,252 | `4F769EA4CD762B3900AFAF7DA0C7E57CE6D350E6DD098D0E545030886347CABD` |
| `JIZURA-portable-1.3.1.exe` | 352,088,107 | `CEBA0961EE079F5A21441EE09C7F8912B16CA78215D3A55F4DD60186F1411543` |
| `JIZURA-android-1.3.1.apk` | 192,098,375 | `DA979F5E549E7952089443CA29F7C9A4CA8F3ADA70ED4B37BA399ADF6AFC2FC5` |

## 已知风险

- PC 安装包未做代码签名，Windows SmartScreen 可能提示；便携版同。
- 安卓 API：真机若在系统文件选择器里选中云盘/特殊提供方，部分提供方可能给出
  MediaExtractor 不支持的流；此时界面会显示具体 URI 与原始错误，可用于继续定位。
- AE 面板未在本版同步（本次只修浏览器/桌面/安卓壳）。
