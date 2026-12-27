# 新时间轴 / 音乐平台 / 识别优化 — 本轮交付说明（2026-12-16）
本文件为操作手册，不含用户数据。旧源码备份位于 ..\jizura-folia.pre-timeline-src-20261216（仅源码目录）。

## 1. 新时间轴（替换旧时间轴）
- 启动后底部常驻新时间轴 #ntDock；旧画布 #timeline 与浮窗 #tlPanel 已停用（CSS 隐藏；#btnTimelinePanel 隐藏）。
- 默认 3 轨：音频 / 预设 / 歌词；`＋轨道` 可加到 5 轨（叠加、效果），第 6 条被拒绝（提示“最多 5 条轨道”）。
- 操作：单击/Shift·Ctrl 多选/空白拖动框选；拖动片段移动（可跨同类型轨）；拖两端裁切；双击音频片段或按 S 在播放头处分割；Delete 删除；⇤ 波纹删除；复制/粘贴（Ctrl+C/V）；撤销/重做（Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y）。
- 重抽：选中片段后点「🎲 重抽选中」或检查器「只重抽此片段」。仅改选中片段 seed（独立派生），其他片段、时间、预设不动；锁定（🔒）或检查器勾选「锁定外观/种子」后跳过。多选时各自独立。
- 预设轨/叠加/效果轨：右键或双击空白添加片段；检查器选择引擎（native 风格 / theme / Folia）与预设/调色板。Folia 预设片段按整段覆写渲染；native 预设是叠加型。
- 播放头/标尺：点击或拖动定位；滚轮横移；Ctrl+滚轮缩放；缩放条 + 全曲按钮。
- 预览：播放头所在时刻的替换型 section（Folia 预设 > lyric 片段）用局部 plan 渲染；空隙用 gapPlan；导出走同一 plan（J.exportMP4 渲染时按 plan.timeline 路由）。
- 旧项目：加载后自动从 project.lyrics + timing 迁移为歌词片段；保存时附带 timeline（serializeProject）。撤销历史在面板内维护（120 步）。
- 源文件：core/nt/timeline-{model,audio,compiler,bridge}.js；desktop/renderer/timeline2.{js,css}；desktop/renderer/nt-presets.js；desktop/renderer/legacy-ui.js 的 replan/draw/runExport/AP 接入。

## 2. 音频识别（本地离线）
- 按钮：标题栏「🎙 音频识别」→ 选文件 → 语言/人声分离 → 开始识别；可取消；结果可改时间/文本、删除、勾选合并、试听单段/全部；「应用到时间轴（替换歌词轨）」把识别结果作为独立 lyric 片段写入（带逐词时间）。
- 引擎：优先 Whisper large-v3（.build-tools/asr/whisper，分离后识别）；缺失时 SenseVoice（VAD 真实语音窗 + 逐词时间）；模型常驻 worker（--serve），取消会结束进程树并清理临时文件；结果/分离产物按 sha256+模型版本+参数缓存（userData/asr-cache 或系统 temp，上限 1024MB）。
- 旧版 exe 不支持 --serve 时自动退回单次调用；无 exe 时可设 JIZURA_ASR_PYTHON 使用 Python 版 asr-cli.py。
- exe 已重建：.build-tools/asr/jizura-asr.exe（2026-12-16 16:53）。注意：Whisper 当前 int8 decoder 不产词级 timestamps（words 仅在模型提供时输出）；SenseVoice 有词级时间。
- 源文件：desktop/asr.js、desktop/asr-cli.py、desktop/renderer/nt-asr-ui.js、desktop/renderer/nt-asr.css。

