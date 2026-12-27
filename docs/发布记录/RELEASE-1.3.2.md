# JIZURA 1.3.2 — 便携版启动/样式与安卓 ASR 修复

日期：2026-11-14

## 修复内容

### PC（安装版 / 便携版）

1. **便携版打不开的根因**
   - `desktop/main.js` 需要 `./window-state`，但 `.build-tools/electron-builder.yml`
     的 `files` 清单漏了 `window-state.js`；
   - 打包后的主进程启动即抛 `Cannot find module './window-state'`，
     进程保持存活但永远不创建窗口，表现为“双击没反应”。
2. **修复**
   - 把 `window-state.js` 加入 asar 打包清单；
   - 便携版（检测 `PORTABLE_EXECUTABLE_FILE/DIR`）改用独立
     `%APPDATA%\JIZURA-portable`，不再与安装版争抢 `%APPDATA%\JIZURA` 的单实例锁；
   - 启动期模块加载失败时写 `startup-error.log` 并弹错误框，不再静默无窗口。
3. **实测**
   - `dist/win-unpacked`：主进程存活，窗口标题「JIZURA — 歌词动态视频制作工具」；
   - `dist/JIZURA-portable-1.3.2.exe`：启动 25 秒后窗口可见，
     且 `%APPDATA%\JIZURA-portable` 已创建；
   - 从最终 `app.asar` 提取 `asr.js`，用 `dist/win-unpacked/resources/asr`
     真实识别粤语样本通过。

4. **UI 无样式（第二处打包遗漏）**
   - 根因：`--projectDir desktop` 下 `files` 中的 `../core/**` 被过滤，
     `app.asar` 只有 renderer，没有 `core/tokens.css`、`engine.js`、`app.js`；
     页面脚本与样式全部 404，所以显示为浏览器默认排版。
   - 修复：构建前把 `core/` 镜像到 `desktop/core/`，打包规则改为 `core/**`，
     构建结束自动清理暂存目录。
   - 实测（CDP 读取真实页面）：
     - `core/tokens.css` 342 条规则、`desktop.css` 37 条、`bg-ui.css` 38 条；
     - `body` 背景 `rgb(12, 12, 14)`，`.bar` 为 `flex`，`.work` 为 `grid`；
     - `JIZURA_APP` 与 `Mp4Muxer` 均存在，28 个 core 脚本加载成功。

### 安卓

1. **根因**
   - sherpa-onnx 6.25.21 的 `OfflineModelConfig` 16 参 Kotlin 构造器对所有模型子配置
     都做了 `checkNotNullParameter`；
   - 旧代码传了 7 个 `null`，真机在构造阶段直接抛
     `Parameter specified as non-null is null: ... transducer`，
     所以根本还没进入音频识别。
2. **修复**
   - 改为 `new OfflineModelConfig()` 无参构造 + setter，只设置 SenseVoice、
     tokens、线程数、provider、modelType；
   - `OfflineRecognizerConfig` 同样改为无参构造 + setter；
   - 模型位于应用私有目录，`OfflineRecognizer` 的 `AssetManager` 传 `null`，
     走文件路径初始化；
   - 模型复制增加精确字节数校验与原子替换（保留自 1.3.1）。
3. **验证**
   - `node scripts/build-android-embedded.mjs`：Java 编译与 APK 打包成功；
   - `aapt2 dump badging`：`versionName=1.3.2`、`versionCode=6`；
   - `tools/check-asr-package.cjs`：23 项检查全部 PASS。
4. **未执行**
   - 安卓真机点按「语音识别字幕」并等待完整识别结果。
     按用户要求未再经 ADB 安装，需手动安装 APK 验证。

## 产物

| 产物 | 字节数 | SHA256 |
|---|---:|---|
| `JIZURA-Setup-1.3.2.exe` | 353,143,502 | `36521B93AAA093179C65D51F3DBF84A163F465FCABE63F5BCFC9B3E4745A26FA` |
| `JIZURA-portable-1.3.2.exe` | 352,990,356 | `CBD374BF9F49FDDA1CEFA0C1839CEC738A9FC67790A3274D12E6440C57751AE7` |
| `JIZURA-android-1.3.2.apk` | 191,943,377 | `2E4DAF51EDDD39E7778C731255CDD6F5B577485A7CED706FBE88A6CC178EEE69` |
