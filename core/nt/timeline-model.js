/* ============================================================================
 * core/nt/timeline-model.js — JIZURA 新一代时间轴数据模型（纯函数，DOM-free）
 * ----------------------------------------------------------------------------
 * 挂载：window.NT（Node 下也可直接 require/import 取 NT）。
 * 设计：
 *   - 文档 TimelineDocument（存 project.timeline）：
 *       { version:1, duration, tracks:[{id,kind,name,locked,hidden,height}], clips:[...] }
 *     kind ∈ 'audio' | 'preset' | 'lyric' | 'overlay' | 'effect'
 *     默认三轨：audio / preset / lyric；最多 5 轨（扩展轨道 kind ∈ overlay/effect/preset）。
 *   - 片段 clip：
 *       { id, trackId, kind, name, start, end, sourceStart, gain, fadeIn, fadeOut,
 *         locked, lockedItems, seed, color, ...kind 专属字段 }
 *       · 时间一律秒（浮点），显示时四舍五入到毫秒。
 *       · lyric 片段额外：text, wordTimes?（相对源音频秒）, lineKey?, srcIndex?, visual?{layout/...}
 *       · preset 片段额外：preset:{engine:'native'|'folia'|'theme', id, params?, palette?, seed?}
 *       · effect/overlay 片段额外：preset 同上（作用型）
 *   - 所有编辑都是返回新文档的不可变操作（未变处共享引用），便于撤销/重做与测试。
 *   - 所有函数对非法输入容错：不抛异常（除显式 assert 外）。
 * 暴露：window.NT = { LIMITS, TRACK_KINDS, KIND_DEFAULTS, ... }
 * ========================================================================== */
