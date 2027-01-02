/* ============================================================================
 * desktop/preload.js — 渲染进程预加载（contextIsolation: true）
 * ----------------------------------------------------------------------------
 * 本文件**只**通过 contextBridge 暴露一层纯 IPC 代理（window.jzNative），
 * 不在此处构造 File System Access 对象。原因（重要，见 docs/HOST-BRIDGE.md §3.4）：
 *
 *   mp4-muxer 的 FileSystemWritableFileStreamTarget 构造时会做
 *     `if (!(stream instanceof FileSystemWritableFileStream)) throw TypeError`
 *   而 contextBridge 跨隔离世界传递对象会丢失原型链 → 在预加载里造的对象到了
 *   主世界就不再是 FileSystemWritableFileStream 实例，`instanceof` 必失败。
 *   因此把 showSaveFilePicker / jizuraHost 的**构造**放在主世界
 *   （desktop/renderer/desktop-host.js 顶部），预加载只提供 IPC 通道。
 *
 * 所有方法：失败不抛未捕获异常；用户取消一律抛 name === 'AbortError'。
 * ========================================================================== */
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** 统一把任意 chunk 规整为 Uint8Array（跨 contextBridge 可结构化克隆）。 */
function toBytes(chunk) {
  if (chunk instanceof Uint8Array) return chunk;
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  if (ArrayBuffer.isView(chunk)) return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  if (chunk && typeof chunk.arrayBuffer === 'function') {
    return chunk.arrayBuffer().then((ab) => new Uint8Array(ab));
  }
  throw new TypeError('toBytes: 不支持的 chunk 类型');
}


/** 应用版本：优先取打包后的应用 package.json，开发态回退到 desktop/package.json。 */
function readAppVersion() {
  try {
    const path = require('node:path');
    const candidates = [
      path.join(__dirname, 'package.json'),
      path.join(process.resourcesPath || '', 'app.asar', 'package.json'),
      path.join(__dirname, '..', 'package.json')
    ];
    for (const c of candidates) {
      if (!c || !require('node:fs').existsSync(c)) continue;
      const v = JSON.parse(require('node:fs').readFileSync(c, 'utf8')).version;
      if (v) return String(v);
    }
  } catch (e) { /* 读不到就留空，由渲染层回退 */ }
  return '';
}

