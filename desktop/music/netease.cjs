'use strict';
/*
 * desktop/music/netease.cjs
 * 网易云 provider：直接在主进程内调用 @neteasecloudmusicapienhanced/api 的模块函数，
 * 不启动它的 Express 服务（不监听任何端口）。
 *
 * 仅请求当前身份正常返回的地址：
 *  - 不使用 unblock / 替换来源 / 任何解锁参数；
 *  - 响应带 freeTrialInfo 时标 preview 起止，不拼接、不伪装整首；
 *  - 先尝试 song_url_v1（xeapi 音质接口，需启动时解析公钥），失败则退回旧接口 song_url。
 *
 * 依赖注入：deps.loadApi 返回 { module(name) }；真实环境用 requireApi 做懒加载。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const logic = require('./logic.cjs');

const NCM_PACKAGE = '@neteasecloudmusicapienhanced/api';
const DEFAULT_TIMEOUT_MS = 15000;
const QUALITY_LEVELS = ['standard', 'higher', 'exhigh', 'lossless', 'hires', 'jyeffect', 'sky', 'jymaster'];
const LEVEL_ALIASES = {
  standard: 'standard', '128': 'standard', '128k': 'standard', low: 'standard', sd: 'standard',
  higher: 'higher', '192': 'higher', '192k': 'higher', hq: 'higher',
  exhigh: 'exhigh', '320': 'exhigh', '320k': 'exhigh', high: 'exhigh',
  lossless: 'lossless', flac: 'lossless', sq: 'lossless',
  hires: 'hires', hiress: 'hires', jyeffect: 'jyeffect', sky: 'sky', jymaster: 'jymaster', master: 'jymaster',
};

function normalizeLevel(q) {
  const key = String(q || '').trim().toLowerCase();
  return LEVEL_ALIASES[key] || 'standard';
}

function withTimeout(promise, ms, label) {
  return new Promise(function (resolve, reject) {
    let done = false;
    const timer = setTimeout(function () {
      if (done) return;
      done = true;
      const err = new Error((label || 'request') + ' timed out after ' + ms + 'ms');
      err.code = 'ETIMEDOUT';
      reject(err);
    }, ms);
    Promise.resolve(promise).then(function (v) {
      if (done) return;
      done = true; clearTimeout(timer); resolve(v);
    }, function (e) {
      if (done) return;
      done = true; clearTimeout(timer); reject(e);
    });
  });
}

/**
 * 准备匿名 token 文件（上游 util/request 在 require 时同步读取 os.tmpdir()/anonymous_token）。
 * 只在临时目录缺文件时创建一个空文件，不读取其他应用的任何文件。
 */
function ensureUpstreamTemp() {
  try {
    const tmp = os.tmpdir();
    const p = path.join(tmp, 'anonymous_token');
    if (!fs.existsSync(p)) fs.writeFileSync(p, '', 'utf8');
    return true;
  } catch (e) {
    return false;
  }
}