(function (global) {
  'use strict';

  var VERSION = 1;
  var LIMITS = { MIN_TRACKS: 3, MAX_TRACKS: 5, MIN_CLIP: 0.02, MIN_DURATION: 1, MAX_DURATION: 36000 };
  var BASE_TRACKS = ['audio', 'preset', 'lyric'];
  var TRACK_KINDS = ['audio', 'preset', 'lyric', 'overlay', 'effect'];
  var TRACK_KIND_NAME = {
    audio: '音频', preset: '预设', lyric: '歌词', overlay: '叠加', effect: '效果'
  };
  var TRACK_COLOR = { audio: '#2f6f8f', preset: '#8a5a2b', lyric: '#3a7a4f', overlay: '#6a4f8a', effect: '#8a3a5a' };
  var TRACK_HEIGHT = { audio: 64, preset: 40, lyric: 44, overlay: 40, effect: 40 };
  var CLIP_COLOR = {
    audio: '#3f8fb5', preset: '#d08a3e', lyric: '#58b07a', overlay: '#a07ad0', effect: '#d0608a'
  };
  var DEFAULT_NAME = { audio: '音频', preset: '预设', lyric: '歌词', overlay: '叠加', effect: '效果' };

  var idCounter = 0;
  function uid(prefix) {
    idCounter = (idCounter + 1) % 1e9;
    return (prefix || 'c') + '-' + Date.now().toString(36) + '-' + idCounter.toString(36) +
      '-' + Math.floor(Math.random() * 46656).toString(36);
  }
  function num(v, d) { v = +v; return isFinite(v) ? v : d; }
  function round3(v) { return Math.round(v * 1000) / 1000; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }

  /* ------------------------------------------------------------------ 规范化 */
  function normalizeClip(c, trackKind) {
    if (!c || typeof c !== 'object') return null;
    var kind = TRACK_KINDS.indexOf(c.kind) >= 0 ? c.kind : (trackKind || 'lyric');
    var start = Math.max(0, round3(num(c.start, 0)));
    var end = round3(num(c.end, start + 1));
    if (end <= start) end = start + LIMITS.MIN_CLIP;
    var out = {
      id: typeof c.id === 'string' && c.id ? c.id : uid(kind === 'audio' ? 'a' : kind === 'preset' ? 'p' : kind === 'lyric' ? 'l' : 'x'),
      trackId: typeof c.trackId === 'string' ? c.trackId : '',
      kind: kind,
      name: typeof c.name === 'string' && c.name ? c.name : DEFAULT_NAME[kind],
      start: start,
      end: round3(end),
      sourceStart: Math.max(0, round3(num(c.sourceStart, 0))),
      gain: Math.round(clamp(num(c.gain, 1), 0, 4) * 1000) / 1000,
      fadeIn: Math.max(0, round3(num(c.fadeIn, 0))),
      fadeOut: Math.max(0, round3(num(c.fadeOut, 0))),
      locked: !!c.locked,           // 片段整体锁定（位置不可拖）
      lockedItems: c.lockedItems && typeof c.lockedItems === 'object' ? clone(c.lockedItems) : {},
      seed: (num(c.seed, 0) | 0) >>> 0,
      color: typeof c.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.color) ? c.color : CLIP_COLOR[kind],
      source: c.source && typeof c.source === 'object' ? clone(c.source) : null
    };
    if (kind === 'lyric') {
      out.text = typeof c.text === 'string' ? c.text : '';
      out.lineKey = typeof c.lineKey === 'string' ? c.lineKey : null;
      out.srcIndex = Number.isInteger(c.srcIndex) ? c.srcIndex : null;
      out.wordTimes = Array.isArray(c.wordTimes) ? clone(c.wordTimes) : null;
      out.lineId = typeof c.lineId === 'string' ? c.lineId : null;
      out.sourceDuration = Math.max(0.1, round3(num(c.sourceDuration, end - start)));
      if (c.timing && typeof c.timing === 'object') out.timing = clone(c.timing);  // 相对该歌词源的替代时间（可选）
    } else if (kind === 'preset' || kind === 'overlay' || kind === 'effect') {
      var pr = c.preset && typeof c.preset === 'object' ? c.preset : {};
      out.preset = {
        engine: pr.engine === 'folia' || pr.engine === 'theme' || pr.engine === 'zilux2' ? pr.engine : 'native',
        id: typeof pr.id === 'string' ? pr.id : '',
        params: pr.params && typeof pr.params === 'object' ? clone(pr.params) : {},
        palette: typeof pr.palette === 'string' ? pr.palette : null,
        mode: typeof pr.mode === 'string' ? pr.mode : null
      };
      out.label = typeof c.label === 'string' ? c.label : (out.preset.id || '');
    } else if (kind === 'audio') {
      out.audioId = typeof c.audioId === 'string' ? c.audioId : null;  // 引用音频源表 project.audioSources[id]
      out.muted = !!c.muted;
      out.sourceDuration = Math.max(0.01, round3(num(c.sourceDuration, end - start)));
    }
    return out;
  }

  function normalizeTrack(t, index) {
    if (!t || typeof t !== 'object') return null;
    var kind = TRACK_KINDS.indexOf(t.kind) >= 0 ? t.kind : 'overlay';
    return {
      id: typeof t.id === 'string' && t.id ? t.id : 't-' + kind + '-' + (index != null ? index : 0),
      kind: kind,
      name: typeof t.name === 'string' && t.name ? t.name : (TRACK_KIND_NAME[kind] || kind),
      locked: !!t.locked,
      hidden: !!t.hidden,
      muted: !!t.muted,
      height: Math.max(24, Math.min(240, num(t.height, TRACK_HEIGHT[kind] || 40)))
    };
  }

  /** 创建默认空文档：三轨 audio / preset / lyric */
  function createEmpty(duration) {
    var tracks = BASE_TRACKS.map(function (kind) { return normalizeTrack({ id: 't-' + kind, kind: kind }, 0); });
    return { version: VERSION, duration: Math.max(LIMITS.MIN_DURATION, round3(num(duration, 0))), tracks: tracks, clips: [], history: {} };
  }

  /** 规范化外部文档；tracks <3 时补齐基础轨，clips 丢弃孤儿/无效项，轨道上限 5（多出的扩展轨及其片段丢弃）。 */
  function normalize(doc, opts) {
    opts = opts || {};
    var fallbackDur = Math.max(LIMITS.MIN_DURATION, round3(num(opts.duration, 1)));
    if (!doc || typeof doc !== 'object') return createEmpty(fallbackDur);
    var tracks = [];
    var seen = {};
    var srcTracks = Array.isArray(doc.tracks) ? doc.tracks : [];
    for (var i = 0; i < srcTracks.length; i++) {
      var t = normalizeTrack(srcTracks[i], i);
      if (!t || seen[t.id]) continue;
      seen[t.id] = true; tracks.push(t);
    }
    // 保证前三基础轨存在且顺序固定
    var base = [];
    BASE_TRACKS.forEach(function (kind, idx) {
      var found = null;
      for (var k = 0; k < tracks.length; k++) if (tracks[k].kind === kind && !found) { found = tracks[k]; break; }
      if (!found) found = normalizeTrack({ id: 't-' + kind, kind: kind }, idx);
      base.push(found);
    });
    var extras = tracks.filter(function (t) { return BASE_TRACKS.indexOf(t.kind) < 0; });
    var all = base.concat(extras);
    if (all.length > LIMITS.MAX_TRACKS) all = all.slice(0, LIMITS.MAX_TRACKS);
    // 同 kind 的基础轨若出现多个：把多余的非基础轨也并入（仅保留第一个）；孤儿轨道 id 重映射
    var byId = {};
    all.forEach(function (t) { byId[t.id] = t; });
    var clips = [];
    var seenClip = {};
    var srcClips = Array.isArray(doc.clips) ? doc.clips : [];
    for (var j = 0; j < srcClips.length; j++) {
      var c = normalizeClip(srcClips[j], null);
      if (!c) continue;
      var track = byId[c.trackId];
      if (!track) {
        // 片段无有效轨道：尝试按 kind 落回同名基础轨
        track = all.find(function (t2) { return t2.kind === c.kind; }) || null;
        if (!track) track = all[0];
      }
      if (seenClip[c.id]) c.id = uid('c');
      seenClip[c.id] = true;
      c.trackId = track.id;
      c.kind = track.kind;
      clips.push(c);
    }
    var maxEnd = 0;
    clips.forEach(function (c) { if (c.end > maxEnd) maxEnd = c.end; });
    var dur = Math.max(LIMITS.MIN_DURATION, round3(num(doc.duration, 0)), round3(maxEnd));
    dur = Math.min(LIMITS.MAX_DURATION, dur);
    var so = doc.sourceOffsets && typeof doc.sourceOffsets === 'object' ? doc.sourceOffsets : {};
    return { version: VERSION, duration: dur, tracks: all, clips: clips, sourceOffsets: so, history: (doc.history && typeof doc.history === 'object') ? doc.history : {} };
  }

  /* ------------------------------------------------------------------ 查询 */
  function track(doc, trackId) {
    if (!doc || !doc.tracks) return null;
    for (var i = 0; i < doc.tracks.length; i++) if (doc.tracks[i].id === trackId) return doc.tracks[i];
    return null;
  }
  function clip(doc, clipId) {
    if (!doc || !doc.clips) return null;
    for (var i = 0; i < doc.clips.length; i++) if (doc.clips[i].id === clipId) return doc.clips[i];
    return null;
  }
  function clipsOf(doc, trackId) {
    return (doc && doc.clips ? doc.clips : []).filter(function (c) { return c.trackId === trackId; });
  }
  function clipsInRange(doc, t0, t1, trackId) {
    return (doc ? doc.clips : []).filter(function (c) {
      return (trackId == null || c.trackId === trackId) && c.end > t0 && c.start < t1;
    });
  }
  /** 同轨重叠：返回 [{a,b}] 片段对象对（仅提示/避让用，不自动破坏数据） */
  function overlaps(doc) {
    var out = [];
    (doc ? doc.clips : []).forEach(function (a) {
      (doc.clips).forEach(function (b) {
        if (a.id >= b.id || a.trackId !== b.trackId) return;
        if (a.start < b.end - 1e-6 && b.start < a.end - 1e-6) out.push({ a: a, b: b });
      });
    });
    return out;
  }

  /* ------------------------------------------------------------------ 内部：不可变更新 */
  function withDoc(doc, changes) {
    var n = {};
    for (var k in doc) n[k] = doc[k];
    for (var k2 in changes) n[k2] = changes[k2];
    return n;
  }
  function replaceClips(doc, fn) {
    var next = [];
    var old = doc.clips;
    for (var i = 0; i < old.length; i++) {
      var r = fn(old[i]);
      if (r) next.push(r);
    }
    if (next.length === old.length && next.every(function (c, i) { return c === old[i]; })) return doc;
    return withDoc(doc, { clips: next });
  }
  function updateClip(doc, clipId, patch) {
    var c = clip(doc, clipId);
    if (!c) return doc;
    var next = Object.assign({}, c, patch);
    next = normalizeClip(next, next.kind);
    next.trackId = c.trackId; next.kind = c.kind; next.id = c.id;
    return replaceClips(doc, function (x) { return x.id === clipId ? next : x; });
  }
  function recomputeDoc(doc) {
    var maxEnd = 0;
    doc.clips.forEach(function (c) { if (c.end > maxEnd) maxEnd = c.end; });
    var dur = Math.max(LIMITS.MIN_DURATION, round3(Math.max(num(doc.duration, 0), maxEnd)));
    return dur === doc.duration ? doc : withDoc(doc, { duration: dur });
  }

  /* ------------------------------------------------------------------ 轨道操作 */
  function addTrack(doc, kind, opts) {
    if (!doc) return { doc: doc, error: '无文档' };
    kind = TRACK_KINDS.indexOf(kind) >= 0 ? kind : 'overlay';
    if (BASE_TRACKS.indexOf(kind) >= 0) kind = 'overlay'; // 基础三轨已固定，不允许再复制
    if (doc.tracks.length >= LIMITS.MAX_TRACKS) return { doc: doc, error: '最多 5 条轨道' };
    var n = doc.tracks.filter(function (t) { return t.kind === kind; }).length;
    var id = uid('t-' + kind + '-');
    var t = normalizeTrack({ id: id, kind: kind, name: (opts && opts.name) || ((TRACK_KIND_NAME[kind] || kind) + (n + 1 > 1 ? ' ' + (n + 1) : '')) });
    return { doc: withDoc(doc, { tracks: doc.tracks.concat([t]) }), track: t };
  }
  function removeTrack(doc, trackId) {
    var t = track(doc, trackId);
    if (!t) return { doc: doc, error: '轨道不存在' };
    if (doc.tracks.length <= LIMITS.MIN_TRACKS) return { doc: doc, error: '至少保留 3 条轨道' };
    if (BASE_TRACKS.indexOf(t.kind) >= 0 && doc.tracks.indexOf(t) < LIMITS.MIN_TRACKS) return { doc: doc, error: '基础轨道不可删除' };
    var tracks = doc.tracks.filter(function (x) { return x.id !== trackId; });
    var clips = doc.clips.filter(function (c) { return c.trackId !== trackId; });
    return { doc: withDoc(doc, { tracks: tracks, clips: clips }), removedClips: doc.clips.length - clips.length };
  }
  function updateTrack(doc, trackId, patch) {
    if (!track(doc, trackId)) return doc;
    var tracks = doc.tracks.map(function (t) {
      if (t.id !== trackId) return t;
      var next = normalizeTrack(Object.assign({}, t, patch), 0);
      next.id = t.id; next.kind = t.kind;
      return next;
    });
    return withDoc(doc, { tracks: tracks });
  }

  /* ------------------------------------------------------------------ 片段增删 */
  function addClip(doc, c) {
    if (!doc) return { doc: doc, error: '无文档' };
    var trackId = c && c.trackId;
    var t = track(doc, trackId);
    if (!t) return { doc: doc, error: '轨道不存在' };
    var n = normalizeClip(Object.assign({}, c, { kind: t.kind, trackId: trackId }), t.kind);
    n.id = typeof c.id === 'string' && c.id && !clip(doc, c.id) ? c.id : uid(n.kind === 'audio' ? 'a' : n.kind === 'preset' ? 'p' : n.kind === 'lyric' ? 'l' : 'x');
    if (!n.seed) n.seed = (Math.floor(Math.random() * 0xffffffff) >>> 0);
    var next = withDoc(doc, { clips: doc.clips.concat([n]) });
    next = recomputeDoc(next);
    return { doc: next, clip: n };
  }
  function removeClips(doc, ids) {
    var set = {};
    (Array.isArray(ids) ? ids : [ids]).forEach(function (id) { set[id] = true; });
    return replaceClips(doc, function (c) { return set[c.id] ? null : c; });
  }

  /* ------------------------------------------------------------------ 片段编辑 */
  /** 移动：start 变为 mode 指定的新时间（delta 模式则相对原 start） */
  function moveClip(doc, clipId, mode, value, opts) {
    opts = opts || {};
    var c = clip(doc, clipId);
    if (!c || c.locked) return doc;
    var dur = c.end - c.start;
    var ns = mode === 'delta' ? c.start + num(value, 0) : num(value, c.start);
    ns = round3(Math.max(0, ns));
    if (ns + dur > LIMITS.MAX_DURATION) ns = LIMITS.MAX_DURATION - dur;
    return updateClip(doc, clipId, { start: ns, end: round3(ns + dur) });
  }
  /** 裁切：edge 'start'|'end'；start 裁左侧（同时推进 sourceStart 保持源内同步），end 裁右侧 */
  function trimClip(doc, clipId, edge, newTime, opts) {
    opts = opts || {};
    var c = clip(doc, clipId);
    if (!c || c.locked) return doc;
    var minLen = num(opts.minLen, LIMITS.MIN_CLIP);
    var t = round3(Math.max(0, num(newTime, edge === 'start' ? c.start : c.end)));
    if (edge === 'start') {
      var maxStart = c.end - minLen;
      var ns = Math.min(t, maxStart);
      var delta = ns - c.start;
      var src = Math.max(0, round3(c.sourceStart + delta));
      return updateClip(doc, clipId, { start: round3(ns), sourceStart: src });
    }
    var ne = Math.max(c.start + minLen, t);
    return updateClip(doc, clipId, { end: round3(ne) });
  }
  /**
   * 分割：在 t 处切为两段（同轨）。第二段获得新 id；两段 seed 独立派生（保持确定）。
   * 返回 {doc, left, right, error?}。t 必须在 (start,end) 内部且距边界 ≥ minLen。
   */
  function splitClip(doc, clipId, t, opts) {
    opts = opts || {};
    var c = clip(doc, clipId);
    if (!c) return { doc: doc, error: '片段不存在' };
    if (c.locked) return { doc: doc, error: '片段已锁定' };
    var minLen = num(opts.minLen, LIMITS.MIN_CLIP);
    t = round3(num(t, 0));
    if (t <= c.start + minLen - 1e-9 || t >= c.end - minLen + 1e-9) return { doc: doc, error: '切点太靠近片段边缘' };
    var left = Object.assign({}, c, { end: t });
    var right = Object.assign({}, c, {
      id: uid(c.kind === 'audio' ? 'a' : c.kind === 'preset' ? 'p' : c.kind === 'lyric' ? 'l' : 'x'),
      start: t,
      sourceStart: round3(c.sourceStart + (t - c.start)),
      // 种子按片段起始偏移派生，避免与左段相同；两边互不依赖
      seed: hashSeed(c.seed, Math.round((t - c.start) * 1000) + 17)
    });
    // 源内偏移：音频/歌词共享 project.timing.lineTimes 是绝对源时间；子片段需要记录其“源时间基准”，
    // 编译时 sourceStart(片段源内秒) 会映射回绝对源时间（base + sourceStart）。这里用 sourceOffsets 记录基准。
    if (c.kind === 'lyric') {
      if (Array.isArray(c.wordTimes) && c.wordTimes.length) {
        // wordTimes 以“片段源内秒”记（即相对 sourceStart），按切点重新分配
        var cutSrc = (t - c.start);
        left.wordTimes = c.wordTimes.filter(function (w) { return (num(w && w.t, 0)) < cutSrc; });
        right.wordTimes = c.wordTimes.filter(function (w) { return (num(w && w.t, 0)) >= cutSrc; })
          .map(function (w) { return Object.assign({}, w, { t: round3(num(w.t, 0) - cutSrc) }); });
      }
    }
    left = normalizeClip(left, left.kind); left.id = c.id; left.trackId = c.trackId; left.kind = c.kind;
    right = normalizeClip(right, right.kind); right.trackId = c.trackId; right.kind = c.kind;
    var next = [];
    doc.clips.forEach(function (x) { if (x.id === c.id) { next.push(left); next.push(right); } else next.push(x); });
    next.sort(function (a, b) { return a.start - b.start || (a.id < b.id ? -1 : 1); });
    return { doc: recomputeDoc(withDoc(doc, { clips: next })), left: left, right: right };
  }
  /** 波纹删除：移除片段后，同轨在其之后（start>=被删.end）的片段前移其时长。多选时按时间序依次处理。 */
  function rippleDelete(doc, ids) {
    var set = {};
    (Array.isArray(ids) ? ids : [ids]).forEach(function (id) { set[id] = true; });
    var victims = doc.clips.filter(function (c) { return set[c.id] && !c.locked; });
    if (!victims.length) return doc;
    var cur = doc;
    victims.sort(function (a, b) { return b.start - a.start; }); // 从后往前删，前面的位移不影响后面判断
    victims.forEach(function (v) {
      var len = v.end - v.start, vEnd = v.end, tr = v.trackId;
      cur = replaceClips(cur, function (c) {
        if (c.id === v.id) return null;
        if (c.trackId === tr && c.start >= vEnd - 1e-6 && !c.locked) {
          var ns = round3(Math.max(0, c.start - len));
          return Object.assign({}, c, { start: ns, end: round3(ns + (c.end - c.start)) });
        }
        return c;
      });
    });
    return cur;
  }
  /** 复制（可指定新起始时间；默认紧接原片段之后），返回 {doc, clip} */
  function duplicateClip(doc, clipId, atStart) {
    var c = clip(doc, clipId);
    if (!c) return { doc: doc, error: '片段不存在' };
    var dur = c.end - c.start;
    var ns = round3(atStart != null ? atStart : c.start + dur);
    var copy = Object.assign({}, clone(c), {
      id: uid(c.kind === 'audio' ? 'a' : c.kind === 'preset' ? 'p' : c.kind === 'lyric' ? 'l' : 'x'),
      start: ns, end: round3(ns + dur), locked: false,
      seed: hashSeed(c.seed, Math.floor(Math.random() * 0xffffffff) >>> 0)
    });
    return addClip(doc, copy);
  }
  /** 设置时长（右端）；用于检查器 */
  function setDuration(doc, clipId, dur) {
    var c = clip(doc, clipId);
    if (!c || c.locked) return doc;
    var ne = round3(Math.max(c.start + LIMITS.MIN_CLIP, c.start + num(dur, c.end - c.start)));
    return updateClip(doc, clipId, { end: ne });
  }

  /* ------------------------------------------------------------------ 重抽（单片段独立） */
  function hashSeed(seed, salt) {
    var x = ((num(seed, 0) | 0) >>> 0) ^ Math.imul(((num(salt, 0) | 0) >>> 0) + 0x9e3779b9, 0x85ebca6b);
    x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; x = Math.imul(x, 0x297a2d39); x ^= x >>> 15;
    return (x >>> 0) || 1;
  }
  function constrainSeed(seed, prev) { var s = (num(seed, 0) | 0) >>> 0; if (!s || s === prev) s = hashSeed(s || 1, 1013); return s; }

  /**
   * 重抽：只动选中片段的 seed（及 preset.params，当 preset 提供变体时），其他片段逐字段不变。
   * opts: { ids, seed?, mode:'independent'|'shared', rng?:()=>number }
   * 返回 { doc, before:{id:oldSeed}, changed:[ids...] }
   */
  function rerollClips(doc, opts) {
    opts = opts || {};
    var ids = Array.isArray(opts.ids) ? opts.ids.slice() : (opts.id ? [opts.id] : []);
    if (!ids.length) return { doc: doc, before: {}, changed: [] };
    var mode = opts.mode === 'shared' ? 'shared' : 'independent';
    var rnd = typeof opts.rng === 'function' ? opts.rng : Math.random;
    var shared = (opts.seed != null ? (num(opts.seed, 1) | 0) >>> 0 : (Math.floor(rnd() * 0xffffffff) >>> 0) || 1);
    var before = {}, changed = [];
    var nextClips = doc.clips.map(function (c) {
      if (ids.indexOf(c.id) < 0) return c;
      if (c.locked) return c;
      if (c.kind !== 'lyric' && c.kind !== 'preset' && c.kind !== 'overlay' && c.kind !== 'effect' && c.kind !== 'audio') return c;
      var lockedItems = c.lockedItems || {};
      if (lockedItems.seed || lockedItems.style) {
        // 锁定外观/种子：此片段整体不可重抽
        return c;
      }
      var ns;
      if (mode === 'shared') ns = constrainSeed(shared, c.seed);
      else if (opts.seed != null) ns = constrainSeed(hashSeed(opts.seed, ids.indexOf(c.id) + 1), c.seed);
      else ns = hashSeed((Math.floor(rnd() * 0xffffffff) >>> 0) || 1, c.seed + 7);
      var nc = Object.assign({}, c, { seed: ns });
      // 预设片段：若锁定了 preset 则不换预设；否则保留 preset 结构（变体计算在 preset 层）
      if (c.kind !== 'lyric' && c.preset) {
        var p = Object.assign({}, c.preset);
        if (!lockedItems.preset) {
          if (typeof opts.pickPreset === 'function') {
            var picked = opts.pickPreset(c, ns);
            if (picked && typeof picked === 'object') { p = Object.assign({}, p, picked); nc.preset = p; }
          }
        }
        nc.preset = p;
      }
      before[c.id] = c.seed;
      changed.push(c.id);
      return nc;
    });
    return { doc: withDoc(doc, { clips: nextClips }), before: before, changed: changed };
  }

  /* ------------------------------------------------------------------ 导入/导出旧项目 */
  /**
   * 从旧 project（core/app.js 的 project 形状）生成 timeline：
   * - 歌词：解析 project.lyrics 每行（含 [mm:ss.xx] 时间戳与 timing.lineTimes / lineDurations）
   *   → lyric 片段（一条一行，start/end 用 computeTiming 的结果）。
   * - 音频：若有 audioDuration 则放一条 audio 片段覆盖全曲（sourceStart 0）。
   * - 预设：project.mode/foliaMode/themeId 等由调用方决定是否另加预设片段（这里不加，只把全局设置留在 project）。
   */
  function fromLegacyProject(project, J, audio) {
    var dur = Math.max(LIMITS.MIN_DURATION, round3(num(audio && audio.duration, 0)));
    var doc = createEmpty(dur);
    if (!project || !J) return { doc: doc, project: project };
    var parsed = J.parseLyrics(project.lyrics || '');
    var timing = J.computeTiming ? J.computeTiming(project, parsed, audio || null) : null;
    var starts = timing ? timing.starts : [];
    var ends = timing ? timing.ends : [];
    var lines = parsed.lines || [];
    var lyricTrack = doc.tracks[2];
    var maxEnd = dur;
    for (var i = 0; i < Math.min(lines.length, starts.length); i++) {
      var l = lines[i];
      if (!l || l.interlude) continue;
      var s = round3(Math.max(0, num(starts[i], 0)));
      var e = round3(Math.max(s + 0.12, num(ends[i], s + 1)));
      if (e - s < LIMITS.MIN_CLIP) e = s + LIMITS.MIN_CLIP;
      var w = l.wordTimes && l.wordTimes.length ? l.wordTimes.map(function (wt) { return { t: round3(Math.max(0, num(wt.t, 0) - s)), text: wt.text || '' }; }) : null;
      var res = addClip(doc, {
        trackId: lyricTrack.id, kind: 'lyric', name: '歌词', start: s, end: e, sourceStart: 0,
        text: String(l.text || '').trim(), lineKey: 'L' + (l.src != null ? l.src : i), srcIndex: l.src != null ? l.src : i, wordTimes: w, sourceDuration: round3(Math.max(0.12, e - s)),
        seed: computeLegacyLineSeed(project, parsed, i)
      });
      if (res.doc) doc = res.doc;
      if (e > maxEnd) maxEnd = e;
    }
    if (audio && audio.duration) {
      var audioTrack = doc.tracks[0];
      var ar = addClip(doc, {
        trackId: audioTrack.id, kind: 'audio', name: project.audioName || '音频', start: 0,
        end: round3(Math.max(LIMITS.MIN_CLIP, audio.duration)), sourceStart: 0, gain: 1, audioId: 'main'
      });
      if (ar.doc) doc = ar.doc;
      if (audio.duration > maxEnd) maxEnd = audio.duration;
    }
    doc = withDoc(doc, { duration: round3(Math.max(LIMITS.MIN_DURATION, maxEnd)) });
    return { doc: doc, project: project };
  }
  function computeLegacyLineSeed(project, parsed, i) {
    var ov = (project.overrides && (project.overrides[i] != null ? project.overrides[i] : project.overrides[String(i)])) || {};
    var seed = (project.seed | 0);
    var mix = (seed ^ Math.imul((i + 1), 0x9e3779b1) ^ Math.imul((ov.seed | 0), 0x85ebca6b)) >>> 0;
    return (mix || 1) >>> 0;
  }

  /** 导出为旧 project 的 lyrics 文本 + timing（用于 legacy 渲染路径仍能工作的桥） */
  function lyricClipsOf(doc) {
    return (doc ? doc.clips : []).filter(function (c) { return c.kind === 'lyric'; })
      .sort(function (a, b) { return a.start - b.start || (a.id < b.id ? -1 : 1); });
  }
  function audioClipsOf(doc) {
    return (doc ? doc.clips : []).filter(function (c) { return c.kind === 'audio'; })
      .sort(function (a, b) { return a.trackId === b.trackId ? a.start - b.start : (a.trackId < b.trackId ? -1 : 1); });
  }
  function presetClipsOf(doc) {
    return (doc ? doc.clips : []).filter(function (c) { return c.kind === 'preset' || c.kind === 'overlay' || c.kind === 'effect'; })
      .sort(function (a, b) { return a.start - b.start; });
  }

  var NT = {
    VERSION: VERSION, LIMITS: LIMITS, BASE_TRACKS: BASE_TRACKS, TRACK_KINDS: TRACK_KINDS,
    TRACK_KIND_NAME: TRACK_KIND_NAME, TRACK_COLOR: TRACK_COLOR, TRACK_HEIGHT: TRACK_HEIGHT, CLIP_COLOR: CLIP_COLOR,
    uid: uid, round3: round3, clamp: clamp, clone: clone, num: num,
    normalize: normalize, normalizeClip: normalizeClip, normalizeTrack: normalizeTrack, createEmpty: createEmpty,
    track: track, clip: clip, clipsOf: clipsOf, clipsInRange: clipsInRange, overlaps: overlaps,
    addTrack: addTrack, removeTrack: removeTrack, updateTrack: updateTrack,
    addClip: addClip, removeClips: removeClips, updateClip: updateClip, moveClip: moveClip, trimClip: trimClip,
    splitClip: splitClip, rippleDelete: rippleDelete, duplicateClip: duplicateClip, setDuration: setDuration,
    rerollClips: rerollClips, hashSeed: hashSeed,
    fromLegacyProject: fromLegacyProject, lyricClipsOf: lyricClipsOf, audioClipsOf: audioClipsOf, presetClipsOf: presetClipsOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = NT;
  global.NT = NT;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
