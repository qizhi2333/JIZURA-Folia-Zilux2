/* ============================================================================
 * desktop/renderer/statusbar.js — 底部 22px 状态栏
 * ----------------------------------------------------------------------------
 * 显示（T02 完成判据②）：
 *   · 引擎就绪状态
 *   · J.pickVideoCodec 协商结果（如「H.264 High」；不可用则显式原因）
 *   · 写入模式：流式直写（showSaveFilePicker 注入成功）or 内存 BlockStore
 * 另：把 TAP 提示、导出进度、忙状态同步到右端，方便自动化断言读取。
 *
 * ★ 经典脚本。加载在 desktop-host.js 之后（此时 window.JIZURA_DESKTOP 已就绪）。
 * ========================================================================== */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var D = window.JIZURA_DESKTOP || {};
  var host = D.host;
  var api = D.api || window.JIZURA_APP;
  var J = window.J;

  function set(id, text) { var el = $(id); if (el) el.textContent = text; }

  /* 品牌区版本号：与安装包版本保持一致（来自 package.json，经 preload.meta 透出） */
  (function () {
    var el = $('brandVer');
    if (!el) return;
    var v = (window.jzNative && window.jzNative.meta && window.jzNative.meta.appVersion) || '';
    el.textContent = v ? ('v' + v) : '';
  })();

  /* 引擎就绪 + 写入模式：立即（同步）可判定 */
  set('jzStatEngine', '引擎：就绪 · ' + (J && J.version ? ('v' + J.version) : 'v1.0.0'));
  var streaming = typeof window.showSaveFilePicker === 'function';
  set('jzStatWrite', '写入：' + (streaming ? '流式直写（系统保存对话框）' : '内存 BlockStore（回退）'));
  document.documentElement.setAttribute('data-jz-write', streaming ? 'stream' : 'memory');

  /* 编码器协商：慢，等首帧之后再问，避免阻塞启动 */
  function codecNote() {
    if (!J || typeof J.pickVideoCodec !== 'function' || !api || !api.state || !api.state.project) return;
    var proj = api.state.project;
    var size = J.outputSize(proj);
    Promise.resolve(J.pickVideoCodec(size[0], size[1], proj.fps, 12e6)).then(function (vc) {
      if (vc) set('jzStatCodec', '编码器：' + vc.label + '（' + size[0] + '×' + size[1] + ' / ' + proj.fps + 'fps）');
      else set('jzStatCodec', '编码器：不可用（WebCodecs 缺失——请改用 PNG 序列）');
    }).catch(function () { set('jzStatCodec', '编码器：检测失败'); });
  }

  function afterReady() {
    if (window.requestIdleCallback) requestIdleCallback(codecNote, { timeout: 2000 });
    else setTimeout(codecNote, 700);

    // 项目变化（分辨率/fps 变）时刷新编码器信息，节流 400ms
    var t = 0;
    if (api && api.subscribe) {
      api.subscribe(function () {
        clearTimeout(t);
        t = setTimeout(codecNote, 400);
      });
    }
  }

  if (document.readyState === 'complete') setTimeout(afterReady, 0);
  else window.addEventListener('load', function () { setTimeout(afterReady, 0); }, { once: true });

  /* 暴露：供冒烟/自动化读取状态文本 */
  window.JIZURA_STATUS = {
    engine: function () { var e = $('jzStatEngine'); return e ? e.textContent : ''; },
    codec: function () { var e = $('jzStatCodec'); return e ? e.textContent : ''; },
    write: function () { var e = $('jzStatWrite'); return e ? e.textContent : ''; },
    streaming: streaming
  };
})();
