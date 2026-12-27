# Folia 动画移植（JIZURA 双端）

## 这是什么

把 Folia（[chthollyphile/folia-major](https://github.com/chthollyphile/folia-major)，AGPL-3.0）
的歌词动画**视觉语言**，用 JIZURA 自己的 Canvas2D 渲染管线重写成独立模式；
另吸收了 Folium 社区模组（巨幕 / 跳一跳 / MiSide 掉落 / 黑胶 / 52Hz）的动画语汇。

**不是**嵌入 Folia 的 React/Pixi/Three 运行时。原因：

1. Folia 每个模式是独立 WebGL 运行时，塞进 JIZURA 会同时养两套渲染引擎
2. 移动端（Android WebView）WebGL 支持不稳，导出会炸
3. Folia 是 AGPL-3.0，直接搬代码会让整个分发被 AGPL 覆盖

重写实现只借鉴视觉语法（排版、运镜、色彩、节奏），代码是全新的，JIZURA 仍是 MIT。

## 20 个模式

| id | 名称 | 视觉要点 |
|---|---|---|
| sonnet | 商籁 | 电影分镜、上下黑边、字幕条、镜头推拉、场次标记 |
| tempera | 拼贴 | 网点、色块拼贴、文字反色块、剪贴边缘、纸纹 |
| lumiere | 绘光 | 体积光束、烟雾、浮尘、舞台光、按光束点亮 |
| hanabi | 花火 | 日式色块字、烟花 MG、夜空、世界上升 |
| pendolo | 时计 | 机械齿轮、表盘刻度、摆轮、每拍冲击波 |
| diorama | 镜台 | 伪 3D 层叠平面、粒子景深、水镜涟漪 |
| partita | 云阶 | 逐词发光、阶梯排版、顺序点亮 |
| cadenza | 心象 | 测量式排版、文字碎片、包络驱动、引线标注 |
| cappella | 群唱 | 聊天气泡、头像位、多人对话、逐字浮现 |
| claddagh | 环誓 | 环形文字、时间线刻度、金属光、逐字点亮 |
| fume | 浮名 | 文字烟雾、段落布局、上飘散、低频呼吸 |
| monet | 莫奈 | 印象派色斑、画框、歌词栏扫字 |
| classic | 经典 | 逐词发光、简洁居中、克制光晕 |
| still | 静帧 | 极简静态、低占用、轻呼吸 |
| tilt | 倾斜 | 伪 3D 倾斜卡片、视差层、卡片高光 |
| cinerama | 巨幕 | LED 点阵墙、大字报、斜切丝带、底部跑马灯 |
| jump | 跳一跳 | 方块小人逐拍跳跃、气泡歌词卡、糖果色平台 |
| miside | 立体掉落 | 打字机逐字浮现、灰阶立体挤出、整行坠地回弹 |
| vinyl | 黑胶 | 旋转黑胶、唱臂落下、唱片旁排布歌词 |
| rings | 年轮 | 逐字点亮、节拍沿字形扩散年轮、纯音乐生长感 |

## 交互设计（三条隔离规则）

1. **原生「一键随机 / 随机编排」永远不选 Folia**
   `core/folia.js` 包装了 `J.randomOk`，所有带 `folia: true` 的注册项对随机返回 false。
   实测 200 次原生 omakase：0 次命中。

2. **Folia 有独立的随机按钮**
   只随机 Folia 模式 / 参数 / 调色板 / 种子。桌面端在顶栏「随机生成一版」旁，
   移动端在右下角 ✧ 按钮 + 风格页「Folia」分段里的主按钮。

3. **Folia 技法可手动混进原生动画**
   在「手法」页手动选择带 `Folia` 字样的项：
   - 布局：`Folia 电影字幕` / `Folia 网点拼贴` / `Folia 光束舞台` / `Folia 环形歌词`
   - 装饰：`Folia 烟花` / `Folia 齿轮` / `Folia 浮尘`
   - 入场：`Folia 光圈` / `Folia 打字机`
   - 退场：`Folia 溶解`

## 数据模型

项目 JSON 新增字段（旧项目自动落回 native，零迁移成本）：

```jsonc
{
  "mode": "native" | "folia",
  "foliaMode": "sonnet",           // 20 个 id 之一
  "foliaParams": { },              // 该模式的参数（按模式 schema 白名单过滤）
  "foliaPalette": "nocturne",      // 12 套调色板之一
  "foliaSeed": 20261025
}
```

`mergeProject` 会校验每个字段；非法值落回默认，不会让旧项目打不开。

## 调色板（12 套）

`nocturne` 夜想 · `crimson` 绯红 · `sakura` 樱雾 · `ocean` 深海 · `ember` 余烬 ·
`mint` 薄荷 · `mono` 灰阶 · `paper` 纸墨 · `neon` 霓虹 · `dusk` 暮色 ·
`jade` 青玉 · `violet` 紫电

每个模式可声明 `palettes: [...]` 限定适合的调色板（未声明 = 全部可选）。

## 节拍响应

Folia 复用 JIZURA 已有的 `J.analyzeAudio` 产出（BPM / beats / energy）：

- `env.beat`：`{ since, len, index, punch(0..1), downbeat }`
- `env.energy`：0..1
- `env.beatAmt`：综合强度（已乘模式参数 `beat`）

每个模式至少一处吃节拍：缩放、亮度、粒子爆发、涟漪、冲击波、震屏。
没有音频时也有 0.5s 假拍，画面不会死。

## 文件结构

```
core/
  folia.js                 运行时：调色板 / 工具 / 注册 / 载 / 随机隔离
  folia/motion.js          逐词表演内核（F.perform / F.motion / 6 种布局）
  folia/background.js      Folia 三套背景生成器（geometric / sora / latent）
  folia/
    CONTRACT.md            模式开发契约
    modes/                 20 个模式（每个一个文件）
      sonnet.js tempera.js lumiere.js hanabi.js pendolo.js
      diorama.js partita.js cadenza.js cappella.js claddagh.js
      fume.js monet.js classic.js still.js tilt.js
      cinerama.js jump.js miside.js vinyl.js rings.js
desktop/renderer/
  folia-ui.js              桌面 Folia 面板（独立挂载，不改 legacy-ui.js）
mobile/src/features/
  FoliaPanel.tsx           移动 Folia 面板
```

## 加载顺序（硬约束）

```
mp4-muxer.js → engine.js → folia.js → folia/motion.js → folia/background.js
  → folia/modes/*.js → host.js → app.js
```

`folia.js` 必须在 `engine.js` 之后（要包装 `J.Renderer.prototype.frame` 和 `J.randomOk`），
在 `app.js` 之前（`replan` 里会调 `J.FOLIA.attach`）。

## 验证

```bash
node tools/folia-render-check.mjs    # 20 模式真实渲染 + 确定性 + 随机隔离
node tools/folia-native-check.mjs    # 原生 omakase 200 次隔离 + 手动混入
node tools/folia-export-check.mjs    # MP4 导出链路
node tools/folia-parity-check.mjs    # 双端文件一致 + 加载顺序
node tools/portable-smoke.mjs --folia hanabi   # 便携版端到端
```

## 重建便携版

```bash
node scripts/build-folia-portable.mjs
```

产物：`dist/JIZURA-portable/JIZURA.exe`（打开即用，免安装）。

## 重建安卓 APK（本机可用）

```bash
node scripts/patch-jdk-selector.mjs        # 首次/换 JDK 后跑一次
node scripts/build-android-embedded.mjs    # 产出 dist 里的 APK
```

产物：`dist/JIZURA-android-<version>.apk`。
原理见 [`BUILD-ANDROID.md`](BUILD-ANDROID.md)：本机安全软件 hook 了 AF_UNIX connect，
JDK 的 `WEPollSelectorImpl` 唤醒管道因此崩；补丁把它退回 TCP loopback，
再用 Gradle Tooling API 单进程构建。裸 `gradlew` 仍会失败，属环境限制。

## 重建安装版（Setup.exe）

```bash
node scripts/build-folia-portable.mjs      # 先把 20 模式 asar 同步进 win-unpacked
node desktop\node_modules\electron-builder\cli.js --win --prepackaged dist\win-unpacked \
  --config .build-tools\electron-builder.yml --config.directories.output=dist
```

产物：`dist/JIZURA-Setup-<version>.exe`、`dist/JIZURA-portable-<version>.exe`。
配置在 `.build-tools/electron-builder.yml`（NSIS 可选安装目录、中英日等多语言界面）。
