'use strict';
/* ============================================================================
 * desktop/renderer/folia-orig-settings.js — 原版 Folia 可调面板（OBS 嵌入层）
 * ----------------------------------------------------------------------------
 * 只做三件事，不改 core/folia-orig/ 原版文件：
 *   1. 把原版 ObsBrowserSourceApp 消费的 config 字段做成可持久化设置
 *      （localStorage：jz.foliaOrig.settings.v1）；
 *   2. 暴露 window.FOLIA_ORIG_SETTINGS.apply(cfg)，由 folia-orig-renderer.js
 *      在 push('config') 之前调用，把设置合并进 cfg；
 *   3. 提供一个可拖动的“Folia 设置”浮动面板（仅在 project.mode === 'folia'
 *      时显示左上角入口按钮），改动即时写入 localStorage 并通知订阅者。
 *
 * 字段来源（原版 0.7.23 构建产物 core/folia-orig/assets）：
 *   - bootstrap-DX7063nY.js  Pje(ObsBrowserSourceApp) / nv / F_ / aq 设置弹窗
 *   - useVisualizerSettingsStore / useThemeSettingsStore / registry / tuningRegistry
 *   - playerOverlayLayout-BBWFVmlX.js 背景条目(common / latent / monet / nomand / sora)
 * 原版 OBS 的 showText 在 Pje 里写死为 true，因此“底部字幕显示”做成语义开关：
 *   关 → subtitleOverlayOpacity = 0（原版 UI 滑块下限 0.2，这里放宽到 0 用于隐藏）。
 *
 * 对外 API：见文件末尾 window.FOLIA_ORIG_SETTINGS。
 * ========================================================================== */
