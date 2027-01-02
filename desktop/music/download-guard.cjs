'use strict';
/*
 * desktop/music/download-guard.cjs — 音频下载安全护栏（纯 Node，不依赖 electron）
 *
 * 职责：
 *   1. 私网/回环/链路本地/CGNAT/ULA/IPv4-mapped IPv6 地址识别；
 *   2. URL 协议白名单（默认仅 https，http 需显式域名后缀白名单）与字面量 IP 拦截；
 *   3. DNS 全量解析校验（任一 IP 命中私网即拒绝，防 DNS rebinding），底层连接固定到已校验 IP；
 *   4. 逐跳手动跟随重定向（每一跳重新做 URL/DNS 校验），默认强制 TLS 证书校验；
 *   5. content-length 与流式字节双重大小上限、整体超时、AbortSignal 取消；
 *   6. 所有结果统一返回 { ok: true, ... } 或 { ok: false, code, error }，不向调用方抛未捕获异常。
 */

const dns = require('node:dns');
const net = require('node:net');
const httpLib = require('node:http');
const httpsLib = require('node:https');

const DEFAULT_MAX_BYTES = 80 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

function hostMatchesSuffix(hostname, suffix) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  const s = String(suffix || '').toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!h || !s) return false;
  return h === s || h.endsWith('.' + s);
}

function hostInSuffixList(hostname, list) {
  if (!Array.isArray(list) || !list.length) return false;
  for (const item of list) {
    if (typeof item === 'string' && hostMatchesSuffix(hostname, item)) return true;
  }
  return false;
}

function ipv4ToBytes(text) {
  const parts = String(text || '').split('.');
  if (parts.length !== 4) return null;
  const out = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    out.push(n);
  }
  return out;
}

function parseIpv6ToBytes(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zoneIdx = s.indexOf('%');
  if (zoneIdx >= 0) s = s.slice(0, zoneIdx);
  if (!s || s.indexOf(':::') !== -1) return null;

  if (s.indexOf('.') !== -1) {
    const lastColon = s.lastIndexOf(':');
    if (lastColon < 0) return null;
    const v4 = ipv4ToBytes(s.slice(lastColon + 1));
    if (!v4) return null;
    const hex1 = ((v4[0] << 8) | v4[1]).toString(16).padStart(4, '0');
    const hex2 = ((v4[2] << 8) | v4[3]).toString(16).padStart(4, '0');
    s = s.slice(0, lastColon + 1) + hex1 + ':' + hex2;
  }

  const dc = s.indexOf('::');
  let groups;
  if (dc !== -1) {
    if (s.indexOf('::', dc + 2) !== -1) return null;
    const leftText = s.slice(0, dc);
    const rightText = s.slice(dc + 2);
    const left = leftText ? leftText.split(':') : [];
    const right = rightText ? rightText.split(':') : [];
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = left.concat(new Array(missing).fill('0'), right);
  } else {
    groups = s.split(':');
    if (groups.length !== 8) return null;
  }
  if (groups.length !== 8) return null;
  const bytes = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = parseInt(g, 16);
    bytes.push((n >> 8) & 0xff, n & 0xff);
  }
  return bytes;
}

function isPrivateOrLocalIp(ip) {
  if (typeof ip !== 'string') return false;
  let s = ip.trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zoneIdx = s.indexOf('%');
  if (zoneIdx >= 0) s = s.slice(0, zoneIdx);
  if (!s) return false;

  if (net.isIPv4(s)) {
    const b = ipv4ToBytes(s);
    if (!b) return true;
    const a = b[0], c = b[1];
    if (a === 0) return true; // 0.0.0.0/8（含 0.0.0.0 本网络）
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 172 && c >= 16 && c <= 31) return true; // 172.16.0.0/12
    if (a === 192 && c === 168) return true; // 192.168.0.0/16
    if (a === 169 && c === 254) return true; // 169.254.0.0/16 link-local / 云元数据
    if (a === 100 && c >= 64 && c <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // 组播/保留段（非单播公网地址）
    return false;
  }

  if (net.isIPv6(s)) {
    const b = parseIpv6ToBytes(s);
    if (!b) return true;
    // ::（未指定地址）
    if (b.every((x) => x === 0)) return true;
    // ::1（回环）
    if (b.slice(0, 15).every((x) => x === 0) && b[15] === 1) return true;
    // IPv4-mapped ::ffff:a.b.c.d
    if (b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) {
      return isPrivateOrLocalIp(b[12] + '.' + b[13] + '.' + b[14] + '.' + b[15]);
    }
    // IPv4-compatible ::a.b.c.d（非 :: / ::1，历史兼容写法也一并按内嵌 IPv4 判）
    if (b.slice(0, 12).every((x) => x === 0) && !(b[12] === 0 && b[13] === 0 && b[14] === 0)) {
      return isPrivateOrLocalIp(b[12] + '.' + b[13] + '.' + b[14] + '.' + b[15]);
    }
    // fe80::/10 链路本地
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;
    // fc00::/7 ULA
    if ((b[0] & 0xfe) === 0xfc) return true;
    // ff00::/8 组播
    if (b[0] === 0xff) return true;
    return false;
  }
  return false;
}

