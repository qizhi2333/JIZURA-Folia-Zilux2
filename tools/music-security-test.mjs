#!/usr/bin/env node
/*
 * tools/music-security-test.mjs — 音乐音频下载安全加固离线测试
 *
 * 全离线运行（不访问外网）：
 *   - SSRF / 私网 IP / DNS rebinding / 重定向跳内网拦截（用真实本地 http.createServer 验证拦截时零请求发出）；
 *   - content-length 与流式字节双重大小上限、空响应、非 200、超时、AbortSignal 取消（含流销毁验证）；
 *   - 真实本地 HTTP socket 传输（真实 http.request / IncomingMessage）验证流式下载、超大中断与取消；
 *   - desktop/music.js 的 IPC handler、webContents destroyed、app before-quit、music:cancel 钩子协同取消；
 *   - desktop/preload.js 暴露 cancelAudioDownload 且不破坏原有方法；
 *   - desktop/ 目录源码无无条件 rejectUnauthorized: false。
 */
'use strict';

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const {
  isPrivateOrLocalIp,
  isAllowedAudioUrl,
  resolveSafeTarget,
  fetchAudioSafely,
  DEFAULT_MAX_BYTES,
} = require(path.join(ROOT, 'desktop', 'music', 'download-guard.cjs'));

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('  PASS  ' + name);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log('  FAIL  ' + name + ' :: ' + (e && e.message));
  }
}
function section(t) { console.log('\n== ' + t + ' =='); }

const PUBLIC_IP = '93.184.216.34';
const publicLookup = async () => [{ address: PUBLIC_IP, family: 4 }];

function listenLocal(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

/* 真实 Node http.request socket 传输（把已校验 URL 的端口连到本地临时服务器，用于测试真实 socket 流行为） */
function createLocalSocketTransport(port) {
  return function localTransport(targetUrl, reqOpts) {
    return new Promise((resolve, reject) => {
      const u = new URL(targetUrl);
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: u.pathname + u.search,
        method: reqOpts.method || 'GET',
        headers: reqOpts.headers || {},
      }, (res) => {
        resolve({ statusCode: res.statusCode, headers: res.headers, bodyStream: res, req });
      });
      req.on('error', (err) => reject(err));
      req.end();
    });
  };
}

/* ============================ 1. IP 私网判断 ============================ */
section('1. isPrivateOrLocalIp 与 isAllowedAudioUrl');

await test('IPv4/IPv6/IPv4-mapped/CGNAT/链路本地/ULA 私网地址全部识别', () => {
  const privateIps = [
    '127.0.0.1', '127.255.255.254', '10.1.2.3', '10.0.0.1', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '100.127.255.254',
    '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fe80::abcd%eth0', 'fc00::1', 'fd12:3456:789a::1',
    '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:10.0.0.1', '[::1]', '[::ffff:192.168.1.5]',
  ];
  for (const ip of privateIps) {
    assert.equal(isPrivateOrLocalIp(ip), true, ip + ' 应判为私网/本机');
  }
  const publicIps = [
    '172.32.0.1', '172.15.255.255', '8.8.8.8', '93.184.216.34', '100.63.255.255', '100.128.0.1',
    '2001:4860:4860::8888', '2606:4700:4700::1111', '::ffff:8.8.8.8', 'fe00::1',
  ];
  for (const ip of publicIps) {
    assert.equal(isPrivateOrLocalIp(ip), false, ip + ' 不应判为私网');
  }
});

await test('URL 协议白名单：默认仅 HTTPS；HTTP 需域名后缀白名单；字面量内网 IP 直接拒绝', () => {
  const httpsOk = isAllowedAudioUrl('https://cdn.example.com/a.mp3?x=1');
  assert.equal(httpsOk.ok, true);
  assert.equal(httpsOk.protocol, 'https:');
  assert.equal(httpsOk.hostname, 'cdn.example.com');
  assert.ok(httpsOk.url.startsWith('https://cdn.example.com/'));

  assert.equal(DEFAULT_MAX_BYTES, 80 * 1024 * 1024);
  assert.equal(isAllowedAudioUrl('http://cdn.example.com/a.mp3').ok, false);
  const httpAllowed = isAllowedAudioUrl('http://m801.kugou.com/a.mp3', { allowHttpHosts: ['kugou.com'] });
  assert.equal(httpAllowed.ok, true);
  assert.equal(httpAllowed.protocol, 'http:');
  // 后缀相似但非子域不能放行
  assert.equal(isAllowedAudioUrl('http://evil-kugou.com/a.mp3', { allowHttpHosts: ['kugou.com'] }).ok, false);
  // 即使 HTTPS，字面量内网 IP 也拒绝
  for (const u of ['https://127.0.0.1/a', 'http://127.0.0.1/a', 'https://[::1]/a', 'https://[::ffff:127.0.0.1]/a', 'https://169.254.169.254/latest/meta-data']) {
    assert.equal(isAllowedAudioUrl(u, { allowHttpHosts: ['127.0.0.1'] }).ok, false, u + ' 必须拒绝');
  }
  for (const bad of ['file:///etc/passwd', 'ftp://example.com/a', 'javascript:alert(1)', 'not-a-url', '', 'https://user:pw@cdn.example.com/a']) {
    assert.equal(isAllowedAudioUrl(bad).ok, false, bad + ' 应拒绝');
  }
});

