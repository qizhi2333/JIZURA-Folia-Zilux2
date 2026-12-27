# 文字运动与背景生成：对齐 Folia 的实现方式

生成时间：2026-10-25

## 为什么要重做

上一版的 20 个 Folia 模式，本质是「把一行字摆好 + 整体淡入」，看起来像换了皮肤的 PPT。
对照 Folia 源码后确认，差距不在配色或装饰，而在**驱动的粒度**：

Folia 每个模式都把一行切成词单位，每个单位有独立的
`waiting → active → passed` 生命周期，并对
position / scale / rotation / blur / opacity / color / glow
**各自**做插值；整行只是一个容器。JIZURA 原来的实现是整行一个 `F.text`，所以永远是静态的。

## 修掉的两个底层缺陷

### 1. `lineProgress` 把绝对时刻当成了时长

```js
// 旧（错）
const dur = Math.max(0.2, line.visEnd || line.end || 3 - line.start);
```

`visEnd` / `end` 是**绝对时刻**。第 150 秒的行会被算成 152 秒时长，
于是 `p = (t - start) / 152` 永远到不了 1，所有出场动画（淡出、坠地、溶解）都不会触发。

实测对比（同一行中点取帧）：

| 行 | start | visEnd | 旧 p | 新 p |
|---|---|---|---|---|
| 第 1 行 | 2.0 | 4.6 | 0.283 | 0.500 |
| 第 2 行 | 4.6 | 7.2 | 0.181 | 0.500 |
| 第 3 行 | 7.2 | 12.4 | 0.210 | 0.500 |

修法：`dur = visEnd - start`，至少 0.2s。

### 2. 没有任何模式用逐词时间

`plan.lines` 本来带 `chunks`（引擎按语义切好的词块），但 20 个模式全都没用。
现在新增了 `F.lineTiming` / `F.units` / `F.activeUnit` 等 API，把 chunks 映射到行时间轴上。

## 新增：`core/folia/motion.js`（逐词表演内核）

按 Folia 的语义换成「按绝对时间解析求值」，因此导出与预览逐帧一致、可确定性复现。

### `F.perform(env, unit, opts)` → 单位表演状态

| 字段 | 含义 | 对应 Folia |
|---|---|---|
| `status` | `waiting` / `active` / `passed` | `getWordStatus` |
| `dx` / `dy` | 位移增量 | framer-motion `x` / `y` |
| `scale` | 缩放倍率（active 弹到最大） | `active: scale * 1.4` |
| `rot` | 旋转（passed 持续漂移） | `passed: rotate + passedRotate` |
| `alpha` | 不透明度 | variant `opacity` |
| `blur` | 模糊（waiting 10px → 0） | `filter: blur(10px)` |
| `glow` | 发光强度 | `buildDomTextShadow` |
| `colorMix` | 与强调色混合比例 | `glowWordBodyVariants` |
| `reveal` | 逐字点亮进度 | `getClassicCharGlow` |

### `F.motion(env, opts)` → 逐单位绘制

六种布局，对应 Folia 各模式的排版语汇：

| layout | 形态 | 用在 |
|---|---|---|
| `center` | 居中堆叠 | sonnet / classic / lumiere |
| `stagger` | 左右错落 | — |
| `scatter` | 按种子撒点 | cadenza |
| `column` | 左右两栏 | cappella |
| `stairs` | 阶梯递进 | partita |
| `vertical` | 竖排 | — |

支持 `drawUnit` / `decorate` 回调，让模式保留自己的视觉身份（色块、气泡、测框、引线）。

## 新增：`core/folia/background.js`（Folia 背景生成器）

对齐 Folia `src/components/visualizer/backgrounds/` 的三套真实实现。

### 1. `geometric` —— 通用几何背景

来源：`common/GeometricBackground.tsx` + `GeometricBackground.css`

- 15 个几何体（circle / square / triangle / cross），按 seed 撒点
- 每个自带 duration / delay / opacity / reverse / filled / rotation
- 各自跑 keyframes：`0%`/`100%` → `translate(-15·dir, 30·dir)`，`50%` → `translate(15·dir, -30·dir)`，同步旋转 0→360
- 缩放吃音频分频：circle←bass、square←lowMid、triangle←mid、cross←treble，区间 `[10,200] → [0.95,1.45]`
- 20 个上升粒子：`translateY 0 → -100px`，透明度 `0 → peak → 0`
- 收尾 radial vignette（transparent 40% → rgba(0,0,0,.6) 100%）

### 2. `sora` —— 星空粒子

来源：`backgrounds/sora/SoraBackground.tsx`（原实现是 GL_POINTS 着色器）

- 150 个点，每个由 `hash2(seed)` 派生 speed / size / y / x / blink / colorType
- `x = fract(x_rand + t·speed)` 横向平移并在边界回绕
- `y = -0.45 + y_rand·0.9 + sin(t·0.3 + y_rand·2π)·0.005`
- `pointSize = max(2, size·H·3.5)`
- `blink = 0.3 + 0.7·sin(t·(1 + blink_rand·2.5) + x_rand·2π)`
- `colorType > 0.9` 用强调色，其余用主色

