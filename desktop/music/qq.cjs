'use strict';
/*
 * desktop/music/qq.cjs
 * QQ 音乐 provider：直接使用 @yakult-green-tea/qq-music-api 的 serverless 入口 handleRequest，
 * 不 require 包根（包根 require 时会自己 app.listen 起 Koa 服务并可能触发更新检查）。
 *
 * 登录：包自带的扫码服务（QQ/微信通道）在原生 Node 环境里有内存会话；其 /login/qr/check 在
 * confirmed 时回 { code: 803, cookie: 'qqmusic_session=<token>' }。JIZURA 自己保存这个
 * qqmusic_session 令牌（由 sessionStore 用 safeStorage 加密落盘），每次调用通过 header
 * x-qq-session（或 cookie qqmusic_session=...）传入。凭证只留在主进程。
 */

const crypto = require('node:crypto');
const logic = require('./logic.cjs');

const DEFAULT_TIMEOUT_MS = 20000;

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
 * 加载 serverless handleRequest。真实加载用 require.resolve 找包内 dist/src/serverless/index.js，
 * 兼容未来 exports 映射变化时从 package.json 的 exports 读取。
 */
function createRealApi(options) {
  const opts = options || {};
  let loaded = null;
  let loadError = null;
  return {
    load() {
      if (loaded) return loaded;
      if (loadError) throw loadError;
      try {
        const pkgJson = require.resolve('@yakult-green-tea/qq-music-api/package.json');
        const pkgDir = require('node:path').dirname(pkgJson);
        let entry;
        try {
          entry = require.resolve('@yakult-green-tea/qq-music-api/serverless');
        } catch (e) {
          entry = require('node:path').join(pkgDir, 'dist', 'src', 'serverless', 'index.js');
        }
        const mod = require(entry);
        const handle = typeof mod.handleRequest === 'function' ? mod.handleRequest
          : typeof mod.default === 'function' ? mod.default : null;
        if (!handle) throw new Error('qq-music-api serverless entry has no handleRequest');
        loaded = { handle };
        return loaded;
      } catch (e) {
        loadError = e;
        throw e;
      }
    },
  };
}

/**
 * 给本进程的 QQ serverless 服务配置会话密钥。
 * QQ 包只接受由该密钥封存的 opaque qqmusic_session；我们保存并传回它，不解析其内部。
 * 为了让重启后仍能解开已保存的会话，密钥本身随会话一起放进 safeStorage 加密信封，
 * 进程启动加载会话时恢复为 QQ_SESSION_SECRET（不会写入明文或渲染进程）。
 */
function newSessionSecret() {
  return crypto.randomBytes(32).toString('hex');
}

