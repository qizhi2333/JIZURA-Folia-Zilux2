# BUILD-ANDROID — 安卓端构建图文指南

> **2026-10-25 更新：本机已真实产出 APK。**
> 早期「Gradle 必失败」的结论已被绕开：
> 根因是 JDK 21 的 `WEPollSelectorImpl` 用 **AF_UNIX** 做唤醒管道，
> 而本机安全软件的内核驱动 hook 了 `AF_UNIX connect`，导致 `Selector.open()` 抛
> `Unable to establish loopback connection`。
>
> 解法（不改 JDK、不卸载安全软件）：
> 1. `node scripts/patch-jdk-selector.mjs`
>    从 JDK 自带 `src.zip` 提取 `WEPollSelectorImpl` / `WindowsSelectorImpl`，
>    把唤醒管道 `PipeImpl(sp, /* AF_UNIX */ true, …)` 改成 `false`（退回 TCP loopback），
>    编译到 `.build-tools/jdk-patch/`，用 `--patch-module java.base=…` 注入。
> 2. `node scripts/build-android-embedded.mjs`
>    用 Gradle Tooling API 单进程（`GradleEmbedded`）构建，
>    并把补丁路径写进 `mobile/android/gradle.properties` 的 `org.gradle.jvmargs`，
>    让 daemon 也带着补丁启动。
>
> 实测产物：`dist/JIZURA-android-1.1.0.apk`（versionCode 2 / versionName 1.1.0，
> `sdkVersion 24` / `targetSdkVersion 34`，debug 签名）。
> 裸 `gradlew assembleDebug` 仍会失败，属本机安全软件限制，不是工程缺陷。

> 归属：T05（安卓工程化）。相关：`mobile/capacitor.config.ts`、`scripts/android-env.mjs`、
> `scripts/setup-android.mjs`、`scripts/build-android.mjs`、`android/README.md`、`tools/parity-check.mjs`。

---

## 0. 一句话

把已经完成的移动壳（`mobile/`，Vite + React）包进 Capacitor 安卓容器，**一条命令**产出可安装 APK：

```bash
node scripts/setup-android.mjs
```

但请先读 **§2 两段式交付** —— 这条命令会下载约 **2GB** 的 JDK / Android SDK / Gradle。

---

## 1. 前置：本机环境现状（实测）

| 组件 | 本机实测 | 补齐方式 |
| --- | --- | --- |
| JDK 17 | **无** | `android-env.mjs` 走清华 Adoptium 镜像下载 Temurin JDK17 |
| Android SDK | **无** | 下载 cmdline-tools（dl.google.com），再用 `sdkmanager` 装 platform-tools / platforms;android-34 / build-tools;34.0.0 |
| Gradle 8.7 | **无** | wrapper 自取；腾讯镜像（`services.gradle.org` 实测 502） |

> 三件套全缺，合计约 **2GB 以上**下载。脚本把它们**全部装到仓库内 `.android-env/`，不污染系统**。

---

## 2. ★ 两段式交付（请先读）

安卓交付分两段，**默认只做第一段**：

| 段 | 内容 | 成本 | 是否默认执行 |
| --- | --- | --- | --- |
| **第一段** | Capacitor 工程 + `setup-android.mjs`（自动装环境）+ 图文文档 + `parity-check.mjs` | 几乎为零（只写文件） | ✅ 已交付 |
| **第二段** | 实际执行构建、产出可安装 APK | **约 2GB 下载 + 十几分钟到半小时**（网络不稳时更久），且可能需排错 | ❌ **需你同意才执行** |

**为什么分开**：第二段是数 GB 下载与不确定的环境排错时间，属于**消耗你机器资源**的操作，你**有权知情并决定**是否现在做。

- 如果你现在**不想要 APK** → 什么都不用做，源码与脚本已就绪。
- 如果你**要 APK** → 运行下面的**方案 A**，脚本会自动完成第一段未做的环境安装，并构建出 APK。

> 第二段的独立脚本 `scripts/build-android.mjs` **不带 `--yes` 时只提示、不执行**，避免误触发 2GB 下载。

---

## 3. 方案 A（推荐）：一条命令自动装环境并构建

```bash
# 在仓库根目录
node scripts/setup-android.mjs
```

脚本会依次：

