'use strict';
/* ============================================================================
 * desktop/renderer/folia-orig-renderer.js — 把原版 Folia 可视化器嵌入 JIZURA 预览
 * ----------------------------------------------------------------------------
 * 做法：core/folia-orig/ 是原版 Folia 的构建产物（dist），在应用主进程用本地 HTTP
 * 托管；/?obs=1 时原版页面挂 ObsBrowserSourceApp，通过 /obs/events (SSE) 接收
 * config/clock/audio。本文件：
 *   1. 取原版页面 URL，在 .viewport 内盖一层 <iframe id="foliaOrigFrame">；
 *   2. 当 project.mode === 'folia' 时显示 iframe，隐藏原 canvas；否则反过来；
 *   3. 每次 plan/项目/播放状态变化时，把当前歌词行 (LRC/逐字)、主题、模式、调色板、
 *      种子、时间、音频能量推给原版页面（三种 SSE 事件）；
 *   4. 播放时间用 JIZURA 的 state.t 驱动，不依赖原版播放器。
 * ========================================================================== */
(function (global) {
  'use strict';
  var doc = global.document; if (!doc) return;
  var $ = function (id) { return doc.getElementById(id); };
  function A() { return global.JIZURA_APP; }
  function bridge() { return global.jazNative && global.jzNative.foliaOrig; }
  function nb() { return global.jzNative && global.jzNative.foliaOrig; }

  /* 原版 Folia 的模式 id：15 个内建模式（0.7.23 构建产物包含） */
  var ORIG_MODES = ['sonnet', 'tempera', 'lumiere', 'hanabi', 'pendolo', 'diorama', 'partita', 'cadenza',
    'cappella', 'claddagh', 'fume', 'monet', 'classic', 'still', 'tilt'];
  /* 旧 Folia 自定义模式的别名映射到原版最接近的内建模式 */
  var MODE_ALIAS = {
    cinerama: 'sonnet', jump: 'tilt', miside: 'classic', vinyl: 'monet', rings: 'pendolo',
  };
  function resolveMode(id) {
    if (!id) return 'sonnet';
    if (ORIG_MODES.indexOf(id) >= 0) return id;
    if (MODE_ALIAS[id] && ORIG_MODES.indexOf(MODE_ALIAS[id]) >= 0) return MODE_ALIAS[id];
    return 'sonnet';
  }

  var frame = null, ready = false, urlLoaded = '';
  var lastSent = { config: '', clock: '', audio: '' };
  var stats = { sent: 0, lastMode: '', lastMsg: '' };

  function ensureFrame() {
    if (frame && frame.isConnected) return frame;
    var vp = $('viewport'); if (!vp) return null;
    frame = doc.createElement('iframe');
    frame.id = 'foliaOrigFrame';
    frame.setAttribute('title', 'Folia 原版可视化');
    frame.setAttribute('allow', 'autoplay; fullscreen');
    frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#000;z-index:2;display:none';
    /* 原版 OBS 页加载完成后（会建立 SSE 并收到 last config）——立刻补发一次 config/clock/audio，
       避免 iframe 首次加载晚于主循环推送导致“收到旧/无配置 → 黑屏”。 */
    frame.addEventListener('load', function () {
      frame.__ntLoaded = true; stats.loads = (stats.loads || 0) + 1; stats.lastMsg = 'frame-load';
      startFoliaOriginIfNeeded();
      lastSig = ''; nudgePending = 2;
      try { sendConfig(true); sendClock(); sendAudio(); } catch (e) {}
    });
    vp.appendChild(frame);
    return frame;
  }

  function loadOrig(forceReload) {
    var br = nb(); if (!br || typeof br.url !== 'function') return;
    Promise.resolve(br.url()).then(function (r) {
      if (!r || !r.ok || !r.url) { stats.lastMsg = 'no-url'; return; }
      if (!forceReload && r.url === urlLoaded) return;
      urlLoaded = r.url;
      var f = ensureFrame(); if (!f) return;
      f.src = r.url;
      stats.lastMsg = 'loaded';
    }).catch(function (e) { stats.lastMsg = String(e && e.message || e); });
  }

  /* ---------- 原版页面挂载到 OBS 模式：原版 bootstrap 读 ?obs=1 / ?token ----------
     同时兜底 SSE 断线：若 1.2s 内没收到 iframe load 事件（例如内容安全策略或缓存但未触发），直接重启 iframe。 */
  var originTimer = 0;
  function startFoliaOriginIfNeeded() {
    var f = frame; if (!f || !f.src) return;
    if (originTimer) { clearTimeout(originTimer); originTimer = 0; }
    originTimer = setTimeout(function () {
      try { if (f && f.isConnected && !f.__ntLoaded) { f.src = urlLoaded || f.src; } } catch (e) {}
    }, 2500);
  }

  /* ---------- 主题：从 JIZURA 当前 style/palette 转成原版 Theme ---------- */
  function jizuraTheme() {
    var s = A() && A().state; var p = s && s.project; if (!p) return null;
    var j = global.J;
    var st = j && j.STYLES && j.STYLES[p.style];
    var scheme = st && st.schemes && st.schemes[0] || { bg: '#0b0b10', fg: '#f5eeea', sub: '#8a8a90', accent: '#f5a50c', accent2: '#4fd1c5' };
    if (p.mode === 'folia' && j && j.FOLIA && j.FOLIA.PALETTES && p.foliaPalette && j.FOLIA.PALETTES[p.foliaPalette]) {
      var pal = j.FOLIA.PALETTES[p.foliaPalette];
      scheme = { bg: pal.bg, fg: pal.fg, sub: pal.sub, accent: pal.accent, accent2: pal.accent2 };
    }
    return {
      name: '',   // 置空即关闭原版 Sonnet 左侧竖排 `[ THEME ] 配色名` 装饰角标
      backgroundColor: scheme.bg || '#0b0b10',
      primaryColor: scheme.fg || '#f5eeea',
      accentColor: scheme.accent || '#f5a50c',
      secondaryColor: scheme.sub || '#8a8a90',
      fontStyle: (p.fonts && p.fonts.display && 'sans') || 'sans',
      animationIntensity: 'normal',
    };
  }

  /* ---------- 歌词：把 plan.lines（JIZURA）转成原版 Line[] ---------- */
  function linesFromPlan(plan) {
    var arr = (plan && plan.lines) || [];
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var ln = arr[i]; if (!ln) continue;
      var text = String(ln.text || ln.lineText || '').trim();
      if (!text) continue;
      var start = +ln.start || 0;
      var end = +ln.end || (start + Math.max(1.5, text.length * 0.18));
      var chunks = Array.isArray(ln.chunks) && ln.chunks.length ? ln.chunks : text.split(/\s+/);
      if (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/)) chunks = Array.from(text.replace(/\s+/g, ''));
      var wt = Array.isArray(ln.wordTimes) ? ln.wordTimes : null;
      var words = [];
      var span = Math.max(0.3, end - start);
      var n = Math.max(1, chunks.length);
      for (var k = 0; k < n; k++) {
        var ws, we;
        if (wt && wt.length) {
          var w0 = wt[Math.min(k, wt.length - 1)];
          var w1 = wt[Math.min(k + 1, wt.length - 1)];
          var wt0 = +(w0 && w0.t) || 0, wt1 = +(w1 && w1.t) || span;
          ws = wt0 < start - 0.5 ? start + wt0 : wt0;
          we = Math.min(end, wt1 < start - 0.5 ? start + wt1 : wt1);
          if (we <= ws) we = ws + span / n;
        } else {
          ws = start + (span * k) / n;
          we = start + (span * (k + 1)) / n;
        }
        words.push({ text: String(chunks[k] || ''), startTime: ws, endTime: we });
      }
      out.push({ id: 'line-' + i, words: words, startTime: start, endTime: end, fullText: text,
        translation: ln.note || undefined, isChorus: false });
    }
    return out;
  }

  /* 时间轴模式下 plan.lines 为空（歌词按 section 局部编译）；直接读 timeline 的 lyric clips 生成歌词行。 */
  function linesFromTimeline(state) {
    var out = [];
    var NTn = global.NT;
    var doc = state && state.timeline;
    if (!doc || !NTn || typeof NTn.lyricClipsOf !== 'function') return out;
    var clips = NTn.lyricClipsOf(doc) || [];
    for (var i = 0; i < clips.length; i++) {
      var c = clips[i]; if (!c) continue;
      var text = String(c.text || '').trim();
      if (!text) continue;
      var start = +c.start || 0;
      var end = +c.end || (start + Math.max(1.5, text.length * 0.18));
      var chunks;
      if (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/)) chunks = Array.from(text.replace(/\s+/g, ''));
      else chunks = text.split(/\s+/);
      var wt = Array.isArray(c.wordTimes) && c.wordTimes.length ? c.wordTimes : null;
      var words = [];
      var span = Math.max(0.3, end - start);
      var n = Math.max(1, chunks.length);
      for (var k = 0; k < n; k++) {
        var ws, we;
        if (wt) {
          var w0 = wt[Math.min(k, wt.length - 1)]; var w1 = wt[Math.min(k + 1, wt.length - 1)];
          var wt0 = +(w0 && w0.t) || 0, wt1 = +(w1 && w1.t) || span;
          ws = wt0 < start - 0.5 ? start + wt0 : wt0;
          we = Math.min(end, wt1 < start - 0.5 ? start + wt1 : wt1);
          if (we <= ws) we = ws + span / n;
        } else { ws = start + span * k / n; we = start + span * (k + 1) / n; }
        words.push({ text: String(chunks[k] || ''), startTime: ws, endTime: we });
      }
      out.push({ id: c.id || ('line-' + i), words: words, startTime: start, endTime: end, fullText: text, isChorus: false });
    }
    out.sort(function (a, b) { return a.startTime - b.startTime; });
    return out;
  }

  function currentLineIndexAt(lines, t) {
    var idx = -1;
    for (var i = 0; i < lines.length; i++) if (lines[i].startTime <= t) idx = i;
    return idx;
  }

  /* ---------- 发送 ---------- */
  function push(kind, data) {
    var br = nb(); if (!br || typeof br.push !== 'function') return;
    try { br.push(kind, data); stats.sent++; } catch (e) {}
  }

  var lastSig = '';
  var nudgePending = 0;
  function sendConfig(force) {
    var a = A(); if (!a || !a.state || !a.state.project) return;
    var s = a.state, p = s.project;
    var plan = s.plan || {};
    var lines = (s.timeline && global.NT) ? linesFromTimeline(s) : linesFromPlan(plan);
    if (!lines.length) { lines = linesFromPlan(plan); }
    if (!lines.length && p.lyrics) {
      // 没有 plan.lines 时先从歌词文本粗略构造，保证原版也有字
      var raw = String(p.lyrics || '').split('\n').map(function (x) { return x.replace(/^\[[^\]]+\]/, '').trim(); }).filter(Boolean);
      var t0 = 0.5;
      lines = raw.map(function (txt, i) {
        var st = t0 + i * 3; var words = Array.from(txt).map(function (ch, k) { return { text: ch, startTime: st + k * 0.15, endTime: st + (k + 1) * 0.15 }; });
        return { id: 'line-' + i, words: words, startTime: st, endTime: st + Math.max(1.5, txt.length * 0.15), fullText: txt };
      });
    }
    var mode = resolveMode(p.mode === 'folia' ? (p.foliaMode || 'sonnet') : 'sonnet');
    var theme = jizuraTheme() || { name: 'JIZURA', backgroundColor: '#0b0b10', primaryColor: '#f5eeea', accentColor: '#f5a50c', secondaryColor: '#8a8a90', fontStyle: 'sans', animationIntensity: 'normal' };
    var cfg = {
      activePlaybackContext: 'main', stageSource: null, hasTrack: lines.length > 0,
      song: { id: 'jizura', name: p.title || '' }, songArtist: p.artist || '', songAlbum: '',
      coverUrl: null,
      lyrics: { lines: lines },
      theme: theme, subtitleTheme: theme, isDaylight: false,
      visualizerMode: mode, visualizerTunings: {},
      background: { transparent: false, common: { opacity: 1, useCoverColorBg: false, disableGeometricBackground: false, disableVignette: false } },
      lyricsFontScale: 1, subtitleFontScale: 1, visualizerOpacity: 1, subtitleOverlayOpacity: 1,
      staticMode: false, hideTranslationSubtitle: false, showSubtitleTranslation: true,
      subtitleContentMode: 'translation', showHarmonySubtitle: true, harmonySubtitleBackground: true,
      seed: String((p.foliaSeed || p.seed || 1)),
      paused: !s.playing,
      updatedAt: Date.now(),
    };
    /* 原版 Folia 设置面板（背景元素动画 / 字幕显示与透明度 / 字号 等）合并进 config */
    try {
      if (global.FOLIA_ORIG_SETTINGS && typeof global.FOLIA_ORIG_SETTINGS.apply === 'function') global.FOLIA_ORIG_SETTINGS.apply(cfg);
    } catch (e) {}
    var linesSig = ''; for (var li = 0; li < lines.length && li < 400; li++) linesSig += lines[li].id + ':' + lines[li].startTime.toFixed(2) + ':' + lines[li].fullText + '|';
    var sig = JSON.stringify([mode, cfg.seed, lines.length, theme.backgroundColor, linesSig, p.title, p.artist, p.foliaPalette,
      cfg.visualizerOpacity, cfg.lyricsFontScale, cfg.subtitleFontScale, cfg.subtitleOverlayOpacity, cfg.showSubtitleTranslation,
      cfg.subtitleContentMode, cfg.showHarmonySubtitle, cfg.staticMode, cfg.isDaylight, cfg.background]);
    if (!force && sig === lastSig) return;
    lastSig = sig; stats.lastMode = mode;
    push('config', cfg);
    /* 原版 Sonnet 等模式在 paused 时只靠 currentTime 变化触发 renderOnce()；
       新 config 到达后若时间不动，画布会停在上一首歌/上一版歌词。这里补发微移强制重绘。 */
    nudgePending = 2;
  }

  function sendClock() {
    var a = A(); if (!a || !a.state) return;
    var s = a.state; var plan = s.plan || {};
    var t = +s.t || 0;
    var duration = +(plan.duration || (s.timeline && s.timeline.duration) || 10);
    var clock = { currentTime: t, duration: duration, playerState: s.playing ? 'PLAYING' : 'PAUSED', sentAtMs: Date.now(), playbackRate: 1 };
    var sig = Math.round(t * 30) + '|' + (s.playing ? 1 : 0);
    if (sig === lastSent.clock && nudgePending <= 0) return;
    if (nudgePending > 0) {
      /* 微移时间（同帧内的极小差值）迫使原版 renderOnce 重绘新歌词 */
      var eps = (nudgePending === 2 ? 0.0011 : 0.0023);
      clock.currentTime = t + eps;
      nudgePending--;
    }
    lastSent.clock = sig;
    push('clock', clock);
  }

  function sendAudio() {
    var a = A(); if (!a || !a.state) return;
    var s = a.state;
    var p = 0.5 + 0.4 * Math.sin((+s.t || 0) * 3.1);
    /* 原版 ObsBrowserSource 的 SSE audio 处理器会执行 new Uint8Array(t.spectrum)：
       spectrum 缺失或非数组/空数组时原版内部 `E.set(...)` 会报错或能量全 0（表现为画面静止/黑）。
       给一份长度 64 的余弦渐变数组，保证原版拿到合法的频谱条。 */
    var spec = new Array(64);
    for (var i = 0; i < 64; i++) {
      var k = i / 63;
      spec[i] = Math.max(0, Math.min(1, p * (0.35 + 0.65 * Math.cos(k * Math.PI * 0.9)) * (0.75 + 0.25 * Math.sin((+s.t || 0) * 2.3 + i * 0.7))));
    }
    var audio = { audioPower: p, bands: { bass: p, lowMid: p * 0.9, mid: p * 0.8, vocal: p, treble: p * 0.7 }, spectrum: spec, sentAtMs: Date.now() };
    push('audio', audio);
  }

  /* ---------- 显隐与循环 ---------- */
  function updateVisibility() {
    var a = A(); if (!a || !a.state || !a.state.project) return;
    var isFolia = a.state.project.mode === 'folia';
    var f = ensureFrame(); if (!f) return;
    var vp = $('viewport');
    var cv = $('view');
    if (isFolia) {
      loadOrig(false);
      f.style.display = 'block';
      if (cv) cv.style.visibility = 'hidden';
      if (vp) vp.classList.add('folia-orig-on');
    } else {
      f.style.display = 'none';
      if (cv) cv.style.visibility = '';
      if (vp) vp.classList.remove('folia-orig-on');
    }
  }

  function tick() {
    updateVisibility();
    var a = A();
    if (a && a.state && a.state.project && a.state.project.mode === 'folia') {
      sendConfig(false);
      sendClock();
      sendAudio();
    }
  }

  function boot() {
    loadOrig(false);
    /* Folia 设置面板改动 → 清签名强制重推 config（settings 已由 sendConfig 内 apply 合并） */
    try {
      if (global.FOLIA_ORIG_SETTINGS && typeof global.FOLIA_ORIG_SETTINGS.subscribe === 'function') {
        global.FOLIA_ORIG_SETTINGS.subscribe(function () { lastSig = ''; nudgePending = 2; try { sendConfig(true); sendClock(); } catch (e) {} });
      }
    } catch (e) {}
    tick();
    setInterval(tick, 100);
    global.FOLIA_ORIG = { tick: tick, sendConfig: sendConfig, stats: stats, resolveMode: resolveMode, ORIG_MODES: ORIG_MODES, linesFromTimeline: linesFromTimeline, linesFromPlan: linesFromPlan, reload: function () { lastSig = ''; urlLoaded = ''; if (frame) frame.__ntLoaded = false; loadOrig(true); nudgePending = 2; } };
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(window);

