# HOST-BRIDGE — 宿主能力契约与三层边界

> 归属：T01（共享层）。**两端实现者（T02 桌面 / T03·T04 移动）共同遵守。**
> 相关：`core/host.js`、`core/app.js`、`core/engine-globals.d.ts`。

---

## 0. 三层边界（唯一事实来源）

```
L1  core/engine.js + core/mp4-muxer.js   ← 冻结资产，逐字节抽取，禁止手工编辑
        window.J / window.Mp4Muxer
L2  core/app.js  + core/host.js          ← 共享控制器（DOM-free）+ 宿主契约
        window.JIZURA_APP / window.JIZURA_HOST
L3a desktop/renderer/*   L3b mobile/src/* ← 各壳视图（DOM / React）
```

### 0.1 源文件行边界（★ 与架构文档 §1.1 有一处 off-by-one，已修正）

| 资产 | 源行区间（1-based 闭区间） | 行数 | 说明 |
| --- | --- | --- | --- |
| `core/tokens.css` | `24–466` | 443 | `<style>`(L23) … `</style>`(L467) 之间的 CSS |
| `core/mp4-muxer.js` | `781–786` | 6 | `<script>`(L780) … `</script>`(L787) 之间 |
| `core/engine.js` | `789–36250` | 35,462 | `<script>`(L788) 之后；含 L1 引擎 + L1b 注册表补丁 |
| `desktop/renderer/legacy-ui.js` | `36251–38194` | 1,944 | `/* JIZURA — editor UI */` 注释块 + 完整 IIFE |

> **修正说明**：架构文档写「L1 = 788–35755（34,967 行）」，但 L788 是 `<script>` **开标签**、
> L35755 是注册表注释块**首行**；含 HTML 标签会产出非法 JS，且 34,967 只能由 `789..35755` 得到。
> 故按**内容边界**取 `789..36250`（引擎 + 注册表补丁）。抽取与校验均以此为常量，
> 且 `verify-parity.mjs` 的**整文件回环重建**（产物 + 缝隙 → 原文件 sha256 一致）证明无损。

### 0.2 为什么必须经典脚本加载（陷阱 1）

`core/mp4-muxer.js` 顶层是 `var Mp4Muxer = (() => {…})()`。**当 ESM 打包时顶层 `var` 不会挂到 `window`**，
引擎里 `Mp4Muxer` 会直接 `undefined`。因此三者一律用**经典 `<script src>`** 引入，**禁止** `import`：

```html
<script src="/core/mp4-muxer.js"></script>
<script src="/core/engine.js"></script>
<script src="/core/host.js"></script>   <!-- ★ 架构 §8 漏列，必须加 -->
<script src="/core/app.js"></script>
<!-- 之后才是壳代码 -->
```

### 0.3 引擎不是「零 document 依赖」（陷阱 3）

引擎无 DOM **结构**依赖（无 `getElementById`/`querySelector`），但**大量使用**
`document.createElement('canvas')`（离屏画布）与 `document.hidden`（编码器卡死检测）。
⇒ 两端壳必须跑在**有 DOM 的环境**（Electron renderer / Capacitor WebView / 浏览器），
**不能跑纯 Node**。这是设计前提，不是缺陷。

### 0.4 契约归属（陷阱 2 —— 最重要）

原源码里 `J.ui = S`（L38191）与 `J.uiApi = {…}`（L38193）**位于 UI 块末尾、且在该块的守卫
`if (!document.getElementById('app')) return;`（L36256）之后**，引擎块内**没有**任何 `J.ui` 赋值。
所以契约**由 L2 `core/app.js` 提供**：

- `J.ui === JIZURA_APP.state`（同一对象，兼容旧契约）
- `J.uiApi = { toast, replan, syncUI, pause, seek, flushSave, loadAudioFile, restartPreview, exportRange, exportRangeLines }`（与旧版签名兼容）

---

## 1. HostAdapter（`core/host.js`）

```ts
interface HostAdapter {
  kind: 'web' | 'electron' | 'capacitor';
  saveFile(name, blob): Promise<'saved' | 'declined'>;
  pickSaveTarget(name, mime): Promise<WritableTarget | null>;   // null → 引擎回退 BlockStore
  openFile(accept): Promise<File | null>;
  shareFile(file): Promise<boolean>;
  notify(title, body): void;
  keepAwake(): Promise<{ release(): Promise<void> } | null>;
  recent?(): Promise<Array<{ name; path; at }>>;
  addRecent?(path, name): Promise<void>;
  storage?: { getItem(k); setItem(k, v); removeItem(k) };   // ★ T01 扩展：平台无关持久化
}
```

