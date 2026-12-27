/* ============================================================================
 * desktop/renderer/desktop-host.js — 桌面壳：宿主适配 + 视图接线 + 启动
 * ----------------------------------------------------------------------------
 * 职责（T02）：
 *   1. 桌面 HostAdapter：把 preload 注入的 window.jizuraHost 补齐为 §3.3 契约；
 *      不完整时回退 WebHost（保证任何协议/环境下都能跑）。
 *   2. 补丁⑤：把引擎的 J.saveFile 包一层走宿主（系统保存对话框），
 *      使 PNG ZIP / LRC / WAV / JSON 等小文件不再走 <a download>。
 *   3. 视图钩子接线：控制器只发信号，本文件把它们接到 legacy-ui.js 暴露的
 *      window.JIZURA_UI 视图原语上（DOM / 画布 / 音频都留在 legacy-ui 里）。
 *   4. 调 JIZURA_APP.init(...) 一次，然后派发 jizura:host-ready 触发 legacy-ui 的 boot()。
 *   5. 冒烟驱动：URL 带 ?smoke=1 时，自动跑一次小分辨率短时长、固定种子的
 *      MP4 导出（走真实落盘桥），把结果回传主进程（#7 要求）。
 *
 * ★ 经典脚本，非 ESM。加载顺序：… → legacy-ui.js → desktop-host.js → statusbar.js
 * ========================================================================== */
