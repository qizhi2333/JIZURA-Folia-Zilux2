'use strict';
/* ============================================================================
 * desktop/folia-orig.js — 原版 Folia 可视化器托管（本地 HTTP + SSE 驱动）
 * ----------------------------------------------------------------------------
 * core/folia-orig/ 是从原版 Folia(dist) 解包出来的完整前端（React/Pixi/Three
 * 全部组件、背景和模式），直接运行原版代码而不是复刻。
 * 这里只做三件事：
 *   1. 用 127.0.0.1 随机端口托管 core/folia-orig/ 静态资源；
 *   2. 提供 /obs/events SSE 端点（原版 ObsBrowserSourceApp 的协议）；
 *   3. 把渲染层经 IPC 推来的 config / clock / audio 广播给所有 SSE 连接。
 * 数据保持 last 缓存，新连接立刻收到最近一次状态。
 * ========================================================================== */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { ipcMain } = require('electron');

const ROOT = fs.existsSync(path.join(__dirname, '..', 'core'))
  ? path.resolve(__dirname, '..')
  : __dirname;
const ORIG = path.join(ROOT, 'core', 'folia-orig');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json', '.map': 'application/json', '.bak': 'application/octet-stream',
};

let server = null;
let port = 0;
let token = '';
let registered = false;
const clients = new Set();
const last = { config: null, clock: null, audio: null };

function sendEvent(res, kind, data) {
  try { res.write('event: ' + kind + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch (e) {}
}

function broadcast(kind, data) {
  if (!kind || data == null) return;
  last[kind] = data;
  for (const res of clients) sendEvent(res, kind, data);
}

function handleStatic(req, res, pathname) {
  let p = pathname === '/' ? '/index.html' : pathname;
  try { p = decodeURIComponent(p); } catch (e) {}
  const file = path.resolve(ORIG, '.' + p);
  if (!file.startsWith(ORIG) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found'); return;
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300',
    'Access-Control-Allow-Origin': '*',
  });
  fs.createReadStream(file).pipe(res);
}

function ensureServer() {
  if (server) return Promise.resolve(port);
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(path.join(ORIG, 'index.html'))) {
      reject(new Error('core/folia-orig 不存在')); return;
    }
    token = crypto.randomBytes(12).toString('hex');
    server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (u.pathname === '/obs/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store', Connection: 'keep-alive',
          'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': '*',
        });
        res.write(': connected\n\n');
        clients.add(res);
        if (last.config) sendEvent(res, 'config', last.config);
        if (last.clock) sendEvent(res, 'clock', last.clock);
        if (last.audio) sendEvent(res, 'audio', last.audio);
        req.on('close', () => { clients.delete(res); });
        return;
      }
      if (u.pathname === '/obs/ping') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, clients: clients.size }));
        return;
      }
      handleStatic(req, res, u.pathname);
    });
    server.on('error', (err) => { server = null; reject(err); });
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve(port);
    });
  });
}

/** 原版 OBS 浏览器源页面的 URL（obs=1 让 bootstrap 挂 ObsBrowserSourceApp）。 */
function pageUrl() {
  return 'http://127.0.0.1:' + port + '/?obs=1&token=' + encodeURIComponent(token);
}

function register() {
  if (registered) return Promise.resolve(pageUrl());
  registered = true;
  ipcMain.on('folia-orig:push', (_evt, payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (payload.kind) broadcast(String(payload.kind), payload.data);
  });
  ipcMain.handle('folia-orig:url', async () => {
    try {
      await ensureServer();
      return { ok: true, url: pageUrl(), port };
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    }
  });
  ipcMain.handle('folia-orig:stats', () => ({ ok: true, port, clients: clients.size }));
  return ensureServer().then(() => pageUrl()).catch((e) => { console.warn('[folia-orig]', e.message); return ''; });
}

function dispose() {
  for (const res of clients) { try { res.end(); } catch (e) {} }
  clients.clear();
  if (server) { try { server.close(); } catch (e) {} server = null; }
  registered = false;
}

module.exports = { register, dispose, ensureServer, pageUrl, broadcast };