const api = {
  /* ---- 大文件流式落盘（§3.4 IPC 频道） ---- */
  pickSave: (opts) => ipcRenderer.invoke('jz:pick-save', {
    suggestedName: opts && opts.suggestedName,
    types: opts && opts.types
  }),
  write: (id, bytes, position) => Promise.resolve(toBytes(bytes)).then(
    (u8) => ipcRenderer.invoke('jz:write', id, u8, (typeof position === 'number' ? position : null))
  ),
  seek: (id, pos) => ipcRenderer.invoke('jz:seek', id, pos),
  truncate: (id, size) => ipcRenderer.invoke('jz:truncate', id, size),
  close: (id) => ipcRenderer.invoke('jz:close', id),
  abort: (id) => ipcRenderer.invoke('jz:abort', id),

  /* ---- 小文件一次性落盘（PNG ZIP / LRC / WAV / JSON） ---- */
  saveFile: (name, bytes, mime) => Promise.resolve(toBytes(bytes)).then(
    (u8) => ipcRenderer.invoke('jz:save-file', { name, bytes: u8, mime: mime || 'application/octet-stream' })
  ),

  /* ---- 打开文件（项目 .json / LRC / 音频） ---- */
  openFile: (accept) => ipcRenderer.invoke('jz:open-file', { accept: accept || '' }),

  /* ---- 本地语音识别字幕（whisper.cpp） ---- */
  asrStatus: () => ipcRenderer.invoke('jz:asr-status'),
  asrModelStatus: () => ipcRenderer.invoke('jz:asr-model-status'),
  asrSetModelDir: (dir) => ipcRenderer.invoke('jz:asr-set-model-dir', dir || ''),
  asrOpenModelDir: () => ipcRenderer.invoke('jz:asr-open-model-dir'),
  asrInstallModelZip: (zipPath) => ipcRenderer.invoke('jz:asr-install-model-zip', zipPath || ''),
  asrImportModelFolder: (folderPath) => ipcRenderer.invoke('jz:asr-import-model-folder', folderPath || ''),
  onAsrModelChanged: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, data) => fn(data || {});
    ipcRenderer.on('jz:asr-model-changed', h);
    return () => ipcRenderer.removeListener('jz:asr-model-changed', h);
  },
  asrPickAudio: () => ipcRenderer.invoke('jz:asr-pick-audio'),
  asrTranscribe: (payload) => ipcRenderer.invoke('jz:asr-transcribe', payload || {}),
  asrCancel: () => ipcRenderer.invoke('jz:asr-cancel'),
  onAsrProgress: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, data) => fn(data || {});
    ipcRenderer.on('jz:asr-progress', h);
    return () => ipcRenderer.removeListener('jz:asr-progress', h);
  },

  /* ---- 音乐平台（搜索 / 歌词 / 音频地址 / 账号；均为 JIZURA 自有会话） ---- */
  music: {
    status: () => ipcRenderer.invoke('music:status'),
    loginStart: (provider) => ipcRenderer.invoke('music:login-start', { provider }),
    loginPoll: (provider, key) => ipcRenderer.invoke('music:login-poll', { provider, key }),
    logout: (provider) => ipcRenderer.invoke('music:logout', { provider }),
    search: (payload) => ipcRenderer.invoke('music:search', payload || {}),
    lyrics: (payload) => ipcRenderer.invoke('music:lyrics', payload || {}),
    audio: (payload) => ipcRenderer.invoke('music:audio', payload || {}),
    cancel: (payload) => ipcRenderer.invoke('music:cancel', payload || {}),
    cancelAudioDownload: () => ipcRenderer.send('music:cancel-audio-download'),
    fetchAudio: (payload) => ipcRenderer.invoke('music:fetch-audio', payload || {})
  },

  /* ---- 拖拽入窗：取拖入 File 的真实路径 ----
   * ★ Electron 44 已移除 File.path。拖拽得到的标准 File 对象不带路径；
   *   要拿真实路径（例如写入「最近项目」列表）必须经 webUtils.getPathForFile。
   *   该调用只在预加载（有 electron 模块）里可用，故在此暴露为纯函数。 */
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file) || ''; } catch (e) { return ''; }
  },

  /* ---- 通知 / 最近项目 ---- */
  notify: (title, body) => ipcRenderer.send('jz:notify', { title, body }),
  recent: () => ipcRenderer.invoke('jz:recent'),
  addRecent: (path, name) => ipcRenderer.invoke('jz:recent-add', { path, name }),

  /* ---- 壳元信息（主世界据此决定回退策略） ---- */
  meta: Object.freeze({
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    appVersion: readAppVersion()
  }),

  /* ---- 冒烟回传（#7） ---- */
  smokeDone: (payload) => ipcRenderer.send('jz:smoke-done', payload),

  /* ---- 浮动时间轴独立窗口（主窗口 ↔ 时间轴窗口，经主进程转发） ----
   * open/close/reset：invoke 到主进程（timeline-window.js）。
   * state / action：单向 send，主进程按来源窗口校验后转发。 */
  timeline: {
    open: () => ipcRenderer.invoke('jz:tl-open'),
    close: () => ipcRenderer.invoke('jz:tl-close'),
    reset: () => ipcRenderer.invoke('jz:tl-reset'),
    bounds: () => ipcRenderer.invoke('jz:tl-bounds'),
    debugBounds: (b) => ipcRenderer.invoke('jz:tl-debug-bounds', b),
    /** 仅主窗口渲染进程调用：推送快照给时间轴窗口。 */
    state: (snap) => ipcRenderer.send('jz:tl-state', snap),
    /** 仅时间轴窗口调用：把编辑动作回传主窗口执行。 */
    action: (a) => ipcRenderer.send('jz:tl-action', a),
    /** 主窗口订阅：时间轴窗口开 / 关（开时开始 30Hz 推送）。 */
    onOpenChanged: (fn) => {
      if (typeof fn !== 'function') return () => {};
      const h = (_e, open) => fn(!!open);
      ipcRenderer.on('jz:tl-open-changed', h);
      return () => ipcRenderer.removeListener('jz:tl-open-changed', h);
    },
    /** 时间轴窗口订阅：接收快照。 */
    onState: (fn) => {
      if (typeof fn !== 'function') return () => {};
      const h = (_e, snap) => fn(snap);
      ipcRenderer.on('jz:tl-state', h);
      return () => ipcRenderer.removeListener('jz:tl-state', h);
    },
    /** 主窗口订阅：接收时间轴窗口回传的编辑动作。 */
    onAction: (fn) => {
      if (typeof fn !== 'function') return () => {};
      const h = (_e, a) => fn(a);
      ipcRenderer.on('jz:tl-action', h);
      return () => ipcRenderer.removeListener('jz:tl-action', h);
    }
  },

  /* ---- 原生浮动窗口（时间轴/预览，双屏友好） ---- */
  ntFloat: {
    open: (type) => ipcRenderer.invoke('ntf:open', { type: type || 'timeline' }),
    close: (type) => ipcRenderer.invoke('ntf:close', { type: type || 'timeline' }),
    restore: () => ipcRenderer.invoke('ntf:restore'),
    pushSnapshot: (snap) => ipcRenderer.send('ntf:snapshot', snap),
    pushFrame: (dataUrl) => ipcRenderer.send('ntf:frame', dataUrl),
    action: (a) => ipcRenderer.send('ntf:action', a),
    getState: () => ipcRenderer.invoke('ntf:state'),
    captureRegion: (rect) => ipcRenderer.invoke('ntf:capture', rect),
    onSnapshot: (fn) => { if (typeof fn !== 'function') return () => {}; const h = (_e, d) => fn(d); ipcRenderer.on('ntf:snapshot', h); return () => ipcRenderer.removeListener('ntf:snapshot', h); },
    onFrame: (fn) => { if (typeof fn !== 'function') return () => {}; const h = (_e, d) => fn(d); ipcRenderer.on('ntf:frame', h); return () => ipcRenderer.removeListener('ntf:frame', h); },
    onWindow: (fn) => { if (typeof fn !== 'function') return () => {}; const h = (_e, d) => fn(d); ipcRenderer.on('ntf:window', h); return () => ipcRenderer.removeListener('ntf:window', h); },
    onAction: (fn) => { if (typeof fn !== 'function') return () => {}; const h = (_e, d) => fn(d); ipcRenderer.on('ntf:action', h); return () => ipcRenderer.removeListener('ntf:action', h); }
  },

  /* ---- 原版 Zilux2 引擎运行时 ---- */
  zilux2Orig: {
    url: () => ipcRenderer.invoke('zilux2-orig:url'),
    push: (frame) => ipcRenderer.send('zilux2-orig:push', frame),
    grab: (rect) => ipcRenderer.invoke('zilux2-orig:grab', rect || null),
  },

  /* ---- 透明导出（ffmpeg 编码带 Alpha 的视频） ---- */
  alphaExport: {
    start: (opts) => ipcRenderer.invoke('alpha-export:start', opts || {}),
    write: (rgba) => ipcRenderer.invoke('alpha-export:write', rgba),
    finish: () => ipcRenderer.invoke('alpha-export:finish'),
    cancel: () => ipcRenderer.invoke('alpha-export:cancel'),
    saveAs: (tmpPath, suggestedName, ext) => ipcRenderer.invoke('alpha-export:save-as', { tmpPath, suggestedName, ext }),
  },

  /* ---- 可选视频压缩（FFmpeg 二次压缩：文件或内存字节） ---- */
  vcompress: {
    pick: () => ipcRenderer.invoke('jz:vcompress-pick'),
    probe: (inputPath) => ipcRenderer.invoke('jz:vcompress-probe', { inputPath }),
    startFile: (opts) => ipcRenderer.invoke('jz:vcompress-start', opts || {}),
    startBuffer: (payload) => ipcRenderer.invoke('jz:vcompress-start-buffer', payload || {}),
    cancel: () => ipcRenderer.invoke('jz:vcompress-cancel'),
    openFolder: (filePath) => ipcRenderer.invoke('jz:vcompress-open-folder', { filePath }),
    onProgress: (fn) => { if (typeof fn !== 'function') return () => {}; const h = (_e, d) => fn(d || {}); ipcRenderer.on('jz:vcompress-progress', h); return () => ipcRenderer.removeListener('jz:vcompress-progress', h); }
  },

  /* ---- 流数据上屏网关 ---- */
  live: {
    start: (cfg) => ipcRenderer.invoke('live:start', cfg || {}),
    stop: () => ipcRenderer.invoke('live:stop'),
    status: () => ipcRenderer.invoke('live:status'),
    onData: (fn) => { if (typeof fn !== 'function') return () => {}; const h = (_e, d) => fn(d); ipcRenderer.on('live-stream:data', h); return () => ipcRenderer.removeListener('live-stream:data', h); }
  },

  /* ---- 热更新（electron-updater） ---- */
  updater: {
    status: () => ipcRenderer.invoke('updater:status'),
    ackWhatsNew: () => ipcRenderer.invoke('updater:ack-whatsnew'),
    fetchReleaseNotes: () => ipcRenderer.invoke('updater:release-notes-list'),
    setConfig: (patch) => ipcRenderer.invoke('updater:config', patch || {}),
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    openReleases: () => ipcRenderer.invoke('updater:open-releases'),
    onStatus: (fn) => { if (typeof fn !== 'function') return () => {}; const h = (_e, d) => fn(d); ipcRenderer.on('updater:status', h); return () => ipcRenderer.removeListener('updater:status', h); }
  },

  /* ---- 原版 Folia 可视化器（core/folia-orig 静态托管 + SSE） ---- */
  foliaOrig: {
    url: () => ipcRenderer.invoke('folia-orig:url'),
    stats: () => ipcRenderer.invoke('folia-orig:stats'),
    push: (kind, data) => ipcRenderer.send('folia-orig:push', { kind: kind, data: data })
  },

  /* ---- 可复现性实验回传（#12） ---- */
  reproDone: (payload) => ipcRenderer.send('jz:repro-done', payload),

  /* ---- 窗口/菜单 → 渲染进程的轻量事件（可选消费） ---- */
  onCommand: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, name, arg) => fn(name, arg);
    ipcRenderer.on('jz:command', h);
    return () => ipcRenderer.removeListener('jz:command', h);
  }
};

contextBridge.exposeInMainWorld('jzNative', api);
