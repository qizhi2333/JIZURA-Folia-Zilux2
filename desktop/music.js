'use strict';
/*
 * desktop/music.js — 音乐平台导入（Electron 适配层）
 * ----------------------------------------------------------------------------
 * 用法（主进程 main.js）：
 *   const music = require('./music');
 *   music.register();          // 在 app.whenReady() 之后调用（需要 app.getPath('userData') 与 safeStorage 就绪）
 *
 * 结构：
 *   desktop/music/logic.cjs   纯逻辑（归一化/LRC/YRC/KRC 解析/preview 判定/脱敏）
 *   desktop/music/store.cjs   安全存储（safeStorage 加密 + 仅当前用户权限）
 *   desktop/music/netease.cjs / qq.cjs / kugou.cjs  provider 实现
 *   desktop/music/index.cjs   服务装配 + IPC 注册（不依赖 electron，可纯 Node 自测）
 *
 * 凭据边界：
 *   - 会话密文保存在 app.getPath('userData')/music-session/<provider>.json，使用 safeStorage 加密；
 *   - 不在日志、状态、渲染层响应中出现 cookie/token；
 *   - safeStorage 不可用时仅保留内存会话，不写明文文件。
 */

const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');

/* 打包版：音乐平台 SDK 闭包随安装包放在 resources/music-vendor（不进 app.asar），
   这里把该目录挂进全局模块查找路径，`require('kugoumusicapi')` 等裸名解析即可命中。
   extraResources 只在打包产物里存在；开发态直接走仓库根 node_modules。 */
try {
  const vendor = path.join(process.resourcesPath || '', 'music-vendor');
  if (process.resourcesPath && fs.existsSync(vendor)) {
    const cur = process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter) : [];
    if (cur.indexOf(vendor) < 0) {
      process.env.NODE_PATH = [vendor].concat(cur).filter(Boolean).join(path.delimiter);
      Module._initPaths();
    }
  }
} catch (e) { /* 忽略：找不到 vendor 时回退默认解析 */ }
const { app, ipcMain, safeStorage } = require('electron');
const { createSessionStore } = require('./music/store.cjs');
const { createMusicService, registerIpc } = require('./music/index.cjs');

let service = null;
let registered = false;

/**
 * 创建（或返回已创建的）服务实例。只有在 app ready 之后才能调 app.getPath。
 */
function getService() {
  if (service) return service;
  let baseDir;
  try {
    baseDir = path.join(app.getPath('userData'), 'music-session');
  } catch (e) {
    // app 尚未 ready 时的兜底（通常不会走到；调用方应在 ready 之后 register）
    baseDir = path.join(app.getPath('temp'), 'jizura-music-session');
  }
  const sessionStore = createSessionStore({
    safeStorage,
    baseDir,
    platform: process.platform,
    logger: console,
  });
  service = createMusicService({ sessionStore, logger: console });
  return service;
}

/*
 * 音频代下安全说明：
 *  - 统一走 download-guard.cjs 的 fetchAudioSafely（Node http/https 流式）：
 *    逐跳 URL/DNS 私网拦截、IP 固定连接、强制 TLS 证书校验、80MB 上限、30s 超时、AbortSignal 取消。
 *  - 不再使用忽略证书的 nodeHttpsGet 回退，也不在 TLS 失败时静默降级为明文 http（防 SSL stripping）。
 *  - 取消通道独立于 music:cancel（后者由 music/index.cjs 的 registerIpc 注册给 loginCancel）：
 *      1) ipcMain.on('music:cancel-audio-download') 独立通道；
 *      2) registerIpc 的可选 hooks.onCancel 钩子在收到 music:cancel 时同步中止该渲染层的音频下载；
 *      3) webContents 'destroyed' 与 app 'before-quit' 时中止活动下载。
 */
const { fetchAudioSafely, DEFAULT_MAX_BYTES } = require('./music/download-guard.cjs');

const activeDownloads = new Map(); // webContentsId(string|number) -> Set<AbortController>
const allActiveControllers = new Set();
const watchedWebContents = new Set();
let audioCancelIpcBound = false;

const DEFAULT_AUDIO_ALLOW_HTTP_HOSTS = [
  'music.126.net', 'music.163.com', '126.net',
  'qq.com', 'gtimg.cn',
  'kugou.com', 'kugou.net',
  'douyin.com', 'douyinvod.com', 'snssdk.com', 'ixigua.com',
];

function refererForProvider(provider) {
  return provider === 'kugou' ? 'https://www.kugou.com/'
    : provider === 'qq' ? 'https://y.qq.com/'
    : provider === 'qishui' ? 'https://www.douyin.com/'
    : 'https://music.163.com/';
}

function senderKey(wc) {
  if (typeof wc === 'string' || typeof wc === 'number') return String(wc);
  return wc && wc.id !== undefined && wc.id !== null ? String(wc.id) : '__default__';
}