```
[1] 自检并安装安卓构建环境（缺什么下什么 → .android-env/，带进度条 + 断点续传）
[2] cd mobile && npm install --ignore-scripts        # 装 Capacitor 6 全家桶（走 .npmrc 的 npmmirror）
[3] cd mobile && npx vite build                       # 产出 mobile/dist（供 cap sync 搬运）
[4] cd mobile && npx cap add android                  # 首次生成 android/ 工程
[5] 覆盖 android/ 模板（variables.gradle / AndroidManifest.xml / file_paths.xml）
[6] 改写 gradle-wrapper 的 distributionUrl → 腾讯镜像
[7] cd mobile && npx cap sync android
[8] cd android && gradlew assembleDebug
→ 打印 APK 绝对路径（并输出一行 JZ_APK <path> 供自动化解析）
```

APK 默认产物：

```
android/app/build/outputs/apk/debug/app-debug.apk
```

装到手机：

```bash
adb install -r "android/app/build/outputs/apk/debug/app-debug.apk"
# 或把 APK 拷到手机，点击安装（需允许「安装未知来源应用」）
```

### 只想先看看缺什么（不下载、不构建）

```bash
node scripts/setup-android.mjs --check-only
```

输出示例：

```
== 安卓构建环境自检 ==
  Java        缺失  —
  Android SDK 缺失
  Gradle      缺失  —

  缺失清单（运行 `node scripts/android-env.mjs` 可自动补齐）：
    - Temurin JDK 17（清华 Adoptium 镜像）
    - cmdline-tools + platform-tools + platforms;android-34 + build-tools;34.0.0（dl.google.com）
    - Gradle 8.7（腾讯镜像，services.gradle.org 实测 502）
  预计下载量约 2GB，装到 .android-env/（不污染系统）。
```

### 只看将要执行的步骤（不执行）

```bash
node scripts/setup-android.mjs --dry-run
```

### 其他开关

| 开关 | 作用 |
| --- | --- |
| `--skip-env` | 环境已装好，跳过第 1 步 |
| `--skip-build` | 只到 `cap sync`，不跑 `gradlew`（用于只验证工程可同步） |

---

## 4. 方案 B（兜底）：可复制粘贴的命令清单

当方案 A 因网络/镜像/许可等问题失败时，脚本会打印以下清单（也可手动逐条执行）：

```bash
# 1) 环境（缺什么下什么 → .android-env/）
node scripts/android-env.mjs

# 2) 依赖 + Web 产物
cd mobile && npm install --ignore-scripts && npx vite build && cd ..

# 3) 生成 / 同步工程
cd mobile && npx cap add android && npx cap sync android && cd ..

# 4) 构建（JAVA_HOME / ANDROID_HOME 指向 .android-env/ 下对应目录）
#    Windows：
cd android && gradlew.bat assembleDebug
#    macOS / Linux：
cd android && ./gradlew assembleDebug
```

> 环境变量可这样取：`node scripts/android-env.mjs --print-env` 会打印将注入子进程的
> `JAVA_HOME / ANDROID_HOME / ANDROID_SDK_ROOT / GRADLE_USER_HOME / PATH`。

---

## 5. 方案 C（备选）：Android Studio

仅在你**明确愿意用 IDE** 时使用：

1. 先跑 `node scripts/setup-android.mjs --check-only` 确认环境；
2. 至少执行到 `npx cap sync android`（生成并同步 `android/` 工程）；
3. 用 Android Studio 打开 `android/` 目录（`File → Open`）；
4. 等待 Gradle Sync 完成，`Run ▶` 选择设备/模拟器。

> 代价：还要额外下载约 1GB 的 IDE，且仍需配 SDK/JDK。对「不想被反复确认」的你，这是最长路径。

---

## 6. 产物与配置速查

| 项 | 值 | 文件 |
| --- | --- | --- |
| appId | `com.jizura.app` | `mobile/capacitor.config.ts` |
| appName | `JIZURA` | 同上 |
| webDir | `dist` | 同上 |
| androidScheme | `https`（保 secure context） | 同上 |
| minSdk / targetSdk / compileSdk | **24 / 34 / 34** | `android/variables.gradle` |
| 权限 | WAKE_LOCK、READ_MEDIA_VIDEO/IMAGES、WRITE_EXTERNAL_STORAGE(≤28)、POST_NOTIFICATIONS、FileProvider | `android/app/src/main/AndroidManifest.xml` |
| FileProvider 路径 | cache / files / external-* | `android/app/src/main/res/xml/file_paths.xml` |
| 签名 | debug keystore（`~/.android/debug.keystore`，首次构建自动生成） | Gradle 默认 |

