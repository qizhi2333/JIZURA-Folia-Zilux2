/* ============================================================================
 * core/nt/cut-timing-editor.js — 镜头/片段可视化时间编辑组件
 *
 * 支持两种目标：
 *  A. 歌词行（clip.kind === 'lyric'）：编辑行内多个镜头的切分点（相对行首偏移）与整句时长。
 *     存储同步：project.overrides[lineIdx].cutTime 与片段 lockedItems.cutTime，
 *     行总时长写入片段 end/sourceDuration 与 project.timing.lineDurations。
 *  B. 非歌词片段块（preset / overlay / effect / audio）：直接调整该块 start / end（持续时长）。
 * ========================================================================== */
(function (global) {
  'use strict';
  var doc = global.document;

  function app() { return global.JIZURA_APP || null; }
  function NT() { return global.NT || null; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function round3(v) { return Math.round(v * 1000) / 1000; }
  function fmt(s) {
    s = Math.max(0, +s || 0);
    var m = Math.floor(s / 60), sec = s - m * 60;
    return (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec.toFixed(2);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    try { var a = app(); if (a && a.view && a.view.onToast) { a.view.onToast(msg); return; } } catch (e) {}
  }
  var PALETTE = ['#7c6cf2', '#3ea88b', '#d48a3e', '#4d95d6', '#c95d88', '#6bb04f', '#5a7de8', '#b88348', '#9b6dd6', '#3fae9e'];

  function lineIndexForClip(a, clip) {
    var lines = (a && a.state && a.state.plan && a.state.plan.lines) || [];
    if (!lines.length || !clip) return 0;
    for (var i = 0; i < lines.length; i++) if (lines[i].clipId === clip.id) return i;
    var best = 0, bestD = Infinity;
    for (var j = 0; j < lines.length; j++) {
      var d = Math.abs(lines[j].start - clip.start);
      if (lines[j].text && clip.text && lines[j].text === clip.text) d *= 0.25;
      if (d < bestD) { bestD = d; best = j; }
    }
    return best;
  }

  /** 本句在时间轴上的最大可用结束时刻：不超过下一句歌词片段的起点（留出 0.08s 间隙），无下一句则不超过文档总时长 */
  function maxAllowedEndForClip(a, N, clip) {
    var lcs = N.lyricClipsOf(a.state.timeline).filter(function (c) { return c.start > clip.start + 0.2; });
    var nextStart = lcs.length ? lcs[0].start : (a.state.timeline.duration || (clip.start + 120));
    return Math.max(clip.start + 0.4, nextStart - 0.08);
  }

  function computeCutsForClip(clipId) {
    var a = app(), N = NT();
    if (!a || !a.state) return null;
    var d = a.state.timeline;
    var clip = (d && N && clipId) ? N.clip(d, clipId) : null;
    if (!clip) return null;
    var clipDur = Math.max(0.3, clip.end - clip.start);
    // 去掉超出本句时长范围的镜头（防御外部数据重叠），按顺序清洗切点
    if (clip.kind !== 'lyric') {
      return { kind: clip.kind, clip: clip, dur: clipDur, starts: [0], cuts: [{ k: 0, start: 0, end: clipDur, dur: clipDur, text: clip.name || clip.label || '片段块' }] };
    }
    var lineIdx = lineIndexForClip(a, clip);
    var plan = a.state.plan;
    var localCuts = [];
    var secs = plan && plan.timeline && plan.timeline.sections;
    if (Array.isArray(secs)) {
      for (var s = 0; s < secs.length; s++) {
        if (secs[s].id === clip.id && secs[s].local && Array.isArray(secs[s].local.cuts)) {
          localCuts = secs[s].local.cuts.map(function (c) { return { start: c.start, end: c.end, text: c.utext || c.text || '' }; });
          break;
        }
      }
    }
    if (!localCuts.length) {
      var rawCuts = ((plan && plan.cuts) || []).filter(function (c) { return c.line === lineIdx; });
      localCuts = rawCuts.map(function (c) {
        var st = clamp(c.start - clip.start, 0, clipDur), en = clamp(c.end - clip.start, st + 0.05, clipDur);
        return { start: st, end: en, text: c.utext || c.text || '' };
      });
    }
    if (!localCuts.length) localCuts = [{ start: 0, end: clipDur, text: clip.text || '' }];
    localCuts = localCuts.filter(function (c) { return c.start < clipDur - 0.05; });
    if (!localCuts.length) localCuts = [{ start: 0, end: clipDur, text: clip.text || '' }];
    localCuts.sort(function (x, y) { return x.start - y.start; });
    localCuts[0].start = 0;
    for (var m = 1; m < localCuts.length; m++) {
      if (localCuts[m].start < localCuts[m - 1].start + 0.22) localCuts[m].start = round3(Math.min(clipDur - 0.1, localCuts[m - 1].start + 0.22));
    }
    var cuts = localCuts.map(function (c, k) {
      var en = (k + 1 < localCuts.length) ? Math.max(c.start + 0.22, localCuts[k + 1].start) : clipDur;
      return { k: k, start: round3(c.start), end: round3(en), dur: round3(Math.max(0.05, en - c.start)), text: c.text };
    });
    // 若片段上已存有用户指定的 cutTime（含浮动窗口刚修改、主窗口尚未推送新快照的瞬间），立即按 cutTime 呈现切点，避免界面闪烁回弹
    var ownCt = (clip.lockedItems && clip.lockedItems.cutTime) || null;
    if (ownCt && Object.keys(ownCt).length) {
      var ks = [0];
      Object.keys(ownCt).map(Number).sort(function (x, y) { return x - y; }).forEach(function (idx) {
        if (idx >= 1 && idx <= cuts.length - 1) { var vv = +ownCt[idx]; if (isFinite(vv)) ks[idx] = clamp(vv, ks[idx - 1] + 0.22, clipDur - 0.22); }
      });
      if (ks.length === cuts.length && ks.every(function (v, idx) { return idx === 0 || (isFinite(v) && v > ks[idx - 1]); })) {
        cuts = cuts.map(function (c, i) {
          var en = (i + 1 < ks.length) ? ks[i + 1] : clipDur;
          return { k: i, start: round3(ks[i]), end: round3(en), dur: round3(Math.max(0.05, en - ks[i])), text: c.text };
        });
      }
    }
    return { kind: 'lyric', clip: clip, lineIdx: lineIdx, dur: clipDur, cuts: cuts, starts: cuts.map(function (c) { return c.start; }) };
  }

  function applyLyricTiming(clipId, offsets, newTotalDur, opts) {
    opts = opts || {};
    var a = app(), N = NT();
    if (!a || !N || !a.state.timeline || !a.actions.ntSetDoc) return false;
    var d = a.state.timeline, clip = N.clip(d, clipId);
    if (!clip || clip.kind !== 'lyric') return false;
    var maxEnd = maxAllowedEndForClip(a, N, clip);
    var maxTotal = Math.max(0.4, maxEnd - clip.start);
    // 本句目标总时长：默认保持当前片段长度不变，只有显式指定 newTotalDur 时才改变（且不超过下一句起点）
    var total = newTotalDur != null ? clamp(newTotalDur, 0.4, maxTotal) : Math.max(0.3, clip.end - clip.start);
    var n = Math.max(1, (offsets || []).length);
    // 切点分配：保前面镜头的用户指定值，剩余空间不足时把后面镜头压到最小 0.22s，绝不反向回弹当前修改的镜头
    var minGap = 0.22, pts = [];
    for (var i = 1; i < n; i++) {
      var prev = pts.length ? pts[pts.length - 1] : 0;
      var want = (offsets[i] != null && isFinite(+offsets[i])) ? Number(offsets[i]) : (total * i / n);
      var hiRoom = total - minGap * (n - i);
      var v = clamp(want, prev + minGap, Math.max(prev + minGap, hiRoom));
      pts.push(round3(v));
    }
    var ct = {};
    pts.forEach(function (v, idx) { ct[idx + 1] = v; });
    var ctOrUndef = Object.keys(ct).length ? ct : undefined;

    var next = d, curC = N.clip(d, clipId);
    if (curC) {
      var li = Object.assign({}, curC.lockedItems || {});
      if (ctOrUndef) li.cutTime = JSON.parse(JSON.stringify(ctOrUndef)); else delete li.cutTime;
      // 切点唯一主数据源存放在片段 lockedItems.cutTime（随 doc 在主窗口、浮动窗口、工程文件间同步）
      next = N.updateClip(next, clipId, { lockedItems: li, sourceDuration: round3(total) });
      if (newTotalDur != null) {
        next = N.updateClip(next, clipId, { end: round3(curC.start + total), sourceDuration: round3(total) });
      }
    }
    // 主窗口若同时存在 project.overrides，同步写入一份供旧版行列表输入框回显；浮动窗口 shim 无此项也照常工作
    if (a.state.project && a.state.timeline === d) {
      try {
        var lineIdx = lineIndexForClip(a, clip);
        a.state.project.overrides = a.state.project.overrides || {};
        var ov = Object.assign({}, a.state.project.overrides[lineIdx] || {});
        if (ctOrUndef) ov.cutTime = ctOrUndef; else delete ov.cutTime;
        a.state.project.overrides[lineIdx] = ov;
      } catch (e) {}
    }
    if (a.state) a.state.need = true;
    if (opts.preview) {
      // 拖动中轻量预览：不重建时间轴片段 DOM、不重建左侧行列表、不做磁盘自动保存
      a.actions.ntSetDoc(next, { autosave: false, preview: true });
      return true;
    }
    a.actions.ntSetDoc(next, { autosave: true });
    if (!opts.silentUi) {
      try { if (global.NTUI && global.NTUI.renderAll) global.NTUI.renderAll(); } catch (e) {}
      try { if (global.__jzRenderLegacyLines) global.__jzRenderLegacyLines(); } catch (e) {}
    }
    return true;
  }

  function resetLyricTiming(clipId) {
    var a = app(), N = NT();
    if (!a || !N) return;
    var d = a.state.timeline, clip = N.clip(d, clipId);
    if (!clip) return;
    var li = Object.assign({}, clip.lockedItems || {});
    delete li.cutTime;
    var next = N.updateClip(d, clipId, { lockedItems: li });
    a.actions.ntSetDoc(next, { autosave: true });
    try { if (global.NTUI && global.NTUI.renderAll) global.NTUI.renderAll(); } catch (e) {}
    try { if (global.__jzRenderLegacyLines) global.__jzRenderLegacyLines(); } catch (e) {}
    toast('已恢复本句镜头自动切分');
  }

  function applyBlockTiming(clipId, startSec, endSec) {
    var a = app(), N = NT();
    if (!a || !N) return false;
    var d = a.state.timeline, c = N.clip(d, clipId);
    if (!c) return false;
    var ns = Math.max(0, round3(startSec)), ne = Math.max(ns + 0.1, round3(endSec));
    var patch = { start: ns, end: ne };
    if (c.kind === 'lyric') patch.sourceDuration = round3(ne - ns);
    var next = N.updateClip(d, clipId, patch);
    a.actions.ntSetDoc(next, { autosave: false, preview: true });
    return true;
  }

  function ensureCss() {
    if (!doc || doc.getElementById('jzCtCss')) return;
    var st = doc.createElement('style'); st.id = 'jzCtCss';
    st.textContent = [
      '.jz-ct-wrap { padding: 12px 14px; color: #e6e3dc; font-size: 12px; user-select: none; }',
      '.jz-ct-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }',
      '.jz-ct-summary { color: #a9adbb; font-size: 11.5px; }',
      '.jz-ct-track-box { position: relative; margin: 14px 0 10px; padding: 24px 0 26px; background: #161922; border: 1px solid rgba(255,255,255,.1); border-radius: 10px; }',
      '.jz-ct-ruler { position: absolute; left: 14px; right: 14px; top: 4px; height: 16px; font: 10px ui-monospace, Consolas, monospace; color: #7f8597; }',
      '.jz-ct-ruler span { position: absolute; transform: translateX(-50%); }',
      '.jz-ct-track { position: relative; margin: 0 14px; height: 46px; border-radius: 7px; overflow: visible; display: flex; gap: 2px; }',
      '.jz-ct-seg { position: relative; min-width: 4px; border-radius: 6px; cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; border: 2px solid transparent; box-sizing: border-box; color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,.55); }',
      '.jz-ct-seg.on { border-color: #fff; box-shadow: 0 0 0 2px rgba(139,123,240,.65); z-index: 2; }',
      '.jz-ct-seg b { font-size: 11px; font-weight: 700; pointer-events: none; }',
      '.jz-ct-seg span { font-size: 10px; opacity: .92; font-family: ui-monospace, Consolas, monospace; pointer-events: none; }',
      '.jz-ct-handle { position: absolute; top: -8px; bottom: -8px; width: 12px; margin-left: -6px; cursor: ew-resize; z-index: 5; display: flex; align-items: center; justify-content: center; }',
      '.jz-ct-handle::after { content: ""; width: 4px; height: 100%; border-radius: 3px; background: #f5d27a; box-shadow: 0 0 8px rgba(0,0,0,.8); }',
      '.jz-ct-handle:hover::after { background: #fff; }',
      '.jz-ct-ticks { display: flex; justify-content: space-between; margin: 6px 14px 0; font: 10.5px ui-monospace, Consolas, monospace; color: #8d93a6; }',
      '.jz-ct-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 6px; margin: 10px 0; }',
      '.jz-ct-ccard { border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.03); border-radius: 7px; padding: 6px 8px; cursor: pointer; color: inherit; text-align: left; }',
      '.jz-ct-ccard.on { border-color: #8b7bf0; background: rgba(139,123,240,.16); }',
      '.jz-ct-ccard .k { font-size: 10.5px; color: #a9adbb; display: flex; align-items: center; gap: 4px; }',
      '.jz-ct-ccard .v { font: 12px ui-monospace, Consolas, monospace; color: #f5d27a; margin-top: 2px; }',
      '.jz-ct-fields { background: rgba(255,255,255,.035); border: 1px solid rgba(255,255,255,.1); border-radius: 9px; padding: 10px 12px; margin-top: 8px; }',
      '.jz-ct-row { display: grid; grid-template-columns: 108px 1fr auto; align-items: center; gap: 10px; margin: 7px 0; }',
      '.jz-ct-row label { color: #c5c9d6; font-size: 12px; }',
      '.jz-ct-num { width: 92px; background: #12141b; color: #f2efe8; border: 1px solid rgba(255,255,255,.2); border-radius: 6px; padding: 5px 7px; font: 12.5px ui-monospace, Consolas, monospace; }',
      '.jz-ct-num:focus { border-color: #8b7bf0; outline: none; }',
      '.jz-ct-row input[type=range] { width: 100%; accent-color: #8b7bf0; cursor: pointer; }',
      '.jz-ct-btn { border: 1px solid rgba(255,255,255,.16); background: rgba(255,255,255,.06); color: #e6e3dc; border-radius: 6px; padding: 5px 11px; font-size: 12px; cursor: pointer; }',
      '.jz-ct-btn:hover { background: rgba(255,255,255,.12); }',
      '.jz-ct-btn.primary { background: #8b7bf0; border-color: transparent; color: #fff; font-weight: 600; }',
      '.jz-ct-btn-group { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 10px; }',
      '.jz-ct-hint { font-size: 11px; color: #8d93a6; line-height: 1.55; margin-top: 8px; }',
      '.jz-ct-modal-mask { position: fixed; inset: 0; z-index: 9800; background: rgba(6,8,14,.58); display: flex; align-items: center; justify-content: center; }',
      '.jz-ct-modal { width: min(620px, 94vw); max-height: 88vh; overflow-y: auto; background: #1e222c; border: 1px solid rgba(139,123,240,.45); border-radius: 14px; box-shadow: 0 24px 70px rgba(0,0,0,.65); }',
      '.jz-ct-modal-head { display: flex; align-items: center; justify-content: space-between; padding: 13px 16px; border-bottom: 1px solid rgba(255,255,255,.1); }',
      '.jz-ct-modal-head b { font-size: 14px; }'
    ].join('\n');
    doc.head.appendChild(st);
  }

  function mountInline(container, opts) {
    opts = opts || {};
    ensureCss();
    var state = { clipId: opts.clipId, selK: opts.selK || 0 };
    // 拖动期间暂存的可视化预览数据（色块宽度/把手位置从草稿直接算，不等重编译结果）
    var draftView = null, previewRaf = 0;
    function queuePreviewTask(fn) {
      if (previewRaf) return;
      previewRaf = (global.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); })(function () {
        previewRaf = 0; fn();
      });
    }
    function applyDraftVisual(starts, total) {
      draftView = { starts: starts.slice(), total: total };
      var segs = container.querySelectorAll('[data-ct-seg]');
      for (var i = 0; i < segs.length && i < starts.length; i++) {
        var en = i + 1 < starts.length ? starts[i + 1] : total;
        var dur = Math.max(0.05, en - starts[i]);
        segs[i].style.width = Math.max(0.5, dur / Math.max(0.3, total) * 100).toFixed(3) + '%';
        var sp = segs[i].querySelector('span'); if (sp) sp.textContent = dur.toFixed(2) + 's';
        var card = container.querySelector('[data-ct-card-dur="' + i + '"]'); if (card) card.textContent = dur.toFixed(2) + 's';
      }
      container.querySelectorAll('[data-ct-handle]').forEach(function (he) {
        var hi = +he.getAttribute('data-ct-handle');
        if (starts[hi] != null) he.style.left = 'calc(14px + (100% - 28px) * ' + (starts[hi] / Math.max(0.3, total)) + ')';
      });
      var tl = container.querySelector('[data-ct-total-label]'); if (tl) tl.textContent = total.toFixed(2) + 's';
    }

    function render() {
      var it = computeCutsForClip(state.clipId);
      if (!it) { container.innerHTML = '<div style="padding:20px;color:#8d93a6">未找到对应片段，可能已被删除。</div>'; return; }
      if (state.selK >= it.cuts.length) state.selK = Math.max(0, it.cuts.length - 1);
      var isLyric = it.kind === 'lyric';
      var total = (draftView && draftView.total) || it.dur;
      var html = [];
      html.push('<div class="jz-ct-wrap" data-clip-id="' + esc(it.clip.id) + '">');
      html.push('<div class="jz-ct-top"><div><b style="font-size:13px">' + (isLyric ? '本句镜头持续时间可视化编辑' : '片段持续时间可视化编辑') + '</b>' +
        '<div class="jz-ct-summary" style="margin-top:3px">' + esc((it.clip.text || it.clip.name || '').slice(0, 24)) +
        ' · 总时长 <b style="color:#f5d27a" data-ct-total-label>' + total.toFixed(2) + 's</b> · 位置 ' + fmt(it.clip.start) + ' ~ ' + fmt(it.clip.start + total) + '</div></div>');
      if (isLyric) html.push('<button type="button" class="jz-ct-btn" data-ct="auto">↩ 恢复自动切分</button>');
      html.push('</div>');

      if (isLyric && it.cuts.length > 0) {
        html.push('<div class="jz-ct-track-box">');
        html.push('<div class="jz-ct-ruler">');
        for (var r = 0; r <= 4; r++) html.push('<span style="left:' + (r * 25) + '%">' + (total * r / 4).toFixed(1) + 's</span>');
        html.push('</div>');
        html.push('<div class="jz-ct-track">');
        for (var k = 0; k < it.cuts.length; k++) {
          var dur = it.cuts[k].dur, pct = Math.max(0.5, dur / total * 100);
          html.push('<div class="jz-ct-seg' + (state.selK === k ? ' on' : '') + '" data-ct-seg="' + k + '" style="width:' + pct.toFixed(3) + '%;background:' + PALETTE[k % PALETTE.length] + '" title="镜头 #' + (k + 1) + '：持续 ' + dur.toFixed(2) + 's（点击选中，拖动右侧黄色把手调整切点）">' +
            '<b>#' + (k + 1) + '</b><span>' + dur.toFixed(2) + 's</span></div>');
        }
        html.push('</div>');
        for (var h = 1; h < it.starts.length; h++) {
          html.push('<div class="jz-ct-handle" data-ct-handle="' + h + '" style="left:calc(14px + (100% - 28px) * ' + (it.starts[h] / total) + ')" title="拖动调整镜头 #' + h + ' 与 #' + (h + 1) + ' 的分界"></div>');
        }
        html.push('<div class="jz-ct-ticks"><span>0.00s（行首 ' + fmt(it.clip.start) + '）</span><span>结束 ' + total.toFixed(2) + 's</span></div>');
        html.push('</div>');

        html.push('<div class="jz-ct-cards">');
        for (var c = 0; c < it.cuts.length; c++) {
          html.push('<button type="button" class="jz-ct-ccard' + (state.selK === c ? ' on' : '') + '" data-ct-pick="' + c + '">' +
            '<div class="k"><i style="width:8px;height:8px;border-radius:50%;display:inline-block;background:' + PALETTE[c % PALETTE.length] + '"></i>镜头 #' + (c + 1) + '</div>' +
            '<div class="v" data-ct-card-dur="' + c + '">' + it.cuts[c].dur.toFixed(2) + 's</div></button>');
        }
        html.push('</div>');

        var ks = it.starts[state.selK], ke = state.selK + 1 < it.starts.length ? it.starts[state.selK + 1] : total;
        var kDur = Math.max(0.22, ke - ks);
        var minKStart = state.selK * 0.22, maxKStart = state.selK < it.starts.length - 1 ? it.starts[state.selK + 1] - 0.22 : total - 0.22;
        var maxKDur = state.selK < it.starts.length - 1 ? (ke - ks) : (total - ks);
        html.push('<div class="jz-ct-fields">');
        html.push('<div style="font-weight:600;margin-bottom:4px">当前选中：镜头 #' + (state.selK + 1) + ' <span style="font-weight:400;color:#8d93a6;font-size:11px">（绝对区间 ' + fmt(it.clip.start + ks) + ' — ' + fmt(it.clip.start + ke) + '）</span></div>');
        if (state.selK > 0) {
          html.push('<div class="jz-ct-row"><label>镜头开始（行内秒）</label>' +
            '<input type="range" min="' + minKStart.toFixed(2) + '" max="' + Math.max(minKStart, maxKStart).toFixed(2) + '" step="0.05" value="' + ks.toFixed(2) + '" data-ct-slider="start">' +
            '<input type="number" class="jz-ct-num" step="0.05" min="' + minKStart.toFixed(2) + '" max="' + Math.max(minKStart, maxKStart).toFixed(2) + '" value="' + ks.toFixed(2) + '" data-ct-num="start"></div>');
        }
        html.push('<div class="jz-ct-row"><label>持续时长（秒）</label>' +
          '<input type="range" min="0.2" max="' + Math.max(0.3, state.selK < it.starts.length - 1 ? maxKDur : (total - ks)) .toFixed(2) + '" step="0.05" value="' + kDur.toFixed(2) + '" data-ct-slider="dur">' +
          '<div style="display:flex;gap:5px;align-items:center"><input type="number" class="jz-ct-num" step="0.05" min="0.2" value="' + kDur.toFixed(2) + '" data-ct-num="dur">' +
          '<button type="button" class="jz-ct-btn" data-ct-step="-0.1" title="减少 0.1 秒">-0.1</button><button type="button" class="jz-ct-btn" data-ct-step="0.1" title="增加 0.1 秒">+0.1</button></div></div>');
        html.push('<div class="jz-ct-hint">' + (state.selK < it.starts.length - 1 ? '提示：调整此镜头的「持续时长」会顺延下一个镜头的开始位置（最小间隔 0.22 秒）。' : '当前是最后一个镜头：调整持续时长会直接拉长/缩短本句总时长。') + '</div>');
        html.push('</div>');

        html.push('<div class="jz-ct-fields">');
        html.push('<div class="jz-ct-row"><label>本句总持续（秒）</label>' +
          '<input type="range" min="0.5" max="' + Math.max(20, Math.round(total * 3)) + '" step="0.1" value="' + total.toFixed(2) + '" data-ct-slider="total">' +
          '<input type="number" class="jz-ct-num" step="0.1" min="0.4" value="' + total.toFixed(2) + '" data-ct-num="total"></div>');
        html.push('</div>');

        html.push('<div class="jz-ct-btn-group">' +
          '<button type="button" class="jz-ct-btn" data-ct="even">均分镜头时长</button>' +
          '<button type="button" class="jz-ct-btn primary" data-ct="done">' + (opts.inline ? '完成时间编辑' : '✓ 完成并关闭') + '</button></div>');
      } else {
        html.push('<div class="jz-ct-fields">');
        html.push('<div class="jz-ct-row"><label>时间轴开始（秒）</label>' +
          '<input type="range" min="0" max="' + Math.max(10, it.clip.end + 5).toFixed(1) + '" step="0.1" value="' + it.clip.start.toFixed(2) + '" data-ct-blk="start">' +
          '<input type="number" class="jz-ct-num" step="0.1" min="0" value="' + it.clip.start.toFixed(2) + '" data-ct-bnum="start"></div>');
        html.push('<div class="jz-ct-row"><label>持续时长（秒）</label>' +
          '<input type="range" min="0.2" max="120" step="0.1" value="' + total.toFixed(2) + '" data-ct-blk="dur">' +
          '<input type="number" class="jz-ct-num" step="0.1" min="0.2" value="' + total.toFixed(2) + '" data-ct-bnum="dur"></div>');
        html.push('<div class="jz-ct-btn-group"><button type="button" class="jz-ct-btn primary" data-ct="done">✓ 完成并关闭</button></div>');
        html.push('</div>');
      }
      html.push('</div>');
      container.innerHTML = html.join('');
      bind();
    }

    function computeBounds(kind, value) {
      var v = parseFloat(value); if (!isFinite(v)) return null;
      var it = computeCutsForClip(state.clipId); if (!it || it.kind !== 'lyric') return null;
      var starts = (draftView && draftView.starts ? draftView.starts : it.starts).slice(), total = (draftView && draftView.total) || it.dur;
      if (kind === 'total') {
        var ratio = v / Math.max(0.3, total); total = Math.max(0.4, v);
        for (var i = 1; i < starts.length; i++) starts[i] = Math.round(starts[i] * ratio * 100) / 100;
        return { starts: starts, total: total };
      }
      if (kind === 'start') {
        var lo = starts[state.selK - 1] + 0.22;
        var newStart = Math.max(lo, v);
        var shift = newStart - starts[state.selK];
        for (var k = state.selK; k < starts.length; k++) starts[k] = round3(starts[k] + shift);
        for (var j = 1; j < starts.length; j++) if (starts[j] < starts[j - 1] + 0.22) starts[j] = round3(starts[j - 1] + 0.22);
        return { starts: starts, total: Math.max(total, total + Math.max(0, shift)) };
      }
      // dur：计算当前持续值，草稿模式下也遵守本句总长与下一句边界
      var ks = starts[state.selK], durs = [];
      for (var q = 0; q < starts.length; q++) durs.push(q + 1 < starts.length ? starts[q + 1] - starts[q] : total - starts[q]);
      if (state.selK + 1 < starts.length) {
        starts[state.selK + 1] = round3(ks + clamp(v, 0.2, Math.max(0.2, total - ks - (starts.length - 1 - state.selK) * 0.22)));
        for (var j2 = state.selK + 2; j2 < starts.length; j2++) starts[j2] = round3(starts[j2 - 1] + Math.max(0.22, durs[j2 - 1]));
        return { starts: starts, total: total };
      }
      return { starts: starts, total: Math.max(0.4, ks + Math.max(0.2, v)), isLast: true };
    }

    function commitField(kind, value, rerender) {
      // 基于当前真实已编译片段的 starts/total 做正式提交（draftView 的累计位移一次性写入）
      var savedDraft = draftView; draftView = null;
      var base = computeFieldBase(kind, value);
      if (!base) return;
      applyLyricTiming(state.clipId, base.starts, base.total);
      draftView = null;
      if (rerender) render();
      void savedDraft;
    }
    function computeFieldBase(kind, value) {
      // 以当前真实片段（重编译后的最新值）为基础；若 draftView 存在（滑块连续 input 后松手 change）则用 draftView 的最终值
      if (draftView) return draftView;
      var it = computeCutsForClip(state.clipId); if (!it || it.kind !== 'lyric') return null;
      var v = parseFloat(value); if (!isFinite(v)) return null;
      var starts = it.starts.slice(), total = it.dur;
      if (kind === 'total') {
        var ratio = v / Math.max(0.3, total); total = Math.max(0.4, v);
        for (var i = 1; i < starts.length; i++) starts[i] = Math.round(starts[i] * ratio * 100) / 100;
        return { starts: starts, total: total };
      }
      if (kind === 'start') {
        var lo = starts[state.selK - 1] + 0.22, newStart = Math.max(lo, v), shift = newStart - starts[state.selK];
        for (var k = state.selK; k < starts.length; k++) starts[k] = round3(starts[k] + shift);
        for (var j = 1; j < starts.length; j++) if (starts[j] < starts[j - 1] + 0.22) starts[j] = round3(starts[j - 1] + 0.22);
        return { starts: starts, total: Math.max(total, total + Math.max(0, shift)) };
      }
      var ks = starts[state.selK], durs = [];
      for (var q = 0; q < starts.length; q++) durs.push(q + 1 < starts.length ? starts[q + 1] - starts[q] : total - starts[q]);
      if (state.selK + 1 < starts.length) {
        starts[state.selK + 1] = round3(ks + clamp(v, 0.2, Math.max(0.2, total - ks - (starts.length - 1 - state.selK) * 0.22)));
        for (var j2 = state.selK + 2; j2 < starts.length; j2++) starts[j2] = round3(starts[j2 - 1] + Math.max(0.22, durs[j2 - 1]));
        return { starts: starts, total: total };
      }
      return { starts: starts, total: Math.max(0.4, ks + Math.max(0.2, v)) };
    }

    function bind() {
      var root = container.querySelector('.jz-ct-wrap');
      if (!root) return;
      root.querySelectorAll('[data-ct-pick], [data-ct-seg]').forEach(function (el) {
        el.addEventListener('click', function (e) {
          e.stopPropagation();
          draftView = null;
          state.selK = +(el.getAttribute('data-ct-pick') || el.getAttribute('data-ct-seg'));
          render();
        });
      });
      // 拖动黄色切点把手：本地草稿视觉 + rAF 轻量预览 + 松手单次正式提交
      root.querySelectorAll('[data-ct-handle]').forEach(function (hEl) {
        hEl.addEventListener('pointerdown', function (ev) {
          ev.preventDefault(); ev.stopPropagation();
          var idx = +hEl.getAttribute('data-ct-handle');
          var it = computeCutsForClip(state.clipId); if (!it) return;
          var track = root.querySelector('.jz-ct-track'), tr = track.getBoundingClientRect();
          var total = it.dur, lastStarts = it.starts.slice();
          var move = function (me) {
            var target = clamp((me.clientX - tr.left) / Math.max(1, tr.width), 0, 1) * total;
            var lo = lastStarts[idx - 1] + 0.22, hi = (idx + 1 < lastStarts.length ? lastStarts[idx + 1] : total) - 0.22;
            lastStarts[idx] = Math.round(clamp(target, lo, Math.max(lo, hi)) * 100) / 100;
            applyDraftVisual(lastStarts, total);
            queuePreviewTask(function () { applyLyricTiming(state.clipId, lastStarts, total, { preview: true }); });
          };
          var up = function () {
            global.removeEventListener('pointermove', move); global.removeEventListener('pointerup', up); global.removeEventListener('pointercancel', up);
            applyLyricTiming(state.clipId, lastStarts, total);
            draftView = null; render();
          };
          global.addEventListener('pointermove', move); global.addEventListener('pointerup', up); global.addEventListener('pointercancel', up);
        });
      });
      // 滑块：input 只改草稿视觉 + rAF 轻量预览；change 才一次性落库重排并刷新一次 UI
      root.querySelectorAll('[data-ct-slider]').forEach(function (el) {
        var k = el.getAttribute('data-ct-slider');
        el.addEventListener('input', function () {
          draftView = null;
          var b = computeBounds(k, el.value);
          if (b) {
            draftView = b;
            applyDraftVisual(b.starts, b.total);
            var pair = root.querySelector('[data-ct-num="' + k + '"]'); if (pair) pair.value = Number(el.value).toFixed(2);
            queuePreviewTask(function () { applyLyricTiming(state.clipId, b.starts, b.total, { preview: true }); });
          }
        });
        el.addEventListener('change', function () {
          commitField(k, el.value, true);
        });
      });
      root.querySelectorAll('[data-ct-num]').forEach(function (el) {
        var k = el.getAttribute('data-ct-num');
        el.addEventListener('change', function () { draftView = null; commitField(k, el.value, true); });
      });
      root.querySelectorAll('[data-ct-step]').forEach(function (el) {
        el.addEventListener('click', function () {
          var it = computeCutsForClip(state.clipId); if (!it) return;
          var k = state.selK;
          var dur = k + 1 < it.starts.length ? it.starts[k + 1] - it.starts[k] : it.dur - it.starts[k];
          draftView = null; commitField('dur', (dur + (+el.getAttribute('data-ct-step'))).toFixed(2), true);
        });
      });
      // 非歌词片段块拖动：草稿视觉 + 松手提交
      function commitBlock() {
        var sEl = root.querySelector('[data-ct-bnum="start"]'), dEl = root.querySelector('[data-ct-bnum="dur"]');
        var st = parseFloat(sEl && sEl.value), du = parseFloat(dEl && dEl.value);
        if (!isFinite(st) || !isFinite(du)) return;
        applyBlockTimingFinal(state.clipId, st, st + Math.max(0.2, du));
        render();
      }
      function applyBlockTimingFinal(id, st, en) {
        var a = app(), N = NT(); if (!a || !N) return;
        var d = a.state.timeline;
        var next = N.updateClip(d, id, { start: round3(Math.max(0, st)), end: round3(Math.max(st + 0.1, en)) });
        a.actions.ntSetDoc(next, { autosave: true });
        try { if (global.NTUI && global.NTUI.renderAll) global.NTUI.renderAll(); } catch (e) {}
      }
      root.querySelectorAll('[data-ct-bnum]').forEach(function (el) { el.addEventListener('change', commitBlock); });
      root.querySelectorAll('[data-ct-blk]').forEach(function (el) {
        var previewFn = null;
        el.addEventListener('input', function () {
          var key = el.getAttribute('data-ct-blk');
          var pair = root.querySelector('[data-ct-bnum="' + key + '"]'); if (pair) pair.value = Number(el.value).toFixed(2);
          var sEl = root.querySelector('[data-ct-bnum="start"]'), dEl = root.querySelector('[data-ct-bnum="dur"]');
          var st = parseFloat(sEl.value), du = parseFloat(dEl.value);
          if (isFinite(st) && isFinite(du)) {
            if (previewFn) clearTimeout(previewFn);
            previewFn = setTimeout(function () {
              var a = app(), N = NT(); if (!a || !N) return;
              var next = N.updateClip(a.state.timeline, state.clipId, { start: round3(st), end: round3(st + Math.max(0.2, du)) });
              a.actions.ntSetDoc(next, { autosave: false, preview: true });
            }, 60);
          }
        });
        el.addEventListener('change', commitBlock);
      });
      root.addEventListener('click', function (ev) {
        var b = ev.target.closest('button[data-ct]'); if (!b) return;
        var act = b.getAttribute('data-ct');
        if (act === 'auto') { resetLyricTiming(state.clipId); render(); }
        else if (act === 'even') {
          var it = computeCutsForClip(state.clipId); if (!it || it.kind !== 'lyric') return;
          var arr = [0];
          for (var i = 1; i < it.cuts.length; i++) arr.push(+(it.dur * i / it.cuts.length).toFixed(3));
          applyLyricTiming(state.clipId, arr, it.dur); render();
        } else if (act === 'done') {
          if (typeof opts.onClose === 'function') opts.onClose();
          else render();
        }
      });
    }

    render();
    return { render: render, setClip: function (id) { state.clipId = id; state.selK = 0; render(); } };
  }

  function open(opts) {
    opts = opts || {};
    ensureCss();
    var mask = doc.getElementById('jzCtModalMask');
    if (mask && mask.parentNode) mask.parentNode.removeChild(mask);
    mask = doc.createElement('div'); mask.id = 'jzCtModalMask'; mask.className = 'jz-ct-modal-mask';
    mask.innerHTML = '<div class="jz-ct-modal" role="dialog" aria-modal="true"><div class="jz-ct-modal-head">' +
      '<b>⏱ 可视化更改时间</b><button type="button" class="jz-ct-btn" data-ctm="close">✕</button></div><div class="jz-ct-modal-body"></div></div>';
    doc.body.appendChild(mask);
    var closeFn = function () { if (mask.parentNode) mask.parentNode.removeChild(mask); };
    mask.addEventListener('pointerdown', function (e) { if (e.target === mask) closeFn(); });
    mask.querySelector('[data-ctm="close"]').addEventListener('click', closeFn);
    mountInline(mask.querySelector('.jz-ct-modal-body'), {
      clipId: opts.clipId, selK: opts.selK || 0, onClose: function () { closeFn(); if (typeof opts.onClose === 'function') opts.onClose(); }
    });
    return mask;
  }

  global.JIZURA_CUT_TIMING = { open: open, mountInline: mountInline, computeCutsForClip: computeCutsForClip, applyLyricTiming: applyLyricTiming, resetLyricTiming: resetLyricTiming, applyBlockTiming: applyBlockTiming };
})(typeof window !== 'undefined' ? window : globalThis);