function createQqProvider(deps) {
  const d = deps || {};
  const api = d.api || null;
  const sessionStore = d.sessionStore;
  const timeoutMs = d.timeoutMs || DEFAULT_TIMEOUT_MS;
  const logger = d.logger || console;
  const preferChannel = d.channel || 'qq';

  let session = null; // { token, user?: {nickname} }
  let sessionLoaded = false;
  let memOnly = false;
  let pkgAvailable = null;
  let pkgError = '';
  let qrChannels = null;
  let sessionSecret = process.env.QQ_SESSION_SECRET || '';

  function ensureSessionSecret() {
    if (!sessionSecret) sessionSecret = newSessionSecret();
    process.env.QQ_SESSION_SECRET = sessionSecret;
    return sessionSecret;
  }

  function logWarn(message) {
    try { logger.warn('[Music:Qq] ' + message); } catch (e) {}
  }

  function getApi() {
    if (!api) { const err = new Error('qq api not loaded'); err.code = 'unavailable'; throw err; }
    try { return api.load(); }
    catch (e) {
      const err = new Error('qq api unavailable: ' + logic.redact(e && e.message));
      err.code = 'unavailable'; throw err;
    }
  }

  function checkAvailable() {
    if (pkgAvailable !== null) return pkgAvailable;
    if (!api) { pkgAvailable = false; pkgError = 'not configured'; return false; }
    try {
      ensureSessionSecret();
      api.load();
      pkgAvailable = true;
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
    const res = sessionStore.load('qq');
    if (res && res.found && res.session && res.session.token) {
      if (typeof res.session.secret === 'string' && res.session.secret) {
        sessionSecret = res.session.secret;
        process.env.QQ_SESSION_SECRET = sessionSecret;
      }
      session = {
        token: String(res.session.token),
        user: res.session.user || undefined,
        updatedAt: res.updatedAt || res.session.updatedAt || 0,
      };
    }
    return session;
  }

  function persistSession() {
    if (!session || !session.token) return;
    if (memOnly || !sessionStore) return;
    const result = sessionStore.save('qq', {
      token: session.token,
      secret: sessionSecret,
      user: session.user || undefined,
      updatedAt: session.updatedAt || Date.now(),
    });
    if (!result || !result.saved) {
      memOnly = true;
      logWarn('session kept in memory only (' + ((result && result.reason) || 'unknown') + ')');
    }
  }

  /**
   * 调 serverless handleRequest。token 通过 x-qq-session 头传递（不走 URL，避免进日志）。
   */
  async function request(method, path, options) {
    const loaded = getApi();
    const opts = options || {};
    const env = { QQ_SESSION_SECRET: ensureSessionSecret(), QQ_DISABLE_UPDATE_CHECK: 'true' };
    const headers = {};
    if (opts.token) headers['x-qq-session'] = opts.token;
    let bodyInit;
    if (opts.json !== undefined) {
      headers['content-type'] = 'application/json';
      bodyInit = JSON.stringify(opts.json);
    }
    const req = new Request('http://127.0.0.1' + path, { method: method || 'GET', headers, body: bodyInit });
    let response;
    let text;
    try {
      response = await withTimeout(loaded.handle(req, env), timeoutMs, 'qq ' + path.split('?')[0]);
      text = await withTimeout(response.text(), timeoutMs, 'qq body ' + path.split('?')[0]);
    } catch (e) {
      if (e && e.code === 'ETIMEDOUT') throw Object.assign(new Error('QQ 接口超时'), { code: 'timeout' });
      throw e;
    }
    let body = null;
    try { body = text ? JSON.parse(text) : {}; } catch (e) { body = { raw: text }; }
    return { status: response.status, body: body || {}, headers: response.headers };
  }

  function userFromProfile(body) {
    const b = logic.isRecord(body) ? body : {};
    const profile = logic.isRecord(b.data) ? b.data : logic.isRecord(b.profile) ? b.profile : b;
    return {
      nickname: logic.str(logic.firstOf(profile.nickname, profile.nick, profile.name, '')),
    };
  }

  const provider = {
    id: 'qq',
    name: 'QQ 音乐',
    requiresAccount: false, // 搜索/歌词匿名可用；播放地址需要登录

    status() {
      const available = checkAvailable();
      const s = ensureSession();
      const loggedIn = Boolean(s && s.token);
      return {
        id: 'qq',
        name: provider.name,
        available,
        requiresAccount: false,
        loggedIn,
        ...(loggedIn && s.user ? { user: s.user } : {}),
        capabilities: {
          search: available,
          lyrics: available,
          playback: available && loggedIn,
          playbackRequiresLogin: true,
          qrLogin: available,
          wordByWordLyrics: false,
          translation: available,
          romanization: false,
        },
        ...(available ? {} : { error: pkgError || 'unavailable' }),
      };
    },

    async loginStart() {
      checkAvailable();
      if (!qrChannels) {
        try {
          const ch = await request('GET', '/login/channels');
          qrChannels = ch.body && Array.isArray(ch.body.data && ch.body.data.channels) ? ch.body.data.channels
            : ch.body && Array.isArray(ch.body.channels) ? ch.body.channels : null;
        } catch (e) { qrChannels = null; }
      }
      let lastErr = null;
      for (const channel of [preferChannel, preferChannel === 'qq' ? 'wechat' : 'qq']) {
        if (qrChannels && !qrChannels.includes(channel)) continue;
        try {
          const keyRes = await request('GET', '/login/qr/key?channel=' + encodeURIComponent(channel));
          const key = logic.str(keyRes.body && keyRes.body.data && keyRes.body.data.unikey);
          if (!key) throw new Error('qq qr key missing');
          const createRes = await request('GET', '/login/qr/create?key=' + encodeURIComponent(key));
          const img = logic.str(createRes.body && createRes.body.data && createRes.body.data.qrimg);
          if (!img) throw new Error('qq qr create missing qrimg');
          return { provider: 'qq', key, img, channel, intervalMs: 2000, ttlMs: 180000 };
        } catch (e) {
          lastErr = e;
          logWarn('login start channel ' + channel + ' failed: ' + logic.redact((e && e.message) || 'error'));
        }
      }
      throw (lastErr || new Error('QQ 登录二维码创建失败'));
    },

    async loginPoll(key) {
      const res = await request('GET', '/login/qr/check?key=' + encodeURIComponent(String(key || '')));
      const body = res.body || {};
      const payload = logic.isRecord(body.data) ? body.data : body;
      const code = Number(logic.firstOf(payload.code, body.code));
      if (code === 803) {
        // 捕获会话：token 只在响应头 set-cookie 的 qqmusic_session 里
        const setCookie = res.headers && typeof res.headers.get === 'function' ? res.headers.get('set-cookie') : '';
        let token = '';
        const m = /qqmusic_session=([^;]+)/.exec(String(setCookie || ''));
        if (m) token = m[1];
        // 有些响应会在 payload.cookie 里携带
        if (!token && typeof payload.cookie === 'string') {
          const m2 = /qqmusic_session=([^;]+)/.exec(payload.cookie);
          if (m2) token = m2[1];
        }
        if (!token) return { state: 'waiting', message: '登录确认但未拿到会话' };
        ensureSessionSecret();
        session = { token, user: undefined, updatedAt: Date.now() };
        memOnly = false;
        sessionLoaded = true;
        try {
          const st = await request('GET', '/login/status', { token });
          const profile = st.body && st.body.data && st.body.data.profile;
          if (profile) session.user = userFromProfile({ profile });
        } catch (e) { /* 资料获取失败不影响登录 */ }
        persistSession();
        return { state: 'confirmed', message: '登录成功', user: session.user };
      }
      if (code === 802) return { state: 'scanned', message: payload.message || '已扫码，等待确认' };
      if (code === 801) return { state: 'waiting', message: payload.message || '等待扫码' };
      if (code === 800 || code === 804) return { state: 'expired', message: payload.message || '二维码已过期' };
      if (code === 900) return { state: 'refused', message: payload.message || '已拒绝登录' };
      return { state: 'waiting', message: logic.str(payload.message) || ('状态码 ' + code) };
    },

    async logout() {
      const s = session || ensureSession();
      if (s && s.token) {
        try { await request('GET', '/logout', { token: s.token }); } catch (e) {}
      }
      session = null;
      sessionLoaded = true;
      memOnly = false;
      if (sessionStore) sessionStore.remove('qq');
      return { loggedOut: true };
    },

    async search(input) {
      const q = logic.buildSearchQuery(input);
      if (!q.query) throw Object.assign(new Error('搜索关键词为空'), { code: 'bad-request' });
      const s = ensureSession();
      const path = '/search?keyword=' + encodeURIComponent(q.query) + '&type=song&limit=' + q.limit + '&page=' + q.page;
      const res = await request('GET', path, { token: s && s.token });
      if (res.status !== 200) {
        throw Object.assign(new Error('QQ 搜索失败 ' + logic.describeUpstreamError({ status: res.status, body: res.body })), { code: 'upstream' });
      }
      const list = logic.normalizeQqSearch(res.body, q.limit);
      return { items: list, query: q.query, limit: q.limit };
    },

    async lyrics(input) {
      const song = logic.isRecord(input) ? input : {};
      const raw = logic.isRecord(song.raw) ? song.raw : {};
      const mid = logic.str(logic.firstOf(raw.mid, raw.mediaMid, song.mid, song.songmid, song.id));
      if (!mid) throw Object.assign(new Error('缺少歌曲 songmid'), { code: 'bad-request' });
      const period = logic.str(logic.firstOf(song.id, raw.songId, raw.mid)).replace(/[^0-9]/g, '');
      const durationMs = logic.num(song.durationMs, 0);
      let res = await request('GET', '/getLyric?songmid=' + encodeURIComponent(mid) + '&trans=1' + (period ? '&songid=' + encodeURIComponent(period) : ''));
      let out = logic.extractQqLyrics(res.body, durationMs);
      if (!out.lrc && period) {
        // 部分老歌按数字 id 才能取到歌词
        res = await request('GET', '/getLyric?songmid=' + encodeURIComponent(mid) + '&songid=' + encodeURIComponent(period) + '&trans=1');
        out = logic.extractQqLyrics(res.body, durationMs);
      }
      return out;
    },

    async audio(input, options) {
      const song = logic.isRecord(input) ? input : {};
      const raw = logic.isRecord(song.raw) ? song.raw : {};
      const mid = logic.str(logic.firstOf(raw.mid, song.mid, song.songmid, song.id));
      if (!mid) return { ok: false, error: '缺少歌曲 songmid', code: 'bad-request' };
      const s = ensureSession();
      if (!s || !s.token) {
        return { ok: false, error: 'QQ 音乐播放地址需要登录后获取', code: 'login-required' };
      }
      const quality = logic.str((options && options.quality) || song.quality || '128');
      const mediaId = logic.str(logic.firstOf(raw.mediaMid, song.mediaMid, ''));
      const path = '/getMusicPlay/' + encodeURIComponent(mid) + '?quality=' + encodeURIComponent(quality)
        + (mediaId ? '&mediaId=' + encodeURIComponent(mediaId) : '');
      const res = await request('GET', path, { token: s.token });
      if (res.status === 401) {
        return { ok: false, error: 'QQ 音乐登录已失效或需要重新登录', code: 'login-required' };
      }
      const body = res.body || {};
      const playMap = body.data && body.data.playUrl;
      const entry = logic.isRecord(playMap) ? (playMap[mid] || Object.values(playMap)[0]) : (body.data || body);
      if (!entry || !entry.url) {
        const hint = entry && entry.restriction && entry.restriction.hint ? entry.restriction.hint : null;
        const reason = (entry && entry.error) || (hint && (hint.message || hint.key)) || '当前身份未返回可用播放地址';
        const code = entry && entry.restriction && entry.restriction.code === 'auth-required' ? 'login-required' : 'no-url';
        return { ok: false, error: 'QQ 音乐未返回播放地址：' + logic.redact(typeof reason === 'string' ? reason : JSON.stringify(reason)), code };
      }
      const normalized = logic.normalizeAudioEntry(entry, { quality }, Date.now());
      if (!normalized) return { ok: false, error: 'QQ 音乐返回了无效播放地址', code: 'no-url' };
      return normalized;
    },
  };

  return provider;
}

module.exports = { createQqProvider, createRealApi, newSessionSecret, withTimeout };
