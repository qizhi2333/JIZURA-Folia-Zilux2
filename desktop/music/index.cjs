'use strict';
/*
 * desktop/music/index.cjs
 * 音乐平台导入主进程服务：创建 providers、管理登录二维码轮询、暴露统一的 IPC 处理器。
 * 纯 Node 可测：不直接 require electron。electron 适配在 desktop/music.js。
 *
 * 统一 handler 返回 { ok:true, ... } / { ok:false, error, code? }，绝不抛未捕获异常。
 */

const logic = require('./logic.cjs');
const neteaseMod = require('./netease.cjs');
const qqMod = require('./qq.cjs');
const kugouMod = require('./kugou.cjs');
const qishuiMod = require('./qishui.cjs');

const LOGIN_POLL_DEFAULT_MS = 2000;
const LOGIN_POLL_MAX_MS = 180000;
const PROVIDER_ORDER = ['netease', 'qq', 'kugou', 'qishui'];

/**
 * 创建服务实例。
 * @param {object} deps
 *   sessionStore  必须：{ save, load, remove, exists }
 *   providers     可选：{ netease, qq, kugou } 注入替身；未给出时用真实 provider
 *   loaders       可选：{ netease, qq, kugou } 真实包加载器（测试时替换）
 *   fetch         可选：用于 xeapi 公钥请求的自定义 fetch（保留）
 *   logger        可选
 *   setTimeout/clearTimeout/now 可选：轮询定时注入（测试）
 *   pollMinMs     可选：轮询最小间隔（测试可设更小）
 *   pollMaxMs     可选：单个登录会话最长轮询时长
 */
