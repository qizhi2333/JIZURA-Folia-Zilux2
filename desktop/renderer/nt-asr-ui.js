/* ============================================================================
 * desktop/renderer/nt-asr-ui.js — 音频识别工作台（优化版 ASR 的前端）
 * ----------------------------------------------------------------------------
 * 流程：选择音频/视频 → 语言 + 是否人声分离 → 调 preload 的 asrTranscribe（主进程常驻 worker）
 *      → 显示识别结果（可改文本、起止时间、删除/合并/拆分、试听片段）→ 应用到时间轴（生成 lyric 片段）。
 * 写入方式：把每段识别结果作为独立 lyric 片段（互不锁定、独立 seed），
 *          同时将 project.lyrics 写为对应 LRC，并重新规划，保证 preview/export 一致。
 * 入口：#btnAsr2（标题栏）与 #btnAsr（原按钮，仍走旧流程；新按钮走新工作台）。
 * ========================================================================== */
(function (global) {
  'use strict';
  var doc = global.document; if (!doc) return;
  var $ = function (id) { return doc.getElementById(id); };
  function A() { return global.JIZURA_APP; }
  function NT() { return global.NT; }

  var asrState = {
    audioPath: '', audioName: '', duration: 0, engine: '', model: '',
    language: 'zh', separate: true,
    running: false, progress: 0, stage: '', detail: '', error: '',
    segments: [],          // [{start,end,text,words?,lowConfidence?}]
    raw: null,             // 最近一次完整响应
    previewAudio: null, previewCtx: null, previewSrc: null, previewing: -1
  };
  var modal = null;

  function hasBridge() { return !!(global.jzNative && typeof global.jzNative.asrTranscribe === 'function'); }
  function ensureModal() {
    if (modal && modal.isConnected) return modal;
    var mask = doc.createElement('div'); mask.className = 'nt-modal-mask'; mask.id = 'ntAsrModal';
    mask.innerHTML = [
      '<div class="nt-modal" role="dialog" aria-label="音频识别工作台">',
      '  <div class="nt-modal-head"><h3>🎙 音频识别（本地离线）</h3><span class="nt-sub" id="ntAsrSub">选择一段音频或视频，本地识别为可剪辑的歌词片段</span><button class="nt-x" id="ntAsrX" title="关闭">×</button></div>',
      '  <div class="nt-modal-body">',
      '    <div class="nt-row"><button class="nt-btn2 primary" id="ntAsrPick">选择音频 / 视频…</button><span class="nt-asr-file" id="ntAsrFile">尚未选择文件</span></div>',
      '    <div id="ntAsrModelBox" style="margin:6px 0 10px;padding:9px 12px;border-radius:8px;background:rgba(139,123,240,.07);border:1px solid rgba(139,123,240,.22);font-size:12px;line-height:1.65">',
      '      <div id="ntAsrModelStatus">正在检测识别模型…</div>',
      '      <div id="ntAsrRuntimeStatus" style="margin-top:2px;color:var(--jz-tx2)"></div>',
      '      <div style="color:var(--jz-tx3);font-size:11.5px" id="ntAsrModelPath"></div>',
      '      <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap">',
      '        <button type="button" class="nt-btn2 primary" id="ntAsrInstallZip">📦 导入模型包 (.zip)…</button>',
      '        <button type="button" class="nt-btn2" id="ntAsrImportFolder">📂 导入已解压模型文件夹…</button>',
      '        <button type="button" class="nt-btn2" id="ntAsrSetDir">📁 指定模型文件夹…</button>',
      '        <button type="button" class="nt-btn2" id="ntAsrOpenDir">打开默认存放目录</button>',
      '      </div>',
      '    </div>',
      '    <div class="nt-row" id="ntAsrLangs"><span class="nt-note">语言</span>' + ['zh:中文', 'yue:粤语', 'en:English', 'ja:日本語', 'auto:自动'].map(function (x) { var kv = x.split(':'); return '<button class="nt-chip' + (kv[0] === 'zh' ? ' on' : '') + '" data-lang="' + kv[0] + '">' + kv[1] + '</button>'; }).join('') + '</div>',
    '    <div class="nt-row"><label class="nt-note" style="display:inline-flex;align-items:center;gap:4px"><input type="checkbox" id="ntAsrSep" checked style="accent-color:var(--jz-ac)"> 先做人声分离（伴奏多时更准，更慢）</label>',
      '      <span style="flex:1"></span><button class="nt-btn2" id="ntAsrRun" disabled>开始识别</button><button class="nt-btn2 danger" id="ntAsrStop" disabled>取消</button></div>',
      '    <div class="nt-progress" id="ntAsrProgBox" hidden><div class="nt-meta"><span id="ntAsrStage">准备…</span><span id="ntAsrPct">0%</span></div><div class="nt-bar"><i id="ntAsrBar"></i></div><div class="nt-err" id="ntAsrErr"></div></div>',
      '    <div id="ntAsrResult" style="display:none">',
      '      <div class="nt-row" style="justify-content:space-between"><span class="nt-note" id="ntAsrInfo"></span>',
      '        <span class="nt-row" style="margin:0;flex-wrap:nowrap"><button class="nt-btn2" id="ntAsrMerge" title="合并选中（勾选）的相邻行">合并所选</button><button class="nt-btn2" id="ntAsrPlayAll">▶ 试听全部</button><button class="nt-btn2" id="ntAsrStopPrev">■ 停止</button></span></div>',
      '      <div class="nt-seg-head"><span>起始</span><span>结束</span><span>时长</span><span>文本</span><span>试听</span></div>',
      '      <div class="nt-seg-list" id="ntAsrSegs"></div>',
      '      <div class="nt-note" style="margin-top:6px">改起始/结束秒数可直接校正；文本可直接编辑。「试听」播放该行（浏览器无法解码 mp3 时不支持，请用系统播放器）。</div>',
      '    </div>',
      '  </div>',
      '  <div class="nt-modal-foot"><span class="nt-note" id="ntAsrHint">识别只在本机进行，不上传音频。</span><span class="nt-spacer"></span><button class="nt-btn2" id="ntAsrClose">取消</button><button class="nt-btn2 primary" id="ntAsrApply" disabled>应用到时间轴（替换歌词轨）</button></div>',
      '</div>'
    ].join('\n');
    doc.body.appendChild(mask);
    modal = mask;
    bindModal(mask);
    return mask;
  }
  function closeModal() { stopPreview(); if (modal) modal.style.display = 'none'; }
  function openModal() {
    var m = ensureModal(); m.style.display = 'flex';
    refreshStatus();
  }
  function refreshStatus() {
    var hint = $('ntAsrHint'), mst = $('ntAsrModelStatus'), rst = $('ntAsrRuntimeStatus'), mp = $('ntAsrModelPath');
    if (!hasBridge()) { if (hint) hint.textContent = '当前环境没有本地识别桥（仅内置桌面版可用）'; return; }
    Promise.resolve(global.jzNative.asrStatus && global.jzNative.asrStatus()).then(function (st) {
      if (!st) return;
      var modelDesc = st.engine === 'whisper' ? 'Whisper large-v3' : 'SenseVoice';
      if (hint && st.ok) hint.textContent = '模型：' + modelDesc + (st.separate ? ' + Demucs 人声分离' : '') + (st.vad ? ' + Silero VAD' : '') + '（本地离线）';
      else if (hint) hint.textContent = !st.modelReady
        ? '尚未导入语音模型。模型通过网盘/群单独下载（安装包不附带模型），导入完成后即可直接识别（自动热加载）。'
        : '运行组件状态：' + ((st.runtime && st.runtime.error) || st.error || '异常');
      if (mst) {
        var ms = st.modelStatus || {};
        var tags = [];
        tags.push('SenseVoice ' + (ms.sensevoice ? '✓' : '未安装'));
        tags.push('Whisper ' + (ms.whisper ? '✓' : '未安装'));
        tags.push('人声分离 ' + (ms.demucs ? '✓' : '未安装'));
        tags.push('VAD ' + (ms.vad ? '✓' : '未安装'));
        mst.innerHTML = st.modelReady
          ? '<span style="color:#6ee7a0">● 语音模型已安装</span>：' + esc(tags.join(' · '))
          : '<span style="color:#fbbf24">● 尚未安装语音模型（安装包不附带模型）</span>：请从网盘或群公告下载模型包（手机/Windows 通用分包或小包），点下方「导入模型包 (.zip)」，或手动解压到默认目录。';
      }
      if (rst) {
        var rt = st.runtime || {};
        rst.innerHTML = rt.ready
          ? '<span style="color:#6ee7a0">● 运行组件正常</span>（jizura-asr.exe + ffmpeg.exe 随包提供）'
          : '<span style="color:#f87171">● 运行组件异常</span>：' + esc(rt.error || '未找到 jizura-asr.exe / ffmpeg.exe，请重新安装主程序');
      }
      if (mp) mp.textContent = '当前模型目录：' + (st.modelDir || '—') + (st.modelDir !== st.defaultModelDir ? ('　|　默认存放位置：' + st.defaultModelDir) : '');
      if (mp) mp.title = '默认存放位置：' + (st.defaultModelDir || '');
      window.__ntLastAsrModelStatus = st;
    }).catch(function () {});
  }
  function notifyToast(msg) {
    var el = $('toast');
    if (el) { el.textContent = msg; el.hidden = false; clearTimeout(notifyToast._t); notifyToast._t = setTimeout(function () { el.hidden = true; }, 4000); }
  }
  function bindModal(m) {
    $('ntAsrX').addEventListener('click', closeModal);
    $('ntAsrClose').addEventListener('click', closeModal);
    $('ntAsrPick').addEventListener('click', pickFile);
    $('ntAsrRun').addEventListener('click', runAsr);
    $('ntAsrStop').addEventListener('click', cancelAsr);
    $('ntAsrApply').addEventListener('click', applyToTimeline);
    var zipB = $('ntAsrInstallZip'); if (zipB) zipB.addEventListener('click', function () {
      if (zipB.disabled) return;
      asrState.importing = true;
      zipB.disabled = true; zipB.textContent = '⏳ 正在导入模型包，请稍候…';
      global.jzNative.asrInstallModelZip('').then(function (r) {
        asrState.importing = false;
        zipB.disabled = false; zipB.textContent = '📦 导入模型包 (.zip)…';
        if (r && r.ok) notifyToast('模型包已导入到：' + r.modelDir);
        else if (r && !r.canceled) alert(r.error || '模型包导入失败');
        refreshStatus();
      }).catch(function (e) {
        asrState.importing = false;
        zipB.disabled = false; zipB.textContent = '📦 导入模型包 (.zip)…';
        alert('导入失败：' + ((e && e.message) || e));
      });
    });
    var dirB = $('ntAsrSetDir'); if (dirB) dirB.addEventListener('click', function () {
      global.jzNative.asrSetModelDir('').then(function (r) {
        if (r && r.ok) {
          notifyToast(r.modelReady ? ('已指定模型目录：' + r.modelDir) : ('已记住目录：' + r.modelDir + '（该目录暂未检测到完整模型文件）'));
          refreshStatus();
        }
      });
    });
    var folderB = $('ntAsrImportFolder'); if (folderB) folderB.addEventListener('click', function () {
      if (folderB.disabled) return;
      asrState.importing = true;
      folderB.disabled = true; folderB.textContent = '⏳ 正在导入模型文件夹…';
      global.jzNative.asrImportModelFolder('').then(function (r) {
        asrState.importing = false;
        folderB.disabled = false; folderB.textContent = '📂 导入已解压模型文件夹…';
        if (r && r.ok) notifyToast('模型文件夹已导入到：' + r.modelDir);
        else if (r && !r.canceled) alert(r.error || '模型文件夹导入失败');
        refreshStatus();
      }).catch(function (e) {
        asrState.importing = false;
        folderB.disabled = false; folderB.textContent = '📂 导入已解压模型文件夹…';
        alert('导入失败：' + ((e && e.message) || e));
      });
    });
    var openB = $('ntAsrOpenDir'); if (openB) openB.addEventListener('click', function () {
      global.jzNative.asrOpenModelDir();
    });
    $('ntAsrMerge').addEventListener('click', mergeChecked);
    $('ntAsrPlayAll').addEventListener('click', playAll);
    $('ntAsrStopPrev').addEventListener('click', stopPreview);
    m.addEventListener('click', function (e) { if (e.target === m) closeModal(); });
    m.querySelector('#ntAsrLangs').addEventListener('click', function (e) {
      var b = e.target.closest('.nt-chip'); if (!b) return;
      asrState.language = b.dataset.lang;
      Array.prototype.slice.call(m.querySelectorAll('#ntAsrLangs .nt-chip')).forEach(function (x) { x.classList.toggle('on', x === b); });
    });
    if (global.jzNative && typeof global.jzNative.onAsrProgress === 'function') {
      global.jzNative.onAsrProgress(function (d) {
        if (d && d.kind === 'model-import' && asrState.importing) {
          var zb = $('ntAsrInstallZip');
          var fb = $('ntAsrImportFolder');
          var target = (fb && fb.disabled) ? fb : zb;
          if (target) target.textContent = '⏳ ' + (d.stage || '导入中') + ' ' + Math.round(d.percent || 0) + '%';
          return;
        }
        if (!asrState.running) return;
        asrState.progress = d.percent || 0; asrState.stage = d.stage || ''; asrState.detail = d.detail || '';
        renderProgress();
      });
    }
  }
  function renderProgress() {
    var box = $('ntAsrProgBox'); if (!box) return;
    box.hidden = false;
    $('ntAsrStage').textContent = (asrState.stage || '') + (asrState.detail ? ' · ' + asrState.detail : '');
    $('ntAsrPct').textContent = Math.round(asrState.progress) + '%';
    $('ntAsrBar').style.width = Math.max(0, Math.min(100, asrState.progress)) + '%';
    $('ntAsrErr').textContent = asrState.error || '';
    $('ntAsrRun').disabled = asrState.running || !asrState.audioPath;
    $('ntAsrStop').disabled = !asrState.running;
    $('ntAsrApply').disabled = asrState.running || !asrState.segments.length;
  }
  function pickFile() {
    if (!hasBridge()) { alert('当前环境没有本地识别桥（仅内置桌面版可用）'); return; }
    global.jzNative.asrPickAudio().then(function (p) {
      if (!p) return;
      asrState.audioPath = p.path; asrState.audioName = p.name || p.path.split(/[\\/]/).pop();
      $('ntAsrFile').textContent = asrState.audioName;
      $('ntAsrRun').disabled = false;
      asrState.segments = []; asrState.raw = null; asrState.error = ''; asrState.progress = 0;
      $('ntAsrResult').style.display = 'none'; $('ntAsrProgBox').hidden = true;
      $('ntAsrApply').disabled = true;
    }).catch(function (e) { $('ntAsrFile').textContent = '选择失败：' + (e && e.message || e); });
  }
  function runAsr() {
    if (!asrState.audioPath || asrState.running) return;
    asrState.running = true; asrState.error = ''; asrState.progress = 2; asrState.stage = '启动'; asrState.segments = [];
    $('ntAsrResult').style.display = 'none';
    renderProgress();
    var payload = { path: asrState.audioPath, language: asrState.language, separate: $('ntAsrSep').checked };
    Promise.resolve(global.jzNative.asrTranscribe(payload)).then(function (r) {
      asrState.running = false;
      if (!r || !r.ok) {
        asrState.error = (r && (r.error || (r.log && r.log.slice(-2).join(' | ')))) || '识别失败';
        asrState.stage = '失败'; renderProgress(); return;
      }
      asrState.raw = r; asrState.engine = r.engine || ''; asrState.model = r.model || ''; asrState.duration = r.duration || 0;
      asrState.segments = (r.segments || []).map(function (s) { return { start: +s.start || 0, end: +s.end || 0, text: String(s.text || ''), words: s.words || null, checked: false }; });
      asrState.progress = 100; asrState.stage = '完成';
      renderProgress(); renderSegments();
      $('ntAsrResult').style.display = '';
      $('ntAsrApply').disabled = !asrState.segments.length;
    }).catch(function (e) {
      asrState.running = false; asrState.error = (e && e.message) || String(e); asrState.stage = '失败'; renderProgress();
    });
  }
  function cancelAsr() {
    if (global.jzNative && global.jzNative.asrCancel) global.jzNative.asrCancel().catch(function () {});
    asrState.running = false; asrState.stage = '已取消'; renderProgress();
  }
  function fmtTime(t) { t = Math.max(0, +t || 0); return t.toFixed(2); }
  function renderSegments() {
    var list = $('ntAsrSegs'); if (!list) return;
    var info = $('ntAsrInfo');
    if (info) info.textContent = asrState.segments.length + ' 段 · ' + (asrState.engine || '') + ' · ' + (asrState.model || '') + (asrState.duration ? ' · ' + fmtTime(asrState.duration) + 's' : '');
    list.innerHTML = '';
    asrState.segments.forEach(function (s, i) {
      var el = doc.createElement('div'); el.className = 'nt-seg'; el.dataset.i = String(i);
      el.innerHTML = '<input type="number" step="0.01" min="0" data-k="start" value="' + fmtTime(s.start) + '">' +
        '<input type="number" step="0.01" min="0" data-k="end" value="' + fmtTime(s.end) + '">' +
        '<span class="nt-dur">' + fmtTime(Math.max(0, s.end - s.start)) + 's</span>' +
        '<input type="text" data-k="text" value="' + esc(s.text) + '">' +
'<span><input type="checkbox" data-k="chk"' + (s.checked ? ' checked' : '') + ' title="勾选以便合并/删除" style="accent-color:var(--jz-ac);margin-right:3px"><button data-act="play" title="试听该段">▶</button><button data-act="del" title="删除该段">×</button></span>';
      list.appendChild(el);
    });
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#34;', "'": '&#39;' }[c]; }); }
  function onSegsChange(e) {
    var row = e.target.closest('.nt-seg'); if (!row) return;
    var i = +row.dataset.i; var s = asrState.segments[i]; if (!s) return;
    var k = e.target.dataset.k;
    if (k === 'start' || k === 'end') { var v = parseFloat(e.target.value); if (isFinite(v) && v >= 0) s[k] = Math.min(asrState.duration || 1e9, Math.max(0, v)); if (s.end < s.start) s.end = s.start; row.querySelector('.nt-dur').textContent = fmtTime(s.end - s.start) + 's'; }
    else if (k === 'text') s.text = e.target.value;
    else if (k === 'chk') s.checked = e.target.checked;
  }
  function onSegsClick(e) {
    var b = e.target.closest('button[data-act]'); if (!b) return;
    var row = b.closest('.nt-seg'); var i = +row.dataset.i; var s = asrState.segments[i]; if (!s) return;
    if (b.dataset.act === 'del') { asrState.segments.splice(i, 1); renderSegments(); $('ntAsrApply').disabled = !asrState.segments.length; }
    else if (b.dataset.act === 'play') playSegment(i);
  }
  function mergeChecked() {
    var segs = asrState.segments; var picked = []; segs.forEach(function (s, i) { if (s.checked) picked.push(i); });
    if (picked.length < 2) { alert('请先勾选至少两段（相邻或不相邻都会合并为一段）'); return; }
    var first = segs[picked[0]], last = segs[picked[picked.length - 1]];
    var text = picked.map(function (i) { return segs[i].text; }).join(' ');
    var start = Math.min.apply(null, picked.map(function (i) { return segs[i].start; }));
    var end = Math.max.apply(null, picked.map(function (i) { return segs[i].end; }));
    var ns = { start: start, end: end, text: text, words: null, checked: false };
    var out = []; segs.forEach(function (s, i) { if (picked.indexOf(i) < 0) out.push(s); });
    out.push(ns); out.sort(function (a, b) { return a.start - b.start; });
    asrState.segments = out; renderSegments();
  }
  /* ---- 试听：用 <audio> 播放本地文件（Electron 下 file:// 可读）；按段 seek ---- */
  function ensurePreviewAudio() {
    if (asrState.previewAudio) return asrState.previewAudio;
    var a = new Audio(); a.preload = 'auto'; asrState.previewAudio = a;
    try { a.src = 'file:///' + asrState.audioPath.replace(/\\/g, '/').replace(/ /g, '%20'); } catch (e) {}
    return a;
  }
  function playSegment(i) {
    var s = asrState.segments[i]; if (!s) return;
    var a = ensurePreviewAudio(); stopPreview();
    asrState.previewing = i;
    try {
      a.currentTime = Math.max(0, s.start);
      a.play().then(function () {
        var check = function () { if (!asrState.previewing || asrState.previewing !== i) { a.removeEventListener('timeupdate', check); return; } if (a.currentTime >= s.end - 0.02) { a.pause(); asrState.previewing = -1; a.removeEventListener('timeupdate', check); } };
        a.addEventListener('timeupdate', check);
      }).catch(function (err) { alert('浏览器无法播放该音频格式（如 mp3 解码受限），请用系统播放器试听。' + (err && err.message ? '\n' + err.message : '')); });
    } catch (e) {}
  }
  function playAll() {
    var a = ensurePreviewAudio(); try { a.currentTime = 0; a.play().catch(function () { alert('浏览器无法播放该音频格式，请用系统播放器试听。'); }); } catch (e) {}
  }
  function stopPreview() { asrState.previewing = -1; if (asrState.previewAudio) { try { asrState.previewAudio.pause(); } catch (e) {} } }

  /* ---- 应用到时间轴：每段 → 一个 lyric 片段 ---- */
  function applyToTimeline() {
    var segs = asrState.segments.filter(function (s) { return String(s.text || '').trim() && s.end > s.start; });
    if (!segs.length) { alert('没有可应用的片段'); return; }
    var app = A(); if (!app) return;
    var s = app.state; var d = s.timeline || (global.JZ_TIMELINE_API && global.JZ_TIMELINE_API.ensureDoc(s));
    if (!d) return;
    var lyricTrack = d.tracks.find(function (t) { return t.kind === 'lyric'; });
    if (!lyricTrack) { alert('未找到歌词轨'); return; }
    var NTns = NT();
    // 移除旧歌词片段（替换语义），保留音频/预设片段
    var otherClips = d.clips.filter(function (c) { return c.kind !== 'lyric'; });
    var dur = Math.max(d.duration, asrState.duration || 0);
    segs.forEach(function (s2) { if (s2.end > dur) dur = s2.end; });
    var newDoc = Object.assign({}, d, { duration: dur, clips: otherClips });
    segs.forEach(function (sg) {
      var words = sg.words && sg.words.length ? sg.words.map(function (w) { return { t: Math.max(0, (+w.start || 0) - sg.start), text: w.text || '', end: Math.max(0, (+w.end || 0) - sg.start) }; }) : null;
      var r = NTns.addClip(newDoc, {
        trackId: lyricTrack.id, kind: 'lyric', name: '歌词', start: sg.start, end: sg.end, sourceStart: sg.start, sourceDuration: sg.end - sg.start,
        text: sg.text.trim(), wordTimes: words, lineKey: 'asr-' + Math.round(sg.start * 1000) + '-' + Math.round(sg.end * 1000),
        seed: NTns.hashSeed((Math.floor(Math.random() * 0xffffffff) >>> 0), Math.round(sg.start * 1000) + 1),
        source: { type: 'asr', engine: asrState.engine, model: asrState.model, audio: asrState.audioName }
      });
      if (r.doc) newDoc = r.doc;
    });
    // 同步旧歌词文本（LRC）与时间（保证旧视图/导出歌词仍合理）
    var proj = s.project;
    proj.lyrics = segs.map(function (sg) { return '[00:00.00]' + sg.text.trim(); }).join('\n'); // 占位，真正时间由时间轴决定
    proj.audioName = proj.audioName || asrState.audioName;
    // 若时间轴音频轨尚无片段，尝试加载的音频不可用时仅记录名称
    // 记录识别任务元信息
    newDoc.asrMeta = { engine: asrState.engine, model: asrState.model, language: asrState.language, audioName: asrState.audioName };
    app.actions.ntSetDoc(newDoc, { autosave: true });
    closeModal();
    var tl = global.NTUI; if (tl && tl.renderAll) tl.renderAll();
    var toast = $('toast'); if (toast) { toast.textContent = '已写入 ' + segs.length + ' 个歌词片段到时间轴'; toast.hidden = false; setTimeout(function () { toast.hidden = true; }, 2500); }
  }
  function bindSegEvents() {
    var list = $('ntAsrSegs'); if (!list || list.dataset.bound) return; list.dataset.bound = '1';
    list.addEventListener('change', onSegsChange);
    list.addEventListener('click', onSegsClick);
  }
  // 每次 ensureModal 后绑定片段列表事件（列表动态创建）
  var _ensureModal = ensureModal;
  ensureModal = function () { var m = _ensureModal(); bindSegEvents(); return m; };
  function boot() {
    var b = $('btnAsr2'); if (b) b.addEventListener('click', openModal);
    global.NTASR = { open: openModal, close: closeModal, state: asrState, apply: applyToTimeline };
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
