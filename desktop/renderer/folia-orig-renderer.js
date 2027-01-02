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

/* ---------------------------------------------------------------------------
 * 音频帧纯计算（与 mobile/src/features/foliaOrigBridge.ts 保持完全一致）
 * 原版 Folia 量纲说明：
 *   - ObsBrowserSourceApp 收到 audio 事件后执行 new Uint8Array(nextAudio.spectrum)，
 *     若传 0..1 小数会被截断成 0/1，全部低于原版 noiseFloor（16~28），频谱恒为 0；
 *   - 原版原生链路里 audioPower / bands 同样来自 AnalyserNode.getByteFrequencyData
 *     （0..255），消费方按 value / 255 或 [10, 200] 映射。
 * 因此这里 spectrum（64 段整数）、audioPower、bands 一律按 0..255 量纲输出。
 * ------------------------------------------------------------------------- */
var FOLIA_FFT_N = 2048;
var FOLIA_F_MIN = 30;
var FOLIA_F_MAX = 16000;
var FOLIA_DB_MIN = -80;
var FOLIA_DB_MAX = -12;
/* 低于 30 的能量不送原版（原版 noiseFloor 为 16~28，避免无效底噪触发视觉响应） */
var FOLIA_MIN_VISIBLE = 30;

var foliaFftRev = new Uint32Array(FOLIA_FFT_N);
var foliaFftCos = new Float64Array(FOLIA_FFT_N / 2);
var foliaFftSin = new Float64Array(FOLIA_FFT_N / 2);
var foliaWin = new Float64Array(FOLIA_FFT_N);
var foliaSumW2 = 0;
var foliaScratchRe = new Float64Array(FOLIA_FFT_N);
var foliaScratchIm = new Float64Array(FOLIA_FFT_N);
(function initFoliaFftTables() {
  var bits = 11, mask = FOLIA_FFT_N - 1;
  for (var i = 0; i < FOLIA_FFT_N; i++) {
    var x = i, r = 0;
    for (var b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; }
    foliaFftRev[i] = r & mask;
  }
  for (var k = 0; k < FOLIA_FFT_N / 2; k++) {
    var ang = -2 * Math.PI * k / FOLIA_FFT_N;
    foliaFftCos[k] = Math.cos(ang);
    foliaFftSin[k] = Math.sin(ang);
  }
  for (var w = 0; w < FOLIA_FFT_N; w++) {
    var v = 0.5 - 0.5 * Math.cos(2 * Math.PI * w / (FOLIA_FFT_N - 1));
    foliaWin[w] = v;
    foliaSumW2 += v * v;
  }
})();

/* 五个能量分组，对齐原版 20-150 / 150-400 / 400-1200 / 1200-3500 / 3500-16000 Hz */
var foliaGroupRanges = (function buildFoliaGroupRanges() {
  var edges = [0, 150, 400, 1200, 3500, FOLIA_F_MAX + 1];
  var ranges = [];
  for (var g = 0; g < 5; g++) {
    var s = -1, e = -1;
    for (var i = 0; i < 64; i++) {
      var f = FOLIA_F_MIN * Math.pow(FOLIA_F_MAX / FOLIA_F_MIN, i / 63);
      if (f >= edges[g] && f < edges[g + 1]) { if (s < 0) s = i; e = i; }
    }
    if (s < 0) { s = g * 13; e = Math.min(63, s + 12); }
    ranges.push([s, e]);
  }
  return ranges;
})();

function foliaClamp01(v) {
  v = Number(v);
  if (!isFinite(v) || v <= 0) return 0;
  return v > 1 ? 1 : v;
}

function foliaToByteLevel(level255) {
  var v = Math.round(level255);
  if (v < FOLIA_MIN_VISIBLE) return 0;
  return v > 255 ? 255 : v;
}

/* 频段字节值 → 五个分组平均（全部 0..255 整数） */
function foliaBandsFromSpec(spec) {
  var keys = ['bass', 'lowMid', 'mid', 'vocal', 'treble'];
  var out = {};
  for (var g = 0; g < 5; g++) {
    var r = foliaGroupRanges[g], sum = 0, n = 0;
    for (var i = r[0]; i <= r[1]; i++) { sum += spec[i] || 0; n++; }
    out[keys[g]] = n ? Math.round(sum / n) : 0;
  }
  return out;
}

/* 声道数据缓存：同一个 AudioBuffer 的 getChannelData 只取一次引用 */
var foliaPcmCache = { buffer: null, channels: null, sampleRate: 0, length: 0 };