function createMusicService(deps) {
  const d = deps || {};
  if (!d.sessionStore) throw new Error('createMusicService requires sessionStore');
  const sessionStore = d.sessionStore;
  const logger = d.logger || console;
  const now = d.now || Date.now;
  const setTimer = d.setTimeout || setTimeout;
  const clearTimer = d.clearTimeout || clearTimeout;
  const pollMaxMs = d.pollMaxMs || LOGIN_POLL_MAX_MS;
  const pollMinMs = d.pollMinMs || 300;

  let providers = d.providers || null;
  if (!providers) {
    const shared = { sessionStore, logger, timeoutMs: d.timeoutMs, fetch: d.fetch };
    providers = {
      netease: neteaseMod.createNeteaseProvider(Object.assign({ api: neteaseMod.createRealApi() }, shared)),
      qq: qqMod.createQqProvider(Object.assign({ api: qqMod.createRealApi() }, shared)),
      kugou: kugouMod.createKugouProvider(Object.assign({ api: kugouMod.createRealApi() }, shared)),
      qishui: qishuiMod.createQishuiProvider(Object.assign({}, shared)),
    };
  }
  // 固定顺序
  const ordered = PROVIDER_ORDER.map(function (id) { return providers[id]; }).filter(Boolean);
  const byId = {};
  for (const p of ordered) byId[p.id] = p;

  // 登录轮询状态：key -> { providerId, inFlight, timer, startedAt, stopped, attempts, last, key, intervalMs, ttlMs, waiters }
  const sessions = new Map();

  function safeError(e, fallbackCode) {
    return {
      ok: false,
      error: logic.redact((e && e.message) || String(e || 'unknown error')),
      ...(e && e.code ? { code: String(e.code) } : fallbackCode ? { code: fallbackCode } : {}),
    };
  }

  function requireProvider(id) {
    const p = byId[String(id || '')];
    if (!p) {
      const err = new Error('未知音乐平台: ' + String(id || ''));
      err.code = 'unknown-provider';
      throw err;
    }
    return p;
  }

  function status() {
    return {
      ok: true,
      providers: ordered.map(function (p) {
        try {
          const s = p.status();
          // 双重保险：只透出白名单字段，不带任何凭据
          return {
            id: p.id,
            name: p.name,
            available: Boolean(s.available),
            requiresAccount: Boolean(s.requiresAccount),
            loggedIn: Boolean(s.loggedIn),
            ...(s.user && s.user.nickname ? { user: { nickname: String(s.user.nickname) } } : {}),
            capabilities: s.capabilities || {},
            ...(s.error ? { error: logic.redact(s.error) } : {}),
          };
        } catch (e) {
          return {
            id: p.id,
            name: p.name || p.id,
            available: false,
            requiresAccount: false,
            loggedIn: false,
            capabilities: {},
            error: logic.redact((e && e.message) || 'status failed'),
          };
        }
      }),
    };
  }

  /* ------------------------------ 登录轮询 ------------------------------ */

  function publicLoginState(entry) {
    if (!entry) return null;
    return {
      provider: entry.providerId,
      key: entry.key,
      state: entry.last.state,
      message: entry.last.message || '',
      ...(entry.last.user ? { user: entry.last.user } : {}),
      attempts: entry.attempts,
      expiresAt: entry.expiresAt,
    };
  }

  function stopPolling(key, reason) {
    const entry = sessions.get(key);
    if (!entry) return;
    entry.stopped = true;
    if (entry.timer) { try { clearTimer(entry.timer); } catch (e) {} entry.timer = null; }
    if (reason && !entry.last.terminal) entry.last = { state: entry.last.state, message: entry.last.message };
  }

  function schedule(entry, delay) {
    if (entry.stopped) return;
    if (entry.timer) { try { clearTimer(entry.timer); } catch (e) {} entry.timer = null; }
    entry.timer = setTimer(function () {
      entry.timer = null;
      tick(entry).catch(function (e) {
        try { logger.warn('[Music] poll tick failed: ' + logic.redact((e && e.message) || 'error')); } catch (e2) {}
      });
    }, Math.max(pollMinMs, Number(delay) || entry.intervalMs || LOGIN_POLL_DEFAULT_MS));
    if (entry.timer && typeof entry.timer.unref === 'function') entry.timer.unref();
  }

  async function tick(entry) {
    if (entry.stopped || entry.inFlight) return;
    if (now() >= entry.expiresAt) {
      entry.last = { state: 'expired', message: '登录二维码已过期' };
      entry.last.terminal = true;
      stopPolling(entry.key);
      return;
    }
    entry.inFlight = true;
    entry.attempts += 1;
    let result;
    try {
      const provider = requireProvider(entry.providerId);
      result = await provider.loginPoll(entry.key);
      if (!result || typeof result !== 'object') result = { state: 'waiting' };
    } catch (e) {
      // 一次网络失败不立刻判死：保持等待状态并计数，连续失败过多则标 error
      entry.consecutiveErrors = (entry.consecutiveErrors || 0) + 1;
      result = entry.consecutiveErrors >= 5
        ? { state: 'error', message: logic.redact((e && e.message) || '轮询失败'), terminal: true }
        : { state: entry.last.state === 'scanned' ? 'scanned' : 'waiting', message: '轮询暂时失败，重试中' };
    } finally {
      entry.inFlight = false;
    }
    if (!entry.consecutiveErrors || result.state === 'waiting' || result.state === 'scanned') {
      if (!result.message || !/重试中/.test(result.message)) entry.consecutiveErrors = 0;
    }
    const terminal = ['confirmed', 'expired', 'refused', 'error'].includes(result.state);
    entry.last = {
      state: result.state,
      message: result.message || '',
      ...(result.user ? { user: result.user } : {}),
      ...(terminal ? { terminal: true } : {}),
    };
    if (terminal) {
      entry.stopped = true;
    } else if (!entry.stopped) {
      schedule(entry, entry.intervalMs);
    }
  }

  function sweepExpired() {
    const t = now();
    for (const [key, entry] of sessions) {
      if (entry.stopped && t - entry.startedAt > 10 * 60 * 1000) sessions.delete(key);
    }
  }

  /**
   * 登录开始：创建二维码并启动后台轮询（每个 key 最多一个 in-flight 请求）。
   * 返回 { ok:true, provider, key, img?, url?, intervalMs, ttlMs }；
   * 二维码图片（dataURL）只在返回对象里给渲染层用于展示，不落盘、不写日志。
   */
  async function loginStartImpl(payload) {
    const input = logic.isRecord(payload) ? payload : { provider: payload };
    const provider = requireProvider(input.provider || input.providerId);
    sweepExpired();
    // 同一平台只保留一个活跃二维码：新码开始前停掉旧码轮询（避免并发）
    for (const [key, entry] of sessions) {
      if (entry.providerId === provider.id && !entry.stopped) stopPolling(key, 'replaced');
    }
    const startedAt = now();
    const res = await provider.loginStart();
    const ttlMs = Math.min(Number(res.ttlMs) || 180000, pollMaxMs);
    const intervalMs = Math.max(pollMinMs, Number(res.intervalMs) || LOGIN_POLL_DEFAULT_MS);
    const key = String(res.key || '');
    if (!key) throw Object.assign(new Error('登录流程未返回 key'), { code: 'bad-response' });
    const entry = {
      providerId: provider.id,
      key,
      startedAt,
      expiresAt: startedAt + ttlMs,
      intervalMs,
      attempts: 0,
      inFlight: false,
      consecutiveErrors: 0,
      stopped: false,
      timer: null,
      last: { state: 'waiting', message: '请使用手机扫码登录' },
    };
    sessions.set(key, entry);
    if (d.autoPoll !== false) schedule(entry, intervalMs);
    return {
      ok: true,
      provider: provider.id,
      key,
      ...(res.img ? { img: res.img } : {}),
      ...(res.url ? { url: res.url } : {}),
      ...(res.channel ? { channel: res.channel } : {}),
      intervalMs,
      ttlMs,
    };
  }

  /**
   * 查询扫码状态：返回最近一次后台轮询结果；若还没有结果且允许，立刻触发一次轮询（受 inFlight 保护）。
   * key 不存在则返回 { ok:false, code:'unknown-key' }。
   */
  async function loginPollImpl(payload) {
    const input = logic.isRecord(payload) ? payload : {};
    const key = String(input.key || '');
    const entry = sessions.get(key);
    if (!entry) {
      return { ok: false, error: '登录会话不存在或已结束', code: 'unknown-key' };
    }
    if (input.provider && input.provider !== entry.providerId) {
      return { ok: false, error: '登录会话与平台不匹配', code: 'provider-mismatch' };
    }
    if (!entry.stopped && !entry.inFlight && entry.attempts === 0) {
      await tick(entry);
    }
    return { ok: true, ...publicLoginState(entry) };
  }

  /** 取消登录（关闭二维码弹窗时调用）。幂等。 */
  async function loginCancelImpl(payload) {
    const input = logic.isRecord(payload) ? payload : {};
    const key = String(input.key || '');
    if (key) {
      const entry = sessions.get(key);
      if (entry && !entry.stopped) {
        stopPolling(key, 'cancelled');
        entry.last = { state: 'cancelled', message: '已取消登录' };
      }
      sessions.delete(key);
    }
    return { ok: true };
  }

  async function logoutImpl(payload) {
    const input = logic.isRecord(payload) ? payload : { provider: payload };
    const provider = requireProvider(input.provider || input.providerId);
    // 清掉该平台所有二维码轮询
    for (const [key, entry] of sessions) {
      if (entry.providerId === provider.id) { stopPolling(key, 'logout'); sessions.delete(key); }
    }
    await provider.logout();
    return { ok: true, provider: provider.id };
  }

  async function searchImpl(payload) {
    const input = logic.isRecord(payload) ? payload : {};
    const provider = requireProvider(input.provider || input.providerId);
    const q = logic.buildSearchQuery(input);
    if (!q.query) return { ok: false, error: '请输入歌手或歌名', code: 'bad-request' };
    const res = await provider.search(Object.assign({}, input, q));
    const items = Array.isArray(res && res.items) ? res.items.map(sanitizeSongCandidate) : [];
    return { ok: true, provider: provider.id, query: q.query, items };
  }

  /** 候选条目只透出契约字段，内部 raw 留在主进程（audio 可在主进程侧用 raw 信息；渲染层选择时传回 id 即可）。 */
  function sanitizeSongCandidate(item) {
    const out = {
      provider: item.provider,
      id: String(item.id),
      title: item.title || '',
      artist: item.artist || '',
      album: item.album || '',
      durationMs: Number(item.durationMs) || 0,
    };
    if (item.coverUrl) out.coverUrl = item.coverUrl;
    if (item.available !== undefined) out.available = Boolean(item.available);
    if (item.preview !== undefined) out.preview = Boolean(item.preview);
    if (item.raw && item.provider === 'kugou') {
      // 酷狗取歌词/音频需要 albumId / albumAudioId；这些是公开目录 id，不是凭据
      if (item.raw.albumId) out.albumId = String(item.raw.albumId);
      if (item.raw.albumAudioId) out.albumAudioId = String(item.raw.albumAudioId);
    }
    if (item.raw && item.provider === 'qq') {
      if (item.raw.mid) out.mid = String(item.raw.mid);
      if (item.raw.mediaMid) out.mediaMid = String(item.raw.mediaMid);
    }
    return out;
  }

  /**
   * 把渲染层传来的 song（可能只有 {provider,id,title,artist,...}）补全为 provider 需要的字段：
   * 若 id 为酷狗 hash 或 QQ mid，直接可用；若带 albumId/albumAudioId/mid 则直传。
   */
  function normalizeSongInput(providerId, song) {
    const s = logic.isRecord(song) ? song : {};
    const raw = logic.isRecord(s.raw) ? s.raw : {};
    const out = Object.assign({}, s, { provider: providerId });
    out.id = String(logic.firstOf(s.id, s.songId, raw.id) || '');
    if (providerId === 'netease') {
      out.id = String(logic.firstOf(s.id, raw.id, s.song && s.song.id) || '');
    } else if (providerId === 'qq') {
      const mid = logic.str(logic.firstOf(raw.mid, s.mid, s.songmid, raw.mediaMid, s.mediaMid, s.id));
      out.id = mid;
      out.mid = mid;
      out.raw = Object.assign({}, raw, {
        mid,
        mediaMid: logic.str(logic.firstOf(raw.mediaMid, s.mediaMid, '')),
        songId: logic.str(logic.firstOf(raw.songId, s.songId, '')),
      });
    } else if (providerId === 'kugou') {
      const hash = String(logic.firstOf(raw.hash, s.hash, s.id) || '').toUpperCase();
      out.id = hash;
      out.hash = hash;
      out.raw = Object.assign({}, raw, {
        hash,
        albumId: logic.str(logic.firstOf(raw.albumId, s.albumId, '')),
        albumAudioId: logic.str(logic.firstOf(raw.albumAudioId, s.albumAudioId, '')),
      });
    }
    return out;
  }

  async function lyricsImpl(payload) {
    const input = logic.isRecord(payload) ? payload : {};
    const provider = requireProvider(input.provider || input.providerId);
    const song = normalizeSongInput(provider.id, input.song || input);
    if (!song.id) return { ok: false, error: '缺少歌曲标识', code: 'bad-request' };
    const res = await provider.lyrics(song);
    const out = {
      ok: true,
      provider: provider.id,
      lrc: String((res && res.lrc) || ''),
      translation: String((res && res.translation) || ''),
      romanization: String((res && res.romanization) || ''),
      wordByWord: String((res && res.wordByWord) || ''),
      lyrics: Array.isArray(res && res.lyrics) ? res.lyrics : [],
    };
    return out;
  }

  async function audioImpl(payload) {
    const input = logic.isRecord(payload) ? payload : {};
    const provider = requireProvider(input.provider || input.providerId);
    const song = normalizeSongInput(provider.id, input.song || input);
    if (!song.id) return { ok: false, error: '缺少歌曲标识', code: 'bad-request' };
    const options = logic.isRecord(input.options) ? input.options : { quality: input.quality };
    const res = await provider.audio(song, options);
    if (!res || res.ok === false) {
      return { ok: false, error: logic.redact((res && res.error) || '未获取到播放地址'), code: (res && res.code) || 'no-url', ...(res && res.loginHint ? { loginHint: true } : {}) };
    }
    if (!res.url) return { ok: false, error: logic.redact((res && res.error) || '未获取到播放地址'), code: 'no-url' };
    const out = { ok: true, provider: provider.id, url: res.url, quality: res.quality || 'unknown' };
    if (res.expiresAt) out.expiresAt = res.expiresAt;
    if (res.mime) out.mime = res.mime;
    if (res.preview) out.preview = { startMs: Number(res.preview.startMs) || 0, endMs: Number(res.preview.endMs) || 0 };
    return out;
  }

  /** 清理所有轮询定时器（应用退出/测试结束时调用）。 */
  function dispose() {
    for (const [key, entry] of sessions) {
      stopPolling(key, 'dispose');
      sessions.delete(key);
    }
  }

  return {
    status,
    loginStart: guard('loginStart', loginStartImpl),
    loginPoll: guard('loginPoll', loginPollImpl),
    loginCancel: guard('loginCancel', loginCancelImpl),
    logout: guard('logout', logoutImpl),
    search: guard('search', searchImpl),
    lyrics: guard('lyrics', lyricsImpl),
    audio: guard('audio', audioImpl),
    dispose,
    providers: byId,
    _sessions: sessions,
  };
}

