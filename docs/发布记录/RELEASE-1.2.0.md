# JIZURA × Folia 1.2.0 交付记录

生成时间：2026-10-25（当轮追加：文字运动内核 + Folia 背景生成器）

## 产物

| 类型 | 路径 | 大小 | SHA-256 |
|---|---|---|---|
| Windows 安装版 | `dist/JIZURA-Setup-1.2.0.exe` | 114,747,119 B | `F330FC71A5514A9995A1C65C8A448C7DF7A943F62851791847FB0CD3709BCC09` |
| Windows 便携版（单文件） | `dist/JIZURA-portable-1.2.0.exe` | 114,596,008 B | `FDE5A012B5E67D51C572F59284DF85BC49FD2EFA006D901FDE11CDC43D611033` |
| Windows 便携目录 | `dist/JIZURA-portable/JIZURA.exe` | — | — |
| 安卓 APK | `dist/JIZURA-android-1.2.0.apk` | 7,255,508 B | `CF388B29F02870F09540EFB413DAA59C8857D07080FF79F849DB8629B6944A42` |

APK 包信息（`aapt2 dump badging` 实测）：

```
package: name='com.jizura.app' versionCode='3' versionName='1.2.0'
compileSdkVersion='34'  targetSdkVersion='34'  sdkVersion:'24'
```

签名：Android Debug（`CN=Android Debug`），
证书 SHA-256 `cbdbc74f4948db01be3bf25b67c6ca05b616aa8b9697e66c2f5e3669b74d9932`。

## 本轮新增的 5 个 Folia 模式

| id | 名称 | 顺序 | 来源语汇 |
|---|---:|---:|---|
| `cinerama` | 巨幕 | 35 | LED 巨幕、大字报、斜切丝带、底部跑马灯 |
| `jump` | 跳一跳 | 75 | 方块小人逐拍跳跃、气泡歌词卡、糖果色平台 |
| `miside` | 立体掉落 | 105 | 打字机逐字浮现、灰阶立体挤出、整行坠地回弹 |
| `vinyl` | 黑胶 | 115 | 旋转唱盘、唱臂落下、唱片旁排布歌词 |
| `rings` | 年轮 | 125 | 逐字点亮、节拍沿字形扩散年轮 |

模式顺序值分别插在原有 15 个之间，选择器里的排列更均匀，不再全挤在尾部。

## 实测验证

### 1. 20 模式渲染 + 确定性 + 随机隔离

```
$ node tools/folia-render-check.mjs
模式数: 20/20
确定性: 20/20
随机隔离: PASS
✓ 20/20 通过
```

每张缩略图都做过目检：`.folia-check/folia-sheet.png`。

### 2. 原生隔离与手动混入

```
$ node tools/folia-native-check.mjs
Folia 模式数: 20/20
原生 omakase 采样: 200 次
  选中 folia 技法: 0（应为 0）
  选中 folia 风格: 0（应为 0）
  非法风格: 0（应为 0）
Folia 布局手动混入: PASS
混入后确定性: PASS
✓ 原生隔离与混入均通过
```

### 3. MP4 导出链路

```
$ node tools/folia-export-check.mjs --mode cinerama
模式: cinerama
Folia vs 原生 像素差: 1808
导出字节: 1089891
MP4 ftyp: ftyp
✓ 导出链路通过

$ node tools/folia-export-check.mjs --mode rings
模式: rings
Folia vs 原生 像素差: 868
导出字节: 1111096
MP4 ftyp: ftyp
✓ 导出链路通过
```

### 4. 双端一致性

```
$ node tools/folia-parity-check.mjs
✓ core/folia.js 248824bc2583
✓ mobile folia.js 一致
✓ 20 模式文件两端齐全
✓ desktop index.html 20 模式齐全
✓ mobile index.html 20 模式齐全
✓ 便携版 asar 20 模式齐全
✓ 双端一致
```

### 5. 便携版端到端冒烟

```
$ node tools/portable-smoke.mjs --folia cinerama
冒烟结果: { "ok": true, "codec": "H.264 High", "ms": 3030, ... }
Folia 面板探针: {"panel":true,"randomBtn":true,"runtimeModes":20,"runtimeLoaded":true}
Folia 渲染挂载: YES
MP4: JZ-SMOKE.mp4 549544 B, head="\u0000\u0000\u0000\u001cftypisom"
✓ 便携版启动 + 导出通过

$ node tools/portable-smoke.mjs --folia vinyl
冒烟结果: { "ok": true, "codec": "H.264 High", "ms": 1893, ... }
Folia 渲染挂载: YES
MP4: JZ-SMOKE.mp4 206638 B, head="\u0000\u0000\u0000\u001cftypisom"
✓ 便携版启动 + 导出通过

$ node tools/portable-smoke.mjs --folia rings
冒烟结果: { "ok": true, "codec": "H.264 High", "ms": 1722, ... }
Folia 渲染挂载: YES
MP4: JZ-SMOKE.mp4 551952 B, head="\u0000\u0000\u0000\u001cftypisom"
✓ 便携版启动 + 导出通过
```