function stripBrackets(host) {
  const s = String(host || '');
  return s.startsWith('[') && s.endsWith(']') ? s.slice(1, -1) : s;
}

function isAllowedAudioUrl(urlString, opts) {
  const options = opts || {};
  if (typeof urlString !== 'string' || !urlString.trim()) {
    return { ok: false, code: 'invalid-url', error: '无效的音频地址' };
  }
  let u;
  try {
    u = new URL(urlString.trim());
  } catch (e) {
    return { ok: false, code: 'invalid-url', error: '无效的音频地址' };
  }
  if (u.username || u.password) {
    return { ok: false, code: 'invalid-url', error: '音频地址不允许携带凭据信息' };
  }
  const hostname = stripBrackets(u.hostname).toLowerCase().replace(/\.$/, '');
  if (!hostname || /\s/.test(hostname)) {
    return { ok: false, code: 'invalid-url', error: '无效的音频域名' };
  }
  if (net.isIP(hostname) !== 0 && isPrivateOrLocalIp(hostname)) {
    return { ok: false, code: 'private-ip', error: '目标为内网或本机地址，已拒绝访问' };
  }
  const protocol = u.protocol;
  if (protocol === 'http:') {
    const allowedHttp = hostInSuffixList(u.hostname, options.allowHttpHosts);
    if (!allowedHttp) {
      return { ok: false, code: 'protocol-not-allowed', error: '仅允许 HTTPS 音频地址（HTTP 仅限白名单 CDN）' };
    }
  } else if (protocol !== 'https:') {
    return { ok: false, code: 'protocol-not-allowed', error: '不支持的音频地址协议' };
  }
  return { ok: true, url: u.toString(), hostname, protocol };
}

function normalizeLookupResults(raw) {
  let list = raw;
  if (!Array.isArray(list)) list = list == null ? [] : [list];
  const ips = [];
  for (const item of list) {
    const addr = typeof item === 'string' ? item : item && typeof item.address === 'string' ? item.address : '';
    if (addr) ips.push(addr.trim());
  }
  return ips;
}

async function resolveSafeTarget(urlString, opts) {
  const options = opts || {};
  const check = isAllowedAudioUrl(urlString, options);
  if (!check.ok) return { ok: false, code: check.code, error: check.error };

  const literalFamily = net.isIP(check.hostname);
  if (literalFamily !== 0) {
    // 字面量 IP 在 isAllowedAudioUrl 中已做私网判断，无需 DNS
    return { ok: true, url: check.url, hostname: check.hostname, protocol: check.protocol, ips: [check.hostname] };
  }

  const lookupFn = typeof options.lookup === 'function'
    ? options.lookup
    : function defaultLookup(host) { return dns.promises.lookup(host, { all: true, verbatim: true }); };

  let raw;
  try {
    raw = await lookupFn(check.hostname, { all: true, verbatim: true });
  } catch (e) {
    return { ok: false, code: 'dns-failed', error: '音频域名解析失败' };
  }
  const ips = normalizeLookupResults(raw);
  if (!ips.length) {
    return { ok: false, code: 'dns-failed', error: '音频域名解析结果为空' };
  }
  for (const ip of ips) {
    if (!net.isIP(ip) || isPrivateOrLocalIp(ip)) {
      return { ok: false, code: 'private-ip', error: '音频域名解析到内网/本机地址，已拒绝访问' };
    }
  }
  return { ok: true, url: check.url, hostname: check.hostname, protocol: check.protocol, ips };
}

function pickRefererForHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (hostMatchesSuffix(h, 'kugou.com') || hostMatchesSuffix(h, 'kugou.net')) return 'https://www.kugou.com/';
  if (hostMatchesSuffix(h, 'qq.com') || hostMatchesSuffix(h, 'gtimg.cn')) return 'https://y.qq.com/';
  if (hostMatchesSuffix(h, 'douyin.com') || hostMatchesSuffix(h, 'douyinvod.com')) return 'https://www.douyin.com/';
  return 'https://music.163.com/';
}

function getHeader(headers, name) {
  if (!headers) return undefined;
  const lower = String(name).toLowerCase();
  if (typeof headers.get === 'function') {
    const v = headers.get(lower);
    return v == null ? undefined : v;
  }
  if (Object.prototype.hasOwnProperty.call(headers, lower)) return headers[lower];
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) return headers[k];
  }
  return undefined;
}

/* 让底层 socket 只连接已校验通过的 IP，消除 resolveSafeTarget 与 connect 之间的二次 DNS 解析窗口 */
function createPinnedLookup(ips) {
  const list = (Array.isArray(ips) ? ips : [])
    .filter((ip) => net.isIP(ip) !== 0)
    .map((ip) => ({ address: ip, family: net.isIP(ip) }));
  if (!list.length) return undefined;
  return function pinnedLookup(_hostname, options, callback) {
    let opts = options || {};
    let cb = callback;
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    let fam = Number(opts.family) || 0;
    if (opts.family === 'IPv4') fam = 4;
    if (opts.family === 'IPv6') fam = 6;
    const matched = fam ? list.filter((x) => x.family === fam) : list;
    const pool = matched.length ? matched : list;
    if (opts.all) {
      process.nextTick(() => cb(null, pool.slice()));
    } else {
      process.nextTick(() => cb(null, pool[0].address, pool[0].family));
    }
  };
}

function defaultTransport(targetUrl, reqOpts) {
  return new Promise(function (resolve, reject) {
    let u;
    try { u = new URL(targetUrl); } catch (e) { reject(new Error('无效地址')); return; }
    const mod = u.protocol === 'http:' ? httpLib : httpsLib;
    const cleanHost = stripBrackets(u.hostname);
    const options = {
      method: reqOpts.method || 'GET',
      headers: reqOpts.headers || {},
      // 默认强制校验 TLS 证书；仅在显式 insecureTls === true 时关闭
      rejectUnauthorized: reqOpts.insecureTls === true ? false : true,
    };
    if (net.isIP(cleanHost) === 0) {
      const pinned = createPinnedLookup(reqOpts.ips);
      if (pinned) options.lookup = pinned;
    }
    let responded = false;
    let req;
    try {
      req = mod.request(u, options, function (res) {
        if (responded) { try { res.destroy(); } catch (e) {} return; }
        responded = true;
        resolve({
          statusCode: Number(res.statusCode) || 0,
          headers: res.headers || {},
          bodyStream: res,
          req: req,
        });
      });
    } catch (e) {
      responded = true;
      reject(e);
      return;
    }
    req.on('error', function (err) {
      if (responded) return;
      responded = true;
      reject(err || new Error('网络请求失败'));
    });
    req.end();
  });
}

function destroyQuietly(obj, err) {
  if (!obj) return;
  try {
    if (err && typeof obj.listenerCount === 'function' && obj.listenerCount('error') > 0) {
      obj.destroy(err);
    } else if (typeof obj.destroy === 'function') {
      obj.destroy();
    } else if (typeof obj.cancel === 'function') {
      obj.cancel();
    }
  } catch (e) { /* ignore */ }
}

function drainStream(stream) {
  if (!stream) return;
  try {
    if (typeof stream.on === 'function') stream.on('error', function () {});
    if (typeof stream.resume === 'function') stream.resume();
    else if (typeof stream.destroy === 'function') stream.destroy();
  } catch (e) {
    destroyQuietly(stream);
  }
}

