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
const { app, ipcMain, safeStorage, net } = require('electron');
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

/**
 * 在主进程注册 music:* IPC。幂等；重复调用不会重复注册。
 * 应在 app.whenReady() 之后调用（或至少 app ready 后首次有 IPC 调用）。
 */
const https = require('node:https');
const httpLib = require('node:http');
function nodeHttpsGet(url, referer, depth) {
  return new Promise((resolve, reject) => {
    if (depth > 5) return reject(new Error('重定向次数过多'));
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error('无效地址')); }
    const mod = u.protocol === 'http:' ? httpLib : https;
    const req = mod.get(u, {
      rejectUnauthorized: false,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        'Referer': referer || 'https://www.kugou.com/',
        'Accept': '*/*',
      },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        nodeHttpsGet(next, referer, depth + 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(new Error('下载超时')); });
  });
}

function register() {
  if (registered) return service;
  registered = true;
  registerIpc(getService(), ipcMain, console);
  /* 渲染进程不能直接 fetch 平台 CDN（CORS/Referer 限制）：主进程代下音频并返回字节 */
  try {
    ipcMain.removeHandler('music:fetch-audio');
  } catch (e) {}
  ipcMain.handle('music:fetch-audio', async (_evt, payload) => {
    const url = payload && typeof payload.url === 'string' ? payload.url : '';
    const provider = payload && payload.provider ? String(payload.provider) : '';
    const referer = provider === 'kugou' ? 'https://www.kugou.com/'
      : provider === 'qq' ? 'https://y.qq.com/'
      : provider === 'qishui' ? 'https://www.douyin.com/'
      : 'https://music.163.com/';
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: '无效的音频地址' };
    try {
      const resp = await net.fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Referer': referer,
          'Accept': '*/*',
        },
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const ab = await resp.arrayBuffer();
      if (!ab || !ab.byteLength) throw new Error('音频内容为空');
      return { ok: true, data: new Uint8Array(ab), contentType: resp.headers.get('content-type') || '' };
    } catch (e) {
      /* 部分平台 CDN（酷狗）证书域名不匹配，Electron net.fetch 会报 ERR_CERT_COMMON_NAME_INVALID。
         回退到 Node https（忽略证书校验 + 跟随重定向）。 */
      try {
        const fallback = await nodeHttpsGet(url, referer, 0);
        if (!fallback || !fallback.length) return { ok: false, error: (e && e.message) || String(e) };
        return { ok: true, data: new Uint8Array(fallback), contentType: '' };
      } catch (e2) {
        return { ok: false, error: ((e && e.message) || String(e)) + ' / ' + ((e2 && e2.message) || String(e2)) };
      }
    }
  });
  try {
    app.on('before-quit', function () {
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
};