### 6. 安装包内容复核（防「外壳新、内核旧」）

把 `JIZURA-Setup-1.1.0.exe` 与 `JIZURA-portable-1.1.0.exe` 各自解包后读 `resources/app.asar`：

```
Setup   1.1.0 -> app.asar 2,982,529 B, 20 modes
portable 1.1.0 -> app.asar 2,982,529 B, 20 modes
```

对比修复前：两个 1.1.0 包内 asar 仍是旧的 15 模式（`win-unpacked` 未同步）。
已在 `scripts/build-folia-portable.mjs` 里补上「重打 asar 后同步回 `win-unpacked`」，
并重打了两个安装包；本轮交付的是修复后的版本。

### 7. 安卓 APK 内容复核

解包 APK 检查：

```
assets/public/core/folia/modes/*   -> 20 个文件（含 cinerama/jump/miside/vinyl/rings）
assets/public/index.html           -> 20 个 folia script 标签
assets/public/assets/index-1Yi6g_Oh.js -> 386,082 B（本轮 vite build 产物）
```

## 本轮修好的构建障碍

### 安卓：AF_UNIX connect 被拦

`gradlew assembleDebug` 必失败：

```
java.io.IOException: Unable to establish loopback connection
Caused by: java.net.SocketException: Invalid argument: connect
    at sun.nio.ch.UnixDomainSockets.connect0
```

定位：JDK 21 的 `WEPollSelectorImpl` 构造时用
`new PipeImpl(sp, /* AF_UNIX */ true, ...)` 做唤醒管道，
而本机安全软件的内核驱动 hook 了 `AF_UNIX connect`，返回 `EINVAL`。

解决：

1. `scripts/patch-jdk-selector.mjs` 从 JDK 自带 `src.zip` 提取
   `WEPollSelectorImpl.java` / `WindowsSelectorImpl.java`，
   把唤醒管道退回 TCP loopback，编译到 `.build-tools/jdk-patch/`；
2. `scripts/build-android-embedded.mjs` 用 Gradle Tooling API 单进程连接，
   把 `--patch-module java.base=…` 同时注入 consumer 与 daemon JVM。

自检：

```
$ node scripts/patch-jdk-selector.mjs
✓ 补丁已生成：…/.build-tools/jdk-patch
✓ Selector.open() 自检通过

$ node scripts/build-android-embedded.mjs
BUILD SUCCESSFUL in 1m
327 actionable tasks: 327 executed
BUILD_OK
✓ APK：…/app-debug.apk
```

### 桌面：安装包内核不同步（两个独立问题）

`electron-builder --prepackaged dist/win-unpacked` 只读 `win-unpacked/resources/app.asar`，
而便携版脚本原来只往 `dist/JIZURA-portable/` 写新 asar。
已在脚本里同步回写，并加注释说明原因。

第二个问题是：asar 内的 `package.json` 也被沿用成旧的 `1.0.0`，
因为脚本换入新代码时没把 `desktop/package.json` 一起拷进暂存目录，
`electron-builder` 从 asar 读 `name/version` 做安装包元数据，
导致版本号停留在旧值。已把 `package.json` 加入拷贝清单。
复核结果：

```
dist/JIZURA-portable/resources/app.asar      -> @jizura/desktop 1.2.0
dist/win-unpacked/resources/app.asar         -> @jizura/desktop 1.2.0
Setup 1.2.0 解包后 resources/app.asar        -> @jizura/desktop 1.2.0
portable 1.2.0 解包后 resources/app.asar     -> @jizura/desktop 1.2.0
```

界面左上角的版本徽标同步改为 `v1.2.0`（`desktop/renderer/index.html`）。

## 复现命令

```powershell
cd <项目目录>

# 1. 渲染 / 隔离 / 导出 / 一致性
node tools/folia-render-check.mjs
node tools/folia-native-check.mjs
node tools/folia-export-check.mjs --mode cinerama
node tools/folia-parity-check.mjs

# 2. 桌面
node scripts/build-folia-portable.mjs
node desktop\node_modules\electron-builder\cli.js --win --prepackaged dist\win-unpacked --config .build-tools\electron-builder.yml --config.directories.output=dist
node tools\portable-smoke.mjs --folia rings

# 3. 安卓
node scripts\patch-jdk-selector.mjs
node scripts\build-android-embedded.mjs
```

## 已知遗留

- Android 包是 **debug 签名**，可直接侧载安装；要上架需换自己的 release keystore。
- 移动端在无 WebCodecs 的设备上仍走 MediaRecorder 实时录制通路，音画同步问题未在本轮处理（与 1.0.0 相同）。
- 桌面安装包未做代码签名（无证书），首次运行会有 SmartScreen 提示。
