/* desktop/live-stream.js — 流数据接收网关（HTTP POST / WebSocket / UDP 文本或 JSON） */
'use strict';
const http = require('node:http');
const dgram = require('node:dgram');
const { ipcMain, BrowserWindow } = require('electron');

let httpServer = null, wsServer = null, udpSock = null;
let httpPort = 18877, udpPort = 18878;
let mainWinRef = null;
let stats = { httpCount: 0, wsCount: 0, udpCount: 0, lastText: '', lastAt: 0, lastSource: '', clients: 0, error: '' };

function broadcastToRenderer(payload) {
  stats.lastText = String(payload.text != null ? payload.text : '');
  stats.lastAt = Date.now();
  stats.lastSource = payload.source || 'http';
  try {
    if (mainWinRef && !mainWinRef.isDestroyed()) mainWinRef.webContents.send('live-stream:data', payload);
  } catch (e) {}
}

function parseIncoming(raw, source) {
  let data = raw;
  if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return;
    try { data = JSON.parse(s); } catch (e) { data = { text: s }; }
  }
  if (!data || typeof data !== 'object') data = { text: String(data) };
  let text = data.text;
  if (text == null) text = data.content != null ? data.content : (data.value != null ? data.value : data.message != null ? data.message : data.line);
  if (text != null && typeof text === 'object') text = JSON.stringify(text);
  const out = {
    text: text != null ? String(text) : '',
    fields: data,
    source: source || 'http',
    at: Date.now(),
  };
  stats.httpCount += source === 'http' ? 1 : 0;
  stats.wsCount += source === 'ws' ? 1 : 0;
  stats.udpCount += source === 'udp' ? 1 : 0;
  broadcastToRenderer(out);
}

function startHttpServer(port) {
  const want = port || httpPort;
  if (httpServer && httpPort === want) return Promise.resolve({ ok: true, port: httpPort, already: true });
  if (httpServer) stopServers();
  httpPort = want;
  let WebSocketServer = null;
  try { WebSocketServer = require('ws').WebSocketServer; } catch (e) {}
  return new Promise((resolve) => {
    httpServer = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
      if (req.url === '/live/health' || req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, service: 'jizura-live-stream', clients: stats.clients })); return;
      }
      if (req.url.indexOf('/live') === 0 && (req.method === 'POST' || req.method === 'GET')) {
        if (req.method === 'GET') {
          const u = new URL(req.url, 'http://127.0.0.1');
          const text = u.searchParams.get('text') || u.searchParams.get('t') || '';
          parseIncoming({ text }, 'http');
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true })); return;
        }
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 256 * 1024) req.destroy(); });
        req.on('end', () => {
          parseIncoming(body, 'http');
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true }));
        });
        return;
      }
      res.writeHead(404); res.end('not found');
    });
    if (WebSocketServer) {
      wsServer = new WebSocketServer({ server: httpServer, path: '/ws' });
      wsServer.on('connection', (sock) => {
        stats.clients = wsServer.clients.size;
        sock.on('message', (buf) => parseIncoming(buf.toString('utf8'), 'ws'));
        sock.on('close', () => { stats.clients = wsServer ? wsServer.clients.size : 0; });
        sock.send(JSON.stringify({ type: 'jizura-live-ready' }));
      });
    }
    httpServer.on('error', (err) => { stats.error = String(err && err.message || err); httpServer = null; wsServer = null; resolve({ ok: false, error: stats.error }); });
    httpServer.listen(httpPort, '127.0.0.1', () => resolve({ ok: true, port: httpPort, wsPort: httpPort }));
  });
}

function startUdpServer(port) {
  const want = port || udpPort;
  if (udpSock && udpPort === want) return { ok: true, port: udpPort, already: true };
  if (udpSock) { try { udpSock.close(); } catch (e) {} udpSock = null; }
  udpPort = want;
  try {
    udpSock = dgram.createSocket('udp4');
    udpSock.on('message', (msg) => parseIncoming(msg, 'udp'));
    udpSock.on('error', (e) => { stats.error = String(e && e.message || e); });
    udpSock.bind(udpPort, '127.0.0.1');
    return { ok: true, port: udpPort };
  } catch (e) { udpSock = null; return { ok: false, error: String(e && e.message || e) }; }
}

function stopServers() {
  try { if (wsServer) { for (const c of wsServer.clients) { try { c.terminate(); } catch (e) {} } wsServer.close(); } } catch (e) {}
  try { if (httpServer) httpServer.close(); } catch (e) {}
  try { if (udpSock) udpSock.close(); } catch (e) {}
  httpServer = null; wsServer = null; udpSock = null; stats.clients = 0;
}

function register(win) {
  mainWinRef = win || mainWinRef;
  bindIpcOnce();
}

let bound = false;
function bindIpcOnce() {
  if (bound) return; bound = true;
  ipcMain.handle('live:start', async (_e, cfg) => {
    const hp = Math.max(1024, Math.min(65535, +(cfg && cfg.httpPort) || 18877));
    const up = Math.max(1024, Math.min(65535, +(cfg && cfg.udpPort) || 18878));
    const hr = await startHttpServer(hp);
    const ur = startUdpServer(up);
    return { http: hr, udp: ur, httpPort: hp, udpPort: up };
  });
  ipcMain.handle('live:stop', async () => { stopServers(); return { ok: true }; });
  ipcMain.handle('live:status', async () => ({ stats, running: !!httpServer, httpPort, udpPort }));
}

module.exports = { register, startHttpServer, startUdpServer, stopServers };
