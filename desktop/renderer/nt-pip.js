'use strict';
/* desktop/renderer/nt-pip.js — 主窗口 <-> 原生浮动窗口（时间轴 / 预览）桥接 */
(function (global) {
  'use strict';
  var doc = global.document; if (!doc) return;
  var $ = function (id) { return doc.getElementById(id); };
  function A() { return global.JIZURA_APP; }
  var bridge = function () { return (global.jzNative && global.jzNative.ntFloat) || null; };
  var st = { timeline: false, preview: false, previewKeepOpen: false };
  var offCanvas = null, offRenderer = null;

  function toast(msg) {
    try {
      if (A() && A().view && typeof A().view.onToast === 'function') { A().view.onToast(msg); return; }
    } catch (e) {}
  }
  function patchDockFloatButton(dock) {
    var bar = dock && dock.querySelector('#ntBar'); if (!bar) return;
    var b = bar.querySelector('#ntFloat');
    if (!b) {
      b = doc.createElement('button');
      b.id = 'ntFloat'; b.className = 'nt-btn'; b.title = '把时间轴弹出到独立浮动窗口（可拖到副屏 / 最大化）';
      b.innerHTML = '⧉ 浮动';
      bar.insertBefore(b, bar.querySelector('#ntHide') || null);
    }
    if (!b.__ntBound) {
      b.__ntBound = true;
      b.addEventListener('click', function () {
        var br = bridge(); if (!br) { toast('当前环境不支持浮动窗口'); return; }
        if (st.timeline) { try { br.close('timeline'); } catch (e) {} return; }
        var p = br.open('timeline');
        if (p && typeof p.catch === 'function') p.catch(function () {});
      });
    }
  }
  function bindPreviewButton() {
    var b = $('btnFloatPreview'); if (!b) return;
    if (!b.__ntBound) {
      b.__ntBound = true;
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        var br = bridge(); if (!br) { toast('当前环境不支持浮动窗口'); return; }
        if (st.preview) { try { br.close('preview'); } catch (e) {} st.preview = false; setPreviewFloating(false); syncPreviewBtn(); return; }
        var p = br.open('preview');
        if (p && typeof p.catch === 'function') p.catch(function () {});
      });
    }
    syncPreviewBtn();
  }
  function syncPreviewBtn() {
    var b = $('btnFloatPreview'); if (!b) return;
    var wantText = st.preview ? '⧉ 预览浮动中（点击关闭浮窗）' : '⧉ 浮动预览';
    if (b.textContent !== wantText) b.textContent = wantText;
    if (b.classList.contains('on') !== !!st.preview) b.classList.toggle('on', !!st.preview);
    var wantTitle = st.preview ? '点击关闭预览浮动窗口并恢复原预览' : '把预览画面弹到独立浮动窗口（原预览默认隐藏，可在浮窗或下方卡片重新打开）';
    if (b.title !== wantTitle) b.title = wantTitle;
  }

  function syncReopenButtons() {
    var vp = $('viewport');
    var card = $('ntPvFloatCard');
    if (st.preview) {
      if (!card && vp && vp.parentNode) {
        card = doc.createElement('div');
        card.id = 'ntPvFloatCard';
        card.innerHTML = '<span class="nt-pv-ic">⧉</span><div class="nt-pv-txt">原预览窗口已隐藏，预览画面正在浮动窗口中显示。<small>可把浮动预览拖到副屏；若想在主界面同时保留预览，可重新打开。</small></div>' +
          '<button type="button" id="btnReopenMainPv" class="primary">↩ 重新打开原预览</button>' +
          '<button type="button" id="btnClosePvFloatFromCard">✕ 关闭浮动预览</button>';
        card.querySelector('#btnReopenMainPv').addEventListener('click', function (e) { e.preventDefault(); reopenMainPreview(); });
        card.querySelector('#btnClosePvFloatFromCard').addEventListener('click', function (e) {
          e.preventDefault(); var br = bridge(); if (br) { try { br.close('preview'); } catch (er) {} } st.preview = false; setPreviewFloating(false); syncPreviewBtn();
        });
        vp.parentNode.insertBefore(card, vp);
      }
      var rb = card && card.querySelector('#btnReopenMainPv');
      if (rb) rb.style.display = st.previewKeepOpen ? 'none' : '';
    } else if (card && card.parentNode) card.parentNode.removeChild(card);

    var btn = $('btnFloatPreview');
    var openBtn = $('btnReopenMainPreview');
    if (btn && btn.parentNode) {
      if (st.preview && !st.previewKeepOpen) {
        if (!openBtn) {
          openBtn = doc.createElement('button');
          openBtn.type = 'button'; openBtn.id = 'btnReopenMainPreview'; openBtn.className = 'ghost small';
          openBtn.textContent = '↩ 显示原预览';
          openBtn.title = '在主窗口同时重新打开预览画面（浮窗保持打开）';
          openBtn.addEventListener('click', function (ev) { ev.preventDefault(); reopenMainPreview(); });
          btn.parentNode.insertBefore(openBtn, btn);
        }
      } else if (openBtn && openBtn.parentNode) openBtn.parentNode.removeChild(openBtn);
    }
  }
  function reopenMainPreview() {
    var vp = $('viewport');
    st.previewKeepOpen = true;
    if (vp) vp.classList.add('nt-preview-keep-open');
    document.documentElement.classList.add('nt-pv-keep-open');
    try { if (A() && A().state) A().state.need = true; } catch (e) {}
    applyStageSpaceLayout();
    setTimeout(function () { try { global.dispatchEvent(new Event('resize')); } catch (e) {} }, 30);
    syncReopenButtons();
  }
  function setDockFloating(on) {
    var dock = $('ntDock');
    hiddenByFloat.timeline = !!on;
    if (dock) dock.classList.toggle('nt-floated-out', !!on);
    var rb = $('ntReopen'); if (rb) rb.hidden = true;
    document.documentElement.classList.toggle('nt-tl-floating', !!on);
    applyStageSpaceLayout();
  }
  var hiddenByFloat = { timeline: false };
  function setPreviewFloating(on) {
    var vp = $('viewport');
    if (vp) {
      vp.classList.toggle('nt-preview-floated-out', !!on);
      if (!on) vp.classList.remove('nt-preview-keep-open');
    }
    if (!on) st.previewKeepOpen = false;
    document.documentElement.classList.toggle('nt-pv-floating', !!on);
    document.documentElement.classList.toggle('nt-pv-keep-open', !!st.previewKeepOpen);
    applyStageSpaceLayout();
    syncPreviewBtn();
    syncReopenButtons();
  }
  function applyStageSpaceLayout() {
    var dock = $('ntDock'), stage = doc.querySelector('.col-stage'), transport = stage && stage.querySelector('.transport');
    var active = st.preview && !st.previewKeepOpen;
    // 预览浮动时：只把播放栏交给浮动预览窗口，原预览收起为紧凑提示卡；
    // 时间轴保持原本的停靠位置与高度（仍可用 #ntResize 自由上下拖动），不再铺满全屏。
    if (transport) {
      if (active) { transport.setAttribute('data-nt-hidden-pv', '1'); transport.style.display = 'none'; }
      else if (transport.getAttribute('data-nt-hidden-pv') === '1') { transport.style.display = ''; transport.removeAttribute('data-nt-hidden-pv'); }
    }
    var pdock = stage && stage.querySelector('.preview-dock');
    if (pdock) pdock.style.display = '';
    var card = $('ntPvFloatCard');
    if (card) card.style.display = active ? '' : 'none';
    doc.documentElement.classList.remove('nt-pv-expanded');
    if (dock) {
      dock.style.top = ''; dock.style.bottom = ''; dock.style.height = ''; dock.style.maxHeight = ''; dock.style.zIndex = '';
      delete dock.dataset.ntPrevH;
    }
    if (global.NTUI && typeof global.NTUI.renderAll === 'function') {
      try { global.NTUI.renderAll(); } catch (e) {}
    }
    try { global.dispatchEvent(new Event('resize')); } catch (e) {}
    // 清理旧的工具栏内嵌提示条（改用预览原位提示卡 + preview-dock 按钮）
    var bar = dock && dock.querySelector('#ntBar');
    var mini = $('ntMiniReopenBar');
    if (mini && mini.parentNode) mini.parentNode.removeChild(mini);
  }

  var lastDocSig = '', lastTQ = -1, lastPlay = null, frameBusy = false;
  function pushSnapshot() {
    var br = bridge(); var app = A(); if (!br || (!st.timeline && !st.preview) || !app || !app.state) return;
    var s = app.state; var d = s.timeline || null;
    var docSig = '';
    try { docSig = d ? JSON.stringify(d) : 'null'; } catch (e) { return; }
    var proj = s.project || {};
    var secList = (s.plan && s.plan.timeline && s.plan.timeline.sections) || [];
    var projectSig = JSON.stringify([proj.mode, proj.foliaMode, proj.foliaPalette, proj.zilux2Mode, proj.zilux2Palette, proj.style, proj.seed]);
    var secSig = secList.length + ':' + secList.map(function (x) { return x.id + ':' + (x.local && x.local.cuts ? x.local.cuts.length : 0); }).join(',');
    // 优先选择与时间轴音频片段跨度匹配的主音频波形（避免 audioComposed 残留旧曲长度导致签名不变或画错波形）
    var dClips = (d && d.clips) || [], aSpan = 0, hasAudioClips = false;
    for (var ai = 0; ai < dClips.length; ai++) if (dClips[ai].kind === 'audio') { hasAudioClips = true; if (dClips[ai].end > aSpan) aSpan = dClips[ai].end; }
    var candAudio = [s.audio, s.audioComposed, s.audioOriginal], audio = null;
    for (var ci = 0; ci < candAudio.length; ci++) {
      var ca = candAudio[ci]; if (!ca || !ca.peaks || !ca.peaks.length) continue;
      if (!audio) audio = ca;
      if (ca.duration && aSpan && Math.abs(ca.duration - aSpan) < Math.max(1, aSpan * 0.15)) { audio = ca; break; }
    }
    var pk = audio && audio.peaks, pkLen = pk ? pk.length : 0;
    var pkFp = pkLen ? [pk[0], pk[(pkLen >> 2) | 0], pk[(pkLen >> 1) | 0], pk[pkLen - 1]].map(function (x) { return Math.round((+x || 0) * 1e4); }).join(',') : '';
    var audioSig = audio ? ((audio.duration || 0).toFixed(3) + ':' + pkLen + ':' + pkFp) : (hasAudioClips ? 'clips-no-peaks' : 'none');
    var tq = Math.round((s.t || 0) * 20) / 20, play = !!s.playing;
    var loopMode = s.loop === false ? 'off' : String(s.loop), volVal = parseInt(($('vol') || {}).value, 10) || 80, mutVal = !!($('btnMute') && $('btnMute').getAttribute('aria-pressed') === 'true');
    var bundleSig = docSig + '|' + projectSig + '|' + secSig + '|' + audioSig + '|' + loopMode + '|' + volVal + '|' + mutVal;
    if (bundleSig === lastDocSig && tq === lastTQ && play === lastPlay && pushSnapshot.__forMode === (s.project && s.project.mode)) return;
    pushSnapshot.__forMode = (s.project && s.project.mode);
    lastDocSig = bundleSig; lastTQ = tq; lastPlay = play;
    var sections = secList.map(function (sec) {
      var lp = sec.local || {};
      var cuts = (lp.cuts || []).map(function (c) { return { layout: c.layout, cam: c.cam, enter: c.enter, exit: c.exit, hold: c.hold, treat: c.treat, bg: c.bg, start: c.start, end: c.end }; });
      return { id: sec.id, kind: sec.kind, start: sec.start, end: sec.end, local: { cuts: cuts, style: lp.style }, plan: sec.plan && sec.plan.folia ? { folia: sec.plan.folia } : {} };
    });
    var nameDict = null;
    try {
      var Jg = global.J, map = {};
      if (Jg) {
        [['layout', Jg.LAYOUTS], ['cam', Jg.CAMERA], ['enter', Jg.ENTER], ['exit', Jg.EXIT], ['hold', Jg.HOLD], ['treat', Jg.TREAT]].forEach(function (kv) {
          map[kv[0]] = {};
          if (kv[1]) Object.keys(kv[1]).forEach(function (k) { map[kv[0]][k] = (kv[1][k] && kv[1][k].name) || k; });
        });
        nameDict = map;
      }
    } catch (e) {}
    var peaks = pkLen ? Array.prototype.slice.call(pk, 0, 1200) : null;
    try {
      br.pushSnapshot({
        doc: d, t: s.t || 0, playing: play, loopMode: loopMode, volume: volVal, muted: mutVal,
        project: JSON.parse(JSON.stringify({ mode: proj.mode, foliaMode: proj.foliaMode, foliaPalette: proj.foliaPalette, foliaParams: proj.foliaParams, foliaSeed: proj.foliaSeed, zilux2Mode: proj.zilux2Mode, zilux2Palette: proj.zilux2Palette, style: proj.style })),
        sections: sections,
        planDuration: (s.plan && s.plan.duration) || (d && d.duration) || 1,
        nameDict: nameDict,
        audio: peaks ? { peaks: peaks, duration: (audio && audio.duration) || (d && d.duration) || 1 } : null
      });
    } catch (e) {}
  }

  function pushFrame() {
    var br = bridge(); if (!br || !st.preview || frameBusy) return;
    var app = A(); var s = app && app.state; if (!s || !s.plan) return;
    // Folia / Zilux2 模式且主预览已隐藏时，由浮窗直接挂 SSE iframe（无需推 JPEG 帧，避免后台解码抢资源）
    if (s.project && (s.project.mode === 'folia' || s.project.mode === 'zilux2') && !st.previewKeepOpen) return;
    // 若主预览正在显示，直接复用主画布像素（便宜）；隐藏时用离屏画布渲染
    var vp = $('viewport'), cv = $('view');
    var vpVisible = vp && vp.offsetWidth > 10 && vp.offsetHeight > 10;
    if (vpVisible && s.project && s.project.mode !== 'folia' && cv && cv.toDataURL) {
      try { br.pushFrame(cv.toDataURL('image/jpeg', 0.65)); } catch (e) {}
      return;
    }
    // 离屏渲染：J.Renderer.prototype.frame 已被 Folia / Zilux2 / NT 包装，所有模式通用
    var Jg = global.J; if (!Jg || !Jg.Renderer) return;
    if (!offRenderer) offRenderer = new Jg.Renderer();
    var plan = s.plan, W = plan.W || 1280, H = plan.H || 720;
    var targetW = 960, targetH = Math.round(targetW * H / W);
    if (!offCanvas) offCanvas = doc.createElement('canvas');
    if (offCanvas.width !== targetW || offCanvas.height !== targetH) { offCanvas.width = targetW; offCanvas.height = targetH; }
    frameBusy = true;
    try {
      offRenderer.frame(offCanvas.getContext('2d'), plan, s.t || 0, { scale: targetW / W, fast: true });
      br.pushFrame(offCanvas.toDataURL('image/jpeg', 0.72));
    } catch (e) {} finally { frameBusy = false; }
  }
  function onAction(a) {
    var app = A(); if (!a || !app) return;
    try {
      if (a.type === 'setDoc' && a.doc) { lastDocSig = ''; app.actions.ntSetDoc(a.doc, { autosave: true }); }
      else if (a.type === 'seek' && typeof a.t === 'number') { app.actions.seek(a.t); }
      else if (a.type === 'toggle') { app.actions.toggle(); }
      else if (a.type === 'reopenPreview') { reopenMainPreview(); }
      else if (a.type === 'cycleLoop' && app.actions.cycleLoop) { app.actions.cycleLoop(); }
      else if (a.type === 'toggleMute') { var bm = $('btnMute'); if (bm) bm.click(); }
      else if (a.type === 'setVol') { var vEl = $('vol'); if (vEl && typeof a.value === 'number') { vEl.value = String(Math.max(0, Math.min(100, Math.round(a.value)))); vEl.dispatchEvent(new Event('input', { bubbles: true })); } }
    } catch (e) { console.warn('[nt-float] action failed', e); }
  }
  function tick() {
    var dock = $('ntDock'); if (dock) patchDockFloatButton(dock);
    bindPreviewButton();
  }
  function boot() {
    var br = bridge();
    if (br) {
      if (typeof br.onWindow === 'function') br.onWindow(function (p) {
        if (!p) return;
        if (p.type === 'timeline') { st.timeline = !!p.open; setDockFloating(st.timeline); }
        if (p.type === 'preview') {
          var was = st.preview;
          st.preview = !!p.open;
          setPreviewFloating(st.preview);
          if (p.open && !was) pushFrame();
        }
      });
      if (typeof br.onAction === 'function') br.onAction(onAction);
      setInterval(pushSnapshot, 100);
      setInterval(pushFrame, 110);
    }
    tick();
    setTimeout(tick, 600); setTimeout(tick, 1800); setTimeout(tick, 3500);
    global.NT_PIP = { native: true };
    global.NT_FLOAT_BRIDGE = { state: st, pushSnapshot: pushSnapshot, pushFrame: pushFrame, reopenMainPreview: reopenMainPreview };
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