(function (global) {
  'use strict';

  var doc = global.document;
  var STORAGE_KEY = 'jz.foliaOrig.settings.v1';
  var POS_KEY = 'jz.foliaOrig.settings.panel.v1';

  /* 默认值 = 原版默认（latent 取自 noLyricLines Ne；其余取自各 store 默认 / JIZURA 旧 cfg 基线）。
   * latentDynamicOnlyInPlayer 默认 false：原版默认 true 在非播放页会让背景静止，
   * 这里作为 OBS 嵌入层希望预览默认就是动态的。 */
  var DEFAULTS = {
    visualizerOpacity: 1,
    lyricsFontScale: 1,
    staticMode: false,
    isDaylight: false,

    showBottomSubtitle: true,
    subtitleOverlayOpacity: 1,
    subtitleFontScale: 1,
    subtitleContentMode: 'translation',
    showSubtitleTranslation: true,
    hideTranslationSubtitle: false,
    subtitleOverlayBackground: true,
    subtitleUpcomingLyricsBlur: true,

    showHarmonySubtitle: true,
    harmonySubtitleBackground: true,

    backgroundMode: 'latent',
    transparentBackground: false,
    commonOpacity: 0.75,
    useCoverColorBg: false,
    disableGeometricBackground: false,
    disableVignette: false,
    soraBlank: false,

    latentDisplayMode: 'both',
    latentColorSource: 'cover-theme',
    latentDynamicOnlyInPlayer: false,
    latentEnhancedBeatResponse: true,
    latentDitheringSpeed: 0.1,
    latentDitheringAudioSpeed: 1.2,
    latentDitheringSize: 2.5,
    latentDitheringOpacity: 0.55,
    latentMeshSpeed: 0.3,
    latentMeshAudioSpeed: 2,
    latentMeshDistortion: 0.8,
    latentMeshSwirl: 0.1,
    latentOverlayEnabled: true,
    latentOverlayOpacity: 0.35
  };

  var SECTIONS = [
    {
      title: '歌词动画',
      items: [
        { key: 'visualizerOpacity', label: '歌词动画不透明度', type: 'range', min: 0.2, max: 1, step: 0.05, fmt: 'pct' },
        { key: 'lyricsFontScale', label: '歌词字号', type: 'range', min: 0.85, max: 1.4, step: 0.05, fmt: 'x' },
        { key: 'staticMode', label: '静态模式', type: 'check', hint: '冻结动态背景与微动效，降低占用' },
        { key: 'isDaylight', label: '日间亮色', type: 'check', hint: '切换主题亮色版本（isDaylight）' }
      ]
    },
    {
      title: '底部字幕',
      items: [
        { key: 'showBottomSubtitle', label: '显示底部字幕', type: 'check', hint: '关闭＝把字幕透明度设为 0' },
        {
          key: 'subtitleOverlayOpacity', label: '字幕透明度', type: 'range', min: 0.2, max: 1, step: 0.05, fmt: 'pct',
          disabled: function (s) { return !s.showBottomSubtitle; }
        },
        { key: 'subtitleFontScale', label: '字幕缩放', type: 'range', min: 0.85, max: 1.4, step: 0.05, fmt: 'x' },
        {
          key: 'subtitleContentMode', label: '副字幕内容', type: 'select',
          options: [
            { value: 'translation', label: '翻译' },
            { value: 'romanization', label: '罗马音' },
            { value: 'both', label: '罗马音 + 翻译' },
            { value: 'none', label: '不显示' }
          ]
        },
        { key: 'showSubtitleTranslation', label: '显示歌词翻译', type: 'check' },
        { key: 'hideTranslationSubtitle', label: '隐藏翻译字幕', type: 'check', hint: '原版 hideTranslationSubtitle' },
        { key: 'subtitleOverlayBackground', label: '字幕光晕背景', type: 'check' },
        { key: 'subtitleUpcomingLyricsBlur', label: '未唱到的歌词模糊', type: 'check' }
      ]
    },
    {
      title: '和声字幕（顶部）',
      items: [
        { key: 'showHarmonySubtitle', label: '显示和声字幕', type: 'check' },
        {
          key: 'harmonySubtitleBackground', label: '和声字幕光晕背景', type: 'check',
          disabled: function (s) { return !s.showHarmonySubtitle; }
        }
      ]
    },
    {
      title: '背景与动态背景',
      items: [
        {
          key: 'backgroundMode', label: '背景类型', type: 'select',
          options: [
            { value: 'common', label: '通用（几何背景）' },
            { value: 'latent', label: '隐现（动态着色器）' },
            { value: 'monet', label: '莫奈' },
            { value: 'nomand', label: '漫游' },
            { value: 'sora', label: '星空（空）' }
          ]
        },
        { key: 'transparentBackground', label: '透明背景', type: 'check', hint: '不绘制背景层，只保留歌词动画' },

        { key: 'useCoverColorBg', label: '封面取色背景', type: 'check', group: 'common', hint: '用封面生成背景底色（useCoverColorBg）' },
        {
          key: 'commonOpacity', label: '封面底色不透明度', type: 'range', min: 0, max: 1, step: 0.05, fmt: 'pct', group: 'common',
          disabled: function (s) { return !s.useCoverColorBg; }
        },
        { key: 'disableGeometricBackground', label: '隐藏通用几何背景', type: 'check', group: 'common' },
        { key: 'disableVignette', label: '关闭背景暗角', type: 'check', group: 'common' },

        {
          key: 'latentDisplayMode', label: '隐现显示模式', type: 'select', group: 'latent',
          options: [
            { value: 'both', label: '抖动 + 网格' },
            { value: 'dithering', label: '仅抖动' },
            { value: 'mesh', label: '仅网格' }
          ]
        },
        {
          key: 'latentColorSource', label: '隐现颜色来源', type: 'select', group: 'latent',
          options: [
            { value: 'cover-theme', label: '封面 + 主题色' },
            { value: 'cover-only', label: '仅封面' }
          ]
        },
        { key: 'latentDynamicOnlyInPlayer', label: '仅播放页动态', type: 'check', group: 'latent', hint: '关闭＝预览中也持续动画' },
        { key: 'latentEnhancedBeatResponse', label: '增强节拍响应', type: 'check', group: 'latent' },
        { key: 'latentDitheringSpeed', label: '抖动速度', type: 'range', min: 0, max: 2, step: 0.05, fmt: 'f2', group: 'latent' },
        { key: 'latentDitheringAudioSpeed', label: '抖动音频响应', type: 'range', min: 0, max: 2, step: 0.05, fmt: 'f2', group: 'latent' },
        { key: 'latentDitheringSize', label: '抖动颗粒大小', type: 'range', min: 0.5, max: 8, step: 0.1, fmt: 'f1', group: 'latent' },
        { key: 'latentDitheringOpacity', label: '抖动不透明度', type: 'range', min: 0, max: 1, step: 0.05, fmt: 'pct', group: 'latent' },
        { key: 'latentMeshSpeed', label: '网格运动速度', type: 'range', min: 0, max: 2, step: 0.05, fmt: 'f2', group: 'latent' },
        { key: 'latentMeshAudioSpeed', label: '网格音频响应', type: 'range', min: 0, max: 2, step: 0.05, fmt: 'f2', group: 'latent' },
        { key: 'latentMeshDistortion', label: '网格扭曲', type: 'range', min: 0, max: 2, step: 0.05, fmt: 'f2', group: 'latent' },
        { key: 'latentMeshSwirl', label: '网格旋涡', type: 'range', min: 0, max: 1, step: 0.05, fmt: 'f2', group: 'latent' },
        { key: 'latentOverlayEnabled', label: '启用叠加层', type: 'check', group: 'latent' },
        {
          key: 'latentOverlayOpacity', label: '叠加层不透明度', type: 'range', min: 0, max: 1, step: 0.05, fmt: 'pct', group: 'latent',
          disabled: function (s) { return !s.latentOverlayEnabled; }
        },

        { key: 'soraBlank', label: '纯色空背景', type: 'check', group: 'sora', hint: '隐藏星空（原版 sora blank）' }
      ]
    }
  ];

  var GROUP_TITLES = { common: '通用背景（common）', latent: '隐现背景（latent 动态着色器）', sora: '星空背景（sora）' };
  var GROUP_VISIBLE = {
    common: function (s) { return s.backgroundMode === 'common'; },
    latent: function (s) { return s.backgroundMode === 'latent'; },
    sora: function (s) { return s.backgroundMode === 'sora'; }
  };

  var ITEMS = {};
  SECTIONS.forEach(function (sec) {
    sec.items.forEach(function (it) { ITEMS[it.key] = it; });
  });

  function num(v, min, max, def) {
    v = typeof v === 'number' ? v : parseFloat(v);
    if (!isFinite(v)) v = def;
    if (v < min) v = min;
    if (v > max) v = max;
    return v;
  }

  function normalize(raw) {
    var out = {};
    var k;
    for (k in DEFAULTS) out[k] = DEFAULTS[k];
    if (!raw || typeof raw !== 'object') return out;
    for (k in ITEMS) {
      if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
      var it = ITEMS[k];
      var v = raw[k];
      if (it.type === 'check') {
        out[k] = !!v;
      } else if (it.type === 'select') {
        for (var i = 0; i < it.options.length; i++) {
          if (it.options[i].value === v) { out[k] = v; break; }
        }
      } else {
        out[k] = num(v, it.min, it.max, DEFAULTS[k]);
      }
    }
    return out;
  }

  function loadState() {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      return normalize(raw ? JSON.parse(raw) : null);
    } catch (e) {
      return normalize(null);
    }
  }

  var state = loadState();
  var subs = [];
  var ui = null;

  function snapshot() {
    return JSON.parse(JSON.stringify(state));
  }

  function save() {
    try { global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  function emit(key) {
    var i;
    var snap = snapshot();
    for (i = 0; i < subs.length; i++) {
      try { subs[i](snap, key); } catch (e) {}
    }
    if (ui && ui.refresh) { try { ui.refresh(); } catch (e) {} }
    try {
      if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
        global.dispatchEvent(new global.CustomEvent('folia-orig-settings', { detail: { key: key, state: snap } }));
      }
    } catch (e) {}
  }

  /** 订阅设置变化：callback(state, changedKey)。返回取消订阅函数。 */
  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    subs.push(fn);
    return function () {
      var i = subs.indexOf(fn);
      if (i >= 0) subs.splice(i, 1);
    };
  }

  function set(key, raw) {
    var it = ITEMS[key];
    if (!it) return;
    var v;
    if (it.type === 'check') {
      v = !!raw;
    } else if (it.type === 'select') {
      v = raw;
      var ok = false;
      for (var i = 0; i < it.options.length; i++) if (it.options[i].value === raw) { ok = true; break; }
      if (!ok) return;
    } else {
      v = num(raw, it.min, it.max, DEFAULTS[key]);
    }
    if (state[key] === v) {
      if (ui && ui.refresh) ui.refresh();
      return;
    }
    state[key] = v;
    save();
    emit(key);
  }

  /** 批量设置：patch 为 { key: value }，只触发一次变更通知。 */
  function setMany(patch) {
    if (!patch || typeof patch !== 'object') return;
    var changed = false;
    for (var key in patch) {
      var it = ITEMS[key];
      if (!it) continue;
      var raw = patch[key];
      var v;
      if (it.type === 'check') {
        v = !!raw;
      } else if (it.type === 'select') {
        var ok = false;
        for (var i = 0; i < it.options.length; i++) if (it.options[i].value === raw) { ok = true; break; }
        if (!ok) continue;
        v = raw;
      } else {
        v = num(raw, it.min, it.max, DEFAULTS[key]);
      }
      if (state[key] !== v) { state[key] = v; changed = true; }
    }
    if (!changed) { if (ui && ui.refresh) ui.refresh(); return; }
    save();
    emit('batch');
  }

  function reset() {
    state = normalize(null);
    save();
    emit('reset');
  }

  /** 与默认值不同的项数（0 = 全部默认）。 */
  function hasNonDefault() {
    var n = 0;
    for (var k in DEFAULTS) {
      if (state[k] !== DEFAULTS[k]) n++;
    }
    return n;
  }

  /**
   * 把设置合并进 folia-orig-renderer.js 构造的 cfg（原地修改并返回）。
   * 字段名严格对应原版 ObsBrowserSourceApp(Pje) 消费的 config：
   *   theme/subtitleTheme 由渲染层给，这里只补显示/背景相关项。
   */
  function apply(cfg) {
    if (!cfg || typeof cfg !== 'object') return cfg;
    var s = state;

    /* ---- 歌词动画 / 全局 ---- */
    cfg.visualizerOpacity = num(s.visualizerOpacity, 0.2, 1, 1);
    cfg.lyricsFontScale = num(s.lyricsFontScale, 0.85, 1.4, 1);
    cfg.staticMode = !!s.staticMode;
    cfg.isDaylight = !!s.isDaylight;

    /* ---- 底部字幕覆盖层（VisualizerSubtitleOverlay）---- */
    cfg.subtitleFontScale = num(s.subtitleFontScale, 0.85, 1.4, 1);
    cfg.subtitleContentMode = s.subtitleContentMode;
    cfg.showSubtitleTranslation = !!s.showSubtitleTranslation;
    cfg.hideTranslationSubtitle = !!s.hideTranslationSubtitle;
    cfg.subtitleOverlayBackground = !!s.subtitleOverlayBackground;
    cfg.subtitleUpcomingLyricsBlur = !!s.subtitleUpcomingLyricsBlur;
    /* 底部字幕开关：原版 OBS 的 showText 写死 true，所以用透明度 0 隐藏 */
    cfg.subtitleOverlayOpacity = s.showBottomSubtitle ? num(s.subtitleOverlayOpacity, 0.2, 1, 1) : 0;

    /* ---- 顶部和声字幕（F_）---- */
    cfg.showHarmonySubtitle = !!s.showHarmonySubtitle;
    cfg.harmonySubtitleBackground = !!s.harmonySubtitleBackground;

    /* ---- 背景（background 条目：common / latent / sora ...）---- */
    var bg = (cfg.background && typeof cfg.background === 'object') ? cfg.background : {};
    bg.mode = s.backgroundMode;
    bg.transparent = !!s.transparentBackground;
    bg.common = {
      opacity: num(s.commonOpacity, 0, 1, 0.75),
      useCoverColorBg: !!s.useCoverColorBg,
      disableGeometricBackground: !!s.disableGeometricBackground,
      disableVignette: !!s.disableVignette
    };
    if (s.backgroundMode === 'latent') {
      bg.latent = {
        tuning: {
          displayMode: s.latentDisplayMode,
          colorSource: s.latentColorSource,
          dynamicOnlyInPlayer: !!s.latentDynamicOnlyInPlayer,
          enhancedBeatResponse: !!s.latentEnhancedBeatResponse,
          ditheringSpeed: num(s.latentDitheringSpeed, 0, 2, 0.1),
          ditheringAudioSpeed: num(s.latentDitheringAudioSpeed, 0, 2, 1.2),
          ditheringSize: num(s.latentDitheringSize, 0.5, 8, 2.5),
          ditheringOpacity: num(s.latentDitheringOpacity, 0, 1, 0.55),
          meshSpeed: num(s.latentMeshSpeed, 0, 2, 0.3),
          meshAudioSpeed: num(s.latentMeshAudioSpeed, 0, 2, 2),
          meshDistortion: num(s.latentMeshDistortion, 0, 2, 0.8),
          meshSwirl: num(s.latentMeshSwirl, 0, 1, 0.1),
          overlayEnabled: !!s.latentOverlayEnabled,
          overlayOpacity: num(s.latentOverlayOpacity, 0, 1, 0.35)
        }
      };
    } else if (bg.latent) {
      delete bg.latent;
    }
    if (s.backgroundMode === 'sora') {
      bg.sora = { tuning: { blank: !!s.soraBlank } };
    } else if (bg.sora) {
      delete bg.sora;
    }
    cfg.background = bg;
    return cfg;
  }

  global.FOLIA_ORIG_SETTINGS = {
    STORAGE_KEY: STORAGE_KEY,
    POS_KEY: POS_KEY,
    defaults: DEFAULTS,
    sections: SECTIONS,
    get state() { return snapshot(); },
    get: function (key) { return state[key]; },
    set: set,
    setMany: setMany,
    reset: reset,
    apply: apply,
    subscribe: subscribe,
    hasNonDefault: hasNonDefault,
    snapshot: snapshot,
    open: function () { if (ui && ui.open) ui.open(); },
    close: function () { if (ui && ui.close) ui.close(); },
    toggle: function () { if (ui && ui.toggle) ui.toggle(); }
  };

  /* ------------------------------------------------------------------ *
   * 以下只在浏览器（有 document）里执行：浮动面板 UI
   * ------------------------------------------------------------------ */
  if (!doc) return;

  try {
    global.addEventListener('storage', function (e) {
      if (e && e.key === STORAGE_KEY) {
        state = loadState();
        emit('storage');
      }
    });
  } catch (e) {}

  function fmtVal(it, v) {
    v = +v;
    if (it.fmt === 'pct') return Math.round(v * 100) + '%';
    if (it.fmt === 'x') return v.toFixed(2) + '×';
    if (it.fmt === 'f1') return v.toFixed(1);
    return v.toFixed(2);
  }

  function mk(tag, cls, txt) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function bootUI() {
    if (ui || !doc.body) return;

    var controls = [];
    var groups = {};

    /* ---------- 内嵌面板（挂进右侧「Folia 动画」面板下方） ---------- */
    var panel = mk('div', 'fos-embed');
    panel.id = 'fos-panel';
    panel.setAttribute('aria-label', 'Folia 原版设置');

    var head = mk('div', 'fos-head');
    head.appendChild(mk('span', 'fos-title', '原版 Folia 设置'));
    var badge = mk('span', 'fos-badge', '');
    badge.hidden = true;
    head.appendChild(badge);
    var btnReset = mk('button', 'fos-reset', '恢复默认');
    btnReset.type = 'button';
    btnReset.title = '把所有 Folia 设置恢复为默认值';
    head.appendChild(btnReset);
    var btnFold = mk('button', 'fos-fold', '收起');
    btnFold.type = 'button';
    btnFold.title = '收起 / 展开原版 Folia 设置';
    head.appendChild(btnFold);
    panel.appendChild(head);

    var body = mk('div', 'fos-body');

    SECTIONS.forEach(function (sec) {
      var secEl = mk('div', 'fos-sec');
      if (sec.title) secEl.appendChild(mk('div', 'fos-sec-h', sec.title));

      sec.items.forEach(function (it) {
        var row;
        var rec = { item: it };

        if (it.type === 'range') {
          row = mk('div', 'fos-row fos-range');
          var hd = mk('div', 'fos-row-head');
          hd.appendChild(mk('span', 'fos-lab', it.label));
          var out = mk('span', 'fos-val', '');
          hd.appendChild(out);
          row.appendChild(hd);
          var input = mk('input', 'fos-slider');
          input.type = 'range';
          input.min = String(it.min);
          input.max = String(it.max);
          input.step = String(it.step);
          input.setAttribute('aria-label', it.label);
          input.addEventListener('input', function () { set(it.key, parseFloat(input.value)); });
          row.appendChild(input);
          rec.input = input;
          rec.out = out;
        } else if (it.type === 'check') {
          row = mk('label', 'fos-row fos-check');
          var txt = mk('span', 'fos-txt');
          txt.appendChild(mk('span', 'fos-lab', it.label));
          if (it.hint) txt.appendChild(mk('small', 'fos-hint', it.hint));
          row.appendChild(txt);
          var sw = mk('span', 'fos-switch');
          var cb = mk('input');
          cb.type = 'checkbox';
          cb.setAttribute('aria-label', it.label);
          sw.appendChild(cb);
          sw.appendChild(mk('i'));
          row.appendChild(sw);
          cb.addEventListener('change', function () { set(it.key, cb.checked); });
          rec.input = cb;
        } else if (it.type === 'select') {
          row = mk('div', 'fos-row fos-select');
          var hd2 = mk('div', 'fos-row-head');
          hd2.appendChild(mk('span', 'fos-lab', it.label));
          row.appendChild(hd2);
          var sel = mk('select', 'fos-sel');
          sel.setAttribute('aria-label', it.label);
          it.options.forEach(function (o) {
            var op = mk('option', null, o.label);
            op.value = o.value;
            sel.appendChild(op);
          });
          sel.addEventListener('change', function () { set(it.key, sel.value); });
          row.appendChild(sel);
          if (it.hint) row.appendChild(mk('small', 'fos-hint', it.hint));
          rec.input = sel;
        } else {
          return;
        }

        if (it.group) {
          if (!groups[it.group]) {
            var g = mk('div', 'fos-group');
            g.dataset.group = it.group;
            g.appendChild(mk('div', 'fos-sub-h', GROUP_TITLES[it.group] || it.group));
            groups[it.group] = g;
            secEl.appendChild(g);
          }
          groups[it.group].appendChild(row);
        } else {
          secEl.appendChild(row);
        }
        rec.row = row;
        controls.push(rec);
      });

      body.appendChild(secEl);
    });

    panel.appendChild(body);
    var foot = mk('div', 'fos-foot');
    foot.appendChild(mk('span', 'fos-note', '改动即时生效 · 保存在本机'));
    panel.appendChild(foot);

    /* ---------- 刷新控件状态 ---------- */
    function refresh() {
      var i;
      for (i = 0; i < controls.length; i++) {
        var c = controls[i];
        var it = c.item;
        var v = state[it.key];
        var dis = it.disabled ? !!it.disabled(state) : false;
        c.row.classList.toggle('is-disabled', dis);
        c.input.disabled = dis;
        if (it.type === 'range') {
          c.input.value = String(v);
          c.out.textContent = fmtVal(it, v);
        } else if (it.type === 'check') {
          c.input.checked = !!v;
        } else {
          c.input.value = String(v);
        }
      }
      for (var g in groups) {
        var vis = GROUP_VISIBLE[g] ? !!GROUP_VISIBLE[g](state) : true;
        if (groups[g]) groups[g].hidden = !vis;
      }
      var n = hasNonDefault();
      badge.hidden = n === 0;
      badge.textContent = n > 0 ? ('已改动 ' + n + ' 项') : '';
      btnReset.disabled = n === 0;
    }

    /* ---------- 折叠 / 恢复默认 ---------- */
    var folded = false;
    function setFolded(v) {
      folded = !!v;
      panel.classList.toggle('is-folded', folded);
      body.hidden = folded;
      btnFold.textContent = folded ? '展开' : '收起';
    }
    btnFold.addEventListener('click', function () { setFolded(!folded); });
    btnReset.addEventListener('click', function () { reset(); });

    /* ---------- 挂载：嵌进右侧 Folia 面板（#foliaPanel .folia-body）底部 ---------- */
    var mountObserver = null;
    var mountTimeout = 0;
    var mountRetryTimer = 0;
    function stopMountWatch() {
      if (mountTimeout) { global.clearTimeout(mountTimeout); mountTimeout = 0; }
      if (mountRetryTimer) { global.clearTimeout(mountRetryTimer); mountRetryTimer = 0; }
      if (mountObserver) { mountObserver.disconnect(); mountObserver = null; }
    }
    function tryMount() {
      var host = doc.querySelector('#foliaPanel .folia-body');
      if (!host) return false;
      if (panel.parentNode !== host) host.appendChild(panel);
      /* 跟随 Folia 面板的显示/隐藏：宿主隐藏时不需要做别的（.folia-body[hidden] 自带 display:none） */
      stopMountWatch();
      return true;
    }
    /* 窗口销毁 / 页面卸载时彻底停止观察与超时定时器，避免闭包继续持有 DOM 与监听器。 */
    var mountWatchDisposed = false;
    function disposeMountWatch() {
      mountWatchDisposed = true;
      stopMountWatch();
    }
    global.addEventListener('pagehide', function (ev) {
      /* 进入 bfcache（persisted=true）时只暂停观察，恢复（pageshow）后若仍未挂载再继续观察 */
      if (ev && ev.persisted) {
        stopMountWatch();
        return;
      }
      disposeMountWatch();
    });
    global.addEventListener('pageshow', function (ev) {
      if (!ev || !ev.persisted || mountWatchDisposed) return;
      if (tryMount()) { refresh(); return; }
      startMountWatch();
    });
    global.addEventListener('unload', disposeMountWatch, { once: true });

    function startMountWatch() {
      if (mountWatchDisposed) return;
      stopMountWatch();
      mountTimeout = global.setTimeout(function () {
        if (!mountWatchDisposed) tryMount();
        stopMountWatch();
      }, 15000);
      if (typeof global.MutationObserver === 'function' && doc.body) {
        mountObserver = new global.MutationObserver(function () {
          if (!mountWatchDisposed && tryMount()) refresh();
        });
        mountObserver.observe(doc.body, { childList: true, subtree: true });
      } else {
        /* 极老 WebView 无 MutationObserver 时的有界 setTimeout 链（最多 15s，挂载成功即停） */
        var left = 30;
        var retryStep = function () {
          mountRetryTimer = 0;
          if (mountWatchDisposed || !left-- || tryMount()) return;
          mountRetryTimer = global.setTimeout(retryStep, 500);
        };
        mountRetryTimer = global.setTimeout(retryStep, 500);
      }
    }
    if (!tryMount()) startMountWatch();

    ui = {
      refresh: refresh,
      open: function () { setFolded(false); },
      close: function () { setFolded(true); },
      toggle: function () { setFolded(!folded); },
      panel: panel,
      mount: tryMount
    };
    refresh();
    setFolded(false);
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', bootUI);
  } else {
    bootUI();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
