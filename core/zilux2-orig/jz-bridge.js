/* JIZURA standalone bridge — classic script loaded after ESM entry, never alters Rollup module graph. */
(function () {
  'use strict';
  var lastDocSig = '', lastMode = '', lastStylesSig = '', myView = null;
  function readyView() {
    if (!window.__jzLyricsView) return null;
    myView = window.__jzLyricsView;
    return myView;
  }
  function nextFrames(n) {
    return new Promise(function (resolve) {
      function step(k) { if (k <= 0) resolve(); else requestAnimationFrame(function () { step(k - 1); }); }
      requestAnimationFrame(function () { step(n); });
    });
  }
  function applyFullState(p) {
    var v = readyView();
    if (!v || !window.__jzApplyPlayback) return false;
    var mode = String(p.mode || 'wenflash');
    if (mode !== lastMode || p.forceMode) {
      lastMode = mode;
      try { localStorage.setItem('zilux2.lumiere', mode); } catch (_) {}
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
    if (typeof v.applyLumiereMode === 'function') v.applyLumiereMode();

    var track = p.track || { source: 'local', id: 'jz-default', title: '', artist: '', album: '', durationMs: p.durationMs || 0, cover: '', playable: true };
    if (p.doc) {
      var ls = p.doc.lines || [];
      var docSig = ls.length + ':' + (ls[0] ? ls[0].text + ls[0].timeMs : '') + ':' + (ls[ls.length - 1] ? ls[ls.length - 1].text + ls[ls.length - 1].timeMs : '');
      if (docSig !== lastDocSig) {
        lastDocSig = docSig;
        try { localStorage.setItem('zilux2.bgLyricsDoc', JSON.stringify({ track: track, doc: p.doc, savedAt: Date.now() })); } catch (_) {}
        v.applyExternalDoc(p.doc);
      }
    }
    var ms = Math.max(0, Number(p.positionMs) || 0), dur = Number(p.durationMs) || (track.durationMs || 0);
    if (typeof window.__jzSyncClock === 'function') {
      try { window.__jzSyncClock({ positionMs: ms, playing: !!p.playing, rate: 1, durationMs: dur }); } catch (_) {}
    }
    window.__jzApplyPlayback({ track: track, queue: [track], index: 0, playing: !!p.playing, positionMs: ms, durationMs: dur, rate: 1 });
    if (Array.isArray(p.spectrum)) v.applyExternalSpectrum(p.spectrum);
    v.state = Object.assign({}, v.state || {}, { track: track, playing: !!p.playing, positionMs: ms, durationMs: dur });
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
    var ok = applyFullState(d.payload || {});
    nextFrames(2).then(function () {
      if (e.source && e.source.postMessage) { try { e.source.postMessage({ type: 'jz-zl-done', seq: d.seq, ok: ok }, '*'); } catch (_) {} }
    });
  });
})();