/** service 层兜底：无论直接调用还是经 IPC，方法永远 resolve 为 {ok:true}/{ok:false,error,code?}。 */
function guard(name, fn) {
  return async function (payload) {
    try {
      return await fn(payload === undefined ? {} : payload);
    } catch (e) {
      const message = logic.redact((e && e.message) || String(e || 'unknown error'));
      return { ok: false, error: message, ...(e && e.code ? { code: String(e.code) } : {}) };
    }
  };
}

/**
 * 注册 IPC：每个 handler 包 try/catch，保证永远 resolve 为 {ok:true,...}/{ok:false,error,code?}。
 * channel 名称遵循用户要求：music:status、music:login-start、music:login-poll、music:logout、
 * music:search、music:lyrics、music:audio、music:cancel。
 */
function registerIpc(music, ipcMain, logger, hooks) {
  const onCancel = hooks && typeof hooks.onCancel === 'function' ? hooks.onCancel : null;
  function wrap(fn) {
    return async function (_evt, payload) {
      try {
        return await fn(payload === undefined ? {} : payload, _evt);
      } catch (e) {
        const code = e && e.code ? String(e.code) : undefined;
        return { ok: false, error: logic.redact((e && e.message) || String(e)), ...(code ? { code } : {}) };
      }
    };
  }
  ipcMain.handle('music:status', wrap(function () { return music.status(); }));
  ipcMain.handle('music:login-start', wrap(function (p) { return music.loginStart(p); }));
  ipcMain.handle('music:login-poll', wrap(function (p) { return music.loginPoll(p); }));
  ipcMain.handle('music:logout', wrap(function (p) { return music.logout(p); }));
  ipcMain.handle('music:search', wrap(function (p) { return music.search(p); }));
  ipcMain.handle('music:lyrics', wrap(function (p) { return music.lyrics(p); }));
  ipcMain.handle('music:audio', wrap(function (p) { return music.audio(p); }));
  ipcMain.handle('music:cancel', wrap(function (p, evt) {
    if (onCancel) { try { onCancel(p, evt); } catch (e) {} }
    return music.loginCancel(p);
  }));
}

module.exports = {
  createMusicService,
  registerIpc,
  registerIpcLegacy: registerIpc,
  PROVIDER_ORDER,
  LOGIN_POLL_DEFAULT_MS,
  LOGIN_POLL_MAX_MS,
};
