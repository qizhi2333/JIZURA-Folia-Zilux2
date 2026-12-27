'use strict';
/*
 * desktop/music/kugou.cjs
 * 酷狗 provider：require('kugoumusicapi') 直接调用模块函数（不起它的 Express 服务）。
 * 设备 cookie（KUGOU_API_GUID/MID/DEV/MAC/WEBGL + dfid）与登录后的 token/userid 一起
 * 由 sessionStore 用 safeStorage 加密保存；不落在渲染进程，不写日志。
 *
 * song_url 的 free_part 参数只控制酷狗是否在响应里附带试听片段信息（hash_offset），
 * 不是解锁参数；响应带 hash_offset 时标 preview 起止，拿不到整首地址就回 no-url。
 */

const crypto = require('node:crypto');
const logic = require('./logic.cjs');

const DEFAULT_TIMEOUT_MS = 15000;
const AUTH_KEYS = new Set(['token', 'userid', 'user_id', 'dfid']);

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

function randomUpperHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex').toUpperCase();
}

/** 生成与酷狗 lite 客户端一致的设备标识（每次新装/首次使用随机）。 */
function createDeviceCookies() {
  const guid = crypto.randomUUID().replace(/-/g, '').toUpperCase();
  const digest = crypto.createHash('md5').update(guid).digest('hex');
  const mac = Array.from(crypto.randomBytes(6)).map(function (v) { return v.toString(16).padStart(2, '0'); }).join(':').toUpperCase();
  return {
    KUGOU_API_PLATFORM: 'lite',
    KUGOU_API_GUID: guid,
    KUGOU_API_MID: BigInt('0x' + digest).toString(10),
    KUGOU_API_DEV: randomUpperHex(5),
    KUGOU_API_MAC: mac,
    KUGOU_API_WEBGL: BigInt('0x' + randomUpperHex(8)).toString(10),
  };
}

function createRealApi() {
  let loaded = null;
  let loadError = null;
  return {
    load() {
      if (loaded) return loaded;
      if (loadError) throw loadError;
      try {
        // 包读取 process.env.platform 决定 lite 签名分支；设置后保留（包内部只读该值）
        if (!process.env.platform) process.env.platform = 'lite';
        loaded = require('kugoumusicapi');
        return loaded;
      } catch (e) {
        loadError = e;
        throw e;
      }
    },
  };
}

function parseSetCookieLines(result) {
  const out = {};
  const lines = Array.isArray(result && result.cookie) ? result.cookie : [];
  for (const line of lines) {
    const first = String(line || '').split(';', 1)[0];
    const idx = first.indexOf('=');
    if (idx > 0) out[first.slice(0, idx).trim()] = first.slice(idx + 1).trim();
  }
  return out;
}

/* 旧的酷狗移动端接口：匿名可用，部分歌曲当前接口拒绝时这里仍返回地址 */
function legacyPlayInfo(hash) {
  return new Promise(function (resolve, reject) {
    const https = require('node:https');
    const u = new URL('https://m.kugou.com/app/i/getSongInfo.php');
    u.searchParams.set('cmd', 'playInfo');
    u.searchParams.set('hash', hash);
    const req = https.get(u, {
      rejectUnauthorized: false,
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36' },
    }, function (res) {
      let d = '';
      res.on('data', function (c) { d += c; });
      res.on('end', function () {
        try { resolve(JSON.parse(d)); } catch (e) { reject(new Error('bad json')); }
      });
    });
    req.on('error', reject);
    req.setTimeout(12000, function () { req.destroy(new Error('timeout')); });
  });
}

