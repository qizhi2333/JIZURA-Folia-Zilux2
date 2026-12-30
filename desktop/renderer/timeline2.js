/* ============================================================================
 * desktop/renderer/timeline2.js — JIZURA 新一代时间轴面板（剪映 / PR 风格）
 * ----------------------------------------------------------------------------
 * 替换旧时间轴（#timeline 画布 + #tlPanel 浮窗）。依赖：
 *   window.NT / window.JIZURA_APP / window.J / window.NTPresets
 * 结构：
 *   #ntDock ── #ntBar（工具条）
 *          └─ #ntMain ── #ntTrackArea ── #ntHeaders（轨道头）+ #ntStage（标尺#ntRuler + 轨道#ntLanesViewport）
 *                    └─ #ntInspector（检查器）
 * 交互：
 *   片段：单击选中（Shift/Ctrl 加选）、拖动移动（吸附 5px / 拍点/其他片段边缘/播放头）、拖两端裁切、
 *         双击音频→在播放头处分割；空白双击→在该轨道添加片段（音频轨无源则忽略）。
 *   框选：在空白处按下拖动出选框（同时选中相交片段）。
 *   标尺：点击 / 拖动定位播放头；滚轮平移（Shift+滚轮横移，Ctrl+滚轮缩放）。
 *   键盘（焦点不在输入框时）：空格 播放/暂停，S 分割，Delete/Backspace 删除，Ctrl+C/V 复制粘贴，
 *         Ctrl+Z / Ctrl+Shift+Z（或 Ctrl+Y）撤销重做，方向键微调 0.05s（Shift 0.5s），Home/End。
 *   右键：片段上下文菜单（分割 / 复制 / 删除 / 波纹删除 / 重抽 / 锁定 / 取消）。
 * 所有改动经 NT.* 纯函数产生新文档 → JIZURA_APP.actions.ntSetDoc → replan → 重绘。
 * ========================================================================== */