## 3. 音乐平台导入（仿 Folia，JIZURA 自有会话）
- 按钮：「🎵 音乐平台」→ 平台标签（网易云 / QQ / 酷狗 / 账号登录）→ 输入歌手+歌名搜索 → 选候选 → 查看歌词 →「导入到时间轴」。
- 主进程模块 desktop/music.js + desktop/music/{index,logic,store,netease,qq,kugou}.cjs；会话用 safeStorage 加密保存在 userData/music-session/<provider>.json；IPC：music:status/login-start/login-poll/logout/search/lyrics/audio/cancel（preload → window.jzNative.music）。
- 边界：只使用当前登录身份/匿名能正常返回的地址；试听片段（preview startMs/endMs）按试听标注并仅导入该区间；无地址时不建音频片段（仅歌词并提示）。不复用 Folia 登录态，不做解 VIP/拼装整首。
- 结构：音频片段 audioId 指向 state.audioSources[id]；歌词片段按平台 LRC 生成（同一时间戳多行合并：主歌词 + translation），逐词 <mm:ss.xx> 转 words；导入完成后会合成时间线音频并触发 replan。
- 依赖：package.json 新增 @neteasecloudmusicapienhanced/api 4.41.1、@yakult-green-tea/qq-music-api 3.3.3、kugoumusicapi v1.6.0（GitHub 源码包）；electron-builder.yml 已加入 music.js / music/**。

## 4. 上游更新（v0.13.0 → v0.14.0）
- 已把上游 v0.14.0 的抽取源快照放到 upstream/（zh-hans/index.html + src/app），更新 tools/extract-engine.mjs 的新行号区间；core/engine.js、tokens.css、mp4-muxer.js、legacy-ui.raw.js 已替换为 v0.14.0 抽取产物，tools/verify-parity 全绿、smoke-load 通过。
- v0.14.0 无新增部件/预设（仍 1715 个）；新增了拍检测改进（三频带 onset + Ellis DP）、行级 reroll/lock 不波及其他行、末尾 fadeFinish、编辑器批量操作等。引擎层已合入；v0.14 的新 UI 控件（批量编辑、cut 拖拽等）未移植（旧 desktop/renderer/legacy-ui.js 保留自有适配）。
- 详细评估见 docs/upstream-update-20261216.md。

## 5. 测试命令（均已真跑通过）
- node tools/nt-core-test.mjs             → 15 passed（模型/音频合成/编译纯函数）
- node tools/nt-bridge-test.mjs           → 10 passed（vm 沙箱真实引擎集成）
- node tools/asr-core-test.cjs all        → total=25 pass=25（常驻 worker/取消/缓存/分窗）
- node tools/music-selfcheck.cjs          → PASS 46/46（provider 归一化/凭据加密/IPC/preview）
- node tools/music-electron-selfcheck.cjs → PASS 3/3（真实 Electron 主进程装配）
- node tools/verify-parity.mjs            → IS_PASS: YES（抽取逐字节无损）
- node tools/smoke-load.mjs               → IS_PASS: YES（经典脚本加载/plan 确定性）
- 真实 Electron 端到端（node_modules/electron/dist/electron.exe tools/nt-e2e-test.cjs --no-sandbox）：轨道 3→5、第 6 轨拒绝、分割/重抽只动选中、撤销恢复、删除；音乐面板 3 平台+登录、真实搜索（网易云）返回 20 候选、歌词 59 行、导入后时间线含音频试听片段 + 62 歌词片段（结果在 tools/nt-e2e-result.json）。
- 导出冒烟：J.exportMP4（H.264, 320x180@12fps, 0-2s）生成 229,770 字节 MP4；帧渲染无异常（tools/nt-export-probe.json）。
- 截图：tools/nt-ui-shot*.png、tools/music-modal-test.png、tools/nt-preview-final.png（界面验收）；tools/nt-ui-probe.json 等为诊断产物，可删除。

## 6. 2026-12-17 更新（第二轮）
- 空格播放/暂停：修复双监听互相抵消（timeline2 的 keydown 改捕获阶段并 stopPropagation；legacy-ui 冒泡监听不再重复执行）。
- 时间轴预设轨：预设/叠加/效果块显示引擎/预设/调色板/种子；歌词块右侧标注叠加到的预设（如「✦ 商籁」）；双击预设块打开快捷修改面板（引擎/预设/调色板/种子/应用/只重抽此块）；预设轨空白双击弹出同一面板添加 4 秒预设块。检查器新增「效果」描述行。
- 布局：旧版左侧「行与镜头」列表默认折叠（标题栏「显示旧版行列表」可展开）；音频入口（载入音乐/轻点同步/文件名）移到歌词面板顶部；主工作区高度按时间轴高度扣减，底部工具栏不再被遮挡。
- 浮动窗口（双屏）：Document PiP 在 Electron 44 不稳定（0x0/即关），改为原生 BrowserWindow：
  · 时间轴「⧉ 浮动」→ desktop/nt-float.js 打开独立 1200×420 窗口（desktop/renderer/nt-float.html?type=timeline + nt-float.js），复用 timeline2.js + NT 模型，编辑/跳转实时同步回主窗口（主窗口每 100ms 推 {doc,t,playing} 快照）。
  · 预览「⧉ 浮动预览」→ 800×450 窗口显示主画布 JPEG 镜像（主窗口推帧）。
  · 均可用系统窗口按钮拖到副屏/最大化；关闭浮窗主窗口恢复。
  · IPC：ntf:open/ntf:close/ntf:snapshot/ntf:frame/ntf:action/ntf:state；preload 暴露 jzNative.ntFloat。
- Folia 重写（参考 folia-major 0.8.4 的 sonnetMotion/sonnetCameraTracking/sonnetSceneBuilder 的运镜思路，独立实现）：core/folia.js 保持全部旧 API 并新增 env.cine；core/folia/motion.js 重写，新增 F.cine（16 种镜头机位 dolly/truck/crane/pan/orbit/roll/handheld/… + 关键帧缓动 + 呼吸 + 拍点 punch + 焦点跟踪）、F.camLayer 2.5D 景深分层、F.sing 歌词层运镜、F.filmFinish/颗粒/扫描线/镜头 HUD；20 个模式全部重写为 F.cine+F.camLayer+F.sing+F.filmFinish。测试：node tools/folia-vm-test.mjs → registered=20 tested=20 errors=0 uniqueModeSig=20/20 ALL PASS；node tools/folia-shots.mjs → 20/20 模式真实截图（tools/folia-*.png），sonnet 三个时刻哈希不同。参考源码快照：参考源码/folia-major/folia-major-0.8.4-src。

---

## 2026-12-17 · 时间轴 / 浮窗 / 预设轨 / Folia 重写（本轮）

### 1. 浮动窗口联动与“复原”
- 时间轴浮窗（`ntf:open timeline`）打开时，主窗口 `#ntDock` 加 `.nt-floated-out` 隐藏，`#ntReopen` 同步隐藏；浮窗关闭 / 点「↩ 复原到主界面」/按 Esc 时，主窗口 `ntf:window open:false` 触发 `setDockFloating(false)` 恢复显示。
- 预览浮窗（`ntf:open preview`）打开时主窗口 `#viewport` 加 `.nt-preview-floated-out` 隐藏，浮窗内同样有「↩ 复原到主界面」按钮与 Esc 复原；预览按钮文字同步为「⧉ 预览浮动中（点击复原）」。
- Electron 主进程 `desktop/nt-float.js` 新增 `ntf:restore`：关闭全部浮窗并 focus 主窗口；`desktop/preload.js` 暴露 `jzNative.ntFloat.restore()`。
- `nt-float.js`（renderer）时间轴浮窗工具条新增「↩ 复原到主界面」；预览浮窗页面右上角新增同款按钮；两页 Esc 均触发复原。

### 2. 预设轨 —— 显示“每段歌词真实使用的镜头预设”
- `desktop/renderer/timeline2.js` 新增 `actualInfoOf(section)` / `actualSummary` / `actualTips` / `buildSectionMap`：
  - 从 `state.plan.timeline.sections` 中按 lyric clip id 取该段的实际 `local.style` 与 `local.cuts`（layout / cam / enter / exit / hold / treat）。
  - 预设轨在原有手动块之外，再按歌词时间区间渲染**只读派生块**（`.nt-clip.kind-preset.derived`，虚线边框，标题如「✦ 黑白色差 · 首字放大/满版平铺 · 镜头:滚转/拉远 · 入:故障浮现 · 出:直切」）；悬浮 tooltip 列出全部布局/镜头/入场/退场/停留/特效。
  - 歌词块自身右侧也显示一小段实际镜头预设徽标（`.nt-clip-pv.actual`）。
  - 双击派生块弹出 `#ntQuick`（`openLyricQuick`）：可快捷改该段歌词的 布局 / 镜头 / 入场 / 退场 / 停留 / 特效（写入该 lyric clip 的 `lockedItems`），并可「🎲 只重抽此段」。
  - 原手动预设轨空白双击添加、双击手动预设块快捷修改仍保留。
- CSS：`.nt-clip.kind-preset.derived` 虚线样式、`.nt-clip-pv.actual` 蓝色标签。

### 3. 音乐平台入口
- `desktop/renderer/index.html`：`#btnMusic` 与 `#btnAsr2` 从被 `.tl-bar` 隐藏的工具栏移到左侧歌词面板的 `#audioEntry` 内（音频入口下方一行）。
- `desktop/renderer/music-ui.js`：bind 改为 document 级事件委托（`closest('#btnMusic')`），并多次延迟 boot，按钮重建/移动后仍可点；实测点击后弹出音乐平台面板，平台状态返回网易云/QQ/酷狗均可用。
- 主进程 `desktop/music.js` 的 `register()` 在 `main.js` app ready 时调用，IPC `music:*` 全部就绪。

### 4. Folia 运镜内核重写（`core/folia/motion.js`）
- `shotPath`：所有 15 种机位路径幅度放大到真正的电影级（dolly-in zoom 1.10→1.36、dolly-out 1.34→1.10、truck ±6.5% 横移 + 摇镜 ±0.75rad、crane ±6.5% 纵移 + 俯仰 ±0.55rad、pan yaw ±1.1rad、roll ±5.5°、orbit 大幅环绕、handheld 手持噪波、tilt-up、quick-push 推近、whip-pan 甩镜、quiet 也保留轻微推镜）。
- `kindAt`：镜头池中 `quiet` 仅约 8% 概率使用，避免整首停在静镜上看起来像 PPT。
- `resolveShotWindow`：改为**多行镜头组**（同类 Folia Sonnet 一个 shot 跨 1–3 行），整组内机位连续推拉，不再每行重置；组边界按 seed 确定且确定性。
- punch 拍点推近 0.036、cut 切镜 kick 0.03、语义焦点跟踪幅度加大。
- 20 个模式 VM 测试 ALL PASS（20/20 确定性 + 动画变化），Electron 真实渲染 20 PNG 全部通过，sonnet 三时间点 hash 各不相同。


---

## 2026-12-17（后续）· 音频导入 / 图片库删除 / 重叠 / 原版 Folia 接入

### 1. 音频导入失败（Failed to fetch）
- 根因：渲染层直接 `fetch(platformCDN)` 受 CORS / Referer 限制（Electron file:// 页面无许可origin）。
- 新增主进程 IPC `music:fetch-audio`（`desktop/music.js`）：用 Electron `net.fetch` 带浏览器 UA 和对应平台 Referer 下载音频字节返回；`desktop/preload.js` 暴露 `jzNative.music.fetchAudio()`；`desktop/renderer/music-ui.js` 的 `fetchAudioBuffer(url, provider)` 优先调用它，失败才退回渲染层 fetch。
- 实测：网易云曲目下载成功（4.33 MB 字节）。QQ 音乐/酷狗在**未扫码登录**时上游不返回播放地址（平台限制，登录账号后即可）。

### 2. 图片库无法删除
- `desktop/renderer/bg-ui.js`：图片库每个缩略图外增加 `.bg-thumb-wrap` + 右上角 `.bg-thumb-del`（×）删除按钮；点击确认后调用新 action。
- `core/app.js` 新增 `actions.removeBackgroundMedia(id)`：从 background 的默认图/默认视频/分段中移除引用，再调用 `J.CUSTOM_BG.remove(id)` 删 IndexedDB 记录；`core/custom-bg.js` 的 `remove()` 补上视频缓存(vcache/vidMeta/vidLoading)释放。
- `desktop/renderer/bg-ui.css` 增加删除按钮样式（hover 显示）。

### 3. 时间轴图层重叠
- 预设轨的「实际镜头派生块」与手动 `preset` 块同一时间段重叠：现在若该时间段存在手动 preset 块，派生块不再绘制（手动块优先）；派生块改为贴底 46% 高度，不再与上层争位置。

### 4. 原版 Folia 接入（不再手写近似动画）
- 从本机已安装 Folia 0.7.23 的 `resources/app.asar` 提取原版前端 `dist/` → `core/folia-orig/`（1,904 文件，20.4 MB，含全部 15 个 Visualizer 原版 Pixi/Three 组件与背景）。
- 新 `desktop/folia-orig.js`（主进程）：127.0.0.1 随机端口静态托管 + `/obs/events` SSE，IPC `folia-orig:url / stats / push`，派发原版 `ObsBrowserSourceApp` 的 config/clock/audio 事件。
- 新 `desktop/renderer/folia-orig-renderer.js`（渲染层）：`project.mode === 'folia'` 时在 `#viewport` 内挂 `<iframe id="foliaOrigFrame">`（URL `/?obs=1&token=...`），每秒 10 次把 JIZURA 当前 plan 的歌词（含逐字时间）、主题（当前 style/foliaPalette）、模式、种子、时间、能量推给原版；切到 native 模式自动隐藏 iframe 并恢复 canvas。旧社区模式 id（cinerama/jump/miside/vinyl/rings）映射到最接近的原版内建模式。
- `desktop/renderer/folia-ui.js`：模式卡片改为原版 15 个内建模式（中文名），并保留「Folia 随机 / 调色板 / 参数 / 种子」。
- 浮动预览窗口在 Folia 模式下改为通过 `ntf:capture`（主进程 `webContents.capturePage(rect)`）取主窗口视图区画面，而不是读取被隐藏的 canvas。
- 实测：原版 Sonnet / Lumiere 在 JIZURA 主预览区渲染成功（Pixi 程序链接、竖排歌词、光束、颗粒均为原版），15 张模式卡片列出正常。


---

## 2026-12-17（补丁）· 音乐导入清旧歌词 / Folia 黑屏修复

- 音乐导入（`music-ui.js`）：导入新歌时先移除时间轴里旧的 audio 片段与旧 lyric 片段，再写入新音频与新歌词；同步更新 `project.lyrics`、`audioName`、清空旧 `timing.lineTimes/lineDurations/interludes`；试听片段只保留落在片段时间范围内的歌词行。导入后旧歌词不再残留、不会与新歌词混合。
- 音频下载（`desktop/music.js`）：主进程 `music:fetch-audio` 在 `net.fetch` 失败时（如酷狗 CDN 证书域名不匹配 ERR_CERT_COMMON_NAME_INVALID）回退到 Node https（忽略证书校验、跟随重定向）。
- 酷狗播放地址（`desktop/music/kugou.cjs`）：`song_url` 拿不到地址时回退旧版移动端接口 `m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=`（同原版 Folia），非付费曲匿名可拿到地址；付费/会员曲仍需登录。
- Folia 黑屏根因：`desktop/main.js` 中 `foliaOrig` 用 `let` 声明在 try 块内，块外注册处为 undefined，导致 `folia-orig:url` 处理器未注册，iframe 拿不到 URL。已改为顶层 `let foliaOrig` 并正确赋值。
- 原版 Folia 在暂停时不重绘：新 config（歌词/主题/模式/种子）到达后 `folia-orig-renderer.js` 发送两次微移 clock（`+0.0011`/`+0.0023s`）触发原版 renderOnce，切换歌/歌词后立即刷新画面。
- `folia-orig-renderer.js` 新增 `linesFromTimeline(state)`：时间轴模式下 `plan.lines` 为空时直接读 `NT.lyricClipsOf(timeline)` 生成原版 Line[]（含 wordTimes 逐字时间），Folia 预览始终能拿到当前时间轴歌词。