function parseCookieHeader(cookie) {
  const out = {};
  if (typeof cookie === 'string') {
    for (const part of cookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
  } else if (logic.isRecord(cookie)) {
    Object.assign(out, cookie);
  }
  return out;
}

/**
 * 加载网易云 API 包。首次加载前确保 anonymous_token 文件存在，并设置全局 deviceId（上游需要）。
 */
function createRealApi(options) {
  const opts = options || {};
  const root = opts.packageRoot || NCM_PACKAGE;
  let loaded = null;
  let loadError = null;
  return {
    load() {
      if (loaded) return loaded;
      if (loadError) throw loadError;
      try {
        ensureUpstreamTemp();
        const pkgRoot = require.resolve(root + '/package.json');
        const dir = path.dirname(pkgRoot);
        const util = require(path.join(dir, 'util', 'index.js'));
        if (!global.deviceId) {
          try { global.deviceId = util.generateDeviceId(); } catch (e) { global.deviceId = '0'.repeat(32); }
        }
        const request = require(path.join(dir, 'util', 'request.js'));
        const moduleDir = path.join(dir, 'module');
        function module(name) {
          const fn = require(path.join(moduleDir, name + '.js'));
          if (typeof fn !== 'function') throw new Error('netease api module missing: ' + name);
          return function (params) { return fn(params, request); };
        }
        loaded = { module, dir, util };
        return loaded;
      } catch (e) {
        loadError = e;
        throw e;
      }
    },
  };
}

function createNeteaseProvider(deps) {
  const d = deps || {};
  const api = d.api || null;
  const sessionStore = d.sessionStore;
  const timeoutMs = d.timeoutMs || DEFAULT_TIMEOUT_MS;
  const logger = d.logger || console;
  const fetchFn = d.fetch || null;

  let session = null; // { cookie: '...', user?: { nickname }, updatedAt }
  let sessionLoaded = false;
  let memOnly = false;
  let pkgAvailable = null;
  let pkgError = '';
  let xeapiKeyPromise = null;
  let xeapiKeyReady = false;
  let xeapiTried = false;
  let deviceId = '';

  function logWarn(message) {
    try { logger.warn('[Music:Netease] ' + message); } catch (e) {}
  }

  function getApi() {
    if (!api) {
      const err = new Error('netease api not loaded');
      err.code = 'unavailable';
      throw err;
    }
    try {
      return api.load();
    } catch (e) {
      const err = new Error('netease api unavailable: ' + logic.redact(e && e.message));
      err.code = 'unavailable';
      throw err;
    }
  }

  function checkAvailable() {
    if (pkgAvailable !== null) return pkgAvailable;
    if (!api) { pkgAvailable = false; pkgError = 'not configured'; return false; }
    try {
      api.load();
      pkgAvailable = true;
      pkgError = '';
    } catch (e) {
      pkgAvailable = false;
      pkgError = logic.redact(e && e.message);
    }
    return pkgAvailable;
  }

  function ensureSession() {
    if (sessionLoaded) return session;
    sessionLoaded = true;
    if (!sessionStore) return null;
    const res = sessionStore.load('netease');
    if (res && res.found && res.session && res.session.cookie) {
      session = {
        cookie: String(res.session.cookie),
        user: res.session.user || undefined,
        updatedAt: res.updatedAt || res.session.updatedAt || 0,
      };
    }
    return session;
  }

  function persistSession() {
    if (!session || !session.cookie) return;
    if (memOnly) return;
    if (!sessionStore) return;
    const result = sessionStore.save('netease', {
      cookie: session.cookie,
      user: session.user || undefined,
      updatedAt: session.updatedAt || Date.now(),
    });
    if (!result || !result.saved) {
      // 不写明文：退回仅内存，并在日志中只写事件
      memOnly = true;
      logWarn('session kept in memory only (' + ((result && result.reason) || 'unknown') + ')');
    }
  }

  function call(name, params) {
    const loaded = getApi();
    const fn = loaded.module(name);
    const cookieObj = {};
    if (session && session.cookie) Object.assign(cookieObj, parseCookieHeader(session.cookie));
    const base = {
      cookie: cookieObj,
      timeout: timeoutMs,
      randomCNIP: false,
    };
    return withTimeout(fn(Object.assign(base, params || {})), timeoutMs, 'netease ' + name);
  }

  /**
   * 解析并缓存 xeapi 公钥（用于 song_url_v1）。只做一次，不并发重复请求；失败不致命。
   * 上游 util/request.js 从 os.tmpdir()/xeapi_public_key 读取该 JSON。
   */
  function ensureXeapiKey() {
    if (xeapiKeyReady) return Promise.resolve(true);
    if (xeapiKeyPromise) return xeapiKeyPromise;
    // 没有 api（未配置）或真实尝试过并失败（非强制重试）：不反复请求
    if (!d.api) return Promise.resolve(false);
    if (xeapiTried && !d.retryXeapi) return Promise.resolve(false);
    xeapiKeyPromise = (async function () {
      try {
        const loaded = getApi();
        if (!loaded.dir) { xeapiTried = true; return false; } // 测试替身没有真实包目录时不尝试取公钥
        if (!deviceId) deviceId = (d.deviceId) || global.deviceId || (loaded.util && loaded.util.generateDeviceId ? loaded.util.generateDeviceId() : '');
        if (!global.deviceId && deviceId) global.deviceId = deviceId;
        const keyPath = path.join(os.tmpdir(), 'xeapi_public_key');
        if (fs.existsSync(keyPath)) {
          try {
            const cached = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
            if (cached && cached.sk) { xeapiKeyReady = true; return true; }
          } catch (e) { /* ignore corrupt cache */ }
        }
        const getKey = require(path.join(loaded.dir, 'util', 'xeapiKey.js')).getXeapiPublicKey;
        const current = {};
        const publicKey = await withTimeout(getKey(current, deviceId || global.deviceId), timeoutMs, 'netease xeapi key');
        if (!publicKey || !publicKey.sk) { xeapiTried = true; return false; }
        try {
          const osTmp = os.tmpdir();
          const tokenPath = path.join(osTmp, 'anonymous_token');
          if (!fs.existsSync(tokenPath)) fs.writeFileSync(tokenPath, '', 'utf8');
          fs.writeFileSync(keyPath, JSON.stringify(publicKey), 'utf8');
          xeapiKeyReady = true;
          return true;
        } catch (e) {
          xeapiTried = true;
          return false;
        }
      } catch (e) {
        logWarn('xeapi key unavailable, falling back: ' + logic.redact((e && e.message) || 'error'));
        xeapiTried = true;
        return false;
      } finally {
        xeapiKeyPromise = null;
      }
    })();
    return xeapiKeyPromise;
  }

  function userFromAccount(body) {
    const b = logic.isRecord(body) ? body : {};
    const profile = b.profile || b.data || b;
    const p = logic.isRecord(profile) ? profile : {};
    return {
      nickname: logic.str(logic.firstOf(p.nickname, p.nickName, p.nick, '')),
      ...(p.userId !== undefined ? { userId: String(p.userId) } : {}),
    };
  }

  const provider = {
    id: 'netease',
    name: '网易云音乐',
    requiresAccount: false,

    status() {
      const available = checkAvailable();
      const s = ensureSession();
      return {
        id: 'netease',
        name: provider.name,
        available,
        requiresAccount: false,
        loggedIn: Boolean(s && s.cookie),
        ...(s && s.cookie && s.user ? { user: s.user } : {}),
        capabilities: {
          search: available,
          lyrics: available,
          playback: available,
          qrLogin: available,
          wordByWordLyrics: available,
          translation: available,
          romanization: available,
        },
        ...(available ? {} : { error: pkgError || 'unavailable' }),
      };
    },

    async loginStart() {
      getApi();
      const keyRes = await call('login_qr_key', {});
      const keyBody = keyRes && keyRes.body ? keyRes.body : {};
      const key = logic.str(logic.firstOf(keyBody.data && keyBody.data.unikey, keyBody.unikey, keyBody.key));
      if (!key) throw new Error('netease login_qr_key returned no unikey');
      const createRes = await call('login_qr_create', { key, qrimg: true });
      const data = createRes && createRes.body && createRes.body.data ? createRes.body.data : {};
      const url = logic.str(logic.firstOf(data.qrurl, data.url));
      const img = logic.str(logic.firstOf(data.qrimg, data.base64));
      if (!url && !img) throw new Error('netease login_qr_create returned no QR');
      return { provider: 'netease', key, url: url || undefined, img: img || undefined, intervalMs: 2000, ttlMs: 180000 };
    },

    /**
     * 轮询扫码状态。返回 { state: 'waiting'|'scanned'|'confirmed'|'expired'|'refused', ... }
     */
    async loginPoll(key) {
      const res = await call('login_qr_check', { key: String(key || '') });
      const body = res && res.body ? res.body : {};
      const code = Number(body.code);
      if (code === 800) return { state: 'expired', message: body.message || '二维码已过期' };
      if (code === 801) return { state: 'waiting', message: body.message || '等待扫码' };
      if (code === 802) return { state: 'scanned', message: body.message || '已扫码，等待确认' };
      if (code === 803) {
        const cookieParts = [];
        const setCookies = Array.isArray(res.cookie) ? res.cookie : [];
        for (const c of setCookies) {
          const first = String(c || '').split(';', 1)[0];
          if (first && first.indexOf('=') > 0) cookieParts.push(first);
        }
        const bodyCookie = body.cookie;
        if (typeof bodyCookie === 'string' && bodyCookie.trim()) {
          for (const part of bodyCookie.split(';')) {
            const p = part.trim();
            if (p && p.indexOf('=') > 0) cookieParts.push(p);
          }
        }
        const merged = parseCookieHeader(cookieParts.join('; '));
        const prev = session && session.cookie ? parseCookieHeader(session.cookie) : {};
        const all = Object.assign({}, prev, merged);
        const cookieStr = Object.keys(all).map(function (k) { return k + '=' + all[k]; }).join('; ');
        if (!cookieStr || !all.MUSIC_U) {
          return { state: 'waiting', message: '登录确认但未收到会话' };
        }
        session = { cookie: cookieStr, user: undefined, updatedAt: Date.now() };
        memOnly = false;
        sessionLoaded = true;
        try {
          const account = await call('user_account', {});
          session.user = userFromAccount(account && account.body);
        } catch (e) { /* 账号信息拿不到不算失败 */ }
        persistSession();
        return { state: 'confirmed', message: '登录成功', user: session.user };
      }
      return { state: 'waiting', message: logic.str(body.message || body.msg) || ('状态码 ' + code) };
    },

    async logout() {
      const had = session || ensureSession();
      if (had && had.cookie) {
        try { await call('logout', {}); } catch (e) { /* 上游登出失败仍清本地 */ }
      }
      session = null;
      sessionLoaded = true;
      memOnly = false;
      if (sessionStore) sessionStore.remove('netease');
      return { loggedOut: true };
    },

    async search(input) {
      const q = logic.buildSearchQuery(input);
      if (!q.query) throw Object.assign(new Error('搜索关键词为空'), { code: 'bad-request' });
      const res = await call('cloudsearch', { keywords: q.query, type: 1, limit: q.limit, offset: q.offset });
      const body = res && res.body ? res.body : {};
      if (body.code !== undefined && Number(body.code) !== 200) {
        throw Object.assign(new Error('网易云搜索失败 code=' + body.code + ' ' + (body.message || body.msg || '')), { code: 'upstream' });
      }
      const list = logic.normalizeNeteaseSearch(body, q.limit);
      return { items: list, query: q.query, limit: q.limit };
    },

    async lyrics(input) {
      const id = String(logic.firstOf(input && input.id, input && input.song && input.song.id) || '');
      if (!id) throw Object.assign(new Error('缺少歌曲 id'), { code: 'bad-request' });
      const durationMs = logic.num(input && (input.durationMs || (input.song && input.song.durationMs)), 0);
      let body = null;
      let yrcRaw = '';
      let lrcRaw = '';
      try {
        const res = await call('lyric_new', { id });
        body = res && res.body ? res.body : {};
        const yrc = body.yrc && body.yrc.lyric;
        if (yrc) yrcRaw = String(yrc);
      } catch (e) {
        yrcRaw = '';
      }
      if (!yrcRaw) {
        // 再取一次普通歌词（也可能并行取；串行避免并发限制）
        const res2 = await call('lyric', { id });
        const b2 = res2 && res2.body ? res2.body : {};
        body = Object.assign({}, body || {}, b2);
      }
      // 若 lyric_new 已返回主歌词但无逐词，也保留它；若 lyric 覆盖则用 lyric 的字段补齐
      const out = logic.extractNeteaseLyrics(body, durationMs);
      return out;
    },

    async audio(input, options) {
      const song = logic.isRecord(input) ? input : {};
      const id = String(logic.firstOf(song.id, song.song && song.song.id) || '');
      if (!id) return { ok: false, error: '缺少歌曲 id', code: 'bad-request' };
      const level = normalizeLevel((options && options.quality) || song.quality);
      // 1) 尝试 v1（xeapi）：先确保公钥就绪（有界超时）
      try {
        const keyOk = await ensureXeapiKey();
        if (keyOk) {
          const res = await call('song_url_v1', { id, level });
          const body = res && res.body ? res.body : {};
          const entry = Array.isArray(body.data) ? body.data[0] : null;
          if (entry && entry.url) {
            const normalized = logic.normalizeAudioEntry(entry, { quality: entry.level || level }, Date.now());
            if (normalized) return normalized;
          }
          // v1 成功但没地址且响应明确是试听/无版权：不伪造，直接回 no-url
          // v1 成功但该条目没有 url：不再尝试 v1 其它音质，直接退回旧接口一次
        }
      } catch (e) {
        logWarn('song_url_v1 failed, trying legacy: ' + logic.redact((e && e.message) || 'error'));
      }
      // 2) 旧接口 song_url（br 128000）作为兜底：只是请求正常返回的地址
      //    注意：128k 档对部分 VIP 歌会返 freeTrialInfo 试听片段，必须原样标 preview，不能当整首。
      const res = await call('song_url', { id, br: 128000 });
      const body = res && res.body ? res.body : {};
      const entry = Array.isArray(body.data) ? body.data[0] : (body.data && body.data[0]) || body;
      if (!entry || !entry.url) {
        const reason = logic.firstOf(body.message, body.msg, '当前身份未返回可用播放地址');
        return { ok: false, error: '网易云未返回播放地址：' + logic.redact(String(reason)), code: 'no-url' };
      }
      const normalized = logic.normalizeAudioEntry(entry, { quality: 'standard' }, Date.now());
      if (!normalized) return { ok: false, error: '网易云返回了无效播放地址', code: 'no-url' };
      return normalized;
    },
  };

  return provider;
}

module.exports = { createNeteaseProvider, createRealApi, normalizeLevel, parseCookieHeader, withTimeout, NCM_PACKAGE, QUALITY_LEVELS };
