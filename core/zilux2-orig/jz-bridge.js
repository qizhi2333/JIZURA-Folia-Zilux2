/* JIZURA standalone bridge — classic script loaded after ESM entry, never alters Rollup module graph. */
(function () {
  'use strict';
  var lastDocSig = '', lastMode = '', lastStylesSig = '', lastPayloadSentAt = 0, myView = null;
  function readyView() {
    if (!window.__jzLyricsView) return null;
    myView = window.__jzLyricsView;
    return myView;
  }
  // LyricsView / Zm() caches the active lumiere mode in a module-local variable (`ob`) that is
  // cleared by U5() (exposed as window.__jzReloadShared, which calls KIt()). Same-window
  // localStorage.setItem never fires "storage", so clear the cache directly via __jzReloadShared.
  // Do NOT synthesize a StorageEvent here: our own storage listener below would re-enter.
  function invalidateModeCache(mode) {
    if (typeof window.__jzReloadShared === 'function') {
      try { window.__jzReloadShared(); } catch (_) {}
    }
  }
  function docSignature(doc) {
    var ls = (doc && doc.lines) || [];
    var s = String(ls.length);
    for (var i = 0; i < ls.length; i++) {
      var ln = ls[i] || {}, ws = ln.words || [], wSig = '';
      for (var j = 0; j < ws.length; j++) wSig += (ws[j] && ws[j].text) + ':' + (ws[j] && ws[j].startMs) + ',';
      s += '|' + ln.timeMs + ':' + ln.durationMs + ':' + (ln.text || '') + ':' + wSig;
    }
    var h = 2166136261;
    for (var k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
    return ls.length + ':' + (h >>> 0).toString(16);
  }
  function nextFrames(n) {
    return new Promise(function (resolve) {
      function step(k) { if (k <= 0) resolve(); else requestAnimationFrame(function () { step(k - 1); }); }
      requestAnimationFrame(function () { step(n); });
    });
  }

  // Smooth monotonic clock controller for the live stage.
  // Both postMessage (jz-zl-frame) and SSE (/events) deliver playback positions at irregular intervals.
  // Feeding them directly (especially writing __jzApplyPlayback.positionMs directly) resets every stage's
  // internal interpolation anchor back and forth, which visibly jitters ("抽搐").
  // Here we funnel every clock input through one smooth clock:
  //   - Playback: position strictly advances with performance.now(); small source offsets (±100ms) are
  //     absorbed via tiny rate trims (0.85x~1.15x), never by jumping backwards.
  //   - Explicit seek / loop wrap (>800ms divergence), pause, resume: immediate snap to target.
  // We feed the smoothed position into the runtime's original __jzSyncClock so its own 33ms interpolator
  // receives clean, monotonic anchors and never fights us.
  var clockCtl = {
    installed: false, origSync: null, rafId: 0,
    anchorPos: 0, anchorPerf: 0, playing: false, durMs: 0, inited: false
  };
  function clockPosNow(perfNow) {
    if (!clockCtl.playing) return clockCtl.anchorPos;
    var pos = clockCtl.anchorPos + (perfNow - clockCtl.anchorPerf);
    if (clockCtl.durMs > 0 && pos > clockCtl.durMs) pos = clockCtl.durMs;
    return Math.max(0, pos);
  }
  function feedClockOut() {
    if (!clockCtl.origSync) return;
    var now = performance.now(), pos = clockPosNow(now);
    clockCtl.origSync({ positionMs: pos, playing: clockCtl.playing, rate: 1, durationMs: clockCtl.durMs });
  }
  function clockLoop() {
    clockCtl.rafId = 0;
    if (!clockCtl.playing) return;
    feedClockOut();
    clockCtl.rafId = requestAnimationFrame(clockLoop);
  }
  function scheduleClockLoop() {
    if (clockCtl.playing && !clockCtl.rafId) clockCtl.rafId = requestAnimationFrame(clockLoop);
  }
  function pushClockTarget(ms, playing, durMs) {
    var now = performance.now(), target = Math.max(0, Number(ms) || 0), play = !!playing;
    if (durMs > 0) clockCtl.durMs = durMs;
    if (!clockCtl.inited || play !== clockCtl.playing) {
      clockCtl.inited = true; clockCtl.playing = play;
      clockCtl.anchorPos = target; clockCtl.anchorPerf = now;
      feedClockOut();
      scheduleClockLoop();
      return;
    }
    var est = clockPosNow(now);
    var drift = target - est;
    if (Math.abs(drift) > 120 || !play) {
      // Explicit seek / loop wrap (>120ms divergence) or paused: snap immediately.
      clockCtl.anchorPos = target; clockCtl.anchorPerf = now;
      feedClockOut();
      scheduleClockLoop();
      return;
    }
    // Playback within ±120ms: do not touch the anchor; local performance.now() runs freely at 1.0x.
    scheduleClockLoop();
  }
  function ensureClockHook() {
    if (clockCtl.installed || typeof window.__jzSyncClock !== 'function') return;
    clockCtl.origSync = window.__jzSyncClock;
    clockCtl.installed = true;
  }

  function applyFullState(p) {
    var v = readyView();
    if (!v || !window.__jzApplyPlayback) return false;
    ensureClockHook();
    var mode = String(p.mode || 'wenflash');
    var storedMode = null;
    try { storedMode = localStorage.getItem('zilux2.lumiere'); } catch (_) {}
    var modeChanged = mode !== lastMode || storedMode !== mode || !!p.forceMode;
    if (modeChanged) {
      lastMode = mode;
      try { localStorage.setItem('zilux2.lumiere', mode); } catch (_) {}
      invalidateModeCache(mode);
    }
    var styles = p.styles || {};
    var stylesSig = JSON.stringify(styles);
    if (stylesSig !== lastStylesSig || p.forceStyles) {
      lastStylesSig = stylesSig;
      for (var k in styles) {
        if (!Object.prototype.hasOwnProperty.call(styles, k)) continue;
        try { if (styles[k] === null) localStorage.removeItem(k); else localStorage.setItem(k, String(styles[k])); } catch (_) {}
      }
      try { localStorage.setItem('zilux2.lumiere', mode); } catch (_) {}
      if (typeof window.__jzReloadShared === 'function') window.__jzReloadShared();
      if (typeof v.refreshSharedStyle === 'function') v.refreshSharedStyle();
    }
    try { localStorage.setItem('zilux2.lumiere', mode); } catch (_) {}

    var track = p.track || { source: 'local', id: 'jz-default', title: '', artist: '', album: '', durationMs: p.durationMs || 0, cover: '', playable: true };
    if (p.doc) {
      var docSig = docSignature(p.doc);
      if (docSig !== lastDocSig) {
        lastDocSig = docSig;
        try { localStorage.setItem('zilux2.bgLyricsDoc', JSON.stringify({ track: track, doc: p.doc, savedAt: Date.now() })); } catch (_) {}
        v.applyExternalDoc(p.doc);
      }
    }
    var ms = Math.max(0, Number(p.positionMs) || 0), dur = Number(p.durationMs) || (track.durationMs || 0);
    // Clock is primarily driven by the single SSE broadcast from main process (shared by all iframes).
    // postMessage only aligns clock on pause / resume or explicit seek (position jump), so the two channels
    // never pull positionMs back and forth during normal playback.
    var lastSentTrack = applyFullState._lastTrackId || '', curTrackId = track.id || '';
    applyFullState._lastTrackId = curTrackId;
    var prevPlaying = applyFullState._lastPlaying;
    applyFullState._lastPlaying = !!p.playing;
    var seekJump = false;
    if (clockCtl.inited) {
      seekJump = Math.abs(ms - clockPosNow(performance.now())) > 250;
    }
    try {
      var payState = { track: track, queue: [track], index: 0, playing: !!p.playing, durationMs: dur, rate: 1 };
      if (!p.playing || prevPlaying !== !!p.playing || seekJump) payState.positionMs = ms;
      window.__jzApplyPlayback(payState);
    } catch (_) {}
    if (!p.playing || prevPlaying !== !!p.playing || seekJump || lastSentTrack !== curTrackId) {
      pushClockTarget(ms, !!p.playing, dur);
    }
    if (Array.isArray(p.spectrum)) v.applyExternalSpectrum(p.spectrum);
    v.state = Object.assign({}, v.state || {}, { track: track, playing: !!p.playing, positionMs: clockPosNow(performance.now()), durationMs: dur });
    // Run after clock/track sync so stage activation and syncLumiereSong see fresh state.
    if (typeof v.applyLumiereMode === 'function') v.applyLumiereMode();
    if (typeof v.schedule === 'function') v.schedule();
    if (typeof v.syncProgress === 'function') v.syncProgress();
    return true;
  }

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'jz-zl-debug') {
      var v = readyView();
      if (e.source && e.source.postMessage) {
        try {
          e.source.postMessage({ type: 'jz-zl-debug-res', seq: d.seq, info: {
            hasView: !!v, htmlCls: document.documentElement.className, rootCls: v && v.root && v.root.className,
            activeStageCls: v && v.activeStage && v.activeStage.root && v.activeStage.root.className,
            positionMs: v && v.state && v.state.positionMs, docLines: v && v.doc && v.doc.lines && v.doc.lines.length,
            mode: localStorage.getItem('zilux2.lumiere'),
            canvases: Array.prototype.map.call(document.querySelectorAll('canvas'), function (c) { return { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, disp: getComputedStyle(c).display }; })
          } }, '*');
        } catch (_) {}
      }
      return;
    }
    if (d.type !== 'jz-zl-frame') return;
    var pl = d.payload || {};
    // Drop stale out-of-order frames (e.g. an older in-flight frame arriving right after a seek).
    if (pl.sentAt && pl.sentAt < lastPayloadSentAt - 25) {
      nextFrames(1).then(function () {
        if (e.source && e.source.postMessage) { try { e.source.postMessage({ type: 'jz-zl-done', seq: d.seq, ok: true, stale: true }, '*'); } catch (_) {} }
      });
      return;
    }
    if (pl.sentAt) lastPayloadSentAt = pl.sentAt;
    var ok = applyFullState(pl);
    nextFrames(2).then(function () {
      if (e.source && e.source.postMessage) { try { e.source.postMessage({ type: 'jz-zl-done', seq: d.seq, ok: ok }, '*'); } catch (_) {} }
    });
  });

  // Same-origin sibling frames (e.g. main preview iframe + floating preview iframe) share localStorage.
  // When one frame writes zilux2.lumiere via postMessage, the other frames receive a real "storage" event
  // (same-window writes never do). React to it so SSE-only / sibling iframes switch stages immediately too.
  window.addEventListener('storage', function (e) {
    if (e.key !== null && e.key !== 'zilux2.lumiere') return;
    var v = readyView();
    if (!v) return;
    var mode = '';
    try { mode = localStorage.getItem('zilux2.lumiere') || 'wenflash'; } catch (_) { mode = 'wenflash'; }
    lastMode = mode;
    lastStylesSig = ''; // force shared-style refresh (U5 + refreshSharedStyle) on next apply or right now
    try {
      if (typeof window.__jzReloadShared === 'function') window.__jzReloadShared();
      if (typeof v.refreshSharedStyle === 'function') v.refreshSharedStyle();
      else if (typeof v.applyLumiereMode === 'function') v.applyLumiereMode();
      if (typeof v.syncProgress === 'function') v.syncProgress();
    } catch (_) {}
  });

  // Self-heal fallback: SSE live frames update localStorage['zilux2.lumiere'] inside the live runtime,
  // but its storage listener does not call applyLumiereMode(), and when postMessage already wrote the same
  // value SSE skips its style branch. Poll the stored mode cheaply so every frame always converges.
  setInterval(function () {
    var v = readyView();
    if (!v || !v.root || !v.root.isConnected) return;
    var mode = '';
    try { mode = localStorage.getItem('zilux2.lumiere') || 'wenflash'; } catch (_) { return; }
    var stale = (mode !== lastMode);
    if (!stale && (mode === 'wenflash' || mode === 'overlap' || mode === 'flow') && !v.flowStage) stale = true;
    if (stale) {
      lastMode = mode;
      lastStylesSig = '';
      try {
        if (typeof window.__jzReloadShared === 'function') window.__jzReloadShared();
        if (typeof v.refreshSharedStyle === 'function') v.refreshSharedStyle();
        else if (typeof v.applyLumiereMode === 'function') v.applyLumiereMode();
      } catch (_) {}
    }
  }, 600);
})();
