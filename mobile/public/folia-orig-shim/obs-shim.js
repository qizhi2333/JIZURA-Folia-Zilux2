/* ============================================================================
 * obs-shim.js — 手机端里让「原版 Folia 的 OBS 浏览器源页面」不靠网络 SSE 也能跑
 * ----------------------------------------------------------------------------
 * 原版 Folia 构建产物（core/folia-orig，原封不动拷进 public/folia-orig）在 ?obs=1
 * 时加载 ObsBrowserSourceApp，它只做一件事：new EventSource('/obs/events?token=…')
 * 然后监听 config / clock / audio 三种事件，用它们驱动原版 React+Pixi 渲染器。
 *
 * 安卓 WebView 里没有 Node 主进程、也没有 SSE 服务端，所以这里：
 *   · 在 iframe 文档里、原版模块脚本之前，定义一个最小 EventSource 替身；
 *   · 父页面（JIZURA 移动壳）用 window.postMessage({type:'folia-sse', kind, data}) 把
 *     原版需要的三类事件发进来 → 这里转成标准 MessageEvent 交给原版监听器；
 *   · iframe 一就绪就向父页面发 {type:'folia-sse-hello'}，父页面收到后立刻补发
 *     config（含歌词/主题/模式）+ clock + audio，避免「先发后连」的黑屏。
 *
 * 只在这个 iframe 里生效（文件只从 /folia-orig/ 加载），不影响 JIZURA 主页面。
 * ========================================================================== */
(function (global) {
  'use strict';
  if (global.__JZ_FOLIA_OBS_SHIM__) return;
  global.__JZ_FOLIA_OBS_SHIM__ = true;

  function EventSourceShim(url) {
    this.url = String(url || '');
    this.readyState = 0;            // CONNECTING
    this.withCredentials = false;
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this._listeners = {};
    var self = this;
    global.__jzFoliaSources = global.__jzFoliaSources || [];
    global.__jzFoliaSources.push(self);
    /* 原版 ObsBrowserSourceApp 挂载完成、真的来建 SSE 连接了 —— 此刻通知父页面「可以推流了」。
       （不能更早：DOMContentLoaded / iframe load 都可能早于 React 挂载，那时推来的
       config / clock / audio 会因为没有监听者而丢光，画面停在 "Waiting for Folia playback"。） */
    try { if (global.parent && global.parent !== global) global.parent.postMessage({ type: 'folia-sse-hello' }, '*'); } catch (e) {}
    /* 原版拿到实例后马上赋 onopen/onerror 并 addEventListener('config'|'clock'|'audio')；
       这里异步触发 open，不抢跑。 */
    setTimeout(function () {
      if (self.readyState === 2) return;
      self.readyState = 1;          // OPEN
      try { if (typeof self.onopen === 'function') self.onopen({ type: 'open' }); } catch (e) {}
    }, 0);
  }
  EventSourceShim.CONNECTING = 0;
  EventSourceShim.OPEN = 1;
  EventSourceShim.CLOSED = 2;
  EventSourceShim.prototype.addEventListener = function (type, fn) {
    if (typeof fn !== 'function') return;
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  };
  EventSourceShim.prototype.removeEventListener = function (type, fn) {
    var a = this._listeners[type];
    if (!a) return;
    var i = a.indexOf(fn);
    if (i >= 0) a.splice(i, 1);
  };
  EventSourceShim.prototype.close = function () {
    this.readyState = 2;
    this._listeners = {};
  };
  /** 父页面经 postMessage 调进来：把一类事件分发给原版监听器。 */
  EventSourceShim.prototype.__dispatch = function (kind, dataJson) {
    if (this.readyState === 2) return;
    var evt = { type: kind, data: dataJson, lastEventId: '', origin: global.location ? global.location.origin : '' };
    var direct = kind === 'message' ? this.onmessage : null;
    if (typeof direct === 'function') { try { direct(evt); } catch (e) { console.error('[folia-obs-shim] ' + kind + ' handler', e); } }
    var a = this._listeners[kind];
    if (a) for (var i = 0; i < a.length; i++) { try { a[i](evt); } catch (e2) { console.error('[folia-obs-shim] ' + kind + ' listener', e2); } }
  };

  global.EventSource = EventSourceShim;

  /* 父页面 → iframe：{type:'folia-sse', kind, data}（data 是 JSON 字符串，原样塞进 e.data） */
  global.addEventListener('message', function (ev) {
    var m = ev && ev.data;
    if (!m || typeof m !== 'object' || m.type !== 'folia-sse') return;
    var list = global.__jzFoliaSources || [];
    for (var i = 0; i < list.length; i++) list[i].__dispatch(String(m.kind || ''), String(m.data == null ? 'null' : m.data));
  });

  /* 注意：hello 的发送时机在 EventSource 构造里（见上），不在这里 —— 文档就绪不等于原版已挂监听。 */
})(window);