function normalizeTransportResponse(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const bodyStream = raw.bodyStream || raw.stream || raw.body || null;
  return {
    statusCode: Number(raw.statusCode != null ? raw.statusCode : raw.status) || 0,
    headers: raw.headers || {},
    bodyStream,
    req: raw.req || null,
  };
}

async function fetchAudioSafely(urlString, opts) {
  const options = opts || {};
  const maxBytes = Number.isFinite(Number(options.maxBytes)) && Number(options.maxBytes) > 0
    ? Number(options.maxBytes) : DEFAULT_MAX_BYTES;
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const maxRedirects = Number.isInteger(Number(options.maxRedirects)) && Number(options.maxRedirects) >= 0
    ? Number(options.maxRedirects) : DEFAULT_MAX_REDIRECTS;
  const userAgent = typeof options.userAgent === 'string' && options.userAgent ? options.userAgent : DEFAULT_USER_AGENT;
  const insecureTls = options.insecureTls === true; // 绝不默认开启
  const externalSignal = options.signal || null;
  const transport = typeof options.transport === 'function' ? options.transport : defaultTransport;
  const allowHttpHosts = Array.isArray(options.allowHttpHosts) ? options.allowHttpHosts : undefined;

  function cancelledResult() { return { ok: false, code: 'cancelled', error: '已取消' }; }
  if (externalSignal && externalSignal.aborted) return cancelledResult();

  let currentUrl = urlString;
  for (let redirects = 0; ; ) {
    if (externalSignal && externalSignal.aborted) return cancelledResult();

    let target;
    try {
      target = await resolveSafeTarget(currentUrl, { lookup: options.lookup, allowHttpHosts });
    } catch (e) {
      return { ok: false, code: 'guard-error', error: (e && e.message) || String(e) };
    }
    if (externalSignal && externalSignal.aborted) return cancelledResult();
    if (!target.ok) return { ok: false, code: target.code || 'blocked', error: target.error || '目标地址不安全' };

    const referer = typeof options.referer === 'string' && options.referer
      ? options.referer : pickRefererForHost(target.hostname);
    const reqOpts = {
      method: 'GET',
      headers: {
        'User-Agent': userAgent,
        'Referer': referer,
        'Accept': '*/*',
      },
      timeoutMs,
      maxBytes,
      insecureTls,
      ips: target.ips,
      hostname: target.hostname,
      protocol: target.protocol,
    };

    // 单跳执行：把 transport 请求阶段与响应流读取阶段放在同一个超时/取消生命周期内
    const hopOutcome = await new Promise(function (resolve) {
      let finished = false;
      let timer = null;
      let activeStream = null;
      let activeReq = null;
      let transportSettled = false;

      function cleanupListeners(stream) {
        if (!stream || typeof stream.removeListener !== 'function') return;
        stream.removeListener('data', onData);
        stream.removeListener('end', onEnd);
        stream.removeListener('error', onError);
        stream.removeListener('close', onClose);
      }

      function settle(result, destroyStreamToo) {
        if (finished) return;
        finished = true;
        if (timer) { clearTimeout(timer); timer = null; }
        if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
          externalSignal.removeEventListener('abort', onAbort);
        }
        cleanupListeners(activeStream);
        if (destroyStreamToo) {
          destroyQuietly(activeStream);
          destroyQuietly(activeReq, result && result.code === 'timeout' ? new Error('下载超时') : undefined);
        }
        resolve(result);
      }

      function onAbort() {
        settle(cancelledResult(), true);
      }

      function onData(chunk) {
        if (finished) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buf.length;
        if (bytes > maxBytes) {
          settle({ ok: false, code: 'too-large', error: '音频大小超过上限（' + maxBytes + ' 字节）' }, true);
          return;
        }
        chunks.push(buf);
      }

      function onEnd() {
        if (finished) return;
        if (!bytes) {
          settle({ ok: false, code: 'empty', error: '音频内容为空' }, true);
          return;
        }
        settle({ ok: true, data: Buffer.concat(chunks, bytes), contentType: contentType, bytes: bytes, finalUrl: target.url }, false);
      }

      function onError(err) {
        if (finished) return;
        if (externalSignal && externalSignal.aborted) { settle(cancelledResult(), true); return; }
        settle({ ok: false, code: 'network-error', error: (err && err.message) || String(err || '下载失败') }, true);
      }

      function onClose() {
        // IncomingMessage 正常读完会先触发 end 再触发 close；未触发 end 就 close 视为提前中断
        if (finished) return;
        if (streamEnded) { onEnd(); return; }
        if (externalSignal && externalSignal.aborted) { settle(cancelledResult(), true); return; }
        settle({ ok: false, code: 'network-error', error: '连接提前关闭，音频未下载完整' }, true);
      }

      const chunks = [];
      let bytes = 0;
      let contentType = '';
      let streamEnded = false;

      timer = setTimeout(function () {
        if (finished) return;
        settle({ ok: false, code: 'timeout', error: '下载超时' }, true);
      }, timeoutMs);

      if (externalSignal) {
        if (typeof externalSignal.addEventListener === 'function') {
          externalSignal.addEventListener('abort', onAbort, { once: true });
        }
        if (externalSignal.aborted) { onAbort(); return; }
      }

      let transportPromise;
      try {
        transportPromise = Promise.resolve(transport(target.url, reqOpts));
      } catch (e) {
        transportPromise = Promise.reject(e);
      }

      transportPromise.then(function (rawResp) {
        const resp = normalizeTransportResponse(rawResp);
        if (finished) {
          // 超时/取消之后才返回的迟到响应：立即销毁，避免泄漏 socket
          if (resp && resp.bodyStream) destroyQuietly(resp.bodyStream);
          if (resp && resp.req) destroyQuietly(resp.req);
          return;
        }
        if (!resp || !resp.bodyStream) {
          settle({ ok: false, code: 'bad-response', error: '下载响应无效' }, true);
          return;
        }
        transportSettled = true;
        activeStream = resp.bodyStream;
        activeReq = resp.req;
        const status = resp.statusCode;
        const location = getHeader(resp.headers, 'location');

        if (status >= 300 && status < 400 && location) {
          settle({ __redirect: String(location), __from: target.url }, false);
          drainStream(activeStream);
          return;
        }

        if (status !== 200 && status !== 206) {
          const codeStatus = status;
          settle({ ok: false, code: 'http-error', error: 'HTTP ' + codeStatus }, false);
          drainStream(activeStream);
          return;
        }

        contentType = String(getHeader(resp.headers, 'content-type') || '');
        const clRaw = getHeader(resp.headers, 'content-length');
        if (clRaw != null && String(clRaw).trim() !== '') {
          const cl = Number(String(clRaw).trim());
          if (Number.isFinite(cl) && cl > maxBytes) {
            settle({ ok: false, code: 'too-large', error: '音频大小超过上限（' + maxBytes + ' 字节）' }, true);
            return;
          }
        }

        if (typeof activeStream.on !== 'function') {
          settle({ ok: false, code: 'bad-response', error: '音频响应流不可读' }, true);
          return;
        }
        if (externalSignal && externalSignal.aborted) { onAbort(); return; }
        activeStream.on('error', onError);
        activeStream.on('data', onData);
        activeStream.on('end', onEnd);
        activeStream.on('close', onClose);
        // 若流在绑定前已结束（如某些同步/已缓冲 mock 流）
        if (activeStream.readableEnded === true) { streamEnded = true; onEnd(); }
      }, function (err) {
        if (finished) return;
        if (externalSignal && externalSignal.aborted) { settle(cancelledResult(), true); return; }
        settle({ ok: false, code: 'network-error', error: (err && err.message) || String(err || '网络请求失败') }, true);
      });
    });

    if (hopOutcome && hopOutcome.__redirect) {
      if (redirects >= maxRedirects) {
        return { ok: false, code: 'too-many-redirects', error: '重定向次数过多' };
      }
      let nextUrl;
      try {
        nextUrl = new URL(hopOutcome.__redirect, hopOutcome.__from).toString();
      } catch (e) {
        return { ok: false, code: 'invalid-redirect', error: '无效的重定向地址' };
      }
      currentUrl = nextUrl;
      redirects += 1;
      continue;
    }
    return hopOutcome;
  }
}

module.exports = {
  DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_USER_AGENT,
  isPrivateOrLocalIp,
  isAllowedAudioUrl,
  resolveSafeTarget,
  fetchAudioSafely,
};
