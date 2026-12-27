/* ============================================================================
 * core/host.js — 宿主能力契约（HostAdapter）+ 浏览器默认实现（WebHost）+ 探测
 * ----------------------------------------------------------------------------
 * ★ 经典脚本（IIFE 挂 window.JIZURA_HOST），**不得当 ESM 打包**。
 *   加载顺序：mp4-muxer.js → engine.js → host.js → app.js → 壳代码。
 *
 * 约定（见 docs/HOST-BRIDGE.md）：
 *   - 宿主层错误统一 { code, message }；宿主**不得抛出未捕获异常**。
 *   - 用户取消一律用 name === 'AbortError' 的 Error（引擎据此静默处理）。
 *   - 落盘优先级：大文件 MP4 → pickSaveTarget() 流式；小文件 → saveFile()。
 *   - 一切平台能力（文件、分享、通知、唤醒、存储、时钟）都必须经 host，
 *     使 core/app.js 保持 DOM-free / 平台无关。
 * ========================================================================== */
(function () {
  'use strict';

  var HOST_NS = (window.JIZURA_HOST = window.JIZURA_HOST || {});

  /** 构造一个标准化的 AbortError（用户取消）。 */
  function abortError(msg) {
    var e = new Error(msg || 'The user aborted a request.');
    e.name = 'AbortError';
    return e;
  }

  /** 把任意 chunk 规整为 Uint8Array（WritableStreamLike.write 用）。 */
  function toBytes(chunk) {
    if (chunk instanceof Uint8Array) return chunk;
    if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
    if (typeof Blob !== 'undefined' && chunk instanceof Blob) return chunk.arrayBuffer().then(function (b) { return new Uint8Array(b); });
    if (ArrayBuffer.isView(chunk)) return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    throw new TypeError('pickSaveTarget.write: 不支持的 chunk 类型');
  }

  /** 内存存储（无 localStorage 时的兜底；也用于 Node 冒烟）。 */
  function createMemoryStorage() {
    var m = Object.create(null);
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; },
      kind: 'memory'
    };
  }

  /** localStorage 存储（可用则用，否则回退内存）。 */
  function createWebStorage() {
    try {
      var t = '__jz_probe__';
      window.localStorage.setItem(t, '1');
      window.localStorage.removeItem(t);
      return {
        getItem: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
        setItem: function (k, v) { try { window.localStorage.setItem(k, String(v)); } catch (e) { /* 配额/隐私模式：静默 */ } },
        removeItem: function (k) { try { window.localStorage.removeItem(k); } catch (e) {} },
        kind: 'localStorage'
      };
    } catch (e) {
      return createMemoryStorage();
    }
  }

  /**
   * WebHost —— 纯浏览器默认实现（桌面 legacy UI 在 Electron 里由 jizuraHost 覆盖）。
   * 满足 HostAdapter 契约。
   */
  function createWebHost(opts) {
    opts = opts || {};
    var storage = opts.storage || createWebStorage();

    var host = {
      kind: 'web',

      /** 小文件一次性落盘：<a download>。返回 'saved' | 'declined'。 */
      saveFile: function (name, blob) {
        /* ★ Capacitor 原生容器（Android WebView）里，blob URL 的 <a download> **没有下载处理器**：
           点击不写任何文件，旧实现却返回 'saved' —— 这正是用户看到「提示保存成功、却找不到文件」的根因。
           故原生环境**如实返回 'declined'**，让上层（mobile nativeSave）改走真实原生保存链路（JizuraSaver）。
           桌面端（Electron）的 <a download> 由壳接管、真能落盘，不受影响，仍返回 'saved'。 */
        var cap = typeof window !== 'undefined' && window.Capacitor;
        if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
          return Promise.resolve('declined');
        }
        try {
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = name || 'download';
          a.rel = 'noopener';
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} if (a.parentNode) a.parentNode.removeChild(a); }, 1000);
          return Promise.resolve('saved');
        } catch (e) {
          return Promise.resolve('declined');
        }
      },

      /** 流式落盘目标（大文件 MP4）。浏览器优先原生 FSA；不支持返回 null → 引擎回退 BlockStore。 */
      pickSaveTarget: function (name, mime) {
        /* ★ Capacitor 原生容器（Android WebView）里 showSaveFilePicker **存在但不可用**：
           能力检查能通过，真正调用时被系统拒绝并抛 AbortError。
           旧实现在下面 .catch 里把它重抛成 abortError()，导致导出在开始编码前就崩
           （用户看到「进度浮层闪一下、没导出」）。
           所以这里直接返回 null，让引擎走 BlockStore 回退 —— 宁可多占内存，也不能崩。 */
        var cap = window.Capacitor;
        if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return Promise.resolve(null);
        if (typeof window.showSaveFilePicker !== 'function') return Promise.resolve(null);
        var types = mime ? [{ description: mime, accept: (function () { var o = {}; o[mime] = ['.mp4', '.bin']; return o; })() }] : undefined;
        return window.showSaveFilePicker({ suggestedName: name, types: types })
          .then(function (hnd) {
            return {
              name: hnd.name,
              createWritable: function () {
                return hnd.createWritable().then(function (w) {
                  return {
                    write: function (chunk) { return w.write(chunk); },
                    seek: function (pos) { return w.seek(pos); },
                    truncate: function (size) { return w.truncate(size); },
                    close: function () { return w.close(); },
                    abort: function () { return w.abort(); }
                  };
                });
              }
            };
          })
          .catch(function (e) {
            if (e && e.name === 'AbortError') throw abortError();
            return null;
          });
      },

      /** 打开文件（项目 .json / LRC / 音频）。取消返回 null。 */
      openFile: function (accept) {
        return new Promise(function (resolve) {
          try {
            var inp = document.createElement('input');
            inp.type = 'file';
            if (accept) inp.accept = accept;
            inp.style.display = 'none';
            document.body.appendChild(inp);
            var done = false;
            var finish = function (f) { if (done) return; done = true; if (inp.parentNode) inp.parentNode.removeChild(inp); resolve(f || null); };
            inp.addEventListener('change', function () { finish(inp.files && inp.files[0] || null); });
            inp.addEventListener('cancel', function () { finish(null); });
            inp.click();
          } catch (e) { resolve(null); }
        });
      },

      /** 系统分享面板（移动端第③级落点）。返回 false 表示不支持。 */
      shareFile: function (file) {
        try {
          if (!navigator.canShare || !navigator.share || !navigator.canShare({ files: [file] })) return Promise.resolve(false);
          return navigator.share({ files: [file] }).then(function () { return true; }).catch(function () { return false; });
        } catch (e) { return Promise.resolve(false); }
      },

      /** 导出完成通知。 */
      notify: function (title, body) {
        try {
          if (typeof Notification === 'undefined') return;
          if (Notification.permission === 'granted') new Notification(title, { body: body });
          else if (Notification.permission !== 'denied') Notification.requestPermission();
        } catch (e) {}
      },

      /** 保持屏幕唤醒。返回 { release() } 或 null。 */
      keepAwake: function () {
        try {
          if (!navigator.wakeLock) return Promise.resolve(null);
          return navigator.wakeLock.request('screen').then(function (sentinel) {
            return { release: function () { try { return Promise.resolve(sentinel.release()); } catch (e) { return Promise.resolve(); } } };
          }).catch(function () { return null; });
        } catch (e) { return Promise.resolve(null); }
      },

      /** 最近项目：浏览器无原生最近文件，返回空。 */
      recent: function () { return Promise.resolve([]); },
      addRecent: function () { return Promise.resolve(); },

      /** 平台无关存储（core/app.js 的持久化经此）。 */
      storage: storage
    };
    return host;
  }

  /**
   * probeHost —— 探测当前运行环境，返回 { kind, host }。
   * 优先使用壳预置的 window.jizuraHost（Electron preload 注入）/ Capacitor。
   */
  function probeHost() {
    if (window.jizuraHost && typeof window.jizuraHost.saveFile === 'function') {
      return { kind: 'electron', host: window.jizuraHost };
    }
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      if (window.JIZURA_CAP_HOST) return { kind: 'capacitor', host: window.JIZURA_CAP_HOST };
    }
    return { kind: 'web', host: createWebHost() };
  }

  HOST_NS.abortError = abortError;
  HOST_NS.toBytes = toBytes;
  HOST_NS.createMemoryStorage = createMemoryStorage;
  HOST_NS.createWebStorage = createWebStorage;
  HOST_NS.createWebHost = createWebHost;
  HOST_NS.probeHost = probeHost;
  HOST_NS.WebHost = createWebHost;   // 兼容别名
})();