function foliaGetChannels(buffer) {
  if (foliaPcmCache.buffer === buffer && foliaPcmCache.channels) return foliaPcmCache;
  var nCh = Number(buffer.numberOfChannels) || 1;
  nCh = Math.max(1, Math.min(8, Math.floor(nCh)));
  var chans = [];
  var len = Number(buffer.length) || 0;
  for (var c = 0; c < nCh; c++) {
    var data = buffer.getChannelData(c);
    if (!data || typeof data.length !== 'number') continue;
    chans.push(data);
    if (!len || data.length < len) len = data.length;
  }
  if (!chans.length) return null;
  foliaPcmCache = { buffer: buffer, channels: chans, sampleRate: Number(buffer.sampleRate) || 48000, length: len };
  return foliaPcmCache;
}

function foliaComputePcmSpectrum(pcm, bufferTime) {
  var sr = pcm.sampleRate > 0 ? pcm.sampleRate : 48000;
  var n = FOLIA_FFT_N, half = n / 2;
  var chans = pcm.channels, nCh = chans.length, len = pcm.length;
  var center = Math.round((Number(bufferTime) || 0) * sr);
  var start = center - half;
  var re = foliaScratchRe, im = foliaScratchIm;
  var sumSq = 0;
  for (var i = 0; i < n; i++) {
    var idx = start + i, acc = 0;
    if (idx >= 0 && idx < len) {
      for (var c = 0; c < nCh; c++) acc += Number(chans[c][idx]) || 0;
      acc /= nCh;
    }
    sumSq += acc * acc;
    re[i] = acc * foliaWin[i];
    im[i] = 0;
  }
  var rms = Math.sqrt(sumSq / n);
  if (rms < 0.0008 || len <= 0) return { rawLevels: new Array(64).fill(0), rms: 0 };

  /* 原地基-2 FFT（蝶形因子查表） */
  for (var a = 0; a < n; a++) {
    var j = foliaFftRev[a];
    if (j > a) {
      var tr0 = re[a]; re[a] = re[j]; re[j] = tr0;
      var ti0 = im[a]; im[a] = im[j]; im[j] = ti0;
    }
  }
  for (var size = 2; size <= n; size <<= 1) {
    var halfSize = size >> 1, step = n / size;
    for (var base = 0; base < n; base += size) {
      var tw = 0;
      for (var m = 0; m < halfSize; m++, tw += step) {
        var p = base + m, q = p + halfSize;
        var wr = foliaFftCos[tw], wi = foliaFftSin[tw];
        var xr = re[q], xi = im[q];
        var tr = xr * wr - xi * wi, ti = xr * wi + xi * wr;
        re[q] = re[p] - tr; im[q] = im[p] - ti;
        re[p] += tr; im[p] += ti;
      }
    }
  }

  var normScale = 4 / (foliaSumW2 * foliaSumW2);
  var binHz = sr / n;
  var nyquist = sr * 0.5;
  var rawLevels = new Array(64);
  for (var b = 0; b < 64; b++) {
    var f = FOLIA_F_MIN * Math.pow(FOLIA_F_MAX / FOLIA_F_MIN, b / 63);
    var k0 = Math.max(1, Math.round((f / Math.pow(2, 0.28)) / binHz));
    var k1 = Math.max(k0, Math.round((f * Math.pow(2, 0.28)) / binHz));
    if (k0 > half) k0 = half;
    if (k1 > half) k1 = half;
    var ps = 0;
    for (var k = k0; k <= k1; k++) ps += re[k] * re[k] + im[k] * im[k];
    var meanSq = ps / Math.max(1, k1 - k0 + 1);
    var amp = Math.sqrt(meanSq * normScale);
    /* 奈奎斯特以上的频段直接给 0（例如低采样率 buffer 不会虚增 15kHz 能量） */
    if (f > nyquist) { rawLevels[b] = 0; continue; }
    var db = 20 * Math.log10(amp > 1e-7 ? amp : 1e-7);
    var level = (db - FOLIA_DB_MIN) / (FOLIA_DB_MAX - FOLIA_DB_MIN) * 255;
    rawLevels[b] = Math.max(0, Math.min(255, level));
  }
  return { rawLevels: rawLevels, rms: rms };
}

/* 纯函数缓存：同一 AudioBuffer + 30fps 时间桶 + 播放态下重复调用直接复用 PCM 计算结果 */
var foliaFrameCache = {
  buffer: null, energy: null, key: '', value: null,
};

/**
 * 计算一帧原版 Folia 音频数据（纯函数，不访问 DOM / window）。
 * 支持 computeFoliaAudio({ t, audio, playing, now }) 或 computeFoliaAudio(t, audio, playing, now)。
 * 返回 { audioPower: 0..255, bands: { bass, lowMid, mid, vocal, treble }: 0..255, spectrum: number[64], sentAtMs }。
 */