`core/host.js` 导出（挂 `window.JIZURA_HOST`）：
`createWebHost(opts)`、`probeHost()`、`createMemoryStorage()`、`createWebStorage()`、`toBytes()`、`abortError()`。

- **默认实现 `WebHost`**：`<a download>` / 原生 `showSaveFilePicker`（若有）/ `<input type=file>` /
  `navigator.share` / `Notification` / `navigator.wakeLock` / `localStorage`（回退内存）。
- **`probeHost()`**：优先 `window.jizuraHost`（Electron preload 注入）→ `window.Capacitor` →
  `WebHost`。返回 `{ kind, host }`。

### 1.1 WritableTarget（mp4-muxer 兼容子集）

```ts
interface WritableTarget {
  name: string;                              // 引擎用作完成文案 → 返回 basename
  createWritable(): Promise<{
    write(chunk): Promise<void>;
    seek(pos): Promise<void>;
    truncate(size): Promise<void>;
    close(): Promise<void>;                  // 引擎据此判定「已保存到 <path>」
    abort(): Promise<void>;
  }>;
}
```

桌面端由壳注入 `window.showSaveFilePicker` 返回该对象（IPC → `dialog.showSaveFile` + `fs` 定位写），
使引擎 `canPickFile()` 为真。

### 1.1.1 ★ 三条被 T02 实测纠正的契约（重要，实现者必读）

T01/T02 在真实 Electron 下跑通落盘链时，实测发现架构文档 §3.4 的三处不精确，**以本节为准**：

**(1) `write(chunk)` 收到的是 WritableStream 的「命令对象」，不是裸 chunk。**
mp4-muxer 的 `FileSystemWritableFileStreamTarget` 内部经 `StreamTarget({ onData })` 转发，
实际调用形如：

```js
stream.write({ type: 'write', data: Uint8Array, position: Number })
```

因此写句柄的 `write` **必须同时兼容**命令形式与裸 chunk 形式；`jz:write` 也必须接收显式
`position`（不能只靠主进程 `pos += len` 自增——mp4-muxer 会回退写、跳写）：

```js
w.write = (chunk, opts) => {
  if (chunk && typeof chunk.type === 'string') {
    if (chunk.type === 'write')    return ipc.write(id, chunk.data, chunk.position);
    if (chunk.type === 'seek')     return ipc.seek(id, chunk.position);
    if (chunk.type === 'truncate') return ipc.truncate(id, chunk.size);
    return Promise.resolve();
  }
  return ipc.write(id, chunk, opts && opts.position);
};
```

**(2) `instanceof FileSystemWritableFileStream` 是硬门槛 → 对象必须在「主世界」构造。**
mp4-muxer 构造目标时执行：

```js
if (!(e instanceof FileSystemWritableFileStream)) throw new TypeError(
  'FileSystemWritableFileStreamTarget requires a FileSystemWritableFileStream instance.');
```

而 `contextBridge` 跨隔离世界传对象会**丢原型链** → 在 `preload.js`（隔离世界）里造的对象到了
主世界就不再是该类实例，`instanceof` 必失败。

⇒ 落盘桥的**对象构造必须放在主世界**：`desktop/renderer/desktop-host.js` 顶部用
`Object.create(FileSystemWritableFileStream.prototype)`（构造器缺失时定义占位类）造写句柄，
`preload.js` 只经 `contextBridge` 暴露一层纯 IPC 代理（`window.jzNative`）。

> 与架构文档 §3.4「preload.js 注入 `window.showSaveFilePicker`」的差异：**功能等价、位置不同**
> ——注入仍在 preload 阶段完成，只是「造对象」这一步挪到主世界，否则 `instanceof` 守卫过不了。
> 这是 T02 的实测结论，非擅自改动。

**(3) 写句柄必须把异步落盘调用「串行化」，否则会得到 0 字节文件。**
mp4-muxer 的 `StreamTarget` 是 **fire-and-forget** 调用 `write()`（`chunkSize` 默认 8MB，
小视频整段在内存里缓冲，直到 `finalize()` 才 flush）；而引擎紧接着 `await file.close()`：

```js
muxer.finalize();            // 同步返回；此刻才把缓冲 flush 出去（write 未 await）
if (file) await file.close(); // 立刻 IPC close
```

