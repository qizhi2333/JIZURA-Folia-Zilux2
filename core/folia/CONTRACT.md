# Folia 模式开发契约

## 目标
每个文件实现 **1 个 Folia 歌词动画模式**，纯 Canvas2D，跑在 `core/folia.js` 的运行时上。
不引入任何依赖、不写 DOM、不读全局状态、不联网。

## 文件位置
`core/folia/modes/<id>.js`

## 文件骨架

```js
/* Folia mode: <id> — <中文名> */
(() => {
'use strict';
const F = window.J.FOLIA;

F.register('<id>', {
  name: '<中文名>',
  order: <10..150>,            // 选择器排序，越小越靠前
  desc: '<一句话说明>',
  palettes: ['nocturne', 'crimson'],   // 该模式适合的调色板（可选；省略=全部）
  params: {
    // 随机参数 schema。必须是下面三种之一：
    // { type:'number', min:0, max:1, def:0.5 }
    // { type:'bool',   def:true, chance:0.6 }
    // { type:'pick',   options:['a','b'], def:'a' }
    // 也可以直接写 { def: 0.5 }（不参与随机，给默认值）
    intensity: { type: 'number', min: 0.3, max: 1, def: 0.7 },
  },
  draw(env) {
    // 整帧绘制。env 见下。
  },
});

})();
```

## env 字段（只读，勿改）

| 字段 | 说明 |
|---|---|
| `env.ctx` | CanvasRenderingContext2D，已按设计分辨率缩放（坐标系 = plan.W × plan.H） |
| `env.W` / `env.H` | 设计分辨率（16:9 时 1920×1080 级别） |
| `env.fps` | 输出帧率 |
| `env.t` | 当前时间（秒） |
| `env.pal` | 调色板：`{ bg, fg, sub, accent, accent2, ink, dim, ghostA, ghostB }` |
| `env.params` | 本模式的随机参数（已合并默认值） |
| `env.seed` | 本模式种子（同种子必须同画面） |
| `env.line` | 当前行对象 `{ text, start, end, visEnd, lineText, ... }` 或 null |
| `env.prev` / `env.next` | 上一行 / 下一行 |
| `env.lineIndex` | 当前行下标，-1 = 前奏 |
| `env.lt` | 当前行已播放秒数 |
| `env.p` | 当前行进度 0..1 |
| `env.dur` | 当前行可见时长 |
| `env.beat` | `{ since, len, index, punch(0..1), downbeat }`，无音频时也有 0.5s 假拍 |
| `env.energy` | 当前能量 0..1 |
| `env.beatAmt` | 综合节拍强度（已乘 params.beat） |
| `env.lines` | 全部行 |
| `env.mode` | 模式 id |

## 工具函数（`F.*`，全部可用）

文字：
- `F.text(ctx, text, x, y, opts)` → bbox
  opts: `{ size, font, color, track, alpha, align('center'|'left'|'right'), baseline('middle'|'top'), lead, rot, glow, glowColor, glowSize, stroke, strokeColor, gradient:[[0,c],[1,c]], blend, charFn(i,ch,n,base)→{dx,dy,rot,scale,alpha,color,blur,clipY} }`
- `F.wrap(ctx, text, font, maxW, track)` → string[]
- `F.fitSize(ctx, text, fontKey, maxW, maxH, {track, lead, wrap})` → number
- `F.fontCSS(fontKey, size)` → CSS font string
- `F.font(env, role, size)` → CSS font string（role: display/serif/body/mono）
- `F.measure(ctx, text, font, track)` → width

