/**
 * src/engine/engineStore.ts
 * ---------------------------------------------------------------------------
 * 把 `window.JIZURA_APP` 契约（state / subscribe / snapshot / actions / queries）
 * 桥接成平台无关的 store + 事件总线。**不含 React**，供 useEngine.ts 复用。
 *
 * 三层边界（见 docs/HOST-BRIDGE.md §0）：
 *   L1 core/engine.js      → window.J
 *   L2 core/app.js         → window.JIZURA_APP（state / actions / queries / view）
 *   L3 本文件 + useEngine  → 移动壳
 *
 * ★ 契约要点：
 *   - `JIZURA_APP.state` 与 `J.ui` 是**同一对象**。
 *   - `snapshot()` 引用稳定（未变更时返回同一对象），可直接喂 useSyncExternalStore。
 *   - `view` 钩子是「控制器 → 壳」的单向信号（onToast/onBusy/onTap/onAudio/…），
 *     这些是**瞬时事件**、不进 snapshot，故本文件用事件总线承载。
 *
 * ⚠️ 关于「订阅」的健壮性（重要）：
 *   `core/app.js` 的 `flushSubs()` 曾用 `Array.prototype.slice.call(subs)` 转换一个
 *   `Set`，而 `Set` 无 `length`，slice 恒返回 `[]` —— 导致 `JIZURA_APP.subscribe()`
 *   注册的回调**永不触发**（契约 §2 承诺「变更按微任务合并广播」被破坏）。
 *   ★ 该缺陷已由 T01 侧修复（`Array.from(subs)`，见 core/app.js flushSubs）。
 *   因此本 store 不再需要常驻轮询，只靠两条事件驱动路径：
 *     ① `app.subscribe(checkForChanges)`：`core/app.js` 的 `emit()` 会清空 `snapCache`
 *        并调度 `flushSubs()`（`Array.from(subs)`）广播；`setLoop` / `cycleLoop` /
 *        `beginExport` / `endExport`（覆盖 `loop` / `exporting` 变化）以及所有 replan /
 *        项目编辑路径都会调用 `emit()`，因此 `app.subscribe` 直接覆盖全部快照变更。
 *     ② view 钩子信号后的微任务 `poke()`：作为即时补充，与订阅回调一样走引用比较去重。
 *   `stopWatching()` 会调用 `app.subscribe` 返回的取消函数，确保最后一个 React 订阅者
 *   离开时解除核心监听、不残留监听器。
 */

import type {
  AppSnapshot,
  HostAdapter,
  JizuraApp,
  ViewHooks,
} from '../../../core/engine-globals';

export type { AppSnapshot, HostAdapter, JizuraApp, ViewHooks };

/* ---------------------------------------------------------------------------
 * 全局命名空间读取（core/ 是经典脚本，可能在模块求值后才挂载 → 一律懒取）
 * ------------------------------------------------------------------------- */

/** 引擎控制器；未加载时返回 null。 */
export function getApp(): JizuraApp | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { JIZURA_APP?: JizuraApp }).JIZURA_APP ?? null;
}

/** L1 引擎（window.J）。 */
export function getJ(): unknown {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { J?: unknown }).J ?? null;
}

/**
 * L1 引擎命名空间（window.J），宽松类型。
 * 移动壳对引擎的全部调用（Renderer / plan / exportMP4 / analyzeAudio / STYLES …）都经此，
 * 便于调用 `core/engine-globals.d.ts` 未逐一声明的引擎 API。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getEngine(): any {
  return getJ();
}

/** 宿主适配器（HostAdapter）。 */
export function getHost(): HostAdapter | null {
  const app = getApp();
  return app ? app.getHost() : null;
}

/** 未就绪时的稳定空快照（保证 useSyncExternalStore 的引用稳定性）。 */
const EMPTY_SNAPSHOT: AppSnapshot = {
  shell: 'mobile',
  depth: 'easy',
  project: null,
  plan: null,
  t: 0,
  playing: false,
  loop: false,
  exporting: false,
  tap: null,
  histIndex: -1,
  histLen: 0,
  need: true,
  audio: null,
};