若 `write` 与 `close` 各自直接发 IPC，`close` 会**先**到主进程、把会话从表里删掉，
随后 flush 的写入就报「会话不存在」→ **0 字节文件**（T02 实测：先跑出 960KB 的合法 MP4
之前，第一版正是 0 字节，`sha256=e3b0c44…` 即空串哈希）。

⇒ 写句柄内部维护一条 promise 队列，所有 `write/seek/truncate/close/abort` 都串行入队：

```js
var chain = Promise.resolve();
function enqueue(fn) { chain = chain.then(fn, fn); return chain; }   // 失败也继续，不卡死队列
w.write = (c) => enqueue(() => ipc.write(id, data, pos));
w.close = () => enqueue(() => ipc.close(id));                        // close 自动等前面写完
```

真·`FileSystemWritableFileStream` 内部也有同样的写队列语义，这里只是把它显式化。

### 1.1.2 ★ 宿主退出语义（自动化/冒烟必读）

T02 的 `#7` 冒烟要「跑完导出后干净退出」，实测本机环境下 Electron 主进程的
**所有优雅退出手段全部失效**，逐个验证结果：

| 手段 | 结果 |
| --- | --- |
| `process.exit(0)` | **no-op** —— 其后的语句仍会继续执行（实测打印出 `AFTER exit`） |
| `app.exit(0)` | 无效，进程残留 |
| `app.quit()` | 无效，进程残留 |
| `process.abort()` | 触发原生崩溃栈，但进程仍不退出 |
| `process.kill(process.pid, 'SIGKILL')` | ✅ **唯一可靠**（映射到 `TerminateProcess`） |

⇒ 收尾代码按 **优雅 → 强制** 依次尝试，本机上前两者空转，由 `SIGKILL` 兜底：

```js
try { app.exit(code); } catch (e) {}
try { process.exit(code); } catch (e) {}
try { process.kill(process.pid, 'SIGKILL'); } catch (e) {}
```

但 `SIGKILL` 会让**父进程**看到 `signal`、拿不到退出码 0。故 `scripts/run-electron.mjs`
改为 **pipe 捕获子进程输出并原样转发**，同时解析冒烟约定的
`JZ_SMOKE_RESULT {json}` 行，**以结果行判定成败**（`ok:true → 退出码 0`），
从而不受宿主退出语义影响：

```js
const m = outBuf.match(/JZ_SMOKE_RESULT (\{[\s\S]*?\})\s*(?:\n|$)/);
if (m) process.exit(JSON.parse(m[1]).ok ? 0 : 2);
```

> 该行为是**宿主沙箱特性**，正常桌面环境（用户双击）不受影响；仅影响「用退出码做 CI 断言」的自动化。



### 1.1.3 ★ 导出可复现性定标（#12 实测，影响 P0 验收口径）

PRD 的 P0 写「同种子同参数导出结果与 Web 版**逐帧一致**」。用 `npm run repro:desktop`
（`--repro`）实测：同 seed/参数导出两次 → 解码两份 MP4 → 逐帧比对像素，结论如下：

| 实验 | 结果 |
| --- | --- |
| 同一 `Renderer` 实例、同 `t` 渲染两次 | **逐像素完全一致**（diff=0）→ `frame()` 无墙钟/rAF 时序依赖 |
| 两个 `Renderer` 实例（各自随机纹理） | **63/63 帧全部不同**，约 84% 像素有差异 |
| 两个实例但**共享 grain+paperCache** | **逐像素完全一致**（diff=0）→ 证明唯一来源=纹理随机 |
| 端到端导出两次（字节） | 不一致（470711 B vs 460583 B） |
| 端到端导出两次（解码帧） | 6/6 帧不同，约 48% 像素有差异，`maxChannelDiff` 最高 255 |

**根因（唯一）**：`core/engine.js` 的 `Renderer` 用**未播种的 `Math.random()`** 合成纹理 ——
构造函数里的 4 张 grain 噪点图（L3846）+ `paper()` 里的纸张噪点/划痕（L3863/3867/3870/3872），
共 11 处。这些纹理**每个 `Renderer` 实例都不同**，因此每次导出（每次 `new J.Renderer()`）
的 grain/paper 都不同 → 像素不同。**与编码器线程调度、与墙钟时序均无关**
（同实例重复渲染完全一致即为证）。

> ⇒ 当前引擎**不能承诺「同种子出同样的片」**（像素级）。plan 本身是确定的（种子→布局/文字/运动），
> 只有**纹理噪点**每次不同 —— 视觉上是「同构图、不同胶片颗粒」。

**验收口径建议**（二选一，需架构师/主理人定夺）：

