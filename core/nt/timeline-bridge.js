/* ============================================================================
 * core/nt/timeline-bridge.js — 把新时间轴接入 JIZURA 既有运行链路（不改 engine.js）
 * ----------------------------------------------------------------------------
 * 加载顺序：… engine.js → folia.js → app.js → core/nt/timeline-{model,audio,compiler}.js → 本文件
 * 做的事（全是对既有函数的包装，引擎本体零改动）：
 *   A. Renderer.prototype.frame 包装（包在 Folia 的包装外层）：
 *        plan.timeline 存在时：
 *          · 落在替换型 section（lyric / folia）→ 用局部 plan 以 t - section.start 渲染；
 *          · 否则（空隙）→ 用 timeline.gapPlan 渲染（空白底、不露出全曲旧内容）。
 *        无 plan.timeline → 原样透传（完全向后兼容）。
 *   B. 音频合成：NT.audio.mixTimeline 按音频片段生成时间线缓冲。
 *   C. app 绑定：重写 actions.replan 走 NT.compile；提供 ntSetDoc 等动作；
 *        旧项目载入自动从 lyrics 迁移出 lyric 片段；
 *        保存时把 timeline 序列化进项目（保存/还原完整文档）。
 * ========================================================================== */
(function (global) {
  'use strict';
  var NT = global.NT;
  if (!NT) throw new Error('timeline-bridge.js 需要 core/nt/timeline-model.js');
  var J = global.J;
  var MARK = '__jzTimelineWrapped';
  function globalObj() { return typeof window !== 'undefined' ? window : global; }

  /* ------------------------------------------------------------- A. Renderer 包装 */
  function wrapRenderer() {
    if (!J || !J.Renderer || !J.Renderer.prototype || J.Renderer.prototype[MARK]) return;
    var proto = J.Renderer.prototype;
    var prev = proto.frame;
    proto.frame = function (ctx, plan, t, opt) {
      opt = opt || {};
      var tl = plan && plan.timeline;
      if (!tl) return prev.call(this, ctx, plan, t, opt);
      // Zilux2 独立引擎模式：整帧渲染（使用全曲歌词行，跨句残留/运镜连贯），除非当前时刻被 Folia 整段预设覆写
      if (plan.zilux2 && J.ZILUX2 && J.ZILUX2.render) {
        var secZ = NT.activeReplaceSection(tl, t);
        if (!(secZ && secZ.plan && secZ.plan.folia)) {
          return J.ZILUX2.render(this, ctx, plan, t, opt);
        }
      }
      var sec = NT.activeReplaceSection(tl, t);
      if (sec) {
        var st = Math.max(0, t - sec.start);
        var lp = sec.local || sec.plan;
        var zc = (lp && lp.zilux2) || (sec.plan && sec.plan.zilux2);
        if (zc && J.ZILUX2 && J.ZILUX2.render) {
          var sub = Object.assign({}, lp, { zilux2: zc, W: plan.W, H: plan.H, keyBg: plan.keyBg, lines: lp.lines || [] });
          return J.ZILUX2.render(this, ctx, sub, st, opt);
        }
        return prev.call(this, ctx, lp, st, opt);
      }
      if (plan.zilux2 && J.ZILUX2 && J.ZILUX2.render) return J.ZILUX2.render(this, ctx, plan, t, opt);
      if (tl.sections && tl.sections.length) {
        if (tl.gapPlan) return prev.call(this, ctx, tl.gapPlan, t, opt);
        return null;
      }
      return prev.call(this, ctx, plan, t, opt);
    };
    proto[MARK] = true;
  }

  /* ------------------------------------------------------------- B. 音频合成 */
  function sourcesOf(state) {
    var out = {};
    var a = state && state.audioSources;
    // 只收集当前时间轴文档中音频片段真正引用的 audioId（避免残留旧源被错误 fallback 使用）
    var usedIds = {};
    if (state && state.timeline) {
      NT.audioClipsOf(state.timeline).forEach(function (c) { usedIds[c.audioId || 'main'] = true; });
    }
    if (a && typeof a === 'object') {
      Object.keys(a).forEach(function (k) {
        if (a[k] && a[k].buffer && (usedIds[k] || !Object.keys(usedIds).length)) out[k] = NT.audio.sourceFromAudioBuffer(a[k].buffer);
      });
    }
    var orig = state && (state.audioOriginal || state.audio);
    if (orig && orig.buffer && usedIds['main']) {
      out.main = NT.audio.sourceFromAudioBuffer(orig.buffer);
    }
    return out;
  }
  function composeAudio(state, ctx) {
    var doc = state && state.timeline;
    if (!doc) return { applied: false };
    var clips = NT.audioClipsOf(doc);
    if (!clips.length) return { applied: false };
    var srcs = sourcesOf(state);
    if (!Object.keys(srcs).length) return { applied: false };
    // 签名里带上每个源的样本长度+首中尾采样指纹：换歌/替换 audioSources 后立即失效重混
    var srcFinger = Object.keys(srcs).sort().map(function (k) {
      var s = srcs[k], ch = s.getChannel ? s.getChannel(0) : null;
      var v1 = ch && ch.length > 100 ? ch[10] : 0, v2 = ch && ch.length > 1000 ? ch[Math.floor(ch.length / 2)] : 0, v3 = ch && ch.length > 100 ? ch[ch.length - 10] : 0;
      return k + ':' + s.length + ':' + Math.round(v1 * 1e6) + ',' + Math.round(v2 * 1e6) + ',' + Math.round(v3 * 1e6);
    }).join(';');
    var sig = srcFinger + '#' + JSON.stringify(clips.map(function (c) { return [c.id, c.start, c.end, c.sourceStart, c.gain, c.fadeIn, c.fadeOut, c.audioId, c.muted, c.trackId]; })) + '#tracks:' + JSON.stringify((doc.tracks || []).map(function (t) { return [t.id, !!t.muted, !!t.hidden]; }));
    if (state.__ntMixedSig === sig && state.__ntComposedMixed) {
      if (ctx && ctx.createBuffer && state.__ntComposedAudio) return { applied: true, audio: state.__ntComposedAudio, mixed: state.__ntComposedMixed };
      if (!ctx || !ctx.createBuffer) {
        var b = state.audio || state.audioOriginal || {};
        var metaOnly = Object.assign({}, b, {
          buffer: (state.__ntComposedAudio && state.__ntComposedAudio.buffer) || b.buffer,
          duration: state.__ntComposedMixed.length / state.__ntComposedMixed.sampleRate,
          peaks: NT.audio.waveformPeaks(state.__ntComposedMixed, 600)
        });
        return { applied: true, audio: metaOnly, mixed: state.__ntComposedMixed };
      }
    }
    var mixed = NT.audio.mixTimeline(doc, srcs, { duration: doc.duration });
    state.__ntMixedSig = sig; state.__ntComposedMixed = mixed;
    if (!ctx || !ctx.createBuffer) return { applied: false, mixed: mixed };
    var buffer = NT.audio.toAudioBuffer(ctx, mixed);
    var base = state.audio || state.audioOriginal || {};
    var audio = Object.assign({}, base, {
      buffer: buffer, duration: mixed.length / mixed.sampleRate,
      peaks: NT.audio.waveformPeaks(mixed, 600), bpm: base.bpm || 0, beats: base.beats || []
    });
    state.__ntComposeSig = sig; state.__ntComposedAudio = audio; state.__ntComposedMixed = mixed;
    return { applied: true, audio: audio, mixed: mixed };
  }

  /* ------------------------------------------------------------- C. 文档保障 */
  function ensureDoc(state) {
    if (!state) return null;
    if (state.timeline) return state.timeline;
    var p = state.project || {};
    var a = state.audio;
    var dur = Math.max(NT.LIMITS.MIN_DURATION, (a && a.duration) || 30);
    var hasLyrics = String(p.lyrics || '').trim().length > 0;
    var doc;
    if (hasLyrics && J && J.parseLyrics) {
      doc = NT.fromLegacyProject(p, J, a || null).doc;
    } else {
      doc = NT.createEmpty(dur);
    }
    if (a && a.duration) {
      if (!NT.audioClipsOf(doc).length) {
        var ar = NT.addClip(doc, { trackId: doc.tracks[0].id, kind: 'audio', name: p.audioName || '音频', start: 0, end: NT.round3(a.duration), sourceStart: 0, gain: 1, audioId: 'main' });
        if (ar.doc) doc = ar.doc;
      }
      if (doc.duration < a.duration) doc = Object.assign({}, doc, { duration: NT.round3(a.duration) });
    }
    state.timeline = doc;
    return doc;
  }

  /* ------------------------------------------------------------- D. app 绑定 */
  var compileCache = typeof Map !== 'undefined' ? new Map() : null;
  var basePlanCache = typeof Map !== 'undefined' ? new Map() : null;
  var lastCompiled = null;   // 最近一次编译结果（用于“启动期原生重规划”后的兜底恢复）

  /* ------------------------------------------------------------- 歌词双向同步
   * project.lyrics（左侧文本框 / 旧版行列表 / LRC 导入 / 清空）与
   * state.timeline 中的 lyric 片段互为镜像：
   *   · 文本侧变化（与上次同步值不同）→ 重建歌词片段（保留能匹配片段的 seed/overrides）
   *   · 时间轴侧变化（ntSetDoc 导致片段文本/数量/时间变化）→ 回写 project.lyrics 与 #lyrics
   * 非歌词片段（audio / preset / overlay / effect）一律不动。
   * ------------------------------------------------------------- */
  function lrcStamp(sec) {
    sec = Math.max(0, Number(sec) || 0);
    var m = Math.floor(sec / 60), s = sec - m * 60;
    return '[' + String(m).padStart(2, '0') + ':' + (s < 10 ? '0' : '') + s.toFixed(2) + ']';
  }
  function lyricClipsSig(doc) {
    return JSON.stringify(NT.lyricClipsOf(doc).map(function (c) {
      return [c.id, c.start, c.end, c.sourceStart, c.sourceDuration, c.text, c.wordTimes];
    }));
  }
  /** 用 lyric 片段重建 project.lyrics 文本（纯文本 LRC，保证 #lyrics 与 parseLyrics 干净可读） */
  function syncProjectFromClips(state) {
    if (!state || !state.project || !state.timeline) return;
    var clips = NT.lyricClipsOf(state.timeline);
    var rows = clips.map(function (c) { return lrcStamp(c.start) + String(c.text || '').replace(/\r?\n/g, ' ').trim(); });
    var txt = rows.join('\n');
    state.project.lyrics = txt;
    state.__ntSyncedProjectLyrics = txt;
    var A = global.JIZURA_APP;
    if (A && A.view && typeof A.view.onLyrics === 'function') A.view.onLyrics(txt);
  }
  /** 用 project.lyrics 重建 lyric 片段；尽量沿用旧片段 id / seed / lockedItems */
  function syncClipsFromProject(state) {
    if (!state || !state.project || !J || !J.parseLyrics || !NT) return state ? state.timeline : null;
    var P = state.project, raw = String(P.lyrics || '');
    var doc = ensureDoc(state);
    var parsed = J.parseLyrics(raw);
    var plines = (parsed && parsed.lines) || [];
    // 计算无时间戳行的时间（尽量复用 computeTiming，保证与旧引擎一致）
    var starts = [], ends = [];
    try {
      var tm = J.computeTiming ? J.computeTiming(P, parsed, state.audio || null) : null;
      starts = tm ? tm.starts : []; ends = tm ? tm.ends : [];
    } catch (e) {}
    var nonInter = plines.filter(function (l) { return l && !l.interlude && String(l.text || '').trim(); });
    var oldClips = NT.lyricClipsOf(doc);
    var T = P.timing || {};
    var lyricTrack = (doc.tracks || []).filter(function (t) { return t.kind === 'lyric'; })[0];
    if (!lyricTrack) lyricTrack = doc.tracks[0];
    var nextDoc = doc, usedOld = {};
    var newClipObjs = [];
    for (var i = 0; i < nonInter.length; i++) {
      var ln = nonInter[i], idx = plines.indexOf(ln);
      var text = String(ln.text || '').trim();
      var manual = null;
      if (T.lineTimes) {
        if (J.EDIT_EXT && J.EDIT_EXT.readMap) { try { manual = J.EDIT_EXT.readMap(T.lineTimes, parsed, idx); } catch (e) {} }
        if (manual == null && T.lineTimes[idx] != null) manual = Number(T.lineTimes[idx]);
      }
      var old = null;
      // 优先同索引匹配；若同一位置用户移动过片段，匹配接近 start 且文本相同的旧片段以保留种子
      for (var k = 0; k < oldClips.length; k++) {
        if (usedOld[oldClips[k].id]) continue;
        if (oldClips[k].text === text && Math.abs(oldClips[k].start - (manual != null ? manual : (starts[idx] != null ? starts[idx] : ln.start))) < 1.2) { old = oldClips[k]; break; }
      }
      if (!old && oldClips[i] && !usedOld[oldClips[i].id]) old = oldClips[i];
      if (old) usedOld[old.id] = true;
      var s0 = manual != null && isFinite(manual) ? manual : (ln.lrc != null ? ln.lrc : (starts[idx] != null && isFinite(starts[idx]) ? starts[idx] : (old ? old.start : i * 2.5)));
      s0 = Math.max(0, round3Safe(s0 + (T.lyricOffset || 0)));
      var nxtStart = null;
      for (var j = i + 1; j < nonInter.length; j++) {
        var nl = nonInter[j], nidx = plines.indexOf(nl), ns = nl.lrc != null ? nl.lrc : starts[nidx];
        if (ns != null && isFinite(ns) && ns > s0) { nxtStart = ns; break; }
      }
      var s1 = nxtStart != null ? nxtStart - 0.08 : (ends[idx] != null && isFinite(ends[idx]) ? Math.max(s0 + 0.2, ends[idx]) : (old ? old.end : s0 + 2.5));
      if (nxtStart != null && s1 < s0 + 0.15) s1 = s0 + Math.min(0.2, Math.max(0.05, nxtStart - s0));
      if (s1 <= s0 + 0.05) s1 = s0 + 1.5;
      // 纯文本编辑且时间未变时保留用户已调好的时长
      if (old && old.text === text && Math.abs(old.start - s0) < 0.03) s1 = old.end;
      var dur = Math.max(0.15, round3Safe(s1 - s0));
      var wt = null;
      if (Array.isArray(ln.wordTimes) && ln.wordTimes.length) {
        wt = ln.wordTimes.map(function (w) { return { t: round3Safe(Math.max(0, w.t - s0)), text: String(w.text || '') }; });
      } else if (old && old.wordTimes && old.text === text) wt = old.wordTimes;
      newClipObjs.push({
        trackId: lyricTrack.id, kind: 'lyric', name: '歌词', start: round3Safe(s0), end: round3Safe(s0 + dur),
        sourceStart: ln.lrc != null ? round3Safe(ln.lrc) : round3Safe(s0), sourceDuration: round3Safe(dur),
        text: text, wordTimes: wt, lineKey: (old && old.lineKey) || ('L' + i), srcIndex: ln.src != null ? ln.src : idx,
        seed: old ? old.seed : NT.hashSeed((P.seed >>> 0) || 1, i + 101), lockedItems: old ? old.lockedItems : {},
        lineId: old ? old.lineId : null,
        _reuseId: old ? old.id : null
      });
    }
    // 移除全部旧 lyric 片段，再按计算结果加入（保留 _reuseId）
    var ids = oldClips.map(function (c) { return c.id; });
    if (ids.length) nextDoc = NT.removeClips(nextDoc, ids);
    for (var q = 0; q < newClipObjs.length; q++) {
      var spec = newClipObjs[q], wantId = spec._reuseId; delete spec._reuseId;
      if (wantId) spec.id = wantId;
      var r = NT.addClip(nextDoc, spec);
      if (r.doc) nextDoc = r.doc;
    }
    state.timeline = nextDoc;
    state.__ntSyncedProjectLyrics = raw;
    state.__ntSyncedClipSig = lyricClipsSig(nextDoc);
    if (compileCache) compileCache.clear();
    return nextDoc;
  }
  function round3Safe(v) { return Math.round(v * 1000) / 1000; }

  /** 若 project.lyrics 自上次同步后被外部修改（文本框 / 行内编辑 / 撤销 / 清空），同步回时间轴 */
  function ensureLyricsSyncedIntoTimeline(state) {
    if (!state || !state.project || !state.timeline) return;
    var pLy = String(state.project.lyrics || '');
    var cSig = lyricClipsSig(state.timeline);
    if (state.__ntSyncedProjectLyrics !== undefined && pLy !== state.__ntSyncedProjectLyrics) {
      syncClipsFromProject(state);
    } else if (state.__ntSyncedClipSig !== undefined && cSig !== state.__ntSyncedClipSig) {
      // 片段被绕过 ntSetDoc 直接改动：以片段为准回写文本
      syncProjectFromClips(state);
    } else if (state.__ntSyncedProjectLyrics === undefined) {
      // 初次绑定：若已有 lyric 片段（音乐导入/时间轴载入），以片段为准初始化基准；否则迁移文本
      if (NT.lyricClipsOf(state.timeline).length) syncProjectFromClips(state);
      else state.__ntSyncedProjectLyrics = pLy;
      state.__ntSyncedClipSig = lyricClipsSig(state.timeline);
    }
  }

  /** 供 legacy-ui 的本地 replan() 调用：保证无论谁触发重规划，最终 plan 都来自时间轴编译 */
  function compileInto(state) {
    if (!state || !J || !NT.compile) return null;
    try { ensureLyricsSyncedIntoTimeline(state); } catch (e) { console.warn('[nt] lyric sync (compileInto) failed', e); }
    var doc = ensureDoc(state);
    if (!doc) return null;
    try {
      var audioLike = audioLikeFor(state);
      var out = NT.compile(J, state.project, audioLike, doc, { innerPlan: J.plan, cache: compileCache });
      state.plan = out.plan;
      state.timelineCompiled = out;
      lastCompiled = out;
      state.need = true;
      // 关键：若此刻 state.plan 被别的路径（boot/commit 等）替换回原生 plan，再补一次
      if (state.plan !== out.plan) { state.plan = out.plan; state.need = true; }
      return state.plan;
    } catch (e) { console.error('[nt] compileInto failed', e); return null; }
  }
  function audioLikeFor(state) {
    var T = (state.project && state.project.timing) || {};
    return state.audio ? (function () {
      var a = Object.assign({}, state.audio);
      if (T.bpm > 0) a.beats = J.beatGrid(T.bpm, T.beatOffset || 0, state.audio.duration);
      return a;
    })() : null;
  }
  /* ------------------------------------------------------------- D0. 精确歌词时长 */
  // 引擎原生会把最后一行歌词用估算时长截短；新时间轴里每个 lyric 片段是独立段落，
  // 它的显示时长应当等于片段的 sourceDuration（或 clip 时长）。这里包装一次 J.plan 的输入处理：
  // 在 __jzLyricExactSpan 标记存在时，把该行时间戳固定为 [base, base+sourceDur] 并让引擎按此生成。
  function wrapExactLyricDuration() {
    if (!J || !J.plan || J.plan.__jzExactWrapped) return;
    var prev = J.plan;
    J.plan = function (project, audio) {
      var g = (typeof window !== 'undefined' ? window : global);
      var ex = g.__jzLyricExactSpan;
      if (ex && ex.dur > 0 && project && project.lyrics) {
        // 在 project.timing 里设置 lineDurations，让编辑扩展 / computeTiming 按精确时长处理
        project = Object.assign({}, project, { timing: Object.assign({}, project.timing, { lineDurations: Object.assign({}, (project.timing && project.timing.lineDurations) || {}, { '0': ex.dur }) }) });
      }
      return prev.call(J, project, audio);
    };
    J.plan.__jzExactWrapped = true;
  }
  wrapExactLyricDuration();
  /* ------------------------------------------------------------- D0b. Folia 片段注入歌词 */
  // Folia 整帧渲染需要 plan.lines（它按行取歌词文本）。Folia 预设片段本身没有 lyric 片段时，
  // 从时间线文档里取与片段时间重叠的 lyric 片段文本，生成临时歌词写进局部 plan。
  function applyFoliaText(plan, templateProject, clip, dur) {
    if (!plan || !plan.folia) return plan;
    var g = globalObj();
    var doc = g.__jzCompileDoc;
    if (!doc) return plan;
    var s0 = clip.start, s1 = clip.end;
    var lines = NT.lyricClipsOf(doc).filter(function (l) { return l.end > s0 + 1e-3 && l.start < s1 - 1e-3; });
    if (!lines.length) return plan;
    // 用片段区间重新生成带时间和逐词标签的歌词（相对片段起点）
    var actual = templateProject.__ntFoliaText;
    if (typeof actual === 'string' && actual.length) {
      var tmp = Object.assign({}, templateProject, { __ntFoliaText: undefined, lyrics: actual, title: '', artist: '', seed: (clip.seed >>> 0) || 1 });
      var np = J.plan(tmp, null);
      if (J.FOLIA && J.FOLIA.attach) { try { J.FOLIA.attach(np, tmp); } catch (e) {} }
      // 保留新生成的歌词行（引擎会按歌词时间计算 visEnd）；folia 参数沿用当前 plan
      if (np.lines && np.lines.length) { plan.lines = np.lines; plan.duration = np.duration; }
    }
    if (J.FOLIA && J.FOLIA.attach) { try { plan.folia = Object.assign({}, plan.folia, { seed: (clip.seed >>> 0) || (plan.folia && plan.folia.seed) || 1 }); } catch (e) {} }
    return plan;
  }
  function bindApp(A) {
    if (!A || !A.state || A.__ntBound) return;
    A.__ntBound = true;
    var state = A.state;
    var internalCtx = null;
    function getBridgeAudioCtx() {
      try {
        if (!internalCtx) internalCtx = new (global.AudioContext || global.webkitAudioContext)();
        return internalCtx;
      } catch (e) { return null; }
    }
    var origReplan = A.actions.replan;
    A.actions.replan = function () {
      var callOpts = arguments[0];
      var isPreview = !!(callOpts && callOpts.preview);
      try { ensureLyricsSyncedIntoTimeline(state); } catch (e) { console.warn('[nt] lyric sync failed', e); }
      var doc = ensureDoc(state);
      if (isPreview) {
        // 轻量预览重排：跳过音频混音、旧版行列表 DOM 重建与磁盘自动保存，仅做片段编译并标记画面重绘
        if (doc && NT.compile && J) {
          try {
            state.__ntSyncedProjectLyrics = state.project.lyrics;
            state.__ntSyncedClipSig = lyricClipsSig(doc);
            var pOut = NT.compile(J, state.project, audioLikeFor(state), doc, { innerPlan: J.plan, cache: compileCache });
            state.plan = pOut.plan;
            try {
              if (state.project.mode === 'folia' && J.FOLIA && J.FOLIA.attach) J.FOLIA.attach(state.plan, state.project);
              if (state.project.mode === 'zilux2' && J.ZILUX2 && J.ZILUX2.attach) J.ZILUX2.attach(state.plan, state.project);
              if (J.CUSTOM_BG && J.CUSTOM_BG.applyToPlan) J.CUSTOM_BG.applyToPlan(state.plan, state.project);
            } catch (e) {}
            state.timelineCompiled = pOut; lastCompiled = pOut; state.need = true;
            if (A.view && typeof A.view.onTime === 'function') { try { A.view.onTime(state.t || 0); } catch (e) {} }
            return state.plan;
          } catch (e) {}
        }
      }
      // 音频：若已有源缓冲，按音频片段重新合成 state.audio（保持原始缓冲在 audioOriginal）
      if (state.audio && state.audio.buffer && !state.__ntOrigSaved) { state.audioOriginal = state.audio; state.__ntOrigSaved = true; }
      if (doc && !state.exporting && !state.__ntMixingLocalSwap && NT.audio && (state.audioOriginal || state.audio)) {
        try {
          var mixedRes = composeAudio(state, null);
          if (mixedRes.applied && mixedRes.mixed) {
            // 若此刻 AudioContext 已存在，直接合成 AudioBuffer 写回 state.audio.buffer，杜绝随机/replan 后还播上一首
            var aCtx = getBridgeAudioCtx();
            var mixedOut = aCtx ? composeAudio(state, aCtx) : mixedRes;
            var prevOrig = state.audioOriginal || state.audio || {};
            var playBuf = (mixedOut.applied && mixedOut.audio && mixedOut.audio.buffer) ? mixedOut.audio.buffer : prevOrig.buffer;
            state.audio = Object.assign({}, prevOrig, {
              buffer: playBuf,
              duration: mixedRes.mixed.length / mixedRes.mixed.sampleRate,
              peaks: NT.audio.waveformPeaks(mixedRes.mixed, 600),
              name: (doc && NT.audioClipsOf(doc)[0] && NT.audioClipsOf(doc)[0].name) || prevOrig.name
            });
            state.audioComposed = state.audio;
          }
        } catch (e) { console.warn('[nt] audio meta', e); }
      }
      var r = origReplan.apply(this, arguments);
      if (doc && NT.compile && J) {
        try {
          var out = NT.compile(J, state.project, audioLikeFor(state), doc, { innerPlan: J.plan, cache: compileCache });
          state.plan = out.plan;
          // 时间轴覆盖 plan 后重新挂载 Folia / Zilux2 渲染配置（否则 time 轴编译会把 zilux2 字段弄丢）
          try {
            if (state.project.mode === 'folia' && J.FOLIA && J.FOLIA.attach) J.FOLIA.attach(state.plan, state.project);
            if (state.project.mode === 'zilux2' && J.ZILUX2 && J.ZILUX2.attach) J.ZILUX2.attach(state.plan, state.project);
            if (J.CUSTOM_BG && J.CUSTOM_BG.applyToPlan) J.CUSTOM_BG.applyToPlan(state.plan, state.project);
          } catch (e) {}
          state.timelineCompiled = out;
          lastCompiled = out;
          state.need = true;
          A.view.onPlan(state.plan);
          if (typeof global.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
            try { global.dispatchEvent(new CustomEvent('nt:doc-changed')); } catch (e) {}
          }
        } catch (e) { console.error('[nt] compile failed', e); }
      }
      return state.plan;
    };
    A.actions.ntSetDoc = function (doc, opts) {
      var prevSig = state.timeline ? lyricClipsSig(state.timeline) : '';
      state.timeline = doc;
      if (doc && lyricClipsSig(doc) !== prevSig) {
        // 时间轴侧（含浮窗）改了歌词片段：先回写 project.lyrics，再编译
        try { syncProjectFromClips(state); } catch (e) {}
      }
      if (compileCache) compileCache.clear();
      if (opts && opts.preview) A.actions.replan({ preview: true });
      else A.actions.replan();
      if (!opts || (opts.autosave !== false && !opts.preview)) { try { A.actions.autosave(); } catch (e) {} }
      return state.plan;
    };
    A.queries.ntDoc = function () { return state.timeline; };
    // 本地手动导入音频文件：重置音频源缓存并更新 audioOriginal 为刚分析的新文件（替换在线源/旧源）
    var origLoadAudio = A.actions.loadAudioFile;
    if (typeof origLoadAudio === 'function') {
      A.actions.loadAudioFile = function (f, restored) {
        // 在 origLoadAudio 内部 replan() 触发前暂停桥内混音，避免旧 audioOriginal 在新文件分析完成前被混回 state.audio 并被误存为原始源
        state.__ntLocalAudioSeq = (state.__ntLocalAudioSeq || 0) + 1;
        var mySeq = state.__ntLocalAudioSeq;
        state.__ntMixingLocalSwap = true;
        try {
          var p = origLoadAudio.apply(this, arguments);
          return Promise.resolve(p).then(function (ok) {
            state.__ntMixingLocalSwap = false;
            if (ok !== false && state.__ntLocalAudioSeq === mySeq && state.audio && state.audio.buffer) {
              var fresh = state.audio;
              state.__ntMixedSig = ''; state.__ntComposeSig = '';
              state.__ntComposedMixed = null; state.__ntComposedAudio = null; state.audioComposed = null;
              state.audioOriginal = fresh; state.__ntOrigSaved = true; state.__ntOnlineAudioLoaded = false;
              state.__ntMixingLocalSwap = false;
              return applyLocalClipsAndReplan(fresh, f);
            }
            return ok;
          });
        } catch (err) { state.__ntMixingLocalSwap = false; return Promise.reject(err); }
      };
    }
    function applyLocalClipsAndReplan(srcAudio, f) {
      var dur = srcAudio.duration || 30;
      var doc = ensureDoc(state);
      if (doc && NT.audioClipsOf) {
        var oldA = NT.audioClipsOf(doc);
        var d = oldA.length ? NT.removeClips(doc, oldA.map(function (x) { return x.id; })) : doc;
        var aTrack = (d.tracks || []).filter(function (t) { return t.kind === 'audio'; })[0] || d.tracks[0];
        var r = NT.addClip(d, { trackId: aTrack.id, kind: 'audio', name: (f && f.name) || srcAudio.name || '音频', start: 0, end: dur, sourceStart: 0, sourceDuration: dur, audioId: 'main', gain: 1 });
        if (r.doc) { state.timeline = r.doc; state.project.audioName = (f && f.name) || state.project.audioName; A.actions.replan(); }
      } else {
        A.actions.replan();
      }
      if (A.view && typeof A.view.onAudio === 'function') A.view.onAudio(state.audio, (f && f.name) || '', J.fmtTime(dur) + ' · 约 ' + (srcAudio.bpm || 0) + 'BPM');
      return true;
    }
    var origRestoreSong = A.actions.restoreSong;
    if (typeof origRestoreSong === 'function') {
      A.actions.restoreSong = function () {
        if (state.__ntOnlineAudioLoaded && state.audio && state.audio.buffer) return Promise.resolve(false);
        return origRestoreSong.apply(this, arguments);
      };
    }
    // 旧版行列表「开始时间」/「时长」修改 → 同步到对应歌词片段
    function lyricIdxOfPlan(i) {
      var L = (state.plan && state.plan.lines) || [];
      var target = L[i];
      if (!target) return i;
      return i;
    }
    var origSetLineTime = A.actions.setLineTime;
    if (typeof origSetLineTime === 'function') {
      A.actions.setLineTime = function (i, v) {
        var r = origSetLineTime.apply(this, arguments);
        try {
          var lcs = NT.lyricClipsOf(ensureDoc(state)), c = lcs[lyricIdxOfPlan(i)];
          if (c && isFinite(v) && Math.abs(c.start - v) > 0.002) {
            state.timeline = NT.moveClip(state.timeline, c.id, 'set', v);
            syncProjectFromClips(state);
            A.actions.replan();
          } else state.__ntSyncedClipSig = lyricClipsSig(state.timeline);
        } catch (e) {}
        return r;
      };
    }
    var origSetLineDur = A.actions.setLineDuration;
    if (typeof origSetLineDur === 'function') {
      A.actions.setLineDuration = function (i, dur) {
        var r = origSetLineDur.apply(this, arguments);
        try {
          var lcs = NT.lyricClipsOf(ensureDoc(state)), c = lcs[lyricIdxOfPlan(i)];
          if (c && isFinite(dur) && dur > 0.05) {
            var td = NT.setDuration(state.timeline, c.id, dur);
            state.timeline = NT.updateClip(td, c.id, { sourceDuration: round3Safe(dur) });
            state.__ntSyncedProjectLyrics = state.project.lyrics; // 行时长改走片段同步，不重建 LRC 时间戳
            state.__ntSyncedClipSig = lyricClipsSig(state.timeline);
            A.actions.replan();
          }
        } catch (e) {}
        return r;
      };
    }
    // 清空歌词 / 导入 LRC：同步到歌词轨片段（保证时间轴歌词块一并消失或替换）
    var origClearLyrics = A.actions.clearLyrics;
    if (typeof origClearLyrics === 'function') {
      A.actions.clearLyrics = function () {
        var r = origClearLyrics.apply(this, arguments);
        try {
          var d = ensureDoc(state), lcs = NT.lyricClipsOf(d);
          if (lcs.length) state.timeline = NT.removeClips(d, lcs.map(function (c) { return c.id; }));
          state.project.lyrics = ''; state.__ntSyncedProjectLyrics = '';
          A.actions.replan();
          A.view.onLyrics('');
        } catch (e) {}
        return r;
      };
    }
    var origLoadLrc = A.actions.loadLrc;
    if (typeof origLoadLrc === 'function') {
      A.actions.loadLrc = function (text) {
        state.__ntSyncedProjectLyrics = '__pending_lrc_' + Math.random();
        var r = origLoadLrc.apply(this, arguments);
        try { syncClipsFromProject(state); A.actions.replan(); } catch (e) {}
        return r;
      };
    }
    // 旧项目载入时：丢弃旧 timeline（随项目走），由 ensureDoc 从 lyrics 迁移
    var origLoad = A.actions.loadProject;
    if (typeof origLoad === 'function') {
      A.actions.loadProject = function (json) {
        state.timeline = null;
        if (compileCache) compileCache.clear();
        var np = origLoad.apply(this, arguments);
        if (json && json.timeline) {
          state.timeline = NT.normalize(json.timeline, { duration: NT.num(np && np.timelineDuration, 30) });
          A.actions.replan();
        }
        return np;
      };
    }
    var origReset = A.actions.resetAll;
    if (typeof origReset === 'function') {
      A.actions.resetAll = function () {
        state.timeline = null; state.audioOriginal = null; state.__ntOrigSaved = false;
        state.__ntMixedSig = ''; state.__ntComposeSig = ''; state.__ntComposedMixed = null; state.__ntComposedAudio = null; state.audioComposed = null;
        if (compileCache) compileCache.clear();
        var r = origReset.apply(this, arguments);
        state.timeline = ensureDoc(state);
        A.actions.replan();
        return r;
      };
    }
    var origSerialize = A.actions.serializeProject;
    if (typeof origSerialize === 'function') {
      A.actions.serializeProject = function () {
        var o = origSerialize.apply(this, arguments);
        if (state.timeline) o.timeline = state.timeline;
        return o;
      };
    }
  }

  var api = {
    wrapRenderer: wrapRenderer, composeAudio: composeAudio, ensureDoc: ensureDoc, sourcesOf: sourcesOf,
    compileInto: compileInto,
    rebuildAudio: function (state, ctx) {
      var c = ctx || (function () { try { return new (global.AudioContext || global.webkitAudioContext)(); } catch (e) { return null; } })();
      var r = composeAudio(state, c);
      if (r.applied) { state.audioComposed = r.audio; state.audio = Object.assign({}, state.audio || {}, r.audio); }
      return r;
    }
  };
  global.JZ_TIMELINE_API = api;
  // ---------------------------------------------------------------- 启动期兜底
  // legacy-ui 的 boot() 可能把原生 J.plan 的结果写回 state.plan（绕过 actions.replan）。
  // 启动后短时间内监测：一旦 state.plan 不再含时间轴而文档存在，就重新编译装回。
  function guardNativeOverwrite() {
    if (typeof setInterval !== 'function') return;
    var ticks = 0;
    var timer = setInterval(function () {
      ticks++;
      var A = global.JIZURA_APP; var state = A && A.state;
      if (!state) return;
      // 只处理“启动期”及后续偶发：文档存在、尚未导出、state.plan 被非时间轴计划覆盖
      if (state.timeline && state.plan && !state.plan.timeline && !state.exporting && lastCompiled) {
        // 仅在原生 plan 的 duration/cuts 与该文档无关（即不是时间轴编译产物）时恢复
        try {
          var out = NT.compile(J, state.project, audioLikeFor(state), state.timeline, { innerPlan: J.plan, cache: compileCache });
          state.plan = out.plan; state.timelineCompiled = out; lastCompiled = out; state.need = true;
          try {
            if (state.project.mode === 'folia' && J.FOLIA && J.FOLIA.attach) J.FOLIA.attach(state.plan, state.project);
            if (state.project.mode === 'zilux2' && J.ZILUX2 && J.ZILUX2.attach) J.ZILUX2.attach(state.plan, state.project);
          } catch (e) {}
        } catch (e) {}
      }
      if (ticks > 240) clearInterval(timer); // 最多守护 ~48 秒（覆盖启动 + 初次交互）
    }, 200);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }
  guardNativeOverwrite();
  if (J && J.Renderer) wrapRenderer();
  if (global.JIZURA_APP) bindApp(global.JIZURA_APP);
  // app.js 初始化在本文件之后执行时通过惰性钩子：在 init 完成后 bind（包装 init）
  if (global.JIZURA_APP && typeof global.JIZURA_APP.init === 'function' && !global.JIZURA_APP.__ntInitWrapped) {
    var A = global.JIZURA_APP;
    var origInit = A.init;
    A.init = function () {
      var r = origInit.apply(this, arguments);
      bindApp(A);
      ensureDoc(A.state);
      try { A.actions.replan(); } catch (e) { console.error('[nt] init replan', e); }
      return r;
    };
    A.__ntInitWrapped = true;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
