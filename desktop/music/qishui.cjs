'use strict';
/*
 * desktop/music/qishui.cjs — 汽水音乐 provider（基于 qishui-music-api 车机协议）
 * ----------------------------------------------------------------------------
 * 复用原版 Folia 用的同一套库（qishui-music-api@0.2.2）：
 *   - 公共读取走公开 client token；账号操作走 ticket-guard 会话；
 *   - 登录：login_qr_key → login_qr_create(imageUrl) → 轮询 login_qr_check；
 *   - 搜索 / 歌词（KRC 逐词）/ 音频（明文 standard 档；preview 片段带 clipStartMs）。
 * 会话使用 store.cjs（safeStorage 加密）持久化；不读取也不复用 Folia 的账号数据。
 */

const logic = require('./logic.cjs');

const DEFAULT_TIMEOUT_MS = 20000;

function isRecord(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
function str(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }

/* --------------------------------------------------------------------------
 * KRC（汽水 / 酷狗 JSON 行格式）解析：
 *   [startMs,durationMs]<offsetMs,durMs,flag>字<offsetMs,durMs,flag>字...
 * 也兼容 [mm:ss.xx] 普通 LRC 行（无逐词）。
 * ------------------------------------------------------------------------ */
function parseQishuiKrc(text, durationMs) {
  const raw = String(text || '').replace(/\u0000/g, '').replace(/\r/g, '');
  const rows = raw.split('\n');
  const lines = [];
  for (const row of rows) {
    const s = row.trim();
    if (!s) continue;
    const m = /^\[(\d+),(\d+)\](.*)$/.exec(s);
    if (!m) {
      // 可能是普通 LRC 行：交给 logic.parseLrc 统一处理
      continue;
    }
    const startMs = Number(m[1]);
    const durMs = Number(m[2]) || 0;
    const body = m[3] || '';
    const words = [];
    let textOut = '';
    const re = /<(\d+),(\d+),\d+>([^<]*)/g;
    let wm;
    while ((wm = re.exec(body))) {
      const off = Number(wm[1]);
      const wdur = Number(wm[2]);
      const wt = wm[3] || '';
      if (wt) {
        words.push({ t: Math.max(0, off) / 1000, d: Math.max(0, wdur) / 1000, text: wt });
        textOut += wt;
      }
    }
    if (!words.length) {
      const plain = body.replace(/<[^>]*>/g, '').trim();
      if (plain) lines.push({ startMs, endMs: startMs + Math.max(1000, durMs), text: plain, words: [] });
      continue;
    }
    const textLine = textOut.trim();
    if (!textLine) continue;
    lines.push({
      startMs,
      endMs: startMs + Math.max(500, durMs || (words[words.length - 1].t + words[words.length - 1].d) * 1000),
      text: textLine,
      words: words.map((w) => ({ t: w.t, d: w.d, text: w.text })),
    });
  }
  lines.sort((a, b) => a.startMs - b.startMs);
  // 若一条逐词都没有：回退用普通 LRC 解析（内容可能是 [mm:ss.xx] 行）
  if (!lines.length) {
    const lrcLines = logic.parseLrc ? logic.parseLrc(raw, durationMs) : [];
    return {
      lrc: raw,
      wordByWord: '',
      translation: '',
      romanization: '',
      lyrics: (lrcLines || []).map((l) => ({ startMs: num(l.startMs, 0), endMs: num(l.endMs, num(l.startMs, 0) + 1500), text: str(l.text) })),
    };
  }
  const lrc = lines.map((l) => {
    const mm = Math.floor(l.startMs / 60000), ss = (l.startMs - mm * 60000) / 1000;
    return '[' + String(mm).padStart(2, '0') + ':' + (ss < 10 ? '0' : '') + ss.toFixed(2) + ']' + l.text;
  }).join('\n');
  return {
    lrc,
    wordByWord: raw,
    translation: '',
    romanization: '',
    lyrics: lines.map((l) => ({
      startMs: l.startMs, endMs: l.endMs, text: l.text,
      ...(l.words.length ? { words: l.words.map((w) => ({ t: w.t, d: w.d, text: w.text })) } : {}),
    })),
  };
}

function createQishuiProvider(deps) {
  const d = deps || {};
  const sessionStore = d.sessionStore || null;
  const timeoutMs = d.timeoutMs || DEFAULT_TIMEOUT_MS;
  const logger = d.logger || console;
  const fetchFn = d.fetch || globalThis.fetch;
  const apiFactory = d.apiFactory || null;

  let pkg = null, pkgErr = '';
  let api = null;
  let deviceId = '';
  let current = null;
  let revision = 0;
  let loggedIn = false;
  let user = null;
  let memOnly = false;
  let sessionLoaded = false;

  function logWarn(msg) { try { logger.warn('[Music:Qishui] ' + logic.redact(msg)); } catch (e) {} }

  function loadPkg() {
    if (pkg) return pkg;
    if (pkgErr) throw new Error(pkgErr);
    try {
      if (apiFactory) { pkg = apiFactory; return pkg; }
      pkg = require('qishui-music-api');
      return pkg;
    } catch (e) { pkgErr = logic.redact(e && e.message || String(e)); throw e; }
  }

  const sessionsRepo = {
    get deviceId() { return deviceId; },
    get revision() { return revision; },
    get() { return current; },
    set(v) { current = v || null; revision += 1; loggedIn = Boolean(current && current.ticket); user = current && current.user ? current.user : null; persist(); },
    clear() { current = null; revision += 1; loggedIn = false; user = null; persist(); },
  };

  function persist() {
    if (!sessionStore || memOnly) return;
    try {
      const r = sessionStore.save('qishui', { deviceId, account: current });
      if (!r || !r.saved) { memOnly = true; logWarn('session kept in memory only'); }
    } catch (e) { memOnly = true; }
  }

  function ensureSession() {
    if (sessionLoaded) return;
    sessionLoaded = true;
    const p = loadPkg();
    let loaded = null;
    if (sessionStore) {
      try {
        const r = sessionStore.load('qishui');
        if (r && r.found && isRecord(r.session)) loaded = r.session;
      } catch (e) { /* 读取失败按无会话处理 */ }
    }
    deviceId = loaded && p.isQishuiDeviceId(loaded.deviceId) ? loaded.deviceId : p.createQishuiDeviceId();
    if (loaded && loaded.account && isRecord(loaded.account)) {
      current = loaded.account;
      loggedIn = Boolean(current.ticket);
      user = current.user || null;
    }
    if (!loaded) persist();
  }

  function getApi() {
    if (api) return api;
    const p = loadPkg();
    ensureSession();
    api = p.createQishuiApi({
      deviceId,
      sessions: sessionsRepo,
      fetch: (url, opts) => fetchFn(url, opts),
      log: () => {},
      warn: (m) => logWarn(String(m || '')),
    });
    return api;
  }

  function normCover(display) {
    const cv = display && display.cover_url;
    if (!cv) return '';
    if (typeof cv === 'string') return cv;
    const urls = Array.isArray(cv.urls) ? cv.urls : [];
    const u = urls.find((x) => typeof x === 'string' && /^https:\/\//.test(x));
    if (!u) return '';
    /* 原版 Folia 的拼接规则：基础 URL 以 `/` 结尾且带 uri 时，拼 `${base}${uri}~${template_prefix}-image.image` */
    const uri = typeof cv.uri === 'string' ? cv.uri : '';
    const prefix = typeof cv.template_prefix === 'string' ? cv.template_prefix : '';
    if (uri && /\/$/.test(u)) return u + uri + (prefix ? `~${prefix}-image.image` : '');
    return u;
  }

  function normalizeTrack(t) {
    const raw = isRecord(t) ? t : {};
    const base = isRecord(raw.base_info) ? raw.base_info : (isRecord(raw) ? raw : {});
    const rel = isRecord(raw.related_info) ? raw.related_info : {};
    const disp = isRecord(raw.display_info) ? raw.display_info : {};
    const artists = Array.isArray(rel.artist_links) ? rel.artist_links
      : Array.isArray(rel.artists) ? rel.artists : [];
    const names = artists.map((a) => str(a && (a.name || a.simple_display_name || a.nickname))).filter(Boolean);
    const album = isRecord(rel.album_link) ? rel.album_link : (isRecord(rel.album) ? rel.album : {});
    const id = str(base.id || raw.id);
    return {
      provider: 'qishui',
      id,
      title: str(base.name || raw.name),
      artist: names.join(' / '),
      album: str(album.name),
      durationMs: num(base.duration_ms || base.duration, 0),
      coverUrl: normCover(disp),
      available: true,
    };
  }

  const provider = {
    id: 'qishui',
    name: '汽水音乐',
    requiresAccount: false,

    status() {
      let available = true, err = '';
      try { loadPkg(); } catch (e) { available = false; err = logic.redact(e && e.message || String(e)); }
      try { ensureSession(); } catch (e) { /* 保持不可用状态 */ }
      return {
        id: 'qishui',
        name: provider.name,
        available,
        requiresAccount: false,
        loggedIn: Boolean(loggedIn),
        ...(loggedIn && user && user.nickname ? { user: { nickname: String(user.nickname) } } : {}),
        capabilities: {
          search: available,
          lyrics: available,
          playback: available,
          playbackRequiresLogin: true,
          qrLogin: available,
          wordByWordLyrics: available,
          translation: true,
          romanization: false,
        },
        ...(available ? {} : { error: err || 'qishui-music-api 不可用' }),
      };
    },

    async loginStart() {
      const a = getApi();
      const kr = await a.request('login_qr_key', {});
      if (!kr || !kr.ok || !kr.data || !kr.data.key) {
        throw new Error('汽水登录二维码 key 获取失败：' + logic.redact((kr && kr.error && kr.error.message) || 'unknown'));
      }
      const key = kr.data.key;
      const qr = await a.request('login_qr_create', { key });
      const img = qr && qr.ok && qr.data && qr.data.imageUrl ? String(qr.data.imageUrl) : '';
      return { provider: 'qishui', key, img: img || undefined, intervalMs: 2000, ttlMs: 300000 };
    },

    async loginPoll(key) {
      const a = getApi();
      const k = String(key || '');
      if (!/^[a-f0-9]{32}$/.test(k)) return { state: 'expired', message: '二维码已失效' };
      const r = await a.request('login_qr_check', { key: k });
      if (!r || !r.ok) {
        const st = r && r.error && r.error.stage;
        if (st === 'ticket' || st === 'access-code' || st === 'account') {
          return { state: 'error', message: '汽水登录确认失败：' + logic.redact(r.error.message || '') };
        }
        return { state: 'waiting', message: '汽水登录状态查询失败，重试中' };
      }
      const data = r.data || {};
      const st = String(data.state || '');
      if (st === 'confirmed') {
        const sess = sessionsRepo.get();
        loggedIn = Boolean(sess && sess.ticket);
        return { state: 'confirmed', message: '登录成功', ...(loggedIn && sess.user && sess.user.nickname ? { user: { nickname: String(sess.user.nickname) } } : {}) };
      }
      if (st === 'scanned') return { state: 'scanned', message: '已扫码，请在手机上确认' };
      if (st === 'waiting') return { state: 'waiting', message: '等待扫码' };
      if (st === 'expired') return { state: 'expired', message: '二维码已过期' };
      if (st === 'refused' || st === 'error') return { state: 'error', message: '已在手机上拒绝登录' };
      return { state: 'waiting', message: '等待扫码' };
    },

    async logout() {
      try { if (api) await api.request('logout', {}); } catch (e) { /* 忽略上游登出错误 */ }
      sessionsRepo.clear();
      return { loggedOut: true };
    },

    async search(input) {
      const q = logic.buildSearchQuery(input);
      if (!q.query) throw Object.assign(new Error('搜索关键词为空'), { code: 'bad-request' });
      const a = getApi();
      const r = await a.request('search', { query: q.query, limit: Math.min(q.limit || 20, 50), offset: 0 });
      if (!r || !r.ok) throw Object.assign(new Error('汽水搜索失败：' + logic.redact((r && r.error && r.error.message) || 'unknown')), { code: 'upstream' });
      const items = Array.isArray(r.data && r.data.items) ? r.data.items.map(normalizeTrack).filter((x) => x.id) : [];
      return { items, query: q.query, limit: q.limit };
    },

    async lyrics(input) {
      const song = isRecord(input) ? input : {};
      const id = str(song.id || (song.raw && song.raw.id));
      if (!/^\d{1,30}$/.test(id)) return { lrc: '', translation: '', romanization: '', wordByWord: '', lyrics: [] };
      const a = getApi();
      const r = await a.request('lyrics', { id });
      if (!r || !r.ok) return { lrc: '', translation: '', romanization: '', wordByWord: '', lyrics: [] };
      const data = isRecord(r.data) ? r.data : {};
      const ent = isRecord(data.lyric_entity) ? data.lyric_entity : {};
      const content = typeof ent.content === 'string' ? ent.content : '';
      if (!content.trim()) return { lrc: '', translation: '', romanization: '', wordByWord: '', lyrics: [] };
      const parsed = parseQishuiKrc(content, num(song.durationMs, 0));
      // 翻译：lang_translations 取一份（与主歌词按时间戳对齐）
      let trans = '';
      const lt = isRecord(data.lang_translations) ? data.lang_translations : {};
      const firstTrans = lt['zh-CN'] || lt['zh-Hans-CN'] || Object.values(lt)[0];
      if (isRecord(firstTrans) && typeof firstTrans.content === 'string') {
        const tp = parseQishuiKrc(firstTrans.content, 0);
        const map = new Map();
        tp.lyrics.forEach((l) => map.set(l.startMs, l.text));
        const pairs = parsed.lyrics.map((l) => {
          const t = map.get(l.startMs);
          return t ? '[' + String(Math.floor(l.startMs / 60000)).padStart(2, '0') + ':' + ((l.startMs % 60000) / 1000).toFixed(2).padStart(5, '0') + ']' + t : '';
        }).filter(Boolean);
        trans = pairs.join('\n');
      }
      return {
        lrc: parsed.lrc, translation: trans, romanization: '', wordByWord: parsed.wordByWord,
        lyrics: parsed.lyrics.map((l) => ({
          startMs: l.startMs, endMs: l.endMs, text: l.text,
          ...(l.words && l.words.length ? { words: l.words } : {}),
        })),
      };
    },

    async audio(input, options) {
      const song = isRecord(input) ? input : {};
      const id = str(song.id || (song.raw && song.raw.id));
      if (!/^\d{1,30}$/.test(id)) return { ok: false, error: '缺少汽水歌曲 id', code: 'bad-request' };
      const quality = str((options && options.quality) || song.quality || 'standard');
      const a = getApi();
      const r = await a.request('audio', { id, quality: ['standard', 'high', 'lossless', 'hires'].includes(quality) ? quality : 'standard' });
      if (!r || !r.ok) {
        const err = r && r.error ? r.error : {};
        const code = err.code || 'no-url';
        /* 未登录时车机接口常返回 not-playable / "no player information"：同样提示先扫码登录 */
        if (code === 'auth-required' || (!loggedIn && /player information|not-playable/i.test(String(err.message || '')))) {
          return { ok: false, error: '汽水音乐播放地址需要登录后获取（请到「账号 / 登录」扫码）', code: 'login-required', loginHint: true };
        }
        if (code === 'unsupported') {
          return { ok: false, error: '汽水音乐仅返回了受保护音频（不支持解密），无法导入此曲', code: 'no-url' };
        }
        return { ok: false, error: '汽水音乐未返回播放地址：' + logic.redact(err.message || '未知'), code: 'no-url' };
      }
      const data = r.data || {};
      const url = str(data.url);
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: '汽水音乐返回了无效播放地址', code: 'no-url' };
      const out = { ok: true, provider: 'qishui', url, quality: str(data.quality) || 'standard' };
      if (data.expiresAt) out.expiresAt = Number(data.expiresAt) || undefined;
      if (data.mime) out.mime = String(data.mime);
      if (data.preview) {
        const startMs = Math.max(0, num(data.clipStartMs, 0));
        out.preview = { startMs, endMs: startMs + 0 }; // 片段终点由播放/导入侧按试听时长处理
        // 保留原始质量/试听标记；endMs=0 表示未给出终点，导入层只按 start 作为起点
      }
      return out;
    },
  };

  return provider;
}

module.exports = { createQishuiProvider, parseQishuiKrc };