/* ============================ 2. DNS 解析与真实内网拦截 ============================ */
section('2. resolveSafeTarget 与真实本地服务器 SSRF 拦截');

await test('resolveSafeTarget：域名解析任一 IP 命中私网即拒绝（防 DNS rebinding）', async () => {
  const okRes = await resolveSafeTarget('https://cdn.example.test/a', { lookup: publicLookup });
  assert.equal(okRes.ok, true);
  assert.deepEqual(okRes.ips, [PUBLIC_IP]);

  const mixed = await resolveSafeTarget('https://cdn.example.test/a', {
    lookup: async () => ['93.184.216.34', '127.0.0.1'],
  });
  assert.equal(mixed.ok, false);
  assert.equal(mixed.code, 'private-ip');

  const v6Mixed = await resolveSafeTarget('https://cdn.example.test/a', {
    lookup: async () => ['93.184.216.34', '::ffff:127.0.0.1'],
  });
  assert.equal(v6Mixed.ok, false);
  assert.equal(v6Mixed.code, 'private-ip');

  const meta = await resolveSafeTarget('https://metadata.test/a', {
    lookup: async () => ['169.254.169.254'],
  });
  assert.equal(meta.ok, false);

  const dnsErr = await resolveSafeTarget('https://nxdomain.test/a', {
    lookup: async () => { throw new Error('ENOTFOUND'); },
  });
  assert.equal(dnsErr.ok, false);
  assert.equal(dnsErr.code, 'dns-failed');

  // 字面量公网 IP 不依赖 lookup（注入抛错的 lookup 也不会被调用）
  const lit = await resolveSafeTarget('https://8.8.8.8/a', { lookup: async () => { throw new Error('should not lookup'); } });
  assert.equal(lit.ok, true);
});

await test('① 真实请求 http://127.0.0.1:<port>/ok（无白名单无 lookup 绕过）必须被 SSRF 拦截，服务器收到 0 次请求', async () => {
  let hits = 0;
  const srv = await listenLocal((req, res) => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'audio/mpeg' });
    res.end('AUDIO');
  });
  try {
    // 使用默认 transport（不注入任何 transport / lookup）
    const r = await fetchAudioSafely('http://127.0.0.1:' + srv.port + '/ok');
    assert.equal(r.ok, false, '127.0.0.1 下载必须失败');
    assert.equal(hits, 0, '请求绝不能真正到达内网服务器');

    // 即使调用方把 127.0.0.1 加进 allowHttpHosts，私网 IP 拦截依然生效
    const r2 = await fetchAudioSafely('http://127.0.0.1:' + srv.port + '/ok', { allowHttpHosts: ['127.0.0.1'] });
    assert.equal(r2.ok, false);
    assert.equal(hits, 0);

    // localhost 域名解析到 ::1 / 127.0.0.1 也被 DNS 阶段拦截（真实 dns.promises.lookup）
    const r3 = await fetchAudioSafely('http://localhost:' + srv.port + '/ok', { allowHttpHosts: ['localhost'] });
    assert.equal(r3.ok, false);
    assert.equal(hits, 0);

    // IPv6 回环字面量
    const r4 = await fetchAudioSafely('https://[::1]:' + srv.port + '/ok');
    assert.equal(r4.ok, false);

    // 云元数据地址
    const r5 = await fetchAudioSafely('http://169.254.169.254/latest/meta-data/iam/', { allowHttpHosts: ['169.254.169.254'] });
    assert.equal(r5.ok, false);
    assert.equal(r5.code, 'private-ip');
  } finally {
    await srv.close();
  }
  assert.equal(hits, 0);
});