/** 取快照（引用稳定；未就绪时返回稳定空快照）。 */
export function getSnapshot(): AppSnapshot {
  const app = getApp();
  return app ? app.snapshot() : EMPTY_SNAPSHOT;
}

/** 动作集合（未就绪返回 null）。 */
export function actions(): JizuraApp['actions'] | null {
  const app = getApp();
  return app ? app.actions : null;
}

/** 查询集合（未就绪返回 null）。 */
export function queries(): JizuraApp['queries'] | null {
  const app = getApp();
  return app ? app.queries : null;
}

/* ---------------------------------------------------------------------------
 * 变更通知（自持监听表 + app.subscribe 事件驱动，见文件头说明）
 * ------------------------------------------------------------------------- */

const listeners = new Set<() => void>();
let lastSnapshot: AppSnapshot = EMPTY_SNAPSHOT;
let watching = false;
let pokeScheduled = false;
let unsubscribeCore: (() => void) | null = null;

function notify(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[engine-store] 订阅者异常', err);
    }
  }
}

/** 立即检测快照是否变化（引用比较）；有变化则通知全部监听者。 */
export function checkForChanges(): void {
  const current = getSnapshot();
  if (current !== lastSnapshot) {
    lastSnapshot = current;
    notify();
  }
}

/** 合并到微任务的「检查一次」；view 钩子每次信号后调用。 */
function poke(): void {
  if (pokeScheduled) return;
  pokeScheduled = true;
  const run = (): void => {
    pokeScheduled = false;
    checkForChanges();
  };
  if (typeof queueMicrotask === 'function') queueMicrotask(run);
  else setTimeout(run, 0);
}

function startWatching(): void {
  /* 幂等保护：watching 或 unsubscribeCore 非空时重复调用不得重复注册 app.subscribe，
     否则第一个取消函数被覆盖会导致旧订阅泄漏。 */
  if (watching || unsubscribeCore !== null) return;
  watching = true;
  lastSnapshot = getSnapshot();
  const app = getApp();
  if (app) {
    // 订阅控制器 emit 广播：core/app.js 的 setLoop / cycleLoop / beginExport / endExport
    // 及所有状态变更均调用 emit()，flushSubs 用 Array.from(subs) 触发本回调。
    try {
      const unsub = app.subscribe(checkForChanges);
      unsubscribeCore = typeof unsub === 'function' ? unsub : null;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[engine-store] app.subscribe 失败（已由 view 钩子 poke 覆盖）', err);
      unsubscribeCore = null;
    }
  }
}

function stopWatching(): void {
  if (unsubscribeCore !== null) {
    try {
      unsubscribeCore();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[engine-store] 取消 app.subscribe 失败', err);
    }
    unsubscribeCore = null;
  }
  watching = false;
}

/**
 * 订阅引擎变更，返回取消函数。
 * 首个订阅者出现时启动监听，最后一个离开时停止（避免常驻轮询）。
 */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  startWatching();
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    listeners.delete(listener);
    if (listeners.size === 0) stopWatching();
  };
}

/** 轮询等待引擎就绪（经典脚本应在模块执行前完成，这里是防御性兜底）。 */
export function waitForApp(timeoutMs = 8000): Promise<JizuraApp | null> {
  const existing = getApp();
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = (): void => {
      const app = getApp();
      if (app) return resolve(app);
      if (Date.now() - started >= timeoutMs) return resolve(null);
      setTimeout(tick, 30);
    };
    tick();
  });
}

/* ---------------------------------------------------------------------------
 * 事件总线 —— 承载 view 钩子里的瞬时信号
 * ------------------------------------------------------------------------- */

