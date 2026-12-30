/* ============================================================================
 * core/app.js — JIZURA 共享应用控制器（window.JIZURA_APP）
 * ----------------------------------------------------------------------------
 * ★ 经典脚本（IIFE 挂 window.JIZURA_APP），**不得当 ESM 打包**。
 *   加载顺序：mp4-muxer.js → engine.js → host.js → app.js → 壳代码。
 *
 * 职责：把原单文件里「UI 块中的非 DOM 逻辑」抽出，成为两端（桌面 / 移动）
 *       唯一的控制器实现，确保 replan / exportRange / 撤销栈 / 方案历史 /
 *       TAP 状态机 / autosave 逐字节一致。
 *
 * ★ 硬约束：本文件内**禁止**出现 document.*、window.location、navigator、
 *   localStorage、performance、requestAnimationFrame 等平台 API。
 *   一切平台能力经注入的 `host`（core/host.js）；持久化经 `host.storage`；
 *   定时经内部 scheduler；渲染/声音/滚动等视图行为经注入的 `view` 回调。
 *
 * 契约对象：
 *   - window.JIZURA_APP.state  === J.ui（同一对象，兼容旧契约）
 *   - window.JIZURA_APP        === 见 §3.2 接口签名
 * ========================================================================== */
(function () {
  'use strict';

  var J = window.J;                                   // 引擎（已由 engine.js 挂载）
  var HOST_NS = window.JIZURA_HOST || {};

  if (!J) throw new Error('core/app.js: 引擎未加载——请确认 engine.js 先于 app.js 引入');

  /* -------------------------------------------------------------------------
   * 常量（与源 UI 块保持一致）
   * ---------------------------------------------------------------------- */
  var LS_KEY = 'jizura.project.v1';
  var TAP_OPTS_KEY = 'jizura.tapOpts';
  var HUD_CHARS = '0123456789:./-_()【】 · No.LYRICRECUNTITLEDXYlinebpminterlude—─／ ';
  var LOOP_CYCLE = ['all', 'line', 'cut', false];
  var HKEYS = ['style', 'mood', 'seed', 'fx', 'enabled', 'fonts', 'colors', 'overrides', 'locks', 'background'];

  /* =========================================================================
   * 歌词时间轴增强（在冻结的 engine.js 之上做包装，不改 engine.js 一个字节）
   * ----------------------------------------------------------------------
   * 1) 增强 LRC：`[00:12.00]<00:12.00>词 <00:12.40>词2` 里的逐词时间。
   *    engine.js 的 parseLyrics 只认行级 `[mm:ss.xx]`，`<...>` 会原样留在
   *    歌词文本里（显示成乱码、逐词时间只能按字数均分）。这里在进入引擎前
   *    把标签抽走，按行号挂成 line.wordTimes，供 folia.js 的真实逐词时序使用。
   * 2) LRC `[offset:±ms]`：engine.js 解析了却从不使用；这里统一折算成秒。
   * 3) 手动歌词偏移 timing.lyricOffset（秒，带符号）：给用户一个真正能对齐的旋钮。
   *    timing.offset 保持原义（无时间戳歌词的首行起点），不动旧工程。
   * ========================================================================== */
  var WORD_TAG = /<(\d+):(\d+(?:[.:]\d+)?)>/g;

  /** 把增强 LRC 的逐词标签抽出来；返回清洗后的文本 + 逐词时间表（按行号）。 */
  function splitWordTags(raw) {
    var rows = String(raw || '').replace(/\r/g, '').split('\n');
    var table = Object.create(null);
    var changed = false;
    for (var ri = 0; ri < rows.length; ri++) {
      var row = rows[ri];
      if (row.indexOf('<') < 0) continue;
      WORD_TAG.lastIndex = 0;
      var marks = [], m;
      while ((m = WORD_TAG.exec(row))) {
        var sec = +m[1] * 60 + parseFloat(String(m[2]).replace(':', '.'));
        if (!isFinite(sec)) continue;
        marks.push({ t: sec, at: m.index, end: WORD_TAG.lastIndex });
      }
      if (!marks.length) continue;
      var words = [];
      for (var k = 0; k < marks.length; k++) {
        var stop = k + 1 < marks.length ? marks[k + 1].at : row.length;
        var text = row.slice(marks[k].end, stop).trim();
        if (text) words.push({ t: +marks[k].t.toFixed(3), text: text });
      }
      /* 去掉所有标签，保留行级 [mm:ss.xx] 前缀与正文 */
      var clean = row;
      for (var j = marks.length - 1; j >= 0; j--) clean = clean.slice(0, marks[j].at) + clean.slice(marks[j].end);
      rows[ri] = clean;
      if (words.length) { table[ri] = words; changed = true; }
    }
    return { raw: changed ? rows.join('\n') : raw, words: table };
  }

  var _origParseLyrics = J.parseLyrics;
  if (typeof _origParseLyrics === 'function') {
    J.parseLyrics = function (raw) {
      // 酷我逐字歌词 JSON 行兜底清洗：{"t":毫秒,"c":[{"tx":"字"},...]} → [mm:ss.xx]纯文本，避免原始 JSON 上屏
      var cleanRows = String(raw == null ? '' : raw).replace(/\r/g, '').split('\n').map(function (row) {
        var tr = row.trim();
        if (tr.charAt(0) === '{') {
          try {
            var obj = JSON.parse(tr);
            if (obj && obj.c && Array.isArray(obj.c) && obj.c.length && obj.c.some(function (w) { return w && w.tx != null; })) {
              var ms = Number(obj.t);
              if (!isFinite(ms)) ms = Number(obj.c[0] && obj.c[0].t) || 0;
              var mm = Math.floor(ms / 60000), ss = ((ms % 60000) / 1000).toFixed(2);
              if (ss.length < 5) ss = '0' + ss;
              var text = obj.c.map(function (w) { return w.tx != null ? w.tx : ''; }).join('');
              return '[' + String(mm).padStart(2, '0') + ':' + ss + ']' + text;
            }
          } catch (e) {}
        }
        return row;
      });
      var picked = splitWordTags(cleanRows.join('\n'));
      var out = _origParseLyrics(picked.raw);
      if (out && out.lines && out.lines.length) {
        for (var i = 0; i < out.lines.length; i++) {
          var ln = out.lines[i];
          var wt = picked.words[ln.src];
          if (wt && wt.length) ln.wordTimes = wt;
        }
      }
      return out;
    };
  }

  /** LRC 头部 `[offset:±ms]` → 秒（正数 = 歌词整体延后）。 */
  function lrcOffsetSec(parsed) {
    var raw = parsed && parsed.meta ? parsed.meta.offset : null;
    if (raw == null) return 0;
    var v = parseFloat(String(raw).replace(/[^0-9.+-]/g, ''));
    return isFinite(v) ? v / 1000 : 0;
  }

  var _origComputeTiming = J.computeTiming;
  var _lastParsed = null;          // 最近一次 computeTiming 收到的 parsed（供 replan 挂 wordTimes）
  if (typeof _origComputeTiming === 'function') {
    J.computeTiming = function (project, parsed, audio) {
      _lastParsed = parsed || null;
      var tm = _origComputeTiming(project, parsed, audio);
      var T = (project && project.timing) || {};
      var user = isFinite(+T.lyricOffset) ? +T.lyricOffset : 0;
      var shift = lrcOffsetSec(parsed) + user;
      if (Math.abs(shift) > 1e-6 && tm && tm.starts && tm.starts.length) {
        tm.starts = tm.starts.map(function (t) { return Math.max(0, t + shift); });
        tm.ends = tm.ends.map(function (t, i) { return Math.max(tm.starts[i] + 0.3, t + shift); });
        var tail = T.tail == null ? 0.9 : T.tail;
        tm.duration = Math.max(tm.duration, tm.ends[tm.ends.length - 1] + tail);
      }
      return tm;
    };
  }

  /**
   * 把逐词时间挂到 plan.lines 上，并显式给出 vocalEnd。
   * ★ vocalEnd 不能取 line.end：end 是「下一行开始」，中间可能隔着一大段间奏，
   *   拿它当逐词时长会把整行字拖成慢动作。沿用引擎的 visEnd 估计
   *   （min(下一行开始, 按字数估的演唱时长)）；有增强 LRC 真实逐词时以真实时间为准。
   */
  function attachTiming(plan) {
    if (!plan || !plan.lines) return plan;
    /* 从 plan 自己的歌词行反查：J.plan 内部会重新 parse，_lastParsed 只覆盖
       computeTiming 那一跳；改用 plan.lines[i].lrc/src 对齐更可靠。 */
    var src = _lastParsed && _lastParsed.lines ? _lastParsed.lines : [];
    for (var i = 0; i < plan.lines.length; i++) {
      var ln = plan.lines[i];
      if (!ln) continue;
      ln.vocalEnd = Number.isFinite(ln.visEnd) ? ln.visEnd : ln.end;
      var s = src[ln.index];
      if (!s && ln.src != null) s = src[ln.src];
      if (s && s.wordTimes && s.wordTimes.length) ln.wordTimes = s.wordTimes;
    }
    return plan;
  }

  /* ★ 任何走 J.plan 的路径（控制器 replan / 测试 / AE 导出前置）都拿到
     vocalEnd 与逐词时间，而不是只在 replan 里补一次。 */
  var _origPlan = J.plan;
  if (typeof _origPlan === 'function') {
    J.plan = function (project, audio) {
      return attachTiming(_origPlan.call(J, project, audio));
    };
  }

  /* -------------------------------------------------------------------------
   * 平台无关存储（默认内存；壳经 init({ storage }) 或 host.storage 注入）
   * ---------------------------------------------------------------------- */
  var store = (HOST_NS.createMemoryStorage ? HOST_NS.createMemoryStorage() : {
    getItem: function () { return null; }, setItem: function () {}, removeItem: function () {}
  });

  /* -------------------------------------------------------------------------
   * 调度器（合并订阅通知；不使用 rAF，保持平台无关）
   * ---------------------------------------------------------------------- */
  var scheduleFlush = function (fn) {
    if (typeof queueMicrotask === 'function') queueMicrotask(fn);
    else setTimeout(fn, 0);
  };

  /* -------------------------------------------------------------------------
   * 视图钩子（各壳注入；控制器只发信号，不碰 DOM）
   * ---------------------------------------------------------------------- */
  var view = {
    onPlan: function () {},
    onTime: function () {},          // 连续推进（advance 每帧）
    onSeek: function () {},          // ★ T02 扩展：不连续跳转（seek）——壳据此重定位音频
    onPlaying: function () {},
    onProject: function () {},
    onExportProgress: function () {},
    onToast: function () {},
    onDepth: function () {},
    onHostReady: function () {},
    /* —— 以下为 T01 扩展钩子（§3.2 未列出但两端需要，见 docs/HOST-BRIDGE.md）—— */
    onBusy: function () {},           // 长任务遮罩文案（null 表示隐藏）
    onHistory: function () {},        // 方案历史（◀ ▶）状态变化
    onEditStack: function () {},      // ★ T02 扩展：歌词/时间 撤销栈可用性变化
    onTap: function () {},            // TAP 状态机状态变化
    onAudio: function () {},          // 音频载入/分析结果
    onLyrics: function () {},         // 歌词文本被程序性改写（需回写 textarea）
    onSelection: function () {},      // 导出范围等选择态变化
    onRestartPreview: function () {}, // 请求壳重启预览（seek(0) + 简易模式自动播放）
    onFontsLoaded: function () {},    // 字体就绪后重绘缩略图等
    onWatermark: function () {},      // 水印设置变化（壳据此刷新水印面板）
    onAfterReset: function () {}      // 初始化完成后
  };

  /* -------------------------------------------------------------------------
   * 状态（AppState；state === J.ui）
   * ---------------------------------------------------------------------- */
  var state = {
    shell: 'web',            // 'desktop' | 'mobile' | 'web'
    depth: 'easy',           // 'easy' | 'pro'   ← 与 S.mode 解耦
    project: null,           // Project
    plan: null,              // Plan
    audio: null,             // AudioBuf | null
    t: 0,
    t0: 0,
    playing: false,
    loop: 'all',             // 'all' | 'line' | 'cut' | false
    loopHold: null,
    need: true,
    exporting: null,         // AbortController | null
    tap: null,               // TapState | null
    slow: false,
    renderer: null,          // J.Renderer
    undo: { undo: [], redo: [] },   // 歌词/时间 的撤销栈（ED）
    history: [],             // 方案历史（H.list）
    histIndex: -1            // H.i
  };

  var host = HOST_NS.createWebHost ? HOST_NS.createWebHost() : null;

  /* -------------------------------------------------------------------------
   * 订阅 / 快照
   * ---------------------------------------------------------------------- */
  var subs = new Set();
  var pending = false;
  var snapCache = null;

  function flushSubs() {
    pending = false;
    // ★ subs 是 Set：Array.prototype.slice 依赖 length，而 Set 无 length →
    //   恒得空数组、循环永不执行、订阅回调一次都不触发。必须用 Array.from。
    var list = Array.from(subs);
    for (var i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) { /* 订阅者异常不影响其他订阅者 */ }
    }
  }
  function emit() {
    snapCache = null;
    if (pending) return;
    pending = true;
    scheduleFlush(flushSubs);
  }
  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    subs.add(fn);
    return function () { subs.delete(fn); };
  }
  function snapshot() {
    if (!snapCache) {
      snapCache = {
        shell: state.shell,
        depth: state.depth,
        project: Object.assign({}, state.project, { timing: Object.assign({}, state.project.timing || {}) }),
        plan: state.plan,
        t: state.t,
        playing: state.playing,
        loop: state.loop,
        exporting: !!state.exporting,
        tap: state.tap,
        histIndex: state.histIndex,
        histLen: state.history.length,
        need: state.need,
        audio: state.audio
      };
    }
    return snapCache;
  }

  /* -------------------------------------------------------------------------
   * 基础工具
   * ---------------------------------------------------------------------- */
  function toast(m, cols) { view.onToast(m, cols); }
  function busy(m) { view.onBusy(m); }
  function clampT(t) { return J.clamp(t, 0, Math.max(0, (state.plan ? state.plan.duration : 0) - 1e-3)); }

  /* =========================================================================
   * 项目持久化（等价源：mergeProject / migrateOrder / loadLocal / autosave / flushSave）
   * ====================================================================== */
  function mergeProject(p) {
    var d = J.defaultProject();
    var o = Object.assign(d, p || {});
    /* ---- Folia 独立模式字段（旧项目自动落回 native，零迁移成本） ---- */
    o.mode = p && (p.mode === 'folia' || p.mode === 'zilux2') ? p.mode : 'native';
    var fm = p && typeof p.foliaMode === 'string' && J.FOLIA && J.FOLIA.MODES[p.foliaMode] ? p.foliaMode : null;
    o.foliaMode = fm || (J.FOLIA && J.FOLIA.ORDER.length ? J.FOLIA.ORDER[0] : 'sonnet');
    o.foliaParams = {};
    if (p && p.foliaParams && typeof p.foliaParams === 'object' && J.FOLIA) {
      var schema = (J.FOLIA.MODES[o.foliaMode] || {}).params || {};
      var pe = Object.entries(p.foliaParams);
      for (var fi = 0; fi < pe.length; fi++) {
        var fk = pe[fi][0], fv = pe[fi][1];
        if (!Object.prototype.hasOwnProperty.call(schema, fk)) continue;
        if (typeof fv === 'number' && isFinite(fv)) o.foliaParams[fk] = fv;
        else if (typeof fv === 'boolean') o.foliaParams[fk] = fv;
        else if (typeof fv === 'string') o.foliaParams[fk] = fv.slice(0, 32);
      }
    }
    o.foliaPalette = p && typeof p.foliaPalette === 'string' && J.FOLIA && J.FOLIA.PALETTES[p.foliaPalette] ? p.foliaPalette : 'nocturne';
    o.foliaSeed = p && isFinite(+p.foliaSeed) ? (+p.foliaSeed | 0) : (o.seed | 0);
    var Z = J.ZILUX2 || null;
    o.zilux2Mode = p && typeof p.zilux2Mode === 'string' && Z && Z.MODES[p.zilux2Mode] ? p.zilux2Mode : (Z && Z.ORDER.length ? Z.ORDER[0] : 'wenflash');
    o.zilux2Params = {};
    if (Z && Z.defaultParams) o.zilux2Params = Z.defaultParams(o.zilux2Mode);
    if (p && p.zilux2Params && typeof p.zilux2Params === 'object' && Z) {
      var zSchema = (Z.MODES[o.zilux2Mode] || {}).params || {};
      Object.keys(p.zilux2Params).forEach(function (zk) {
        if (!Object.prototype.hasOwnProperty.call(zSchema, zk)) return;
        var zv = p.zilux2Params[zk];
        if (typeof zv === 'number' && isFinite(zv)) o.zilux2Params[zk] = zv;
        else if (typeof zv === 'boolean') o.zilux2Params[zk] = zv;
      });
    }
    o.zilux2Palette = p && typeof p.zilux2Palette === 'string' ? p.zilux2Palette : (p && p.foliaPalette || 'nocturne');
    o.zilux2Seed = p && isFinite(+p.zilux2Seed) ? (+p.zilux2Seed | 0) : (o.foliaSeed | 0);
    /* 自定义背景：图片本身在 IndexedDB，项目里只存 id 与分段；旧工程缺省为空。 */
    o.background = (J.CUSTOM_BG && J.CUSTOM_BG.normalize)
      ? J.CUSTOM_BG.normalize(p && p.background)
      : { version: 2, defaultImage: null, defaultVideo: null, segments: [] };
    o.fx = Object.assign(J.defaultProject().fx, (p && p.fx) || {});
    o.timing = Object.assign(J.defaultProject().timing, (p && p.timing) || {});
    /* 歌词整体偏移（秒，带符号）：旧工程没有这个字段 → 0，行为与旧版一致。
       与 timing.offset（无时间戳歌词的首行起点）是两件事，互不影响。 */
    o.timing.lyricOffset = isFinite(+o.timing.lyricOffset) ? +o.timing.lyricOffset : 0;
    /* ---- 时间编辑扩展（1.3.6）：稳定行键迁移 + 间奏 / 单行时长 / 水印规范化 ---- */
    if (J.EDIT_EXT) {
      try {
        var parsed0 = J.parseLyrics(o.lyrics || '');
        var lt0 = o.timing.lineTimes;
        if (lt0 && Object.keys(lt0).some(function (k) { return /^\d+$/.test(k); })) {
          var lt1 = {};
          Object.keys(lt0).forEach(function (k) {
            var v = +lt0[k];
            if (!isFinite(v)) return;
            if (/^\d+$/.test(k)) { var sk = J.EDIT_EXT.stableKeyOf(parsed0, +k); if (sk) lt1[sk] = v; }
            else lt1[k] = v;
          });
          o.timing.lineTimes = lt1;
        }
        o.timing.lineDurations = (o.timing.lineDurations && typeof o.timing.lineDurations === 'object') ? Object.assign({}, o.timing.lineDurations) : {};
        o.timing.interludes = J.EDIT_EXT.normInterludes(o.timing.interludes);
        o.watermark = J.WATERMARK ? J.WATERMARK.normalize(p && p.watermark) : null;
      } catch (e) { /* 扩展数据损坏时不影响载入 */ }
    }
    var en = J.defaultProject().enabled;
    for (var gi = 0; gi < Object.keys(en).length; gi++) {
      var g = Object.keys(en)[gi];
      en[g] = Object.assign(en[g], ((p && p.enabled) || {})[g] || {});
    }
    o.enabled = en;
    o.overrides = (p && p.overrides) || {};
    o.locks = { tech: {}, params: {} };
    var lt = Object.entries((p && p.locks && p.locks.tech) || {});
    for (var i1 = 0; i1 < lt.length; i1++) if (lt[i1][1] === true && /^[\w-]+$/.test(lt[i1][0])) o.locks.tech[lt[i1][0]] = true;
    var lp = Object.entries((p && p.locks && p.locks.params) || {});
    for (var i2 = 0; i2 < lp.length; i2++) if (lp[i2][1] === true && /^[\w-]+$/.test(lp[i2][0])) o.locks.params[lp[i2][0]] = true;
    delete o.appVersion;
    o.colors = { enabled: !!(p && p.colors && p.colors.enabled) };
    var ce = Object.entries((p && p.colors) || {});
    for (var i3 = 0; i3 < ce.length; i3++) {
      var k3 = ce[i3][0], v3 = ce[i3][1];
      if (k3 === 'enabled') continue;
      if (typeof v3 === 'boolean') o.colors[k3] = v3;
      else if (typeof v3 === 'string' && /^#[0-9a-f]{3,8}$/i.test(v3)) o.colors[k3] = v3;
    }
    o.userFonts = (Array.isArray(p && p.userFonts) ? p.userFonts : []).filter(function (uf) { return uf && J.SAFE_FONT_KEY.test(uf.key); })
      .map(function (uf) {
        return { key: uf.key, label: String(uf.label || uf.key).slice(0, 80), family: J.safeFamily(uf.family || uf.key.slice(5)), weight: J.clamp(parseInt(uf.weight, 10) || 400, 100, 900) };
      });
    for (var i4 = 0; i4 < o.userFonts.length; i4++) { var uf = o.userFonts[i4]; if (!J.FONTS[uf.key]) J.addUserFont(uf.key, uf.label, uf.family, uf.weight); }
    migrateOrder(o, p);
    o.themeId = p && typeof p.themeId === 'string' && J.THEMES && J.THEMES[p.themeId] ? p.themeId : null;
    o.fonts = {};
    var fe = Object.entries((p && p.fonts) || {});
    for (var i5 = 0; i5 < fe.length; i5++) if (typeof fe[i5][1] === 'string' && J.FONTS[fe[i5][1]] && /^[\w-]+$/.test(fe[i5][0])) o.fonts[fe[i5][0]] = fe[i5][1];
    return o;
  }

  function migrateOrder(o, p) {
    var was = p && p.timingOrder; o.timingOrder = 2;
    if (!p || was === 2) return;
    var map = J.parseOrderV1(o.lyrics || ''); if (!map) return;
    var mv = function (obj) {
      var r = {};
      var es = Object.entries(obj || {});
      for (var i = 0; i < es.length; i++) {
        var k = es[i][0], v = es[i][1], n = +k;
        r[Number.isInteger(n) && map[n] != null ? map[n] : k] = v;
      }
      return r;
    };
    o.timing.lineTimes = mv(o.timing.lineTimes); o.overrides = mv(o.overrides);
    var R = o.exportRange;
    if (R && Number.isInteger(R.from) && Number.isInteger(R.to)) {
      var idx = []; for (var i = R.from; i <= R.to && i < map.length; i++) idx.push(map[i]);
      o.exportRange = idx.length ? { from: Math.min.apply(null, idx), to: Math.max.apply(null, idx) } : null;
    }
  }

  function loadLocal() {
    try {
      var s = store.getItem(LS_KEY);
      if (s) return mergeProject(JSON.parse(s));
    } catch (e) {}
    return mergeProject(null);
  }

  var saveTimer = 0;
  function autosave() { clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 700); }
  function flushSave() {
    clearTimeout(saveTimer);
    try { store.setItem(LS_KEY, JSON.stringify(state.project)); } catch (e) {}
  }

  /* =========================================================================
   * 规划（等价源：audioLike / replan / replanSoon / ensureFonts）
   * ====================================================================== */
  function audioLike() {
    var T = state.project.timing;
    if (state.audio) {
      var a = Object.assign({}, state.audio);
      if (T.bpm > 0) a.beats = J.beatGrid(T.bpm, T.beatOffset || 0, state.audio.duration);
      return a;
    }
    if (T.bpm > 0) return { beats: J.beatGrid(T.bpm, T.beatOffset || 0, 600) };
    return null;
  }

  function replan() {
    state.plan = J.plan(state.project, audioLike());
    attachTiming(state.plan);
    // Folia 独立模式：把运行参数挂到 plan 上（Renderer.prototype.frame 会据此接管整帧）
    if (J.FOLIA && J.FOLIA.attach) { try { J.FOLIA.attach(state.plan, state.project); } catch (e) { console.warn('[folia] attach', e); } }
    if (J.ZILUX2 && J.ZILUX2.attach) { try { J.ZILUX2.attach(state.plan, state.project); } catch (e) { console.warn('[zilux2] attach', e); } }
    /* 自定义背景：把分段落到 native 的 cut.bg / cut.bgP（Folia 由 folia.js 自己解析） */
    if (J.CUSTOM_BG && J.CUSTOM_BG.applyToPlan) { try { J.CUSTOM_BG.applyToPlan(state.plan, state.project); } catch (e) { console.warn('[custom-bg] apply', e); } }
    // 旧项目里「只锁种子」的行：此处快照一次，此后完全保持不变
    var ov = Object.entries(state.project.overrides || {});
    for (var i = 0; i < ov.length; i++) {
      var o = ov[i][1], idx = +ov[i][0];
      if (o && o.lock && !Array.isArray(o.lockedCuts)) { var snap = J.lineSnapshot(state.plan, idx); if (snap) o.lockedCuts = snap; }
    }
    if (state.t > state.plan.duration) state.t = 0;
    refreshLoopHold();
    state.need = true;
    autosave();
    view.onPlan(state.plan);
    emit();
    ensureFonts();
  }

  var replanTimer = 0;
  function replanSoon(ms) { clearTimeout(replanTimer); replanTimer = setTimeout(function () { API.actions.replan(); }, ms == null ? 220 : ms); }

  var fontKey = '';
  function ensureFonts() {
    if (!state.project || !state.plan) return Promise.resolve();
    var txt = state.project.lyrics + (state.project.title || '') + (state.project.artist || '') + HUD_CHARS;
    var keys = J.fontsOfPlan(state.plan);
    var key = txt + '|' + keys.join(',') + '|' + Object.keys(J.FONTS).length + '|' + J.lang;
    if (key === fontKey) return Promise.resolve();
    fontKey = key;
    busy('正在载入字体…');
    return Promise.resolve()
      .then(function () { return J.ensureFonts(txt, keys); })
      .catch(function () {})
      .then(function () {
        busy(null); state.need = true; view.onFontsLoaded(); emit();
      });
  }

  /* =========================================================================
   * 循环区间（等价源：cutAround / loopRange / refreshLoopHold / activeLoopRange）
   * ====================================================================== */
  function cutAround(t) {
    if (!state.plan) return null;
    var c = J.cutAt(state.plan, t);
    if (c) return c;
    var cs = state.plan.cuts;
    var ans = null;
    for (var i = 0; i < cs.length; i++) { if (cs[i].start <= t) ans = cs[i]; else break; }
    return ans;
  }
  function loopRange(t) {
    var T = t != null ? t : state.t;
    var endAll = state.plan.duration;
    if (state.loop === 'cut') {
      var cut = cutAround(T);
      return cut ? { start: cut.start, end: cut.end } : { start: 0, end: endAll };
    }
    if (state.loop === 'line') {
      var c2 = cutAround(T);
      if (!c2 || c2.line < 0) return c2 ? { start: c2.start, end: c2.end } : { start: 0, end: endAll };
      var same = state.plan.cuts.filter(function (c) { return c.line === c2.line && c.layout !== 'interlude' && c.layout !== 'title'; });
      if (!same.length) return { start: c2.start, end: c2.end };
      return { start: same[0].start, end: same[same.length - 1].end };
    }
    return { start: 0, end: endAll };
  }
  function refreshLoopHold(t) {
    state.loopHold = (state.loop === 'line' || state.loop === 'cut') ? loopRange(t != null ? t : state.t) : null;
  }
  function activeLoopRange() {
    if ((state.loop === 'line' || state.loop === 'cut') && state.loopHold) return state.loopHold;
    return loopRange(state.t);
  }

  /* =========================================================================
   * 导出范围与文件名（等价源：exportRangeLines / exportRange / rangeSuffix / baseName / setExportRange）
   * ====================================================================== */
  function exportRangeLines() {
    var r = state.project && state.project.exportRange, n = state.plan ? state.plan.lines.length : 0;
    if (!r || !n || !(r.from >= 0)) return null;
    var from = Math.min(n - 1, r.from | 0), to = Math.min(n - 1, Math.max(from, r.to | 0));
    return { from: from, to: to };
  }
  function exportRange() {
    var R = exportRangeLines(); if (!R) return null;
    var L = state.plan.lines, a = L[R.from], b = L[R.to], last = R.to === L.length - 1;
    var t0 = Math.max(0, a.start - 0.25);
    var t1 = last ? state.plan.duration : Math.min(L[R.to + 1].start, (b.interlude ? b.end : b.visEnd) + 0.35);
    return { t0: t0, t1: t1 };
  }
  function rangeSuffix() {
    var R = exportRangeLines(); if (!R) return '';
    var f = function (n) { return String(n + 1).padStart(2, '0'); };
    return '_L' + f(R.from) + (R.to > R.from ? '-' + f(R.to) : '');
  }
  function baseName() {
    var k = J.keyMode(state.project);
    return ((state.project.title || 'jizura').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'jizura') + (k ? (k === 'green' ? '_greenback' : '_blackback') : '');
  }
  function setExportRange(i, extend) {
    var R = exportRangeLines();
    if (extend && R) state.project.exportRange = { from: Math.min(R.from, i), to: Math.max(R.to, i) };
    else if (R && R.from === i && R.to === i) state.project.exportRange = null;   // 再点一次：回到全曲
    else state.project.exportRange = { from: i, to: i };
    flushSave();
    view.onSelection();
    emit();
    var R2 = exportRangeLines();
    toast(R2 ? ('导出范围：第 ' + (R2.from + 1) + (R2.to > R2.from ? '–' + (R2.to + 1) : '') + ' 行') : '导出范围：全曲');
  }
  function setRangeFrom(v) {
    var R = exportRangeLines();
    state.project.exportRange = v < 0 ? null : { from: v, to: R ? Math.max(v, R.to) : v };
    flushSave(); view.onSelection(); emit();
  }
  function setRangeTo(v) {
    var R = exportRangeLines(); if (!R) return;
    state.project.exportRange = v < 0 ? { from: R.from, to: R.from } : { from: Math.min(R.from, v), to: Math.max(R.from, v) };
    flushSave(); view.onSelection(); emit();
  }

  /* =========================================================================
   * 项目覆盖项（等价源：setOv / setCutLayout / setCutTech / markCutQuiet / slot 读取）
   * ====================================================================== */
  function setOv(i, patch) {
    var cur = Object.assign({}, state.project.overrides[i] || {}, patch);
    var ks = Object.keys(cur);
    for (var n = 0; n < ks.length; n++) { var k = ks[n]; if (cur[k] === undefined || cur[k] === false || cur[k] === '') delete cur[k]; }
    if (Object.keys(cur).length) state.project.overrides[i] = cur; else delete state.project.overrides[i];
  }
  function setCutLayout(i, k, layout) { setCutTech(i, k, 'layout', layout); }
  function setCutTech(i, k, group, key) {
    if (i == null || i < 0 || k == null || k < 0) return;
    var cur = Object.assign({}, state.project.overrides[i] || {});
    var cutTech = Object.assign({}, cur.cutTech || {});
    var slot = Object.assign({}, cutTech[k] || cutTech[String(k)] || {});
    delete cutTech[String(k)];
    if (!key) delete slot[group]; else slot[group] = key;
    if (Object.keys(slot).length) cutTech[k] = slot; else delete cutTech[k];
    if (Object.keys(cutTech).length) cur.cutTech = cutTech; else delete cur.cutTech;
    var cutQuiet = Object.assign({}, cur.cutQuiet || {});
    var q = Object.assign({}, cutQuiet[k] || cutQuiet[String(k)] || {});
    delete cutQuiet[String(k)];
    delete q[group];
    if (Object.keys(q).length) cutQuiet[k] = q; else delete cutQuiet[k];
    if (Object.keys(cutQuiet).length) cur.cutQuiet = cutQuiet; else delete cur.cutQuiet;
    if (group === 'layout') {
      var cutLayouts = Object.assign({}, cur.cutLayouts || {});
      if (!key) delete cutLayouts[k]; else cutLayouts[k] = key;
      if (Object.keys(cutLayouts).length) cur.cutLayouts = cutLayouts; else delete cur.cutLayouts;
    }
    if (Object.keys(cur).length) state.project.overrides[i] = cur; else delete state.project.overrides[i];
  }
  function markCutQuiet(i, k, groups, on) {
    if (i == null || i < 0 || k == null || k < 0) return;
    var cur = Object.assign({}, state.project.overrides[i] || {});
    var cutQuiet = Object.assign({}, cur.cutQuiet || {});
    var q = Object.assign({}, cutQuiet[k] || cutQuiet[String(k)] || {});
    delete cutQuiet[String(k)];
    groups.forEach(function (g) { if (on) q[g] = true; else delete q[g]; });
    if (Object.keys(q).length) cutQuiet[k] = q; else delete cutQuiet[k];
    if (Object.keys(cutQuiet).length) cur.cutQuiet = cutQuiet; else delete cur.cutQuiet;
    if (Object.keys(cur).length) state.project.overrides[i] = cur; else delete state.project.overrides[i];
  }
  function cutQuietSlot(line, k) {
    var o = (state.project.overrides || {})[line] || {};
    return (o.cutQuiet && (o.cutQuiet[k] || o.cutQuiet[String(k)])) || {};
  }
  function cutTechSlot(line, k) {
    var o = (state.project.overrides || {})[line] || {};
    var t = (o.cutTech && (o.cutTech[k] || o.cutTech[String(k)])) || {};
    var lay = o.cutLayouts && (o.cutLayouts[k] || o.cutLayouts[String(k)]);
    return lay && t.layout == null ? Object.assign({ layout: lay }, t) : t;
  }
  function cutGroupVal(cut, g) {
    if (g === 'layout') return cut.layout || '';
    if (g === 'enter') return cut.enter || '';
    if (g === 'hold') return cut.hold || '';
    if (g === 'exit') return cut.exit || '';
    if (g === 'treat') return cut.treat || 'none';
    if (g === 'bg') return cut.bg || 'none';
    if (g === 'cam') return cut.cam || 'push';
    if (g === 'trans') return cut.trans || '';
    if (g === 'decor') return (cut.decor && cut.decor[0] && cut.decor[0].id) || '';
    return '';
  }
  function groupName(g, k) {
    if (!k) return '无';
    var tbl = J.registry(g);
    return (tbl && tbl[k] && tbl[k].name) || k;
  }
  function lyricCutK(cut) {
    if (!cut || cut.line < 0) return -1;
    var k = 0;
    for (var i = 0; i < state.plan.cuts.length; i++) {
      var c = state.plan.cuts[i];
      if (c.line !== cut.line) continue;
      if (!J.LAYOUTS[c.layout] || J.LAYOUTS[c.layout].special) continue;
      if (c.index === cut.index) return k;
      k++;
    }
    return -1;
  }

  /* =========================================================================
   * 方案历史（等价源：lookSnap / remember / commit / histGo / updateHist）
   * ====================================================================== */
  function lookSnap() {
    var o = {};
    for (var i = 0; i < HKEYS.length; i++) { var k = HKEYS[i]; o[k] = state.project[k] != null ? state.project[k] : null; }
    return JSON.stringify(o);
  }
  function remember() {
    var s = lookSnap();
    if (state.histIndex >= 0 && state.history[state.histIndex] === s) return;
    state.history = state.history.slice(0, state.histIndex + 1); state.history.push(s); state.histIndex = state.history.length - 1;
  }
  function commit() {
    var s = lookSnap();
    if (state.history[state.histIndex] !== s) { state.history = state.history.slice(0, state.histIndex + 1); state.history.push(s); state.histIndex = state.history.length - 1; }
    if (state.history.length > 80) { state.history.splice(0, state.history.length - 80); state.histIndex = state.history.length - 1; }
    view.onHistory(); emit();
  }
  function histGo(d) {
    if (state.exporting) return;
    remember();                                   // 上次步进以来的手改，成为独立的一站
    var j = state.histIndex + d; if (j < 0 || j >= state.history.length) return;
    state.histIndex = j;
    Object.assign(state.project, JSON.parse(state.history[j]));
    fontKey = ''; view.onProject(state.project); API.actions.replan(); view.onHistory(); emit();
    toast('方案 ' + (j + 1) + ' / ' + state.history.length);
    view.onRestartPreview();
  }
  function histPrev() { histGo(-1); }
  function histNext() { histGo(1); }

  /* =========================================================================
   * 歌词 / 时间 的编辑撤销栈（等价源：edSnap / pushEdit / edGo / updateEditBtns）
   * ====================================================================== */
  function edSnap() {
    var T = state.project.timing || {};
    return JSON.stringify({ lyrics: state.project.lyrics, lineTimes: T.lineTimes || {}, lineDurations: T.lineDurations || {}, interludes: T.interludes || [] });
  }
  function pushEdit() {
    var s = edSnap();
    var ed = state.undo;
    if (ed.undo[ed.undo.length - 1] !== s) ed.undo.push(s);
    if (ed.undo.length > 60) ed.undo.shift();
    ed.redo = [];
    view.onEditStack();
    emit();
  }
  function edGo(d) {
    var ed = state.undo;
    var from = d < 0 ? ed.undo : ed.redo, to = d < 0 ? ed.redo : ed.undo;
    if (!from.length) return;
    var o = JSON.parse(from.pop()), cur = JSON.parse(edSnap());
    if ('ov' in o) { cur.ov = state.project.overrides; cur.range = state.project.exportRange || null; }   // clearLyrics() 也清了这两项
    to.push(JSON.stringify(cur));
    state.project.lyrics = o.lyrics; state.project.timing.lineTimes = o.lineTimes;
    if (o.lineDurations) state.project.timing.lineDurations = o.lineDurations;
    if (o.interludes) state.project.timing.interludes = o.interludes;
    if ('ov' in o) { state.project.overrides = o.ov || {}; state.project.exportRange = o.range || null; }
    API.actions.replan(); flushSave(); view.onLyrics(state.project.lyrics); view.onEditStack(); emit();
    toast(d < 0 ? '已撤销' : '已重做');
  }
  function undoEdit() { edGo(-1); }
  function redoEdit() { edGo(1); }
  function canUndoEdit() { return state.undo.undo.length > 0; }

  /* =========================================================================
   * 歌词载入 / 清除 / 保存（等价源：loadLrc / clearLyrics / saveLrc）
   * ====================================================================== */
  function loadLrc(text) {
    if (state.tap || state.exporting) return;
    var P = state.project;
    var snap = JSON.parse(edSnap()); snap.ov = P.overrides || {}; snap.range = P.exportRange || null;
    state.undo.undo.push(JSON.stringify(snap)); if (state.undo.undo.length > 60) state.undo.undo.shift(); state.undo.redo = [];
    pause();
    P.lyrics = normalizeLyricsInput(String(text || ''));
    P.timing.lineTimes = {}; P.overrides = {}; P.exportRange = null;
    P.timing.lineDurations = {}; P.timing.interludes = [];
    view.onLyrics(P.lyrics);
    API.actions.replan(); flushSave(); view.onEditStack(); emit(); seek(0);
    var n = J.parseLyrics(P.lyrics).lines.filter(function (l) { return l.lrc != null; }).length;
    toast(lastLyricsSource === 'subtitle' ? '已读取字幕（' + n + ' 行 · SRT/VTT 已转为带时间歌词 · 可用“撤销”恢复）' : '已读取 LRC（带时间 ' + n + ' 行 · 可用“撤销”恢复）');
  }
  /** 载入入口：SRT / WebVTT 字幕自动转成带时间戳歌词；其余按 LRC 处理。 */
  var lastLyricsSource = 'lrc';
  function normalizeLyricsInput(raw) {
    var text = String(raw || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').trim();
    if (typeof J.isSubtitleText === 'function' && typeof J.srtToLyrics === 'function' && J.isSubtitleText(text)) {
      var r = J.srtToLyrics(text);
      if (r && r.lyrics) { lastLyricsSource = 'subtitle'; return r.lyrics; }
    }
    lastLyricsSource = 'lrc';
    return text;
  }
  function clearLyrics() {
    if (state.tap || state.exporting) return;
    var P = state.project;
    if (!P.lyrics.trim() && !Object.keys(P.timing.lineTimes || {}).length) { view.onLyrics(''); return; }
    var snap = JSON.parse(edSnap()); snap.ov = P.overrides || {}; snap.range = P.exportRange || null;
    state.undo.undo.push(JSON.stringify(snap)); if (state.undo.undo.length > 60) state.undo.undo.shift(); state.undo.redo = [];
    pause();
    P.lyrics = ''; P.timing.lineTimes = {}; P.overrides = {}; P.exportRange = null;
    P.timing.lineDurations = {}; P.timing.interludes = [];
    view.onLyrics('');
    API.actions.replan(); flushSave(); view.onEditStack(); emit(); seek(0);
    toast('已清除歌词（可用“撤销”或 Ctrl+Z 找回）');
  }
  function saveLrc() {
    var R = exportRangeLines(), r = exportRange();
    var txt = J.lrcText(state.project, state.plan.lines, R ? { from: R.from, to: R.to, t0: r.t0 } : null);
    return saveFile(baseName() + rangeSuffix() + '.lrc', new Blob([txt], { type: 'text/plain;charset=utf-8' }));
  }
  /** 统一小文件落盘：经 host，避免控制器触碰平台 API。 */
  function saveFile(name, blob) {
    if (!host || typeof host.saveFile !== 'function') return Promise.resolve('declined');
    return Promise.resolve(host.saveFile(name, blob)).catch(function () { return 'declined'; });
  }
  function serializeProject() { return Object.assign({}, state.project, { appVersion: '1.0.0' }); }
  function saveProject() { return saveFile(baseName() + '.jizura.json', new Blob([JSON.stringify(serializeProject(), null, 1)], { type: 'application/json' })); }
  function saveAePlan() { return saveFile(baseName() + rangeSuffix() + '_ae.json', new Blob([JSON.stringify(J.planForAE(state.plan, state.project, exportRange()), null, 1)], { type: 'application/json' })); }

  /* =========================================================================
   * 载入 / 初始化项目（等价源：resetAll / fileProject 载入分支 / boot 状态设置）
   * ====================================================================== */
  function loadProject(json) {
    var np = mergeProject(json);
    if (state.tap) stopTap();
    pause();
    state.project = np;
    state.undo.undo = []; state.undo.redo = []; state.history = []; state.histIndex = -1;
    fontKey = '';
    view.onProject(state.project); view.onLyrics(np.lyrics);
    // 原版载入分支：syncUI(); API.actions.replan(); restoreFonts(); commit(); updateEditBtns(); flushSave();（index.html:38052）
    // restoreFonts() 必须在 replan 之后（本机字体就位后重排），flushSave() 持久化新载入的项目。
    API.actions.replan(); restoreFonts(); commit(); emit(); flushSave();
    if (J.CUSTOM_BG && J.CUSTOM_BG.prefetchProject) {
      J.CUSTOM_BG.prefetchProject(np).then(function () { API.actions.replan(); }).catch(function () {});
    }
    return np;
  }
  function resetAll() {
    if (state.exporting) return;
    if (state.tap) stopTap();
    pause();
    audioSeq++;                                   // 正在分析的音频不能在初始化后回来
    state.project = mergeProject(null); state.project.lyrics = '';
    state.audio = null;
    if (J.forgetSong) { try { J.forgetSong(); } catch (e) {} }
    state.undo.undo = []; state.undo.redo = []; state.history = []; state.histIndex = -1;
    fontKey = '';
    view.onProject(state.project); view.onLyrics('');
    view.onAudio(null, '', '');
    API.actions.replan(); commit(); flushSave(); seek(0);
    view.onAfterReset(); view.onEditStack(); emit();
    toast('已初始化');
  }

  /* =========================================================================
   * 音频载入（等价源：loadAudioFile）
   * ====================================================================== */
  var audioSeq = 0;
  function loadAudioFile(f, restored) {
    var my = ++audioSeq;
    view.onAudio(null, f && f.name, '正在分析音频…');
    return Promise.resolve()
      .then(function () { pause(); return J.analyzeAudio(f); })
      .then(function (a) {
        if (my !== audioSeq) return false;
        state.audio = a;
        state.project.audioName = f.name;
        if (!restored && J.saveSong) { try { J.saveSong(f); } catch (e) {} }
        state.project.timing.snap = true;
        view.onAudio(a, f.name, J.fmtTime(a.duration) + ' · 约 ' + a.bpm + 'BPM' + (restored ? ' · 上次的音乐' : ''));
        view.onProject(state.project);
        API.actions.replan();
        return true;
      })
      .catch(function (err) {
        if (my !== audioSeq) return false;
        state.audio = null;
        view.onAudio(null, f && f.name, '无法载入：' + (err && err.message ? err.message : err));
        return false;
      });
  }
  /** 从浏览器恢复上次的歌（等价源：boot 尾部的 J.loadSong 分支）。 */
  function restoreSong() {
    if (!J.loadSong || !state.project || !state.project.audioName) return Promise.resolve(false);
    return Promise.resolve(J.loadSong()).then(function (f) {
      if (f && f.name === state.project.audioName && !state.audio) return loadAudioFile(f, true);
      return false;
    }).catch(function () { return false; });
  }
  /** 恢复本机已导入字体（等价源：restoreFonts）。 */
  function restoreFonts() {
    var list = state.project.userFonts || [];
    if (!list.length) return Promise.resolve();
    return Promise.resolve(J.restoreUserFonts(list)).then(function (missing) {
      fontKey = ''; view.onProject(state.project); API.actions.replan();
      if (missing && missing.length) toast('导入的字体（' + missing.join('、') + '）不在此浏览器中。请在“字体”重新导入同一个文件（在此之前以相近的字体显示）');
    }).catch(function () {});
  }

  /* =========================================================================
   * 传输控制（等价源：play / pause / seek / tick 的循环处理）
   * ====================================================================== */
  var lastAdvanceEmit = 0;
  function playRate() { return (state.tap && state.tap.rate > 0) ? state.tap.rate : 1; }
  function play() { refreshLoopHold(); state.playing = true; view.onPlaying(true); emit(); }
  function pause() { state.playing = false; state.need = true; view.onPlaying(false); emit(); }
  function toggle() { if (state.playing) pause(); else play(); }
  function seek(t) {
    state.t = clampT(t);
    refreshLoopHold();
    state.need = true;
    view.onSeek(state.t);       // 不连续跳转：壳在此重定位音频（连续推进走 onTime）
    emit();
  }
  function setLoop(mode) { state.loop = mode; refreshLoopHold(); emit(); }
  function cycleLoop() {
    var i = LOOP_CYCLE.indexOf(state.loop);
    state.loop = LOOP_CYCLE[(i < 0 ? 0 : i + 1) % LOOP_CYCLE.length];
    refreshLoopHold(); state.need = true; emit();
    return state.loop;
  }
  /**
   * advance(t) —— 由壳的渲染循环在播放中调用，t 为绝对秒数（壳提供时钟）。
   * 控制器负责循环回绕 / 到尾停止，保证两端行为一致。
   */
  function advance(t) {
    if (state.exporting) return;
    if (!state.playing) return;
    var range = activeLoopRange();
    if (t >= range.end - 1e-3) {
      if (state.loop && !state.tap) { seek(range.start); t = range.start; }
      else { pause(); t = Math.min(t, state.plan.duration - 1e-3); if (state.tap) stopTap(); }
    }
    state.t = t; state.need = true;
    view.onTime(state.t);
    /* ★ 连续推进不每帧广播快照：60fps 的 emit 会让移动端整棵树 + 抽屉
       每帧失效一次（SheetHost 订阅整份快照），主线程被占满后音频线程断续。
       只保留 onTime（时间码 / 播放头走它），快照按 8Hz 兜底刷新。 */
    var nowMs = (typeof Date !== 'undefined' ? Date.now() : 0);
    if (nowMs - lastAdvanceEmit >= 125 || !lastAdvanceEmit) {
      lastAdvanceEmit = nowMs;
      emit();
    }
  }
  function setT0(v) { state.t0 = v; }

  /* =========================================================================
   * TAP 打轴状态机（等价源：tapOpts / saveTapOpts / startTap / tapNow / tapCut / tapBack / stopTap）
   * ====================================================================== */
  function tapOpts() {
    var o = null; try { o = JSON.parse(store.getItem(TAP_OPTS_KEY) || 'null'); } catch (e) {}
    var rate = o && [1, 0.75, 0.5].indexOf(+o.rate) >= 0 ? +o.rate : 1;
    return { rate: rate, count: !!(o && o.count) };
  }
  function saveTapOpts(rate, count) {
    try { store.setItem(TAP_OPTS_KEY, JSON.stringify({ rate: +rate || 1, count: !!count })); } catch (e) {}
  }
  function setTapRate(rate) {
    saveTapOpts(rate, state.tap ? !!state.tap.count : tapOpts().count);
    if (!state.tap) return;
    state.tap.rate = +rate || 1;
    if (state.playing) seek(state.t);
    view.onTap(state.tap); emit();
  }
  function setTapCount(on) {
    saveTapOpts((state.tap && state.tap.rate) || tapOpts().rate, !!on);
    if (state.tap) { view.onTap(state.tap); emit(); }
  }
  function startTap(from) {
    if (!state.plan.lines.length) return;
    from = J.clamp(from | 0, 0, state.plan.lines.length - 1);
    pushEdit();
    var opt = tapOpts();
    state.tap = { i: from, from: from, done: [], rate: opt.rate, counting: false, cd: 0 };
    if (!state.project.timing.lineTimes) state.project.timing.lineTimes = {};
    var prev = from > 0 ? state.plan.lines[from - 1] : null, cur = state.plan.lines[from];
    var t0 = from === 0 ? 0 : Math.max(0, prev.start + 0.01, cur.start - 2.5);
    pause(); seek(t0);
    view.onTap(state.tap); emit();
    if (from > 0) toast('从第 ' + (from + 1) + ' 行开始轻点同步（从 ' + J.fmtTime(t0) + ' 开始播放）');
    if (opt.count) {
      var tap = state.tap; tap.counting = true;
      var n = 3;
      var step = function () {
        if (state.tap !== tap) return;
        if (n === 0) { tap.counting = false; view.onTap(tap); play(); return; }
        view.onTap({ tap: tap, countdown: n });
        n--;
        tap.cd = setTimeout(step, 700);
      };
      step();
    } else play();
  }
  function tapNow() {
    if (!state.tap || state.tap.counting) return;
    var LT = state.project.timing.lineTimes, i = state.tap.i, t = +state.t.toFixed(3);
    var _parsedT = J.EDIT_EXT ? J.parseLyrics(state.project.lyrics) : null;
    var _had = J.EDIT_EXT ? J.EDIT_EXT.readMap(LT, _parsedT, i) : LT[i];
    state.tap.done.push({ i: i, had: _had });
    if (J.EDIT_EXT) J.EDIT_EXT.writeMap(LT, _parsedT, i, t); else LT[i] = t;
    // 之前一遍先打的后面的行，不能早于这一行
    var ks = Object.keys(LT);
    for (var n = 0; n < ks.length; n++) {
      var ki = keyToIndex(ks[n], state.plan);
      if (ki > i && +LT[ks[n]] <= t + 0.2) delete LT[ks[n]];
    }
    state.tap.i++; state.tap.cl = i; state.tap.ck = 1;
    API.actions.replan();
    if (state.tap.i >= state.plan.lines.length) stopTap(); else { view.onTap(state.tap); emit(); }
  }
  function tapCut() {
    if (!state.tap || state.tap.counting || state.tap.cl == null) return;
    var li = state.tap.cl, k = state.tap.ck | 0, ln = state.plan.lines[li];
    var n = state.plan.cuts.filter(function (c) { return c.line === li && J.LAYOUTS[c.layout] && !J.LAYOUTS[c.layout].special; }).length;
    if (!ln || k < 1 || k >= n) { toast('这一行没有更多镜头'); return; }
    var cur = state.project.overrides[li] || {}, ct = Object.assign({}, cur.cutTime || {});
    state.tap.done.push({ cut: true, li: li, k: k, had: ct[k] });
    ct[k] = +Math.max(0, state.t - ln.start).toFixed(3);
    setOv(li, { cutTime: ct });
    state.tap.ck = k + 1;
    API.actions.replan(); view.onTap(state.tap); emit();
  }
  function tapBack() {
    if (!state.tap || !state.tap.done.length) return;
    var d = state.tap.done.pop(), LT = state.project.timing.lineTimes;
    if (d.cut) {
      var ct = Object.assign({}, (state.project.overrides[d.li] || {}).cutTime || {});
      if (d.had != null) ct[d.k] = d.had; else delete ct[d.k];
      setOv(d.li, { cutTime: Object.keys(ct).length ? ct : undefined });
      state.tap.cl = d.li; state.tap.ck = d.k;
    } else {
      var _pb = J.EDIT_EXT ? J.parseLyrics(state.project.lyrics) : null;
      if (J.EDIT_EXT) J.EDIT_EXT.writeMap(LT, _pb, d.i, d.had != null ? d.had : null);
      else { if (d.had != null) LT[d.i] = d.had; else delete LT[d.i]; }
      state.tap.i = d.i;
      var rev = state.tap.done.slice().reverse();
      var prev = null;
      for (var n = 0; n < rev.length; n++) { if (!rev[n].cut) { prev = rev[n]; break; } }
      state.tap.cl = prev ? prev.i : null;
      state.tap.ck = 1 + state.tap.done.filter(function (x) { return x.cut && prev && x.li === prev.i; }).length;
    }
    API.actions.replan(); view.onTap(state.tap); emit();
    seek(Math.max(0, state.t - 3));
    if (!state.playing) play();
  }
  function stopTap() {
    var slow = state.tap && state.tap.rate !== 1;
    if (state.tap && state.tap.cd) clearTimeout(state.tap.cd);
    state.tap = null;
    if (slow && state.playing) seek(state.t);      // 回到正常速度
    view.onTap(null); emit();
    API.actions.replan(); flushSave();
  }
  function tapStart(from) { startTap(from); }
  /** 稳定键 → 当前行号（不是稳定键时返回 -1） */
  function keyToIndex(k, plan) {
    var ks = plan && plan.stableKeys ? plan.stableKeys : null;
    if (!ks) return /^\d+$/.test(k) ? +k : -1;
    for (var i = 0; i < ks.length; i++) if (ks[i] === k) return i;
    return /^\d+$/.test(k) ? +k : -1;
  }

  /* =========================================================================
   * 一键随机 / 单aspect重抽 / 配色（等价源：omakase / rerollPart / randomPalette / locks）
   * ====================================================================== */
  function locksOf() {
    var P = state.project;
    if (!P.locks) P.locks = { tech: {}, params: {} };
    if (!P.locks.tech) P.locks.tech = {};
    if (!P.locks.params) P.locks.params = {};
    return P.locks;
  }
  function lockedEnabled() {
    var P = state.project, out = {};
    var gs = Object.keys(locksOf().tech);
    for (var i = 0; i < gs.length; i++) { var g = gs[i]; if (P.enabled && P.enabled[g]) out[g] = Object.assign({}, P.enabled[g]); }
    return out;
  }
  function restoreEnabled(keep) {
    var P = state.project;
    var gs = Object.keys(keep || {});
    for (var i = 0; i < gs.length; i++) { P.enabled = P.enabled || {}; P.enabled[gs[i]] = keep[gs[i]]; }
  }
  function lockedParams() {
    var out = {}, L = locksOf(), F = state.project.fx;
    var ks = Object.keys(L.params);
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i];
      if (!L.params[k]) continue;
      if (k === 'koma') out[k] = J.komaOf(F);
      else if (k === 'flash') out[k] = !!F.flash;
      else if (F[k] != null) out[k] = F[k];
    }
    return out;
  }
  function restoreParams(keep) {
    var P = state.project;
    var ks = Object.keys(keep || {});
    for (var i = 0; i < ks.length; i++) P.fx[ks[i]] = keep[ks[i]];
  }
  function themeName(th) { var o = J.THEMES[th]; return o ? (o.name || th) : th; }

  /* -------------------------------------------------------------------------
   * 随机去重：降低「一键随机 / 随机生成一版」结果的重复感
   * -------------------------------------------------------------------------
   * 为什么需要：引擎的 J.omakase 每次只保证「风格 / 氛围不与**上一次**完全相同」，
   *   而候选面本就不大（默认 extra=false 时风格仅 12 种、氛围仅 7 种），所以连点
   *   几次就会明显撞车 —— 实测 200 次里，氛围「最近 5 次内重复」高达 55.5%，
   *   风格 33%。氛围决定 fx 强度区间与技法子集，正是「效果看起来一样」的主因。
   *
   * 做法：控制器侧加一层**避让重抽**。记住最近 OMA_MEM 次结果的四个外观维度
   *   （氛围 / 风格 / 风格×氛围 / 配色），新抽到的结果若与「最近窗口」内的记录
   *   撞车则按权重计分，分数 > 0 就换一组随机数重抽，最多 OMA_TRIES 次；仍不理想
   *   时接受「分数最低」的那一个（有限重试，绝不死循环）。
   *
   * 约束遵守：
   *   - 只改自研控制器 core/app.js，**不碰** core/engine.js（parity 不变量）。
   *   - 随机数一律走注入的 rnd（默认 Math.random，与引擎同源），因此可被确定性
   *     PRNG 整体替换、离线可复现；**不影响 plan 的确定性**——plan 仍由
   *     project.seed 唯一决定，同种子同参数 ⇒ 同 plan 的不变量不变。
   *   - 每次接受的仍是**引擎原样产出**的合法 omakase 结果，风格/氛围与技法的
   *     内在一致性（coherence）不受影响。
   * ---------------------------------------------------------------------- */
  var OMA_MEM = 16;          // 记忆最近多少次结果（滑窗，须 ≥ 各 avoid 窗口）
  var OMA_MOOD_AVOID = 5;    // 新氛围避开最近 5 次用过的氛围（氛围池仅 7 个）
  var OMA_STYLE_AVOID = 5;   // 新风格避开最近 5 次用过的风格（默认风格池仅 12 个）
  var OMA_PAIR_AVOID = 12;   // 新「风格×氛围」避开最近 12 次的组合
  var OMA_PAL_AVOID = 12;    // 新配色避开最近 12 次的自定义配色
  var OMA_TRIES = 32;        // 最多重抽次数（有限，避免死循环）

  var omaMoodHist = [], omaStyleHist = [], omaPairHist = [], omaPalHist = [];

  /** 从任意含 style / mood / colors 的对象提取外观指纹。 */
  function omakaseFingerprint(o) {
    var mood = o && o.mood ? o.mood : '';
    var c = (o && o.colors) || {};
    var pal = c.accentOn
      ? ((c.accent || '') + ',' + (c.ghostA || '') + ',' + (c.ghostB || ''))
      : ('@' + (o ? o.style : ''));
    return { style: o ? o.style : '', mood: mood, pal: pal, pair: (o ? o.style : '') + '|' + mood };
  }

  /** 把一次结果的指纹推入记忆滑窗。 */
  function omakaseRemember(fp) {
    omaMoodHist.push(fp.mood); omaStyleHist.push(fp.style);
    omaPairHist.push(fp.pair); omaPalHist.push(fp.pal);
    if (omaMoodHist.length > OMA_MEM) {
      omaMoodHist.shift(); omaStyleHist.shift(); omaPairHist.shift(); omaPalHist.shift();
    }
  }

  /** 撞车罚分：0 = 足够新鲜；分数越高越像最近抽过的结果。 */
  function omakasePenalty(fp) {
    var pen = 0, i, n;
    n = omaPairHist.length;
    for (i = Math.max(0, n - OMA_PAIR_AVOID); i < n; i++) if (omaPairHist[i] === fp.pair) { pen += 8; break; }
    n = omaMoodHist.length;
    for (i = Math.max(0, n - OMA_MOOD_AVOID); i < n; i++) if (omaMoodHist[i] === fp.mood) { pen += 4; break; }
    n = omaStyleHist.length;
    for (i = Math.max(0, n - OMA_STYLE_AVOID); i < n; i++) if (omaStyleHist[i] === fp.style) { pen += 3; break; }
    if (fp.pal.charAt(0) !== '@') {
      n = omaPalHist.length;
      for (i = Math.max(0, n - OMA_PAL_AVOID); i < n; i++) if (omaPalHist[i] === fp.pal) { pen += 2; break; }
    }
    return pen;
  }

  /** 是否存在「最近用过的风格」：rerollPart('style') 用来扩样。 */
  function omakaseStyleIsRecent(style) {
    var n = omaStyleHist.length;
    for (var i = Math.max(0, n - OMA_STYLE_AVOID); i < n; i++) if (omaStyleHist[i] === style) return true;
    return false;
  }

  /**
   * 抽一次「足够新鲜」的 omakase 结果。返回引擎原样产出（含 switches）。
   * @param {string|null} th 主题 id（null = 无主题）
   * @param {function():number} rnd 0..1 随机源（默认 Math.random；可注入确定性 PRNG）
   */
  function omakaseDraw(th, rnd) {
    var best = null, bestPen = Infinity;
    for (var t = 0; t < OMA_TRIES; t++) {
      var r = th ? J.omakase(state.project, rnd, th) : J.omakase(state.project, rnd);
      var pen = omakasePenalty(omakaseFingerprint(r));
      if (pen === 0) return r;                     // 足够新鲜：立即采用
      if (pen < bestPen) { bestPen = pen; best = r; }
    }
    return best;                                   // 有限重试后取「最不撞车」的一个
  }

  function omakase(themeId) {
    if (state.exporting || state.tap) return;
    if (state.project.mode === 'zilux2') { zilux2Random(); return; }
    if (state.project.mode === 'folia') { foliaRandom(); return; }
    if (state.project.mode === 'folia' || state.project.mode === 'zilux2') {
      // 原生随机按钮在独立模式（Folia / Zilux2）下不接管：Folia 有自己的随机按钮
      toast('当前是 Folia 动画：请用「Folia 随机」按钮');
      return;
    }
    remember();
    var keepE = lockedEnabled(), keepP = lockedParams();
    var th = (themeId != null ? themeId : state.project.themeId);
    th = J.THEMES[th] ? th : null;
    var rnd = Math.random;                         // 调用点取一次，便于整体替换
    var r = omakaseDraw(th, rnd);
    Object.assign(state.project, r);
    restoreEnabled(keepE); restoreParams(keepP);
    omakaseRemember(omakaseFingerprint(state.project));   // 记录**实际生效**的外观
    fontKey = ''; view.onProject(state.project); API.actions.replan(); commit();
    toast((th ? '一键随机（' + themeName(th) + '）：' : '一键随机：') + (J.STYLES[r.style].name + ' × ' + J.MOODS[r.mood].name), r.colors.accentOn ? [r.colors.accent, r.colors.ghostA, r.colors.ghostB] : null);
    view.onRestartPreview();
  }
  function rerollPart(part) {
    if (state.exporting || state.tap) return;
    if (state.project.mode === 'zilux2') { zilux2Random(); return; }
    if (state.project.mode === 'folia') { foliaRandom(); return; }
    remember();
    var P = state.project;
    var msg = '';
    if (part === 'style') {
      var pool = J.STYLE_ORDER.filter(function (k) { return k !== P.style && J.randomOk(P, 'style', k); });
      if (!pool.length) pool = J.STYLE_ORDER.filter(function (k) { return k !== P.style; });
      // 避开最近用过的风格（过滤后仍有候选才收窄，保证不会抽空）
      var fresh = pool.filter(function (k) { return !omakaseStyleIsRecent(k); });
      if (fresh.length) pool = fresh;
      P.style = pool[Math.floor(Math.random() * pool.length)];
      P.colors.enabled = false;
      omakaseRemember(omakaseFingerprint(P));
      msg = '风格：' + J.STYLES[P.style].name;
    } else if (part === 'mood') {
      var keepE = lockedEnabled(), keepP = lockedParams();
      var th = J.THEMES[P.themeId] ? P.themeId : null;
      var r = omakaseDraw(th, Math.random);
      Object.assign(P, { mood: r.mood, fx: r.fx, enabled: r.enabled });
      var setKeys = ['wa', 'extra'].concat(J.SET_ORDER);
      for (var i = 0; i < setKeys.length; i++) if (r[setKeys[i]] === true) P[setKeys[i]] = true;
      restoreEnabled(keepE); restoreParams(keepP);
      omakaseRemember(omakaseFingerprint(P));
      msg = '氛围：' + J.MOODS[r.mood].name;
    } else if (part === 'cut') {
      P.seed = (Math.random() * 1e9) | 0;
      msg = '编排：已重新随机布局与动态';
    }
    fontKey = ''; view.onProject(P); API.actions.replan(); commit();
    toast(msg);
    view.onRestartPreview();
  }
  function shuffle() {
    if (state.project.mode === 'zilux2') { zilux2Random(); return; }
    if (state.project.mode === 'folia') { foliaRandom(); return; }
    remember(); state.project.seed = (Math.random() * 1e9) | 0; view.onProject(state.project); API.actions.replan(); commit();
  }
  function reseed() { state.project.seed = (Math.random() * 1e9) | 0; view.onProject(state.project); API.actions.replan(); }

  /* =========================================================================
   * Folia 独立模式（不参与原生 omakase / 随机编排）
   * -------------------------------------------------------------------------
   * · setRenderMode('folia') 只切渲染层，保留全部原生设置（切回 native 无损）
   * · foliaRandom() 是**独立**随机按钮：只随机 Folia 模式/参数/调色板/种子
   * · 原生 omakase / shuffle / rerollPart 一律不碰 foliaMode（见下方隔离）
   * ====================================================================== */
  function setRenderMode(mode) {
    if (state.exporting || state.tap) return;
    var m = mode === 'folia' ? 'folia' : (mode === 'zilux2' ? 'zilux2' : 'native');
    if (state.project.mode === m) return;
    remember();
    state.project.mode = m;
    if (m === 'folia' && J.FOLIA) {
      if (!J.FOLIA.MODES[state.project.foliaMode]) state.project.foliaMode = J.FOLIA.ORDER[0];
      if (!J.FOLIA.PALETTES[state.project.foliaPalette]) state.project.foliaPalette = 'nocturne';
      if (!state.project.foliaSeed) state.project.foliaSeed = (Math.random() * 1e9) | 0;
    }
    view.onProject(state.project);
    API.actions.replan();
    commit();
    view.onRestartPreview();
    toast(m === 'folia' ? '已切到 Folia 动画' : (m === 'zilux2' ? '已切到 Zilux2 歌词动画' : '已切回原生动画'));
  }

  function setFoliaMode(id) {
    if (!J.FOLIA || !J.FOLIA.MODES[id]) return;
    if (state.exporting || state.tap) return;
    remember();
    state.project.mode = 'folia';
    state.project.foliaMode = id;
    state.project.foliaParams = J.FOLIA.defaultParams(id);
    var def = J.FOLIA.MODES[id];
    if (def.palettes && def.palettes.length && def.palettes.indexOf(state.project.foliaPalette) < 0) {
      state.project.foliaPalette = def.palettes[0];
    }
    view.onProject(state.project);
    API.actions.replan();
    commit();
    view.onRestartPreview();
    toast('Folia：' + (def.name || id));
  }

  function foliaPick(id) {
    setFoliaMode(id);
  }

  function foliaRandom() {
    if (!J.FOLIA || !J.FOLIA.ORDER.length) return;
    if (state.exporting || state.tap) return;
    remember();
    var rnd = Math.random;
    var r = J.FOLIA.randomize(state.project, rnd, state.project.foliaMode);
    state.project.mode = 'folia';
    state.project.foliaMode = r.mode;
    state.project.foliaParams = r.params;
    state.project.foliaPalette = r.palette;
    state.project.foliaSeed = r.seed;
    view.onProject(state.project);
    API.actions.replan();
    commit();
    view.onRestartPreview();
    var def = J.FOLIA.MODES[r.mode];
    var pal = J.FOLIA.PALETTES[r.palette];
    toast('Folia 随机：' + (def.name || r.mode) + ' × ' + (pal.name || r.palette), [pal.accent, pal.accent2, pal.ghostA]);
  }

  function foliaParam(key, value) {
    if (!J.FOLIA || !state.project) return;
    var def = J.FOLIA.MODES[state.project.foliaMode];
    if (!def || !def.params || !Object.prototype.hasOwnProperty.call(def.params, key)) return;
    state.project.foliaParams = Object.assign({}, state.project.foliaParams || {});
    state.project.foliaParams[key] = value;
    state.project.mode = 'folia';
    view.onProject(state.project);
    replanSoon(80);
  }

  function foliaPalette(key) {
    if (!J.FOLIA || !J.FOLIA.PALETTES[key]) return;
    state.project.mode = 'folia';
    state.project.foliaPalette = key;
    view.onProject(state.project);
    API.actions.replan();
    flushSave();
  }

  function setZilux2Mode(id) {
    if (!J.ZILUX2 || !J.ZILUX2.MODES[id]) return;
    if (state.exporting || state.tap) return;
    remember();
    state.project.mode = 'zilux2';
    state.project.zilux2Mode = id;
    state.project.zilux2Params = J.ZILUX2.defaultParams(id);
    if (!J.ZILUX2.resolvePaletteKey(state.project.zilux2Palette)) state.project.zilux2Palette = 'nocturne';
    state.project.zilux2Seed = (Math.random() * 1e9) | 0;
    view.onProject(state.project);
    API.actions.replan();
    commit();
    view.onRestartPreview();
    var def = J.ZILUX2.MODES[id];
    toast('Zilux2：' + (def.name || id));
  }
  function zilux2Random() {
    if (!J.ZILUX2 || !J.ZILUX2.ORDER.length) return;
    if (state.exporting || state.tap) return;
    remember();
    var r = J.ZILUX2.randomize(state.project, Math.random, state.project.zilux2Mode);
    state.project.mode = 'zilux2';
    state.project.zilux2Mode = r.mode;
    state.project.zilux2Params = r.params;
    state.project.zilux2Palette = r.palette;
    state.project.zilux2Seed = r.seed;
    view.onProject(state.project);
    API.actions.replan();
    commit();
    view.onRestartPreview();
    var def = J.ZILUX2.MODES[r.mode];
    var pal = J.ZILUX2.palettes()[r.palette] || { name: r.palette, bg: '#111', accent: '#e6c184' };
    toast('Zilux2 随机：' + (def.name || r.mode) + '（' + (def.label || '') + '） × ' + pal.name, [pal.bg, pal.accent, pal.fg || '#f6f2ea']);
  }
  function zilux2Param(key, value) {
    if (!J.ZILUX2 || !state.project) return;
    var def = J.ZILUX2.MODES[state.project.zilux2Mode];
    if (!def || !def.params || !Object.prototype.hasOwnProperty.call(def.params, key)) return;
    state.project.zilux2Params = Object.assign({}, state.project.zilux2Params || {});
    state.project.zilux2Params[key] = value;
    state.project.mode = 'zilux2';
    view.onProject(state.project);
    replanSoon(80);
  }
  function zilux2Palette(key) {
    if (!J.ZILUX2 || !J.ZILUX2.palettes()[key]) return;
    state.project.mode = 'zilux2';
    state.project.zilux2Palette = key;
    view.onProject(state.project);
    API.actions.replan();
    flushSave();
  }
  function swapOnly(what) {                        // 'style'|'palette'|'mood'|'cut'
    if (what === 'palette') { randomPalette(); return; }
    rerollPart(what);
  }
  function randomPalette() {
    remember();
    var c = state.project.colors;
    var sc0 = J.STYLES[state.project.style].schemes[0];
    var bg = c.enabled && c.bg ? c.bg : sc0.bg;
    var p, guard = 0;
    do { p = J.randomPalette(bg); } while (guard++ < 6 && p.ghostA === c.ghostA && p.ghostB === c.ghostB);
    Object.assign(c, { accent: p.accent, ghostA: p.ghostA, ghostB: p.ghostB, accentOn: true });
    view.onProject(state.project); API.actions.replan(); commit();
    toast('配色：已更换强调色与错位色 A/B', [p.accent, p.ghostA, p.ghostB]);
  }
  function toggleTechLock(g) {
    var L = locksOf();
    remember();
    if (L.tech[g]) { delete L.tech[g]; toast('已解锁：' + groupLabelOf(g)); }
    else { L.tech[g] = true; toast('已锁住：' + groupLabelOf(g)); }
    commit(); autosave(); view.onProject(state.project); emit();
  }
  function toggleParamLock(k) {
    var L = locksOf();
    remember();
    if (L.params[k]) { delete L.params[k]; toast('已解锁：' + lockNameOf(k)); }
    else { L.params[k] = true; toast('已锁住：' + lockNameOf(k)); }
    commit(); autosave(); view.onProject(state.project); emit();
  }
  var GROUPS = [['layout', '布局'], ['enter', '入场'], ['hold', '保持'], ['exit', '退场'], ['decor', '装饰'], ['treat', '文字处理'], ['bg', '背景'], ['cam', '运镜'], ['fx', '画面效果'], ['trans', '镜头转场']];
  var FX = [['motion', '动态强度'], ['glitch', '故障效果'], ['chroma', '色彩错位'], ['decor', '装饰量'], ['density', '镜头密度'], ['texture', '质感'], ['bgSwitch', '背景切换'], ['koma', '抽帧'], ['flash', '闪光']];
  function groupLabelOf(g) { for (var i = 0; i < GROUPS.length; i++) if (GROUPS[i][0] === g) return GROUPS[i][1]; return g; }
  function lockNameOf(k) { for (var i = 0; i < FX.length; i++) if (FX[i][0] === k) return FX[i][1]; return k; }

  /* =========================================================================
   * 镜头重抽（等价源：pickEnabledTech / rerollCurrentCut）
   * ====================================================================== */
  var CHIP_GROUPS = [
    ['layout', 'l', '布局'], ['enter', 'e', '入场'], ['hold', 'h', '保持'], ['exit', 'x', '退场'],
    ['decor', '', '装饰'], ['treat', 't', '文字处理'], ['bg', 'b', '背景'], ['cam', 'c', '运镜'], ['trans', 'c', '转场']
  ];
  function pickEnabledTech(g, opts) {
    opts = opts || {};
    var tbl = J.registry(g) || {};
    var en = (state.project.enabled || {})[g] || {};
    var keys = J.order(g).filter(function (key) {
      var def = tbl[key];
      if (!def || def.special) return false;
      if (en[key] === false) return false;
      return !J.randomOk || J.randomOk(state.project, g, key);
    });
    if (!keys.length) keys = J.order(g).filter(function (key) { return tbl[key] && !tbl[key].special && en[key] !== false; });
    if (g === 'layout' && opts.n != null) {
      var fit = keys.filter(function (key) { return !J.LAYOUTS[key].fits || J.LAYOUTS[key].fits(opts.n); });
      if (fit.length) keys = fit;
    }
    if (opts.allowNone && keys.indexOf('none') < 0) keys = ['none'].concat(keys);
    if (opts.avoid && keys.length > 1) keys = keys.filter(function (key) { return key !== opts.avoid; });
    if (!keys.length) return '';
    return keys[(Math.random() * keys.length) | 0];
  }
  function rerollCurrentCut(kind) {
    if (state.exporting || state.tap) return;
    var cut = J.cutAt(state.plan, state.t);
    var k = lyricCutK(cut);
    if (!cut || k < 0) { toast('这个位置没有可以重新抽选的镜头'); return; }
    remember();
    // ★ 原版按 Unicode 码点计数（index.html:36764 = [...String(...)]）。用 UTF-16 码元会在
    //   歌词含 emoji / 星平面汉字（代理对）时偏大 → layout.fits(n) 候选集变化 → 单镜头随机编排抽到不同布局。
    var n = [...String(cut.text || '').replace(/\s+/g, '')].length;
    var groups = kind === 'omakase'
      ? CHIP_GROUPS.map(function (x) { return x[0]; })
      : ['layout', 'enter', 'hold', 'exit', 'cam', 'trans'];
    var t0 = state.t;
    groups.forEach(function (g) {
      var allowNone = g === 'decor' || g === 'trans';
      var key = pickEnabledTech(g, { avoid: kind === 'omakase' ? cutGroupVal(cut, g) : null, allowNone: allowNone, n: n });
      if (key) setCutTech(cut.line, k, g, key);
    });
    markCutQuiet(cut.line, k, groups, true);
    view.onSelection();                 // 关闭镜头选择面板
    API.actions.replan();
    commit();
    seek(t0);
    toast(kind === 'omakase' ? '这个镜头一键随机' : '随机编排这个镜头');
  }

  /* =========================================================================
   * 行级编辑动作（等价源：renderLines 内联 handler / editLine 提交）
   * ====================================================================== */
  var lastTextInputPushAt = 0;
  function setLyricText(text) {
    var now = Date.now();
    if (now - lastTextInputPushAt > 800) pushEdit();
    lastTextInputPushAt = now;
    state.project.lyrics = text;
    replanSoon(260);
  }
  function setTitle(v) { state.project.title = v; replanSoon(300); }
  function setArtist(v) { state.project.artist = v; replanSoon(300); }
  function setLang(lang) {
    remember();
    state.project.lang = lang; API.actions.replan(); view.onProject(state.project); commit(); flushSave();
    var l = J.resolveLang(state.project);
    toast((state.project.lang === 'auto' ? '歌词语言：自动识别 → ' : '歌词语言：') + J.LANG_LABEL[l]);
  }
  /** 行开始时间：保持顺序（夹在前后固定时间之间）。等价源 renderLines 的 .time change。 */
  function setLineTime(i, v) {
    pushEdit();
    if (!state.project.timing.lineTimes) state.project.timing.lineTimes = {};
    if (isFinite(v)) {
      var lt = state.project.timing.lineTimes, L = state.plan.lines;
      var fix = function (j) { return (lt[j] != null && isFinite(+lt[j])) ? +lt[j] : (L[j] && L[j].lrc != null ? L[j].lrc : null); };
      var lo = 0, hi = Infinity, j;
      for (j = i - 1; j >= 0; j--) { var f1 = fix(j); if (f1 != null) { lo = f1 + 0.05; break; } }
      for (j = i + 1; j < L.length; j++) { var f2 = fix(j); if (f2 != null) { hi = f2 - 0.05; break; } }
      var w = Math.max(0, v);
      if (hi >= lo && (w < lo || w > hi)) { w = J.clamp(w, lo, hi); toast('为了不与前后的行交换顺序，已设为 ' + w.toFixed(2) + ' 秒'); }
      if (J.EDIT_EXT) J.EDIT_EXT.writeMap(lt, J.parseLyrics(state.project.lyrics), i, +w.toFixed(3)); else lt[i] = +w.toFixed(3);
    } else delete state.project.timing.lineTimes[i];
    if (!isFinite(v) && J.EDIT_EXT) J.EDIT_EXT.writeMap(lt, J.parseLyrics(state.project.lyrics), i, null);
    API.actions.replan();
  }
  /** 修改某一行的歌词（保留该行的 LRC 前缀）。等价源：editLine 提交分支。 */
  function setLyricRow(src, text) {
    if (src == null) return;
    var rows = state.project.lyrics.replace(/\r/g, '').split('\n'), row = rows[src] || '';
    var pre = (row.match(/^\s*(?:\[\d+:\d+(?:[.:]\d+)?\])*/) || [''])[0];
    var body = row.slice(pre.length).trim();
    var v = String(text == null ? '' : text).trim();
    // ★ 守卫（原版 index.html:37010-37019）：仅当「非空且确有变化」才提交；否则不动歌词、不压撤销。
    //   原版还带 ok 参数（Enter 确认 / Esc 取消），但那是调用方的职责（是否调用本 action）。
    if (!v || v === body) return;
    pushEdit();
    rows[src] = pre + v;
    state.project.lyrics = rows.join('\n');
    view.onLyrics(state.project.lyrics);
    API.actions.replan(); flushSave();
    toast('已修改第 ' + (src + 1) + ' 行的歌词');
  }
  /** 删除指定行（手机行列表删除 / 桌面通用）：
   *  1) pushEdit 压撤销栈（含 overrides / exportRange，保证 Ctrl+Z / 撤销按钮完整还原）；
   *  2) 按「删除前后未删行的 src 行号」重映射 overrides 与 exportRange（行设置跟着行走，不串行）；
   *  3) timing.lineTimes / lineDurations 走稳定键映射（删一行不影响其他行时间）。
   */
  function deleteLyricRow(src) {
    if (src == null || !isFinite(+src)) return;
    src = Math.floor(+src);
    var P = state.project;
    var rows = String(P.lyrics || '').replace(/\r/g, '').split('\n');
    if (src < 0 || src >= rows.length) return;
    pushEdit();
    // edSnap 记录项补充 ov / range，便于 undoEdit 恢复
    var ed = state.undo.undo, last = ed[ed.length - 1];
    if (last) {
      var oLast = JSON.parse(last);
      if (oLast.lyrics === P.lyrics) { oLast.ov = JSON.parse(JSON.stringify(P.overrides || {})); oLast.range = P.exportRange ? Object.assign({}, P.exportRange) : null; ed[ed.length - 1] = JSON.stringify(oLast); }
    }
    // 注意：parseLyrics 的 ln.src 是「当前歌词行数组中的物理行下标」，删除一行后后续行的 src 会变化，
    // 因此用删除前 parse 结果的原始下标 m（即 plan line 索引）映射到「新行在 old lines 中的行号」。
    var oldRawLines = String(state.project.lyrics || '').replace(/\r/g, '').split('\n');
    var oldParsed = J.parseLyrics ? J.parseLyrics(state.project.lyrics) : null;
    rows.splice(src, 1);
    var newText = rows.join('\n');
    P.lyrics = newText;
    var newParsed = J.parseLyrics ? J.parseLyrics(newText) : null;
    if (oldParsed && newParsed && Array.isArray(oldParsed.lines) && Array.isArray(newParsed.lines)) {
      // 对 newParsed 的每一行，在 oldParsed.lines 中找未使用的同文本对应项（优先行号顺序匹配）
      var oldUsed = {}, lineToOldIdx = [];
      for (var ni = 0; ni < newParsed.lines.length; ni++) {
        var nl2 = newParsed.lines[ni], foundOld = -1;
        // 优先查找物理行下标仍在新 src 对应 raw 行号处的旧行
        var wantSrc = nl2.src;
        // nl2.src 在新文本中的物理行号；旧文本物理行号 = wantSrc（若它 >= src 则 +1）
        var guessPhys = wantSrc >= src ? wantSrc + 1 : wantSrc;
        for (var m0 = 0; m0 < oldParsed.lines.length; m0++) {
          if (!oldUsed[m0] && oldParsed.lines[m0] && oldParsed.lines[m0].src === guessPhys) { foundOld = m0; break; }
        }
        if (foundOld < 0) {
          for (var m1 = 0; m1 < oldParsed.lines.length; m1++) {
            if (!oldUsed[m1] && oldParsed.lines[m1] && oldParsed.lines[m1].text === nl2.text) { foundOld = m1; break; }
          }
        }
        if (foundOld >= 0) oldUsed[foundOld] = true;
        lineToOldIdx.push(foundOld);
      }
      var newOv = {};
      var oldOv = P.overrides || {};
      for (var k = 0; k < lineToOldIdx.length; k++) {
        var om = lineToOldIdx[k];
        if (om >= 0 && oldOv[om] != null) newOv[k] = oldOv[om];
      }
      P.overrides = newOv;
      if (P.exportRange) {
        var nf = -1, nt = -1;
        for (var j = 0; j < lineToOldIdx.length; j++) {
          var findOld = lineToOldIdx[j];
          if (findOld >= P.exportRange.from && findOld <= P.exportRange.to) { if (nf < 0) nf = j; nt = j; }
        }
        P.exportRange = nf >= 0 ? { from: nf, to: nt } : null;
      }
    }
    view.onLyrics(P.lyrics);
    API.actions.replan();
    flushSave();
    view.onEditStack();
    emit();
  }
  function setLineLayout(i, layout) { setOv(i, { layout: layout || undefined }); API.actions.replan(); }
  function setLineCuts(i, n) { remember(); setOv(i, { cuts: +n || undefined, single: undefined }); API.actions.replan(); commit(); seek((state.plan.lines[i] ? state.plan.lines[i].start : 0) + 0.001); }
  function toggleLineLock(i) {
    var cur = state.project.overrides[i] || {};
    var ln = state.plan.lines[i];
    if (cur.lock) setOv(i, { lock: false, lockedSeed: undefined, lockedCuts: undefined });
    else setOv(i, { lock: true, lockedSeed: ln.seed, lockedCuts: J.lineSnapshot(state.plan, i) || undefined });
    API.actions.replan();
  }
  function diceLine(i) {
    var cur = state.project.overrides[i] || {};
    setOv(i, { seed: (cur.seed | 0) + 1, lock: false, lockedSeed: undefined, lockedCuts: undefined });
    API.actions.replan(); seek((state.plan.lines[i] ? state.plan.lines[i].start : 0) + 0.001);
  }
  /** 镜头开始时间（相对行起点，秒）。等价源：renderLines 的 .cut-time change。 */
  function setCutTime(i, k, absSeconds) {
    pushEdit();
    var ct = Object.assign({}, (state.project.overrides[i] || {}).cutTime || {});
    var ln = state.plan.lines[i];
    // 原版在渲染闭包里捕获 c（该行第 k 个非特殊镜头），清空输入时 seek 到它的起点（index.html:36978）。
    // 必须在 replan() 之前取，因为 replan 会重算 plan.cuts。
    var c0 = state.plan.cuts.filter(function (c) { return c.line === i && J.LAYOUTS[c.layout] && !J.LAYOUTS[c.layout].special; })[k];
    if (isFinite(absSeconds)) ct[k] = +Math.max(0, absSeconds - ln.start).toFixed(3); else delete ct[k];
    setOv(i, { cutTime: Object.keys(ct).length ? ct : undefined });
    API.actions.replan();
    seek(Math.max(0, isFinite(absSeconds) ? absSeconds : (c0 ? c0.start : 0)) + 0.001);
  }
  function setTimingLineTimesEmpty() { state.project.timing.lineTimes = {}; API.actions.replan(); }
  /* ===== 1.3.6 时间编辑扩展：间奏 / 单行时长 / 水印 ===== */
  function setInterludes(list) {
    state.project.timing.interludes = J.EDIT_EXT ? J.EDIT_EXT.normInterludes(list) : [];
    API.actions.replan();
  }
  function addInterlude(t, secs) {
    if (!J.EDIT_EXT) return null;
    pushEdit();
    var T = state.project.timing;
    T.interludes = J.EDIT_EXT.addInterlude(T.interludes, t, secs);
    API.actions.replan(); flushSave();
    toast('已在 ' + J.fmtTime(+t || 0) + ' 插入间奏（可在时间轴上拖动）');
    return T.interludes;
  }
  function updateInterlude(id, patch) {
    if (!J.EDIT_EXT) return null;
    state.project.timing.interludes = J.EDIT_EXT.updateInterlude(state.project.timing.interludes, id, patch);
    API.actions.replan();
    return state.project.timing.interludes;
  }
  function removeInterlude(id) {
    if (!J.EDIT_EXT) return null;
    pushEdit();
    state.project.timing.interludes = J.EDIT_EXT.removeInterlude(state.project.timing.interludes, id);
    API.actions.replan(); flushSave();
    toast('已删除间奏');
    return state.project.timing.interludes;
  }
  function setLineDuration(i, secs) {
    if (!J.EDIT_EXT) return null;
    pushEdit();
    var T = state.project.timing, parsed = J.parseLyrics(state.project.lyrics);
    if (!T.lineDurations) T.lineDurations = {};
    J.EDIT_EXT.writeMap(T.lineDurations, parsed, +i, isFinite(secs) ? +secs : null);
    API.actions.replan(); flushSave();
    return T.lineDurations;
  }
  function setWatermark(patch) {
    /* 深一层合并：image / text 子对象各自 Object.assign，保证只改 text.x 不会丢掉 image.x */
    var old = state.project.watermark || {}, p = patch || {};
    var merged = Object.assign({}, old, p);
    if (p.image || old.image) merged.image = Object.assign({}, old.image || {}, p.image || {});
    if (p.text || old.text) merged.text = Object.assign({}, old.text || {}, p.text || {});
    state.project.watermark = J.WATERMARK ? J.WATERMARK.normalize(merged) : null;
    API.actions.replan(); autosave(); view.onWatermark();
  }
  function setBpm(v) { state.project.timing.bpm = Math.max(0, parseFloat(v) || 0); API.actions.replan(); }
  function setOffset(v) { state.project.timing.offset = Math.max(0, parseFloat(v) || 0); API.actions.replan(); }
  /** 歌词整体偏移（秒，可负）：正数 = 歌词延后。 */
  function setLyricOffset(v) {
    var x = parseFloat(v);
    state.project.timing.lyricOffset = isFinite(x) ? J.clamp(x, -10, 10) : 0;
    API.actions.replan();
  }
  function setLineScale(v) { state.project.timing.lineScale = J.clamp(parseFloat(v) || 1, 0.3, 4); API.actions.replan(); }
  function setSnap(on) { state.project.timing.snap = !!on; API.actions.replan(); }
  /**
   * fx 字段写入。原版是 6 个独立 handler，语义并不统一
   * （index.html:37472 滑块 / 37923 flash / 37939 koma / 37940 hud / 37941 hideNo / 37942 hideTime）：
   *   滑块 7 项 : fx[k]=+v;      mood=null; replanSoon(120)
   *   flash     : fx.flash=checked;          replan()            （不置 mood、不入历史）
   *   koma      : fx.koma=k; fx.onTwos=k>0;  mood=null; replan()
   *   hud       : fx.hud=value;              replan()            （不置 mood）
   *   hideNo    : remember(); fx.hideNo=checked;     API.actions.replan(); commit()
   *   hideTime  : remember(); fx.hideTime=checked;   API.actions.replan(); commit()
   */
  function setFx(key, v) {
    if (key === 'flash') { state.project.fx.flash = v; API.actions.replan(); return; }
    if (key === 'hud') { state.project.fx.hud = v; API.actions.replan(); return; }
    if (key === 'koma') { state.project.fx.koma = v; state.project.fx.onTwos = v > 0; state.project.mood = null; API.actions.replan(); return; }
    if (key === 'hideNo') { remember(); state.project.fx.hideNo = v; API.actions.replan(); commit(); return; }
    if (key === 'hideTime') { remember(); state.project.fx.hideTime = v; API.actions.replan(); commit(); return; }
    state.project.fx[key] = v; state.project.mood = null; replanSoon(120);   // 7 个滑块
  }
  function setSeed(v) { state.project.seed = parseInt(v, 10) || 0; API.actions.replan(); }
  function setAspect(v) { state.project.aspect = v; view.onProject(state.project); API.actions.replan(); }
  // ★ 通知义务（关键）：以下 4 个 setter 只改 state.project、不重排（不 replan）。
  //   原版（jizura-src/zh-hans/index.html）里这些字段绑在**原生表单元素**上，元素自身会更新；
  //   而移动端是 React 声明式渲染，靠 emit() → useSyncExternalStore 重渲染。
  //   若只 autosave()/flushSave() 而不 emit()，界面不会变 —— 用户表现为「点了没反应」，
  //   直到别的会 replan/emit 的操作（如 setCenterFree）顺带触发一次重渲染，才把状态补显出来。
  //   故这 4 个 setter 一律补 view.onProject(state.project) + emit()（不 replan：均不影响编排 plan）。
  function setRes(v) { state.project.res = +v; view.onProject(state.project); autosave(); emit(); }
  function setFps(v) { state.project.fps = +v; view.onProject(state.project); API.actions.replan(); }
  function setQuality(v) { state.project.quality = v; view.onProject(state.project); autosave(); emit(); }
  function setKeyBg(v) { state.project.keyBg = v; view.onProject(state.project); API.actions.replan(); flushSave(); }
  function setIncludeAudio(on) { state.project.includeAudio = !!on; view.onProject(state.project); autosave(); emit(); }
  function setCenterFree(on) { state.project.centerFree = !!on; view.onProject(state.project); API.actions.replan(); flushSave(); }
  function setCenterDir(v) { state.project.centerDir = v; view.onProject(state.project); API.actions.replan(); flushSave(); }
  function setTheme(themeId) { state.project.themeId = J.THEMES[themeId] ? themeId : null; view.onProject(state.project); flushSave(); emit(); }

  /* =========================================================================
   * 自定义背景（图片库在 IndexedDB；这里只改项目字段与重排）
   * ====================================================================== */
  function bgNorm() {
    if (!J.CUSTOM_BG || !J.CUSTOM_BG.normalize) return { version: 1, defaultImage: null, segments: [] };
    state.project.background = J.CUSTOM_BG.normalize(state.project.background);
    return state.project.background;
  }
  function bgMaxLine() {
    var n = state.plan ? state.plan.lines.length : 0;
    return Math.max(0, n - 1);
  }
  function setBackgroundDefault(imageId) {
    remember();
    var bg = bgNorm();
    if (typeof imageId === 'string' && imageId) {
      if (imageId.indexOf('vid_') === 0) { bg.defaultVideo = imageId; bg.defaultImage = null; }
      else { bg.defaultImage = imageId; bg.defaultVideo = null; }
    } else {
      bg.defaultImage = null; bg.defaultVideo = null;
    }
    bgPrefetchVideo();
    view.onProject(state.project); API.actions.replan(); commit(); flushSave();
  }
  function clearBackgroundDefault() {
    setBackgroundDefault(null);
  }
  function setBackgroundSegment(seg) {
    if (!seg || typeof seg !== 'object' || (!seg.imageId && !seg.videoId)) return;
    remember();
    var bg = bgNorm();
    var max = bgMaxLine();
    var from = J.clamp(parseInt(seg.from, 10) || 0, 0, max);
    var to = J.clamp(parseInt(seg.to, 10) || from, from, max);
    var id = typeof seg.id === 'string' && seg.id ? seg.id : ('bg_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7));
    var cur = null;
    for (var i = 0; i < bg.segments.length; i++) if (bg.segments[i].id === id) { cur = bg.segments[i]; break; }
    var isVideo = !!(seg.videoId || (cur && cur.kind === 'video' && !seg.imageId));
    var base = {
      id: id, from: from, to: to,
      fit: 'cover', opacity: 1, dim: 0.22, blur: 0, fade: 0.35,
    };
    if (isVideo) {
      base.kind = 'video';
      base.videoId = seg.videoId || (cur && cur.videoId) || null;
      base.offset = 0; base.loop = true; base.speed = 1; base.volume = 0;
      base.imageId = null;
    } else {
      base.kind = 'image';
      base.imageId = seg.imageId || (cur && cur.imageId) || null;
      base.videoId = null;
    }
    var next = Object.assign(base, cur || {}, seg, { id: id, from: from, to: to, kind: base.kind });
    if (next.kind === 'video') {
      next.imageId = null;
      next.offset = J.clamp(+next.offset || 0, 0, 86400);
      next.speed = J.clamp(+next.speed || 1, 0.25, 3);
      next.loop = next.loop !== false;
      next.volume = 0;
    } else {
      next.videoId = null;
    }
    if (cur) Object.assign(cur, next); else bg.segments.push(next);
    bg.segments.sort(function (a, b) { return a.from - b.from || a.to - b.to; });
    bgPrefetchVideo();
    view.onProject(state.project); API.actions.replan(); commit(); flushSave();
    return id;
  }
  /** 设置完背景立刻解出「当前播放头那一帧」，避免预览里先闪几帧空背景。 */
  function bgPrefetchVideo() {
    if (!J.CUSTOM_BG || !J.CUSTOM_BG.decodeFrame) return;
    var bg = state.project && state.project.background;
    if (!bg) return;
    var vid = bg.defaultVideo;
    if (!vid && bg.segments) {
      for (var i = 0; i < bg.segments.length; i++) if (bg.segments[i].videoId) { vid = bg.segments[i].videoId; break; }
    }
    if (!vid) return;
    var fps = state.plan ? (state.plan.fps || 24) : 24;
    var t = state.t || 0;
    try {
      J.CUSTOM_BG.loadVideo(vid).then(function () {
        return J.CUSTOM_BG.decodeFrame(vid, Math.floor(t * fps), fps, 1280);
      }).then(function () {
        state.need = true;
      }).catch(function () {});
    } catch (e) {}
  }
  /** 删除图片库中的素材：先从项目背景里去掉引用（默认+分段），再从 IndexedDB 删除 */
  function removeBackgroundMedia(id) {
    if (!id || !J.CUSTOM_BG || typeof J.CUSTOM_BG.remove !== 'function') return Promise.resolve(false);
    remember();
    var bg = bgNorm();
    if (bg.defaultImage === id) bg.defaultImage = null;
    if (bg.defaultVideo === id) bg.defaultVideo = null;
    bg.segments = (bg.segments || []).filter(function (s) { return s.imageId !== id && s.videoId !== id; });
    view.onProject(state.project); API.actions.replan(); commit(); flushSave();
    return J.CUSTOM_BG.remove(id).then(function (ok) {
      try { view.onToast('已从图片库删除'); } catch (e) {}
      return ok;
    }).catch(function (e) {
      try { view.onToast('删除失败：' + ((e && e.message) || e)); } catch (e2) {}
      return false;
    });
  }
  function removeBackgroundSegment(id) {
    if (!id) return;
    remember();
    var bg = bgNorm();
    bg.segments = bg.segments.filter(function (s) { return s.id !== id; });
    view.onProject(state.project); API.actions.replan(); commit(); flushSave();
  }
  /** 滑块拖动中的热更新：只改值 + 延迟重排，不写方案历史（提交由 change 触发）。 */
  var bgDragDirty = false, bgCommitTimer = 0;
  function scheduleBgCommit() {
    clearTimeout(bgCommitTimer);
    /* 桌面有 change 事件立即提交；移动端没有可靠的拖拽结束事件，
       这里做 600ms 静默提交，保证撤销栈一定能回到拖动前。 */
    bgCommitTimer = setTimeout(function () {
      bgCommitTimer = 0;
      if (!bgDragDirty) return;
      bgDragDirty = false;
      commit(); flushSave();
    }, 600);
  }
  function updateBackgroundSegment(id, patch) {
    if (!id || !patch) return;
    if (!bgDragDirty) { remember(); bgDragDirty = true; }
    var bg = bgNorm();
    for (var i = 0; i < bg.segments.length; i++) {
      if (bg.segments[i].id !== id) continue;
      if (patch.fit != null) bg.segments[i].fit = patch.fit === 'contain' ? 'contain' : 'cover';
      if (patch.opacity != null) bg.segments[i].opacity = J.clamp(+patch.opacity || 0, 0, 1);
      if (patch.dim != null) bg.segments[i].dim = J.clamp(+patch.dim || 0, 0, 0.9);
      if (patch.blur != null) bg.segments[i].blur = J.clamp(+patch.blur || 0, 0, 24);
      if (patch.fade != null) bg.segments[i].fade = J.clamp(+patch.fade || 0, 0, 3);
      if (patch.offset != null) bg.segments[i].offset = J.clamp(+patch.offset || 0, 0, 86400);
      if (patch.speed != null) bg.segments[i].speed = J.clamp(+patch.speed || 1, 0.25, 3);
      if (patch.loop != null) bg.segments[i].loop = !!patch.loop;
      break;
    }
    view.onProject(state.project);
    replanSoon(40);
    emit();
    scheduleBgCommit();
  }
  function commitBackground() {
    clearTimeout(bgCommitTimer); bgCommitTimer = 0;
    bgDragDirty = false;
    commit(); flushSave();
  }
  function clearBackground() {
    remember();
    state.project.background = { version: 2, defaultImage: null, defaultVideo: null, segments: [] };
    view.onProject(state.project); API.actions.replan(); commit(); flushSave();
  }
  function refreshBackground() {
    view.onProject(state.project); API.actions.replan(); flushSave();
  }

  /* =========================================================================
   * 深度（等价源：与 S.mode 解耦）
   * ====================================================================== */
  function setDepth(d) { state.depth = d === 'pro' ? 'pro' : 'easy'; view.onDepth(state.depth); emit(); }

  /* =========================================================================
   * 导出编排的共享入口（参数/文件名/范围由控制器统一；进度/取消透传）
   * 壳层负责具体 UI（按钮/进度条），控制器提供 runExport 的核心参数解析。
   * ====================================================================== */
  function beginExport() {
    if (state.exporting) return null;
    pause();
    var ac = new AbortController();
    state.exporting = ac;
    emit();
    return ac;
  }
  function endExport() { state.exporting = null; state.need = true; emit(); }
  function exportParams(kind) {
    return {
      plan: state.plan,
      project: state.project,
      audio: state.project.includeAudio !== false ? state.audio : null,
      quality: state.project.quality || 'high',
      range: exportRange(),
      transparent: kind === 'pnga',
      layers: kind === 'pngl',
      baseName: baseName(),
      suffix: rangeSuffix()
    };
  }
  /** 缺失用户字体检查（导出前），返回缺失字体数组。 */
  function missingFonts() {
    var keys = J.fontsOfPlan(state.plan).concat(Object.values(state.project.fonts || {}));
    return J.missingUserFonts(keys);
  }
  function ensureFontsForExport() {
    var txt = state.project.lyrics + (state.project.title || '') + (state.project.artist || '') + HUD_CHARS;
    return Promise.resolve(J.ensureFonts(txt, J.fontsOfPlan(state.plan)));
  }

  /* =========================================================================
   * init —— 壳在加载后调用一次
   * ====================================================================== */
  function init(opts) {
    opts = opts || {};
    if (opts.shell) state.shell = opts.shell;
    if (opts.depth) state.depth = opts.depth === 'pro' ? 'pro' : 'easy';
    if (opts.host) host = opts.host;
    if (opts.storage) store = opts.storage;
    else if (host && host.storage) store = host.storage;
    if (opts.view) {
      var ks = Object.keys(opts.view);
      for (var i = 0; i < ks.length; i++) if (typeof opts.view[ks[i]] === 'function') view[ks[i]] = opts.view[ks[i]];
    }
    if (!state.renderer) state.renderer = new J.Renderer();

    state.project = opts.project ? mergeProject(opts.project) : loadLocal();
    fontKey = '';
    view.onHostReady(host);
    view.onProject(state.project);
    view.onLyrics(state.project.lyrics);
    view.onDepth(state.depth);
    API.actions.replan();
    commit();
    emit();
    if (J.CUSTOM_BG && J.CUSTOM_BG.prefetchProject) {
      J.CUSTOM_BG.prefetchProject(state.project).then(function () { if (state.project) API.actions.replan(); }).catch(function () {});
    }
    return API;
  }

  /* -------------------------------------------------------------------------
   * 公共 API（§3.2）
   * ---------------------------------------------------------------------- */
  var API = {
    /* 状态（与 J.ui 同一对象） */
    state: state,
    /* 订阅 */
    subscribe: subscribe,
    snapshot: snapshot,
    /* 动作 */
    actions: {
      replan: replan, replanSoon: replanSoon,
      omakase: omakase, shuffle: shuffle, reseed: reseed, swapOnly: swapOnly, randomPalette: randomPalette,
      foliaRandom: foliaRandom, foliaPick: foliaPick, foliaParam: foliaParam, foliaPalette: foliaPalette,
      setFoliaMode: setFoliaMode, setRenderMode: setRenderMode,
      zilux2Random: zilux2Random, setZilux2Mode: setZilux2Mode, zilux2Param: zilux2Param, zilux2Palette: zilux2Palette,
      rerollPart: rerollPart, rerollCurrentCut: rerollCurrentCut,
      histPrev: histPrev, histNext: histNext,
      play: play, pause: pause, toggle: toggle, seek: seek, setLoop: setLoop, cycleLoop: cycleLoop, advance: advance, setT0: setT0,
      commit: commit, remember: remember, undo: undoEdit, redo: redoEdit, pushEdit: pushEdit,
      setExportRange: setExportRange, setRangeFrom: setRangeFrom, setRangeTo: setRangeTo,
      tapStart: tapStart, tapHit: tapNow, tapUndo: tapBack, tapStop: stopTap, tapCut: tapCut,
      setTapRate: setTapRate, setTapCount: setTapCount,
      setDepth: setDepth,
      loadProject: loadProject, serializeProject: serializeProject, resetAll: resetAll,
      flushSave: flushSave, autosave: autosave, loadLocal: loadLocal,
      /* 行 / 歌词 / 时间 编辑 */
      setLyricText: setLyricText, setLyricRow: setLyricRow, deleteLyricRow: deleteLyricRow, setTitle: setTitle, setArtist: setArtist, setLang: setLang,
      setLineTime: setLineTime, setLineLayout: setLineLayout, setLineCuts: setLineCuts,
      toggleLineLock: toggleLineLock, diceLine: diceLine, setCutTime: setCutTime,
      setCutTech: setCutTech, setCutLayout: setCutLayout, setOv: setOv,
      setTimingLineTimesEmpty: setTimingLineTimesEmpty,
      addInterlude: addInterlude, updateInterlude: updateInterlude, removeInterlude: removeInterlude,
      setLineDuration: setLineDuration, setWatermark: setWatermark,
      setBpm: setBpm, setOffset: setOffset, setLyricOffset: setLyricOffset, setLineScale: setLineScale, setSnap: setSnap,
      setFx: setFx, setSeed: setSeed,
      setAspect: setAspect, setRes: setRes, setFps: setFps, setQuality: setQuality, setKeyBg: setKeyBg,
      setIncludeAudio: setIncludeAudio, setCenterFree: setCenterFree, setCenterDir: setCenterDir, setTheme: setTheme,
      setBackgroundDefault: setBackgroundDefault, setBackgroundSegment: setBackgroundSegment,
      removeBackgroundMedia: removeBackgroundMedia,
      clearBackgroundDefault: clearBackgroundDefault, updateBackgroundSegment: updateBackgroundSegment,
      commitBackground: commitBackground, removeBackgroundSegment: removeBackgroundSegment,
      clearBackground: clearBackground, refreshBackground: refreshBackground,
      toggleTechLock: toggleTechLock, toggleParamLock: toggleParamLock,
      loadLrc: loadLrc, clearLyrics: clearLyrics, saveLrc: saveLrc,
      saveProject: saveProject, saveAePlan: saveAePlan, saveFile: saveFile,
      loadAudioFile: loadAudioFile, restoreSong: restoreSong, restoreFonts: restoreFonts,
      /* 导出编排共享入口 */
      beginExport: beginExport, endExport: endExport, exportParams: exportParams,
      missingFonts: missingFonts, ensureFontsForExport: ensureFontsForExport, ensureFonts: ensureFonts
    },
    /* 查询（纯函数，无副作用） */
    queries: {
      foliaModes: function () { return J.FOLIA ? J.FOLIA.ORDER.map(function (id) { var d = J.FOLIA.MODES[id]; return { id: id, name: d.name, desc: d.desc || '', params: d.params || {}, palettes: d.palettes || null }; }) : []; },
      foliaPalettes: function () { return J.FOLIA ? J.FOLIA.PALETTE_ORDER.map(function (id) { return { id: id, name: J.FOLIA.PALETTES[id].name }; }) : []; },
      exportRange: exportRange,
      exportRangeLines: exportRangeLines,
      rangeSuffix: rangeSuffix,
      baseName: baseName,
      cutAround: cutAround,
      activeLoopRange: activeLoopRange,
      loopRange: loopRange,
      playRate: playRate,
      lyricCutK: lyricCutK,
      cutGroupVal: cutGroupVal,
      cutTechSlot: cutTechSlot,
      cutQuietSlot: cutQuietSlot,
      background: function () { return J.CUSTOM_BG ? J.CUSTOM_BG.normalize(state.project && state.project.background) : null; },
      groupName: groupName,
      canUndoEdit: canUndoEdit,
      tapOpts: tapOpts,
      isExporting: function () { return !!state.exporting; }
    },
    /* 视图钩子（壳可运行时替换） */
    view: view,
    /* 宿主 */
    host: host,
    getHost: function () { return host; },
    setHost: function (h) { host = h; if (h && h.storage) store = h.storage; return host; },
    /* 生命周期 */
    init: init
  };

  /* 兼容旧契约：J.ui === JIZURA_APP.state（同一对象） */
  J.ui = state;
  /* J.uiApi：与旧版签名保持兼容（供 After Effects 面板等宿主） */
  J.uiApi = {
    toast: toast, replan: replan, syncUI: function () { view.onProject(state.project); },
    pause: pause, seek: seek, flushSave: flushSave,
    loadAudioFile: loadAudioFile, restartPreview: function () { view.onRestartPreview(); },
    exportRange: exportRange, exportRangeLines: exportRangeLines
  };

  window.JIZURA_APP = API;
})();