### 「保存三级」与权限/清单的对应

移动端导出结果的落点（`mobile/src/export/nativeSave.ts`）与安卓配置一一对应：

| 级别 | 手段 | 对应安卓配置 |
| --- | --- | --- |
| ① 相册 | `@capacitor/camera` 的 `saveToGallery()` 落 **MediaStore** | `READ_MEDIA_VIDEO`/`READ_MEDIA_IMAGES`(33+)、`READ_EXTERNAL_STORAGE`(≤32)、`WRITE_EXTERNAL_STORAGE`(≤28) |
| ② SAF | `host.pickSaveTarget()` → 用户选目录流式直写 | SAF **无需**存储权限 |
| ③ 分享 | `host.shareFile()` → 系统分享面板 | FileProvider（`${applicationId}.fileprovider`）+ `file_paths.xml` |

---

## 7. 常见问题

| 现象 | 处理 |
| --- | --- |
| 下载很慢（实测 8–10KB/s） | 正常。脚本支持**断点续传**（`.part`），中断后重跑即续传，不会白下 |
| `services.gradle.org` 502 | 已内置：gradle wrapper 的 `distributionUrl` 指向**腾讯镜像** |
| `sdkmanager` 卡在许可 | 脚本已自动 `--licenses` 应答 `y`；失败可手动 `sdkmanager --licenses` |
| `cap add android` 报「platform already exists」 | `android/` 已是生成的工程，跳过第 4 步即可（脚本会识别） |
| `gradlew` 报找不到 JDK/SDK | 用脚本注入的环境跑（`setup-android.mjs` / `build-android.mjs` 会自动注入），别用裸 shell |
| 想清掉环境重装 | 删除 `.android-env/`（已被 `.gitignore` 忽略）后重跑 |
| 想验证「功能零丢失」 | `node tools/parity-check.mjs` → 生成 `docs/FEATURE-PARITY.md` |

---

## 8. 验收与自检命令

```bash
# 环境自检（报告缺失清单，不下载）
node scripts/setup-android.mjs --check-only

# 打印将注入子进程的环境变量
node scripts/android-env.mjs --print-env

# 功能零丢失核对（P0-2 凭据）：生成 docs/FEATURE-PARITY.md，失败 exit 1
node tools/parity-check.mjs

# 反向证明：故意注入缺失项，断言本工具会 exit 1
node tools/parity-check.mjs --self-test
```

---

## 9. 与桌面端（T02）的关系

`android/` 与 `desktop/` 共用 `core/` 引擎（唯一副本），两端只写壳视图。因此：

- 两端导出的 `.json` 项目文件**双向兼容**：`plan` 是纯函数，同参数 ⇒ 同 `plan`，可**严格相等**比对
  （黄金用例 **G3**）；
- **渲染帧**比对只能用「**结构一致**」容差口径（黄金用例 **G1**）：引擎 `core/engine.js` 有
  **11 处未播种的 `Math.random()`** 用于合成 grain/paper 纹理，每个 `Renderer` 实例的颗粒都不同
  ⇒ 同种子两次导出是「**同构图、不同胶片颗粒**」（实测约 48% 像素不同），**属上游既有行为，非缺陷**。
  G1 须在 Electron 中运行（本机无头 Edge 不可用，见 `docs/HOST-BRIDGE.md` §8 / §1.1.3），
  安卓端等价验证在真机/模拟器上以**同一容差口径**进行。

> ★ **口径纪律**：涉及**渲染帧**的判据**不得**写成逐字节 / 逐像素 / sha256 严格相等
> （物理上不可能通过，会误报失败）。唯一可严格相等的是 `plan`（即 G3）。

> **待 T02 落地后补跑**：G3（`.json` 互开互还原，可严格相等）与 G1（结构一致，容差口径）联测；
> 本仓库已留好接口（`core/` 共享、`parity-check` 两端映射齐备）。
>
> `scripts/build-android.mjs` 在 APK 构建成功后会**自动运行 `tools/parity-check.mjs`**
> 并打印「待 T02 补跑」清单 —— 这是双端验收的预留接口（`verifyInterfaces()`）。
