'use strict';
/*
 * desktop/music/logic.cjs
 * 纯逻辑：不 require electron，不碰磁盘/网络，方便在纯 Node 下直接自测。
 */

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;

function isRecord(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function str(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function num(v, fallback) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function firstOf() {
  for (let i = 0; i < arguments.length; i += 1) {
    const v = arguments[i];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function toHttps(url) {
  const s = str(url);
  if (!s) return '';
  if (/^http:\/\//i.test(s)) return 'https://' + s.slice(7);
  return s;
}

/* ------------------------------------------------------------------ *
 * 搜索查询拼接
 * ------------------------------------------------------------------ */

/**
 * 归一化搜索入参：支持 { query } 或 { artist, title }，artist/title 用空格拼成 query。
 */
function buildSearchQuery(input) {
  const src = isRecord(input) ? input : {};
  const parts = [];
  const artist = str(src.artist);
  const title = str(src.title);
  if (artist) parts.push(artist);
  if (title) parts.push(title);
  let query = str(src.query);
  if (!query && parts.length) query = parts.join(' ');
  else if (query && parts.length && !query.includes(parts[0])) {
    // query 和 artist/title 同时给出时，若 query 未包含它们，则以拼接结果为准
    query = parts.join(' ') + ' ' + query;
  }
  query = query.replace(/\s+/g, ' ').trim();
  let limit = num(src.limit, DEFAULT_LIMIT);
  limit = Math.floor(Math.min(MAX_LIMIT, Math.max(1, limit)));
  const pageRaw = num(isRecord(src) && src.page !== undefined ? src.page : 1, 1);
  const page = Math.max(1, Math.floor(pageRaw));
  return { query, artist, title, limit, page, offset: (page - 1) * limit };
}

function clampLimit(v) {
  const n = Math.floor(num(v, DEFAULT_LIMIT));
  return Math.min(MAX_LIMIT, Math.max(1, n));
}

/* ------------------------------------------------------------------ *
 * 歌手/专辑/时长 工具
 * ------------------------------------------------------------------ */

function normalizeArtistList(value) {
  let list = [];
  if (Array.isArray(value)) list = value;
  else if (isRecord(value)) list = [value];
  const names = [];
  for (const item of list) {
    let name = '';
    if (typeof item === 'string') name = item.trim();
    else if (isRecord(item)) name = str(firstOf(item.name, item.title, item.singername, item.artistName));
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function normalizeDurationMs(value) {
  const n = num(value, 0);
  if (!(n > 0)) return 0;
  // 上游普遍给秒（<= 3600*4），给毫秒的（> 100000）直接保留
  if (n > 100000) return Math.round(n);
  return Math.round(n * 1000);
}

/* ------------------------------------------------------------------ *
 * LRC / YRC / KRC 解析
 * ------------------------------------------------------------------ */

const TIME_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

function parseTimeTagParts(min, sec, frac) {
  const minutes = Number(min || 0);
  const seconds = Number(sec || 0);
  let ms = 0;
  const f = frac === undefined ? '' : String(frac);
  if (f.length === 1) ms = Number(f) * 100;
  else if (f.length === 2) ms = Number(f) * 10;
  else if (f.length >= 3) ms = Number(f.slice(0, 3));
  return minutes * 60000 + seconds * 1000 + ms;
}

function stripLrcMeta(line) {
  // 去掉行首所有 [xx:yy.zz] 和 [ar:..] 之类标签（只去 [key:value] 元数据）
  let s = String(line || '');
  const metaOnly = /^\[(ti|ar|al|au|by|offset|re|ve|length|id|hash|total|kana|language):[^\]]*\]$/i;
  let changed = true;
  while (changed) {
    changed = false;
    s = s.replace(/^\s+/, '');
    const m = /^\[([^\]]+)\]/.exec(s);
    if (m) {
      const inner = m[1];
      if (/^\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?$/.test(inner) || metaOnly.test('[' + inner + ']')) {
        s = s.slice(m[0].length);
        changed = true;
      }
    }
  }
  return s;
}

/**
 * 把 LRC 文本解析成行数组 [{startMs, endMs, text}]。
 * - 同一行多个时间标签会拆成多行；元数据标签忽略。
 * - 相邻行 startMs 相同则合并文本；endMs 取下一行 startMs（末行取时长或 startMs + 5000）。
 * - 返回按 startMs 升序。
 */
function parseLrc(text, durationMs) {
  const raw = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return [];
  const offsetMatch = /^\[offset:\s*([+-]?\d+)\]\s*$/im.exec(raw);
  const offset = offsetMatch ? Number(offsetMatch[1]) : 0;
  const entries = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    const trimmed = line.trim();
    if (/^\[(ti|ar|al|au|by|offset|re|ve|length|id|hash|total|kana|language):/i.test(trimmed) && !/\]\s*\[/.test(trimmed)) continue;
    const times = [];
    let rest = line;
    let m;
    TIME_TAG_RE.lastIndex = 0;
    while ((m = TIME_TAG_RE.exec(line)) !== null) {
      times.push(parseTimeTagParts(m[1], m[2], m[3]));
    }
    if (!times.length) continue;
    // 去掉所有时间标签后剩下的文字
    rest = line.replace(/^\s+/, '').replace(TIME_TAG_RE, '').trim();
    rest = stripLrcMeta(line);
    for (const t of times) entries.push({ startMs: Math.max(0, t + offset), text: rest });
  }
  entries.sort(function (a, b) { return a.startMs - b.startMs; });
  const lines = [];
  for (const e of entries) {
    const prev = lines[lines.length - 1];
    if (prev && prev.startMs === e.startMs) {
      if (e.text) prev.text = prev.text ? prev.text + ' ' + e.text : e.text;
    } else {
      lines.push({ startMs: e.startMs, endMs: undefined, text: e.text || '' });
    }
  }
  // 空文本行（间奏）保留但标记空字符串；过滤尾部完全空白的占位
  for (let i = 0; i < lines.length; i += 1) {
    const next = lines[i + 1];
    if (next && next.startMs > lines[i].startMs) lines[i].endMs = next.startMs;
    else lines[i].endMs = lines[i].startMs;
  }
  const last = lines[lines.length - 1];
  if (last && last.endMs === last.startMs) {
    const dur = num(durationMs, 0);
    last.endMs = dur > last.startMs ? dur : last.startMs + 5000;
  }
  return lines;
}

/**
 * 解析网易云 YRC 逐字歌词：
 *   [startMs,durationMs](wordStart,dur,0)字(....)字...
 * 返回 [{startMs,endMs,text,words:[{startMs,endMs,text}]}]
 */
function parseYrc(text, durationMs) {
  const raw = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return [];
  const lines = [];
  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const wordRe = /\((\d+),(\d+),\d+\)([^()]*)/g;
  for (const line of raw.split('\n')) {
    const m = lineRe.exec(line.trim());
    if (!m) continue;
    const startMs = Number(m[1]);
    const endMs = startMs + Number(m[2]);
    const body = m[3];
    const words = [];
    wordRe.lastIndex = 0;
    let w;
    while ((w = wordRe.exec(body)) !== null) {
      words.push({ startMs: Number(w[1]), endMs: Number(w[1]) + Number(w[2]), text: w[3] || '' });
    }
    let textOnly = body.replace(/\(\d+,\d+,\d+\)/g, '').replace(/\s+/g, ' ').trim();
    if (!words.length && !textOnly) continue;
    lines.push({ startMs, endMs, text: textOnly, words });
  }
  lines.sort(function (a, b) { return a.startMs - b.startMs; });
  if (lines.length && durationMs) {
    const last = lines[lines.length - 1];
    if (!(last.endMs > last.startMs)) last.endMs = num(durationMs, last.startMs + 1000);
  }
  return lines;
}

/**
 * 解析酷狗 KRC：逐行 [startMs,durationMs]<offset,duration,0>词...（可带 <offset,dur,0>）
 * 难以逐词精确时退化为 parseLrc 等价文本 + 行时间。
 */
function parseKrc(text) {
  const raw = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return [];
  const lines = [];
  // KRC：每行 [startMs,durationMs]<offsetMs,durationMs,0>词…，其中 offsetMs 相对行首
  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const wordRe = /<(\d+),(\d+),\d+>([^<]*)/g;
  for (const line of raw.split('\n')) {
    const m = lineRe.exec(line.trim());
    if (!m) continue;
    const startMs = Number(m[1]);
    const endMs = startMs + Number(m[2]);
    const body = m[3];
    const words = [];
    wordRe.lastIndex = 0;
    let w;
    while ((w = wordRe.exec(body)) !== null) {
      words.push({ startMs: startMs + Number(w[1]), endMs: startMs + Number(w[1]) + Number(w[2]), text: w[3] || '' });
    }
    const textOnly = body.replace(/<\d+,\d+,\d+>/g, '').replace(/\s+/g, ' ').trim();
    if (!words.length && !textOnly) continue;
    lines.push({ startMs, endMs, text: textOnly, words });
  }
  lines.sort(function (a, b) { return a.startMs - b.startMs; });
  return lines;
}

/**
 * 把解析结果转成标准 LRC 文本（当平台只给逐词/结构化歌词、没有 LRC 原文时用）。
 */
function linesToLrc(lines) {
  const arr = Array.isArray(lines) ? lines : [];
  const fmt = function (ms) {
    const total = Math.max(0, Math.round(ms));
    const m = Math.floor(total / 60000);
    const s = Math.floor((total % 60000) / 1000);
    const cs = Math.floor((total % 1000) / 10);
    return '[' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0') + ']';
  };
  return arr.map(function (l) { return fmt(l.startMs) + (l.text || ''); }).join('\n');
}

/* ------------------------------------------------------------------ *
 * 试听/preview 判定
 * ------------------------------------------------------------------ */

function parseFreeTrialInfo(info) {
  if (!info) return null;
  if (typeof info === 'string') {
    const s = info.trim();
    if (!s || s === 'null' || s === '[]' || s === '{}') return null;
    try { return parseFreeTrialInfo(JSON.parse(s)); } catch (e) { return null; }
  }
  if (Array.isArray(info)) info = info[0] || null;
  if (isRecord(info)) {
    // 网易云 freeTrialInfo 的 start / end 单位是秒（如 {start:0,end:30}），*Ms / *_ms 才是毫秒
    let startMs, endMs;
    // 单位判别：带 Ms/_ms 字段必为毫秒；通用 start/end 若 end<=1000 视为秒（如真实网易云 end:30），>1000 视为毫秒（兼容历史契约 end:30000）
    const isMsFields = info.startMs != null || info.start_ms != null || info.endMs != null || info.end_ms != null;
    const rawEnd = num(firstOf(info.end, info.endTime, 0), 0);
    const useMs = isMsFields || rawEnd > 1000;
    if (useMs) {
      startMs = num(firstOf(info.startMs, info.start_ms, info.start, info.startTime, 0), 0);
      endMs = num(firstOf(info.endMs, info.end_ms, info.end, info.endTime, 0), 0);
      if (info.duration != null && info.end == null && info.endMs == null) { const dv = num(info.duration, 30000); endMs = startMs + (dv > 1000 ? dv : dv * 1000); }
    } else {
      startMs = num(firstOf(info.start, info.startTime, 0), 0) * 1000;
      endMs = (info.duration != null && info.end == null) ? startMs + num(info.duration, 30) * 1000 : rawEnd * 1000;
    }
    startMs = Math.round(startMs); endMs = Math.round(endMs);
    if (endMs > startMs) return { startMs, endMs };
    return null;
  }
  return null;
}

/**
 * 从各平台音频条目里统一判定 preview 起止。
 * 返回 undefined 表示无试听；{startMs,endMs} 表示试听片段。
 */
function detectPreview(entry) {
  const e = isRecord(entry) ? entry : {};
  const fromFreeTrial = parseFreeTrialInfo(e.freeTrialInfo !== undefined ? e.freeTrialInfo : e.free_trial_info);
  if (fromFreeTrial) return fromFreeTrial;
  // 酷狗：data.hash_offset {start_ms,end_ms}
  const offset = e.hash_offset || e.hashOffset || (isRecord(e.data) ? e.data.hash_offset : null);
  if (isRecord(offset)) {
    const startMs = num(firstOf(offset.start_ms, offset.startMs, 0), 0);
    const endMs = num(firstOf(offset.end_ms, offset.endMs, 0), 0);
    if (endMs > startMs) return { startMs, endMs };
  }
  if (e.preview === true) {
    const startMs = num(firstOf(e.previewStartMs, e.startMs, 0), 0);
    const endMs = num(firstOf(e.previewEndMs, e.endMs, 0), 0);
    if (endMs > startMs) return { startMs, endMs };
    // 只有 preview 标记但起止不完整（或 end<=start）：试听文件通常是 30 秒预览片段
    return { startMs: Math.max(0, startMs || 0), endMs: Math.max(0, startMs || 0) + 30000 };
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 各平台归一化
 * ------------------------------------------------------------------ */

function normalizeNeteaseSong(raw, limit) {
  const r = isRecord(raw) ? raw : {};
  const ar = Array.isArray(r.ar) ? r.ar : Array.isArray(r.artists) ? r.artists : [];
  const artists = [];
  for (const a of ar) {
    const name = str(isRecord(a) ? firstOf(a.name, a.nickname) : a);
    if (name && !artists.includes(name)) artists.push(name);
  }
  const al = isRecord(r.al) ? r.al : isRecord(r.album) && r.album.name ? r.album : {};
  const fee = num(firstOf(r.fee, r.privilege && r.privilege.fee), -1);
  const st = num(firstOf(r.st, r.privilege && r.privilege.st), 0);
  const privilege = isRecord(r.privilege) ? r.privilege : {};
  const noPlay = st < 0 || privilege.st < 0 || Number(privilege.code) === -200 || Number(r.copyright) === 0;
  const coverUrl = toHttps(str(firstOf(al.picUrl, r.picUrl, r.coverUrl, '')));
  const out = {
    provider: 'netease',
    id: String(firstOf(r.id, r.songId, '')),
    title: str(firstOf(r.name, r.title)),
    artist: artists.join(' / '),
    album: str(firstOf(al.name, r.albumName, r.album, '')),
    durationMs: normalizeDurationMs(firstOf(r.dt, r.duration, r.durationMs)),
    available: !noPlay,
    preview: false,
    raw: { fee, publishTime: num(r.publishTime, 0), alia: Array.isArray(r.alia) ? r.alia.slice(0, 3) : [] },
  };
  if (coverUrl) out.coverUrl = coverUrl;
  const trial = parseFreeTrialInfo(r.freeTrialInfo);
  if (trial) { out.preview = true; out.previewRange = trial; }
  return out;
}

function normalizeNeteaseSearch(body, limit) {
  const b = isRecord(body) ? body : {};
  const result = isRecord(b.result) ? b.result : {};
  const songs = Array.isArray(result.songs) ? result.songs : [];
  const max = limit > 0 ? limit : songs.length;
  return songs.slice(0, max).map(function (s) { return normalizeNeteaseSong(s); });
}

function normalizeQqSong(raw) {
  const r = isRecord(raw) ? raw : {};
  const singers = Array.isArray(r.singer) ? r.singer : Array.isArray(r.singers) ? r.singers : [];
  const artists = [];
  for (const s of singers) {
    const name = str(isRecord(s) ? firstOf(s.name, s.title, s.singername) : s);
    if (name && !artists.includes(name)) artists.push(name);
  }
  if (!artists.length && r.author) artists.push(str(r.author));
  const album = isRecord(r.album) ? r.album : {};
  const file = isRecord(r.file) ? r.file : {};
  const mid = str(firstOf(r.mid, r.songmid, r.qqMid, file.media_mid));
  const songId = str(firstOf(r.id, r.songid, r.songId));
  const interval = num(firstOf(r.interval, r.duration), 0);
  const albumMid = str(firstOf(album.mid, r.albummid, r.albumMid));
  const coverUrl = albumMid ? 'https://y.gtimg.cn/music/photo_new/T002R300x300M000' + albumMid + '.jpg' : '';
  const pay = isRecord(r.pay) ? r.pay : {};
  const payplay = num(pay.pay_play, 0);
  const out = {
    provider: 'qq',
    id: mid || songId,
    title: str(firstOf(r.name, r.title, r.songname)),
    artist: artists.join(' / '),
    album: str(firstOf(album.name, album.title, r.albumname, '')),
    durationMs: normalizeDurationMs(interval),
    // 付费/绿钻歌单看 pay_play；不能确定可播时不武断标 false（上层取地址时会再校验）
    available: true,
    preview: false,
    raw: { mid, songId, albumMid, mediaMid: str(firstOf(file.media_mid, r.media_mid, mid)), payplay },
  };
  if (coverUrl) out.coverUrl = coverUrl;
  return out;
}

function normalizeQqSearch(body, limit) {
  const b = isRecord(body) ? body : {};
  let items = Array.isArray(b.items) ? b.items : [];
  if (!items.length && isRecord(b.data)) {
    items = Array.isArray(b.data.list) ? b.data.list : [];
  }
  const max = limit > 0 ? limit : items.length;
  return items.slice(0, max).map(normalizeQqSong);
}

function normalizeKugouSong(raw) {
  const r = isRecord(raw) ? raw : {};
  const singers = Array.isArray(r.Singers) ? r.Singers
    : Array.isArray(r.singers) ? r.singers : [];
  const artists = [];
  for (const s of singers) {
    const name = str(isRecord(s) ? firstOf(s.name, s.singername) : s);
    if (name && !artists.includes(name)) artists.push(name);
  }
  if (!artists.length) {
    const fromSinger = str(firstOf(r.SingerName, r.singername, r.author_name));
    if (fromSinger) {
      for (const part of fromSinger.split(/[、,，/]/)) {
        const n = part.trim();
        if (n && !artists.includes(n)) artists.push(n);
      }
    }
  }
  const hash = str(firstOf(r.FileHash, r.hash, r.filehash)).toUpperCase();
  const albumId = str(firstOf(r.AlbumID, r.album_id, ''));
  const albumAudioId = str(firstOf(r.MixSongID, r.album_audio_id, r.Audioid, r.audio_id, r.EMixSongID, ''));
  const img = toHttps(str(firstOf(r.Image, r.AlbumImage, r.cover, r.coverUrl, '')));
  const out = {
    provider: 'kugou',
    id: hash,
    title: str(firstOf(r.SongName, r.songname, r.OriSongName, r.FileName)),
    artist: artists.join(' / '),
    album: str(firstOf(r.AlbumName, r.album_name, '')),
    durationMs: normalizeDurationMs(firstOf(r.Duration, r.duration)),
    available: true,
    preview: false,
    raw: { hash, albumId, albumAudioId, audioId: str(firstOf(r.Audioid, r.audio_id, '')), payType: num(r.PayType, 0) },
  };
  // FileName 常见形态 "歌手 - 歌名"，若 OriSongName 缺失则从中拆歌名
  if (!out.title && r.FileName) {
    const m = /^(.+?)\s*-\s*(.+)$/.exec(str(r.FileName));
    if (m) { out.title = m[2]; if (!artists.length) out.artist = m[1]; }
    else out.title = str(r.FileName);
  }
  if (img) out.coverUrl = img;
  return out;
}

function normalizeKugouSearch(body, limit) {
  const b = isRecord(body) ? body : {};
  const data = isRecord(b.data) ? b.data : {};
  let items = Array.isArray(b.lists) ? b.lists
    : Array.isArray(data.lists) ? data.lists
      : Array.isArray(data.info) ? data.info : [];
  if (!items.length && Array.isArray(b.data)) items = b.data;
  const max = limit > 0 ? limit : items.length;
  return items.slice(0, max).map(normalizeKugouSong);
}

const NORMALIZERS = {
  netease: normalizeNeteaseSearch,
  qq: normalizeQqSearch,
  kugou: normalizeKugouSearch,
};

/* ------------------------------------------------------------------ *
 * 音频地址归一化
 * ------------------------------------------------------------------ */

/**
 * 单曲音频条目 -> { url, expiresAt?, quality, preview?, mime? } 或 null。
 * 不接受解锁/替换来源的字段（如 proxyUrl、unblock）。
 */
function normalizeAudioEntry(entry, defaults, nowMs) {
  const e = isRecord(entry) ? entry : {};
  const def = isRecord(defaults) ? defaults : {};
  /* 平台（尤其酷狗）的 play_url / backup_url 可能是「逗号拼接的多个地址」或数组：
     取第一个可用地址，优先 https（http 镜像会被主进程/渲染层拒绝或被证书拦截）。 */
  const cand = firstOf(e.url, e.play_url, e.playUrl, e.backup_url, e.backupUrl);
  let rawUrl = '';
  const parts = Array.isArray(cand) ? cand : String(cand == null ? '' : cand).split(/,\s*(?=https?:\/\/)/i);
  for (const p of parts) {
    const s = str(p);
    if (/^https:\/\//i.test(s)) { rawUrl = s; break; }
    if (!rawUrl && /^http:\/\//i.test(s)) rawUrl = s;
  }
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return null;
  const url = toHttps(rawUrl);
  const quality = str(firstOf(e.quality, e.level, def.quality, ''));
  const out = { url, quality: quality || 'unknown' };
  const exp = num(firstOf(e.expiresAt, e.expires, e.expi, e.expire_at), 0);
  if (exp > 0) {
    // 绝对时间戳（毫秒或秒）直接换算；small 值（如网易云的 expi=1200）是相对有效期秒数
    if (exp > 1e12) out.expiresAt = Math.round(exp);
    else if (exp > 1e9) out.expiresAt = Math.round(exp * 1000);
    else {
      const base = num(nowMs, Date.now());
      out.expiresAt = Math.round(base + exp * 1000);
    }
  }
  const mime = str(firstOf(e.mime, def.mime, ''));
  if (mime) out.mime = mime;
  else {
    const path = url.split('?')[0].toLowerCase();
    if (/\.mp3$/.test(path)) out.mime = 'audio/mpeg';
    else if (/\.flac$/.test(path)) out.mime = 'audio/flac';
    else if (/\.m4a$/.test(path)) out.mime = 'audio/mp4';
    else if (/\.(ogg|opus)$/.test(path)) out.mime = 'audio/ogg';
  }
  const preview = detectPreview(e) || detectPreview(def);
  if (preview) out.preview = preview;
  return out;
}

/* ------------------------------------------------------------------ *
 * 歌词归一化（平台原始响应 -> 统一结构）
 * ------------------------------------------------------------------ */

function extractNeteaseLyrics(body, durationMs) {
  const b = isRecord(body) ? body : {};
  const lrcRaw = str(firstOf(
    b.lrc && b.lrc.lyric,
    b.klyric && b.klyric.lyric,
    b.lyric,
    b.data && b.data.lrc && b.data.lrc.lyric,
    b.data && b.data.lyric,
  ));
  const yrcRaw = str(firstOf(
    b.yrc && b.yrc.lyric,
    b.lrc && b.lrc.yrc && b.lrc.yrc.lyric,
  ));
  const transRaw = str(firstOf(
    b.tlyric && b.tlyric.lyric,
    b.ytlrc && b.ytlrc.lyric,
    b.trans && b.trans.lyric,
    b.data && b.data.tlyric && b.data.tlyric.lyric,
  ));
  const romanRaw = str(firstOf(
    b.romalrc && b.romalrc.lyric,
    b.yromalrc && b.yromalrc.lyric,
    b.romalrc && b.romalrc.lyric,
    b.data && b.data.romalrc && b.data.romalrc.lyric,
  ));
  const yrcLines = yrcRaw ? parseYrc(yrcRaw, durationMs) : [];
  const lrcLines = lrcRaw ? parseLrc(lrcRaw, durationMs) : [];
  let lyrics = yrcLines.length ? yrcLines : lrcLines;
  if (!lyrics.length && yrcLines.length === 0 && lrcLines.length === 0 && transRaw) {
    // 主歌词为空但可能有翻译单独存在，仍返回空 lyrics
  }
  const lrc = lrcRaw || (lyrics.length ? linesToLrc(lyrics) : '');
  const wordByWord = yrcRaw || (yrcLines.length && yrcLines.some(function (l) { return l.words && l.words.length; }) ? yrcRaw : '');
  const out = {
    lrc,
    translation: transRaw || '',
    romanization: romanRaw || '',
    wordByWord: wordByWord || '',
    lyrics: lyrics.map(function (l) {
      return {
        startMs: l.startMs,
        endMs: l.endMs,
        text: l.text,
        ...(l.words && l.words.length ? { words: l.words } : {}),
      };
    }),
  };
  if (!out.translation && lrcLines.length) {
    // 网易 tlyric 语言标签/空行都可能是空串，保持空
  }
  return out;
}

function extractQqLyrics(body, durationMs) {
  const b = isRecord(body) ? body : {};
  const r = isRecord(b.response) ? b.response : (isRecord(b.data) ? b.data : b);
  const lrcRaw = str(firstOf(r.lyric, b.lyric));
  const transRaw = str(firstOf(r.trans, b.trans));
  const lines = parseLrc(lrcRaw, durationMs);
  return {
    lrc: lrcRaw || (lines.length ? linesToLrc(lines) : ''),
    translation: transRaw || '',
    romanization: '',
    wordByWord: '',
    lyrics: lines,
  };
}

function extractKugouLyrics(data, durationMs) {
  const d = isRecord(data) ? data : {};
  const lrcBody = isRecord(d.lrc) ? d.lrc : d;
  const krcBody = isRecord(d.krc) ? d.krc : null;
  const lrcRaw = str(firstOf(lrcBody.decodeContent, lrcBody.content, d.lrcText));
  let lrcText = lrcRaw;
  let lines = [];
  if (lrcBody.contenttype === 0 || lrcBody.contenttype === '0') {
    // 未解码的 KRC：尝试解析为逐词
    lines = parseKrc(lrcRaw);
    lrcText = lines.length ? linesToLrc(lines) : lrcRaw;
  } else {
    lines = parseLrc(lrcRaw, durationMs);
  }
  let wordByWord = '';
  let krcLines = [];
  if (krcBody) {
    const krcRaw = str(firstOf(krcBody.decodeContent, krcBody.content));
    if (krcRaw) {
      krcLines = parseKrc(krcRaw);
      if (krcLines.length) wordByWord = krcRaw;
    }
  } else if (lrcBody.contenttype === 0 || lrcBody.contenttype === '0') {
    wordByWord = lrcRaw;
  }
  // 有逐词时 lyrics 优先取逐词（与网易一致），否则 LRC 行
  const outLines = krcLines.length ? krcLines : lines;
  return {
    lrc: lrcText || (outLines.length ? linesToLrc(outLines) : ''),
    translation: str(firstOf(d.trans, d.translation)),
    romanization: '',
    wordByWord,
    lyrics: outLines.map(function (l) {
      return {
        startMs: l.startMs,
        endMs: l.endMs,
        text: l.text,
        ...(l.words && l.words.length ? { words: l.words } : {}),
      };
    }),
  };
}

/* ------------------------------------------------------------------ *
 * 结果/错误包装与脱敏
 * ------------------------------------------------------------------ */

function ok(payload) {
  return Object.assign({ ok: true }, payload || {});
}

function fail(error, code) {
  const message = typeof error === 'string' ? error : (error && error.message) || String(error || 'unknown error');
  return { ok: false, error: redact(message), ...(code ? { code } : {}) };
}

/**
 * 打码：去掉常见 token/cookie 形态与 URL 中的鉴权参数。
 */
function redact(text) {
  let s = typeof text === 'string' ? text : String(text === undefined || text === null ? '' : text);
  s = s.replace(/(MUSIC_U|MUSIC_A|__csrf|musickey|qqmusic_key|qmusic_key|vkey|token|dfid|accesskey|userid)=([^&;\s"']+)/gi, '$1=***');
  s = s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***');
  s = s.replace(/(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,})/g, '***');
  return s;
}

function describeUpstreamError(err) {
  if (!err) return 'unknown error';
  if (typeof err === 'string') return redact(err);
  if (typeof err === 'object') {
    const status = firstOf(err.status, err.statusCode, err.response && err.response.status);
    const body = isRecord(err.body) ? err.body : isRecord(err.response && err.response.data) ? err.response.data : null;
    const code = firstOf(body && body.code, body && body.errcode, body && body.error_code, err.code);
    const msg = firstOf(body && body.message, body && body.msg, body && body.error, body && body.error_msg, err.message);
    const parts = [];
    if (status !== undefined) parts.push('status=' + status);
    if (code !== undefined) parts.push('code=' + code);
    if (msg) parts.push(String(msg));
    if (parts.length) return redact(parts.join(' '));
  }
  return redact(String(err));
}

module.exports = {
  MAX_LIMIT,
  DEFAULT_LIMIT,
  isRecord,
  str,
  num,
  firstOf,
  toHttps,
  clampLimit,
  buildSearchQuery,
  normalizeArtistList,
  normalizeDurationMs,
  parseLrc,
  parseYrc,
  parseKrc,
  linesToLrc,
  parseFreeTrialInfo,
  detectPreview,
  normalizeNeteaseSong,
  normalizeNeteaseSearch,
  normalizeQqSong,
  normalizeQqSearch,
  normalizeKugouSong,
  normalizeKugouSearch,
  NORMALIZERS,
  normalizeAudioEntry,
  extractNeteaseLyrics,
  extractQqLyrics,
  extractKugouLyrics,
  ok,
  fail,
  redact,
  describeUpstreamError,
};