await test('fetchAudioSafely 端到端拦截 10/172.16-31/192.168/169.254/::1/fc00::/fd00:: 字面量与 DNS 解析结果（零请求发出）', async () => {
  let transportCalls = 0;
  const transport = async () => {
    transportCalls += 1;
    return { statusCode: 200, headers: {}, bodyStream: Readable.from(['secret']) };
  };
  const literalUrls = [
    'http://10.1.2.3/a.mp3',
    'https://10.255.255.255/a.mp3',
    'http://172.16.0.1/a.mp3',
    'https://172.31.255.255/a.mp3',
    'http://192.168.0.1/a.mp3',
    'https://192.168.255.254/a.mp3',
    'http://169.254.1.1/a.mp3',
    'https://169.254.169.254/latest/meta-data/',
    'https://[::1]/a.mp3',
    'https://[fc00::1]/a.mp3',
    'https://[fdff:ffff::1]/a.mp3',
    'https://[::ffff:192.168.1.2]/a.mp3',
  ];
  for (const u of literalUrls) {
    const r = await fetchAudioSafely(u, { transport });
    assert.equal(r.ok, false, u + ' 必须拒绝');
    assert.equal(r.code, 'private-ip', u + ' 错误码应为 private-ip，实际 ' + r.code);
  }
  // DNS 解析到上述私网段（域名形式 + http 白名单后缀匹配）也必须全部拒绝且不调用 transport
  const dnsTargets = [
    ['a.internal-music.test', '10.20.30.40'],
    ['b.internal-music.test', '172.20.1.1'],
    ['c.internal-music.test', '192.168.100.2'],
    ['metadata.internal-music.test', '169.254.169.254'],
    ['loop6.internal-music.test', '::1'],
    ['ula6.internal-music.test', 'fd12:3456:789a::99'],
  ];
  for (const [host, ip] of dnsTargets) {
    const r = await fetchAudioSafely('http://' + host + '/a.mp3', {
      allowHttpHosts: ['internal-music.test'],
      lookup: async () => [{ address: ip, family: ip.includes(':') ? 6 : 4 }],
      transport,
    });
    assert.equal(r.ok, false, host + ' (' + ip + ') 必须拒绝');
    assert.equal(r.code, 'private-ip', host + ' 错误码应为 private-ip');
  }
  assert.equal(transportCalls, 0, '所有内网目标都必须在发起 transport 前拦截');
});

/* ============================ 3. 重定向逐跳校验 ============================ */
section('3. 重定向逐跳安全校验');

await test('② 302 跳转 http://169.254.169.254/latest/meta-data：第二跳必须拒绝且不再发出请求', async () => {
  const seen = [];
  const transport = async (url) => {
    seen.push(url);
    return {
      statusCode: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data' },
      bodyStream: Readable.from(['redirecting']),
    };
  };
  const r = await fetchAudioSafely('https://cdn.example.test/a', { lookup: publicLookup, transport });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'private-ip');
  assert.deepEqual(seen, ['https://cdn.example.test/a'], '只发出第一跳请求，第二跳在发起前即被拦截');
});