function computeFoliaAudio(a, b, c, d) {
  var t, au, playing, now;
  if (a && typeof a === 'object' && b === undefined) {
    var opts = a;
    var st = opts.state || null;
    t = opts.t != null ? Number(opts.t) : Number(st && st.t);
    au = opts.audio !== undefined ? opts.audio : (st ? st.audio : null);
    playing = opts.playing !== undefined ? opts.playing : (st ? st.playing : undefined);
    now = opts.now;
  } else {
    t = Number(a);
    au = b || null;
    playing = c;
    now = d;
  }
  t = isFinite(t) && t > 0 ? t : 0;
  var sentAtMs = now == null ? Date.now() : now;
  var isPaused = playing === false;
  var energy = au && au.energy;
  var rate = au ? Number(au.energyRate) || 0 : 0;
  var hasEnergy = !!(energy && typeof energy.length === 'number' && energy.length > 0 && rate > 0);
  var p = 0;
  if (hasEnergy) {
    var eIdx = Math.max(0, Math.min(energy.length - 1, Math.floor(t * rate)));
    p = foliaClamp01(energy[eIdx]);
  }
  var buffer = au && au.buffer;
  var canPcm = !!(buffer && typeof buffer.getChannelData === 'function' && Number(buffer.sampleRate) > 0);

  /* 未载入音频（无 buffer 且无有效 energy）时输出全 0，绝不造假正弦 */
  if (!canPcm && !hasEnergy) {
    return {
      audioPower: 0,
      bands: { bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 },
      spectrum: new Array(64).fill(0),
      sentAtMs: sentAtMs,
    };
  }

  var cacheKey = Math.round(t * 30) + '|' + (au && au.offset ? Number(au.offset) : 0) + '|' + (isPaused ? 1 : 0) + '|' + (hasEnergy ? p.toFixed(4) : 'rms');
  var rawLevels = null;
  var cachedP = p;
  if (foliaFrameCache.value && foliaFrameCache.key === cacheKey &&
      foliaFrameCache.buffer === (canPcm ? buffer : null) &&
      foliaFrameCache.energy === (hasEnergy ? energy : null)) {
    rawLevels = foliaFrameCache.value.rawLevels;
    cachedP = foliaFrameCache.value.p;
  } else {
    if (canPcm) {
      var pcm = foliaGetChannels(buffer);
      if (pcm) {
        var offset = au && au.offset ? Number(au.offset) || 0 : 0;
        var pcmRes = foliaComputePcmSpectrum(pcm, t - offset);
        rawLevels = pcmRes.rawLevels;
        /* 有 energy 时用 energy 索引出的整体能量 p，否则用 PCM RMS 估计 */
        if (!hasEnergy) cachedP = foliaClamp01(pcmRes.rms * 1.8);
      }
    }
    if (!rawLevels) {
      /* 无可用 PCM（例如越界/空 buffer）但有 energy：按 energy 给随频段轻微衰减的频谱形状 */
      rawLevels = new Array(64);
      for (var s = 0; s < 64; s++) {
        rawLevels[s] = cachedP * (0.92 - 0.28 * (s / 63)) * 255;
      }
    }
    foliaFrameCache = {
      buffer: canPcm ? buffer : null,
      energy: hasEnergy ? energy : null,
      key: cacheKey,
      value: { rawLevels: rawLevels, p: cachedP },
    };
  }

  var spec = new Array(64);
  for (var i = 0; i < 64; i++) {
    var lv = rawLevels[i] * (isPaused ? 0.35 : 1);
    spec[i] = foliaToByteLevel(lv);
  }
  var bands = foliaBandsFromSpec(spec);
  var audioPower = Math.round(foliaClamp01(cachedP * (isPaused ? 0.35 : 1)) * 255);
  return { audioPower: audioPower, bands: bands, spectrum: spec, sentAtMs: sentAtMs };
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    computeFoliaAudio: computeFoliaAudio,
    computeFoliaAudioFrame: computeFoliaAudio,
    buildAudio: computeFoliaAudio,
  };
}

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
    /* 原版消费 0..255 的 spectrum / audioPower / bands（详见 computeFoliaAudio 顶部说明）。
       使用真实 PCM 分频或 energy 数组，暂停或未载入音频时输出低幅静态值或 0，不再造假正弦。 */
    var audio = computeFoliaAudio({ t: +s.t || 0, audio: s.audio || null, playing: s.playing });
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
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

