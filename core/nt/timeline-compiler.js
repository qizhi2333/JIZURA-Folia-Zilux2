/* ============================================================================
 * core/nt/timeline-compiler.js — 把 TimelineDocument 编译成预览/导出共用的节目单
 * ----------------------------------------------------------------------------
 * 挂载：window.NT.compile（需要 window.NT / core/nt/timeline-model.js 与 window.J）。
 *
 * 核心思路（不改 engine.js）：
 *   · 把时间轴文档当作“多条片段轨”的节目单：
 *       audio  → 拼成一条主音频（按音频片段裁切/定位/增益合成 AudioBuffer）
 *       lyric  → 每个 lyric 片段各自用引擎 J.plan 生成本地镜头（局部时间 0..dur），
 *                然后平移到时间线；片段的 seed 映射到 project.seed，
 *                片段文本经临时 project.lyrics 注入（一条歌词 = 一个片段）。
 *       preset → 时间区间内指定 native/folia 预设。folia：整段渲染覆写；
 *                native：叠加该区间的镜头风格（通过临时 project 重规划该区间再合并 cuts）。
 *   · 产出节目单 plan（与原生 J.plan 输出同一形状），并挂 plan.timeline 元数据供
 *     Renderer 钩子使用。
 *   · 所有纯计算（无 DOM/AudioBuffer 依赖）可被 Node 测试：compile(project, audioLike, doc, J)。
 * ========================================================================== */