function trackDownload(wc, controller) {
  const key = senderKey(wc);
  let set = activeDownloads.get(key);
  if (!set) { set = new Set(); activeDownloads.set(key, set); }
  set.add(controller);
  allActiveControllers.add(controller);
  if (wc && typeof wc.on === 'function' && !watchedWebContents.has(wc)) {
    watchedWebContents.add(wc);
    try {
      wc.on('destroyed', function () {
        cancelDownloadsForSender(wc);
        watchedWebContents.delete(wc);
      });
    } catch (e) { /* 非标准 webContents（如测试桩）忽略 */ }
  }
}

function untrackDownload(wc, controller) {
  const key = senderKey(wc);
  const set = activeDownloads.get(key);
  if (set) {
    set.delete(controller);
    if (!set.size) activeDownloads.delete(key);
  }
  allActiveControllers.delete(controller);
}

function cancelDownloadsForSender(sender) {
  const key = senderKey(sender);
  const set = activeDownloads.get(key);
  if (!set) return 0;
  let count = 0;
  for (const controller of Array.from(set)) {
    try { controller.abort(); count += 1; } catch (e) {}
  }
  activeDownloads.delete(key);
  return count;
}

function cancelAllDownloads() {
  let count = 0;
  for (const controller of Array.from(allActiveControllers)) {
    try { controller.abort(); count += 1; } catch (e) {}
  }
  allActiveControllers.clear();
  activeDownloads.clear();
  return count;
}

/**
 * 下载音频字节（纯逻辑，可直接注入 fetchImpl / lookup 在纯 Node 下测试）。
 * 返回统一为 { ok, data?, contentType?, code?, error? }，其中 data 为 Buffer。
 */
async function downloadAudioBuffer(url, options) {
  const opts = options || {};
  const referer = opts.referer || refererForProvider(opts.provider || '');
  const allowHttpHosts = Array.isArray(opts.allowHttpHosts) ? opts.allowHttpHosts : DEFAULT_AUDIO_ALLOW_HTTP_HOSTS;
  const res = await fetchAudioSafely(url, {
    referer,
    maxBytes: opts.maxBytes || DEFAULT_MAX_BYTES,
    timeoutMs: opts.timeoutMs,
    maxRedirects: opts.maxRedirects,
    allowHttpHosts,
    lookup: opts.lookup,
    transport: opts.transport,
    signal: opts.signal,
    // insecureTls 不暴露给 IPC payload，绝不开启证书忽略
  });
  if (!res || !res.ok) {
    return { ok: false, error: (res && res.error) || '音频下载失败', code: (res && res.code) || 'download-failed' };
  }
  return { ok: true, data: res.data, contentType: res.contentType || '' };
}

function bindAudioCancelIpc() {
  if (audioCancelIpcBound || typeof ipcMain.on !== 'function') return;
  audioCancelIpcBound = true;
  ipcMain.on('music:cancel-audio-download', function (evt) {
    cancelDownloadsForSender(evt && evt.sender);
  });
}

function createFetchAudioHandler(options) {
  const downloadImpl = options && typeof options.downloadImpl === 'function'
    ? options.downloadImpl : downloadAudioBuffer;
  return async function handleFetchAudio(evt, payload) {
    const url = payload && typeof payload.url === 'string' ? payload.url : '';
    const provider = payload && payload.provider ? String(payload.provider) : '';
    const sender = evt && evt.sender;
    const controller = new AbortController();
    trackDownload(sender, controller);
    try {
      const result = await downloadImpl(url, {
        provider,
        signal: controller.signal,
        maxBytes: options && options.maxBytes,
        timeoutMs: options && options.timeoutMs,
        lookup: options && options.lookup,
        transport: options && options.transport,
        allowHttpHosts: options && options.allowHttpHosts,
      });
      if (!result.ok) {
        return { ok: false, error: result.error, code: result.code };
      }
      return { ok: true, data: new Uint8Array(result.data), contentType: result.contentType || '' };
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    } finally {
      untrackDownload(sender, controller);
    }
  };
}

function register() {
  if (registered) return service;
  registered = true;
  registerIpc(getService(), ipcMain, console, {
    onCancel: function (_payload, evt) {
      if (evt && evt.sender) cancelDownloadsForSender(evt.sender);
      else cancelAllDownloads();
    },
  });
  /* 渲染进程不能直接 fetch 平台 CDN（CORS/Referer 限制）：主进程代下音频并返回字节 */
  try {
    ipcMain.removeHandler('music:fetch-audio');
  } catch (e) {}
  bindAudioCancelIpc();
  ipcMain.handle('music:fetch-audio', createFetchAudioHandler());
  try {
    app.on('before-quit', function () {
      try { cancelAllDownloads(); } catch (e) {}
      try { if (service) service.dispose(); } catch (e) {}
    });
  } catch (e) { /* 非 Electron 环境忽略 */ }
  return service;
}

module.exports = {
  register,
  getService,
  // 供测试/高级调用：创建独立实例（不注册 IPC）
  createMusicService,
  createSessionStore,
  cancelDownloadsForSender,
  cancelAllDownloads,
  downloadAudioBuffer,
  fetchAudioForTest: downloadAudioBuffer,
  createFetchAudioHandler,
  _activeDownloads: activeDownloads,
};