/** 控制器 → 壳 的瞬时事件表（对应 ViewHooks 里的信号类钩子）。 */
export interface EngineEvents {
  /** 提示条（msg 面向用户，cols 为可选强调色） */
  toast: { msg: string; cols?: string[] | null };
  /** 长任务遮罩文案（null 表示隐藏） */
  busy: { msg: string | null };
  /** TAP 状态机（null 表示结束） */
  tap: unknown;
  /** 音频载入 / 分析结果 */
  audio: { audio: unknown; name: string; note: string };
  /** 歌词被程序性改写（壳需回写受控组件） */
  lyrics: string;
  /** 导出范围 / 镜头选择等选择态变化 */
  selection: undefined;
  /** 请求壳重启预览（seek(0) + 简易模式自动播放） */
  restartPreview: undefined;
  /** 字体就绪 */
  fontsLoaded: undefined;
  /** 初始化完成 */
  afterReset: undefined;
  /** 导出进度（0..1 + 面向用户文案） */
  exportProgress: { p: number; msg: string };
  /** 方案历史（◀ ▶）可点状态变化 */
  history: undefined;
  /** ★ 不连续跳转（seek）—— 壳据此重定位音频（T02 扩展钩子 onSeek） */
  seek: { t: number };
  /** ★ 连续推进（advance 每帧）—— 供时间显示节流更新（onTime） */
  time: { t: number };
  /** ★ 项目被整体替换（载入 / 初始化）—— 壳据此回写受控输入（onProject） */
  project: { project: unknown };
  /** ★ 歌词 / 时间 撤销栈可用性变化（onEditStack） */
  editStack: undefined;
  /** ★ 宿主就绪 */
  hostReady: { host: unknown };
}

type AnyHandler = (payload: never) => void;

const handlers = new Map<keyof EngineEvents, Set<AnyHandler>>();

/** 订阅某瞬时事件，返回取消函数。 */
export function on<K extends keyof EngineEvents>(
  event: K,
  fn: (payload: EngineEvents[K]) => void,
): () => void {
  let set = handlers.get(event);
  if (!set) {
    set = new Set<AnyHandler>();
    handlers.set(event, set);
  }
  const h = fn as unknown as AnyHandler;
  set.add(h);
  return () => {
    set?.delete(h);
  };
}