(function (global) {
  'use strict';
  var NT = global.NT;
  if (!NT) throw new Error('timeline-compiler.js 需要先加载 core/nt/timeline-model.js');

  /* ------------------------------------------------------------------ 小工具 */
  function hash32(a, b, c) { return NT.hashSeed((a | 0) ^ Math.imul((b | 0) + 0x9e3779b9, 0x85ebca6b), c | 0); }
  function sh(o, dt) { return Object.assign({}, o, { start: o.start - dt, end: o.end - dt }); }
  function timelineToLocal(plan, t0, t1) {
    // 对引擎 plan 做时间平移与裁剪：[t0,t1] 之外的 cuts 丢弃，区间内平移 -t0
    var p = Object.assign({}, plan);
    delete p.timeline;            // 防止局部 plan 再触发时间轴钩子
    delete p.foliaTimeline;
    p.lines = (plan.lines || []).map(function (l) { return sh(l, t0); });
    p.cuts = [];
    var eps = 1e-4;
    (plan.cuts || []).forEach(function (c) {
      if (c.end <= t0 + eps || c.start >= t1 - eps) return;
      var nc = Object.assign({}, c);
      if (nc.start < t0) nc.start = t0;
      if (nc.end > t1) nc.end = t1;
      nc.start = Math.max(0, nc.start - t0); nc.end = Math.max(nc.start + 1e-3, nc.end - t0);
      nc.dur = nc.end - nc.start;
      if (nc.companion) nc.companion = sh(nc.companion, t0);
      p.cuts.push(nc);
    });
    p.cuts.sort(function (a, b) { return a.start - b.start; });
    p.events = [];
    (plan.events || []).forEach(function (e) {
      if (e.t < t0 - 1 || e.t >= t1) return;
      var ne = Object.assign({}, e, { t: e.t - t0 });
      p.events.push(ne);
    });
    p.duration = Math.max(0.001, t1 - t0);
    return p;
  }
  function shiftPlanTo(plan, dt) {
    plan.cuts.forEach(function (c) { c.start += dt; c.end += dt; if (c.companion) { c.companion.start += dt; c.companion.end += dt; } });
    return plan;
  }

  /**
   * 单个 lyric 片段 → 局部 plan：
   *   - 用临时 project（仅该片段文本、seed=片段 seed，其余沿用模板但去掉全局 overrides/interludes/lineTimes，避免串扰）
   *   - 时间：用片段在源音频内的起止（sourceStart..sourceStart+dur）作为歌词时间戳，
   *     使片段内部动画节奏仍按真实演唱时长生成：先按源时间生成，再整体平移到 0，长度截到 dur。
   *   - 支持片段 lockedItems：layout/enter/exit/hold/cam/bg/decor/treat/trans 覆盖（映射到临时 project.overrides['0']）。
   */
  function buildLyricSection(J, planFn, templateProject, clip, ctx) {
    var dur = Math.max(0.1, clip.end - clip.start);
    var srcStart = Math.max(0, NT.num(clip.sourceStart, 0));
    var seedVal = (clip.seed >>> 0) || 1;
    var text = String(clip.text || '').replace(/\s+/g, ' ').trim();
    // 片段源时间：把 [srcStart, srcStart+sourceDur] 写成带时间戳的 LRC（逐词时间写进增强 <mm:ss.xx> 标签）
    var sourceDur = Math.max(0.1, NT.num(clip.sourceDuration, dur));
    var base = Math.max(0, srcStart);
    var stamp = function (t) {
      t = Math.max(0, t);
      var m = Math.floor(t / 60), s = t - m * 60;
      return '[' + String(m).padStart(2, '0') + ':' + (s < 10 ? '0' : '') + s.toFixed(2) + ']';
    };
    var lyricLine;
    if (Array.isArray(clip.wordTimes) && clip.wordTimes.length && clip.wordTimes.every(function (w) { return isFinite(NT.num(w && w.t, NaN)); })) {
      lyricLine = stamp(base) + clip.wordTimes.map(function (w) {
        var at = base + NT.num(w.t, 0);
        var mm = Math.floor(at / 60), ss = at - mm * 60;
        return '<' + String(mm).padStart(2, '0') + ':' + (ss < 10 ? '0' : '') + ss.toFixed(2) + '>' + String(w.text || '');
      }).join('');
    } else {
      lyricLine = stamp(base) + text;
    }
    var overrides = {};
    var li = clip.lockedItems || {};
    var cueIdx = clip.__cueIndex != null ? clip.__cueIndex : 0;
    var projOv = (templateProject.overrides && templateProject.overrides[cueIdx]) || {};
    var ov0 = {};
    ['layout', 'enter', 'exit', 'hold', 'cam', 'bg', 'treat', 'trans'].forEach(function (k) {
      if (typeof li[k] === 'string' && li[k]) ov0[k] = li[k];
    });
    ['layout', 'enter', 'exit', 'hold', 'cam', 'bg', 'treat', 'trans', 'decor'].forEach(function (k) {
      if (!ov0[k] && typeof projOv[k] === 'string' && projOv[k]) ov0[k] = projOv[k];
    });
    if (projOv.cuts) ov0.cuts = projOv.cuts;
    if (projOv.cutTech && typeof projOv.cutTech === 'object') ov0.cutTech = JSON.parse(JSON.stringify(projOv.cutTech));
    if (projOv.cutLayouts && typeof projOv.cutLayouts === 'object') ov0.cutLayouts = JSON.parse(JSON.stringify(projOv.cutLayouts));
    // 注意：clip.lockedItems.cutTime 是用户通过时间轴/可视化时间编辑器设置的最新主数据，优先于旧 project.overrides.cutTime
    var manualTotalDur = null;
    if (projOv.__lineDur != null && isFinite(+projOv.__lineDur)) manualTotalDur = +projOv.__lineDur;
    if (templateProject.timing && templateProject.timing.lineDurations) {
      var ldMap = templateProject.timing.lineDurations;
      var ldVal = ldMap[cueIdx] != null ? ldMap[cueIdx] : (ldMap[String(cueIdx)] != null ? ldMap[String(cueIdx)] : null);
      if (ldVal != null && isFinite(+ldVal)) {
        // 仅当该时长与片段实际时长有显著差异（用户手动拉长/缩短过）时作为行内显示范围
        manualTotalDur = Math.max(0.4, +ldVal);
      }
    }
    if (clip.lockedItems && clip.lockedItems.cutTime && typeof clip.lockedItems.cutTime === 'object') {
      ov0.cutTime = Object.assign({}, clip.lockedItems.cutTime);
    }
    // 一旦存在手动切点或显式行时长，本句显示范围以片段当前实际持续长度 dur 为下限（保证用户设置的时间不被旧 visEnd 截短）
    var hasAnyManualCut = (ov0.cutTime && Object.keys(ov0.cutTime).length > 0);
    if (hasAnyManualCut || manualTotalDur != null) ov0.__lineDur = Math.max(dur, manualTotalDur || 0);
    if (clip.lockedItems && clip.lockedItems.cutTech && typeof clip.lockedItems.cutTech === 'object') {
      ov0.cutTech = Object.assign({}, ov0.cutTech || {}, JSON.parse(JSON.stringify(clip.lockedItems.cutTech)));
    }
    if (clip.lockedItems && clip.lockedItems.cuts && !ov0.cuts) ov0.cuts = clip.lockedItems.cuts;
    if (projOv.lock) { ov0.lock = true; if (projOv.lockedCuts) ov0.lockedCuts = JSON.parse(JSON.stringify(projOv.lockedCuts)); if (projOv.lockedSeed != null) ov0.lockedSeed = projOv.lockedSeed; }
    if (Object.keys(ov0).length) overrides['0'] = ov0;
    // 片段未单独指定引擎时，跟随全局渲染引擎（原生 / Folia / Zilux2）
    var segMode = (li.engine === 'folia' || li.engine === 'zilux2' || li.engine === 'native') ? li.engine : (templateProject.mode || 'native');
    var tmp = Object.assign({}, templateProject, {
      title: '', artist: '', lyrics: lyricLine, seed: ((seedVal ^ ((projOv.seed || 0) >>> 0)) >>> 0) || 1, overrides: overrides,
      timing: Object.assign({}, templateProject.timing, { lineTimes: {}, lineDurations: {}, interludes: [], offset: 0, snap: false, bpm: 0, tail: 0, useAudioLength: false }),
      mode: segMode,
      zilux2Mode: li.zilux2Mode || templateProject.zilux2Mode || 'wenflash',
      zilux2Seed: seedVal,
      foliaSeed: seedVal
    });
    // seed 已经是片段的最终种子；引擎内部会再做 J.h(project.seed, li+1, ov.seed) 混淆，这里做逆映射使结果确定且互不影响
    // （只要 seed 不同，plan 就不同；无需与旧项目逐位一致）
    if (typeof li.foliaMode === 'string' && J.FOLIA && J.FOLIA.MODES[li.foliaMode]) {
      tmp.mode = 'folia'; tmp.foliaMode = li.foliaMode;
      if (li.foliaParams && typeof li.foliaParams === 'object') tmp.foliaParams = Object.assign({}, tmp.foliaParams, li.foliaParams);
      if (li.foliaPalette) tmp.foliaPalette = li.foliaPalette;
      tmp.foliaSeed = seedVal;
    }
    // 引擎的 computeTiming 对最后一行默认会加长（tail=0 时仍按字数估）。我们用 sourceDuration 限制：
    // ★ 引擎会按自身歌词时长重算 plan.duration/镜头起止；这里临时给一个足够长的无时间戳定位（不改变真实时间），
    //   只需引擎别把最终一行按“估算时长”压短。用 globalThis 标记让 content-timing 包装对本次调用跳过 clamp。
    if (ctx && ctx.skipEngineClamp) { var gg = (typeof window !== 'undefined' ? window : global); gg.__jzLyricExactSpan = { dur: sourceDur }; }
    var p;
    try { p = planFn(tmp, ctx && ctx.audioLike ? ctx.audioLike : null); }
    finally { if (ctx && ctx.skipEngineClamp) { var gg2 = (typeof window !== 'undefined' ? window : global); delete gg2.__jzLyricExactSpan; } }
    if (tmp.mode === 'folia' && J.FOLIA && J.FOLIA.attach) { try { J.FOLIA.attach(p, tmp); } catch (e) {} }
    if (tmp.mode === 'zilux2' && J.ZILUX2 && J.ZILUX2.attach) { try { J.ZILUX2.attach(p, tmp); } catch (e) {} }
    // 修正：该行 local plan 的可见终点不得超过 sourceDur（以引擎结果为基础）
    var ln = p.lines && p.lines[0];
    var srcEnd = base + sourceDur;
    if (ln) {
      // 若用户手动设定了持续时长或切点时间（cutTime），把行显示终点扩展到允许的最大切点范围（受 sourceDur 约束）
      var hasManualCt = ov0.cutTime && Object.keys(ov0.cutTime).length > 0;
      if (hasManualCt || manualTotalDur != null) {
        var spanEnd = Math.max(srcEnd, base + dur);
        ln.end = spanEnd;
        ln.visEnd = spanEnd;
      }
      if (ln.end > srcEnd + 1e-3) {
        ln.end = Math.max(srcEnd, ln.visEnd || srcEnd);
        if (ln.visEnd > ln.end) ln.visEnd = ln.end;
      }
      // 若引擎把显示终点拉得过短（最后一行 visEnd=min(e, s+max(3.6,...))），确保片段至少显示到 sourceDur（受 ends 限制）
      if (ln.visEnd < srcEnd - 1e-3) ln.visEnd = Math.min(srcEnd, Math.max(ln.visEnd, ln.start + Math.max(0.5, (srcEnd - ln.start))));
    }
    var local = timelineToLocal(p, base, srcEnd);
    local._built = 'lyric';
    // 片段显示时长 = clip 的时长（可由用户裁短）；局部 plan 的 cuts 若超出则裁掉
    local.cuts = local.cuts.filter(function (c) { return c.start < dur - 1e-4 && c.end > 0.001; }).map(function (c) {
      if (c.end > dur) { c.end = dur; c.dur = Math.max(0.01, c.end - c.start); }
      if (c.start < 0) c.start = 0;
      return c;
    });
    local.duration = dur;
    // timelineToLocal 已经把 lines 的 start/end 平移了 -base；这里确保未平移的字段对齐，避免二次相减变成负值
    local.lines.forEach(function (l) { if (l.start > 0.5 || base < 0.01) { l.start = Math.max(0, l.start - base); l.end = Math.max(l.start + 0.05, l.end - base); if (l.visEnd != null) l.visEnd = Math.max(l.start, l.visEnd - base); } else { l.start = 0; l.end = Math.min(dur, srcEnd - base); l.visEnd = l.end; } });
    return local;
  }

  /**
   * 单个 Folia 预设片段 → 局部 folia plan（renderer 走 folia 分支的整段覆写）。
   * 取整首歌的 plan 作模板（保留 style/theme/fx），把 folia 参数按片段设置覆盖。
   */
  function buildFoliaSection(J, planFn, templateProject, clip, ctx) {
    var dur = Math.max(0.1, clip.end - clip.start);
    var pr = clip.preset || {};
    // 收集该时间区间内的歌词行（相对片段起点），让 Folia 模式有字可画
    var doc = ctx && ctx.doc;
    var text = '';
    if (doc) {
      var s0 = clip.start, s1 = clip.end;
      var lines = NT.lyricClipsOf(doc).filter(function (l) { return l.end > s0 + 1e-3 && l.start < s1 - 1e-3; });
      text = lines.map(function (l) {
        var st = Math.max(0, l.start - s0);
        var mm = Math.floor(st / 60), ss = st - mm * 60;
        var tag = '[' + String(mm).padStart(2, '0') + ':' + (ss < 10 ? '0' : '') + ss.toFixed(2) + ']';
        if (Array.isArray(l.wordTimes) && l.wordTimes.length) {
          return tag + l.wordTimes.map(function (w) { var at = st + NT.num(w.t, 0); var m2 = Math.floor(at / 60), s2 = at - m2 * 60; return '<' + String(m2).padStart(2, '0') + ':' + (s2 < 10 ? '0' : '') + s2.toFixed(2) + '>' + String(w.text || ''); }).join('');
        }
        return tag + String(l.text || '');
      }).join('\n');
    }
    var tmp = Object.assign({}, templateProject, {
      mode: 'folia', foliaMode: pr.mode || pr.id || templateProject.foliaMode,
      foliaParams: Object.assign({}, templateProject.foliaParams || {}, pr.params || {}),
      foliaPalette: pr.palette || templateProject.foliaPalette,
      foliaSeed: (clip.seed >>> 0) || 1,
      lyrics: text || templateProject.lyrics, title: '', artist: ''
    });
    // 片段起点偏移：文本用片段内相对时间（st 从 0 计），plan 的 lines 会从 0 开始；随后平移 clip.start
    var p = planFn(tmp, ctx && ctx.audioLike ? ctx.audioLike : null);
    if (J.FOLIA && J.FOLIA.attach) { try { J.FOLIA.attach(p, tmp); } catch (e) {} }
    // 局部区间：取 [0,dur]（folia 通常按整首/歌词节拍渲染；区间重映射到 0..dur）
    var local = timelineToLocal(p, 0, dur);
    local.duration = dur;
    local._built = 'folia';
    // 保留 plan.folia 元数据（相对原样）
    if (p.folia) local.folia = p.folia;
    return local;
  }

  /**
   * preset 片段（native 引擎样式）：该区间用指定 style/theme/mood/seed 重新规划，合并 cuts/events。
   */
  function buildNativePresetSection(J, planFn, templateProject, clip, ctx) {
    var dur = Math.max(0.1, clip.end - clip.start);
    var pr = clip.preset || {};
    var tmp = Object.assign({}, templateProject, {
      mode: 'native',
      seed: (clip.seed >>> 0) || 1,
      themeId: pr.engine === 'theme' && pr.id ? pr.id : (templateProject.themeId || null),
      style: pr.engine === 'native' && pr.id && ctx.J && ctx.J.STYLES && ctx.J.STYLES[pr.id] ? pr.id : templateProject.style
    });
    if (pr.params && typeof pr.params === 'object') {
      if (pr.params.style) tmp.style = pr.params.style;
      if (pr.params.mood) tmp.mood = pr.params.mood;
    }
    // 临时把 lyrics 映射为整段：使用模板项目歌词，时间 0..dur 内按原节奏（不精确），取 [0,dur]
    var p = planFn(tmp, ctx && ctx.audioLike ? ctx.audioLike : null);
    var local = timelineToLocal(p, 0, dur);
    local.duration = dur;
    local._built = 'native-preset';
    return local;
  }

  function buildZilux2Section(J, planFn, templateProject, clip, ctx) {
    var dur = Math.max(0.1, clip.end - clip.start);
    var pr = clip.preset || {};
    var doc = ctx && ctx.doc;
    var lines = [];
    if (doc) {
      var s0 = clip.start, s1 = clip.end;
      lines = NT.lyricClipsOf(doc).filter(function (l) { return l.end > s0 + 1e-3 && l.start < s1 - 1e-3; });
    }
    var text = lines.map(function (l) {
      var st = Math.max(0, l.start - s0), mm = Math.floor(st / 60), ss = st - mm * 60;
      var tag = '[' + String(mm).padStart(2, '0') + ':' + (ss < 10 ? '0' : '') + ss.toFixed(2) + ']';
      if (Array.isArray(l.wordTimes) && l.wordTimes.length) {
        return tag + l.wordTimes.map(function (w) { var at = st + NT.num(w.t, 0), m2 = Math.floor(at / 60), s2 = at - m2 * 60; return '<' + String(m2).padStart(2, '0') + ':' + (s2 < 10 ? '0' : '') + s2.toFixed(2) + '>' + String(w.text || ''); }).join('');
      }
      return tag + String(l.text || '');
    }).join('\n');
    var tmp = Object.assign({}, templateProject, {
      mode: 'zilux2',
      zilux2Mode: pr.id || pr.mode || templateProject.zilux2Mode || 'wenflash',
      zilux2Params: Object.assign({}, templateProject.zilux2Params || {}, pr.params || {}),
      zilux2Palette: pr.palette || templateProject.zilux2Palette || 'nocturne',
      zilux2Seed: (clip.seed >>> 0) || 1,
      lyrics: text || templateProject.lyrics, title: '', artist: ''
    });
    var p = planFn(tmp, ctx && ctx.audioLike ? ctx.audioLike : null);
    if (J.ZILUX2 && J.ZILUX2.attach) { try { J.ZILUX2.attach(p, tmp); } catch (e) {} }
    var local = timelineToLocal(p, 0, dur);
    local.duration = dur;
    local._built = 'zilux2';
    if (p.zilux2) local.zilux2 = p.zilux2;
    return local;
  }

  /**
   * 主入口：把时间轴文档编译成节目单（形状同 J.plan 的结果，另带 timeline 元数据）。
   *  - 以“全曲基础 plan”为底（来自 project 的全局风格/歌词/原生或 Folia 选择），
   *    然后用文档里的 lyric 片段重建歌词计划；preset 片段在各自区间覆写。
   *  - 若文档里没有 lyric 片段但 project.lyrics 非空：按旧项目 back-compat 直接走基础 plan。
   *  返回：{ plan, audioPlan:[{clipId,t0,t1,sourceStart,gain,fadeIn,fadeOut,audioId}], sections:[...] }
   */
  NT.compile = function (J, project, audioLike, doc, opts) {
    opts = opts || {};
    doc = NT.normalize(doc, { duration: project.timelineDuration || 1 });
    var planFn = opts.innerPlan || J.plan;
    var cache = opts.cache || null;
    var templateSig = JSON.stringify([
      project.style, project.mood, project.fx, project.enabled, project.colors, project.fonts,
      project.themeId, project.aspect, project.res, project.fps, project.lang, project.typeset,
      project.unify, project.centerFree, project.centerDir, project.extra, project.wa, project.horror,
      project.typo, project.kinetic, project.extra2, project.texttracks, project.includeAudio
    ]);
    var baseKey = 'base|' + templateSig + '|' + (project.mode || '') + '|' + (project.seed || 0) + '|' + (project.overrides ? JSON.stringify(project.overrides) : '') + '|' + String(project.lyrics || '').length;
    var basePlan = (cache && cache.get(baseKey)) || null;
    if (!basePlan) {
      basePlan = planFn(project, audioLike);
      if (cache) cache.set(baseKey, basePlan);
    }
    function sectionKey(kind, c) {
      return kind + '|' + templateSig + '|' + JSON.stringify([
        c.id, c.__cueIndex, c.seed, c.text, c.sourceStart, c.sourceDuration, c.start, c.end, c.wordTimes, c.lockedItems, c.preset, c.kind, (project.overrides && project.overrides[c.__cueIndex]) || null
      ]);
    }
    function cachedBuild(kind, c, builder) {
      if (!cache) return builder();
      var k = sectionKey(kind, c);
      var hit = cache.get(k);
      if (hit) return hit;
      var built = builder();
      if (cache.size > 300) { var it = cache.keys().next(); if (!it.done) cache.delete(it.value); }
      cache.set(k, built);
      return built;
    }
    var lyricClips = NT.lyricClipsOf(doc);
    var presetClips = NT.presetClipsOf(doc);
    var audioClips = NT.audioClipsOf(doc);
    var timeline = {
      docId: opts.docId || null,
      // 每个片段的局部节目单（时间线时间）及元数据；渲染器按 t 选择 active section
      sections: [],  // {id, kind, start, end, plan, folia?, overlay?}
      audio: audioClips.map(function (c) {
        return { clipId: c.id, start: c.start, end: c.end, sourceStart: c.sourceStart, gain: c.gain, fadeIn: c.fadeIn, fadeOut: c.fadeOut, audioId: c.audioId, muted: !!c.muted, trackId: c.trackId };
      }),
      gap: {   // 无片段覆盖区间：沿用基础 plan（原始全局效果）
        plan: basePlan
      }
    };
    // 0) 歌词行：每个 lyric 片段编译为独立局部节目单
    var hasLyricSections = lyricClips.length > 0;
    var finalPlan = basePlan;
    lyricClips.forEach(function (c, idx) {
      var cScoped = Object.assign({}, c, { __cueIndex: idx });
      var local = cachedBuild('lyric', cScoped, function () { return buildLyricSection(J, planFn, project, cScoped, { audioLike: null, skipEngineClamp: true }); });
      var placed = Object.assign({}, local);
      placed.cuts = local.cuts.map(function (x) { return Object.assign({}, x, { start: x.start + c.start, end: x.end + c.start }); });
      if (placed.folia) placed.folia = local.folia;
      timeline.sections.push({ id: c.id, kind: 'lyric', start: c.start, end: c.end, plan: placed, local: local, clip: c, overlay: false });
    });
    // 1b) 时间线级歌词行表：供旧版「行与镜头」列表、行数统计、LRC 导出与行号定位读取。
    //     与 lyricClips 严格一一对应，顺序即 start 顺序。
    var cueLines = lyricClips.map(function (c, i) {
      var span = Math.max(0.05, c.end - c.start);
      var words = null;
      if (Array.isArray(c.wordTimes) && c.wordTimes.length) {
        words = c.wordTimes.map(function (w) { return { t: c.start + NT.num(w.t, 0), text: String(w.text || '') }; });
      }
      return {
        index: i, src: i, lrc: c.start, text: c.text || '', lineText: c.text || '',
        start: c.start, end: c.end, visEnd: c.end, dur: span,
        note: null, impact: false, emph: [], chunks: null, seed: c.seed >>> 0,
        wordTimes: words
      };
    });
    // 2) preset / effect / overlay 片段
    presetClips.forEach(function (c) {
      var isFolia = c.preset && c.preset.engine === 'folia';
      var isZilux2 = c.preset && c.preset.engine === 'zilux2';
      var isRepl = isFolia || isZilux2;
      var local = cachedBuild(isZilux2 ? 'zilux2' : (isFolia ? 'folia' : 'native-preset'), c, function () {
        if (isZilux2) return buildZilux2Section(J, planFn, project, c, { audioLike: null, J: J, doc: doc });
        return isFolia ? buildFoliaSection(J, planFn, project, c, { audioLike: null, J: J, doc: doc }) : buildNativePresetSection(J, planFn, project, c, { audioLike: null, J: J });
      });
      var placed = Object.assign({}, local);
      placed.cuts = local.cuts.map(function (x) { return Object.assign({}, x, { start: x.start + c.start, end: x.end + c.start }); });
      timeline.sections.push({ id: c.id, kind: c.kind, start: c.start, end: c.end, plan: placed, local: local, clip: c, overlay: !isRepl });
    });
    timeline.sections.sort(function (a, b) { return a.start - b.start || (a.kind === 'lyric' && b.kind !== 'lyric' ? 1 : -1); });
    // 记录空隙计划：空歌词 + 固定 seed 的 native plan；按样式签名缓存，避免每次重排都整曲重算一遍空 plan
    (function () {
      var gapKey = 'gap|' + templateSig + '|' + (project.mode || 'native') + '|' + (project.zilux2Mode || '') + '|' + (project.seed || 0);
      var gp = (cache && cache.get(gapKey)) || null;
      if (!gp) {
        var emptyProject = Object.assign({}, project, { lyrics: '', title: '', artist: '', mode: 'native', overrides: {}, timing: Object.assign({}, project.timing, { lineTimes: {}, lineDurations: {}, interludes: [] }) });
        gp = planFn(emptyProject, null);
      }
      gp.timeline = null;
      if (project.mode === 'zilux2' && J.ZILUX2 && J.ZILUX2.attach) { try { J.ZILUX2.attach(gp, project); } catch (e) {} }
      if (!gp.cuts || !gp.cuts.length) {
        gp.cuts = [{
          text: '', lineText: '', line: -1, start: 0, end: gp.duration, dur: gp.duration, layout: 'interlude',
          enter: 'blur', exit: 'blur', hold: 'still', inDur: 0.4, outDur: 0.4, stagger: 0.04, decor: [], params: { variant: 'quiet', showTitle: false },
          scheme: 0, emph: false, words: [], note: null, treat: 'none', treatP: {}, bg: 'none', bgP: {}, cam: 'push', camP: {}, interlude: true, custom: true
        }];
      }
      if (cache && !cache.has(gapKey)) cache.set(gapKey, gp);
      timeline.gapPlan = gp;
    })();
    // 3) 最终 plan：把各 section 的 cuts/events/lines 合并进一份顶 level 结构（供既有渲染/导出/预览无改动地消费）
    if (hasLyricSections || presetClips.length) {
      finalPlan = Object.assign({}, basePlan);
      finalPlan.cuts = []; finalPlan.events = [];
      finalPlan.lines = hasLyricSections ? cueLines.slice() : (basePlan.lines || []).slice();
      if (!hasLyricSections) { finalPlan.cuts = (basePlan.cuts || []).map(function (x) { return Object.assign({}, x); }); finalPlan.events = (basePlan.events || []).slice(); }
      var T = Math.max(NT.num(doc.duration, 0), finalPlan.duration || 0);
      lyricClips.forEach(function (c) { if (c.end > T) T = c.end; });
      var lyricLineIndexById = {};
      lyricClips.forEach(function (c, i) { lyricLineIndexById[c.id] = i; });
      timeline.sections.forEach(function (sec) {
        var secLineIdx = sec.kind === 'lyric' ? (lyricLineIndexById[sec.id] != null ? lyricLineIndexById[sec.id] : -1) : -1;
        (sec.plan.cuts || []).forEach(function (c2) {
          var nc = Object.assign({}, c2);
          if (sec.kind === 'lyric') { nc.line = secLineIdx; nc.clipId = sec.id; }
          finalPlan.cuts.push(nc);
        });
        (sec.plan.events || []).forEach(function (e) { finalPlan.events.push(Object.assign({}, e)); });
      });
      finalPlan.cuts.sort(function (a, b) { return a.start - b.start; });
      finalPlan.cuts.forEach(function (c, i) { c.index = i; });
      finalPlan.events.sort(function (a, b) { return a.t - b.t; });
      finalPlan.duration = Math.max(T, finalPlan.duration || 0);
    }
    finalPlan.timeline = timeline;
    return { plan: finalPlan, timeline: timeline, doc: doc };
  };

  /** 在渲染时计算“当前时刻应绘制的 section”：返回最高优先级的替换型 section（folia 优先，然后 lyric） */
  NT.sectionAt = function (timeline, t) {
    if (!timeline || !timeline.sections) return null;
    var best = null;
    for (var i = 0; i < timeline.sections.length; i++) {
      var s = timeline.sections[i];
      if (t >= s.start - 1e-4 && t < s.end - 1e-4) {
        var repl = (s.kind === 'lyric') || (s.plan && s.plan.folia);
        if (repl) { if (!best || s.start >= best.start) best = s; }
        else if (!best) best = s; // 仅 overlay：记录但不替换
      }
    }
    return best;
  };

  /** 选择当前要绘制的 section（替换型）或 null（沿用全曲基础 plan） */
  NT.activeReplaceSection = function (timeline, t) {
    if (!timeline || !timeline.sections) return null;
    // 优先级：Folia 整段覆写 > lyric 片段。同一优先级内后开始者胜（上层叠加）。
    var bestFolia = null, bestLyric = null;
    for (var i = 0; i < timeline.sections.length; i++) {
      var s = timeline.sections[i];
      if (!(t >= s.start - 1e-4 && t < s.end - 1e-4)) continue;
      var isFolia = !!((s.plan && (s.plan.folia || s.plan.zilux2)) || (s.local && s.local.zilux2)) && s.kind !== 'overlay';
      if (isFolia) { if (!bestFolia || s.start >= bestFolia.start) bestFolia = s; }
      else if (s.kind === 'lyric') { if (!bestLyric || s.start >= bestLyric.start) bestLyric = s; }
    }
    return bestFolia || bestLyric || null;
  };
  /** 某时刻的叠加预设（overlay/effect 片段）：返回最多一个 */
  NT.overlayAt = function (timeline, t) {
    if (!timeline || !timeline.sections) return null;
    for (var i = 0; i < timeline.sections.length; i++) {
      var s = timeline.sections[i];
      if (s.kind === 'preset' && s.overlay && t >= s.start - 1e-4 && t < s.end - 1e-4) return s;
    }
    return null;
  };

  NT.timelineToLocal = timelineToLocal;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