- **A. 弱化为容差比对**：验收改为「解码帧**结构一致**」（构图/文字/运动逐帧一致，允许纹理噪点差异），
  判据用平均绝对误差/结构相似度阈值，而非逐像素相等。**改动量最小，不改引擎。**
- **B. 修引擎使其真确定**：把上述 11 处 `Math.random()` 换成**由 `plan.seed` 派生的种子 PRNG**
  （grain 需在构造后按 seed 重播，`paper()` 同理）。改完「同种子→逐像素一致」成立。
  但 `engine.js` 是**逐字节抽取产物**，改动会**破坏 `verify-parity`**，须走
  「改上游源 → 重新抽取 → 更新 parity 基线」的正规流程，**不得在 core/ 里就地改**。

在 A/B 未定之前，**冒烟与 QA 的「同种子」判据不应写成逐字节/逐像素相等**，否则必然误报失败。

### 1.2 错误 / 进度 / 取消契约（§8 共享知识）

- 宿主层错误统一 `{ code, message }`；**不得抛出未捕获异常**，须转成返回值或标准 `Error`。
- 用户取消一律 `name === 'AbortError'` 的 `Error`（引擎据此静默处理）。用 `JIZURA_HOST.abortError()` 构造。
- 进度统一 `onProgress(p: 0..1, msg: string)`；`msg` 面向用户、可直出。
- 取消一律 `AbortController` + `signal`，透传到 `J.exportMP4` / `J.exportPNGZip`。

---

## 2. JIZURA_APP（`core/app.js`）

```ts
window.JIZURA_APP = {
  state,                    // === J.ui
  subscribe(fn): () => void,// 变更按微任务合并
  snapshot(): AppSnapshot,  // React useSyncExternalStore 用（引用稳定）
  actions: { … },           // 见下
  queries: { … },           // 纯函数
  view: { … },              // 视图钩子（可运行时替换）
  host,                     // HostAdapter | null
  getHost(), setHost(h),
  init({ host, view, shell, depth, storage, project }),
};
```

### 2.1 动作（`actions`）

- 规划：`replan()`、`replanSoon(ms=220)`、`ensureFonts()`
- 生成：`omakase(themeId=null)`、`shuffle()`、`reseed()`、`swapOnly(what)`、`randomPalette()`、
  `rerollPart(part)`、`rerollCurrentCut(kind)`
- 历史：`remember()`、`commit()`、`histPrev()`、`histNext()`、`undo()`、`redo()`
- 传输：`play()`、`pause()`、`toggle()`、`seek(t)`、`setLoop(mode)`、`cycleLoop()`、`advance(t)`、`setT0(v)`
- 导出范围：`setExportRange(i, extend)`、`setRangeFrom(v)`、`setRangeTo(v)`
- TAP：`tapStart(from=0)`、`tapHit()`、`tapUndo()`、`tapCut()`、`tapStop()`、`setTapRate(rate)`
- 深度：`setDepth(d)`（`'easy'|'pro'`）
- 项目：`loadProject(json)`、`serializeProject()`、`resetAll()`、`loadLocal()`、`flushSave()`、`autosave()`
- 行/歌词/时间：`setLyricText`、`setLyricRow`、`setTitle`、`setArtist`、`setLang`、`setLineTime`、
  `setLineLayout`、`setLineCuts`、`toggleLineLock`、`diceLine`、`setCutTime`、`setCutTech`、`setCutLayout`、`setOv`
- 参数：`setBpm`、`setOffset`、`setLineScale`、`setSnap`、`setFx`、`setSeed`、`setAspect`、`setRes`、
  `setFps`、`setQuality`、`setKeyBg`、`setIncludeAudio`、`setCenterFree`、`setCenterDir`、`setTheme`
- 锁：`toggleTechLock(g)`、`toggleParamLock(k)`
- 文件：`loadLrc`、`clearLyrics`、`saveLrc`、`saveProject`、`saveAePlan`、`saveFile(name, blob)`
- 音频/字体：`loadAudioFile(file, restored)`、`restoreSong()`、`restoreFonts()`
- 导出编排共享入口：`beginExport()`、`endExport()`、`exportParams(kind)`、`missingFonts()`、`ensureFontsForExport()`

> **导出 UI 归壳**：进度条 / 按钮组 / 落点选择属视图，由各壳实现（移动端还有独立 `exportRunner.ts` 降级链）。
> 控制器只统一**参数解析、文件名、范围、缺失字体检查、取消信号**，保证两端一致。

### 2.2 查询（`queries`）

