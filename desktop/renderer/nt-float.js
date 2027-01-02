/* ============================================================================
 * desktop/renderer/nt-float.js — 原生浮动窗口页面逻辑（时间轴 / 预览）
 *   timeline：shim JIZURA_APP + core/nt/timeline-model.js + timeline2.js
 *   preview ：原生/Zilux2 显示镜像帧；Folia 模式挂同一 SSE 广播的原版 iframe（主预览隐藏不受影响）
 * ========================================================================== */
(function (global) {
  'use strict';
  var doc = global.document;
  var qs = new URLSearchParams(global.location.search || '');
  var type = qs.get('type') === 'preview' ? 'preview' : 'timeline';
  doc.title = type === 'preview' ? 'JIZURA — 预览（浮动）' : 'JIZURA — 时间轴（浮动）';
  var N = function () { return global.jzNative && global.jzNative.ntFloat; };

  /* ============================================================ preview 浮窗 */
  if (type === 'preview') {
    doc.documentElement.style.cssText = 'height:100%;background:#101217;overflow:hidden';
    doc.body.style.cssText = 'margin:0;height:100%;background:#101217;overflow:hidden;display:flex;flex-direction:column;font:12px system-ui,sans-serif;color:#e6e3dc';
    var bar = doc.createElement('div');
    bar.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:7px 12px;background:#191c23;border-bottom:1px solid rgba(255,255,255,.1);z-index:20';
    bar.innerHTML = '<span style="color:#8d93a1;font-size:11px" id="ntPvModeLabel">JIZURA 浮动预览</span><span style="flex:1"></span>' +
      '<button type="button" id="ntFloatPvPlay" class="nt-btn" style="padding:4px 12px;border-radius:6px;border:1px solid rgba(255,255,255,.2);background:#232731;color:#e6e3dc;cursor:pointer">⏯ 播放/暂停</button>' +
      '<button type="button" id="ntFloatReopenMainPv" style="padding:4px 12px;border-radius:6px;border:1px solid rgba(139,123,240,.65);background:rgba(139,123,240,.22);color:#dcd4ff;font-weight:600;cursor:pointer">↩ 重新打开原预览</button>' +
      '<button type="button" id="ntFloatPvClose" style="padding:4px 10px;border-radius:6px;border:1px solid rgba(255,255,255,.2);background:transparent;color:#c9c5bd;cursor:pointer">✕ 关闭浮窗</button>';
    doc.body.appendChild(bar);
    var stage = doc.createElement('div');
    stage.style.cssText = 'position:relative;flex:1 1 auto;min-height:0;background:#000;display:flex;align-items:center;justify-content:center';
    doc.body.appendChild(stage);
    // 底部完整播放栏（替代主窗口原播放栏，预览浮动期间主播放栏收起）
    var transport = doc.createElement('div');
    transport.id = 'ntFloatTransport';
    transport.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:9px 14px;background:#181a21;border-top:1px solid rgba(255,255,255,.12);color:#ece9e2;user-select:none';
    transport.innerHTML =
      '<button type="button" id="ntTrPlay" style="width:40px;height:40px;border-radius:50%;border:none;background:#8b7bf0;color:#fff;font-size:16px;cursor:pointer;flex:0 0 auto">▶</button>' +
      '<span id="ntTrTimeNow" style="font:12px ui-monospace,Consolas,monospace;color:#f5d27a;min-width:58px;text-align:right">00:00.00</span>' +
      '<span style="color:#666">/</span>' +
      '<span id="ntTrTimeDur" style="font:12px ui-monospace,Consolas,monospace;color:#999;min-width:58px">00:00.00</span>' +
      '<input type="range" id="ntTrScrub" min="0" max="1000" value="0" style="flex:1;min-width:80px;accent-color:#8b7bf0;cursor:pointer">' +
      '<button type="button" id="ntTrLoop" style="padding:5px 10px;border-radius:7px;border:1px solid rgba(255,255,255,.2);background:transparent;color:#ddd;font-size:12px;cursor:pointer;white-space:nowrap">循环</button>' +
      '<button type="button" id="ntTrMute" style="padding:5px 9px;border-radius:7px;border:1px solid rgba(255,255,255,.2);background:transparent;color:#ddd;font-size:12px;cursor:pointer;white-space:nowrap">音量</button>' +
      '<input type="range" id="ntTrVol" min="0" max="100" value="80" style="width:84px;accent-color:#8b7bf0;cursor:pointer">';
    doc.body.appendChild(transport);
    function fmtTc(sec) {
      sec = Math.max(0, +sec || 0);
      var m = Math.floor(sec / 60), s = sec - m * 60;
      return String(m).padStart(2, '0') + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
    }
    var scrubbing = false, scrubT = 0;
    function loopLabel(m) { return m === 'all' || m === true ? '循环:整首' : (m === 'line' ? '循环:单行' : (m === 'cut' ? '循环:镜头' : '不循环')); }
    function syncTransport() {
      if (!lastSnap) return;
      var pb = doc.getElementById('ntTrPlay'), dur = lastSnap.planDuration || (lastSnap.doc && lastSnap.doc.duration) || 1;
      if (pb) pb.textContent = lastSnap.playing ? '❚❚' : '▶';
      doc.getElementById('ntTrTimeNow').textContent = fmtTc(scrubbing ? scrubT : lastSnap.t);
      doc.getElementById('ntTrTimeDur').textContent = fmtTc(dur);
      if (!scrubbing) doc.getElementById('ntTrScrub').value = String(Math.round(Math.min(1000, (lastSnap.t || 0) / Math.max(0.001, dur) * 1000)));
      doc.getElementById('ntTrLoop').textContent = loopLabel(lastSnap.loopMode);
      var mut = !!lastSnap.muted;
      doc.getElementById('ntTrMute').textContent = mut ? '已静音' : '音量';
      if (doc.activeElement !== doc.getElementById('ntTrVol')) doc.getElementById('ntTrVol').value = String(lastSnap.volume || 80);
    }
    setInterval(syncTransport, 100);
    doc.getElementById('ntTrPlay').addEventListener('click', function (ev) { ev.stopPropagation(); togglePlay(); });
    var scEl = doc.getElementById('ntTrScrub');
    scEl.addEventListener('input', function () {
      scrubbing = true;
      var dur = lastSnap && (lastSnap.planDuration || (lastSnap.doc && lastSnap.doc.duration)) || 1;
      scrubT = (+scEl.value || 0) / 1000 * dur;
      doc.getElementById('ntTrTimeNow').textContent = fmtTc(scrubT);
    });
    function commitScrub() {
      if (!scrubbing) return;
      scrubbing = false;
      try { if (n) n.action({ type: 'seek', t: scrubT }); } catch (e) {}
    }
    scEl.addEventListener('change', commitScrub);
    scEl.addEventListener('mouseup', commitScrub);
    scEl.addEventListener('pointerup', commitScrub);
    doc.getElementById('ntTrLoop').addEventListener('click', function (ev) { ev.stopPropagation(); try { if (n) n.action({ type: 'cycleLoop' }); } catch (e) {} });
    doc.getElementById('ntTrMute').addEventListener('click', function (ev) { ev.stopPropagation(); try { if (n) n.action({ type: 'toggleMute' }); } catch (e) {} });
    doc.getElementById('ntTrVol').addEventListener('input', function () { try { if (n) n.action({ type: 'setVol', value: +this.value }); } catch (e) {} });
    var img = doc.createElement('img');
    img.id = 'ntFloatImg';
    img.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block;background:#000;cursor:pointer';
    img.alt = '预览（浮动）';
    stage.appendChild(img);
    var placeholder = doc.createElement('div');
    placeholder.textContent = '等待预览画面…';
    placeholder.style.cssText = 'position:absolute;color:#8d93a1;font:13px system-ui;pointer-events:none';
    stage.appendChild(placeholder);

    var foliaFrame = null, foliaModeActive = false, lastSnap = null, lastFrameUrl = null;
    function showFrame(url) {
      if (!url || foliaModeActive || zlModeActive) return;
      img.src = url;
      placeholder.style.display = 'none';
      lastFrameUrl = url;
    }
    var zlFrame = null, zlUrlSet = false, zlModeActive = false;
    function syncZilux2Iframe(useZilux2) {
      zlModeActive = !!useZilux2;
      if (useZilux2) {
        img.style.display = 'none'; placeholder.style.display = 'none';
        if (foliaFrame) foliaFrame.style.display = 'none';
        if (!zlFrame) {
          zlFrame = doc.createElement('iframe');
          zlFrame.id = 'ntFloatZilux2Frame';
          zlFrame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#000';
          zlFrame.setAttribute('allow', 'autoplay');
          stage.appendChild(zlFrame);
        }
        zlFrame.style.display = 'block';
        if (!zlUrlSet && global.jzNative && global.jzNative.zilux2Orig && typeof global.jzNative.zilux2Orig.url === 'function') {
          global.jzNative.zilux2Orig.url().then(function (r) {
            if (r && r.ok && r.url && zlFrame && zlFrame.isConnected) { zlUrlSet = true; zlFrame.src = r.url; }
          }).catch(function () {});
        }
      } else if (zlFrame) zlFrame.style.display = 'none';
    }
    function syncFoliaIframe(useFolia) {
      foliaModeActive = !!useFolia;
      var lbl = doc.getElementById('ntPvModeLabel');
      var pmode = lastSnap && lastSnap.project && lastSnap.project.mode;
      syncZilux2Iframe(!useFolia && pmode === 'zilux2');
      if (lbl) lbl.textContent = useFolia ? 'Folia 原版渲染（浮动预览 · 独立渲染）' : (pmode === 'zilux2' ? '原版 Zilux2 歌词动画（浮动预览）' : 'JIZURA 原生渲染（浮动预览）');
      if (useFolia) {
        img.style.display = 'none'; placeholder.style.display = 'none';
        if (!foliaFrame) {
          foliaFrame = doc.createElement('iframe');
          foliaFrame.id = 'ntFloatFoliaFrame';
          foliaFrame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#000';
          foliaFrame.setAttribute('allow', 'autoplay');
          stage.appendChild(foliaFrame);
        }
        foliaFrame.style.display = 'block';
        if (!foliaFrame.__urlSet && global.jzNative && global.jzNative.foliaOrig && typeof global.jzNative.foliaOrig.url === 'function') {
          global.jzNative.foliaOrig.url().then(function (r) {
            if (r && r.ok && r.url && foliaFrame && foliaFrame.isConnected) { foliaFrame.__urlSet = true; foliaFrame.src = r.url; }
          }).catch(function () {});
        }
      } else if (!zlModeActive) {
        if (foliaFrame) foliaFrame.style.display = 'none';
        img.style.display = 'block';
        if (lastFrameUrl) { img.src = lastFrameUrl; placeholder.style.display = 'none'; }
      } else {
        if (foliaFrame) foliaFrame.style.display = 'none';
      }
    }
    var n = N();
    if (n) {
      if (typeof n.onFrame === 'function') n.onFrame(showFrame);
      if (typeof n.onSnapshot === 'function') n.onSnapshot(function (snap) { lastSnap = snap || lastSnap; syncFoliaIframe(!!(lastSnap && lastSnap.project && lastSnap.project.mode === 'folia')); });
      if (typeof n.getState === 'function') n.getState().then(function (st) {
        if (st && st.snap) { lastSnap = st.snap; syncFoliaIframe(!!(lastSnap.project && lastSnap.project.mode === 'folia')); }
        if (st && st.frame) showFrame(st.frame);
      }).catch(function () {});
    }
    function togglePlay() { try { if (n) n.action({ type: 'toggle' }); } catch (e) {} setTimeout(function(){ var b = doc.getElementById('ntFloatPvPlay'); if (b) b.textContent = '播放/暂停'; }, 60); }
    doc.getElementById('ntFloatPvPlay').addEventListener('click', function (e) { e.stopPropagation(); togglePlay(); });
    img.addEventListener('click', togglePlay);
    doc.getElementById('ntFloatReopenMainPv').addEventListener('click', function (e) {
      e.stopPropagation();
      try { if (n) n.action({ type: 'reopenPreview' }); } catch (er) {}
      this.textContent = '✓ 原预览已重新打开（点此再聚焦）';
      var b = this; setTimeout(function () { b.textContent = '↩ 重新打开原预览'; }, 1600);
    });
    function restoreToMain() { var n2 = N(); if (n2 && typeof n2.restore === 'function') n2.restore(); else if (n2) { try { n2.close('preview'); } catch (e) {} } }
    doc.getElementById('ntFloatPvClose').addEventListener('click', function (e) { e.stopPropagation(); restoreToMain(); });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); restoreToMain(); return; }
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    });
    global.NT_FLOAT_VIEW = { type: 'preview', shown: function () { return !!lastFrameUrl || foliaModeActive; } };
    return;
  }

  /* ============================================================ timeline 浮窗 */
  var lastDoc = null, applyingRemote = false, pendingLocalAction = false, lastLocalDocAt = 0, lastMainSeq = -1, lastLocalDocSig = '';
  var shim = {
    state: {
      timeline: null, t: 0, playing: false,
      project: { title: '', artist: '', style: 'noir', seed: 1, mode: 'native', timing: {} },
      plan: null, audio: null, exporting: null, sel: {}
    },
    actions: {
      ntSetDoc: function (d, opts) {
        if (!d) return null;
        shim.state.timeline = d;
        lastDoc = d;
        lastLocalDocSig = JSON.stringify(d);
        lastLocalDocAt = Date.now();
        try { if (global.NTUI && global.NTUI.renderAll) global.NTUI.renderAll(); } catch (e) {}
        if (!applyingRemote) {
          var n = N();
          if (n && typeof n.action === 'function') {
            pendingLocalAction = true;
            try { n.action({ type: 'setDoc', doc: d }); } catch (e) {}
            setTimeout(function () { pendingLocalAction = false; }, 80);
          }
        }
        return shim.state.plan;
      },
      replan: function () { return shim.state.plan; },
      seek: function (t) {
        shim.state.t = Math.max(0, +t || 0);
        var n = N(); if (n && typeof n.action === 'function' && !applyingRemote) { try { n.action({ type: 'seek', t: shim.state.t }); } catch (e) {} }
        if (global.NTUI && global.NTUI.renderAll) try { global.NTUI.renderAll(); } catch (e) {}
        return shim.state.t;
      },
      toggle: function () { var n = N(); if (n && typeof n.action === 'function') { try { n.action({ type: 'toggle' }); } catch (e) {} } },
      pushEdit: function () {}, restoreFonts: function () {}
    },
    queries: {},
    view: {
      onPlan: function () {}, onSeek: function (t) { shim.state.t = +t || 0; }, onTime: function (t) { shim.state.t = +t || 0; },
      onPlaying: function (p) { shim.state.playing = !!p; }, onProject: function () {}, onLyrics: function () {},
      onDepth: function () {}, onHostReady: function () {}, onExportProgress: function () {}, onToast: function (m) { console.log('[float]', m); },
      onHistory: function () {}, onEditStack: function () {}, onTap: function () {}, onAudio: function () {}, onSelection: function () {},
      onRestartPreview: function () {}, onFontsLoaded: function () {}, onWatermark: function () {}, onAfterReset: function () {}
    },
    init: function () { return shim; }
  };
  global.JIZURA_APP = shim;

  function applySnapshot(snap) {
    if (!snap || !snap.doc) return;
    if (typeof snap._mainSeq === 'number') {
      if (snap._mainSeq < lastMainSeq) return;
      lastMainSeq = snap._mainSeq;
    }
    applyingRemote = true;
    try {
      var incomingSig = JSON.stringify(snap.doc);
      var recentLocalPending = (Date.now() - lastLocalDocAt < 900) && lastLocalDocSig && (incomingSig !== lastLocalDocSig) && (lastDoc && JSON.stringify(lastDoc) !== incomingSig);
      if (!recentLocalPending) {
        shim.state.timeline = snap.doc;
        lastDoc = snap.doc;
        lastLocalDocSig = incomingSig;
      }
      shim.state.t = +snap.t || 0;
      shim.state.playing = !!snap.playing;
      if (snap.nameDict) shim.state.__ntNameDict = snap.nameDict;
      if (snap.project && typeof snap.project === 'object') {
        shim.state.project = Object.assign({}, shim.state.project, snap.project);
      }
      if (snap.audio && snap.audio.peaks && snap.audio.peaks.length) {
        shim.state.audio = { peaks: snap.audio.peaks, duration: snap.audio.duration || 1 };
      }
      shim.state.plan = {
        duration: snap.planDuration || snap.doc.duration || 1,
        beats: [], cuts: [], lines: [],
        timeline: { sections: Array.isArray(snap.sections) ? snap.sections : [] }
      };
      statusView();
    } finally { applyingRemote = false; }
    if (global.NTUI && global.NTUI.renderAll) { try { global.NTUI.renderAll(); } catch (e) {} }
  }
  function statusView() {
    var el = doc.getElementById('ntFloatStatus'); if (!el) return;
    el.textContent = '已连接主窗口 · ' + (shim.state.timeline ? shim.state.timeline.clips.length : 0) + ' 个片段 · 关闭浮窗即恢复原时间轴';
  }

  function boot() {
    var bar = doc.querySelector('#ntBar') || doc.getElementById('ntFloatBar');
    if (bar) {
      var closeB = doc.createElement('button'); closeB.id = 'ntFloatCloseBtn'; closeB.className = 'nt-btn'; closeB.textContent = '✕ 关闭浮窗';
      closeB.title = '关闭浮动时间轴窗口并恢复主界面时间轴';
      closeB.addEventListener('click', function () { var n = N(); if (n) { try { n.close('timeline'); } catch (e) {} } });
      bar.appendChild(closeB);
      var rb = doc.createElement('button'); rb.id = 'ntFloatRestoreBtn'; rb.className = 'nt-btn'; rb.textContent = '↩ 复原到主界面';
      rb.title = '关闭浮动窗口并把时间轴恢复到主窗口原位'; rb.style.marginLeft = '4px';
      rb.addEventListener('click', function () { var n = N(); if (n && typeof n.restore === 'function') n.restore(); else if (n) { try { n.close('timeline'); } catch (e) {} } });
      bar.appendChild(rb);
    }
    var n = N();
    if (n) {
      if (typeof n.getState === 'function') n.getState().then(function (st) { if (st && st.snap) applySnapshot(st.snap); }).catch(function () {});
      if (typeof n.onSnapshot === 'function') n.onSnapshot(applySnapshot);
    }
    statusView();
  }
  doc.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { var n = N(); if (n && typeof n.restore === 'function') { e.preventDefault(); n.restore(); } }
  }, true);
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
  global.NT_FLOAT_VIEW = { type: 'timeline', shim: shim };
})(window);