function createKugouProvider(deps) {
  const d = deps || {};
  const api = d.api || null;
  const sessionStore = d.sessionStore;
  const timeoutMs = d.timeoutMs || DEFAULT_TIMEOUT_MS;
  const logger = d.logger || console;
  const sdk = d.createDeviceCookies || createDeviceCookies;

  let cookies = null; // device + auth cookie map
  let sessionLoaded = false;
  let memOnly = false;
  let pkgAvailable = null;
  let pkgError = '';
  let registering = null;
  let loggedIn = false;

  function logWarn(message) {
    try { logger.warn('[Music:Kugou] ' + message); } catch (e) {}
  }

  function getApi() {
    if (!api) { const err = new Error('kugou api not loaded'); err.code = 'unavailable'; throw err; }
    try { return api.load(); }
    catch (e) {
      const err = new Error('kugou api unavailable: ' + logic.redact(e && e.message));
      err.code = 'unavailable'; throw err;
    }
  }

  function checkAvailable() {
    if (pkgAvailable !== null) return pkgAvailable;
    if (!api) { pkgAvailable = false; pkgError = 'not configured'; return false; }
    try {
      const mod = api.load();
      if (!mod || typeof mod.song_url !== 'function' || typeof mod.search !== 'function') {
        throw new Error('kugoumusicapi exports missing');
      }
      pkgAvailable = true;
    } catch (e) {
      pkgAvailable = false;
      pkgError = logic.redact(e && e.message);
    }
    return pkgAvailable;
  }

  function persist() {
    if (!cookies || memOnly || !sessionStore) return;
    const result = sessionStore.save('kugou', { cookies: Object.assign({}, cookies), updatedAt: Date.now() });
    if (!result || !result.saved) {
      memOnly = true;
      logWarn('session kept in memory only (' + ((result && result.reason) || 'unknown') + ')');
    }
  }

  function ensureSession() {
    if (sessionLoaded) return cookies;
    sessionLoaded = true;
    let loadedCookies = null;
    if (sessionStore) {
      const res = sessionStore.load('kugou');
      if (res && res.found && res.session && logic.isRecord(res.session.cookies)) {
        loadedCookies = res.session.cookies;
      }
    }
    cookies = Object.assign({}, sdk(), loadedCookies || {});
    loggedIn = Boolean(cookies.token && (cookies.userid || cookies.user_id));
    if (!loadedCookies) persist();
    return cookies;
  }

  function authParams() {
    const c = ensureSession();
    return {
      token: c.token || undefined,
      userid: c.userid || c.user_id || undefined,
    };
  }

  function mergeCookies(result, bodyOverride) {
    const c = ensureSession();
    const fromSetCookie = parseSetCookieLines(result);
    const body = bodyOverride !== undefined ? bodyOverride : (result && result.body) || {};
    const data = logic.isRecord(body.data) ? body.data : body;
    const next = Object.assign({}, fromSetCookie);
    if (logic.isRecord(body)) {
      for (const key of ['token', 'userid', 'user_id', 'dfid', 'vip_type', 'vip_token']) {
        if (data && data[key] !== undefined && data[key] !== null && data[key] !== '') next[key] = String(data[key]);
      }
    }
    let changed = false;
    for (const [key, value] of Object.entries(next)) {
      if (value === '' && AUTH_KEYS.has(key.toLowerCase())) continue;
      if (c[key] !== value) { c[key] = value; changed = true; }
    }
    if (c.token && (c.userid || c.user_id)) loggedIn = true;
    if (changed) persist();
    return body;
  }

  async function invoke(name, params) {
    const loaded = getApi();
    if (typeof loaded[name] !== 'function') throw Object.assign(new Error('kugou api module unavailable: ' + name), { code: 'unavailable' });
    const auth = authParams();
    const cookieObj = Object.assign({}, ensureSession());
    const args = Object.assign({}, params || {}, { cookie: cookieObj });
    if (auth.token) args.token = auth.token;
    if (auth.userid) args.userid = auth.userid;
    const result = await withTimeout(Promise.resolve(loaded[name](args)), timeoutMs, 'kugou ' + name);
    return result;
  }

  async function ensureDeviceRegistered(force) {
    const c = ensureSession();
    if (registering) return registering;
    if (!force && c.dfid) return null;
    if (force) delete c.dfid;
    registering = (async function () {
      try {
        const result = await invoke('register_dev', {});
        const body = mergeCookies(result);
        if (!c.dfid) {
          // 有的版本 body.data.dfid 已由 mergeCookies 取到；这里再兜底
          const fromCookies = parseSetCookieLines(result).dfid;
          if (fromCookies) { c.dfid = fromCookies; persist(); }
        }
        return body;
      } finally { registering = null; }
    })();
    return registering;
  }

  function isVerifyRequired(body) {
    const errCode = Number(body && (body.errcode !== undefined ? body.errcode : body.error_code));
    const message = String((body && (body.error || body.error_msg || body.msg)) || '');
    return errCode === 20028 || message.includes('需要验证');
  }

  /** 调业务模块：确保设备已注册；遇到“需要验证”重新注册一次 dfid 再试。 */
  async function callBusiness(name, params) {
    await ensureDeviceRegistered(false);
    let result = await invoke(name, params);
    let body = (result && result.body) || {};
    if (name !== 'register_dev' && isVerifyRequired(body)) {
      await ensureDeviceRegistered(true);
      result = await invoke(name, params);
      body = (result && result.body) || {};
    }
    const merged = mergeCookies(result, body);
    return { result, body: merged };
  }

  function userFromDetail(body) {
    const b = logic.isRecord(body) ? body : {};
    const data = logic.isRecord(b.data) ? b.data : b;
    const info = logic.isRecord(data.info) ? data.info : data;
    return {
      nickname: logic.str(logic.firstOf(info.nickname, info.nick_name, info.nick, info.username, '')),
    };
  }

  const provider = {
    id: 'kugou',
    name: '酷狗音乐',
    requiresAccount: false,

    status() {
      const available = checkAvailable();
      const c = ensureSession();
      const isLogged = Boolean(c && c.token && (c.userid || c.user_id));
      return {
        id: 'kugou',
        name: provider.name,
        available,
        requiresAccount: false,
        loggedIn: isLogged,
        ...(isLogged && c.nickname ? { user: { nickname: c.nickname } } : {}),
        capabilities: {
          search: available,
          lyrics: available,
          playback: available,
          playbackMayRequireLogin: true,
          qrLogin: available,
          wordByWordLyrics: available,
          translation: false,
          romanization: false,
        },
        ...(available ? {} : { error: pkgError || 'unavailable' }),
      };
    },

    async loginStart() {
      checkAvailable();
      await ensureDeviceRegistered(false);
      const { body } = await callBusiness('login_qr_key', {});
      const data = logic.isRecord(body.data) ? body.data : body;
      const key = logic.str(logic.firstOf(data.qrcode, data.key, data.qrkey, data.ticket));
      if (!key) throw new Error('kugou login_qr_key returned no key');
      const created = await callBusiness('login_qr_create', { key, qrimg: true });
      const cdata = logic.isRecord(created.body.data) ? created.body.data : created.body;
      const url = logic.str(logic.firstOf(cdata.url, cdata.qrurl));
      const img = logic.str(logic.firstOf(cdata.base64, cdata.qrimg));
      return { provider: 'kugou', key, url: url || undefined, img: img || undefined, intervalMs: 2000, ttlMs: 180000 };
    },

    async loginPoll(key) {
      const { result, body } = await callBusiness('login_qr_check', { key: String(key || ''), qrcode: String(key || '') });
      const data = logic.isRecord(body.data) ? body.data : body;
      const status = Number(logic.firstOf(data.status, body.status));
      if (status === 4) {
        // mergeCookies 已从响应 cookie 与 body.data 取 token/userid；若上游只放在 body 顶层也兜底
        const c = ensureSession();
        const top = logic.isRecord(result && result.body) ? result.body : {};
        if (!c.token && top.token) { c.token = String(top.token); persist(); }
        if (!c.userid && (top.userid || top.user_id)) { c.userid = String(top.userid || top.user_id); persist(); }
        if (!c.token) return { state: 'waiting', message: '登录确认但未收到 token' };
        loggedIn = true;
        try {
          const detail = await callBusiness('user_detail', { userid: c.userid || c.user_id });
          const user = userFromDetail(detail.body);
          if (user.nickname) { c.nickname = user.nickname; persist(); }
        } catch (e) { /* 用户资料失败不影响登录 */ }
        return { state: 'confirmed', message: '登录成功', ...(c.nickname ? { user: { nickname: c.nickname } } : {}) };
      }
      if (status === 2 || status === 3) return { state: 'scanned', message: '已扫码，等待确认' };
      if (status === 1) return { state: 'waiting', message: '等待扫码' };
      if (status === 0) return { state: 'expired', message: '二维码已过期' };
      return { state: 'waiting', message: logic.str(body.error_msg || data.msg) || ('状态码 ' + status) };
    },

    async logout() {
      const c = ensureSession();
      if (c && c.token) {
        try { await invoke('logout', {}); } catch (e) { /* 忽略上游登出错误 */ }
      }
      // 只清除账号凭据，保留随机设备标识（dfid 失效时下次业务请求会自动重新注册）
      for (const key of Object.keys(c)) {
        if (AUTH_KEYS.has(key.toLowerCase()) || ['vip_type', 'vip_token', 'nickname'].includes(key)) delete c[key];
      }
      loggedIn = false;
      memOnly = false;
      if (sessionStore) {
        const r = sessionStore.save('kugou', { cookies: Object.assign({}, c), updatedAt: Date.now() });
        if (!r || !r.saved) { memOnly = true; }
      }
      return { loggedOut: true };
    },

    async search(input) {
      const q = logic.buildSearchQuery(input);
      if (!q.query) throw Object.assign(new Error('搜索关键词为空'), { code: 'bad-request' });
      const { body } = await callBusiness('search', { keywords: q.query, type: 'song', page: q.page, pagesize: q.limit });
      if (body.error_code !== undefined && Number(body.error_code) !== 0) {
        throw Object.assign(new Error('酷狗搜索失败 error_code=' + body.error_code + ' ' + (body.error_msg || '')), { code: 'upstream' });
      }
      const list = logic.normalizeKugouSearch(body, q.limit);
      return { items: list, query: q.query, limit: q.limit };
    },

    async lyrics(input) {
      const song = logic.isRecord(input) ? input : {};
      const raw = logic.isRecord(song.raw) ? song.raw : {};
      const hash = logic.str(logic.firstOf(raw.hash, song.hash, song.id)).toUpperCase();
      const durationMs = logic.num(song.durationMs, 0);
      const title = logic.str(song.title);
      const artist = logic.str(song.artist);
      if (!hash && !title) throw Object.assign(new Error('缺少歌曲 hash/标题'), { code: 'bad-request' });
      // 1) 搜歌词候选
      const keyword = [title, artist].filter(Boolean).join(' ') || hash;
      const search = await callBusiness('search_lyric', {
        keywords: keyword,
        hash,
        duration: Math.round(durationMs / 1000) * 1000,
        man: 'yes',
      });
      let candidates = Array.isArray(search.body.candidates) ? search.body.candidates : [];
      if (!candidates.length) {
        const retry = await callBusiness('search_lyric', { keywords: title || hash, hash, duration: Math.round(durationMs / 1000) * 1000, man: 'no' });
        candidates = Array.isArray(retry.body.candidates) ? retry.body.candidates : [];
      }
      let candidate = null;
      if (hash) {
        const h = hash.toLowerCase();
        candidate = candidates.find(function (c) { return String(c.hash || '').toLowerCase() === h; }) || null;
      }
      if (!candidate) candidate = candidates[0] || null;
      if (!candidate) {
        return { lrc: '', translation: '', romanization: '', wordByWord: '', lyrics: [] };
      }
      const id = candidate.id || candidate.kid;
      const accesskey = candidate.accesskey;
      if (!id || !accesskey) {
        return { lrc: '', translation: '', romanization: '', wordByWord: '', lyrics: [] };
      }
      // 2) 取 LRC（兼容普通歌词）和 KRC（逐词）
      let lrcRes = null;
      let krcRes = null;
      try {
        lrcRes = await callBusiness('lyric', { id, accesskey, fmt: 'lrc', decode: true, charset: 'utf8' });
      } catch (e) { lrcRes = null; }
      try {
        krcRes = await callBusiness('lyric', { id, accesskey, fmt: 'krc', decode: true, charset: 'utf8' });
      } catch (e) { krcRes = null; }
      let data = {};
      if (krcRes && krcRes.body && (krcRes.body.decodeContent || krcRes.body.content)) {
        data.krc = krcRes.body;
      } else if (lrcRes && lrcRes.body && lrcRes.body.decodeContent && lrcRes.body.contenttype === 0) {
        data.krc = lrcRes.body;
      }
      if (lrcRes && lrcRes.body) data.lrc = logic.firstOf(lrcRes.body.decodeContent, lrcRes.body.content) ? lrcRes.body : undefined;
      if (!data.krc && krcRes && krcRes.body) data.krc = krcRes.body;
      const out = logic.extractKugouLyrics(data, durationMs);
      return out;
    },

    async audio(input, options) {
      const song = logic.isRecord(input) ? input : {};
      const raw = logic.isRecord(song.raw) ? song.raw : {};
      const hash = logic.str(logic.firstOf(raw.hash, song.hash, song.id)).toUpperCase();
      if (!hash) return { ok: false, error: '缺少歌曲 hash', code: 'bad-request' };
      const quality = logic.str((options && options.quality) || song.quality || '128');
      const baseParams = { hash, quality };
      // 先把完整的 album 参数作为首选；若返回无地址，仅用 hash 再问一次（不携带可能不匹配的专辑 id）
      const variants = [];
      if (raw.albumId || raw.albumAudioId) {
        variants.push({ hash, quality, album_id: raw.albumId || '', album_audio_id: raw.albumAudioId || '' });
        variants.push({ hash, quality });
      } else {
        variants.push(baseParams);
      }
      let lastBody = null;
      for (const params of variants) {
        let body;
        try {
          ({ body } = await callBusiness('song_url', params));
        } catch (e) {
          // 上游返回非 200（含业务错误对象）时继续尝试下一个变体 / 旧接口兜底
          lastBody = lastBody || (e && e.body) || { error: (e && e.message) || String(e) };
          continue;
        }
        lastBody = body;
        const data = logic.isRecord(body.data) ? body.data : (Array.isArray(body.data) ? body.data[0] : {});
        const entry = Object.assign({}, data || {}, {
          url: logic.firstOf(data && data.play_url, data && data.playUrl, data && data.url, body.url, body.play_url, body.playUrl, ''),
          quality: (data && data.quality) || quality,
          freeTrialInfo: data && data.free_trial_info,
        });
        if (!entry.url) {
          // 没有地址但业务状态是“试听中”时，仍按要求返回 no-url，绝不拼接/伪造
          continue;
        }
        const normalized = logic.normalizeAudioEntry(entry, { quality }, Date.now());
        if (normalized) {
          // 如果是 hash_offset 试听，normalized.preview 已有起止；保留同时返回
          return normalized;
        }
      }
      /* 旧版移动端 playInfo 兜底（同原版 Folia kugouTransport.requestKugouLegacyPlayInfo）：
         当前 /song/url 拒绝某些 hash 时旧接口常还能给出播放地址。 */
      try {
        const legacy = await legacyPlayInfo(hash);
        /* 旧接口的 url 可能是字符串，backup_url 可能是数组或逗号拼接字符串：统一走多地址挑 https */
        const norm = logic.normalizeAudioEntry({
          url: legacy && legacy.url,
          backup_url: legacy && legacy.backup_url,
        }, { quality: 'standard' }, Date.now());
        if (norm && norm.url) {
          return norm;
        }
        if (legacy && (legacy.status === 0 || /付费|会员|购买/.test(String(legacy.error || '')))) {
          // 记下原因供最终提示用
          lastBody = lastBody || { error: legacy.error || '' };
        }
      } catch (e) { /* 忽略旧接口失败 */ }
      const reason = logic.str(logic.firstOf(
        lastBody && (lastBody.error_msg || lastBody.error || lastBody.msg),
        lastBody && lastBody.status === 2 ? '当前身份未返回完整播放地址（需登录或版权/会员限制）' : '',
        '当前身份未返回可用播放地址',
      ));
      const needsLogin = Boolean(lastBody && Number(lastBody.status) === 2);
      return {
        ok: false,
        error: '酷狗音乐未返回播放地址：' + logic.redact(reason),
        code: needsLogin ? 'no-url' : 'no-url',
        ...(needsLogin ? { loginHint: true } : {}),
      };
    },
  };

  return provider;
}

module.exports = { createKugouProvider, createRealApi, createDeviceCookies, withTimeout };