`exportRange()`、`exportRangeLines()`、`rangeSuffix()`、`baseName()`、`cutAround(t)`、
`activeLoopRange()`、`loopRange(t)`、`playRate()`、`lyricCutK(cut)`、`cutGroupVal(cut,g)`、
`cutTechSlot(line,k)`、`cutQuietSlot(line,k)`、`groupName(g,k)`、`canUndoEdit()`、`isExporting()`。

### 2.3 视图钩子（`view`）—— 壳注入，控制器只发信号

| 钩子 | 触发 | 契约（§3.2 原生） |
| --- | --- | --- |
| `onPlan(plan)` | 重新规划后 | ✓ |
| `onTime(t)` | 当前时间变化 | ✓ |
| `onPlaying(playing)` | 播放状态变化 | ✓ |
| `onProject(project)` | 项目对象被整体替换/大改 | ✓ |
| `onExportProgress(p, msg)` | 导出进度（壳可转发） | ✓ |
| `onToast(msg, cols)` | 提示条 | ✓ |
| `onDepth(d)` | 界面深度变化 | ✓ |
| `onHostReady(host)` | init 注入宿主后 | ✓ |

**★ T01 扩展钩子**（§3.2 未列出，但两端需要；壳可只实现关心的）：

| 钩子 | 用途 |
| --- | --- |
| `onBusy(msg\|null)` | 长任务遮罩（如「正在载入字体…」）；`null` 隐藏 |
| `onHistory()` | 方案历史（◀ ▶）可点状态变化 |
| `onTap(tap)` | TAP 状态机变化（`tap=null` 表示结束；倒计时用 `{tap, countdown}`） |
| `onAudio(audio, name, note)` | 音频载入/分析结果（`audio=null` 时 `note` 为进行中/错误文案） |
| `onLyrics(lyrics)` | 歌词文本被程序性改写 → 壳需回写 textarea/受控组件 |
| `onSelection()` | 导出范围/镜头选择等选择态变化 |
| `onRestartPreview()` | 请求壳重启预览（`seek(0)` + 简易模式自动播放） |
| `onFontsLoaded()` | 字体就绪 → 重绘缩略图等 |
| `onAfterReset()` | 初始化完成后 |

> 未注入的钩子默认为 no-op，因此**最小可用壳**只需 `init({ shell })`。

### 2.4 状态归属（§8 共享知识）

| 概念 | 归属 | 取值 |
| --- | --- | --- |
| `state.shell` | `core/app.js` | `'desktop' \| 'mobile' \| 'web'` |
| `state.depth` | `core/app.js` | `'easy' \| 'pro'`（移动端「简易/详细」绑这里） |
| `S.mode` | **桌面 legacy UI 专有** | `'easy' \| 'pro'`（**不再有 `'mobile'`**） |

⇒ 引擎 L37681 的 `S.mode === 'mobile'` 分支永不成立；移动端分辨率策略由 exportRunner 负责。

### 2.5 存储与时钟（为什么不是平台 API）

- 控制器内**禁止** `localStorage`：持久化经 `host.storage`（`init({ storage })` 或 `host.storage`）。
  浏览器 `WebHost` 自动接 `localStorage`（失败回退内存）。
- 控制器**不持有播放时钟**：壳的渲染循环在播放中调用 `actions.advance(t)`（t 为绝对秒），
  控制器负责**循环回绕 / 到尾停止**，保证两端行为一致。音频播放（WebAudio）由壳负责。

---

## 3. 验证（可复现）

```bash
node tools/extract-engine.mjs     # 抽取 core/（幂等）
node tools/verify-parity.mjs      # A 逐字节 + B 整文件回环 + C/D 健全性 + E DOM-free
node tools/smoke-load.mjs         # G1 最小冒烟：经典脚本加载 + 全局齐备 + plan 确定性
```

`verify-parity.mjs` 的 **[B] 整文件回环重建**：把抽取产物与源文件「缝隙」按顺序拼回，
sha256 必须等于原 `index.html` —— 证明「没丢一个字节、没多一个字节」。

---

## 4. 环境（硬约束）

- **npm 源**：官方源不通（实测 60s 超时）→ 全项目 `.npmrc` 必须 `registry=https://registry.npmmirror.com`。
- **electron 二进制**：`electron_mirror=https://npmmirror.com/mirrors/electron/`。
- **启动 electron 前**：必须 `delete process.env.ELECTRON_RUN_AS_NODE`
  （本机该变量会让 `electron.exe` 退化为纯 Node 并报 `app is undefined`）。见 T02 `scripts/run-electron.mjs`。