### 3. `latent` —— 封面取色流体

来源：`backgrounds/latent/LatentBackground.tsx`（原实现是 Paper 的 MeshGradient + Dithering 双着色器）

- 底层：6 团径向色斑按音频包络漂移、呼吸
- 上层：Bayer 4x4 ordered dithering，`size` 随 bass 收缩，`warp` 随 mid 变化
- 速度 / 扭曲 / 旋涡吃 `bass / mid / power`

### 合成方式

20 个模式各自都会先铺满底色，所以背景不能画在它们之前（会被整块盖掉）。
改为在模式绘制之后用 **soft-light** 叠一层：

- 只在明暗上做轻微调制，不会盖住文字可读性
- 深浅两套调色板都能用同一套逻辑
- 强度默认 0.55，可用 `opt.backgroundStrength` 调

每个模式的默认背景：

| 背景 | 模式 |
|---|---|
| `geometric` | sonnet / tempera / partita / cadenza / cappella / classic / still / tilt / jump |
| `sora` | hanabi / pendolo / claddagh / cinerama / miside / rings |
| `latent` | lumiere / diorama / fume / monet / vinyl |

可在 `plan.folia.background` 覆盖，或传 `{background:'none'}` 关掉。

## 加载顺序（硬约束）

```
mp4-muxer.js → engine.js → folia.js → folia/motion.js → folia/background.js
  → folia/modes/*.js（20 个）→ host.js → app.js
```

`motion.js` 与 `background.js` 都必须在 `folia.js` 之后、模式文件之前；
桌面、移动端、以及 `tools/` 下的 5 个验证脚本都要按这个顺序引。

## 实测验收

### 20 模式渲染 + 确定性 + 随机隔离

```
$ node tools/folia-render-check.mjs
模式数: 20/20
确定性: 20/20
随机隔离: PASS
✓ 20/20 通过
```

### 「文字真的在动」——同一行五个时间点的帧签名

同一行取 `t = line+0.02 / +0.18 / +0.45 / mid / +0.85` 五帧，逐帧算整帧像素哈希：

```
mode        unique/5
sonnet      5/5
tempera     5/5
hanabi      5/5
lumiere     5/5
cinerama    5/5
partita     5/5
cadenza     5/5
cappella    5/5
jump        5/5
claddagh    5/5
fume        5/5
monet       5/5
pendolo     5/5
miside      5/5
classic     5/5
vinyl       5/5
diorama     5/5
still       5/5
rings       5/5
tilt        5/5

ALL MODES MOVE
```

20 个模式全部 5/5 帧不同。改之前 cinerama / miside / rings 等模式会出现「五帧同哈希」的静态帧。

### 报错归零

逐个模式 `draw` 包 `console.warn` 捕获：

```
OK    sonnet / tempera / hanabi / lumiere / cinerama / partita / cadenza
OK    cappella / jump / claddagh / fume / monet / pendolo / miside
OK    classic / vinyl / diorama / still / rings / tilt
```

（子智能体改 `cadenza` / `cappella` 过程中曾漏 `const E = F.E`，导致整模式落回 fallback，已修。）

### 双端一致 + 产物内复核

```
$ node tools/folia-parity-check.mjs
✓ core/folia.js cd1abf80e27a
✓ mobile folia.js 一致
✓ 20 模式文件两端齐全
✓ desktop index.html 20 模式齐全
✓ mobile index.html 20 模式齐全
✓ 便携版 asar 20 模式齐全
✓ 双端一致
```

解包复核：

```
Setup 1.2.0    -> pkg=1.2.0 modes=20 motion=true background=true
portable 1.2.0 -> pkg=1.2.0 modes=20 motion=true background=true

APK: core/folia entries=22  modes=20
  shared: assets/public/core/folia/background.js (14,416 B)
  shared: assets/public/core/folia/motion.js     (15,761 B)
  index.html script 顺序正确（motion → background → 20 modes）
```

## 工具链修复

`tools/folia-sheet.mjs` / `folia-one.mjs` / `folia-render-check.mjs` /
`folia-native-check.mjs` / `folia-export-check.mjs` 原来都只引到 `folia.js`，
新模式下会抛 `F.perform is not a function` 并落回 `mode not loaded` 兜底
—— 这也是当初缩略图整排变成「FOLIA / mode not loaded」的原因。5 个脚本已分别补上
`motion.js` 与 `background.js` 的 `<script>`。

## 顺手修掉的三个视觉溢出

| 模式 | 问题 | 修法 |
|---|---|---|
| cappella | 气泡 `anchor.x ± W*0.30` 再叠宽度，长句直接冲出画面 | 宽度夹在 `W*0.5 - gutter`，按左右两侧分别 clamp |
| miside | 字号按整行算 → 超出 rowH，逐单位堆叠时字压字；且所有单位掉到同一条 floorY | 字号按最长单位算并受 rowH 上限约束；每个单位落到自己那一层 |
| vinyl | 歌词区太窄 + 字号按整行算，长词压到唱片上 | 同样改为按最长单位算并受 rowH 约束 |
| rings | 同上 | 同上 |