绘制：
- `F.rect(ctx,x,y,w,h,color,alpha)`
- `F.rrect(ctx,x,y,w,h,r,fill,alpha,stroke,lw)`
- `F.circle(ctx,x,y,r,fill,alpha,stroke,lw)`
- `F.line(ctx,[[x,y],...],color,lw,alpha)`
- `F.arc(ctx,x,y,r,a0,a1,color,lw,alpha)`  (角度制)
- `F.glow(ctx,x,y,r,color,alpha)`
- `F.beam(ctx,x,y,len,width,angleDeg,color,alpha)`
- `F.halftone(ctx,W,H,step,color,alpha,seed)`
- `F.bokeh(ctx,W,H,n,seed,color,alpha)`
- `F.particles(ctx,W,H,t,n,seed,color,{up,alpha,scale})`
- `F.vignette(ctx,W,H,amount,color)`
- `F.scanlines(ctx,W,H,gap,alpha,color)`
- `F.grain(ctx,W,H,amount,seed)`
- `F.letterbox(ctx,W,H,ratio,color,alpha)` → 黑边高度

数值：
- `F.clamp/lerp/TAU/DEG`
- `F.E`（缓动：`outCubic/inCubic/outExpo/outBack/inOutCubic...`）
- `F.rng(seed)` → `{(), range(lo,hi), int(lo,hi), pick(arr), chance(p)}`
- `F.rnd(seed,a,b,c)` / `F.srnd(...)` 稳定哈希随机
- `F.hash(a,b,c,d)` → uint32
- `F.rgba(hex,a)` / `F.mix(hexA,hexB,t)`
- `F.beatAt(plan,t)` / `F.energyAt(plan,t)` / `F.lineAt(plan,t)`

## 硬规则

1. **确定性**：所有随机必须走 `F.rng(env.seed + ...)` 或 `F.rnd(env.seed, ...)`。禁止 `Math.random()`。
2. **无状态**：不要缓存跨帧可变状态；每帧从 `env.t` 重新算。
3. **无 DOM**：不碰 `document`（`F.halftone` 内部除外）。
4. **性能**：单帧绘制调用控制在 ~2500 次以内；粒子总数 ≤ 400。
5. **文字必须有**：当前行文本必须出现在画面里（可拆字、旋转、遮罩，但不能没有）。
6. **节拍响应**：至少一处用 `env.beat.punch` 或 `env.beatAmt`（缩放/亮度/粒子爆发）。
7. **空行安全**：`env.line` 为 null 时画纯背景/氛围，不报错。
8. **不改其它文件**。

## 20 个模式分工

| id | 中文名 | 参考 Folia 模式 | 视觉要点 |
|---|---|---|---|
| sonnet | 商籁 | Sonnet | 电影感分镜、字幕条、镜头推拉、画框 |
| tempera | 拼贴 | Tempera | 网点、色块拼贴、文字反色、剪贴 |
| lumiere | 绘光 | Lumiere | 体积光束、烟雾、浮尘、舞台光 |
| hanabi | 花火 | Hanabi | 日式色块字、烟花、夜空、上升世界 |
| pendolo | 时计 | Pendolo | 机械齿轮、表盘、摆轮、冲击波 |
| diorama | 镜台 | Diorama | 3D 感层叠、粒子、景深、水镜涟漪 |
| partita | 云阶 | Partita | 逐词发光、阶梯排版、sequential |
| cadenza | 心象 | Cadenza | 测量式排版、碎片、包络驱动 |
| cappella | 群唱 | Cappella | 聊天气泡、头像位、多人对话 |
| claddagh | 环誓 | Claddagh | 环形文字、时间线、金属光 |
| fume | 浮名 | Fume | 文字烟雾、article 布局、飘散 |
| monet | 莫奈 | Monet | 印象派色斑、歌词栏、封面感 |
| classic | 经典 | Classic | 逐词发光、简洁居中 |
| still | 静帧 | Still | 极简静态、低占用 |
| tilt | 倾斜 | Tilt | 3D 倾斜卡片、视差 |
| cinerama | 巨幕 | Cinerama（社区模组） | LED 巨幕、大字报、丝带、跑马灯 |
| jump | 跳一跳 | 跳一跳（社区模组） | 方块小人跳跃、气泡歌词卡 |
| miside | 立体掉落 | MiSide（社区模组） | 打字机、灰阶立体、坠地回弹 |
| vinyl | 黑胶 | 黑胶（社区模组） | 旋转唱盘、唱臂、旁排歌词 |
| rings | 年轮 | 52Hz（社区模组） | 逐字点亮、节拍年轮扩散 |
