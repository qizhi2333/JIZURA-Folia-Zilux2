/* desktop/renderer/zilux2-orig-renderer.js — 原版 Zilux2 引擎运行时接入（100% 原版前端渲染）
 * 架构：
 *   1) 本地主进程托管原版 Zilux2 构建产物（core/zilux2-orig/），通过内置 OBS 影子舞台页运行。
 *   2) 主窗口预览：在 #viewport 内嵌 <iframe id="zilux2OrigFrame">，postMessage 推送歌词文档/播放进度/模式。
 *      原版桥接层收到后驱动原版 LyricsView 舞台并回复 jz-zl-done，主窗口同步镜像给浮动预览窗口。
 *   3) 导出（MP4 / 透明视频 / PNG 序列）：设置全局 __JIZURA_EXPORT_FRAME_HOOK__，
 *      每输出一帧把精确时间 positionMs 发给原版 iframe，等渲染回执后用主进程 capturePage 截取舞台区域，
 *      画进导出 canvas（支持 Alpha 透明叠加：透明导出时把原版舞台背景设为透明）。
 */
(function (global) {
  'use strict';
  var doc = global.document;
  var ORIG_MODES = ['pixel','candy','signal','flow','wenflash','overlap','off','text','room','sakura','vinyl','huayu','am','zhiye','sandglint','moonfall','zhaixing'];
  var MODE_ALIAS = {
    wenflash: 'wenflash', overlap: 'overlap', flow: 'flow', zhiye: 'zhiye', am: 'am',
    huayu: 'huayu', moonfall: 'moonfall', candy: 'candy', room: 'room', text: 'text', vinyl: 'vinyl', pixel: 'pixel'
  };
  function resolveMode(id) { return MODE_ALIAS[id] || (ORIG_MODES.indexOf(id) >= 0 ? id : 'wenflash'); }

  var frame = null, urlLoaded = '', ready = false, seq = 0;
  var pendingAck = {};   // seq -> {resolve, timer}
  var mirrorWin = null, lastMirrorPayload = null;
  var stats = { sent: 0, acked: 0, lastErr: '' };

  function A() { return global.JIZURA_APP; }
  function nb() { return global.jzNative && global.jzNative.zilux2Orig; }

  /* 从时间轴歌词片段 / plan.lines 构建原版 LyricDoc */
  function buildDoc(state) {
    var NTn = global.NT, lines = [];
    var docObj = state.timeline;
    var rawLines = [];
    if (docObj && NTn && typeof NTn.lyricClipsOf === 'function') {
      var clips = NTn.lyricClipsOf(docObj) || [];
      clips.forEach(function (c) {
        var text = String(c.text || '').trim(); if (!text) return;
        var startMs = Math.round((+c.start || 0) * 1000), endMs = Math.round((+c.end || (+c.start + 1)) * 1000);
        var words = [];
        if (Array.isArray(c.wordTimes) && c.wordTimes.length) {
          // c.wordTimes.t 在 JIZURA 中通常相对片段源起点（sourceStart），转回绝对毫秒
          var src0 = Math.round((+c.sourceStart || 0) * 1000);
          var wtAbs = c.wordTimes.map(function (w) { return { t: (Math.abs(w.t - c.start) < Math.abs(w.t - (startMs/1000 - (+c.sourceStart||0))) ? startMs + w.t*1000 : startMs + w.t*1000) }; });
          // 更稳妥：wordTimes.t 相对片段起点（见 timeline-compiler），统一 startMs + w.t*1000
          var startAbsMs = startMs;
          var wtRaw = c.wordTimes.map(function (w) { return Math.max(0, (+w.t || 0) * 1000); });
          // 若最大 wordTime 超过片段时长 2 倍，说明 w.t 已是绝对秒
          var maxT = Math.max.apply(null, wtRaw);
          var durMs = Math.max(200, endMs - startMs);
          words = [];
          for (var k = 0; k < c.wordTimes.length; k++) {
            var w0 = wtRaw[k], w1 = k + 1 < wtRaw.length ? wtRaw[k + 1] : durMs;
            if (maxT > durMs * 1.5) { w0 = w0 - startAbsMs; w1 = (k + 1 < wtRaw.length ? wtRaw[k + 1] : endMs - startMs); }
            var textW = String(c.wordTimes[k].text || '');
            if (!textW) continue;
            words.push({ text: textW, startMs: Math.round(startAbsMs + Math.max(0, w0)), endMs: Math.round(startAbsMs + Math.max(w0 + 20, w1)) });
          }
        }
        if (!words.length) {
          var chars = Array.from(text.replace(/\s+/g, '')); var span = Math.max(200, endMs - startMs);
          words = chars.map(function (ch, j) { return { text: ch, startMs: Math.round(startMs + span * j / chars.length), endMs: Math.round(startMs + span * (j + 1) / chars.length) }; });
        }
        lines.push({ timeMs: startMs, durationMs: Math.max(200, endMs - startMs), text: text, translation: '', words: words });
      });
    }
    if (!lines.length && state.plan && Array.isArray(state.plan.lines)) {
      state.plan.lines.forEach(function (l, i) {
        var text = String(l.text || '').trim(); if (!text) return;
        var sMs = Math.round((+l.start || 0) * 1000), eMs = Math.round((+l.end || (+l.start + 2)) * 1000);
        var cs = Array.from(text.replace(/\s+/g, '')), span = Math.max(200, eMs - sMs);
        var ws = cs.map(function (ch, j) { return { text: ch, startMs: Math.round(sMs + span * j / cs.length), endMs: Math.round(sMs + span * (j + 1) / cs.length) }; });
        lines.push({ timeMs: sMs, durationMs: Math.max(200, eMs - sMs), text: text, translation: '', words: ws });
      });
    }
    var durMs = Math.round(((state.plan && state.plan.duration) || (docObj && docObj.duration) || 60) * 1000);
    var p = state.project || {};
    var key = 'jz-' + (p.title || 'lyrics') + '-' + (lines.length || 0) + '-' + (lines[0] ? lines[0].timeMs : 0) + '-' + (lines[0] ? lines[0].text : '');
    return {
      track: { source: 'local', id: key, title: p.title || '', artist: p.artist || '', album: '', durationMs: durMs, cover: '', playable: true },
      doc: { kind: 'qrc', trackKey: 'local:' + key, lines: lines },
      durationMs: durMs
    };
  }

  function ensureFrame() {
    if (frame && frame.isConnected) return frame;
    var vp = doc.getElementById('viewport'); if (!vp) return null;
    frame = doc.createElement('iframe');
    frame.id = 'zilux2OrigFrame';
    frame.setAttribute('allow', 'autoplay');
    frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent;z-index:3;display:none';
    vp.appendChild(frame);
    return frame;
  }

  function loadUrl(force) {
    var b = nb(); if (!b || !b.url) return Promise.resolve('');
    return Promise.resolve(b.url()).then(function (r) {
      if (!r || !r.ok || !r.url) return '';
      if (!force && r.url === urlLoaded) return r.url;
      urlLoaded = r.url;
      var f = ensureFrame(); if (!f) return r.url;
      f.src = r.url;
      return r.url;
    }).catch(function () { return ''; });
  }

  global.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || typeof d !== 'object' || d.type !== 'jz-zl-done') return;
    stats.acked++;
    var fn = pendingAck[d.seq];
    if (fn) { delete pendingAck[d.seq]; clearTimeout(fn.timer); fn.resolve(true); }
  });

  function sendToFrame(payload, timeoutMs) {
    var f = ensureFrame();
    if (!f || !f.contentWindow || !urlLoaded) return Promise.resolve(false);
    var mySeq = ++seq;
    return new Promise(function (resolve) {
      var timer = setTimeout(function () { if (pendingAck[mySeq]) { delete pendingAck[mySeq]; stats.lastErr = 'ack-timeout'; resolve(false); } }, timeoutMs || 1500);
      pendingAck[mySeq] = { resolve: resolve, timer: timer };
      try {
        f.contentWindow.postMessage({ type: 'jz-zl-frame', seq: mySeq, payload: payload }, '*');
        stats.sent++;
      } catch (e) { clearTimeout(timer); delete pendingAck[mySeq]; resolve(false); }
    });
  }

  function pushState(tOverride, playingOverride, modeOverride, backgroundOverride, force) {
    var a = A(); if (!a || !a.state) return Promise.resolve(false);
    var s = a.state, p = s.project || {};
    if (p.mode !== 'zilux2') return Promise.resolve(false);
    var d = buildDoc(s);
    var payload = {
      sentAt: Date.now(),
      mode: resolveMode(modeOverride || p.zilux2Mode || 'wenflash'),
      track: d.track, doc: d.doc, durationMs: d.durationMs,
      positionMs: (tOverride != null ? tOverride : (s.t || 0)) * 1000,
      playing: playingOverride != null ? !!playingOverride : !!s.playing,
      spectrum: null, styles: buildStyles(p)
    };
    lastMirrorPayload = payload;
    // Keep SSE styles in sync with postMessage payload mode (used by floating preview iframe,
    // which only subscribes to SSE /state + /events and never receives postMessage).
    payload.styles['zilux2.lumiere'] = payload.mode;
    try { if (nb() && nb().push) nb().push(toLiveFrame(payload, p)); } catch (e) {}
    return sendToFrame(payload, 1200);
  }

  function buildStyles(p) {
    var pal = (global.J && global.J.ZILUX2 && global.J.ZILUX2.resolvePalette) ? global.J.ZILUX2.resolvePalette(p.zilux2Palette) : null;
    var styles = { 'zilux2.lyricsBg': 'solid', 'zilux2.lumiere': resolveMode(p.zilux2Mode || 'wenflash') };
    if (pal) {
      try {
        var ov = {};
        try { ov = JSON.parse(localStorage.getItem('zilux2.overlapSettings') || '{}') || {}; } catch (e) {}
        ov.paper = pal.bg; ov.ink = pal.fg; ov.accent = pal.accent; ov.followCover = false;
        styles['zilux2.overlapSettings'] = JSON.stringify(ov);
      } catch (e) {}
      try {
        var rm = {};
        try { rm = JSON.parse(localStorage.getItem('zilux2.roomStyle') || '{}') || {}; } catch (e) {}
        rm.bgTop = pal.bg; rm.bgBottom = pal.bg; rm.bgFollowLyrics = false; rm.rugFollowLyrics = false;
        styles['zilux2.roomStyle'] = JSON.stringify(rm);
      } catch (e) {}
    }
    return styles;
  }

  function toLiveFrame(payload, p) {
    var pal = (global.J && global.J.ZILUX2 && global.J.ZILUX2.resolvePalette) ? global.J.ZILUX2.resolvePalette(p.zilux2Palette) : null;
    return {
      version: 2, sentAt: Date.now(),
      track: payload.track, doc: payload.doc,
      media: { playing: payload.playing, positionMs: payload.positionMs, durationMs: payload.durationMs, rate: 1, queue: [payload.track], queueIndex: 0, spectrum: payload.spectrum || [] },
      styles: payload.styles,
      output: { width: 1280, height: 720, background: (pal && pal.bg) ? 'solid' : 'solid', solidColor: (pal && pal.bg) || '#101014' }
    };
  }

  function mirrorSend(payload) {
    // 浮动预览窗口通过本地 SSE（nt-float.js preview 分支扩展）或 URL 直连获取，无需额外处理；
    // 保留 latest 状态供 grab 使用
  }

  /* 导出逐帧钩子 */
  var exportActive = false, savedOpacity = 1, mainBodyBg = '';
  function installExportHook() {
    global.__JIZURA_EXPORT_FRAME_HOOK__ = async function (ctx, w, h, t, opt) {
      opt = opt || {};
      var a = A(), s = a && a.state, p = s && s.project;
      if (!p || p.mode !== 'zilux2') {
        // 非 Zilux2 模式走默认渲染（alpha 标志透传）
        var R = new global.J.Renderer();
        R.frame(ctx, (s && s.plan) || {}, t, opt);
        return;
      }
      if (!s || !s.plan) return;
      var hookT0 = performance.now();
      // 确保 iframe 就绪并切到精确逐帧暂停态
      if (!urlLoaded || !frame || !frame.isConnected) { await loadUrl(true); await new Promise(r => setTimeout(r, 3500)); }
      var mode = resolveMode(p.zilux2Mode || 'wenflash');
      var d = buildDoc(s);
      var payload = {
        mode: mode, track: d.track, doc: d.doc, durationMs: d.durationMs,
        positionMs: Math.max(0, t) * 1000, playing: false,
        styles: buildStyles(p)
      };
      if (opt.transparent) {
        // 原生透明通道模式（窗口截图不带 Alpha，透明导出交由原生 Canvas 透明管线绘制）
        global.__JIZURA_ZL_EXPORTING__ = false;
        var R2 = new global.J.Renderer();
        var prevZL = s.project.zilux2Mode;
        s.project.zilux2Mode = mode;
        global.J.ZILUX2.render(R2, ctx, s.plan, t, { scale: opt.scale || (w / 1920), transparent: true });
        s.project.zilux2Mode = prevZL;
        return;
      }
      global.__JIZURA_ZL_EXPORTING__ = true;
      await sendToFrame(payload, 3000);
      global.__JIZURA_ZL_EXPORTING__ = false;  // 抓帧后恢复常规预览循环（不覆盖刚截取的合成像素）
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

      var vp = doc.getElementById('viewport');
      var vr = vp.getBoundingClientRect();
      var imgUrl = null;
      try {
        if (global.jzNative && global.jzNative.zilux2Orig && global.jzNative.zilux2Orig.grab) {
          imgUrl = await global.jzNative.zilux2Orig.grab({ x: vr.left, y: vr.top, width: vr.width, height: vr.height });
        }
      } catch (e) { stats.lastErr = String(e); }
      if (imgUrl) {
        await new Promise(function (resolve) {
          var im = new Image();
          im.onload = function () {
            ctx.save();
            ctx.globalAlpha = 1;
            if (!opt.transparent) { ctx.fillStyle = '#101014'; ctx.fillRect(0, 0, w, h); }
            ctx.drawImage(im, 0, 0, w, h);
            ctx.restore(); resolve();
          };
          im.onerror = function () { resolve(); };
          im.src = imgUrl;
        });
      }
    };
  }

  var lastPushAt = 0, lastPushSig = '', pushInFlight = false, pushDirty = false, lastSentT = -1;
  function pushTickThrottled(force) {
    var s = A() && A().state, p = s && s.project; if (!s || !p) return;
    var docLen = s.plan && s.plan.lines ? s.plan.lines.length : 0;
    var docTail = s.plan && s.plan.lines && docLen ? s.plan.lines[docLen - 1].text + ':' + s.plan.lines[docLen - 1].start : '';
    var lyr = String(p.lyrics || ''), lyrHash = 0;
    for (var li = 0; li < lyr.length; li++) lyrHash = ((lyrHash << 5) - lyrHash + lyr.charCodeAt(li)) | 0;
    var sig = [p.zilux2Mode, p.zilux2Palette, p.zilux2Seed || 0, docLen, docTail, lyr.length, lyrHash, Math.round((s.t || 0) * 5), !!s.playing].join('|');
    // Force immediate push on explicit seek / scrub (position jumped by >0.25s).
    if (lastSentT >= 0 && Math.abs((s.t || 0) - lastSentT) > 0.25) force = true;
    var now = Date.now();
    if (pushInFlight) { pushDirty = true; return; }
    if (!force && sig === lastPushSig && now - lastPushAt < 180) return;
    lastPushSig = sig; lastPushAt = now; pushInFlight = true;
    pushState(null, null, null, null, !!force).catch(function () {}).finally(function () {
      pushInFlight = false;
      lastSentT = (A() && A().state ? (A().state.t || 0) : s.t || 0);
      if (pushDirty) { pushDirty = false; pushTickThrottled(true); }
    });
  }
  function tick() {
    var a = A(); if (!a || !a.state || !a.state.project) return;
    var p = a.state.project;
    var isZ = p.mode === 'zilux2';
    var f = frame;
    var vp = doc.getElementById('viewport'), cv = doc.getElementById('view');
    // 若正在导出 Zilux2，保持 iframe 可见供 capturePage 抓取
    if (isZ || (exportActive && f)) {
      loadUrl(false);
      if (f) f.style.display = 'block';
      if (cv) cv.style.visibility = 'hidden';
      if (vp) vp.classList.add('folia-orig-on');
    } else {
      if (f) f.style.display = 'none';
      if (cv && !(p.mode === 'folia')) cv.style.visibility = '';
      if (vp && p.mode !== 'folia') vp.classList.remove('folia-orig-on');
    }
    if (isZ && !global.__JIZURA_ZL_EXPORTING__) {
      pushTickThrottled();
    }
  }

  function boot() {
    loadUrl(false);
    installExportHook();
    setInterval(tick, 100);
    global.ZILUX2_ORIG = {
      resolveMode: resolveMode, stats: stats, buildDoc: buildDoc, pushState: pushState,
      frameEl: function () { return frame; },
      preload: function () { return loadUrl(false); },
    };
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