await test('重定向到 127.0.0.1 / 解析到私网的域名 / 非白名单 http 全部拦截；maxRedirects 生效', async () => {
  // 跳 127.0.0.1
  let calls = 0;
  const r1 = await fetchAudioSafely('https://cdn.example.test/a', {
    lookup: publicLookup,
    transport: async () => {
      calls += 1;
      return { statusCode: 302, headers: { Location: 'https://127.0.0.1/internal' }, bodyStream: Readable.from([]) };
    },
  });
  assert.equal(r1.ok, false);
  assert.equal(calls, 1);

  // 跳域名但 DNS 解析到私网
  const r2 = await fetchAudioSafely('https://cdn.example.test/a', {
    lookup: async (host) => (host === 'internal.test' ? ['10.1.2.3'] : [PUBLIC_IP]),
    transport: async (url) => {
      if (url.includes('internal.test')) return { statusCode: 200, headers: {}, bodyStream: Readable.from(['secret']) };
      return { statusCode: 302, headers: { location: 'https://internal.test/x' }, bodyStream: Readable.from([]) };
    },
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'private-ip');

  // 跳非白名单 http
  const r3 = await fetchAudioSafely('https://cdn.example.test/a', {
    lookup: publicLookup,
    transport: async () => ({ statusCode: 301, headers: { location: 'http://cdn.example.test/plain.mp3' }, bodyStream: Readable.from([]) }),
  });
  assert.equal(r3.ok, false);
  assert.equal(r3.code, 'protocol-not-allowed');

  // 超过 maxRedirects
  const r4 = await fetchAudioSafely('https://cdn.example.test/a', {
    lookup: publicLookup,
    maxRedirects: 3,
    transport: async (url) => {
      const n = Number(new URL(url).pathname.split('/').pop() || '0');
      return { statusCode: 302, headers: { location: '/step/' + (n + 1) }, bodyStream: Readable.from(['x']) };
    },
  });
  // 初始 URL pathname 是 /a -> n 为 NaN 时手动解析
  assert.equal(r4.ok, false);
  assert.equal(r4.code, 'too-many-redirects');
});

await test('相对路径 Location（new URL 解析）可正常跟随到安全公网目标', async () => {
  const urls = [];
  const r = await fetchAudioSafely('https://cdn.example.test/music/song', {
    lookup: publicLookup,
    transport: async (url) => {
      urls.push(url);
      if (urls.length === 1) {
        return { statusCode: 302, headers: { location: '../final/track.mp3' }, bodyStream: Readable.from(['x']) };
      }
      return { statusCode: 200, headers: { 'content-type': 'audio/mpeg' }, bodyStream: Readable.from(['ok-bytes']) };
    },
  });
  assert.equal(r.ok, true);
  assert.equal(urls[1], 'https://cdn.example.test/final/track.mp3');
  assert.equal(r.finalUrl, 'https://cdn.example.test/final/track.mp3');
  assert.equal(r.data.toString(), 'ok-bytes');
});

/* ============================ 4. 正常下载 / 大小上限 / 空 / 非 200 ============================ */
section('4. 正常下载、大小上限、空响应与非 200');

await test('③ transport mock 200 返回正确字节、contentType，并携带正确 UA / Referer / Accept 头', async () => {
  let captured = null;
  const body = Buffer.from('ID3-test-audio-payload-0123456789');
  const r = await fetchAudioSafely('https://stream.kugou.com/file.mp3', {
    lookup: publicLookup,
    maxBytes: 1024 * 1024,
    transport: async (url, reqOpts) => {
      captured = { url, reqOpts };
      return {
        statusCode: 200,
        headers: { 'content-type': 'audio/mpeg', 'content-length': String(body.length) },
        bodyStream: Readable.from([body.subarray(0, 10), body.subarray(10)]),
      };
    },
  });
  assert.equal(r.ok, true);
  assert.ok(Buffer.isBuffer(r.data));
  assert.equal(r.bytes, body.length);
  assert.deepEqual(r.data, body);
  assert.equal(r.contentType, 'audio/mpeg');
  assert.equal(r.finalUrl, 'https://stream.kugou.com/file.mp3');
  assert.equal(captured.reqOpts.headers['User-Agent'].includes('Chrome/'), true);
  assert.equal(captured.reqOpts.headers['Referer'], 'https://www.kugou.com/');
  assert.equal(captured.reqOpts.headers['Accept'], '*/*');
  assert.equal(captured.reqOpts.insecureTls, false, 'insecureTls 默认必须为 false');

  // 即使调用方显式传入 insecureTls: true，download-guard 也强制校验证书（insecureTls 恒为 false）
  const forcedTls = await fetchAudioSafely('https://cdn.example.test/tls-enforce.mp3', {
    lookup: publicLookup,
    insecureTls: true,
    transport: async (url, reqOpts) => {
      assert.equal(reqOpts.insecureTls, false, 'insecureTls:true 也不得关闭 TLS 校验');
      return { statusCode: 200, headers: { 'content-type': 'audio/mpeg' }, bodyStream: Readable.from([Buffer.from('ok')]) };
    },
  });
  assert.equal(forcedTls.ok, true);

  // 显式 opts.referer 覆盖 & qq referer
  const r2 = await fetchAudioSafely('https://sjy6.stream.qqmusic.qq.com/a.m4a', {
    lookup: publicLookup,
    transport: async (url, reqOpts) => {
      assert.equal(reqOpts.headers['Referer'], 'https://y.qq.com/');
      assert.equal(reqOpts.insecureTls, false);
      return { statusCode: 206, headers: { 'Content-Type': 'audio/mp4' }, bodyStream: Readable.from([Buffer.from('ok')]) };
    },
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.contentType, 'audio/mp4');
});

await test('④a content-length 声明超限（100MB > 10MB）：立即拒绝且不读完流（流被销毁）', async () => {
  let pushed = 0;
  let destroyed = false;
  const s = new Readable({
    read() {
      pushed += 1;
      this.push(Buffer.alloc(1024 * 1024, 1));
    },
    destroy(err, cb) { destroyed = true; cb(err); },
  });
  const r = await fetchAudioSafely('https://cdn.example.test/big.mp3', {
    lookup: publicLookup,
    maxBytes: 10 * 1024 * 1024,
    transport: async () => ({
      statusCode: 200,
      headers: { 'content-length': String(100 * 1024 * 1024) },
      bodyStream: s,
    }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'too-large');
  assert.equal(s.destroyed, true);
  assert.equal(destroyed, true);
  assert.equal(pushed, 0, '发现 content-length 超限后不应读取流数据');
});

await test('④b 无 content-length 但流式吐出超过 maxBytes：立即中止报错并销毁流', async () => {
  let chunksRead = 0;
  let destroyed = false;
  const s = new Readable({
    highWaterMark: 1,
    read() {
      if (this._pushed >= 20) { this.push(null); return; }
      this._pushed = (this._pushed || 0) + 1;
      this.push(Buffer.alloc(300, 7));
    },
    destroy(err, cb) { destroyed = true; cb(err); },
  });
  s.on('data', () => { chunksRead += 1; });
  s.removeAllListeners('data');
  const r = await fetchAudioSafely('https://cdn.example.test/stream-no-cl.mp3', {
    lookup: publicLookup,
    maxBytes: 1024, // 1024 字节上限，单块 300 字节，第 4 块必触发
    transport: async () => ({
      statusCode: 200,
      headers: { 'content-type': 'audio/ogg' },
      bodyStream: s,
    }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'too-large');
  assert.equal(s.destroyed, true);
  assert.equal(destroyed, true);
});

await test('空响应（0 字节）返回 empty 错误；非 200/206 返回 HTTP <status> 且不收集大错误响应体', async () => {
  const empty = await fetchAudioSafely('https://cdn.example.test/empty.mp3', {
    lookup: publicLookup,
    transport: async () => ({ statusCode: 200, headers: { 'content-length': '0' }, bodyStream: Readable.from([]) }),
  });
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'empty');

  let resumed = false;
  const errStream = Readable.from([Buffer.alloc(1024 * 1024)]);
  const origResume = errStream.resume.bind(errStream);
  errStream.resume = () => { resumed = true; return origResume(); };
  const nf = await fetchAudioSafely('https://cdn.example.test/missing.mp3', {
    lookup: publicLookup,
    transport: async () => ({ statusCode: 404, headers: { 'content-type': 'text/html' }, bodyStream: errStream }),
  });
  assert.equal(nf.ok, false);
  assert.equal(nf.error, 'HTTP 404');
  assert.equal(resumed, true);
});

/* ============================ 5. 超时与取消 ============================ */
section('5. 超时与取消（流销毁验证）');

await test('⑤a timeoutMs: 50 超时：缓慢/不结束的流在超时后快速返回 timeout 并销毁流', async () => {
  let destroyed = false;
  const s = new Readable({
    read() { /* 永不推送数据，模拟挂起连接 */ },
    destroy(err, cb) { destroyed = true; cb(err); },
  });
  const t0 = Date.now();
  const r = await fetchAudioSafely('https://cdn.example.test/hang.mp3', {
    lookup: publicLookup,
    timeoutMs: 50,
    transport: async () => ({ statusCode: 200, headers: { 'content-type': 'audio/mpeg' }, bodyStream: s }),
  });
  const elapsed = Date.now() - t0;
  assert.equal(r.ok, false);
  assert.equal(r.code, 'timeout');
  assert.ok(elapsed < 600, '超时应及时返回，实际耗时 ' + elapsed + 'ms');
  assert.equal(s.destroyed, true);
  assert.equal(destroyed, true);
});

await test('⑤b 外部 AbortSignal.abort()：取消返回 {ok:false, code:"cancelled", error:"已取消"} 并销毁流', async () => {
  let destroyed = false;
  const s = new Readable({
    read() {},
    destroy(err, cb) { destroyed = true; cb(err); },
  });
  const ac = new AbortController();
  const t0 = Date.now();
  const p = fetchAudioSafely('https://cdn.example.test/slow.mp3', {
    lookup: publicLookup,
    signal: ac.signal,
    timeoutMs: 10000,
    transport: async () => ({ statusCode: 200, headers: { 'content-type': 'audio/mpeg' }, bodyStream: s }),
  });
  setTimeout(() => ac.abort(), 25);
  const r = await p;
  const elapsed = Date.now() - t0;
  assert.equal(r.ok, false);
  assert.equal(r.code, 'cancelled');
  assert.equal(r.error, '已取消');
  assert.ok(elapsed < 400, '取消应立即返回，实际耗时 ' + elapsed + 'ms');
  assert.equal(s.destroyed, true);
  assert.equal(destroyed, true);

  // 已预先 aborted 的 signal：不发请求直接返回 cancelled
  let called = false;
  const ac2 = new AbortController();
  ac2.abort();
  const r2 = await fetchAudioSafely('https://cdn.example.test/pre.mp3', {
    signal: ac2.signal,
    transport: async () => { called = true; return null; },
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'cancelled');
  assert.equal(called, false);
});

/* ============================ 6. 真实本地 HTTP socket 传输 ============================ */
section('6. 真实本地 HTTP socket 下载（真实 http.request + IncomingMessage）');

await test('真实 socket 流式下载成功 + 重定向跳内网在本地服务器侧拦截 + 超大响应断流', async () => {
  let internalHits = 0;
  let streamChunksSent = 0;
  let abortedByClient = false;
  const audioPayload = Buffer.alloc(64 * 1024, 0x5a);
  const srv = await listenLocal((req, res) => {
    if (req.url === '/song.mp3') {
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': String(audioPayload.length) });
      res.write(audioPayload.subarray(0, 1000));
      setTimeout(() => res.end(audioPayload.subarray(1000)), 15);
      return;
    }
    if (req.url === '/redirect-internal') {
      res.writeHead(302, { location: 'http://127.0.0.1:' + srv.port + '/internal-secret' });
      res.end();
      return;
    }
    if (req.url === '/internal-secret') {
      internalHits += 1;
      res.writeHead(200);
      res.end('SECRET');
      return;
    }
    if (req.url === '/huge-stream') {
      res.writeHead(200, { 'content-type': 'audio/mpeg' }); // 不声明 content-length
      req.on('close', () => { abortedByClient = true; });
      const timer = setInterval(() => {
        if (res.destroyed || res.writableEnded) { clearInterval(timer); return; }
        streamChunksSent += 1;
        res.write(Buffer.alloc(256 * 1024, 1));
      }, 5);
      res.on('close', () => clearInterval(timer));
      return;
    }
    res.writeHead(404); res.end();
  });
  const transport = createLocalSocketTransport(srv.port);
  try {
    // 1. 正常流式下载
    const r1 = await fetchAudioSafely('https://cdn.example.test/song.mp3', {
      lookup: publicLookup, transport, maxBytes: 1024 * 1024,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.bytes, audioPayload.length);
    assert.equal(r1.contentType, 'audio/mpeg');
    assert.deepEqual(r1.data, audioPayload);

    // 2. 本地服务器返回 302 跳到 127.0.0.1：下一跳被 SSRF 拦截（且 transport 因为拦截不会连内网）
    let innerRequestedUrl = '';
    const guardTransport = async (targetUrl, reqOpts) => {
      innerRequestedUrl = targetUrl;
      // 第一跳真实打本地服务器 /redirect-internal；若代码未拦截第二跳，它会尝试连接 127.0.0.1
      if (new URL(targetUrl).pathname === '/redirect-internal') {
        return transport(targetUrl, reqOpts);
      }
      throw new Error('不应发出跳往内网的请求: ' + targetUrl);
    };
    const r2 = await fetchAudioSafely('https://cdn.example.test/redirect-internal', {
      lookup: publicLookup, transport: guardTransport,
    });
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'private-ip');
    assert.equal(internalHits, 0);
    assert.ok(innerRequestedUrl.includes('127.0.0.1') || innerRequestedUrl.includes('redirect-internal'));

    // 3. 真实流式超大响应（无 content-length，真实 socket 推送，客户端中止并关闭 socket）
    const r3 = await fetchAudioSafely('https://cdn.example.test/huge-stream', {
      lookup: publicLookup, transport, maxBytes: 300 * 1024, timeoutMs: 5000,
    });
    assert.equal(r3.ok, false);
    assert.equal(r3.code, 'too-large');
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(abortedByClient, '超过 maxBytes 后客户端应立即断开真实 socket');
    assert.ok(streamChunksSent < 30, '客户端中断后服务端停止写入（实际推送次数 ' + streamChunksSent + '）');
  } finally {
    await srv.close();
  }
});

/* ============================ 7. desktop/music.js 集成与取消协同 ============================ */
section('7. desktop/music.js IPC / 取消协同 / preload / rejectUnauthorized 扫描');

await test('music.js IPC handler：SSRF 拦截、Uint8Array 成功返回、独立取消通道、destroyed/before-quit/music:cancel 协同中止', async () => {
  const handlers = {};
  const listeners = {};
  const appListeners = {};
  const wcListeners = {};
  const fakeIpcMain = {
    handle(ch, fn) {
      if (handlers[ch]) throw new Error('Attempted to register a second handler for ' + ch);
      handlers[ch] = fn;
    },
    removeHandler(ch) { delete handlers[ch]; },
    on(ch, fn) { (listeners[ch] || (listeners[ch] = [])).push(fn); },
  };
  const fakeApp = {
    getPath(name) { if (name === 'userData') return require('node:os').tmpdir(); if (name === 'temp') return require('node:os').tmpdir(); throw new Error('unexpected ' + name); },
    on(ch, fn) { (appListeners[ch] || (appListeners[ch] = [])).push(fn); },
  };
  const fakeSafeStorage = {
    isEncryptionAvailable: () => false,
    encryptString: (s) => Buffer.from(String(s)),
    decryptString: (b) => b.toString('utf8'),
  };

  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: fakeApp, ipcMain: fakeIpcMain, safeStorage: fakeSafeStorage, net: {} };
    return origLoad.apply(this, arguments);
  };
  let musicMod;
  let kugouSvc;
  try {
    const musicPath = path.join(ROOT, 'desktop', 'music.js');
    delete require.cache[require.resolve(musicPath)];
    musicMod = require(musicPath);
  } finally {
    Module._load = origLoad;
  }
  musicMod.register();
  assert.equal(typeof handlers['music:fetch-audio'], 'function');
  assert.equal(typeof handlers['music:cancel'], 'function');
  // music:cancel 只注册一次，audio 取消用 on 通道
  assert.equal(typeof handlers['music:cancel-audio-download'], 'undefined');
  assert.equal((listeners['music:cancel-audio-download'] || []).length, 1);

  // 真实 HTTP 服务器验证 IPC 入口拦截 127.0.0.1
  let hits = 0;
  const srv = await listenLocal((req, res) => { hits += 1; res.writeHead(200); res.end('X'); });
  try {
    const ssrf = await handlers['music:fetch-audio']({ sender: { id: 10 } }, { url: 'http://127.0.0.1:' + srv.port + '/x', provider: 'netease' });
    assert.equal(ssrf.ok, false);
    assert.ok(typeof ssrf.error === 'string' && ssrf.error.length > 0);
    assert.equal(hits, 0);
  } finally {
    await srv.close();
  }

  // createFetchAudioHandler 注入 transport 测成功返回 Uint8Array + contentType
  const slowStreams = new Set();
  const handler = musicMod.createFetchAudioHandler({
    lookup: publicLookup,
    transport: async (url) => {
      if (url.includes('/ok')) {
        return { statusCode: 200, headers: { 'content-type': 'audio/mpeg', 'content-length': '4' }, bodyStream: Readable.from([Buffer.from('test')]) };
      }
      const s = new Readable({ read() {} });
      slowStreams.add(s);
      return { statusCode: 200, headers: { 'content-type': 'audio/mpeg' }, bodyStream: s };
    },
  });
  const okRes = await handler({ sender: { id: 1 } }, { url: 'https://cdn.example.test/ok.mp3' });
  assert.equal(okRes.ok, true);
  assert.ok(okRes.data instanceof Uint8Array);
  assert.equal(Buffer.from(okRes.data).toString(), 'test');
  assert.equal(okRes.contentType, 'audio/mpeg');

  // a) 通过 music:cancel-audio-download 通道取消
  const p1 = handler({ sender: { id: 42 } }, { url: 'https://cdn.example.test/slow1' });
  await new Promise((r) => setTimeout(r, 20));
  for (const fn of listeners['music:cancel-audio-download']) fn({ sender: { id: 42 } });
  const c1 = await p1;
  assert.equal(c1.ok, false);
  assert.equal(c1.code, 'cancelled');
  assert.equal(musicMod._activeDownloads.size, 0, '取消后 activeDownloads 应清空');

  const slowViaHandler = musicMod.createFetchAudioHandler({
    lookup: publicLookup,
    timeoutMs: 10000,
    transport: async () => {
      const s = new Readable({ read() {} });
      slowStreams.add(s);
      return { statusCode: 200, headers: { 'content-type': 'audio/mpeg' }, bodyStream: s };
    },
  });

  // b) 通过已有 music:cancel（loginCancel）联动中止音频下载（走 registerIpc 的 hooks.onCancel）
  const { registerIpc } = require(path.join(ROOT, 'desktop', 'music', 'index.cjs'));
  const regHandlers = {};
  registerIpc({
    status: () => ({ ok: true }), loginStart: async () => ({}), loginPoll: async () => ({}),
    loginCancel: async () => ({ ok: true }), logout: async () => ({}), search: async () => ({}),
    lyrics: async () => ({}), audio: async () => ({}),
  }, { handle: (ch, fn) => { regHandlers[ch] = fn; } }, console, {
    onCancel: (_p, evt) => { if (evt && evt.sender) musicMod.cancelDownloadsForSender(evt.sender); },
  });
  const fakeCancelSender = { id: 77 };
  const pCancelViaMusic = slowViaHandler({ sender: fakeCancelSender }, { url: 'https://cdn.example.test/slow2' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(musicMod._activeDownloads.has('77'), true);
  const mcRes = await regHandlers['music:cancel']({ sender: fakeCancelSender }, { provider: 'netease' });
  assert.equal(mcRes.ok, true);
  const rCancelViaMusic = await pCancelViaMusic;
  assert.equal(rCancelViaMusic.code, 'cancelled');
  assert.equal(musicMod._activeDownloads.has('77'), false);

  // c) webContents destroyed 中止
  const fakeSender = {
    id: 99,
    on(ev, cb) { wcListeners['wc:' + ev] = cb; },
  };
  const pDestroy = slowViaHandler({ sender: fakeSender }, { url: 'https://cdn.example.test/slow-destroy' });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(musicMod._activeDownloads.has('99'));
  wcListeners['wc:destroyed'](); // 触发 webContents destroyed
  const rDestroy = await pDestroy;
  assert.equal(rDestroy.code, 'cancelled');
  assert.equal(musicMod._activeDownloads.has('99'), false);

  // before-quit 中止所有
  const pQuit = slowViaHandler({ sender: { id: 100 } }, { url: 'https://cdn.example.test/slow-quit' });
  await new Promise((r) => setTimeout(r, 20));
  for (const fn of (appListeners['before-quit'] || [])) fn();
  const rQuit = await pQuit;
  assert.equal(rQuit.code, 'cancelled');

  for (const s of slowStreams) { try { s.destroy(); } catch (e) {} }
});

await test('preload.js 暴露 music.cancelAudioDownload（send music:cancel-audio-download）且不破坏原有 music 方法', async () => {
  const sent = [];
  const invoked = [];
  let exposed = null;
  const fakeElectron = {
    contextBridge: { exposeInMainWorld(name, api) { if (name === 'jzNative') exposed = api; } },
    ipcRenderer: {
      send(ch, payload) { sent.push({ ch, payload }); },
      invoke(ch, payload) { invoked.push({ ch, payload }); return Promise.resolve({ ok: true }); },
      on() {}, removeListener() {},
    },
    webUtils: { getPathForFile: () => '' },
  };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return origLoad.apply(this, arguments);
  };
  try {
    const pPath = path.join(ROOT, 'desktop', 'preload.js');
    delete require.cache[require.resolve(pPath)];
    require(pPath);
  } finally {
    Module._load = origLoad;
  }
  assert.ok(exposed && exposed.music, 'jzNative.music 必须暴露');
  assert.equal(typeof exposed.music.cancelAudioDownload, 'function');
  exposed.music.cancelAudioDownload();
  assert.deepEqual(sent, [{ ch: 'music:cancel-audio-download', payload: undefined }]);
  await exposed.music.cancel({ provider: 'netease' });
  assert.equal(invoked[0].ch, 'music:cancel');
  assert.deepEqual(invoked[0].payload, { provider: 'netease' });
  exposed.music.fetchAudio({ url: 'https://x.test/a.mp3' });
  assert.equal(invoked[1].ch, 'music:fetch-audio');
  for (const key of ['status', 'loginStart', 'loginPoll', 'logout', 'search', 'lyrics', 'audio', 'cancel', 'cancelAudioDownload', 'fetchAudio']) {
    assert.equal(typeof exposed.music[key], 'function', '缺少 music.' + key);
  }
});

await test('desktop/ 下不存在 rejectUnauthorized: false 或未校验证书的 net.fetch 回退', () => {
  const files = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(js|cjs|mjs)$/.test(ent.name)) files.push(full);
    }
  }
  walk(path.join(ROOT, 'desktop'));
  const offenders = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const lines = src.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/rejectUnauthorized\s*:\s*false/.test(line)) {
        offenders.push(path.relative(ROOT, f).replace(/\\/g, '/') + ':' + (idx + 1) + ': ' + line.trim());
      }
    });
  }
  assert.deepEqual(offenders, [], '发现关闭 TLS 证书校验的代码');

  // music 相关文件不得使用忽略证书错误的 net.fetch 配置或自签忽略代理回退
  for (const rel of ['desktop/music.js', 'desktop/music/download-guard.cjs', 'desktop/music/index.cjs', 'desktop/music/kugou.cjs']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/rejectUnauthorized\s*:\s*false/.test(src), false, rel + ' 不允许 rejectUnauthorized:false');
    assert.equal(/NODE_TLS_REJECT_UNAUTHORIZED/.test(src), false, rel + ' 不允许修改 NODE_TLS_REJECT_UNAUTHORIZED');
  }
});

console.log('\n== 摘要 ==');
const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
console.log('PASS ' + pass + ' / ' + results.length + (fail ? '  FAIL ' + fail : ''));
if (fail) {
  for (const r of results.filter((x) => !x.ok)) console.log('FAILED: ' + r.name + '\n' + (r.error && (r.error.stack || r.error.message)));
  process.exit(1);
}
process.exit(0);