(function (global) {
  'use strict';
  var NT = global.NT;
  var doc = global.document;
  if (!doc || !NT) return;
  var $ = function (id) { return doc.getElementById(id); };
  var A = function () { return global.JIZURA_APP; };
  var J = function () { return global.J; };

  /* 2.x 主题：画布读不到 CSS 变量，取 theme.js 暴露的当前主题色（深/浅自动切换） */
  var THEME_FALLBACK = { bg: '#151518', bgAlt: '#1c1c20', panel: '#242429', grid: '#2e2e35',
    tick: '#4a4a55', text: '#8b8882', textStrong: '#b8b5ae',
    accent: '#8b7bf0', accentSoft: '#a99dff', wave: 'rgba(190,225,240,.55)',
    dim: 'rgba(255,255,255,.10)', handle: '#6f6c67' };
  function TH() { return global.JZ_THEME || THEME_FALLBACK; }
  function rgba(hex, a) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (!isFinite(n)) return 'rgba(255,255,255,' + a + ')';
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  /* ------------------------------------------------------------------ 状态 */
  var ui = {
    pxPerSec: 70, scrollX: 0,
    sel: Object.create(null),        // clipId -> true
    lastSel: null,                   // 最近选中的 clipId（检查器/操作目标）
    drag: null,                      // {type:'move'|'trimL'|'trimR'|'marquee'|'pan', ...}
    snap: true,
    undo: [], redo: [],
    clipboard: null,
    visible: true,
    built: false
  };
  var MAX_UNDO = 120;

  function appState() { return A() && A().state; }
  function getDoc() {
    var s = appState();
    if (!s) return null;
    return s.timeline || (global.JZ_TIMELINE_API && global.JZ_TIMELINE_API.ensureDoc(s)) || null;
  }
  function stateTime() { var s = appState(); return s ? s.t || 0 : 0; }
  function snapshot(d) { return JSON.stringify(d); }
  function round3Time(v) { return Math.round(v * 1000) / 1000; }

  /* ------------------------------------------------------------------ 历史（撤销/重做） */
  function pushUndo(prevDoc) {
    if (!prevDoc) return;
    var snap = snapshot(prevDoc);
    if (ui.undo.length && ui.undo[ui.undo.length - 1] === snap) return;
    ui.undo.push(snap);
    if (ui.undo.length > MAX_UNDO) ui.undo.shift();
    ui.redo.length = 0;
    updateEditButtons();
  }
  function commitDoc(newDoc, opts) {
    opts = opts || {};
    var s = appState(); if (!s) return;
    if (!opts.fromHistory) pushUndo(s.timeline);
    A().actions.ntSetDoc(newDoc, { autosave: true });
  }
  function edit(fn, opts) {
    var d = getDoc(); if (!d) return;
    var next = fn(d);
    if (!next || next === d) return;
    commitDoc(next, opts);
    renderAll();
  }
  function undo() {
    if (!ui.undo.length) return;
    var cur = snapshot(getDoc());
    var prev = ui.undo.pop();
    ui.redo.push(cur);
    applyHistory(prev);
    toast('撤销');
  }
  function redo() {
    if (!ui.redo.length) return;
    var cur = snapshot(getDoc());
    var next = ui.redo.pop();
    ui.undo.push(cur);
    applyHistory(next);
    toast('重做');
  }
  function applyHistory(json) {
    var d = NT.normalize(JSON.parse(json));
    var s = appState();
    // 丢弃已不存在的选择
    Object.keys(ui.sel).forEach(function (id) { if (!NT.clip(d, id)) delete ui.sel[id]; });
    if (ui.lastSel && !NT.clip(d, ui.lastSel)) ui.lastSel = null;
    A().actions.ntSetDoc(d, { autosave: true });
    renderAll();
    updateEditButtons();
  }

  /* ------------------------------------------------------------------ DOM 构建（一次性） */
  function build() {
    if (ui.built || $('ntDock')) { ui.built = true; bindExisting(); return; }
    if (!doc.body) return;
    var dock = doc.createElement('div');
    dock.id = 'ntDock';
    dock.innerHTML = [
      '<div id="ntResize" title="拖动调整时间轴高度"></div>',
      '<div id="ntBar">',
      '  <span class="nt-title">时间轴</span>',
      '  <button class="nt-btn" id="ntPlay" title="播放 / 暂停（空格）">▶</button>',
      '  <span class="nt-time" id="ntTime">00:00.00</span>',
      '  <button class="nt-btn" id="ntSplit" title="在播放头处分割选中片段（S）">✂ 分割</button>',
      '  <button class="nt-btn" id="ntDup" title="复制选中片段（Ctrl+C / Ctrl+V 粘贴到播放头）">⧉ 复制</button>',
      '  <button class="nt-btn danger" id="ntDel" title="删除选中片段（Delete）">🗑 删除</button>',
      '  <button class="nt-btn" id="ntRipple" title="波纹删除：同时把同轨后面的片段前移">⇤ 波纹删</button>',
      '  <span class="nt-sep"></span>',
      '  <button class="nt-btn" id="ntUndo" title="撤销（Ctrl+Z）">↶ 撤销</button>',
      '  <button class="nt-btn" id="ntRedo" title="重做（Ctrl+Shift+Z）">↷ 重做</button>',
      '  <span class="nt-sep"></span>',
      '  <button class="nt-btn accent" id="ntReroll" title="只重抽选中片段的外观（其他片段不动）">🎲 重抽选中</button>',
      '  <button class="nt-btn" id="ntSnap" title="吸附到拍点 / 片段边缘 / 播放头" aria-pressed="true">吸附</button>',
      '  <button class="nt-btn" id="ntAddTrack" title="添加扩展轨道（最多 5 轨）">＋轨道</button>',
      '  <span class="nt-spacer"></span>',
      '  <span class="nt-zoom"><button class="nt-btn" id="ntZoomOut" title="缩小">−</button><input id="ntZoom" type="range" min="0" max="100" value="35" title="缩放"><button class="nt-btn" id="ntZoomIn" title="放大">＋</button><button class="nt-btn" id="ntFit" title="显示全曲">全曲</button></span>',
      '  <span class="nt-sep"></span>',
      '  <button class="nt-btn" id="ntHide" title="收起时间轴">▼</button>',
      '</div>',
      '<div id="ntMain">',
      '  <div id="ntTrackArea">',
      '    <div id="ntHeaders"><div class="nt-head-top"><span>轨道</span><button id="ntAddTrack2" title="添加扩展轨道">＋</button></div><div id="ntHeadScroll"><div id="ntHeadList"></div></div></div>',
      '    <div id="ntStage">',
      '      <div id="ntRuler"><canvas id="ntRulerCanvas"></canvas></div>',
      '      <div id="ntLanesViewport"><div id="ntLanes"></div></div>',
      '      <div id="ntRulerPlayhead"></div>',
      '      <div id="ntMarquee"></div><div id="ntGuide"></div>',
      '      <div id="ntEmpty"><b>还没有片段</b><br>载入音频或歌词后会自动生成片段；也可在此双击添加</div>',
      '    </div>',
      '  </div>',
      '  <div id="ntInspector" data-empty="1">',
      '    <div class="nt-insp-head"><span>片段属性</span><button id="ntInspClose" title="取消选择">×</button></div>',
      '    <div class="nt-insp-empty">单击片段查看属性；<br>Shift / Ctrl 加选，空白处拖动可框选。<br>双击音频片段可在播放头处分割。</div>',
      '    <div class="nt-insp-body" id="ntInspBody"></div>',
      '  </div>',
      '</div>'
    ].join('\n');
    doc.body.appendChild(dock);
    // 收起后保留的“重开”按钮放工具栏（如果主界面没有）
    ui.built = true;
    bindExisting();
  }

  /* ------------------------------------------------------------------ 辅助 */
  function toast(msg) {
    var s = appState();
    if (s && A().view && typeof A().view.onToast === 'function') { A().view.onToast(msg); return; }
    var t = $('toast'); if (t) { t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 1800); }
  }
  function fmt(t) {
    t = Math.max(0, t || 0);
    var m = Math.floor(t / 60), s = t - m * 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
  }
  function readDocDuration(d) {
    var s = appState();
    var planDur = s && s.plan && s.plan.duration ? s.plan.duration : 0;
    return Math.max(1, d ? d.duration : 1, planDur || 0);
  }
  function secToPx(t) { return t * ui.pxPerSec; }
  function pxToSec(px) { return px / ui.pxPerSec; }
  function snapTime(t, excludeIds, ctx) {
    if (!ui.snap) return Math.round(t * 1000) / 1000;
    var d = getDoc(); var cands = [];
    var tolPx = 6, tolS = tolPx / ui.pxPerSec;
    cands.push({
      t: stateTime(), d: Math.abs(t - stateTime())
    });
    if (d) {
      d.clips.forEach(function (c) {
        if (excludeIds && excludeIds[c.id]) return;
        cands.push({ t: c.start, d: Math.abs(t - c.start) });
        cands.push({ t: c.end, d: Math.abs(t - c.end) });
      });
    }
    var s = appState();
    var beats = s && s.plan && s.plan.beats;
    if (beats && beats.length) {
      // 二分找最近拍
      var lo = 0, hi = beats.length - 1;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (beats[mid] < t) lo = mid + 1; else hi = mid; }
      for (var k = Math.max(0, lo - 1); k <= Math.min(beats.length - 1, lo + 1); k++) cands.push({ t: beats[k], d: Math.abs(t - beats[k]) });
    }
    var best = null;
    cands.forEach(function (c) { if (c.d <= tolS && (!best || c.d < best.d)) best = c; });
    if (best) return best.t;
    return Math.round(t * 1000) / 1000;
  }

  /* ------------------------------------------------------------------ 轨道头与片段 DOM */
  function ensureStructure() {
    var d = getDoc(); if (!d) return;
    var headList = $('ntHeadList'), lanes = $('ntLanes');
    if (!headList || !lanes) return;
    // 轨道头
    var wantHeads = d.tracks.map(function (t) { return t.id + ':' + (t.muted ? 1 : 0) + (t.locked ? 1 : 0) + (t.hidden ? 1 : 0) + ':' + (t.height || 0); }).join('|');
    if (headList.dataset.sig !== wantHeads) {
      headList.dataset.sig = wantHeads;
      headList.innerHTML = '';
      d.tracks.forEach(function (t) {
        var el = doc.createElement('div');
        el.className = 'nt-track-head ' + t.kind;
        el.dataset.trackId = t.id;
        el.style.height = (t.height || 44) + 'px';
        var isAudio = t.kind === 'audio';
        var muteIcon = isAudio ? (t.muted ? '🔇' : '♪') : (t.hidden ? '◌' : '◉');
        el.innerHTML = '<span class="nt-kind" style="background:var(--jz-tr-' + t.kind + ', var(--jz-tx3))">' + (NT.TRACK_KIND_NAME[t.kind] || t.kind) + '</span>' +
          '<span class="nt-tname" title="双击重命名">' + escapeHtml(t.name) + '</span>' +
          '<button class="nt-mini nt-mute' + ((isAudio ? t.muted : t.hidden) ? ' on' : '') + '" title="' + (isAudio ? '静音/取消静音此轨音频（不隐藏轨道）' : '显示/隐藏此轨道') + '">' + muteIcon + '</button>' +
          '<button class="nt-mini nt-tlock" title="锁定轨道">' + (t.locked ? '🔒' : '🔓') + '</button>' +
          (t.kind === 'audio' || t.kind === 'lyric' ? '' : '<button class="nt-mini nt-removetrack" title="移除扩展轨道">－</button>');
        headList.appendChild(el);
      });
    }
    // 轨道（lanes）
    var wantLanes = wantHeads;
    if (lanes.dataset.sig !== wantLanes) {
      lanes.dataset.sig = wantLanes;
      lanes.innerHTML = '';
      d.tracks.forEach(function (t) {
        var lane = doc.createElement('div');
        lane.className = 'nt-lane';
        lane.dataset.trackId = t.id;
        lane.style.height = (t.height || 44) + 'px';
        lane.style.top = laneTop(d, t.id) + 'px';
        lane.addEventListener('dblclick', function (e) { if (e.target === lane || e.target.tagName === 'CANVAS') onLaneDblClick(t, e); });
        lanes.appendChild(lane);
      });
    }
    // 布局尺寸
    var totalH = 0;
    d.tracks.forEach(function (t) { totalH += (t.height || 44); });
    lanes.style.height = totalH + 'px';
    // 明确设置轨道画布总宽度（含播放头余量），否则绝对定位子元素在放大后无法撑出足够的横向滚动区，scrollLeft 会被浏览器钳回 0
    var contentW = Math.max(($('ntLanesViewport') ? $('ntLanesViewport').clientWidth : 0) + 80, secToPx(Math.max(readDocDuration(d), d.duration || 1)) + 160);
    lanes.style.width = Math.ceil(contentW) + 'px';
    $('ntHeadList').style.height = totalH + 'px';
  }
  function laneTop(d, trackId) {
    var y = 0;
    for (var i = 0; i < d.tracks.length; i++) { if (d.tracks[i].id === trackId) return y; y += (d.tracks[i].height || 44); }
    return 0;
  }
  function escapeHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clipLabel(c) {
    if (c.kind === 'lyric') return (c.text || '(空歌词)');
    if (c.kind === 'audio') { var onl = (c.source && typeof c.source === 'object' && c.source.type === 'online') || c.source === 'online'; return (c.muted ? '🔇 ' : '') + (c.name || '音频') + (onl ? ' ☁' : ''); }
    if (c.kind === 'preset' || c.kind === 'overlay' || c.kind === 'effect') {
      var p = c.preset || {};
      var nm = (global.NTPresets ? findPresetName(p) : null) || p.id || c.name || '预设';
      var ico = p.engine === 'folia' ? '✦ ' : (p.engine === 'theme' ? '◈ ' : (p.engine === 'zilux2' ? '🎨 ' : ''));
      return ico + nm;
    }
    return c.name || c.kind;
  }
  /* 预设块显示所用效果的完整描述（引擎/预设名/调色板/模式/种子），供悬浮提示与预设轨信息使用 */
  function presetDesc(c) {
    var p = (c && c.preset) || {};
    var parts = [];
    parts.push(p.engine === 'folia' ? 'Folia' : p.engine === 'theme' ? '主题' : (p.engine === 'zilux2' ? 'Zilux2' : '原生风格'));
    parts.push(findPresetName(p) || p.id || '默认');
    if (p.engine === 'folia' && p.palette) {
      var pals = global.NTPresets && global.NTPresets.foliaPalettes ? global.NTPresets.foliaPalettes() : [];
      var hit = pals.filter(function (x) { return x.id === p.palette; })[0];
      parts.push('调色板:' + (hit ? hit.name : p.palette));
    }
    if (c && c.seed != null) parts.push('种子:' + c.seed);
    return parts.join(' · ');
  }
  /* 此段时间范围叠加的预设（来自预设/叠加/效果轨的片段），供歌词块提示与快捷修改显示（即“这段歌词用到的预设效果”） */
  function presetsOverlapping(d, c) {
    if (!d || !c) return [];
    return d.clips.filter(function (x) {
      if (x.id === c.id) return false;
      if (x.kind !== 'preset' && x.kind !== 'overlay' && x.kind !== 'effect') return false;
      return x.start < c.end - 1e-3 && c.start < x.end - 1e-3;
    }).sort(function (a, b) { return a.start - b.start; });
  }
  function findPresetName(p) {
    var P = global.NTPresets; if (!P) return p.id;
    var list = p.engine === 'folia' ? P.foliaModes() : (p.engine === 'theme' ? P.themes() : (p.engine === 'zilux2' && P.zilux2Modes ? P.zilux2Modes() : P.nativeStyles()));
    for (var i = 0; i < list.length; i++) if (list[i].id === p.id) return list[i].name;
    return p.id;
  }
  /* ---- 实际镜头预设信息（从编译后的 plan.timeline.sections 读取该歌词片段真实用到的镜头/手法） ---- */
  function actualInfoOf(section) {
    if (!section || !section.local) return null;
    var lp = section.local;
    var cuts = lp.cuts || [];
    var uniq = function (arr) { var o = {}, out = []; arr.forEach(function (v) { if (v && !o[v]) { o[v] = 1; out.push(v); } }); return out; };
    var pickFirst = function (key) { for (var i = 0; i < cuts.length; i++) if (cuts[i] && cuts[i][key]) return cuts[i][key]; return ''; };
    var all = function (key) { return uniq(cuts.map(function (c) { return c && c[key]; })); };
    return {
      styleName: (lp.style && lp.style.name) || lp.style || '',
      layouts: all('layout'),
      cams: all('cam'),
      enters: all('enter'),
      exits: all('exit'),
      holds: all('hold'),
      treats: all('treat').filter(function (x) { return x && x !== 'none'; }),
      firstLayout: pickFirst('layout'),
      firstCam: pickFirst('cam'),
      firstEnter: pickFirst('enter'),
      firstExit: pickFirst('exit'),
      firstHold: pickFirst('hold'),
      firstTreat: pickFirst('treat'),
      cuts: cuts.length
    };
  }
  function engineName(group, key) {
    var s0 = appState();
    if (s0 && s0.__ntNameDict && s0.__ntNameDict[group] && s0.__ntNameDict[group][key]) return s0.__ntNameDict[group][key];
    var j = J && J(); if (!j || !key) return key || '';
    if (group === 'layout' && j.LAYOUTS && j.LAYOUTS[key]) return j.LAYOUTS[key].name || key;
    if (group === 'cam' && j.CAMERA && j.CAMERA[key]) return j.CAMERA[key].name || key;
    if (group === 'enter' && j.ENTER && j.ENTER[key]) return j.ENTER[key].name || key;
    if (group === 'exit' && j.EXIT && j.EXIT[key]) return j.EXIT[key].name || key;
    if (group === 'hold' && j.HOLD && j.HOLD[key]) return j.HOLD[key].name || key;
    if (group === 'treat' && j.TREAT && j.TREAT[key]) return j.TREAT[key].name || key;
    return key;
  }
  function actualSummary(info) {
    if (!info) return '';
    var parts = [];
    if (info.styleName) parts.push(typeof info.styleName === 'string' ? info.styleName : '');
    if (info.layouts.length) parts.push(info.layouts.map(function (k) { return engineName('layout', k); }).slice(0, 2).join('/'));
    if (info.cams.length) parts.push('镜头:' + info.cams.map(function (k) { return engineName('cam', k); }).slice(0, 2).join('/'));
    if (info.firstEnter) parts.push('入:' + engineName('enter', info.firstEnter));
    if (info.firstExit) parts.push('出:' + engineName('exit', info.firstExit));
    if (info.treats.length) parts.push('特效:' + info.treats.map(function (k) { return engineName('treat', k); }).slice(0, 2).join('/'));
    return parts.filter(Boolean).join(' · ');
  }
  function actualTips(info) {
    if (!info) return '';
    var lines = [];
    if (info.styleName) lines.push('风格：' + info.styleName);
    if (info.layouts.length) lines.push('布局：' + info.layouts.map(function (k) { return engineName('layout', k); }).join(' / '));
    if (info.cams.length) lines.push('镜头：' + info.cams.map(function (k) { return engineName('cam', k); }).join(' / '));
    if (info.enters.length) lines.push('入场：' + info.enters.map(function (k) { return engineName('enter', k); }).join(' / '));
    if (info.exits.length) lines.push('退场：' + info.exits.map(function (k) { return engineName('exit', k); }).join(' / '));
    if (info.holds.length) lines.push('停留：' + info.holds.map(function (k) { return engineName('hold', k); }).join(' / '));
    if (info.treats.length) lines.push('特效：' + info.treats.map(function (k) { return engineName('treat', k); }).join(' / '));
    if (info.cuts) lines.push('镜头数：' + info.cuts);
    return lines.join('\n');
  }
  function buildSectionMap(s) {
    var map = {};
    var tls = s && s.plan && s.plan.timeline;
    if (tls && tls.sections) tls.sections.forEach(function (sec) { if (sec && sec.id) map[sec.id] = sec; });
    return map;
  }

  var waveCacheKey = '', waveCacheCanvas = null;
  function renderClips() {
    var d = getDoc(); if (!d) return;
    var lanes = $('ntLanes'); if (!lanes) return;
    // 拖动期间标记：只让增量更新跳过无关轨道，正常 renderClips 做增量复用
    var totalW = Math.max(secToPx(d.duration) + 240, $('ntStage').clientWidth || 600);
    lanes.style.width = totalW + 'px';
    var sNow = appState();
    var secMap = buildSectionMap(sNow);
    var wantIds = Object.create(null);
    d.tracks.forEach(function (t) {
      var lane = lanes.querySelector('.nt-lane[data-track-id="' + cssEsc(t.id) + '"]');
      if (!lane) return;
      lane.classList.toggle('locked-track', !!t.locked);
      lane.classList.toggle('hidden-track', !!t.hidden && t.kind !== 'audio');
      lane.classList.toggle('muted-track', !!t.muted);
      if (t.kind === 'audio' && !t.hidden) drawLaneWaveform(lane, t, d, totalW);
      // 已有片段节点索引
      var existing = Object.create(null);
      Array.prototype.slice.call(lane.querySelectorAll('.nt-clip')).forEach(function (el) {
        existing[(el.dataset.derived === '1' ? 'd:' : 'c:') + el.dataset.clipId] = el;
      });
      d.clips.forEach(function (c) {
        if (c.trackId !== t.id || (t.hidden && t.kind !== 'audio')) return;
        var key = 'c:' + c.id; wantIds[key] = true;
        var el = existing[key];
        var small = c.kind === 'lyric' ? '<small>' + fmt(c.end - c.start) + '</small>' : '';
        var extra = '';
        if (c.kind === 'lyric') {
          var ops = presetsOverlapping(d, c), info = actualInfoOf(secMap[c.id]);
          if (ops.length) {
            var names = ops.map(function (x) { return '✦ ' + clipLabel(x); });
            extra += '<span class="nt-clip-pv" title="' + escapeHtml('此段歌词叠加的预设：' + ops.map(function (x) { return clipLabel(x) + '（' + presetDesc(x) + '）'; }).join('；')) + '">' + escapeHtml(names[0]) + (names.length > 1 ? ' +' + (names.length - 1) : '') + '</span>';
          }
          if (info) {
            var summary = actualSummary(info);
            extra += '<span class="nt-clip-pv actual" title="' + escapeHtml(actualTips(info)) + '">' + escapeHtml(summary || '自动预设') + '</span>';
          }
        }
        var html = '<span class="nt-clip-label">' + escapeHtml(clipLabel(c)) + small + extra + '</span>' +
          ((c.locked || t.locked) ? '<span class="nt-lock-badge">🔒</span>' : '') +
          '<div class="nt-handle l" data-handle="start"></div><div class="nt-handle r" data-handle="end"></div>';
        var title = (c.kind === 'lyric') ? (clipLabel(c) + (extra ? ' — ' + (secMap[c.id] ? actualSummary(actualInfoOf(secMap[c.id])) : '') : '')) : (c.kind === 'audio' ? clipLabel(c) : (clipLabel(c) + ' — ' + presetDesc(c)));
        if (!el) {
          el = doc.createElement('div');
          el.dataset.clipId = c.id; el.dataset.trackId = t.id;
          el.innerHTML = html;
          lane.appendChild(el);
        } else if (el.dataset.htmlSig !== String(html.length) || el.dataset.html !== html) {
          el.innerHTML = html;
        }
        el.dataset.html = html; el.dataset.htmlSig = String(html.length);
        el.className = 'nt-clip kind-' + c.kind + (ui.sel[c.id] ? ' selected' : '') + ((c.locked || t.locked) ? ' locked' : '');
        el.style.left = secToPx(c.start) + 'px';
        el.style.width = Math.max(6, secToPx(c.end - c.start) - 1) + 'px';
        el.title = title;
        delete existing[key];
      });
      // 派生预设信息块：复用节点
      if (t.kind === 'preset' && !t.hidden && d.tracks.filter(function (x) { return x.kind === 'preset'; })[0] && d.tracks.filter(function (x) { return x.kind === 'preset'; })[0].id === t.id) {
        var manual = d.clips.filter(function (c) { return c.trackId === t.id && c.kind === 'preset'; });
        var projNow = sNow && sNow.project || {};
        var isFoliaOrig = projNow.mode === 'folia';
        d.clips.filter(function (c) { return c.kind === 'lyric'; }).forEach(function (lc) {
          var lbl = '', tips = '';
          if (projNow.mode === 'zilux2') {
            var zl = projNow.zilux2Mode || 'wenflash';
            var zDef = J && J() && J().ZILUX2 && J().ZILUX2.MODES[zl];
            lbl = 'Zilux2·' + ((zDef && zDef.name) || zl);
            tips = 'Zilux2 歌词动画（整曲统一渲染）';
          } else if (isFoliaOrig) {
            var fm = global.FOLIA_ORIG ? global.FOLIA_ORIG.resolveMode(projNow.foliaMode || 'sonnet') : (projNow.foliaMode || 'sonnet');
            lbl = 'Folia·' + (fm || 'sonnet');
          } else {
            var info = actualInfoOf(secMap[lc.id]); if (!info) return;
            lbl = actualSummary(info); tips = actualTips(info);
          }
          if (manual.some(function (m) { return m.start < lc.end - 1e-3 && lc.start < m.end - 1e-3; })) return;
          var key2 = 'd:' + lc.id; wantIds[key2] = true;
          var del = existing[key2];
          var html2 = '<span class="nt-clip-label">✦ ' + escapeHtml(lbl) + '</span>';
          if (!del) { del = doc.createElement('div'); del.dataset.clipId = lc.id; del.dataset.derived = '1'; lane.appendChild(del); }
          del.dataset.trackId = t.id;
          if (del.dataset.html !== html2) { del.innerHTML = html2; del.dataset.html = html2; }
          del.className = 'nt-clip kind-preset derived' + (ui.sel[lc.id] ? ' selected' : '');
          del.style.left = secToPx(lc.start) + 'px';
          del.style.width = Math.max(6, secToPx(lc.end - lc.start) - 1) + 'px';
          del.style.top = 'auto'; del.style.bottom = '4px'; del.style.height = '46%';
          del.title = '歌词实际镜头预设（双击快捷修改）\n' + tips;
          delete existing[key2];
        });
      }
      // 删除该轨道下已不存在的片段节点（兼容跨轨移动或删除）
      Object.keys(existing).forEach(function (k) { if ((!wantIds[k] || existing[k].dataset.trackId !== t.id) && existing[k].parentNode) existing[k].parentNode.removeChild(existing[k]); });
    });
    // 清理不在当前轨道上的其它轨道片段
    Array.prototype.slice.call(lanes.querySelectorAll('.nt-clip')).forEach(function (el) {
      var key = (el.dataset.derived === '1' ? 'd:' : 'c:') + el.dataset.clipId;
      if (!wantIds[key]) el.remove();
    });
    updateEmptyHint();
  }
  function syncSelectionDOM() {
    var lanes = $('ntLanes'); if (!lanes) return;
    lanes.querySelectorAll('.nt-clip').forEach(function (el) {
      var id = el.dataset.clipId, on = !!ui.sel[id];
      if (el.classList.contains('selected') !== on) el.classList.toggle('selected', on);
    });
  }
  function cssEsc(s) { return String(s).replace(/["\\]/g, '\\$&'); }
  function validPeaks(p) { return p && typeof p.length === 'number' && p.length > 4; }
  function drawLaneWaveform(lane, t, d, totalW) {
    var s = appState(); if (!s) return;
    var aClips = (NT.audioClipsOf ? NT.audioClipsOf(d) : d.clips.filter(function (c) { return c.kind === 'audio'; }));
    var span = 0; aClips.forEach(function (c) { if (c.end > span) span = c.end; });
    var cand = [s.audio, s.audioComposed, s.audioOriginal];
    var peaks = null;
    for (var ci = 0; ci < cand.length; ci++) {
      var a0 = cand[ci]; if (!a0 || !validPeaks(a0.peaks)) continue;
      if (!peaks) peaks = a0.peaks;
      if (a0.duration && span && Math.abs(a0.duration - span) < Math.max(1, span * 0.15)) { peaks = a0.peaks; break; }
    }
    var old = lane.querySelector('canvas.nt-lane-wave');
    if (!peaks || !peaks.length) { if (old) old.remove(); return; }
    var w = Math.min(16000, Math.max(100, Math.round(secToPx(d.duration)))), h = t.height || 64;
    var key = [peaks.length, peaks[0], peaks[(peaks.length >> 1)], peaks[peaks.length - 1], d.duration.toFixed(3), ui.pxPerSec.toFixed(2), w, h, t.muted, TH().wave].join('|');
    if (old && lane.dataset.wfKey === key) return;
    lane.dataset.wfKey = key;
    if (!old) { old = doc.createElement('canvas'); old.className = 'nt-lane-wave'; lane.appendChild(old); }
    var dpr = Math.min(2, global.devicePixelRatio || 1);
    if (old.width !== Math.round(w * dpr) || old.height !== Math.round(h * dpr)) { old.width = Math.round(w * dpr); old.height = Math.round(h * dpr); }
    old.style.width = w + 'px'; old.style.height = h + 'px';
    old.style.opacity = t.muted ? '0.35' : '';
    var x = old.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, w, h);
    var n = peaks.length;
    x.fillStyle = TH().wave;
    for (var px = 0; px < w; px += 2) {
      var tt = px / ui.pxPerSec;
      var idx = Math.floor(tt / Math.max(0.001, d.duration) * n);
      var v = Number(peaks[Math.min(n - 1, Math.max(0, idx))]) || 0;
      var hh = Math.max(1.2, Math.min(h - 8, v * (h - 10)));
      x.fillRect(px, (h - hh) / 2, 1.4, hh);
    }
  }
  function updateEmptyHint() {
    var d = getDoc(); var el = $('ntEmpty'); if (!el || !d) return;
    el.style.display = d.clips.length === 0 ? '' : 'none';
  }

  /* ------------------------------------------------------------------ 标尺 / 播放头 */
  function renderRuler() {
    var cv = $('ntRulerCanvas'); if (!cv) return;
    var stage = $('ntStage'); var w = Math.max(10, stage.clientWidth), h = 28;
    var dpr = Math.min(2, global.devicePixelRatio || 1);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    var x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, w, h);
    var C = TH();
    x.fillStyle = C.bgAlt; x.fillRect(0, 0, w, h);
    // 选择“好看”的刻度间隔
    var target = 90; var raw = pxToSec(target);
    var steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    var step = steps[steps.length - 1]; for (var i = 0; i < steps.length; i++) if (steps[i] >= raw) { step = steps[i]; break; }
    var d = getDoc(); var dur = readDocDuration(d);
    var first = Math.floor(ui.scrollX / ui.pxPerSec / step) * step;
    x.font = '10px ui-monospace, Consolas, monospace'; x.textBaseline = 'middle'; x.textAlign = 'left';
    for (var t = first; t <= first + pxToSec(w) + step; t += step) {
      var px = secToPx(t) - ui.scrollX;
      if (px < -40 || px > w + 40) continue;
      x.fillStyle = C.tick; x.fillRect(Math.round(px), 18, 1, 10);
      x.fillStyle = C.textStrong; x.fillText(fmtShort(t), px + 4, 11);
      // 小刻度
      for (var k = 1; k < 5; k++) { var px2 = secToPx(t + step * k / 5) - ui.scrollX; x.fillStyle = C.grid; x.fillRect(Math.round(px2), 23, 1, 5); }
    }
    // 拍点细线（若有）
    var s = appState();
    if (s && s.plan && s.plan.beats && step <= 2) {
      x.fillStyle = rgba(C.accent, .35);
      (s.plan.beats).forEach(function (b) { var bx = secToPx(b) - ui.scrollX; if (bx >= 0 && bx <= w) x.fillRect(Math.round(bx), 24, 1, 4); });
    }
    x.fillStyle = C.dim; x.fillRect(0, h - 1, w, 1);
    updatePlayheads();
  }
  function fmtShort(t) {
    var m = Math.floor(t / 60), s = t - m * 60;
    if (Math.abs(s - Math.round(s)) < 0.001) return (m > 0 ? m + ':' : '') + (m > 0 && s < 10 ? '0' : '') + Math.round(s) + (m === 0 ? 's' : '');
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }
  function updatePlayheads() {
    var t = stateTime();
    var px = secToPx(t) - ui.scrollX;
    var rp = $('ntRulerPlayhead'); if (rp) { rp.style.left = px + 'px'; }
    var ph = doc.querySelectorAll('.nt-playhead'); // 在 lane 坐标里（随滚动）
    // 用一个时间轴绝对定位的播放头（位于 #ntLanes 内）
    var lanes = $('ntLanes'); if (!lanes) return;
    var one = lanes.querySelector('.nt-playhead');
    if (!one) { one = doc.createElement('div'); one.className = 'nt-playhead'; one.innerHTML = '<div class="nt-playhead-cap" style="position:relative;left:-5px;top:-28px"></div>'; lanes.appendChild(one); }
    // lanes 内的 playhead 位于 lanes 坐标系（随时间轴内容滚动）
    one.style.left = secToPx(t) + 'px';
    one.style.top = '0px'; one.style.bottom = '0px';
    one.style.display = '';
  }
  function updateTimeLabel() {
    var el = $('ntTime'); if (el) el.textContent = fmt(stateTime());
    var pb = $('ntPlay'); var s = appState();
    if (pb) { pb.textContent = s && s.playing ? '❚❚' : '▶'; }
  }

  /* ------------------------------------------------------------------ 滚动联动 */
  function applyScroll() {
    var viewport = $('ntLanesViewport'); var headScroll = $('ntHeadScroll');
    if (headScroll && viewport) headScroll.scrollTop = viewport.scrollTop;
    // 横向滚动：viewport 的 scrollLeft 与 ui.scrollX 同步（lanes 宽度大，视口滚动）
    renderRuler();
  }
  function setPxPerSec(v) {
    var d = getDoc(); var dur = readDocDuration(d);
    var viewport = $('ntLanesViewport'); var viewW = viewport ? viewport.clientWidth : 800;
    var centerT = ui.scrollX / ui.pxPerSec + pxToSec(viewW / 2);
    ui.pxPerSec = Math.max(8, Math.min(600, v));
    ui.scrollX = Math.max(0, secToPx(centerT) - viewW / 2);
    renderAll();
    // 真正同步 DOM 滚动位置（之前只改了 ui.scrollX 没改 viewport.scrollLeft，导致标尺线与轨道线错位）
    if (viewport) viewport.scrollLeft = ui.scrollX;
    ui.scrollX = viewport ? viewport.scrollLeft : ui.scrollX;
    renderRuler(); updatePlayheads();
  }
  function fitAll() {
    var d = getDoc(); var dur = readDocDuration(d);
    var viewport = $('ntLanesViewport'); var viewW = (viewport ? viewport.clientWidth : 800);
    ui.pxPerSec = Math.max(8, Math.min(600, Math.max(10, (viewW - 30) / Math.max(1, dur))));
    ui.scrollX = 0;
    var vs = $('ntLanesViewport'); if (vs) vs.scrollLeft = 0;
    renderAll();
  }

  /* ------------------------------------------------------------------ 事件：标尺、空白、片段 */
  function bindExisting() {
    if (ui.bound || !$('ntDock')) return;
    ui.bound = true;
    var dock = $('ntDock');

    $('ntBar').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      var id = b.id;
      if (id === 'ntPlay') { if (A()) A().actions.toggle(); }
      else if (id === 'ntSplit') { cmdSplit(); }
      else if (id === 'ntDup') { cmdDuplicate(); }
      else if (id === 'ntDel') { cmdDelete(); }
      else if (id === 'ntRipple') { cmdRippleDelete(); }
      else if (id === 'ntUndo') undo();
      else if (id === 'ntRedo') redo();
      else if (id === 'ntReroll') cmdReroll();
      else if (id === 'ntSnap') { ui.snap = !ui.snap; b.classList.toggle('on', ui.snap); b.setAttribute('aria-pressed', String(ui.snap)); }
      else if (id === 'ntAddTrack' || id === 'ntAddTrack2') cmdAddTrack();
      else if (id === 'ntZoomIn') setPxPerSec(ui.pxPerSec * 1.25);
      else if (id === 'ntZoomOut') setPxPerSec(ui.pxPerSec / 1.25);
      else if (id === 'ntFit') fitAll();
      else if (id === 'ntHide') hideDock();
    });
    var zoom = $('ntZoom');
    zoom.addEventListener('input', function () {
      var v = +zoom.value; // 0..100 → 指数映射 10..500 px/s
      setPxPerSec(10 * Math.pow(50, v / 100));
    });
    $('ntResize').addEventListener('pointerdown', startResize);
    // 标尺：点击/拖动 seek
    $('ntRuler').addEventListener('pointerdown', function (e) {
      var rect = $('ntRuler').getBoundingClientRect();
      var move = function (ev) { seekAt(ev.clientX, rect); };
      move(e);
      var up = function () { global.removeEventListener('pointermove', move); global.removeEventListener('pointerup', up); };
      global.addEventListener('pointermove', move); global.addEventListener('pointerup', up);
    });
    // 标尺空白滚轮：平移 / Ctrl 缩放
    $('ntStage').addEventListener('wheel', onStageWheel, { passive: false });
    var viewport = $('ntLanesViewport');
    viewport.addEventListener('scroll', function () {
      // 横向滚动同步到 ui.scrollX
      ui.scrollX = viewport.scrollLeft;
      var headScroll = $('ntHeadScroll'); if (headScroll) headScroll.scrollTop = viewport.scrollTop;
      renderRuler(); updatePlayheads();
    });
    // 片段交互 + 框选（事件委托在 #ntLanes）
    var lanes = $('ntLanes');
    lanes.addEventListener('pointerdown', onLanesPointerDown);
    lanes.addEventListener('dblclick', onLanesDblClick);
    lanes.addEventListener('contextmenu', onLanesContextMenu);
    // 轨道头交互
    $('ntHeadList').addEventListener('click', onHeadClick);
    $('ntHeadList').addEventListener('dblclick', onHeadDblClick);
    // 检查器按钮（事件委托）
    $('ntInspBody').addEventListener('input', onInspInput);
    $('ntInspBody').addEventListener('change', onInspInput);
    $('ntInspBody').addEventListener('click', onInspClick);
    $('ntInspClose').addEventListener('click', clearSelection);
    // 快捷键：捕获阶段，先于 legacy-ui 的 document 冒泡监听；处理过的事件不再下传，避免空格被 toggle 两次
    global.addEventListener('keydown', onKeyDown, true);
    // 新建/重开时间轴按钮（若页面未提供则创建浮动按钮）
    if (!$('ntReopen')) {
      var rb = doc.createElement('button'); rb.id = 'ntReopen'; rb.textContent = '时间轴'; rb.hidden = true;
      rb.style.cssText = 'position:fixed;right:12px;bottom:calc(var(--jz-status-h,24px) + 10px);z-index:8100;padding:6px 14px;border-radius:999px;border:1px solid var(--jz-line2);background:var(--jz-s2);color:var(--jz-ac);font-size:12px;cursor:pointer;font-weight:600;box-shadow:var(--shadow-2)';
      rb.addEventListener('click', showDock);
      doc.body.appendChild(rb);
    }
    // 应用钩子
    global.addEventListener('nt:doc-changed', function () { renderAll(); });
    var s = appState();
    if (s) {
      var orig = A().view.onPlan;
      A().view.onPlan = function (plan) { orig(plan); renderAll(); };
      if (typeof A().view.onSeek === 'function') {
        var origSeek = A().view.onSeek;
        A().view.onSeek = function () { origSeek.apply(this, arguments); updatePlayheads(); updateTimeLabel(); };
      }
      if (typeof A().view.onTime === 'function') {
        var origTime = A().view.onTime;
        A().view.onTime = function () { origTime.apply(this, arguments); renderRuler(); updatePlayheads(); updateTimeLabel(); };
      }
    }
  }
  function seekAt(clientX, rect) {
    var t = pxToSec(clientX - rect.left + ui.scrollX);
    var d = getDoc(); var dur = readDocDuration(d);
    t = Math.max(0, Math.min(Math.max(0.01, dur - 0.01), t));
    if (A()) { A().actions.seek(t); }
    updatePlayheads(); updateTimeLabel();
  }
  function onStageWheel(e) {
    if (e.target.closest && e.target.closest('#ntInspector')) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      var factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setPxPerSec(ui.pxPerSec * factor);
      syncZoomSlider();
      return;
    }
    var viewport = $('ntLanesViewport'); if (!viewport) return;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
      e.preventDefault();
      viewport.scrollLeft += (e.shiftKey ? e.deltaY : e.deltaX);
      ui.scrollX = viewport.scrollLeft;
      renderRuler(); updatePlayheads();
    }
  }
  function syncZoomSlider() {
    var z = $('ntZoom'); if (!z) return;
    z.value = String(Math.max(0, Math.min(100, Math.log(ui.pxPerSec / 10) / Math.log(50) * 100)));
  }

  /* --- 片段指针事件：选中 / 移动 / 裁切 --- */
  function onLanesPointerDown(e) {
    if (e.button !== 0) return;
    var clipEl = e.target.closest('.nt-clip');
    var d = getDoc(); if (!d) return;
    if (!clipEl) { startMarquee(e); return; }
    if (clipEl.dataset.derived === '1') {
      var src = NT.clip(d, clipEl.dataset.clipId); if (!src) return;
      var nowD = Date.now();
      if (ui._lastClick && ui._lastClick.id === 'd:' + src.id && nowD - ui._lastClick.t < 420 && Math.abs(e.clientX - ui._lastClick.x) < 8 && Math.abs(e.clientY - ui._lastClick.y) < 8) {
        ui._lastClick = null; openLyricQuick(src); e.preventDefault(); e.stopPropagation(); return;
      }
      ui._lastClick = { id: 'd:' + src.id, t: nowD, x: e.clientX, y: e.clientY };
      ui.sel = Object.create(null); ui.sel[src.id] = true; ui.lastSel = src.id;
      syncSelectionDOM(); renderInspector();
      e.preventDefault(); e.stopPropagation(); return;
    }
    var c = NT.clip(d, clipEl.dataset.clipId); if (!c) return;
    var track = NT.track(d, c.trackId);
    // 手感：单击选中会重建片段 DOM，原生 dblclick 可能因此丢失；这里用时间戳自判双击
    var now = Date.now();
    if (ui._lastClick && ui._lastClick.id === c.id && now - ui._lastClick.t < 420 && Math.abs(e.clientX - ui._lastClick.x) < 8 && Math.abs(e.clientY - ui._lastClick.y) < 8) {
      ui._lastClick = null;
      handleClipActivate(c, e);
      e.preventDefault(); e.stopPropagation();
      return;
    }
    ui._lastClick = { id: c.id, t: now, x: e.clientX, y: e.clientY };
    var additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!additive && !ui.sel[c.id]) { ui.sel = Object.create(null); }
    if (additive && ui.sel[c.id]) { delete ui.sel[c.id]; if (ui.lastSel === c.id) ui.lastSel = null; syncSelectionDOM(); renderInspector(); return; }
    ui.sel[c.id] = true; ui.lastSel = c.id;
    syncSelectionDOM(); renderInspector();
    var handle = e.target.closest('.nt-handle');
    if (c.locked || (track && track.locked)) { return; }
    var dragIds = Object.keys(ui.sel);
    var mode = handle ? (handle.dataset.handle === 'start' ? 'trimL' : 'trimR') : 'move';
    if (mode !== 'move' && dragIds.length > 1) { dragIds = [c.id]; }
    var orig = {};
    dragIds.forEach(function (id) { var cc = NT.clip(d, id); if (cc && !cc.locked) orig[id] = { start: cc.start, end: cc.end, sourceStart: cc.sourceStart }; });
    var startX = e.clientX, startY = e.clientY;
    var startDoc = d;
    var origTrackY = track ? laneTop(d, track.id) : 0;
    var moved = false, latestDoc = d, rafId = 0, pendingPreview = false;
    // 浮动秒数提示气泡（GPU 变换跟随鼠标，不触发重排）
    var badge = doc.getElementById('ntDragBadge');
    if (!badge) {
      badge = doc.createElement('div'); badge.id = 'ntDragBadge';
      badge.style.cssText = 'position:fixed;z-index:9600;pointer-events:none;padding:4px 10px;border-radius:6px;background:rgba(20,22,30,.92);border:1px solid rgba(139,123,240,.65);color:#f5d27a;font:12px ui-monospace,Consolas,monospace;display:none;box-shadow:0 4px 16px rgba(0,0,0,.45)';
      doc.body.appendChild(badge);
    }
    // 记录当前拖拽片段对应 DOM 节点引用（直接改 style，不经过 renderClips）
    var dragEls = [];
    Object.keys(orig).forEach(function (id) {
      var el = doc.querySelector('#ntLanes .nt-clip[data-clip-id="' + cssEsc(id) + '"]:not([data-derived="1"])') || lanesElFor(id);
      if (el) dragEls.push({ id: id, el: el });
    });
    // 派生块跟随歌词块同步移动
    var derivedEl = doc.querySelector('#ntLanes .nt-clip[data-derived="1"][data-clip-id="' + cssEsc(c.id) + '"]');

    function lanesElFor(id) { return doc.querySelector('#ntLanes .nt-clip[data-clip-id="' + cssEsc(id) + '"]'); }
    function setElsVisual(patchMap) {
      dragEls.forEach(function (it) {
        var p = patchMap[it.id]; if (!p) return;
        it.el.style.left = secToPx(p.start) + 'px';
        it.el.style.width = Math.max(6, secToPx(p.end - p.start) - 1) + 'px';
        if (p.trackId) {
          var lane = doc.querySelector('#ntLanes .nt-lane[data-track-id="' + cssEsc(p.trackId) + '"]');
          if (lane && it.el.parentNode !== lane) lane.appendChild(it.el);
        }
      });
      if (derivedEl && mode === 'move' && patchMap[c.id]) {
        derivedEl.style.left = secToPx(patchMap[c.id].start) + 'px';
      }
    }
    function flushPreviewReplan() {
      pendingPreview = false; rafId = 0;
      if (!latestDoc || !appState()) return;
      var s = appState();
      // 预览帧仅同步内存 timeline 并做轻量编译（不触发行列表重建、音频重混或自动存档）
      var prevTl = s.timeline;
      s.timeline = latestDoc;
      try { if (A().actions.replan) A().actions.replan({ preview: true }); } catch (e) { s.timeline = prevTl; }
    }
    function move(ev) {
      var dxPx = ev.clientX - startX, dyPx = ev.clientY - startY;
      if (!moved && Math.abs(dxPx) < 2 && Math.abs(dyPx) < 2) return;
      moved = true;
      var dxS = pxToSec(dxPx);
      var visualMap = Object.create(null), newTrackId = c.trackId;
      if (mode === 'move') {
        var lead = orig[c.id]; var newStart = Math.max(0, lead.start + dxS);
        newStart = snapTime(newStart, ui.sel, {});
        var delta = newStart - lead.start;
        var targetY = origTrackY + dyPx, best = null, bestD = 1e9;
        d.tracks.forEach(function (t) {
          var top = laneTop(d, t.id), mid = top + (t.height || 44) / 2;
          var dd = Math.abs(mid - (targetY + 10));
          if (dd < bestD && t.kind === c.kind && !t.locked) { bestD = dd; best = t; }
        });
        if (best && bestD < 60) newTrackId = best.id;
        var nextClips = startDoc.clips.map(function (x) {
          if (!orig[x.id]) return x;
          var o = orig[x.id], ns = round3Time(Math.max(0, o.start + delta)), len = o.end - o.start;
          var trId = x.id === c.id ? newTrackId : x.trackId;
          visualMap[x.id] = { start: ns, end: ns + len, trackId: trId };
          return Object.assign({}, x, { start: ns, end: ns + len, trackId: trId });
        });
        latestDoc = Object.assign({}, startDoc, { clips: nextClips });
      } else if (mode === 'trimL') {
        var nt = orig[c.id].start + dxS; nt = snapTime(nt, ui.sel, {});
        var cur = NT.trimClip(startDoc, c.id, 'start', nt);
        var preCL = NT.clip(cur, c.id);
        if (preCL && preCL.kind === 'lyric') cur = NT.updateClip(cur, c.id, { sourceDuration: round3Time(preCL.end - preCL.start) });
        latestDoc = cur;
        var nc = NT.clip(cur, c.id);
        visualMap[c.id] = { start: nc.start, end: nc.end, trackId: c.trackId };
      } else if (mode === 'trimR') {
        var ne = orig[c.id].end + dxS; ne = snapTime(ne, ui.sel, {});
        var cur2 = NT.trimClip(startDoc, c.id, 'end', ne);
        var preC = NT.clip(cur2, c.id);
        if (preC && preC.kind === 'lyric') cur2 = NT.updateClip(cur2, c.id, { sourceDuration: round3Time(preC.end - preC.start) });
        latestDoc = cur2;
        var nc2 = NT.clip(cur2, c.id);
        visualMap[c.id] = { start: nc2.start, end: nc2.end, trackId: c.trackId };
      }
      // 1. 立即同步 GPU 位置与尺寸（纯 CSS，零重排零重编译，跟手流畅）
      setElsVisual(visualMap);
      // 2. 气泡显示当前时间信息
      var infoC = visualMap[c.id] || { start: 0, end: 0 };
      badge.style.display = 'block';
      badge.style.left = Math.min((global.innerWidth || 1000) - 210, ev.clientX + 16) + 'px';
      badge.style.top = Math.max(8, ev.clientY - 34) + 'px';
      badge.textContent = (mode === 'move' ? '位置 ' : '时长 ') + (mode === 'move' ? infoC.start.toFixed(2) + 's' : (infoC.end - infoC.start).toFixed(2) + 's') + ' (' + fmt(infoC.start) + ' ~ ' + fmt(infoC.end) + ')';
      // 3. 预览画面以 rAF 合并轻量更新（每个屏幕刷新帧最多一次，绝不排队积压）
      if (!pendingPreview && typeof requestAnimationFrame === 'function') {
        pendingPreview = true; rafId = requestAnimationFrame(flushPreviewReplan);
      }
    }
    function up() {
      global.removeEventListener('pointermove', move); global.removeEventListener('pointerup', up); global.removeEventListener('pointercancel', up);
      document.body.style.cursor = '';
      badge.style.display = 'none';
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      pendingPreview = false;
      if (moved && latestDoc !== startDoc) {
        commitDoc(latestDoc, {});
        renderAll();
      } else {
        renderAll();
      }
    }
    global.addEventListener('pointermove', move); global.addEventListener('pointerup', up); global.addEventListener('pointercancel', up);
    e.preventDefault(); e.stopPropagation();
  }
  function helperGrab(e) { e.preventDefault(); }
  function startMarquee(e) {
    var lanes = $('ntLanes'); var rect = lanes.getBoundingClientRect();
    var x0 = e.clientX - rect.left, y0 = e.clientY - rect.top;
    var box = $('ntMarquee'); var stageRect = $('ntStage').getBoundingClientRect();
    var additive = e.shiftKey || e.ctrlKey || e.metaKey;
    var baseSel = additive ? Object.assign(Object.create(null), ui.sel) : Object.create(null);
    function move(ev) {
      var x1 = ev.clientX - rect.left, y1 = ev.clientY - rect.top;
      var l = Math.min(x0, x1), t = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
      // 选框显示在 stage 坐标系（lanes 相对 stage 偏移：ruler 28px；视口滚动需计入）
      var vr = $('ntLanes').getBoundingClientRect(), sr = $('ntStage').getBoundingClientRect();
      box.style.display = 'block';
      box.style.left = (vr.left - sr.left + l) + 'px'; box.style.top = (vr.top - sr.top + t) + 'px';
      box.style.width = w + 'px'; box.style.height = h + 'px';
      // 计算相交片段
      var d = getDoc(); var sel = Object.assign(Object.create(null), baseSel);
      var t0 = pxToSec(l), t1 = pxToSec(l + w);
      d.clips.forEach(function (c) {
        var tr = NT.track(d, c.trackId); if (!tr) return;
        var cy0 = laneTop(d, c.trackId), cy1 = cy0 + (tr.height || 44);
        var cx0 = secToPx(c.start), cx1 = secToPx(c.end);
        if (cx1 >= l && cx0 <= l + w && cy1 >= t && cy0 <= t + h) sel[c.id] = true;
      });
      ui.sel = sel;
      syncSelectionDOM();
    }
    function up() {
      global.removeEventListener('pointermove', move); global.removeEventListener('pointerup', up);
      box.style.display = 'none';
      var ids = Object.keys(ui.sel);
      ui.lastSel = ids.length ? ids[ids.length - 1] : null;
      renderInspector();
    }
    global.addEventListener('pointermove', move); global.addEventListener('pointerup', up);
    e.preventDefault();
  }
  function onLanesDblClick(e) {
    var clipEl = e.target.closest('.nt-clip');
    if (clipEl) {
      var d = getDoc();
      if (clipEl.dataset.derived === '1') {
        var src = NT.clip(d, clipEl.dataset.clipId); if (!src) return;
        if (global.NTMotionPanel) global.NTMotionPanel.openLyric(src.id); else openLyricQuick(src);
        e.preventDefault(); e.stopPropagation(); return;
      }
      var c = NT.clip(d, clipEl.dataset.clipId); if (!c) return;
      handleClipActivate(c, e);
      e.preventDefault(); e.stopPropagation();
    }
  }
  function handleClipActivate(c, e) {
    if (c.kind === 'lyric' && e && e.ctrlKey) { openLyricTextEditor(c); return; }
    if (c.kind === 'preset' || c.kind === 'overlay' || c.kind === 'effect') {
      if (global.NTMotionPanel && global.NTMotionPanel.openPreset) global.NTMotionPanel.openPreset(c.id);
      else openQuickPreset(c);
      return;
    }
    if (c.kind === 'lyric') {
      if (global.NTMotionPanel) global.NTMotionPanel.openLyric(c.id);
      else openLyricQuick(c);
      return;
    }
    // 其余：双击 = 在播放头处分割（若播放头在片段内），否则 seek 到点击位置
    var d = getDoc(); if (!d) return;
    var t = stateTime();
    if (t > c.start + 0.02 && t < c.end - 0.02) cmdSplit(); else {
      var r = $('ntLanes').getBoundingClientRect();
      A().actions.seek(Math.max(0, Math.min(readDocDuration(d) - 0.01, pxToSec(e.clientX - r.left))));
    }
  }

  /* 歌词文本快捷编辑弹窗（时间轴/浮窗通用，提交即通过 ntSetDoc 同步到左侧文本框） */
  function openLyricTextEditor(c) {
    if (!c || c.kind !== 'lyric') return;
    closeQuick();
    var box = doc.createElement('div');
    box.id = 'ntQuick'; box.className = 'nt-quick';
    box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">' +
      '<b>编辑歌词文本</b><button type="button" data-lt="close" style="border:none;background:transparent;color:#8d93a1;cursor:pointer;font-size:15px">×</button></div>' +
      '<div style="margin:6px 0;color:#8d93a1;font-size:11px">时间：' + fmt(c.start) + ' — ' + fmt(c.end) + '</div>' +
      '<textarea data-lt-input rows="4" style="width:100%;box-sizing:border-box;padding:7px 9px;border-radius:6px;border:1px solid rgba(255,255,255,.2);background:#12141a;color:#f1ede4;font-size:14px;line-height:1.5">' + escapeHtml(c.text || '') + '</textarea>' +
      '<div style="display:flex;gap:8px;margin-top:10px">' +
      '<button type="button" data-lt="save" class="accent" style="flex:1;padding:6px 10px;border:none;background:#8b7bf0;color:#fff;border-radius:6px;cursor:pointer;font-weight:600">保存歌词</button>' +
      '<button type="button" data-lt="close" style="padding:6px 12px;border:1px solid rgba(255,255,255,.2);background:transparent;color:#d7d3ca;border-radius:6px;cursor:pointer">取消</button></div>';
    doc.body.appendChild(box); quickEl = box;
    var vw = global.innerWidth || 800, vh = global.innerHeight || 600, r = box.getBoundingClientRect();
    box.style.left = Math.max(10, vw / 2 - r.width / 2) + 'px';
    box.style.top = Math.max(10, vh / 2 - r.height / 2) + 'px';
    var ta = box.querySelector('[data-lt-input]');
    if (ta) { ta.focus(); ta.select(); ta.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); box.querySelector('[data-lt="save"]').click(); } }); }
    box.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.lt === 'close') { closeQuick(); return; }
      if (b.dataset.lt === 'save') {
        var val = ta ? ta.value : '';
        edit(function (d) {
          var cur = NT.clip(d, c.id);
          if (!cur) return d;
          return NT.updateClip(d, c.id, { text: val });
        });
        closeQuick(); renderAll();
        toast('歌词已更新并同步');
      }
    });
  }
  /* ------------------------------------------------------------------ 预设快捷修改面板（双击预设块/叠加块/效果块，或预设轨空白双击） */
  var quickEl = null;
  var quickTarget = null;   // { trackId, t0 }：空白双击时记录要添加片段的轨道和时间
  function closeQuick() { if (quickEl) { quickEl.remove(); quickEl = null; } }
  function presetOptions(engine, cur) {
    var P = global.NTPresets; if (!P) return '';
    var list = engine === 'folia' ? P.foliaModes() : (engine === 'theme' ? P.themes() : (engine === 'zilux2' && P.zilux2Modes ? P.zilux2Modes() : P.nativeStyles()));
    return '<option value="">（默认）</option>' + list.map(function (o) {
      return '<option value="' + escapeHtml(o.id) + '"' + (o.id === cur ? ' selected' : '') + '>' + escapeHtml(o.name) + '</option>';
    }).join('');
  }
  /* 双击“预设轨上的实际镜头块” → 快捷修改该段歌词的镜头 / 布局 / 入场 / 退场 / 停留 / 特效（cyan 写入 lockedItems，编译进该 lyric section） */
  function openLyricQuick(c) {
    closeQuick();
    var sNow = appState(); var proj = sNow && sNow.project;
    if (proj && proj.mode === 'folia') {
      /* 原版 Folia 为全曲统一模式：快捷修改直接切模式 / 调色板 */
      var boxF = doc.createElement('div'); boxF.id = 'ntQuick';
      boxF.style.cssText = 'position:fixed;z-index:9500;min-width:260px;max-width:340px;background:#20242c;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:10px 12px;box-shadow:0 16px 40px rgba(0,0,0,.6);color:#e6e3dc;font-size:12px';
      var fmodes = [['sonnet','商籁'],['tempera','拼贴'],['lumiere','绘光'],['hanabi','花火'],['pendolo','时计'],['diorama','镜台'],['partita','云阶'],['cadenza','心象'],['cappella','群唱'],['claddagh','环誓'],['fume','浮名'],['monet','莫奈'],['classic','经典'],['still','静帧'],['tilt','倾斜']];
      var pals = global.NTPresets && global.NTPresets.foliaPalettes ? global.NTPresets.foliaPalettes() : [];
      boxF.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>原版 Folia 模式</b><button type="button" data-lq="close" style="border:none;background:transparent;color:#8d93a1;cursor:pointer;font-size:15px">×</button></div>' +
        '<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="flex:0 0 52px;color:#8d93a1">模式</span><select data-fq="mode" style="flex:1;background:#12141a;color:#e6e3dc;border:1px solid rgba(255,255,255,.16);border-radius:4px;padding:3px 6px">' + fmodes.map(function (x) { return '<option value="' + x[0] + '"' + ((proj.foliaMode === x[0]) ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
        '<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="flex:0 0 52px;color:#8d93a1">调色板</span><select data-fq="palette" style="flex:1;background:#12141a;color:#e6e3dc;border:1px solid rgba(255,255,255,.16);border-radius:4px;padding:3px 6px">' + pals.map(function (x) { return '<option value="' + x.id + '"' + ((proj.foliaPalette === x.id) ? ' selected' : '') + '>' + escapeHtml(x.name) + '</option>'; }).join('') + '</select></div>' +
        '<div style="display:flex;gap:6px;margin-top:8px"><button type="button" data-lq="apply-folia" style="flex:1;padding:4px 8px;border:none;background:#f5b544;color:#1a1409;font-weight:600;border-radius:4px;cursor:pointer">应用（全曲）</button></div>';
      doc.body.appendChild(boxF); quickEl = boxF;
      var vw = global.innerWidth, vh = global.innerHeight, r0 = boxF.getBoundingClientRect();
      boxF.style.left = Math.max(8, Math.min(vw - r0.width - 8, vw / 2 - r0.width / 2)) + 'px';
      boxF.style.top = Math.max(8, Math.min(vh - r0.height - 8, vh / 2 - r0.height / 2)) + 'px';
      boxF.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.lq === 'close') { closeQuick(); return; }
        if (b.dataset.lq === 'apply-folia') {
          var mEl = boxF.querySelector('[data-fq="mode"]'); var pEl = boxF.querySelector('[data-fq="palette"]');
          var mm = mEl ? mEl.value : proj.foliaMode; var pp = pEl ? pEl.value : proj.foliaPalette;
          if (A() && A().actions.setFoliaMode) A().actions.setFoliaMode(mm);
          if (pp && A() && A().state) { A().state.project.foliaPalette = pp; if (A().actions.replan) A().actions.replan(); }
          closeQuick(); renderAll();
          toast('已切换原版 Folia：' + mm + (pp ? ' · ' + pp : ''));
        }
      });
      return;
    }

    var box = doc.createElement('div'); box.id = 'ntQuick';
    box.style.cssText = 'position:fixed;z-index:9500;min-width:300px;max-width:360px;background:#20242c;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:10px 12px;box-shadow:0 16px 40px rgba(0,0,0,.6);color:#e6e3dc;font-size:12px';
    var j = J && J();
    var li = (c.lockedItems || {});
    function opts(group, cur) {
      var keys = [];
      if (j && group === 'layout' && j.LAYOUT_ORDER) keys = j.LAYOUT_ORDER.slice();
      else if (j && group === 'cam' && j.CAMERA_ORDER) keys = j.CAMERA_ORDER.slice();
      else if (j && group === 'enter' && j.ENTER_ORDER) keys = j.ENTER_ORDER.slice();
      else if (j && group === 'exit' && j.EXIT_ORDER) keys = j.EXIT_ORDER.slice();
      else if (j && group === 'hold' && j.HOLD_ORDER) keys = j.HOLD_ORDER.slice();
      else if (j && group === 'treat' && j.TREAT_ORDER) keys = j.TREAT_ORDER.slice();
      var map = (j && (group === 'layout' ? j.LAYOUTS : group === 'cam' ? j.CAMERA : group === 'enter' ? j.ENTER : group === 'exit' ? j.EXIT : group === 'hold' ? j.HOLD : group === 'treat' ? j.TREAT : null)) || {};
      var html = '<option value="">（自动）</option>';
      keys.slice(0, 400).forEach(function (k) { html += '<option value="' + escapeHtml(k) + '"' + (cur === k ? ' selected' : '') + '>' + escapeHtml((map[k] && map[k].name) || k) + '</option>'; });
      return html;
    }
    var sel = function (key, label, group) {
      return '<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="flex:0 0 52px;color:#8d93a1">' + label + '</span><select data-lk="' + key + '" style="flex:1;background:#12141a;color:#e6e3dc;border:1px solid rgba(255,255,255,.16);border-radius:4px;padding:3px 6px">' + opts(group, li[key] || '') + '</select></div>';
    };
    box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px"><b>快捷修改镜头 · ' + escapeHtml((c.text || '').slice(0, 14)) + '</b><button type="button" data-lq="close" style="border:none;background:transparent;color:#8d93a1;cursor:pointer;font-size:15px">×</button></div>' +
      sel('layout', '布局', 'layout') + sel('cam', '镜头', 'cam') + sel('enter', '入场', 'enter') + sel('exit', '退场', 'exit') + sel('hold', '停留', 'hold') + sel('treat', '特效', 'treat') +
      '<div style="display:flex;gap:6px;margin-top:8px"><button type="button" data-lq="apply" style="flex:1;padding:4px 8px;border:none;background:#f5b544;color:#1a1409;font-weight:600;border-radius:4px;cursor:pointer">应用</button>' +
      '<button type="button" data-lq="reroll" style="flex:1;padding:4px 8px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.05);color:#e6e3dc;border-radius:4px;cursor:pointer">🎲 只重抽此段</button></div>';
    doc.body.appendChild(box); quickEl = box;
    var vw = global.innerWidth, vh = global.innerHeight, r = box.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(vw - r.width - 8, vw / 2 - r.width / 2)) + 'px';
    box.style.top = Math.max(8, Math.min(vh - r.height - 8, vh / 2 - r.height / 2)) + 'px';
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var q = b.dataset.lq; if (q === 'close') { closeQuick(); return; }
      if (q === 'apply') {
        var patch = {};
        box.querySelectorAll('[data-lk]').forEach(function (selEl) { var v = selEl.value; if (v) patch[selEl.dataset.lk] = v; else patch[selEl.dataset.lk] = null; });
        edit(function (dd) {
          var cur = NT.clip(dd, c.id); if (!cur) return dd;
          var nli = Object.assign({}, cur.lockedItems || {});
          Object.keys(patch).forEach(function (k) { if (patch[k]) nli[k] = patch[k]; else delete nli[k]; });
          return NT.updateClip(dd, c.id, { lockedItems: nli });
        });
        toast('已更新该段镜头预设'); closeQuick();
      } else if (q === 'reroll') {
        var rr = NT.rerollClips(getDoc(), { ids: [c.id] });
        commitDoc(rr.doc); renderAll(); toast('已只重抽此段'); closeQuick();
      }
    });
  }
  function openVisualTiming(clipId) {
    if (!clipId) return;
    if (global.NTMotionPanel) {
      var dd0 = getDoc(), cc0 = global.NT && global.NT.clip(dd0, clipId);
      if (cc0 && cc0.kind === 'preset' && global.NTMotionPanel.openPreset) global.NTMotionPanel.openPreset(clipId, { tab: 'time' });
      else if (global.NTMotionPanel.openLyric) global.NTMotionPanel.openLyric(clipId, { tab: 'time' });
      return;
    }
    if (global.JIZURA_CUT_TIMING) global.JIZURA_CUT_TIMING.open({ clipId: clipId });
  }
  function openQuickPreset(c, atTrack) {
    closeQuick();
    var d = getDoc(); if (!d) return;
    var pr = c ? (c.preset || {}) : { engine: 'native', id: '' };
    var engine = pr.engine || 'native';
    var box = doc.createElement('div'); box.id = 'ntQuick';
    box.style.cssText = 'position:fixed;z-index:9500;min-width:260px;max-width:320px;background:#20242c;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:10px 12px;box-shadow:0 16px 40px rgba(0,0,0,.6);color:#e6e3dc;font-size:12px';
    var title = c ? ('快捷修改 · ' + clipLabel(c)) : '在预设轨添加预设';
    box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px"><b>' + escapeHtml(title) + '</b><button type="button" data-q="close" style="border:none;background:transparent;color:#8d93a1;cursor:pointer;font-size:15px">×</button></div>' +
      '<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="flex:0 0 56px;color:#8d93a1">引擎</span><select data-q="engine" style="flex:1;background:#12141a;color:#e6e3dc;border:1px solid rgba(255,255,255,.16);border-radius:4px;padding:3px 6px">' +
      [['native', '原生风格'], ['theme', '主题'], ['folia', 'Folia'], ['zilux2', 'Zilux2']].map(function (x) { return '<option value="' + x[0] + '"' + (engine === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
      '<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="flex:0 0 56px;color:#8d93a1">预设</span><select data-q="preset" style="flex:1;background:#12141a;color:#e6e3dc;border:1px solid rgba(255,255,255,.16);border-radius:4px;padding:3px 6px">' + presetOptions(engine, pr.id || '') + '</select></div>' +
      (engine === 'folia' ? '<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="flex:0 0 56px;color:#8d93a1">调色板</span><select data-q="palette" style="flex:1;background:#12141a;color:#e6e3dc;border:1px solid rgba(255,255,255,.16);border-radius:4px;padding:3px 6px">' + (function () {
        var pals = global.NTPresets ? global.NTPresets.foliaPalettes() : [];
        return '<option value="">（默认）</option>' + pals.map(function (o) { return '<option value="' + o.id + '"' + (pr.palette === o.id ? ' selected' : '') + '>' + escapeHtml(o.name) + '</option>'; }).join('');
      })() + '</select></div>' : '') +
      '<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="flex:0 0 56px;color:#8d93a1">种子</span><input type="number" data-q="seed" value="' + (c ? c.seed : Math.floor(Math.random() * 1e9)) + '" style="flex:1;background:#12141a;color:#e6e3dc;border:1px solid rgba(255,255,255,.16);border-radius:4px;padding:3px 6px"></div>' +
      '<div style="display:flex;gap:6px;margin-top:8px">' +
      (c ? '<button type="button" data-q="reroll" style="flex:1;padding:4px 8px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.05);color:#e6e3dc;border-radius:4px;cursor:pointer">🎲 只重抽此块</button>' +
        '<button type="button" data-q="apply" style="flex:1;padding:4px 8px;border:none;background:#f5b544;color:#1a1409;font-weight:600;border-radius:4px;cursor:pointer">应用</button>' :
        '<button type="button" data-q="add" style="flex:1;padding:4px 8px;border:none;background:#f5b544;color:#1a1409;font-weight:600;border-radius:4px;cursor:pointer">添加 4 秒预设块</button>') +
      '</div>' +
      (c ? '<div style="display:flex;gap:6px;margin-top:6px"><button type="button" data-q="cutTime" style="flex:1;padding:5px 8px;border:1px solid rgba(139,123,240,.55);background:rgba(139,123,240,.16);color:#d7ceff;font-weight:600;border-radius:4px;cursor:pointer">⏱ 更改时间（可视化持续时长）</button></div>' : '');
    doc.body.appendChild(box); quickEl = box;
    var vw = global.innerWidth, vh = global.innerHeight;
    var rect = box.getBoundingClientRect();
    var x = (atTrack ? atTrack.x : vw / 2) - 40, y = (atTrack ? atTrack.y : vh / 2) + 10;
    box.style.left = Math.max(8, Math.min(vw - rect.width - 8, x)) + 'px';
    box.style.top = Math.max(8, Math.min(vh - rect.height - 8, y)) + 'px';
    box.addEventListener('change', function (e) {
      if (e.target.dataset.q === 'engine') {
        var eng = e.target.value;
        var sel = box.querySelector('[data-q="preset"]');
        sel.innerHTML = presetOptions(eng, '');
        if (eng === 'folia' && !box.querySelector('[data-q="palette"]')) {
          // 重绘面板保留当前选择
          var tmp = { kind: c ? c.kind : 'preset', preset: { engine: eng, id: '', palette: '' }, seed: c ? c.seed : 0 };
          // 简单重建：记录位置
          var lx = box.style.left, ly = box.style.top;
          closeQuick(); openQuickPreset(c, { x: parseFloat(lx) + 40, y: parseFloat(ly) - 10 });
        }
      }
    });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-q]'); if (!b || b.tagName !== 'BUTTON') return;
      var q = b.dataset.q;
      if (q === 'close') { closeQuick(); return; }
      if (q === 'cutTime') {
        var targetId = c.id; closeQuick();
        // 派生预设块的 c.id 对应歌词片段；普通预设块直接按自身片段打开
        openVisualTiming(targetId);
        return;
      }
      var eng = box.querySelector('[data-q="engine"]').value;
      var pid = box.querySelector('[data-q="preset"]').value;
      var seedInput = box.querySelector('[data-q="seed"]');
      var seed = (parseInt(seedInput.value, 10) || Math.floor(Math.random() * 1e9)) >>> 0;
      var palSel = box.querySelector('[data-q="palette"]');
      var pal = palSel ? palSel.value : (pr.palette || null);
      if (q === 'apply' && c) {
        edit(function (dd) {
          var next = Object.assign({}, c.preset || {}, { engine: eng, id: pid, palette: eng === 'folia' ? (pal || null) : null });
          if (eng === 'folia' && pid && !next.mode) next.mode = pid;
          return NT.updateClip(dd, c.id, { preset: next, seed: seed });
        });
        toast('已更新预设：' + findPresetName({ engine: eng, id: pid }) + (eng === 'folia' && pal ? ' · ' + pal : ''));
        closeQuick();
      } else if (q === 'reroll' && c) {
        var r = NT.rerollClips(getDoc(), { ids: [c.id] });
        commitDoc(r.doc); renderAll();
        toast('已重抽此预设块（其他片段不变）'); closeQuick();
      } else if (q === 'add') {
        var dd = getDoc(); var s = appState();
        var qt = quickTarget || {};
        var t0 = qt.t0 != null ? Math.max(0, Math.min(dd.duration - 4, qt.t0)) : Math.max(0, Math.min(dd.duration - 4, (s && s.t) || 0));
        var track = qt.trackId ? NT.track(dd, qt.trackId) : null;
        if (!track) track = dd.tracks.filter(function (t) { return t.kind === 'overlay' || t.kind === 'effect'; })[0] || dd.tracks[1];
        var r2 = NT.addClip(dd, { trackId: track.id, kind: track.kind, start: t0, end: t0 + 4, preset: { engine: eng, id: pid, palette: eng === 'folia' ? (pal || null) : null, params: {} }, label: pid, seed: seed });
        if (r2.doc) { commitDoc(r2.doc); renderAll(); toast('已添加预设块'); }
        closeQuick();
      }
    });
  }
  function onLaneDblClick(track, e) {
    // 空白双击：在点击位置添加默认片段
    var r = $('ntLanes').getBoundingClientRect();
    var t = Math.max(0, pxToSec(e.clientX - r.left));
    var d = getDoc();
    if (track.kind === 'audio') { toast('音频轨：请通过「载入音乐」添加音频'); return; }
    if (track.kind === 'lyric') { toast('歌词轨：请导入歌词或用识别结果添加'); return; }
    // 双击预设轨/叠加/效果轨空白处：弹出预设选择器（引擎 + 预设 + 调色板 + 种子），确认后在该位置添加 4 秒预设块
    var s0 = appState(); var proj = s0 && s0.project || {};
    var eng = proj.mode === 'folia' ? 'folia' : 'native';
    var pid = proj.mode === 'folia' ? (proj.foliaMode || (J() && J().FOLIA && J().FOLIA.ORDER[0]) || '') : (proj.style || 'noir');
    var proto = { kind: track.kind, preset: { engine: eng, id: pid, palette: proj.foliaPalette || null }, seed: (Math.floor(Math.random() * 1e9) >>> 0) };
    quickTarget = { trackId: track.id, t0: t };
    openQuickPreset(null, { x: e.clientX, y: e.clientY });
    if (quickEl) quickEl.dataset.trackId = track.id; // 保留轨道 id（若后续按轨道添加）
  }

  /* ------------------------------------------------------------------ 上下文菜单 */
  function onLanesContextMenu(e) {
    var clipEl = e.target.closest('.nt-clip'); if (!clipEl) return;
    e.preventDefault();
    var id = clipEl.dataset.clipId; var d = getDoc(); var c = NT.clip(d, id); if (!c) return;
    if (!ui.sel[id]) { ui.sel = Object.create(null); ui.sel[id] = true; ui.lastSel = id; renderClips(); renderInspector(); }
    closeMenu();
    var menu = doc.createElement('div');
    menu.id = 'ntMenu';
    menu.style.cssText = 'position:fixed;z-index:9000;min-width:160px;background:var(--jz-s2);border:1px solid var(--jz-line2);border-radius:14px;padding:6px;box-shadow:var(--shadow-3);font-size:12px;color:var(--jz-tx)';
    var items = [
      (c.kind === 'lyric' ? ['🎬 动画面板（可视化修改镜头）', function () { if (global.NTMotionPanel) global.NTMotionPanel.openLyric(c.id); }] : null),
      (c.kind !== 'lyric' && c.kind !== 'audio' ? ['🎬 动画面板（选择预设效果）', function () { if (global.NTMotionPanel) global.NTMotionPanel.openPreset(c.id); }] : null),
      (c.kind === 'lyric' ? ['✎ 编辑歌词文本', function () { openLyricTextEditor(c); }] : null),
      ['✂ 在播放头处分割', cmdSplit],
      ['⧉ 复制', cmdDuplicate],
      ['🎲 重抽此片段', cmdReroll],
      ['🔒 ' + (c.locked ? '取消锁定' : '锁定片段'), function () { edit(function (d2) { return NT.updateClip(d2, id, { locked: !c.locked }); }); }],
      ['—', null],
      ['⇤ 波纹删除', cmdRippleDelete],
      ['🗑 删除', cmdDelete]
    ].filter(Boolean);
    items.forEach(function (it) {
      var b = doc.createElement('div'); b.textContent = it[0];
      b.style.cssText = 'padding:7px 12px;border-radius:8px;cursor:pointer;' + (it[0] === '—' ? 'height:1px;padding:0;margin:5px 0;background:var(--jz-line2)' : '');
      if (it[1]) {
        b.addEventListener('mouseenter', function () { b.style.background = 'var(--jz-s3)'; });
        b.addEventListener('mouseleave', function () { b.style.background = 'transparent'; });
        b.addEventListener('click', function () { closeMenu(); it[1](); });
      }
      menu.appendChild(b);
    });
    doc.body.appendChild(menu);
    var vw = global.innerWidth, vh = global.innerHeight;
    menu.style.left = Math.min(e.clientX, vw - 170) + 'px';
    menu.style.top = Math.min(e.clientY, vh - 220) + 'px';
    setTimeout(function () { doc.addEventListener('pointerdown', closeMenu, { once: true }); }, 0);
  }
  function closeMenu() { var m = $('ntMenu'); if (m) m.remove(); }

  /* ------------------------------------------------------------------ 轨道头事件 */
  function onHeadClick(e) {
    var head = e.target.closest('.nt-track-head'); if (!head) return;
    var d = getDoc(); var t = NT.track(d, head.dataset.trackId); if (!t) return;
    if (e.target.classList.contains('nt-mute')) {
      if (t.kind === 'audio') edit(function (d2) { return NT.updateTrack(d2, t.id, { muted: !t.muted }); });
      else edit(function (d2) { return NT.updateTrack(d2, t.id, { hidden: !t.hidden }); });
    } else if (e.target.classList.contains('nt-tlock')) {
      edit(function (d2) { return NT.updateTrack(d2, t.id, { locked: !t.locked }); });
    } else if (e.target.classList.contains('nt-removetrack')) {
      var n = NT.clipsOf(d, t.id).length;
      if (n && !global.confirm('该轨道有 ' + n + ' 个片段，确认移除轨道和片段？')) return;
      var r = NT.removeTrack(d, t.id);
      if (r.error) { toast(r.error); return; }
      commitDoc(r.doc); renderAll();
    }
  }
  function onHeadDblClick(e) {
    var nameEl = e.target.closest('.nt-tname'); if (!nameEl) return;
    var head = e.target.closest('.nt-track-head'); var d = getDoc(); var t = NT.track(d, head.dataset.trackId); if (!t) return;
    var inp = doc.createElement('input'); inp.type = 'text'; inp.value = t.name;
    inp.style.cssText = 'flex:1 1 auto;min-width:0;background:var(--jz-s0);color:var(--jz-tx);border:1px solid var(--jz-ac);border-radius:6px;font-size:11px;padding:2px 6px;outline:none';
    nameEl.replaceWith(inp); inp.focus(); inp.select();
    var done = function (ok) {
      if (ok && inp.value.trim()) edit(function (d2) { return NT.updateTrack(d2, t.id, { name: inp.value.trim() }); });
      else renderAll();
    };
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); done(true); } else if (ev.key === 'Escape') done(false); });
    inp.addEventListener('blur', function () { done(true); });
  }
  function cmdAddTrack() {
    var d = getDoc(); if (!d) return;
    if (d.tracks.length >= NT.LIMITS.MAX_TRACKS) { toast('最多 5 条轨道'); return; }
    // 默认加 overlay，若已有同 kind 则加 effect 或再 overlay
    var kinds = ['overlay', 'effect'];
    var kind = 'overlay';
    for (var i = 0; i < kinds.length; i++) { if (!d.tracks.some(function (t) { return t.kind === kinds[i]; })) { kind = kinds[i]; break; } }
    var r = NT.addTrack(d, kind);
    if (r.error) { toast(r.error); return; }
    commitDoc(r.doc); renderAll(); toast('已添加轨道：' + r.track.name);
  }

  /* ------------------------------------------------------------------ 命令 */
  function selIds() { return Object.keys(ui.sel).filter(function (id) { return !!NT.clip(getDoc(), id); }); }
  function clearSelection() { ui.sel = Object.create(null); ui.lastSel = null; renderClips(); renderInspector(); }
  function cmdSplit() {
    var d = getDoc(); var ids = selIds(); if (!ids.length) { toast('先选中要分割的片段'); return; }
    var t = stateTime();
    var cur = d, changed = false, newSel = Object.create(null);
    ids.forEach(function (id) {
      var c = NT.clip(cur, id);
      if (c.start + 0.02 < t && t < c.end - 0.02) {
        var r = NT.splitClip(cur, id, t);
        if (r.doc && !r.error) { cur = r.doc; changed = true; newSel[r.left.id] = true; newSel[r.right.id] = true; }
      } else newSel[id] = true;
    });
    if (!changed) { toast('播放头不在选中片段内部'); return; }
    ui.sel = newSel; ui.lastSel = Object.keys(newSel)[0] || null;
    commitDoc(cur); renderAll();
  }
  function cmdDelete() {
    var ids = selIds(); if (!ids.length) return;
    var locked = ids.some(function (id) { var c = NT.clip(getDoc(), id); return c && c.locked; });
    if (locked) { toast('已锁定的片段不能删除'); return; }
    var cur = NT.removeClips(getDoc(), ids);
    ui.sel = Object.create(null); ui.lastSel = null;
    commitDoc(cur); renderAll();
  }
  function cmdRippleDelete() {
    var ids = selIds(); if (!ids.length) return;
    var cur = NT.rippleDelete(getDoc(), ids);
    if (cur === getDoc()) { toast('没有可删除的片段（锁定片段跳过）'); return; }
    ui.sel = Object.create(null); ui.lastSel = null;
    commitDoc(cur); renderAll();
  }
  function cmdDuplicate() {
    var ids = selIds(); if (!ids.length) return;
    var d = getDoc(); var cur = d; var newSel = Object.create(null);
    ids.forEach(function (id) {
      var c = NT.clip(cur, id); if (!c) return;
      // 粘贴到播放头（若播放头在片段之后）否则紧跟原片段
      var at = stateTime() > c.end ? stateTime() : c.start + (c.end - c.start);
      var r = NT.duplicateClip(cur, id, at);
      if (r.doc && r.clip) { cur = r.doc; newSel[r.clip.id] = true; }
    });
    if (cur === d) return;
    ui.sel = newSel; ui.lastSel = Object.keys(newSel)[0] || null;
    commitDoc(cur); renderAll();
  }
  function cmdReroll() {
    var ids = selIds(); if (!ids.length) { toast('先选中要重抽的片段（可多选）'); return; }
    // 只重抽 lyric/preset/overlay/effect；audio 不参与
    var targets = ids.filter(function (id) { var c = NT.clip(getDoc(), id); return c && c.kind !== 'audio' && !c.locked && !(c.lockedItems && (c.lockedItems.seed || c.lockedItems.style)); });
    if (!targets.length) { toast('选中的片段不可重抽（音频或已锁定）'); return; }
    var shared = false; // 默认独立
    var before = {};
    var cur = getDoc();
    if (shared) {
      var r = NT.rerollClips(cur, { ids: targets, mode: 'shared' });
      cur = r.doc; before = r.before;
    } else {
      targets.forEach(function (id) {
        var r = NT.rerollClips(cur, { ids: [id] });
        cur = r.doc; Object.assign(before, r.before);
      });
    }
    commitDoc(cur); renderAll();
    toast('已重抽 ' + targets.length + ' 个片段（其他内容不变）');
  }

  /* ------------------------------------------------------------------ 键盘 */
  function onKeyDown(e) {
    var tag = (e.target && e.target.tagName) || '';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable)) return;
    if (!ui.visible) return;
    var ctrl = e.ctrlKey || e.metaKey;
    function handled() { e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
    if (e.code === 'Space') {
      handled(); if (A()) A().actions.toggle(); return;
    }
    if (ctrl && e.key.toLowerCase() === 'z') { handled(); if (e.shiftKey) redo(); else undo(); return; }
    if (ctrl && e.key.toLowerCase() === 'y') { handled(); redo(); return; }
    if (ctrl && e.key.toLowerCase() === 'c') { copySelection(); handled(); return; }
    if (ctrl && e.key.toLowerCase() === 'v') { handled(); pasteClipboard(); return; }
    if (ctrl && e.key.toLowerCase() === 'a') {
      if (doc.activeElement && doc.activeElement.closest && doc.activeElement.closest('#ntDock')) { handled(); var d = getDoc(); ui.sel = Object.create(null); d.clips.forEach(function (c) { ui.sel[c.id] = true; }); ui.lastSel = d.clips.length ? d.clips[0].id : null; renderClips(); renderInspector(); }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { handled(); cmdDelete(); return; }
    if ((e.key === 's' || e.key === 'S') && !ctrl) { handled(); cmdSplit(); return; }
    if ((e.key === 'd' || e.key === 'D') && !ctrl) { handled(); cmdDuplicate(); return; }
    if (e.key === 'Escape') { clearSelection(); closeMenu(); closeQuick(); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!selIds().length) return;
      handled();
      var dt = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.5 : 0.05);
      edit(function (d) {
        var cur = d;
        selIds().forEach(function (id) { cur = NT.moveClip(cur, id, 'delta', dt); });
        return cur;
      });
    }
    if (e.key === 'Home') { handled(); if (A()) A().actions.seek(0); updatePlayheads(); updateTimeLabel(); }
    if (e.key === 'End') { handled(); var dd = getDoc(); if (A()) A().actions.seek(Math.max(0, readDocDuration(dd) - 0.01)); updatePlayheads(); updateTimeLabel(); }
  }
  function copySelection() {
    var d = getDoc(); var ids = selIds(); if (!ids.length) return;
    ui.clipboard = ids.map(function (id) { return NT.clone(NT.clip(d, id)); });
    toast('已复制 ' + ids.length + ' 个片段');
  }
  function pasteClipboard() {
    if (!ui.clipboard || !ui.clipboard.length) return;
    var d = getDoc(); var cur = d; var newSel = Object.create(null);
    var base = stateTime();
    var minStart = Math.min.apply(null, ui.clipboard.map(function (c) { return c.start; }));
    ui.clipboard.forEach(function (c) {
      if (!NT.track(cur, c.trackId)) return;
      var off = base - minStart;
      var copy = Object.assign({}, NT.clone(c), { id: undefined, start: c.start + off, end: c.end + off, seed: NT.hashSeed(c.seed, Math.floor(Math.random() * 1e9) >>> 0) });
      var r = NT.addClip(cur, copy);
      if (r.doc && r.clip) { cur = r.doc; newSel[r.clip.id] = true; }
    });
    if (cur === d) return;
    ui.sel = newSel; ui.lastSel = Object.keys(newSel)[0] || null;
    commitDoc(cur); renderAll();
  }

  /* ------------------------------------------------------------------ 检查器 */
  function firstSelClip() {
    var d = getDoc(); if (!d) return null;
    var ids = selIds(); if (!ids.length) return null;
    return NT.clip(d, ui.lastSel && ui.sel[ui.lastSel] ? ui.lastSel : ids[0]);
  }
  function renderInspector() {
    var box = $('ntInspector'), body = $('ntInspBody'); if (!box || !body) return;
    var d = getDoc(); var ids = selIds();
    updateEditButtons();
    if (!ids.length) { box.dataset.empty = '1'; box.setAttribute('data-empty', '1'); body.innerHTML = ''; return; }
    box.dataset.empty = '0'; box.setAttribute('data-empty', '0');
    var c = firstSelClip(); if (!c) { box.setAttribute('data-empty', '1'); return; }
    var html = [];
    if (ids.length > 1) html.push('<div class="nt-multi-hint">已选中 ' + ids.length + ' 个片段（以下显示最近一个；多选重抽各自独立）</div>');
    html.push('<div class="nt-field"><span>类型</span><b style="color:' + c.color + '">' + (NT.TRACK_KIND_NAME[c.kind] || c.kind) + '</b><span style="flex:1;text-align:right;color:var(--jz-tx3);font-size:10px">' + c.id.slice(0, 14) + '</span></div>');
    html.push('<div class="nt-field"><span>名称</span><input type="text" data-k="name" value="' + escapeHtml(c.name) + '"></div>');
    html.push('<div class="nt-section-title">时间（秒）</div>');
    html.push('<div class="nt-field"><span>开始</span><input type="number" step="0.01" data-k="start" value="' + c.start.toFixed(3) + '"></div>');
    html.push('<div class="nt-field"><span>结束</span><input type="number" step="0.01" data-k="end" value="' + c.end.toFixed(3) + '"></div>');
    html.push('<div class="nt-field"><span>时长</span><input type="number" step="0.01" data-k="duration" value="' + (c.end - c.start).toFixed(3) + '"></div>');

    if (c.kind === 'lyric') {
      html.push('<div class="nt-section-title">歌词文本</div>');
      html.push('<div class="nt-field"><textarea data-k="text" rows="3">' + escapeHtml(c.text) + '</textarea></div>');
      html.push('<div class="nt-field"><span>源内起点</span><input type="number" step="0.01" data-k="sourceStart" value="' + (c.sourceStart || 0).toFixed(3) + '"></div>');
    }
    if (c.kind === 'preset' || c.kind === 'overlay' || c.kind === 'effect') {
      var P = global.NTPresets; var pr = c.preset || {};
      html.push('<div class="nt-section-title">预设</div>');
      html.push('<div class="nt-field"><span>引擎</span><select data-k="p.engine">' +
        ['native:原生风格', 'theme:主题', 'folia:Folia', 'zilux2:Zilux2'].map(function (x) { var kv = x.split(':'); return '<option value="' + kv[0] + '"' + (pr.engine === kv[0] ? ' selected' : '') + '>' + kv[1] + '</option>'; }).join('') + '</select></div>');
      var opts = pr.engine === 'folia' ? P.foliaModes() : (pr.engine === 'theme' ? P.themes() : (pr.engine === 'zilux2' && P.zilux2Modes ? P.zilux2Modes() : P.nativeStyles()));
      html.push('<div class="nt-field"><span>选择</span><select data-k="p.id">' +
        '<option value="">（默认）</option>' + opts.map(function (o) { return '<option value="' + escapeHtml(o.id) + '"' + (pr.id === o.id ? ' selected' : '') + '>' + escapeHtml(o.name) + '</option>'; }).join('') + '</select></div>');
      if (pr.engine === 'folia') {
        var pal = P.foliaPalettes();
        html.push('<div class="nt-field"><span>调色板</span><select data-k="p.palette"><option value="">（默认）</option>' + pal.map(function (o) { return '<option value="' + o.id + '"' + (pr.palette === o.id ? ' selected' : '') + '>' + escapeHtml(o.name) + '</option>'; }).join('') + '</select></div>');
      }
      if (pr.mode && pr.engine === 'folia') html.push('<div class="nt-field"><span>模式</span><b>' + escapeHtml(pr.mode) + '</b></div>');
      html.push('<div class="nt-field"><span>效果</span><span class="nt-note" style="flex:1;color:var(--jz-tx2);font-size:11px">' + escapeHtml(presetDesc(c)) + '</span></div>');
    }
    if (c.kind === 'audio') {
      html.push('<div class="nt-section-title">音频</div>');
      html.push('<div class="nt-field"><span>源内起点</span><input type="number" step="0.01" data-k="sourceStart" value="' + (c.sourceStart || 0).toFixed(3) + '"></div>');
      html.push('<div class="nt-field"><span>增益</span><input type="range" min="0" max="2" step="0.01" data-k="gain" value="' + (c.gain == null ? 1 : c.gain) + '"><span class="nt-val">' + Math.round((c.gain == null ? 1 : c.gain) * 100) + '%</span></div>');
      html.push('<div class="nt-field"><span>淡入(s)</span><input type="number" step="0.05" min="0" data-k="fadeIn" value="' + (c.fadeIn || 0) + '"></div>');
      html.push('<div class="nt-field"><span>淡出(s)</span><input type="number" step="0.05" min="0" data-k="fadeOut" value="' + (c.fadeOut || 0) + '"></div>');
      html.push('<div class="nt-lockrow"><label><input type="checkbox" data-lock="muted"' + (c.muted ? ' checked' : '') + '>静音片段</label></div>');
    }
    html.push('<div class="nt-section-title">重抽</div>');
    if (c.kind === 'lyric' || c.kind === 'preset' || c.kind === 'overlay' || c.kind === 'effect') {
      html.push('<div class="nt-field"><span>种子</span><input type="number" data-k="seed" value="' + c.seed + '"></div>');
      html.push('<div class="nt-lockrow">' +
        ['style:锁定外观', 'seed:锁定种子', 'layout:锁定布局', 'preset:锁定预设'].map(function (x) { var kv = x.split(':'); var on = !!(c.lockedItems && c.lockedItems[kv[0]]); return '<label><input type="checkbox" data-lockitem="' + kv[0] + '"' + (on ? ' checked' : '') + '>' + kv[1] + '</label>'; }).join('') + '</div>');
    } else {
      html.push('<div class="nt-muted" style="color:var(--jz-tx3);font-size:11px">音频片段不参与外观重抽。</div>');
    }
    html.push('<div class="nt-insp-btns"><button class="accent" data-act="reroll">🎲 只重抽此片段</button><button data-act="split">✂ 分割</button></div>');
    if (c.kind === 'lyric' || c.kind === 'preset' || c.kind === 'overlay' || c.kind === 'effect') {
      html.push('<div class="nt-insp-btns"><button data-act="openMotion" style="border-color:#8b7bf0;color:#c5bcff;font-weight:600">🎬 动画面板（可视化修改镜头）</button></div>');
      html.push('<div class="nt-insp-btns"><button data-act="cutTime" style="border-color:rgba(245,210,122,.55);color:#f5d27a;font-weight:600;background:rgba(245,210,122,.08)">⏱ 更改时间（可视化持续时长）</button></div>');
    }
    html.push('<div class="nt-insp-btns"><button data-act="dup">⧉ 复制</button><button data-act="lock">' + (c.locked ? '🔓 解锁' : '🔒 锁定') + '</button><button class="danger" data-act="del">🗑 删除</button></div>');
    body.innerHTML = html.join('');
  }
  function onInspInput(e) {
    var el = e.target; var d = getDoc(); if (!d) return;
    var ids = selIds(); if (!ids.length) return;
    var c = firstSelClip(); if (!c) return;
    if (el.dataset.lockitem) {
      var key = el.dataset.lockitem;
      edit(function (d2) {
        var cur = d2;
        (ids.length > 1 ? ids : [c.id]).forEach(function (id) {
          var cc = NT.clip(cur, id); if (!cc) return;
          var li = Object.assign({}, cc.lockedItems || {}); li[key] = !!el.checked;
          cur = NT.updateClip(cur, id, { lockedItems: li });
        });
        return cur;
      });
      return;
    }
    if (el.dataset.lock === 'muted') { edit(function (d2) { return NT.updateClip(d2, c.id, { muted: !!el.checked }); }); return; }
    var k = el.dataset.k; if (!k) return;
    if (e.type === 'input' && (k === 'gain' || k === 'text' || k === 'name')) { /* 即时 */ } else if (e.type !== 'change' && el.tagName === 'SELECT') { /* noop */ }
    if (e.type === 'change' && el.type !== 'checkbox' && k === 'text') { /* change 处理 */ }
    if (e.type === 'input' && el.tagName === 'SELECT') return;
    if (e.type === 'input' && k !== 'text' && el.type === 'number') return; // 数字在 change 提交
    if (e.type === 'input' && k === 'gain') { /* fallthrough 即时 */ }
    else if (e.type === 'input') { /* name/text 即时仅更新预览，提交在 change */ return; }
    commitInspField(k, el, c, ids);
  }
  function commitInspField(k, el, c, ids) {
    var raw = el.value; var num = parseFloat(raw);
    if (k.startsWith('p.')) {
      var key = k.slice(2);
      edit(function (d) {
        var p = Object.assign({}, c.preset || {}); p[key] = raw || (key === 'engine' ? 'native' : null);
        if (key === 'engine') { p.id = ''; p.palette = null; }
        return NT.updateClip(d, c.id, { preset: p });
      });
      return;
    }
    if (k === 'start') { if (!isFinite(num)) return; edit(function (d) { return NT.moveClip(d, c.id, 'set', num); }); return; }
    if (k === 'end') { if (!isFinite(num)) return; edit(function (d) { return NT.trimClip(d, c.id, 'end', num); }); return; }
    if (k === 'duration') { if (!isFinite(num)) return; edit(function (d) { return NT.setDuration(d, c.id, num); }); return; }
    if (k === 'sourceStart') { if (!isFinite(num) || num < 0) return; edit(function (d) { return NT.updateClip(d, c.id, { sourceStart: num }); }); return; }
    if (k === 'gain') { if (!isFinite(num)) return; edit(function (d) { return NT.updateClip(d, c.id, { gain: Math.max(0, Math.min(2, num)) }); }); return; }
    if (k === 'fadeIn' || k === 'fadeOut') { if (!isFinite(num) || num < 0) return; edit(function (d) { return NT.updateClip(d, c.id, { [k]: num }); }); return; }
    if (k === 'seed') { if (!isFinite(num)) return; edit(function (d) { return NT.updateClip(d, c.id, { seed: (num | 0) >>> 0 }); }); return; }
    if (k === 'name') { edit(function (d) { return NT.updateClip(d, c.id, { name: raw }); }); return; }
    if (k === 'text') {
      edit(function (d) { return NT.updateClip(d, c.id, { text: raw }); });
      renderClips();
      return;
    }
  }
  function onInspClick(e) {
    var cutTBtn = e.target.closest && e.target.closest('[data-act="cutTime"]');
    if (cutTBtn) { e.preventDefault(); e.stopPropagation(); var sc0 = firstSelClip(); if (sc0) openVisualTiming(sc0.id); return; }
    var b = e.target.closest('button[data-act]'); if (!b) return;
    var act = b.dataset.act;
    if (act === 'reroll') cmdReroll();
    else if (act === 'openMotion') {
      var cc = firstSelClip();
      if (cc && global.NTMotionPanel) { if (cc.kind === 'lyric') global.NTMotionPanel.openLyric(cc.id); else global.NTMotionPanel.openPreset(cc.id); }
    }
    else if (act === 'motion') { var cc = firstSelClip(); if (cc && global.NTMotionPanel) { if (cc.kind === 'lyric') global.NTMotionPanel.openLyric(cc.id); else global.NTMotionPanel.openPreset(cc.id); } }
    else if (act === 'split') cmdSplit();
    else if (act === 'dup') cmdDuplicate();
    else if (act === 'del') cmdDelete();
    else if (act === 'lock') { var c = firstSelClip(); if (c) edit(function (d) { return NT.updateClip(d, c.id, { locked: !c.locked }); }); }
  }
  function updateEditButtons() {
    var u = $('ntUndo'), r = $('ntRedo'); if (u) u.disabled = ui.undo.length === 0; if (r) r.disabled = ui.redo.length === 0;
  }

  /* ------------------------------------------------------------------ 大小、显示、整体渲染 */
  function renderAll() {
    if (!$('ntDock')) build();
    if (!ui.built || !$('ntDock')) return;
    ensureStructure(); renderClips(); renderRuler(); updatePlayheads(); updateTimeLabel(); renderInspector(); syncZoomSlider(); updateEditButtons();
  }
  function startResize(e) {
    var dock = $('ntDock');
    if (!dock || doc.documentElement.classList.contains('nt-pv-expanded')) return;
    var startY = e.clientY; var startH = dock.getBoundingClientRect().height;
    var topBar = doc.querySelector('.bar'), topLimit = Math.round((topBar ? topBar.getBoundingClientRect().bottom : 56) + 8);
    var stH = parseInt(getComputedStyle(doc.documentElement).getPropertyValue('--jz-status-h'), 10) || 22;
    var maxH = Math.max(160, Math.min(Math.round(global.innerHeight * 0.72), global.innerHeight - stH - topLimit));
    var raf = 0;
    function move(ev) {
      var h = Math.round(Math.max(160, Math.min(maxH, startH + (startY - ev.clientY))));
      dock.style.setProperty('--nt-h', h + 'px'); dock.style.height = h + 'px';
      syncDockOffset();
      if (!raf) raf = requestAnimationFrame(function () { raf = 0; renderRuler(); renderClips(); });
    }
    function up() {
      global.removeEventListener('pointermove', move); global.removeEventListener('pointerup', up); global.removeEventListener('pointercancel', up);
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      renderRuler(); renderClips(); dispatchResize();
    }
    global.addEventListener('pointermove', move); global.addEventListener('pointerup', up); global.addEventListener('pointercancel', up);
    e.preventDefault();
  }
  function syncDockOffset() {
    var dock = $('ntDock'); if (!dock) return;
    if (!doc.documentElement.classList.contains('nt-dock-on') || doc.documentElement.classList.contains('nt-pv-expanded') || dock.hidden || dock.classList.contains('nt-floated-out')) {
      doc.documentElement.style.setProperty('--nt-dock-h', '0px');
      return;
    }
    var h = dock.offsetHeight || dock.getBoundingClientRect().height;
    doc.documentElement.style.setProperty('--nt-dock-h', h + 'px');
  }
  function showDock() {
    var dock = $('ntDock'); if (!dock) return;
    dock.hidden = false; ui.visible = true;
    doc.documentElement.classList.add('nt-dock-on');
    var rb = $('ntReopen'); if (rb) rb.hidden = true;
    syncDockOffset(); renderAll();
    dispatchResize();
  }
  function hideDock() {
    var dock = $('ntDock'); if (!dock) return;
    dock.hidden = true; ui.visible = false;
    doc.documentElement.classList.remove('nt-dock-on');
    doc.documentElement.style.setProperty('--nt-dock-h', '0px');
    var rb = $('ntReopen'); if (rb) rb.hidden = false;
    dispatchResize();
  }
  function dispatchResize() { try { global.dispatchEvent(new Event('resize')); } catch (e) {} }
  function toggleDock() { if (ui.visible) hideDock(); else showDock(); }

  function boot() {
    if (!doc.body) { setTimeout(boot, 50); return; }
    if (!A() || !A().state || !A().state.project) { setTimeout(boot, 100); return; }
    build(); bindExisting();
    // 默认显示
    showDock();
    // 隐藏旧时间轴入口
    var oldBtn = $('btnTimelinePanel'); if (oldBtn) { oldBtn.classList.add('nt-hidden-old'); }
    if (global.JZ_TIMELINE) {
      global.JZ_TIMELINE.toggle = toggleDock; global.JZ_TIMELINE.show = showDock; global.JZ_TIMELINE.hide = hideDock;
    }
    global.addEventListener('resize', function () { syncDockOffset(); renderRuler(); renderClips(); });
    // 2.x 主题切换：画布色取自 window.JZ_THEME，需重绘标尺与波形
    global.addEventListener('jz:theme', function () {
      renderRuler();
      renderClips();
    });
    // 若已有 plan，立即渲染
    if (A().state.plan) renderAll();
    global.NTUI = { ui: ui, renderAll: renderAll, openVisualTiming: openVisualTiming, show: showDock, hide: hideDock, toggle: toggleDock, undo: undo, redo: redo,
      getDoc: getDoc, stats: function () { return { tracks: getDoc().tracks.length, clips: getDoc().clips.length, sel: Object.keys(ui.sel).length }; },
      afterDraw: function () { updatePlayheads(); updateTimeLabel(); } };
    // 若 legacy 的 draw() 在修改时间轴后等待一帧：提供 afterDraw 钩子（重绘播放头/时间）
    try {
      var A0 = A();
      if (A0 && A0.view && typeof A0.view.onTime === 'function') {
        var t0 = A0.view.onTime;
        A0.view.onTime = function () { t0.apply(this, arguments); updatePlayheads(); };
      }
    } catch (e) {}
    // PiP 集成：把 onKeyDown / renderAll 暴露给浮动窗口
    if (global.NT_PIP) {
      global.NTUI.bindPipKeys = function (pipWin) {
        try {
          pipWin.addEventListener('keydown', function (e) {
            onKeyDown(e);
          }, true);
          pipWin.addEventListener('keyup', function (e) {
            if (e.code === 'Space') { e.preventDefault(); }
          }, true);
        } catch (err) {}
      };
      global.NTUI.onDockRestored = function () {
        showDock();
        // 还原时重新绑定（PiP 内事件随窗口销毁，主窗口监听仍在）
        renderAll();
      };
    }
    setupLegacyLinesToggle();
  }
  function setupLegacyLinesToggle() {
    var linesBox = $('lineList');
    if (!linesBox) return;
    var host = linesBox.closest('.sec') || linesBox.parentElement;
    if (!host) return;
    host.setAttribute('data-nt-legacy', '1');
    var head = host.querySelector('.sec-h');
    var btn = $('btnNtLegacyLines');
    if (!btn) {
      host.classList.add('nt-legacy-collapsed');
      btn = doc.createElement('button');
      btn.type = 'button'; btn.id = 'btnNtLegacyLines'; btn.className = 'ghost small'; btn.textContent = '显示旧版行列表';
      btn.title = '显示 / 隐藏旧版行与镜头列表（与下方时间轴歌词实时同步）';
      btn.addEventListener('click', function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        var collapsing = !host.classList.contains('nt-legacy-collapsed');
        host.classList.toggle('nt-legacy-collapsed', collapsing);
        host.classList.remove('fold');
        btn.textContent = collapsing ? '显示旧版行列表' : '隐藏旧版行列表';
        btn.setAttribute('aria-expanded', String(!collapsing));
        if (!collapsing) {
          // 确保 S.plan.lines 最新并立即渲染
          try { var A0 = A(); if (A0 && A0.state && A0.actions && A0.actions.replan && (!A0.state.plan || !A0.state.plan.lines || A0.state.plan.lines.length !== NT.lyricClipsOf(getDoc()).length)) A0.actions.replan(); } catch (e) {}
          try {
            var h2 = head && head.querySelector('h2'); if (h2) { var ev1 = new MouseEvent('dblclick', { bubbles: true }); }
          } catch (e) {}
          // legacy-ui 的 renderLines 在 UI 局部闭包内：通过 onSelection / afterPlan 或临时触发一次 plan 刷新来重绘
          try { global.dispatchEvent(new CustomEvent('nt:legacy-lines-open')); } catch (e) {}
          try {
            var secStyle = global.getComputedStyle ? global.getComputedStyle(linesBox) : null;
            if (linesBox && (linesBox.children.length === 0 || (secStyle && secStyle.display === 'none'))) {
              if (A() && A().view && typeof A().view.onPlan === 'function' && A().state && A().state.plan) A().view.onPlan(A().state.plan);
            }
          } catch (e) {}
          setTimeout(function () {
            if (!host.classList.contains('nt-legacy-collapsed')) {
              host.style.flexShrink = '0';
              try { linesBox.scrollIntoView({ block: 'nearest', behavior: 'auto' }); } catch (e) {}
            }
          }, 40);
        }
      });
      if (head) {
        var btns = head.querySelector('.sec-btns');
        if (btns) btns.appendChild(btn);
        else { btn.style.marginLeft = 'auto'; head.appendChild(btn); }
      } else host.insertBefore(btn, host.firstChild);
    } else if (head && btn.parentElement !== head && !btn.parentElement.closest('.sec-btns')) {
      head.appendChild(btn);
    }
  }
  // 暴露给外部同步检查器：当歌词增删导致行数不一致时也能立即重建
  global.NT_LEGACY_TOGGLE = { refresh: function () { setupLegacyLinesToggle(); } };
  // 动画面板内点「改歌词文本」→ 打开歌词文本编辑弹窗（主窗口 / 浮窗通用）
  global.addEventListener('nt:edit-lyric-text', function (e) {
    var id = e && e.detail && e.detail.clipId, d = getDoc();
    var c = id && d ? NT.clip(d, id) : null;
    if (c) openLyricTextEditor(c);
  });
  // 检查器底部新增「🎬 打开动画面板」按钮，便于只点单选时发现可视化入口
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
