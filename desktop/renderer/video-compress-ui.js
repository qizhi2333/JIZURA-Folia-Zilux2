/* ============================================================
 * JIZURA desktop — 可选视频压缩 UI 与导出包装（Issue #7）
 * ------------------------------------------------------------
 * 经典非模块脚本（IIFE），加载顺序在 core/video-compress.js、
 * engine.js、app.js、legacy-ui.js、desktop-host.js 之后。
 *
 * 职责：
 *   A. 在输出面板画质控件附近注入 #vcPanel，配置写入 project.compress 并持久化。
 *   B. 包装 window.J.exportMP4：导出完成后若配置了压缩档位，经 preload
 *      vcompress.startBuffer 在主进程 FFmpeg 二次压缩后替换结果 Blob。
 *   C. 提供「压缩已有视频」模态工具（菜单 vcompress-file / 面板按钮均可打开）。
 * ============================================================ */
(function () {
  'use strict';

  var LS_COMPRESS_KEY = 'jizura.compress';

  function $(id) {
    return (typeof document !== 'undefined' && document.getElementById) ? document.getElementById(id) : null;
  }

  function jvc() { return (typeof window !== 'undefined' && window.JVC) || null; }
  function engine() { return (typeof window !== 'undefined' && window.J) || null; }
  function app() { return (typeof window !== 'undefined' && window.JIZURA_APP) || null; }
  function bridge() {
    var n = (typeof window !== 'undefined' && window.jzNative) || null;
    return n && n.vcompress ? n.vcompress : null;
  }

  function isSmokeMode() {
    try {
      if (typeof window !== 'undefined' && window.__JZ_DISABLE_COMPRESS__) return true;
      if (typeof location !== 'undefined' && location.search) {
        if (/[?&]smoke=1(?:&|$)/.test(location.search)) return true;
        if (typeof URLSearchParams !== 'undefined' && new URLSearchParams(location.search).get('smoke') === '1') return true;
      }
      if (typeof window !== 'undefined' && window.location && window.location.search) {
        if (/[?&]smoke=1(?:&|$)/.test(window.location.search)) return true;
      }
    } catch (_e) {}
    return false;
  }

  function resolveCfg(raw) {
    var C = jvc();
    if (C && typeof C.resolveCompressConfig === 'function') return C.resolveCompressConfig(raw);
    var modes = ['off', 'light', 'balanced', 'small', 'customSize'];
    var r = (raw && typeof raw === 'object') ? raw : {};
    var targetMB = Number(r.targetMB);
    if (!isFinite(targetMB) || targetMB < 1) targetMB = 100;
    targetMB = Math.min(8192, targetMB);
    return {
      mode: modes.indexOf(r.mode) !== -1 ? r.mode : 'off',
      targetMB: targetMB,
      downscale: !!r.downscale,
      stripGrain: !!r.stripGrain,
      codec: ['auto', 'h264', 'h265'].indexOf(r.codec) !== -1 ? r.codec : 'auto',
    };
  }

  function readDefaultCfg() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
        var s = localStorage.getItem(LS_COMPRESS_KEY);
        if (s) {
          var parsed = JSON.parse(s);
          if (parsed && typeof parsed === 'object') return resolveCfg(parsed);
        }
      }
    } catch (_e) {}
    return resolveCfg(null);
  }

  function writeDefaultCfg(cfg) {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.setItem === 'function') {
        localStorage.setItem(LS_COMPRESS_KEY, JSON.stringify(cfg));
      }
    } catch (_e) {}
  }

  function currentProject() {
    var A = app();
    if (A && A.state && A.state.project) return A.state.project;
    var J = engine();
    if (J && J.ui && J.ui.project) return J.ui.project;
    return null;
  }

  function formatMB(bytes) {
    var n = Number(bytes);
    if (!isFinite(n) || n < 0) return '—';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function formatDur(sec) {
    var s = Number(sec);
    if (!isFinite(s) || s <= 0) return '未知时长';
    var m = Math.floor(s / 60), r = Math.round(s % 60);
    return m + '分' + (r < 10 ? '0' : '') + r + '秒';
  }

  function el(tag, attrs, parent) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (k === 'style' && typeof v === 'string') node.style.cssText = v;
        else if (k === 'text') node.textContent = v;
        else if (k in node) {
          try { node[k] = v; } catch (_e) { node.setAttribute(k, String(v)); }
        } else node.setAttribute(k, String(v));
      }
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function insertAfter(anchorNode, newNode) {
    var parent = anchorNode && anchorNode.parentNode;
    if (!parent) return false;
    var next = anchorNode.nextSibling || null;
    if (typeof parent.insertBefore === 'function') parent.insertBefore(newNode, next);
    else parent.appendChild(newNode);
    return true;
  }

  function findContainerRow(anchor) {
    var cur = anchor && anchor.parentNode;
    var hops = 0;
    var fallback = null;
    while (cur && hops < 4) {
      var cls = ' ' + String(cur.className || '') + ' ';
      if (cls.indexOf(' fields ') !== -1) return cur;
      if (!fallback && (cls.indexOf(' field ') !== -1 || cls.indexOf(' row ') !== -1)) fallback = cur;
      cur = cur.parentNode;
      hops += 1;
    }
    return fallback || (anchor && anchor.parentNode) || null;
  }

  function toast(msg) {
    try {
      var A = app();
      if (A && A.view && typeof A.view.onToast === 'function') { A.view.onToast(msg); return; }
    } catch (_e) {}
  }

  /* ------------------------------------------------------------------------ */
  /* A. 导出面板控件注入与配置持久化                                            */
  /* ------------------------------------------------------------------------ */

  var panelMounted = false;
  var lastSyncedSignature = null;
  var retryTimer = null;
  var syncInterval = null;

  function readControlsCfg() {
    var prev = null;
    var P = currentProject();
    if (P && P.compress) prev = P.compress;
    return resolveCfg({
      mode: ($('vcMode') && $('vcMode').value) || (prev && prev.mode) || 'off',
      targetMB: ($('vcTargetMB') && $('vcTargetMB').value !== '') ? Number($('vcTargetMB').value) : (prev ? prev.targetMB : 100),
      downscale: $('vcDownscale') ? !!$('vcDownscale').checked : !!(prev && prev.downscale),
      stripGrain: $('vcStripGrain') ? !!$('vcStripGrain').checked : !!(prev && prev.stripGrain),
      codec: (prev && prev.codec) || 'auto',
    });
  }

  function applyCfgToControls(cfg) {
    var c = resolveCfg(cfg);
    var modeEl = $('vcMode'), mbEl = $('vcTargetMB'), dsEl = $('vcDownscale'), sgEl = $('vcStripGrain');
    if (!modeEl) return;
    if (modeEl.value !== c.mode) modeEl.value = c.mode;
    if (mbEl && document.activeElement !== mbEl) mbEl.value = String(c.targetMB);
    if (dsEl) dsEl.checked = !!c.downscale;
    if (sgEl) sgEl.checked = !!c.stripGrain;

    var isOff = c.mode === 'off';
    var mbLabel = $('vcTargetMBLabel');
    if (mbLabel) mbLabel.hidden = c.mode !== 'customSize';
    if (mbEl) mbEl.disabled = isOff;
    if (dsEl) dsEl.disabled = isOff;
    if (sgEl) sgEl.disabled = isOff;
    var extras = $('vcExtras');
    if (extras && extras.style) extras.style.opacity = isOff ? '0.5' : '1';
    updateEstimate(c);
    lastSyncedSignature = JSON.stringify(c);
  }

  function updateEstimate(cfg) {
    var tip = $('vcEstimate');
    if (!tip) return;
    var c = cfg || readControlsCfg();
    if (c.mode === 'off') {
      tip.textContent = '不压缩，按所选画质原样导出 MP4';
      return;
    }
    var A = app(), J = engine(), C = jvc();
    var P = (A && A.state && A.state.project) || currentProject();
    var plan = (A && A.state && A.state.plan) || (J && J.ui && J.ui.plan) || null;
    var dur = 0, w = 0, h = 0;
    try {
      if (J && typeof J.exportSpan === 'function' && plan) {
        var range = (A && A.queries && typeof A.queries.exportRange === 'function') ? A.queries.exportRange() : null;
        var sp = J.exportSpan(plan, range);
        if (sp && isFinite(sp.dur) && sp.dur > 0) dur = sp.dur;
      }
    } catch (_e) {}
    if (!(dur > 0) && plan && isFinite(plan.duration) && plan.duration > 0) dur = plan.duration;
    try {
      if (J && typeof J.outputSize === 'function' && P) {
        var wh = J.outputSize(P);
        if (wh && wh[0] > 0 && wh[1] > 0) { w = wh[0]; h = wh[1]; }
      }
    } catch (_e) {}
    if (!(w > 0 && h > 0) && plan) { w = Number(plan.W) || 0; h = Number(plan.H) || 0; }

    if (C && typeof C.estimateOutputBytes === 'function' && dur > 0 && w > 0 && h > 0 && P) {
      var fps = Number(P.fps || plan.fps || 30) || 30;
      var quality = P.quality || 'high';
      var est = C.estimateOutputBytes(w, h, fps, quality, c, dur);
      var base = C.estimateOutputBytes(w, h, fps, quality, { mode: 'off' }, dur);
      if (est > 0 && base > 0) {
        tip.textContent = '预估约 ' + formatMB(est) + '（原始码率估算约 ' + formatMB(base) + '；导出后 FFmpeg 实压结果为准）';
        return;
      }
    }
    tip.textContent = '导出完成后自动进行二次压缩（时长确定后生效）';
  }

  function persistFromControls() {
    var cfg = readControlsCfg();
    var P = currentProject();
    if (P) P.compress = cfg;
    writeDefaultCfg(cfg);
    var A = app();
    if (A && A.actions) {
      if (typeof A.actions.autosave === 'function') A.actions.autosave();
      else if (typeof A.actions.flushSave === 'function') A.actions.flushSave();
    }
    applyCfgToControls(cfg);
  }

  var originalExportMP4Ref = null;

  function syncFromProject() {
    var P = currentProject();
    var cfg = resolveCfg(P && P.compress ? P.compress : readDefaultCfg());
    // 若项目无 compress 字段但 localStorage 有用户偏好，同步写入当前项目（不触发额外 autosave）
    if (P && !P.compress && cfg.mode !== 'off') P.compress = cfg;
    var sig = JSON.stringify(cfg);
    if (sig !== lastSyncedSignature) applyCfgToControls(cfg);
    else updateEstimate(cfg);
  }

  function buildPanel() {
    var anchor = $('outQuality') || $('eQuality');
    if (!anchor) return false;
    var existing = $('vcPanel');
    if (existing) {
      panelMounted = true;
      wirePanelEventsOnce();
      syncFromProject();
      return true;
    }

    var panel = el('div', { id: 'vcPanel', className: 'field field-wide' });
    if (panel.style) {
      panel.style.cssText = 'margin-top:6px;padding:10px 12px;border-radius:8px;border:1px solid rgba(139,123,240,.28);background:rgba(139,123,240,.05);grid-column:1 / -1;';
    }

    var head = el('div', { className: 'row', style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap' }, panel);
    el('b', { text: '视频压缩', style: 'font-size:12.5px' }, head);
    var sel = el('select', { id: 'vcMode', title: 'MP4 导出后自动用 FFmpeg 二次压缩' }, head);
    var modes = [
      ['off', '不压缩（原画质）'],
      ['light', '轻度压缩（清晰优先）'],
      ['balanced', '均衡压缩（体积更小）'],
      ['small', '小巧体积（尽量减小文件）'],
      ['customSize', '指定目标大小（MB）'],
    ];
    for (var i = 0; i < modes.length; i++) {
      el('option', { value: modes[i][0], text: modes[i][1] }, sel);
    }

    var mbLabel = el('label', { id: 'vcTargetMBLabel', style: 'display:inline-flex;align-items:center;gap:6px;font-size:12px' }, head);
    mbLabel.appendChild(document.createTextNode ? document.createTextNode('目标大小(MB)') : (function () { var s = el('span', { text: '目标大小(MB)' }); return s; })());
    el('input', { id: 'vcTargetMB', type: 'number', min: '1', max: '8192', step: '1', value: '100', style: 'width:80px' }, mbLabel);

    var extras = el('div', { id: 'vcExtras', style: 'display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:6px;font-size:12px' }, panel);
    var dsLabel = el('label', { style: 'display:inline-flex;align-items:center;gap:5px;cursor:pointer' }, extras);
    el('input', { id: 'vcDownscale', type: 'checkbox' }, dsLabel);
    dsLabel.appendChild(document.createTextNode ? document.createTextNode('降低一档分辨率') : el('span', { text: '降低一档分辨率' }));

    var sgLabel = el('label', { style: 'display:inline-flex;align-items:center;gap:5px;cursor:pointer' }, extras);
    el('input', { id: 'vcStripGrain', type: 'checkbox' }, sgLabel);
    sgLabel.appendChild(document.createTextNode ? document.createTextNode('去颗粒降噪') : el('span', { text: '去颗粒降噪' }));

    var foot = el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:6px' }, panel);
    el('small', { id: 'vcEstimate', className: 'muted', style: 'font-size:11.5px;opacity:.8' }, foot);
    el('button', { id: 'btnVcompressExisting', type: 'button', className: 'ghost small', text: '🗜 压缩已有视频…' }, foot);

    var rowContainer = findContainerRow(anchor);
    if (rowContainer) insertAfter(rowContainer, panel);
    else if (anchor.parentNode) anchor.parentNode.appendChild(panel);
    else (document.body || document.documentElement).appendChild(panel);

    panelMounted = true;
    wirePanelEventsOnce();

    var P = currentProject();
    var cfg = resolveCfg(P && P.compress ? P.compress : readDefaultCfg());
    if (P && !P.compress && cfg.mode !== 'off') P.compress = cfg;
    applyCfgToControls(cfg);
    return true;
  }

  var panelEventsBound = false;
  function wirePanelEventsOnce() {
    if (panelEventsBound) return;
    var modeEl = $('vcMode');
    if (!modeEl) return;
    panelEventsBound = true;
    modeEl.addEventListener('change', persistFromControls);
    var mbEl = $('vcTargetMB');
    if (mbEl) {
      mbEl.addEventListener('change', persistFromControls);
      mbEl.addEventListener('input', function () { updateEstimate(readControlsCfg()); });
    }
    var dsEl = $('vcDownscale');
    if (dsEl) dsEl.addEventListener('change', persistFromControls);
    var sgEl = $('vcStripGrain');
    if (sgEl) sgEl.addEventListener('change', persistFromControls);

    var btnExisting = $('btnVcompressExisting');
    if (btnExisting) btnExisting.addEventListener('click', function () { openExistingModal(); });

    subscribeAppOnce();
  }

  var appSubscribed = false;
  function subscribeAppOnce() {
    if (appSubscribed) return;
    var A = app();
    if (A && typeof A.subscribe === 'function') {
      appSubscribed = true;
      A.subscribe(function () { syncFromProject(); });
    }
  }

  /* ------------------------------------------------------------------------ */
  /* B. 导出 MP4 自动压缩包装                                                   */
  /* ------------------------------------------------------------------------ */

  function exportDurationSec(o) {
    var J = engine();
    try {
      if (J && typeof J.exportSpan === 'function' && o && o.plan) {
        var sp = J.exportSpan(o.plan, o.range || null);
        if (sp && isFinite(sp.dur) && sp.dur > 0) return sp.dur;
      }
    } catch (_e) {}
    if (o && o.plan && isFinite(o.plan.duration) && o.plan.duration > 0) return Number(o.plan.duration);
    return 0;
  }

  function exportDimensions(o) {
    var J = engine();
    try {
      if (J && typeof J.outputSize === 'function' && o && o.project) {
        var wh = J.outputSize(o.project);
        if (wh && wh[0] > 0 && wh[1] > 0) return [wh[0], wh[1]];
      }
    } catch (_e) {}
    if (o && o.plan && o.plan.W > 0 && o.plan.H > 0) return [Number(o.plan.W), Number(o.plan.H)];
    return [0, 0];
  }

  function setExportBoxesText(msg, percent) {
    try {
      if (!document.querySelectorAll) return;
      var boxes = document.querySelectorAll('.exp-box');
      for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i];
        if (typeof b.querySelector === 'function') {
          var t = b.querySelector('.exp-text');
          if (t) t.textContent = msg;
          if (typeof percent === 'number' && isFinite(percent)) {
            var bar = b.querySelector('.exp-bar');
            if (bar && bar.style) bar.style.width = Math.max(0, Math.min(100, percent)).toFixed(1) + '%';
          }
        }
      }
    } catch (_e) {}
  }

  async function compressExportedBlob(srcBlob, cfg, o, vc) {
    var dur = exportDurationSec(o);
    var wh = exportDimensions(o);
    var bytes = new Uint8Array(await srcBlob.arrayBuffer());
    var unsubscribe = null;
    var onAbort = null;
    var signal = o && o.signal;

    var updateUi = function (pct, stageText) {
      var msg = stageText ? ('正在压缩视频… ' + stageText) : '正在压缩视频…';
      if (typeof pct === 'number' && isFinite(pct)) msg += '（' + Math.round(pct) + '%）';
      if (o && typeof o.onProgress === 'function') {
        try { o.onProgress(1, msg); } catch (_e) {}
      }
      setExportBoxesText(msg, typeof pct === 'number' ? pct : 100);
    };
    updateUi(0, '');

    if (typeof vc.onProgress === 'function') {
      unsubscribe = vc.onProgress(function (info) {
        var p = info && typeof info.percent === 'number' ? info.percent : null;
        updateUi(p, info && info.stage ? String(info.stage) : '');
      });
    }
    if (signal && typeof signal.addEventListener === 'function') {
      onAbort = function () {
        try { vc.cancel(); } catch (_e) {}
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      var res = await vc.startBuffer({
        bytes: bytes,
        compress: resolveCfg(cfg),
        durationSec: dur,
        width: wh[0],
        height: wh[1],
      });
      if (!res || !res.ok) {
        if (res && res.cancelled) {
          var ce = new Error('已取消视频压缩');
          ce.name = 'AbortError';
          throw ce;
        }
        throw new Error('视频压缩失败：' + ((res && res.error) || '未知错误'));
      }
      if (res.largerThanOriginal) {
        return { blob: srcBlob, size: srcBlob.size, suffix: '・原文件已足够小', savedPercent: 0 };
      }
      var outBytes = res.bytes;
      var outU8 = (outBytes instanceof Uint8Array) ? outBytes : new Uint8Array(outBytes);
      var outBlob = new Blob([outU8], { type: 'video/mp4' });
      var saved = typeof res.savedPercent === 'number'
        ? res.savedPercent
        : Math.max(0, Math.round((1 - outBlob.size / Math.max(1, srcBlob.size)) * 1000) / 10);
      var savedLabel = (Math.round(saved * 10) / 10) + '%';
      updateUi(100, '压缩完成（节省 ' + savedLabel + '）');
      return {
        blob: outBlob,
        size: outU8.length,
        suffix: '・已压缩(-' + (res.savedPercent != null ? String(res.savedPercent) : savedLabel.replace(/%$/, '')) + '%)',
        savedPercent: saved,
      };
    } finally {
      if (unsubscribe) { try { unsubscribe(); } catch (_e) {} }
      if (signal && onAbort && typeof signal.removeEventListener === 'function') {
        try { signal.removeEventListener('abort', onAbort); } catch (_e) {}
      }
    }
  }

  async function writeBlobToWritable(writable, blob) {
    if (typeof writable.seek === 'function') await writable.seek(0);
    if (typeof writable.truncate === 'function') await writable.truncate(0);
    if (typeof writable.seek === 'function') await writable.seek(0);
    await writable.write(blob);
    await writable.close();
  }

  async function wrappedExportMP4(o) {
    var J = engine();
    var orig = originalExportMP4Ref || (J && J.__vcOriginalExportMP4);
    if (!orig) throw new Error('J.exportMP4 原始导出函数未找到');
    var cfg = o && o.project && o.project.compress;
    if (!cfg || cfg.mode === 'off' || isSmokeMode()) return orig(o);

    var vc = bridge();
    if (!vc || typeof vc.startBuffer !== 'function') {
      // 非 Electron 桌面壳（例如纯浏览器直接打开调试）没有压缩桥：保持原样导出可用
      return orig(o);
    }

    if (!o.file) {
      var r = await orig(o);
      if (!r || !r.blob) return r;
      var cr = await compressExportedBlob(r.blob, cfg, o, vc);
      var baseCodec = r.codec || 'MP4';
      return Object.assign({}, r, {
        blob: cr.blob,
        size: cr.blob.size,
        codec: baseCodec + cr.suffix,
      });
    }

    // o.file 存在（大文件直接保存模式）：先内存导出原始 Blob，压缩后再写入已打开的 writable
    var targetFile = o.file;
    var r2 = await orig(Object.assign({}, o, { file: null }));
    if (!r2 || !r2.blob) return r2;
    var cr2 = await compressExportedBlob(r2.blob, cfg, o, vc);
    await writeBlobToWritable(targetFile, cr2.blob);
    return Object.assign({}, r2, {
      blob: null,
      size: cr2.size,
      codec: (r2.codec || 'MP4') + cr2.suffix,
      toFile: true,
    });
  }

  function wrapExportMP4() {
    var J = engine();
    if (!J || typeof J.exportMP4 !== 'function') return false;
    if (J.__vcExportWrapped) return true;
    originalExportMP4Ref = J.exportMP4;
    J.__vcOriginalExportMP4 = originalExportMP4Ref;
    J.exportMP4 = wrappedExportMP4;
    J.__vcExportWrapped = true;
    return true;
  }

  /* ------------------------------------------------------------------------ */
  /* C. 「压缩已有视频」模态工具                                                */
  /* ------------------------------------------------------------------------ */

  var modalState = {
    built: false,
    open: false,
    running: false,
    filePath: '',
    sizeBytes: 0,
    probe: null,
    outputPath: '',
    crfByPreset: { 'crf-clear': 23, 'crf-hevc': 26 },
    unsubProgress: null,
  };

  function setModalControlsDisabled(disabled) {
    var ids = ['vcModalPick', 'vcModalPreset', 'vcModalCrf', 'vcModalTargetMB', 'vcModalDownscale', 'vcModalStripGrain'];
    for (var i = 0; i < ids.length; i++) {
      var elx = $(ids[i]);
      if (elx) elx.disabled = !!disabled;
    }
    var startBtn = $('vcModalStart');
    if (startBtn) startBtn.disabled = !!disabled;
    var cancelBtn = $('vcModalCancel');
    if (cancelBtn) cancelBtn.disabled = !disabled;
  }

  function updateModalProgress(percent, stage) {
    var p = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    var bar = $('vcModalBar');
    if (bar && bar.style) bar.style.width = p + '%';
    var text = $('vcModalProgressText');
    if (text) text.textContent = p + '%' + (stage ? ' · ' + stage : '');
  }

  function ensureModalProgressSub() {
    if (modalState.unsubProgress) return;
    var vc = bridge();
    if (!vc || typeof vc.onProgress !== 'function') return;
    modalState.unsubProgress = vc.onProgress(function (info) {
      if (!modalState.running) return;
      var infoObj = info || {};
      updateModalProgress(infoObj.percent, infoObj.stage || (infoObj.speed ? ('速度 ' + infoObj.speed) : ''));
    });
  }

  function refreshModalFileInfo() {
    var pathEl = $('vcModalFilePath');
    var infoEl = $('vcModalFileInfo');
    if (pathEl) pathEl.textContent = modalState.filePath || '尚未选择视频文件';
    if (infoEl) {
      if (!modalState.filePath) {
        infoEl.textContent = '';
      } else if (modalState.probe && modalState.probe.ok) {
        var p = modalState.probe;
        var sizeB = p.sizeBytes || modalState.sizeBytes;
        var res = (p.width > 0 && p.height > 0) ? (p.width + '×' + p.height) : '未知分辨率';
        infoEl.textContent = formatMB(sizeB) + ' · ' + formatDur(p.duration) + ' · ' + res;
      } else {
        infoEl.textContent = modalState.sizeBytes > 0 ? formatMB(modalState.sizeBytes) : '';
      }
    }
  }

  function syncModalPresetUi() {
    var presetEl = $('vcModalPreset');
    var preset = presetEl ? presetEl.value : 'crf-clear';
    var isTarget = preset === 'target-size';
    var isHevc = preset === 'crf-hevc';
    var crfRow = $('vcModalCrfRow');
    var targetRow = $('vcModalTargetRow');
    var hevcNote = $('vcModalHevcNote');
    if (crfRow) crfRow.hidden = isTarget;
    if (targetRow) targetRow.hidden = !isTarget;
    if (hevcNote) hevcNote.hidden = !isHevc;
  }

  function ensureModalBuilt() {
    if (modalState.built && $('vcModalOverlay')) return true;
    if ($('vcModalOverlay')) {
      modalState.built = true;
      bindModalEvents();
      return true;
    }
    if (!document || !document.createElement) return false;

    var overlay = el('div', {
      id: 'vcModalOverlay',
      style: 'position:fixed;inset:0;z-index:2147483600;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:20px;'
    });
    overlay.hidden = true;

    var card = el('div', {
      id: 'vcModalCard',
      className: 'vc-modal-card',
      style: 'width:min(560px,96vw);max-height:90vh;overflow:auto;background:var(--panel,#1e1e22);color:var(--text,#e8e6e2);border:1px solid rgba(139,123,240,.35);border-radius:12px;padding:16px 18px;box-shadow:0 18px 60px rgba(0,0,0,.45);font-size:13px;'
    }, overlay);

    var titleRow = el('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:10px' }, card);
    el('h3', { id: 'vcModalTitle', text: '压缩已有视频', style: 'margin:0;font-size:15px' }, titleRow);

    var fileBox = el('div', { style: 'padding:10px;border:1px solid rgba(128,128,128,.25);border-radius:8px;margin-bottom:10px' }, card);
    var fileTop = el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap' }, fileBox);
    el('button', { id: 'vcModalPick', type: 'button', text: '选择视频文件…' }, fileTop);
    el('div', { id: 'vcModalFilePath', text: '尚未选择视频文件', style: 'font-size:12px;word-break:break-all;margin-top:6px;opacity:.9' }, fileBox);
    el('div', { id: 'vcModalFileInfo', className: 'muted', style: 'font-size:12px;margin-top:4px;opacity:.75' }, fileBox);

    var row1 = el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px' }, card);
    el('span', { text: '压缩预设' }, row1);
    var presetSel = el('select', { id: 'vcModalPreset', style: 'flex:1;min-width:200px' }, row1);
    el('option', { value: 'crf-clear', text: '清晰优先（H.264 / CRF）' }, presetSel);
    el('option', { value: 'crf-hevc', text: '更小体积（H.265 / HEVC）' }, presetSel);
    el('option', { value: 'target-size', text: '指定目标大小（两遍编码）' }, presetSel);

    el('small', { id: 'vcModalHevcNote', className: 'muted', text: '提示：H.265 体积更小，但部分老播放器或手机需安装 HEVC 解码器才能播放。', style: 'display:block;margin-bottom:8px;opacity:.75' }, card).hidden = true;

    var crfRow = el('label', { id: 'vcModalCrfRow', style: 'display:flex;align-items:center;gap:8px;margin-bottom:8px' }, card);
    crfRow.appendChild(makeTextSpan('CRF 画质（18~32，越小越清晰）'));
    el('input', { id: 'vcModalCrf', type: 'number', min: '18', max: '36', step: '1', value: '23', style: 'width:80px' }, crfRow);

    var targetRow = el('label', { id: 'vcModalTargetRow', style: 'display:flex;align-items:center;gap:8px;margin-bottom:8px' }, card);
    targetRow.hidden = true;
    targetRow.appendChild(makeTextSpan('目标大小（MB，两遍编码）'));
    el('input', { id: 'vcModalTargetMB', type: 'number', min: '1', max: '8192', step: '1', value: '50', style: 'width:90px' }, targetRow);

    var checks = el('div', { style: 'display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin:8px 0 12px' }, card);
    var dsL = el('label', { style: 'display:inline-flex;align-items:center;gap:6px' }, checks);
    el('input', { id: 'vcModalDownscale', type: 'checkbox' }, dsL);
    dsL.appendChild(makeTextSpan('降低分辨率（长边上限 1280）'));
    var sgL = el('label', { style: 'display:inline-flex;align-items:center;gap:6px' }, checks);
    el('input', { id: 'vcModalStripGrain', type: 'checkbox' }, sgL);
    sgL.appendChild(makeTextSpan('去颗粒降噪'));

    var progWrap = el('div', { style: 'margin-bottom:10px' }, card);
    var progTrack = el('div', { className: 'progress', style: 'height:8px;border-radius:4px;background:rgba(128,128,128,.2);overflow:hidden' }, progWrap);
    el('i', { id: 'vcModalBar', style: 'display:block;height:100%;width:0%;background:var(--accent,#8b7bf0)' }, progTrack);
    el('div', { id: 'vcModalProgressText', className: 'muted mono', text: '0%', style: 'margin-top:4px;font-size:12px' }, progWrap);

    el('div', { id: 'vcModalResult', style: 'font-weight:600;margin-bottom:4px' }, card);
    el('div', { id: 'vcModalOutPath', className: 'muted', style: 'font-size:11.5px;word-break:break-all;margin-bottom:8px' }, card);
    el('div', { id: 'vcModalStatus', style: 'font-size:12px;min-height:18px;margin-bottom:10px;opacity:.85' }, card);

    var btnRow = el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end' }, card);
    el('button', { id: 'vcModalOpenFolder', type: 'button', text: '打开所在文件夹', style: 'margin-right:auto' }, btnRow).hidden = true;
    el('button', { id: 'vcModalStart', type: 'button', className: 'primary', text: '开始压缩' }, btnRow);
    var cancelBtn = el('button', { id: 'vcModalCancel', type: 'button', text: '取消压缩' }, btnRow);
    cancelBtn.disabled = true;
    el('button', { id: 'vcModalClose', type: 'button', text: '关闭' }, btnRow);

    (document.body || document.documentElement).appendChild(overlay);
    modalState.built = true;
    bindModalEvents();
    syncModalPresetUi();
    refreshModalFileInfo();
    return true;
  }

  function makeTextSpan(text) {
    if (typeof document.createTextNode === 'function') return document.createTextNode(text);
    return el('span', { text: text });
  }

  function bindModalEvents() {
    if (ensureModalBuilt._bound) return;
    ensureModalBuilt._bound = true;
    var pickBtn = $('vcModalPick');
    if (pickBtn) pickBtn.addEventListener('click', function () { return pickAndProbe(); });
    var presetSel = $('vcModalPreset');
    if (presetSel) presetSel.addEventListener('change', function () {
      var prevPreset = presetSel.dataset ? presetSel.dataset.lastPreset : '';
      var crfEl = $('vcModalCrf');
      if (prevPreset && crfEl) modalState.crfByPreset[prevPreset] = Number(crfEl.value) || modalState.crfByPreset[prevPreset];
      var cur = presetSel.value;
      if (crfEl && (cur === 'crf-clear' || cur === 'crf-hevc')) {
        crfEl.min = cur === 'crf-hevc' ? '20' : '18';
        crfEl.value = String(modalState.crfByPreset[cur] || (cur === 'crf-hevc' ? 26 : 23));
      }
      if (presetSel.dataset) presetSel.dataset.lastPreset = cur;
      syncModalPresetUi();
    });
    if (presetSel && presetSel.dataset) presetSel.dataset.lastPreset = presetSel.value || 'crf-clear';

    var startBtn = $('vcModalStart');
    if (startBtn) startBtn.addEventListener('click', function () { return startExistingJob(); });
    var cancelBtn = $('vcModalCancel');
    if (cancelBtn) cancelBtn.addEventListener('click', function () { return cancelExistingJob(); });
    var closeBtn = $('vcModalClose');
    if (closeBtn) closeBtn.addEventListener('click', function () { return closeExistingModal(); });
    var openFolderBtn = $('vcModalOpenFolder');
    if (openFolderBtn) openFolderBtn.addEventListener('click', function () {
      var vc = bridge();
      if (vc && typeof vc.openFolder === 'function' && modalState.outputPath) {
        Promise.resolve(vc.openFolder(modalState.outputPath)).catch(function () {});
      }
    });
  }

  async function pickAndProbe() {
    var vc = bridge();
    if (!vc || typeof vc.pick !== 'function') return false;
    var status = $('vcModalStatus');
    try {
      var r = await vc.pick();
      if (!r || r.canceled || !r.filePath) return false;
      modalState.filePath = r.filePath;
      modalState.sizeBytes = Number(r.sizeBytes) || 0;
      modalState.probe = null;
      modalState.outputPath = '';
      if ($('vcModalResult')) $('vcModalResult').textContent = '';
      if ($('vcModalOutPath')) $('vcModalOutPath').textContent = '';
      if ($('vcModalOpenFolder')) $('vcModalOpenFolder').hidden = true;
      refreshModalFileInfo();
      if (typeof vc.probe === 'function') {
        if (status) status.textContent = '正在读取视频信息…';
        var p = await vc.probe(modalState.filePath);
        if (p && p.ok) {
          modalState.probe = p;
          if (p.sizeBytes) modalState.sizeBytes = p.sizeBytes;
          if (status) status.textContent = '';
        } else if (status) {
          status.textContent = (p && p.error) ? ('读取信息提示：' + p.error) : '';
        }
        refreshModalFileInfo();
      }
      return true;
    } catch (err) {
      if (status) status.textContent = '选择文件失败：' + ((err && err.message) || String(err));
      return false;
    }
  }

  function buildModalCompressOpts() {
    var presetEl = $('vcModalPreset');
    var preset = (presetEl && presetEl.value) || 'crf-clear';
    var crfEl = $('vcModalCrf');
    var mbEl = $('vcModalTargetMB');
    var dsEl = $('vcModalDownscale');
    var sgEl = $('vcModalStripGrain');
    var opts = {
      inputPath: modalState.filePath,
      preset: preset,
      stripGrain: !!(sgEl && sgEl.checked),
    };
    if (preset === 'target-size') {
      var mb = Number(mbEl && mbEl.value);
      if (!isFinite(mb) || mb <= 0) mb = 50;
      opts.targetMB = Math.min(8192, mb);
      if (modalState.probe && modalState.probe.duration > 0) opts.durationSec = modalState.probe.duration;
    } else {
      var rawCrf = Number(crfEl && crfEl.value);
      if (!isFinite(rawCrf)) rawCrf = preset === 'crf-hevc' ? 26 : 23;
      var lo = preset === 'crf-hevc' ? 20 : 18, hi = preset === 'crf-hevc' ? 36 : 32;
      opts.crf = Math.min(hi, Math.max(lo, Math.round(rawCrf)));
      modalState.crfByPreset[preset] = opts.crf;
    }
    if (dsEl && dsEl.checked && modalState.probe) {
      var w = Number(modalState.probe.width) || 0, h = Number(modalState.probe.height) || 0;
      var longEdge = Math.max(w, h);
      if (w > 0 && h > 0 && longEdge > 1280) {
        var tw, th;
        if (w >= h) { tw = 1280; th = Math.max(2, Math.round((h * 1280 / w) / 2) * 2); }
        else { th = 1280; tw = Math.max(2, Math.round((w * 1280 / h) / 2) * 2); }
        opts.resolution = [tw, th];
      }
    }
    return opts;
  }

  async function startExistingJob() {
    if (modalState.running) return;
    var vc = bridge();
    var status = $('vcModalStatus');
    if (!vc || typeof vc.startFile !== 'function') {
      if (status) status.textContent = '当前环境未接入视频压缩桥（请确认桌面端主进程已注册 vcompress）';
      return;
    }
    if (!modalState.filePath) {
      var picked = await pickAndProbe();
      if (!picked || !modalState.filePath) {
        if (status) status.textContent = '请先选择要压缩的视频文件';
        return;
      }
    }
    var opts = buildModalCompressOpts();
    modalState.running = true;
    modalState.outputPath = '';
    setModalControlsDisabled(true);
    updateModalProgress(0, '准备中');
    if ($('vcModalResult')) $('vcModalResult').textContent = '';
    if ($('vcModalOutPath')) $('vcModalOutPath').textContent = '';
    if ($('vcModalOpenFolder')) $('vcModalOpenFolder').hidden = true;
    if (status) status.textContent = '';
    ensureModalProgressSub();

    try {
      var res = await vc.startFile(opts);
      if (res && res.ok) {
        updateModalProgress(100, '完成');
        if (res.largerThanOriginal) {
          if ($('vcModalResult')) $('vcModalResult').textContent = '压缩后 ' + formatMB(res.outputBytes) + ' 不小于原文件 ' + formatMB(res.originalBytes) + '，已保留原文件';
          if (status) status.textContent = '原文件已足够小，未生成替换文件。';
        } else {
          var origB = Number(res.originalBytes) || modalState.sizeBytes || 0;
          var outB = Number(res.outputBytes) || 0;
          var saved = typeof res.savedPercent === 'number' ? res.savedPercent : Math.round((1 - outB / Math.max(1, origB)) * 100);
          modalState.outputPath = res.outputPath || '';
          if ($('vcModalResult')) {
            $('vcModalResult').textContent = '原 ' + formatMB(origB) + ' → 新 ' + formatMB(outB) + '（节省 ' + Math.round(saved) + '%）';
          }
          if ($('vcModalOutPath')) $('vcModalOutPath').textContent = modalState.outputPath;
          if ($('vcModalOpenFolder')) $('vcModalOpenFolder').hidden = !modalState.outputPath;
          if (status) status.textContent = '压缩完成，原文件未改动。';
        }
      } else if (res && res.cancelled) {
        if ($('vcModalResult')) $('vcModalResult').textContent = '';
        if (status) status.textContent = '已取消压缩';
      } else {
        if (status) status.textContent = '压缩失败：' + ((res && res.error) || '未知错误');
      }
      return res;
    } catch (err) {
      if (status) status.textContent = '压缩异常：' + ((err && err.message) || String(err));
      return { ok: false, error: String(err && err.message || err) };
    } finally {
      modalState.running = false;
      setModalControlsDisabled(false);
      if (!modalState.open && modalState.unsubProgress) {
        try { modalState.unsubProgress(); } catch (_e) {}
        modalState.unsubProgress = null;
      }
    }
  }

  function cancelExistingJob() {
    var vc = bridge();
    if (vc && typeof vc.cancel === 'function') {
      Promise.resolve(vc.cancel()).catch(function () {});
    }
    var status = $('vcModalStatus');
    if (status && modalState.running) status.textContent = '正在取消压缩任务…';
  }

  function openExistingModal() {
    if (!ensureModalBuilt()) return false;
    modalState.open = true;
    var overlay = $('vcModalOverlay');
    if (overlay) overlay.hidden = false;
    ensureModalProgressSub();
    refreshModalFileInfo();
    syncModalPresetUi();
    return true;
  }

  async function closeExistingModal(force) {
    if (modalState.running && !force) {
      var okCancel = true;
      try {
        if (typeof window.confirm === 'function') {
          okCancel = window.confirm('当前有视频压缩任务正在进行。是否取消任务并关闭窗口？\n（选择“取消”则返回弹窗继续等待）');
        }
      } catch (_e) { okCancel = true; }
      if (!okCancel) return false;
      cancelExistingJob();
    }
    modalState.open = false;
    var overlay = $('vcModalOverlay');
    if (overlay) overlay.hidden = true;
    if (!modalState.running && modalState.unsubProgress) {
      try { modalState.unsubProgress(); } catch (_e) {}
      modalState.unsubProgress = null;
    }
    return true;
  }

  /* ------------------------------------------------------------------------ */
  /* 启动与订阅                                                                */
  /* ------------------------------------------------------------------------ */

  var bootDone = false;
  var cmdSubscribed = false;

  function subscribeMenuCommand() {
    if (cmdSubscribed) return;
    var N = (typeof window !== 'undefined') ? window.jzNative : null;
    if (N && typeof N.onCommand === 'function') {
      cmdSubscribed = true;
      N.onCommand(function (name) {
        if (name === 'vcompress-file') openExistingModal();
      });
    }
  }

  function boot() {
    wrapExportMP4();
    subscribeMenuCommand();
    var ok = buildPanel();
    if (!ok && !bootDone) {
      // DOM 尚未就绪时短暂重试（定时器 unref，不阻塞 Node 退出）
      if (!retryTimer) {
        var tries = 0;
        retryTimer = setInterval(function () {
          tries += 1;
          wrapExportMP4();
          if (buildPanel() || tries >= 40) {
            clearInterval(retryTimer);
            retryTimer = null;
          }
        }, 250);
        if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref();
      }
      return;
    }
    if (!bootDone) {
      bootDone = true;
      subscribeAppOnce();
      syncInterval = setInterval(function () {
        wrapExportMP4();
        if (panelMounted) syncFromProject();
      }, 1500);
      if (syncInterval && typeof syncInterval.unref === 'function') syncInterval.unref();
    }
  }

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }
  }

  window.JZ_VIDEO_COMPRESS_UI = {
    boot: boot,
    openExistingModal: openExistingModal,
    closeExistingModal: closeExistingModal,
    pickAndProbe: pickAndProbe,
    startExistingJob: startExistingJob,
    cancelExistingJob: cancelExistingJob,
    isSmokeMode: isSmokeMode,
    wrappedExportMP4: wrappedExportMP4,
    modalState: modalState,
    _stopTimers: function () {
      if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
      if (syncInterval) { clearInterval(syncInterval); syncInterval = null; }
    },
  };
})();
