/**
 * core/engine-globals.d.ts
 * ---------------------------------------------------------------------------
 * 经典脚本（非 ESM）注入到 window 的全局声明。
 * 供桌面壳（JS）与移动端 TS 壳引用：`import '../core/engine-globals'`（或放进 tsconfig include）。
 *
 * 加载顺序（务必遵守）：
 *   mp4-muxer.js → engine.js → host.js → app.js → 壳代码
 * 三者均为经典 <script>，**当 ESM 打包会丢失全局**（顶层 `var Mp4Muxer` 不挂 window）。
 */

export {};

/** 共享控制器快照（React useSyncExternalStore 用）。 */
export interface AppSnapshot {
  shell: 'desktop' | 'mobile' | 'web' | string;
  depth: 'easy' | 'pro';
  project: any | null;
  plan: any | null;
  t: number;
  playing: boolean;
  loop: 'all' | 'line' | 'cut' | false;
  exporting: boolean;
  tap: any | null;
  histIndex: number;
  histLen: number;
  need: boolean;
  audio: any | null;
}

/** 流式落盘目标（mp4-muxer FileSystemWritableFileStreamTarget 兼容子集）。 */
export interface WritableTarget {
  name: string;
  createWritable(): Promise<WritableStreamLike>;
}

export interface WritableStreamLike {
  write(chunk: Uint8Array | ArrayBuffer | Blob): Promise<void>;
  seek(pos: number): Promise<void>;
  truncate(size: number): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/** 宿主能力契约。 */
export interface HostAdapter {
  kind: 'web' | 'electron' | 'capacitor';
  saveFile(name: string, blob: Blob): Promise<'saved' | 'declined'>;
  pickSaveTarget(name: string, mime: string): Promise<WritableTarget | null>;
  openFile(accept: string): Promise<File | null>;
  shareFile(file: File): Promise<boolean>;
  notify(title: string, body: string): void;
  keepAwake(): Promise<{ release(): Promise<void> } | null>;
  recent?(): Promise<Array<{ name: string; path: string; at: number }>>;
  addRecent?(path: string, name: string): Promise<void>;
  /** 平台无关存储（core/app.js 的持久化经此）。 */
  storage?: {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    removeItem(k: string): void;
  };
}

/** 视图钩子（各壳注入）。带 ★ 的是 T01 扩展钩子。 */
export interface ViewHooks {
  onPlan(plan: any): void;
  onTime(t: number): void;
  onPlaying(playing: boolean): void;
  onProject(project: any): void;
  onExportProgress(p: number, msg: string): void;
  onToast(msg: string, cols?: string[] | null): void;
  onDepth(d: 'easy' | 'pro'): void;
  onHostReady(host: HostAdapter): void;
  /** ★ 长任务遮罩文案（null 表示隐藏） */
  onBusy?(msg: string | null): void;
  /** ★ 方案历史状态变化 */
  onHistory?(): void;
  /** ★ TAP 状态变化 */
  onTap?(tap: any): void;
  /** ★ 音频载入/分析结果 */
  onAudio?(audio: any, name: string, note: string): void;
  /** ★ 歌词被程序性改写 */
  onLyrics?(lyrics: string): void;
  /** ★ 导出范围等选择态变化 */
  onSelection?(): void;
  /** ★ 请求重启预览 */
  onRestartPreview?(): void;
  /** ★ 字体就绪 */
  onFontsLoaded?(): void;
  /** ★ 初始化完成 */
  onAfterReset?(): void;
}

/** window.JIZURA_APP 的公共 API。 */
export interface JizuraApp {
  state: any;
  subscribe(fn: () => void): () => void;
  snapshot(): AppSnapshot;
  actions: Record<string, (...args: any[]) => any>;
  queries: Record<string, (...args: any[]) => any>;
  view: ViewHooks;
  host: HostAdapter | null;
  getHost(): HostAdapter | null;
  setHost(h: HostAdapter): HostAdapter;
  init(opts?: { host?: HostAdapter; view?: Partial<ViewHooks>; shell?: string; depth?: 'easy' | 'pro'; storage?: HostAdapter['storage']; project?: any }): JizuraApp;
}

export interface JizuraHostNamespace {
  createWebHost(opts?: { storage?: HostAdapter['storage'] }): HostAdapter;
  probeHost(): { kind: string; host: HostAdapter };
  createMemoryStorage(): NonNullable<HostAdapter['storage']>;
  createWebStorage(): NonNullable<HostAdapter['storage']>;
  toBytes(chunk: unknown): Uint8Array | Promise<Uint8Array>;
  abortError(msg?: string): Error;
}

declare global {
  interface Window {
    /** 引擎（core/engine.js） */
    J: any;
    /** mp4-muxer（core/mp4-muxer.js，顶层 var Mp4Muxer） */
    Mp4Muxer: any;
    /** 共享控制器（core/app.js） */
    JIZURA_APP: JizuraApp;
    /** 宿主命名空间（core/host.js） */
    JIZURA_HOST: JizuraHostNamespace;
    /** 桌面 preload 注入的宿主代理 */
    jizuraHost?: HostAdapter;
    /** 桌面 preload 注入的保存选择器（使引擎 canPickFile() 为真） */
    showSaveFilePicker?: (opts?: any) => Promise<WritableTarget>;
    /** Capacitor 宿主（移动端 exportRunner 注入） */
    JIZURA_CAP_HOST?: HostAdapter;
    Capacitor?: any;
  }
}
