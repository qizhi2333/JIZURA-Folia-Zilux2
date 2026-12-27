/* ============================================================================
 * desktop/app-protocol.js — 自定义 app:// 协议（层 A：secure context）
 * ----------------------------------------------------------------------------
 * 为什么需要它（见 ARCHITECTURE §1.4）：
 *   默认 app:// 让渲染进程处于 **secure context**（isSecureContext === true），
 *   使 File System Access 语义完整、localStorage 可用，且为未来 navigator.share
 *   等能力留门。启动参数 `--file-protocol` 可切回 file:// 兜底，两路径都必须可导出。
 *
 * 安全：**路径穿越防护** —— 解析后的绝对路径必须仍在项目根内。
 *
 * ★ registerScheme() 必须在 app ready 之前调用；handle() 在 ready 之后调用。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { protocol } = require('electron');

const SCHEME = 'app';
const HOST = 'jizura';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

function mimeOf(p) { return MIME[path.extname(p).toLowerCase()] || 'application/octet-stream'; }

/** 必须在 app ready 之前调用。 */
function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: false }
    }
  ]);
}

/** 把请求路径解析为项目根内的绝对路径；越界返回 null。 */
function resolveInside(root, relPath) {
  const rootAbs = path.resolve(root);
  const cleaned = decodeURIComponent(String(relPath || '')).replace(/^\/+/, '');
  const abs = path.resolve(rootAbs, cleaned);
  if (abs === rootAbs || abs.startsWith(rootAbs + path.sep)) return abs;
  return null;
}

/** ready 之后调用：注册 app:// 的处理器。 */
function handle(root) {
  protocol.handle(SCHEME, async (req) => {
    let u;
    try { u = new URL(req.url); } catch (e) { return new Response('Bad Request', { status: 400 }); }
    if (u.hostname && u.hostname !== HOST) return new Response('Not Found', { status: 404 });

    let rel = u.pathname || '/';
    if (rel === '/' || rel === '') rel = '/desktop/renderer/index.html';   // 根 → 桌面入口

    const abs = resolveInside(root, rel);
    if (!abs) return new Response('Forbidden', { status: 403 });

    try {
      const data = await fs.promises.readFile(abs);
      return new Response(data, { status: 200, headers: { 'content-type': mimeOf(abs), 'cache-control': 'no-cache' } });
    } catch (e) {
      return new Response('Not Found: ' + rel, { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  });
}

/** app:// 下的入口 URL。 */
function urlFor(relPath, query) {
  const rel = String(relPath || 'desktop/renderer/index.html').replace(/^\/+/, '');
  return `${SCHEME}://${HOST}/${rel}${query ? ('?' + query) : ''}`;
}

module.exports = { SCHEME, HOST, registerScheme, handle, resolveInside, mimeOf, urlFor };