/** 发射某瞬时事件（单订阅者异常不影响其他订阅者）。 */
export function emitEvent<K extends keyof EngineEvents>(
  event: K,
  payload: EngineEvents[K],
): void {
  const set = handlers.get(event);
  if (!set) return;
  for (const fn of Array.from(set)) {
    try {
      (fn as unknown as (p: EngineEvents[K]) => void)(payload);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[engine-bus] ${String(event)} 订阅者异常`, err);
    }
  }
}

/* ---------------------------------------------------------------------------
 * 视图钩子工厂：把控制器信号转成总线事件 + 触发变更检查
 * ------------------------------------------------------------------------- */

/**
 * 生成注入 `JIZURA_APP.init({ view })` 的 ViewHooks。
 * 状态类钩子（onPlan/onTime/onPlaying/onProject/onDepth/onHostReady）额外 poke
 * 一次以驱动 store 的引用比较；信号类钩子转发到事件总线。
 */
export function createViewHooks(): ViewHooks {
  // 本地扩展类型：core/app.js 还提供 onSeek / onEditStack（T02 扩展），
  // 但 engine-globals.d.ts 的 ViewHooks 未声明 → 用交叉类型承载，避免误报。
  type ExtendedHooks = ViewHooks & {
    onSeek: (t: number) => void;
    onEditStack: () => void;
  };
  const hooks: ExtendedHooks = {
    /* 状态类：在 app.subscribe 之外额外 poke 一次微任务检查，尽快反映变更 */
    onPlan: () => poke(),
    onTime: (t) => {
      emitEvent('time', { t });
      /* ★ 不在此 poke：advance 每帧只更新 t，而 t 不进任何选择器（时间码走 'time' 事件）。
         每帧 poke 会让整棵快照失效 → SheetHost（整份订阅）与所有选择器每帧重算，
         手机主线程被占满后音频断续、歌词追不上。状态变化靠各动作自己的 emit 通知。 */
    },
    onPlaying: () => poke(),
    onProject: (project) => {
      emitEvent('project', { project });
      poke();
    },
    onDepth: () => poke(),
    onHostReady: (host) => {
      emitEvent('hostReady', { host });
      poke();
    },
    /* T02 扩展钩子：不连续跳转 / 撤销栈可用性 */
    onSeek: (t) => emitEvent('seek', { t }),
    onEditStack: () => emitEvent('editStack', undefined),
    /* 信号类：转发到总线 */
    onExportProgress: (p, msg) => emitEvent('exportProgress', { p, msg }),
    onToast: (msg, cols) => emitEvent('toast', { msg, cols }),
    onBusy: (msg) => emitEvent('busy', { msg }),
    onHistory: () => {
      emitEvent('history', undefined);
      poke();
    },
    onTap: (tap) => {
      emitEvent('tap', tap);
      poke();
    },
    onAudio: (audio, name, note) => {
      emitEvent('audio', { audio, name, note });
      poke();
    },
    onLyrics: (lyrics) => emitEvent('lyrics', lyrics),
    onSelection: () => {
      emitEvent('selection', undefined);
      poke();
    },
    onRestartPreview: () => emitEvent('restartPreview', undefined),
    onFontsLoaded: () => emitEvent('fontsLoaded', undefined),
    onAfterReset: () => {
      emitEvent('afterReset', undefined);
      poke();
    },
  };
  return hooks;
}

/* ---------------------------------------------------------------------------
 * 启动：探测宿主 + init 控制器
 * ------------------------------------------------------------------------- */

export interface BootOptions {
  /** 壳身份（移动端恒为 'mobile'；与 S.mode 无关，见 HOST-BRIDGE §2.4） */
  shell?: string;
  /** 界面深度（'easy' | 'pro'）—— 与引擎 S.mode 解耦 */
  depth?: 'easy' | 'pro';
  /** 注入项目（可选） */
  project?: unknown;
}

/** 探测宿主：优先 Electron preload → Capacitor → WebHost。 */
function probeHost(): HostAdapter | null {
  if (typeof window === 'undefined') return null;
  const ns = (window as unknown as { JIZURA_HOST?: { probeHost?: () => { host: HostAdapter } } })
    .JIZURA_HOST;
  try {
    if (ns && typeof ns.probeHost === 'function') return ns.probeHost().host;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[engine] probeHost 失败，回退 null', err);
  }
  return null;
}

/**
 * 初始化移动壳：探测宿主 + 注入视图钩子 + `shell:'mobile'`。
 * ★ 绝不设置 `S.mode`（引擎状态），也绝不把 `'mobile'` 写进 S.mode。
 */
export function bootEngine(opts: BootOptions = {}): JizuraApp | null {
  const app = getApp();
  if (!app) {
    // eslint-disable-next-line no-console
    console.error(
      '[engine] window.JIZURA_APP 不存在：core/ 经典脚本未按 mp4-muxer → engine → host → app 顺序加载？',
    );
    return null;
  }
  const host = probeHost();
  app.init({
    host: host ?? undefined,
    view: createViewHooks(),
    shell: opts.shell ?? 'mobile',
    depth: opts.depth ?? 'easy',
    project: opts.project,
  });
  // 初始化后同步一次基准快照
  lastSnapshot = getSnapshot();

  /* ★ 启动恢复（等价原版 boot 尾部的 restoreFonts() + `if (J.loadSong && S.project.audioName) J.loadSong()…`）：
   *   - 引擎用 **IndexedDB** 持久化上次的歌（J.saveSong/J.loadSong）与字体数据（J.saveFontData/loadFontData），
   *     浏览器与 Android WebView 均支持 → 移动端**可以**静默恢复（并非只能靠 File System Access API）。
   *   - 若 IndexedDB 被系统在配额压力下回收，restoreSong() 会安全失败（返回 false），
   *     此时由 ExportPanel 在导出前检测「audioName 有值但 audio 为空」并提示用户重选，绝不静默导出无声视频。
   *   - 顺序对齐原版：先 restoreFonts，再 restoreSong（均为 fire-and-forget，失败不阻断启动）。 */
  try {
    void app.actions.restoreFonts?.();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[engine] restoreFonts 失败', err);
  }
  try {
    void app.actions.restoreSong?.();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[engine] restoreSong 失败', err);
  }
  return app;
}
