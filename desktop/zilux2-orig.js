/* desktop/zilux2-orig.js — 原版 Zilux2 可视化运行时托管（AGPL-3.0，作者 KaFuuChino2006）
 * 原理：core/zilux2-orig/ 是原版 Zilux2 web 前端的完整 Vite 构建产物。
 * 其内置 OBS 直播歌词场景（URL 路径 /live/<token>/）通过 fetch('state') + EventSource('events')
 * 接收 { version:2, sentAt, media, track, doc, styles, output } 帧，由原版 LyricsView 原生渲染所有舞台。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { ipcMain, BrowserWindow } = require('electron');

const ROOT = fs.existsSync(path.join(__dirname, '..', 'core')) ? path.resolve(__dirname, '..') : __dirname;
const ORIG = path.join(ROOT, 'core', 'zilux2-orig');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4',
};

let server = null, port = 0, token = '', registered = false, mainWinRef = null;
const clients = new Set();
let lastFrame = null;

// Smooth, strictly monotonic playback clock for SSE consumers (main preview + floating preview).
// JIZURA's audio clock (AP.time) and transport updates can arrive slightly out of order or at
// irregular intervals; sending raw positions over SSE causes the live runtime's clock to stutter.
const sseClock = { posMs: 0, perfAt: 0, playing: false, durMs: 0, initialized: false, lastBroadcast: -1 };
let clockTimer = null;

function ingestClockTarget(targetMs, playing, durMs) {
  const nowPerf = performance.now(), nowWall = Date.now();
  const t = Math.max(0, Number(targetMs) || 0);
  const play = playing === true;
  if (!sseClock.initialized || play !== sseClock.playing) {
    sseClock.initialized = true;
    sseClock.posMs = t; sseClock.perfAt = nowPerf; sseClock.playing = play;
    sseClock.durMs = Number(durMs) || 0; sseClock.lastBroadcast = -1;
    return;
  }
  const est = sseClock.playing ? sseClock.posMs + (nowPerf - sseClock.perfAt) : sseClock.posMs;
  sseClock.durMs = Number(durMs) || sseClock.durMs;
  const drift = t - est;
  if (!play || Math.abs(drift) > 120) {
    sseClock.posMs = t; sseClock.perfAt = nowPerf; sseClock.lastBroadcast = -1;
  }
  void nowWall;
}
function currentSsePos(nowPerf) {
  const pos = sseClock.playing ? sseClock.posMs + (nowPerf - sseClock.perfAt) : sseClock.posMs;
  return Math.max(0, sseClock.durMs > 0 ? Math.min(pos, sseClock.durMs) : pos);
}
function broadcastClockTick() {
  if (!sseClock.initialized || !clients.size || !lastFrame || !lastFrame.media) return;
  const nowPerf = performance.now(), nowWall = Date.now();
  const pos = currentSsePos(nowPerf);
  if (Math.abs(pos - sseClock.lastBroadcast) < 1) return; // paused and unchanged: skip redundant frames
  sseClock.lastBroadcast = pos;
  lastFrame = Object.assign({}, lastFrame, {
    sentAt: nowWall,
    media: Object.assign({}, lastFrame.media, { positionMs: Math.round(pos * 10) / 10, sentAt: nowWall }),
  });
  const payload = 'data: ' + JSON.stringify(lastFrame) + '\n\n';
  for (const res of clients) { try { res.write(payload); } catch (e) {} }
}
function ensureClockTimer() {
  if (clockTimer) return;
  clockTimer = setInterval(broadcastClockTick, 80);
  if (clockTimer && typeof clockTimer.unref === 'function') clockTimer.unref();
}
function smoothMediaForSse(media, nowMs) {
  if (!media || typeof media !== 'object') return media;
  ingestClockTarget(media.positionMs, media.playing, media.durationMs);
  ensureClockTimer();
  const pos = currentSsePos(performance.now());
  return Object.assign({}, media, { positionMs: Math.round(pos * 10) / 10, sentAt: nowMs });
}

function handleStatic(req, res, pathname) {
  let p = pathname;
  // /live/<token>/ 或 /live/<token>/index.html 都映射到根 index.html
  if (/^\/live\/[^/]+\/?(index\.html)?$/.test(p)) p = '/index.html';
  else if (/^\/live\/[^/]+\//.test(p)) {
    // Vite base:'./' 下相对资源会被解析到 /live/<token>/assets/...，重映射回根目录
    const stripped = p.replace(/^\/live\/[^/]+/, '');
    if (fs.existsSync(path.resolve(ORIG, '.' + stripped))) p = stripped;
  }
  try { p = decodeURIComponent(p); } catch (e) {}
  const file = path.resolve(ORIG, '.' + p);
  if (!file.startsWith(ORIG) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end('Not found'); return;
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
    'Access-Control-Allow-Origin': '*',
  });
  if (ext === '.css') {
    fs.readFile(file, (err, buf) => {
      const extra = '\nhtml.is-live-output .lyrics-overlay{display:none!important}html.jz-transparent-host,html.jz-transparent-host body{background:transparent!important}\n';
      res.end(Buffer.concat([buf || Buffer.alloc(0), Buffer.from(extra, 'utf8')]));
    });
    return;
  }
  fs.createReadStream(file).pipe(res);
}

function ensureServer() {
  if (server) return Promise.resolve(port);
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(path.join(ORIG, 'index.html'))) {
      reject(new Error('core/zilux2-orig 不存在（原版 Zilux2 构建产物缺失）')); return;
    }
    token = crypto.randomBytes(10).toString('hex');
    server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const m = u.pathname.match(/^\/live\/([^/]+)\/(state|events)$/);
      if (m && m[1] === token) {
        if (m[2] === 'state') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify(lastFrame || {}));
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store',
          Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': '*',
        });
        res.write(': connected\n\n');
        clients.add(res);
        ensureClockTimer();
        if (lastFrame) {
          try {
            const snap = lastFrame.media && sseClock.initialized
              ? Object.assign({}, lastFrame, { media: Object.assign({}, lastFrame.media, { positionMs: Math.round(currentSsePos(performance.now()) * 10) / 10 }) })
              : lastFrame;
            res.write('data: ' + JSON.stringify(snap) + '\n\n');
          } catch (e) {}
        }
        req.on('close', () => clients.delete(res));
        return;
      }
      if (u.pathname === '/ping') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, clients: clients.size }));
        return;
      }
      handleStatic(req, res, u.pathname);
    });
    server.on('error', (err) => { server = null; reject(err); });
    server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve(port); });
  });
}

function pageUrl() { return 'http://127.0.0.1:' + port + '/live/' + token + '/'; }

function publishFrame(frame) {
  if (!frame || typeof frame !== 'object') return;
  const now = Date.now();
  lastFrame = Object.assign({ version: 2, sentAt: now }, frame, {
    sentAt: now,
    media: frame.media ? smoothMediaForSse(frame.media, now) : frame.media,
  });
  const payload = 'data: ' + JSON.stringify(lastFrame) + '\n\n';
  for (const res of clients) { try { res.write(payload); } catch (e) {} }
}

function register(win) {
  if (win) mainWinRef = win;
  if (registered) return Promise.resolve(pageUrl());
  registered = true;
  ipcMain.on('zilux2-orig:push', (_evt, frame) => publishFrame(frame));
  ipcMain.handle('zilux2-orig:url', async () => {
    try { await ensureServer(); return { ok: true, url: pageUrl(), port }; }
    catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });
  ipcMain.handle('zilux2-orig:stats', () => ({ ok: true, port, clients: clients.size }));
  ipcMain.handle('zilux2-orig:bootstrap-frame', async () => ({ frame: lastFrame, port }));
  ipcMain.handle('zilux2-orig:grab', async (_evt, rect) => {
    const win = mainWinRef && !mainWinRef.isDestroyed() ? mainWinRef : BrowserWindow.getAllWindows().find(w => w.getURL().includes('index.html'));
    if (!win) return null;
    try {
      const r = rect && Number(rect.width) > 2 ? {
        x: Math.max(0, Math.round(Number(rect.x) || 0)),
        y: Math.max(0, Math.round(Number(rect.y) || 0)),
        width: Math.max(2, Math.round(Number(rect.width) || 2)),
        height: Math.max(2, Math.round(Number(rect.height) || 2)),
      } : undefined;
      const img = await win.webContents.capturePage(r);
      return img.toDataURL('image/png');
    } catch (e) { return null; }
  });
  return ensureServer().then(() => pageUrl()).catch((e) => { console.warn('[zilux2-orig]', e.message); return ''; });
}

function dispose() {
  for (const res of clients) { try { res.end(); } catch (e) {} }
  clients.clear();
  if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
  sseClock.initialized = false;
  if (server) { try { server.close(); } catch (e) {} server = null; }
  registered = false;
}

module.exports = {
  register, dispose, ensureServer, pageUrl, publishFrame,
  _clockForTest: { ingestClockTarget, currentSsePos, sseClock },
};