(function () {
  'use strict';

  var A = window.JIZURA_APP;
  var UI = window.JIZURA_UI;
  var NS = window.JIZURA_HOST || {};
  if (!A) throw new Error('desktop-host.js: core/app.js 未加载');
  if (!UI) throw new Error('desktop-host.js: legacy-ui.js 未加载（视图原语缺失）');

  /* ------------------------------------------------------------------ 小工具 */
  var $ = function (id) { return document.getElementById(id); };
  function ipc() { return window.jzNative || null; }            // preload 注入的裸 IPC 桥

  /* ============================================================ 主世界原生桥
   * ★ 关键：File System Access 对象必须在**主世界**构造。
   *   mp4-muxer 的 FileSystemWritableFileStreamTarget 构造时会做
   *     if (!(stream instanceof FileSystemWritableFileStream)) throw TypeError
   *   contextBridge 跨隔离世界会丢原型链，故预加载只给 IPC，主世界在此造实例。
   *   详见 docs/HOST-BRIDGE.md §3.4 与回传说明。 */
  function ensureFwsCtor() {
    if (typeof window.FileSystemWritableFileStream === 'function') return window.FileSystemWritableFileStream;
    // 非安全上下文下该构造器可能缺失：定义占位类，让 instanceof 守卫可过（不改引擎）。
    try {
      window.FileSystemWritableFileStream = class FileSystemWritableFileStream {};
      return window.FileSystemWritableFileStream;
    } catch (e) { return null; }
  }

  /** 造一个「像 FileSystemWritableFileStream」的写句柄，方法全部桥到主进程。
   *  ★ 关键：必须把 IPC 调用**串行化**。mp4-muxer 的 StreamTarget 是 fire-and-forget
   *    调 write()（chunkSize=8MB，小视频整段在内存里缓冲，直到 finalize 才 flush），
   *    而引擎紧接着 `await file.close()`。若不排队，close 会先到主进程、把会话删掉，
   *    随后的 flush 写入就会“会话不存在”→ 得到 0 字节文件（实测踩过）。
   *    真·FileSystemWritableFileStream 内部也有同样的写队列语义。 */
  function makeWritable(id) {
    var Ctor = ensureFwsCtor();
    var w = Ctor ? Object.create(Ctor.prototype) : {};
    var chain = Promise.resolve();
    function enqueue(fn) { chain = chain.then(fn, fn); return chain; }

    w.write = function (chunk, opts) {
      var N = window.jzNative;
      // mp4-muxer 走 WritableStream 的 command 形式：{type:'write',data,position}
      if (chunk && typeof chunk === 'object' && typeof chunk.type === 'string') {
        if (chunk.type === 'write') return enqueue(function () { return N.write(id, chunk.data, chunk.position); });
        if (chunk.type === 'seek') return enqueue(function () { return N.seek(id, chunk.position); });
        if (chunk.type === 'truncate') return enqueue(function () { return N.truncate(id, chunk.size); });
        return Promise.resolve();
      }
      var pos = (opts && typeof opts.position === 'number') ? opts.position : null;
      return enqueue(function () { return N.write(id, chunk, pos); });
    };
    w.seek = function (p) { return enqueue(function () { return window.jzNative.seek(id, p); }); };
    w.truncate = function (s) { return enqueue(function () { return window.jzNative.truncate(id, s); }); };
    w.close = function () { return enqueue(function () { return window.jzNative.close(id); }); };
    w.abort = function () { return enqueue(function () { return window.jzNative.abort(id); }); };
    return w;
  }

  function installNativeBridges() {
    var N = window.jzNative;
    if (!N) return false;                       // 无 Electron 桥（纯浏览器打开）→ WebHost 兜底

    window.showSaveFilePicker = function (opts) {
      opts = opts || {};
      return Promise.resolve(N.pickSave({ suggestedName: opts.suggestedName, types: opts.types }))
        .then(function (r) {
          if (!r || !r.id) { var e = new Error('The user aborted a request.'); e.name = 'AbortError'; throw e; }
          return { kind: 'file', name: r.name, createWritable: function () { return Promise.resolve(makeWritable(r.id)); } };
        });
    };

    window.jizuraHost = {
      kind: 'electron',
      saveFile: function (name, blob) {
        var p = (blob && typeof blob.arrayBuffer === 'function') ? blob.arrayBuffer() : Promise.resolve(blob);
        return Promise.resolve(p).then(function (ab) {
          var u8 = (ab instanceof Uint8Array) ? ab : new Uint8Array(ab);
          return N.saveFile(name, u8, blob && blob.type);
        }).then(function (r) { return r === 'saved' ? 'saved' : 'declined'; }).catch(function () { return 'declined'; });
      },
      pickSaveTarget: function (name, mime) {
        var types = mime ? [{ description: mime, accept: (function () { var o = {}; o[mime] = ['.mp4', '.bin']; return o; })() }] : undefined;
        return window.showSaveFilePicker({ suggestedName: name, types: types })
          .then(function (hnd) { return { name: hnd.name, createWritable: function () { return hnd.createWritable(); } }; })
          .catch(function (e) { if (e && e.name === 'AbortError') throw e; return null; });
      },
      openFile: function (accept) {
        return Promise.resolve(N.openFile(accept)).then(function (r) {
          if (!r) return null;
          return new File([new Uint8Array(r.bytes)], r.name, { type: r.type || '' });
        }).catch(function () { return null; });
      },
      shareFile: function () { return Promise.resolve(false); },
      notify: function (title, body) { try { N.notify(title, body); } catch (e) {} },
      keepAwake: function () { return Promise.resolve(null); },   // 引擎已内建 wakeLock
      recent: function () { return Promise.resolve(N.recent()).catch(function () { return []; }); },
      addRecent: function (path, name) { return Promise.resolve(N.addRecent(path, name)).catch(function () {}); },
      storage: (NS.createWebStorage ? NS.createWebStorage() : NS.createMemoryStorage())
    };
    return true;
  }

  var nativeReady = installNativeBridges();

  /* ============================================================ HostAdapter */
  /**
   * 桌面宿主：优先用 preload 注入的 window.jizuraHost（真·系统对话框 + 定位写），
   * 缺失或接口不全时，用 host.js 的 WebHost 兜底（<a download> + will-download）。
   */
  function makeDesktopHost() {
    var injected = window.jizuraHost;
    var base = (NS.createWebHost ? NS.createWebHost() : null);

    // 注入的宿主若已满足契约，直接用；否则与 WebHost 合并补齐缺失方法。
    var host = injected && typeof injected.saveFile === 'function' && typeof injected.pickSaveTarget === 'function'
      ? injected
      : Object.assign({}, base, injected || {});

    // 缺 openFile：用隐藏 <input type=file> 现做（legacy-ui 自身用 input，但控制器也可能调）
    if (typeof host.openFile !== 'function') {
      host.openFile = function (accept) {
        return new Promise(function (resolve) {
          try {
            var inp = document.createElement('input');
            inp.type = 'file';
            if (accept) inp.accept = accept;
            inp.style.display = 'none';
            document.body.appendChild(inp);
            var done = false;
            var fin = function (f) { if (done) return; done = true; if (inp.parentNode) inp.parentNode.removeChild(inp); resolve(f || null); };
            inp.addEventListener('change', function () { fin(inp.files && inp.files[0] || null); });
            inp.addEventListener('cancel', function () { fin(null); });
            inp.click();
          } catch (e) { resolve(null); }
        });
      };
    }
    if (typeof host.kind !== 'string') host.kind = 'electron';
    if (!host.storage) host.storage = NS.createWebStorage ? NS.createWebStorage() : NS.createMemoryStorage();

    host.__desktop = true;
    return host;
  }

  var host = makeDesktopHost();

  /* ------------------------------------------------- 补丁⑤：J.saveFile 走宿主 */
  var engineSaveFile = window.J && window.J.saveFile;
  if (window.J) {
    window.J.saveFile = function (filename, data) {
      var blob = (data instanceof Blob) ? data : new Blob([data]);
      if (host && typeof host.saveFile === 'function') {
        return Promise.resolve(host.saveFile(filename, blob)).then(function (r) {
          return r === 'declined' ? 'declined' : 'saved';
        }).catch(function () { return 'declined'; });
      }
      // 宿主异常时退回引擎原实现，绝不因落盘桥故障而阻断导出
      return engineSaveFile ? engineSaveFile(filename, data) : Promise.resolve('declined');
    };
  }

  /* ============================================================ 视图钩子接线 */
  function busyText(m) {
    var el = $('jzBusy');
    if (!el) return;
    if (m) { el.textContent = String(m); el.hidden = false; } else el.hidden = true;
  }

  var pendingDepth = null;      // init 阶段先于首个 plan 到达的 depth，暂存到 onPlan 再应用

  var view = {
    /* 基础 8 个 */
    onPlan: function () {
      UI.afterPlan();
      // init() 的顺序是 onProject → onLyrics → onDepth → replan，
      // 而 setMode→sizeViewport() 依赖 S.plan。故把 init 阶段的 depth 暂存，等首个 plan 到位再应用。
      if (pendingDepth != null) { var d = pendingDepth; pendingDepth = null; try { UI.setMode(d); } catch (e) {} }
    },
    onTime: function () { UI.onTime(); },
    onSeek: function () { UI.repositionAudio(); UI.onTime(); },   // 不连续跳转：重定位音频 + 刷新时间码
    onPlaying: function (playing) { UI.onPlaying(playing); },
    onProject: function () { UI.syncUI(); },
    onExportProgress: function () { /* legacy-ui 的 runExport 自带进度条，此处无需重复 */ },
    onToast: function (m, cols) { UI.toast(m, cols); },
    onDepth: function (d) { if (A.state && A.state.plan) UI.setMode(d); else pendingDepth = d; },
    onHostReady: function () { /* init 内部；启动由本文件末尾派发 jizura:host-ready 负责 */ },
    /* 扩展 9 个 */
    onBusy: function (m) { busyText(m); },
    onHistory: function () { UI.updateHist(); },
    onEditStack: function () { UI.updateEditBtns(); },
    onTap: function (tap) { UI.renderTap(tap); },
    onAudio: function (a, name, note) { UI.renderAudio(a, name, note); },
    onLyrics: function (text) { var el = $('lyrics'); if (el && el.value !== text) el.value = text; },
    onSelection: function () { UI.afterSelection(); },
    onRestartPreview: function () { UI.restartPreview(); },
    onFontsLoaded: function () { UI.afterFonts(); },
  onWatermark: function () { if (window.__JZ_WM) window.__JZ_WM.rebuild(); },
    onAfterReset: function () { UI.afterReset(); }
  };

  /* ============================================================ 菜单命令映射 */
  /**
   * 主进程菜单 → 渲染进程。优先复用原 UI 的按钮（走它自己的确认/流程），
   * 无按钮的（保存/撤销/一键随机等）直接调共享控制器动作。
   */
  function handleCommand(name, arg) {
    var btn = function (id) { var el = $(id); if (el && !el.disabled) el.click(); };
    switch (name) {
      case 'open': btn('fileProject'); break;
      case 'save': A.actions.saveProject(); break;
      case 'export-ae': A.actions.saveAePlan(); break;
      case 'reset': btn('btnReset'); break;                       // 走原「初始化」二次确认对话框
      case 'undo': A.actions.undo(); break;
      case 'redo': A.actions.redo(); break;
      case 'clear-lyrics': A.actions.clearLyrics(); break;
      case 'mode-easy': UI.setMode('easy'); break;
      case 'mode-pro': UI.setMode('pro'); break;
      case 'zoom-in': btn('tlIn'); break;
      case 'zoom-out': btn('tlOut'); break;
      case 'zoom-fit': btn('tlFit'); break;
      case 'tl-reset': if (window.JZ_TIMELINE) window.JZ_TIMELINE.reset(); break;
      case 'play': A.actions.toggle(); break;
      case 'omakase': A.actions.omakase(); break;
      case 'shuffle': A.actions.shuffle(); break;
      case 'hist-prev': A.actions.histPrev(); break;
      case 'hist-next': A.actions.histNext(); break;
      case 'tap': btn('btnTap'); break;
      case 'export-mp4': btn('btnMP4'); break;
      case 'export-mp4-file': btn('btnMP4File'); break;
      case 'export-png': btn('btnPNG'); break;
      case 'export-pnga': btn('btnPNGA'); break;
      case 'export-pngl': btn('btnPNGL'); break;
      case 'export-lrc': btn('btnLRC'); break;
      case 'terms': var t = document.querySelector('.terms-open'); if (t) t.click(); break;
      case 'tour': btn('btnTour'); break;
      case 'load-project-json': try { A.actions.loadProject(arg); UI.syncUI(); } catch (e) { UI.toast('无法打开项目'); } break;
      case 'toast': UI.toast(arg); break;
    case 'live-stream': if (window.JZ_LIVE_STREAM) window.JZ_LIVE_STREAM.togglePanel(true); break;
    case 'open-updater': if (window.JZ_UPDATER_UI) window.JZ_UPDATER_UI.open(); break;
    case 'asr-models': if (window.NTASR) window.NTASR.open(); break;
      default: break;
    }
  }
  if (window.jzNative && typeof window.jzNative.onCommand === 'function') window.jzNative.onCommand(handleCommand);

  /* ============================================================ 拖拽入窗打开（P0-7）
   * 把文件拖进窗口即加载，按扩展名路由：
   *   .json               → 打开项目（A.actions.loadProject —— 与菜单「打开」同一条通路）
   *   .lrc / .txt         → 载入歌词（A.actions.loadLrc，自动识别 LRC 时间前缀）
   *   .mp3/.wav/.m4a/…    → 载入音频（A.actions.loadAudioFile，直接传 File 对象）
   * ★ 必须 preventDefault：
   *     - dragover 不拦截 → 浏览器不允许放下；
   *     - drop 不拦截     → Electron 会导航到被拖入的文件（离开应用界面）。
   * ★ Electron 44 已移除 File.path：真实路径经 preload 的 jzNative.pathForFile（webUtils）。
   */
  var DROP_JSON_RE = /\.json$/i;
  var DROP_LRC_RE = /\.(lrc|txt)$/i;
  var DROP_AUDIO_RE = /\.(mp3|wav|m4a|flac|ogg|aac)$/i;

  /** 按文件名判定拖入类型：'project' | 'lyrics' | 'audio' | ''（不可识别）。 */
  function dropKind(name) {
    var n = String(name || '');
    if (DROP_JSON_RE.test(n)) return 'project';
    if (DROP_LRC_RE.test(n)) return 'lyrics';
    if (DROP_AUDIO_RE.test(n)) return 'audio';
    return '';
  }

  /** 从 DataTransfer 收集 File 对象（优先 .files；兼容仅有 items 的场景）。 */
  function filesFromDataTransfer(dt) {
    var out = [];
    if (!dt) return out;
    try {
      if (dt.files && dt.files.length) { for (var i = 0; i < dt.files.length; i++) out.push(dt.files[i]); return out; }
    } catch (e) { /* 忽略 */ }
    try {
      if (dt.items) {
        for (var j = 0; j < dt.items.length; j++) {
          var it = dt.items[j];
          if (it && it.kind === 'file' && typeof it.getAsFile === 'function') { var f = it.getAsFile(); if (f) out.push(f); }
        }
      }
    } catch (e2) { /* 忽略 */ }
    return out;
  }

  /** 取拖入 File 的真实路径（Electron 44：经 preload 的 webUtils.getPathForFile）。 */
  function dropFilePath(file) {
    try {
      var N = window.jzNative;
      if (N && typeof N.pathForFile === 'function') return N.pathForFile(file) || '';
    } catch (e) { /* 忽略 */ }
    return '';
  }

  /**
   * 路由一次拖拽：取**第一个可识别**的文件按类型处理（多文件时忽略其余，避免互相覆盖、绝不抛错）。
   * 独立函数、不依赖 DOM 事件对象，便于测试（见 tools/qa-probe/main.cjs）。
   * @param {FileList|File[]} files
   * @returns {Promise<{handled:number, kind:string, name:string}>}
   */
  function routeDrop(files) {
    var list = Array.prototype.slice.call(files || []);
    var pick = null, kind = '';
    for (var i = 0; i < list.length; i++) {
      var k = dropKind(list[i] && list[i].name);
      if (k) { pick = list[i]; kind = k; break; }
    }
    if (!pick) {
      if (list.length) UI.toast('拖入的文件类型不支持（可用：.json / .lrc / .txt / 音频）');
      return Promise.resolve({ handled: 0, kind: '', name: '' });
    }
    var name = pick.name || '';
    return Promise.resolve()
      .then(function () {
        if (kind === 'project') {
          return pick.text().then(function (text) {
            A.actions.loadProject(JSON.parse(text));      // 与 handleCommand('load-project-json') 同一动作
            UI.syncUI();
            var p = dropFilePath(pick);                   // 真实路径 → 记入「最近项目」
            var N = window.jzNative;
            if (p && N && typeof N.addRecent === 'function') { try { N.addRecent(p, name); } catch (e) { /* 忽略 */ } }
          });
        }
        if (kind === 'lyrics') return pick.text().then(function (text) { A.actions.loadLrc(text); });
        if (kind === 'audio') return Promise.resolve(A.actions.loadAudioFile(pick));   // File 对象直传，无需路径
        return null;
      })
      .then(function () { return { handled: 1, kind: kind, name: name }; })
      .catch(function (err) {
        UI.toast('无法打开拖入的文件：' + ((err && err.message) ? err.message : String(err)));
        return { handled: 0, kind: kind, name: name, error: true };
      });
  }

  /* ---- 「拖到这里」视觉提示（纯 JS 创建，不改 index.html） ---- */
  var dropHintEl = null, dropDepth = 0;
  function showDropHint(on) {
    if (on) {
      if (!dropHintEl) {
        dropHintEl = document.createElement('div');
        dropHintEl.id = 'jzDropHint';
        dropHintEl.textContent = '拖到这里打开（.json / .lrc / .txt / 音频）';
        dropHintEl.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;' +
          'display:flex;align-items:center;justify-content:center;text-align:center;' +
          'background:var(--jz-scrim);color:var(--accent);font:600 22px/1.5 var(--ui);' +
          'border:3px dashed var(--accent);pointer-events:none;backdrop-filter:blur(2px);';
        (document.body || document.documentElement).appendChild(dropHintEl);
      }
      dropHintEl.hidden = false;
    } else if (dropHintEl) { dropHintEl.hidden = true; }
  }

  function installDropTarget() {
    document.addEventListener('dragenter', function (e) { e.preventDefault(); dropDepth++; showDropHint(true); }, true);
    document.addEventListener('dragover', function (e) {
      e.preventDefault();
      try { if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* 忽略 */ }
      showDropHint(true);
    }, true);
    document.addEventListener('dragleave', function (e) {
      e.preventDefault();
      dropDepth = Math.max(0, dropDepth - 1);
      if (dropDepth === 0) showDropHint(false);
    }, true);
    document.addEventListener('drop', function (e) {
      e.preventDefault();                                  // ★ 否则 Electron 导航到被拖入的文件
      dropDepth = 0; showDropHint(false);
      var files = filesFromDataTransfer(e.dataTransfer);
      if (files.length) routeDrop(files);
    }, true);
  }
  installDropTarget();

  /* ============================================================ 初始化 + 启动 */
  var storage = host.storage || (NS.createWebStorage ? NS.createWebStorage() : NS.createMemoryStorage());

  A.init({ shell: 'desktop', host: host, storage: storage, view: view });

  // 通知 legacy-ui 的 boot()：宿主已就绪，可以绑定事件、进入预览
  window.dispatchEvent(new CustomEvent('jizura:host-ready', { detail: { host: host } }));

  /* 暴露给 statusbar.js / 调试 / QA 探针 */
  window.JIZURA_DESKTOP = {
    host: host, view: view, api: A,
    dropKind: dropKind, routeDrop: routeDrop, filesFromDataTransfer: filesFromDataTransfer
  };
  /* ============================================================ 冒烟驱动 (#7) */
  /**
   * 用 URL 参数控制，避免任何常驻副作用：
   *   ?smoke=1[&smokeFps=24][&smokeRes=720][&smokeSeed=12345][&smokeLines=2]
   * 流程：构造固定项目 → replan → 通过真实落盘桥（showSaveFilePicker→IPC）导出 MP4
   *       → 把 {ok, codec, ms, name} 回传主进程 jz:smoke-done，由主进程统计大小/sha256。
   */
  function runSmoke() {
    var q = new URLSearchParams(location.search);
    if (q.get('smoke') !== '1') return;
    /* ★ Folia 端到端参数：在 loadProject 之后应用（否则会被重置掉） */
    var smokeFolia = q.get('smokeFolia');
    var res = parseInt(q.get('smokeRes') || '720', 10);
    var fps = parseInt(q.get('smokeFps') || '24', 10);
    var seed = parseInt(q.get('smokeSeed') || '20261005', 10);
    var nLines = Math.max(1, parseInt(q.get('smokeLines') || '2', 10));

    // 固定歌词：逐字节可复现（同种子 + 同参数 → 逐帧一致）
    var lines = [];
    for (var i = 0; i < nLines; i++) lines.push('冒烟测试第' + (i + 1) + '行');

    // 用控制器载入一个干净、确定性的项目
    A.actions.loadProject({
      lyrics: lines.join('\n'),
      title: 'JZ-SMOKE',
      artist: 'engine',
      seed: seed,
      res: res,
      fps: fps,
      aspect: '16:9',
      includeAudio: false,          // 无音频：缩短时长、去除音频编码不确定性
      quality: 'standard'
    });
    // 关掉音频/字体等不确定性来源：范围=全曲
    A.actions.replan();

    /* ★ Folia 端到端：把刚载入的项目切到指定 Folia 模式，验证渲染层真的进了编码器 */
    if (smokeFolia) {
      try {
        var jf = window.J;
        if (jf && jf.FOLIA && jf.FOLIA.MODES[smokeFolia]) {
          var PF = A.state.project;
          PF.mode = 'folia';
          PF.foliaMode = smokeFolia;
          PF.foliaParams = jf.FOLIA.defaultParams(smokeFolia);
          var defF = jf.FOLIA.MODES[smokeFolia];
          if (defF.palettes && defF.palettes.length) PF.foliaPalette = defF.palettes[0];
          PF.foliaSeed = seed;
          A.actions.replan();
          console.log('[smoke] folia mode=' + smokeFolia + ' attached=' + !!(A.state.plan && A.state.plan.folia));
        } else {
          console.log('[smoke] folia mode missing: ' + smokeFolia);
        }
      } catch (e) { console.warn('[smoke] folia switch failed', e); }
    }

    var t0 = performance.now();
    var J = window.J;

    function log() {
      try { console.log.apply(console, ['[smoke]'].concat(Array.prototype.slice.call(arguments))); } catch (e) {}
    }
    /* Folia 面板探针：让父进程验证面板真的挂载（不依赖 devtools） */
    try {
      if (window.__JZ_FOLIA_PROBE) console.log('JZ_FOLIA_PROBE ' + JSON.stringify(window.__JZ_FOLIA_PROBE));
      else console.log('JZ_FOLIA_PROBE ' + JSON.stringify({ panel: false, reason: 'probe missing' }));
    } catch (e) {}
    log('start', { res: res, fps: fps, seed: seed, lines: nLines, hidden: document.hidden, secure: window.isSecureContext });

    function report(payload) {
      if (done) return; done = true;
      var done2 = { ok: !!payload.ok, codec: payload.codec || '', ms: Math.round(performance.now() - t0), name: payload.name || '', error: payload.error || '' };
      log('result', done2);
      var br = ipc();
      if (br && br.smokeDone) br.smokeDone(done2);
      else window.dispatchEvent(new CustomEvent('jz:smoke-done', { detail: done2 }));
    }
    var done = false;
    // 看门狗：软件编码可能很慢；给足 8 分钟后判超时，绝不无限挂起
    setTimeout(function () { report({ ok: false, error: 'timeout' }); }, 480000);

    try {
      if (typeof window.showSaveFilePicker !== 'function') { report({ ok: false, error: 'showSaveFilePicker 未注入（canPickFile=false）' }); return; }
      // 先探测编码器（诊断用）：把可用/不可用原因打到主进程
      Promise.resolve(J.videoAttempts ? J.videoAttempts(1280, 720, fps, 8e6) : null).then(function (att) {
        log('videoAttempts', att ? att.map(function (a) { return a.label + '/' + a.hw; }) : att);
      }).catch(function (e) { log('videoAttempts error', String(e && e.message || e)); });

      window.showSaveFilePicker({ suggestedName: 'JZ-SMOKE.mp4', types: [{ description: 'MP4', accept: { 'video/mp4': ['.mp4'] } }] })
        .then(function (hnd) { log('picked', hnd.name); return hnd.createWritable().then(function (w) { return { hnd: hnd, w: w }; }); })
        .then(function (o) {
          log('encoding…');
          return J.exportMP4({
            plan: A.state.plan, project: A.state.project, audio: null,
            quality: A.state.project.quality || 'standard',
            range: A.queries.exportRange(),
            file: o.w, signal: null,
            onProgress: function (p, m) {
              var el = $('jzStatSmoke'); if (el) { el.hidden = false; el.textContent = m || (Math.round(p * 100) + '%'); }
              if (p === 0 || Math.round(p * 100) % 10 === 0) log('progress', Math.round(p * 100) + '%', m || '');
            }
          }).then(function (r) { return { hnd: o.hnd, r: r }; });
        })
        .then(function (o) { report({ ok: true, codec: o.r.codec, name: o.hnd.name }); })
        .catch(function (e) { report({ ok: false, error: (e && e.message) ? e.message : String(e) }); });
    } catch (e) {
      report({ ok: false, error: (e && e.message) ? e.message : String(e) });
    }
  }

  // boot() 已在上面 jizura:host-ready 事件里触发；等它把 DOM 绑定好再跑冒烟，
  // 确保 runExport 依赖的元素（#codecNote 等）都已就绪。
  setTimeout(runSmoke, 80);

  /* ============================================================ 可复现性实验 (#12) */
  /**
   * ?repro=1[&reproRes=480][&reproFps=12][&reproSeed=20261005]
   * 目的：把「同 seed 导出是否可复现」查到底 —— 不止比字节，而是**解码后逐帧比对像素**。
   *   Test 1（引擎确定性）：两个独立 Renderer 渲染同一 plan 的同一帧 → 逐像素比对。
   *   Test 2（端到端）：同一 plan 导出两次（内存 Blob）→ 字节比对 + 解码回帧 → 逐像素比对。
   * 结果整包经 jz:repro-done 回传主进程打印为一行 JSON。
   */
  function runRepro() {
    var q = new URLSearchParams(location.search);
    if (q.get('repro') !== '1') return;
    var J = window.J;
    var res = parseInt(q.get('reproRes') || '480', 10);
    var fps = parseInt(q.get('reproFps') || '12', 10);
    var seed = parseInt(q.get('reproSeed') || '20261005', 10);
    var done = false;

    function log() { try { console.log.apply(console, ['[repro]'].concat(Array.prototype.slice.call(arguments))); } catch (e) {} }
    function finish(payload) {
      if (done) return; done = true;
      var out = payload || { ok: false };
      log('RESULT', JSON.stringify(out));
      var br = ipc();
      if (br && br.reproDone) br.reproDone(out);
      else window.dispatchEvent(new CustomEvent('jz:repro-done', { detail: out }));
    }
    setTimeout(function () { finish({ ok: false, error: 'timeout' }); }, 480000);

    function fnv(u8) {
      var h = 0x811c9dc5;
      for (var i = 0; i < u8.length; i++) { h ^= u8[i]; h = (h * 0x01000193) >>> 0; }
      return h >>> 0;
    }
    function diffCount(a, b) {
      var d = 0, maxd = 0;
      for (var p = 0; p < a.length; p += 4) {
        var m = Math.abs(a[p] - b[p]);
        var g = Math.abs(a[p + 1] - b[p + 1]); if (g > m) m = g;
        var bl = Math.abs(a[p + 2] - b[p + 2]); if (bl > m) m = bl;
        if (m > 0) d++;
        if (m > maxd) maxd = m;
      }
      return { diffPixels: d, maxChannelDiff: maxd };
    }
    function seekTo(v, t) {
      return new Promise(function (rs) {
        function on() { v.removeEventListener('seeked', on); rs(); }
        v.addEventListener('seeked', on);
        v.currentTime = t;
      });
    }
    function decodeAt(blob, idxs, fps, w, h) {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(blob);
        var v = document.createElement('video');
        v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        var cx = cv.getContext('2d', { willReadFrequently: true });
        v.onloadeddata = function () {
          var out = [];
          (function step(k) {
            if (k >= idxs.length) { try { URL.revokeObjectURL(url); } catch (e) {} resolve(out); return; }
            seekTo(v, (idxs[k] + 0.5) / fps).then(function () {
              cx.drawImage(v, 0, 0, w, h);
              out.push(cx.getImageData(0, 0, w, h).data);
              step(k + 1);
            }, reject);
          })(0);
        };
        v.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) {} reject(new Error('video decode load error')); };
      });
    }

    try {
      A.actions.loadProject({
        lyrics: '复现测试第一行\n复现测试第二行',
        title: 'JZ-REPRO', artist: 'engine',
        seed: seed, res: res, fps: fps, aspect: '16:9',
        includeAudio: false, quality: 'standard'
      });
      A.actions.replan();
      var plan = A.state.plan, project = A.state.project;
      var span = J.exportSpan(plan, null);
      var total = Math.max(1, Math.round(span.dur * fps));
      var wh = J.outputSize(project), w = wh[0], h = wh[1];
      var scale = w / plan.W;
      log('start', { res: res, fps: fps, seed: seed, total: total, w: w, h: h });

      /* --- Test 1：引擎渲染确定性（两个独立 Renderer） --- */
      var c1 = document.createElement('canvas'); c1.width = w; c1.height = h;
      var c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
      var x1 = c1.getContext('2d', { alpha: false, willReadFrequently: true });
      var x2 = c2.getContext('2d', { alpha: false, willReadFrequently: true });
      var R1 = new J.Renderer(), R2 = new J.Renderer();
      var frameHashes = [], engDiffFrames = 0, engDiffPixels = 0;
      var hashEvery = Math.max(1, Math.floor(total / 8));
      for (var i = 0; i < total; i++) {
        var t = span.t0 + i / fps;
        R1.frame(x1, plan, t, { scale: scale });
        R2.frame(x2, plan, t, { scale: scale });
        var d1 = x1.getImageData(0, 0, w, h).data;
        var d2 = x2.getImageData(0, 0, w, h).data;
        var dc = diffCount(d1, d2);
        if (dc.diffPixels) engDiffFrames++;
        engDiffPixels += dc.diffPixels;
        if (i % hashEvery === 0 || i === total - 1) frameHashes.push({ i: i, h: fnv(d1) });
      }
      log('engineDeterminism', { frames: total, diffFrames: engDiffFrames, diffPixels: engDiffPixels });

      /* --- Test 1b/1c：定位不确定性的唯一来源 --- */
      var iso = { sameInstanceDiffPixels: -1, textureSyncedDiffFrames: -1, textureSyncedDiffPixels: -1 };
      try {
        // 1b：同一 Renderer 实例、同一 t 渲染两次 → 应完全一致（隔离时间依赖）
        var R3 = new J.Renderer();
        var c3 = document.createElement('canvas'); c3.width = w; c3.height = h;
        var x3 = c3.getContext('2d', { alpha: false, willReadFrequently: true });
        var midIdx = Math.floor(total / 2), midT = span.t0 + midIdx / fps;
        R3.frame(x3, plan, midT, { scale: scale });
        var e1 = x3.getImageData(0, 0, w, h).data;
        R3.frame(x3, plan, midT, { scale: scale });
        var e2 = x3.getImageData(0, 0, w, h).data;
        iso.sameInstanceDiffPixels = diffCount(e1, e2).diffPixels;

        // 1c：两个实例但**共享纹理**（grain + paperCache）→ 若差异归零，则唯一来源=纹理随机
        var RA = new J.Renderer(), RB = new J.Renderer();
        RB.grain = RA.grain; RB.paperCache = RA.paperCache;
        var cA = document.createElement('canvas'); cA.width = w; cA.height = h;
        var cB = document.createElement('canvas'); cB.width = w; cB.height = h;
        var xA = cA.getContext('2d', { alpha: false, willReadFrequently: true });
        var xB = cB.getContext('2d', { alpha: false, willReadFrequently: true });
        var tsf = 0, tsp = 0;
        for (var m = 0; m < total; m++) {
          var tm = span.t0 + m / fps;
          RA.frame(xA, plan, tm, { scale: scale });
          RB.frame(xB, plan, tm, { scale: scale });
          var dm = diffCount(xA.getImageData(0, 0, w, h).data, xB.getImageData(0, 0, w, h).data);
          if (dm.diffPixels) tsf++;
          tsp += dm.diffPixels;
        }
        iso.textureSyncedDiffFrames = tsf; iso.textureSyncedDiffPixels = tsp;
      } catch (e) { iso.error = (e && e.message) ? e.message : String(e); }
      log('isolation', iso);

      /* --- Test 2：端到端导出两次 → 字节 + 解码帧 --- */
      var exportOnce = function () {
        return J.exportMP4({ plan: plan, project: project, audio: null, quality: 'standard', range: null, file: null, onProgress: function () {} });
      };
      Promise.resolve()
        .then(exportOnce)
        .then(function (a) { return exportOnce().then(function (b) { return { a: a, b: b }; }); })
        .then(function (o) {
          return Promise.all([o.a.blob.arrayBuffer(), o.b.blob.arrayBuffer()]).then(function (bufs) {
            var ba = new Uint8Array(bufs[0]), bb = new Uint8Array(bufs[1]);
            var nDiff = 0, firstDiff = -1;
            var n = Math.min(ba.length, bb.length);
            for (var k = 0; k < n; k++) { if (ba[k] !== bb[k]) { nDiff++; if (firstDiff < 0) firstDiff = k; } }
            if (ba.length !== bb.length) nDiff += Math.abs(ba.length - bb.length);
            return { o: o, sizeA: ba.length, sizeB: bb.length, byteDiffCount: nDiff, firstDiff: firstDiff, byteEqual: nDiff === 0 };
          });
        })
        .then(function (r) {
          var idxs = [];
          for (var k = 0; k < 6; k++) idxs.push(Math.min(total - 1, Math.round(k * (total - 1) / 5)));
          return Promise.all([decodeAt(r.o.a.blob, idxs, fps, w, h), decodeAt(r.o.b.blob, idxs, fps, w, h)]).then(function (fr) {
            var fA = fr[0], fB = fr[1];
            var decDiffFrames = 0, decDiffPixels = 0, decMax = 0, totPix = 0, perFrame = [];
            for (var k2 = 0; k2 < fA.length; k2++) {
              var dd = diffCount(fA[k2], fB[k2]);
              if (dd.diffPixels) decDiffFrames++;
              decDiffPixels += dd.diffPixels;
              if (dd.maxChannelDiff > decMax) decMax = dd.maxChannelDiff;
              totPix += fA[k2].length / 4;
              perFrame.push({ i: idxs[k2], diffPixels: dd.diffPixels, maxChannelDiff: dd.maxChannelDiff });
            }
            finish({
              ok: true,
              params: { res: res, fps: fps, seed: seed, frames: total, w: w, h: h },
              engine: { frames: total, diffFrames: engDiffFrames, diffPixels: engDiffPixels, sampleHashes: frameHashes },
              isolate: iso,
              bytes: { equal: r.byteEqual, sizeA: r.sizeA, sizeB: r.sizeB, diffCount: r.byteDiffCount, firstDiff: r.firstDiff },
              decoded: { comparedFrames: fA.length, diffFrames: decDiffFrames, diffPixels: decDiffPixels, totalPixels: totPix, maxChannelDiff: decMax, perFrame: perFrame }
            });
          });
        })
        .then(finish)
        .catch(function (e) { finish({ ok: false, error: (e && e.message) ? e.message : String(e) }); });
    } catch (e) {
      finish({ ok: false, error: (e && e.message) ? e.message : String(e) });
    }
  }
  setTimeout(runRepro, 80);
})();
