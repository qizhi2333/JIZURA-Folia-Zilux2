/* ============================================================================
 * desktop/renderer/zilux2-ui.js — Zilux2 歌词动画面板（独立引擎 · 独立随机）
 * ----------------------------------------------------------------------------
 * 挂载在「风格」页 Folia 面板下方：
 *   · 提供独立「Zilux2 随机」按钮（顶栏 + 面板内各一个）
 *   · 切换动画引擎：原生 / Folia / Zilux2 互不污染各自设置
 *   · 模式卡缩略图由 core/zilux2.js 的 J.ZILUX2.render 直接绘制（所见即所得）
 * ========================================================================== */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function app() { return window.JIZURA_APP; }
  function J() { return window.J; }

  var thumbCanvas = null, thumbRenderer = null, thumbPlans = {};
  function thumbPlan(modeId, project) {
    var j = J();
    if (!j || !j.ZILUX2) return null;
    var key = modeId + '|' + (project.zilux2Palette || '') + '|' + (project.zilux2Seed || 0);
    if (thumbPlans[key]) return thumbPlans[key];
    // 样例歌词让缩略图有代表性
    var fake = Object.assign({}, project, {
      mode: 'zilux2', zilux2Mode: modeId,
      zilux2Params: j.ZILUX2.defaultParams(modeId),
      zilux2Palette: project.zilux2Palette || 'nocturne', zilux2Seed: project.zilux2Seed || 12345,
      title: '', artist: '',
      lyrics: '[00:00.20]花火散落夜空里\n[00:02.20]我们唱着未完的旋律\n[00:04.20]星光落在肩头不停歇\n[00:06.20]把这一刻写进歌里',
      timing: Object.assign({}, project.timing || {}, { lineTimes: { 0: 0.2, 1: 2.2, 2: 4.2, 3: 6.2 }, offset: 0, bpm: 0 })
    });
    var plan = null;
    try { plan = j.plan(fake, null); j.ZILUX2.attach(plan, fake); } catch (e) { return null; }
    thumbPlans[key] = plan;
    return plan;
  }
  function paintThumb(cv, modeId, project) {
    var j = J(), plan = thumbPlan(modeId, project), ctx = cv.getContext('2d');
    if (!j || !j.ZILUX2 || !plan) { ctx.fillStyle = '#15151c'; ctx.fillRect(0, 0, cv.width, cv.height); return; }
    if (!thumbRenderer) thumbRenderer = new j.Renderer();
    // 取第二句中段，文字齐全
    var ln = plan.lines && plan.lines[1] || (plan.lines && plan.lines[0]);
    var t = ln ? ln.start + Math.min(0.95, (ln.end - ln.start) * 0.42) : 2.8;
    try {
      var fakeSub = Object.assign({}, plan, { timeline: null, W: 1280, H: 720 });
      j.ZILUX2.render(thumbRenderer, ctx, fakeSub, t, { scale: cv.width / 1280 });
    } catch (e) {}
  }

  function buildPanel() {
    var pane = document.querySelector('.tabpane[data-pane="style"]');
    if (!pane || $('zilux2Panel')) return;
    var box = document.createElement('section');
    box.id = 'zilux2Panel'; box.className = 'folia-panel zilux2-panel';
    box.innerHTML =
      '<div class="folia-head"><h3>Zilux2 歌词动画</h3><span class="muted">独立模式 · 独立随机</span></div>' +
      '<p class="muted zilux2-sub" style="margin:0 0 8px;font-size:11px">原版 Zilux2 引擎直接驱动（与 Zilux2 原项目同代码）：文闪 / 重合 / 拼合 / 零散 / AM 样式 / 话语 / 月落星阶 / 糖果飞行 / 房间 / 纯字 / 唱片，预览与导出均由原版舞台渲染。</p>' +
      '<div class="folia-body zilux2-body" hidden>' +
      '<div class="folia-actions"><button type="button" id="zilux2RandomBtn" class="primary">🎨 Zilux2 随机</button><span class="muted">模式 · 参数 · 配色 · 种子</span></div>' +
      '<div id="zilux2Modes" class="folia-modes"></div>' +
      '<h4>调色板</h4><div id="zilux2Palettes" class="folia-palettes"></div>' +
      '<h4 id="zilux2ParamsTitle">参数</h4><div id="zilux2Params" class="folia-params"></div>' +
      '<div class="folia-seed"><label>种子 <input id="zilux2Seed" type="text" inputmode="numeric"></label><button type="button" id="zilux2SeedNew" class="ghost small">新种子</button></div>' +
      '</div>' +
      '<div class="zilux2-off-hint muted" style="font-size:11px;padding:2px 0 4px">点击下方「启用 Zilux2 动画」或「Zilux2 随机」即可切换到此引擎；也可在时间轴预设轨添加 Zilux2 片段做分段覆写。</div>' +
      '<div class="folia-actions" style="margin-top:6px"><button type="button" id="zilux2EnableBtn" class="ghost small">启用 Zilux2 动画</button></div>';
    var foliaPanel = $('foliaPanel');
    if (foliaPanel && foliaPanel.parentNode) foliaPanel.parentNode.insertBefore(box, foliaPanel.nextSibling);
    else pane.insertBefore(box, pane.firstChild);

    $('zilux2RandomBtn').addEventListener('click', function () { app() && app().actions.zilux2Random && app().actions.zilux2Random(); });
    $('zilux2EnableBtn').addEventListener('click', function () { app() && app().actions.setRenderMode && app().actions.setRenderMode('zilux2'); });
    $('zilux2SeedNew').addEventListener('click', function () {
      var a = app(); if (!a) return;
      a.state.project.zilux2Seed = (Math.random() * 0xffffffff) >>> 0;
      a.actions.replan();
    });
    $('zilux2Seed').addEventListener('change', function (e) {
      var a = app(), n = parseInt(e.target.value, 10); if (!a || !isFinite(n)) return;
      a.state.project.zilux2Seed = n >>> 0; a.actions.replan();
    });
  }

  function render() {
    var a = app(), j = J();
    if (!a || !j || !j.ZILUX2 || !$('zilux2Panel')) return;
    var p = a.state.project; if (!p) return;
    var on = p.mode === 'zilux2';
    var body = document.querySelector('#zilux2Panel .zilux2-body');
    if (body) body.hidden = !on;
    var hint = document.querySelector('#zilux2Panel .zilux2-off-hint'); if (hint) hint.style.display = on ? 'none' : '';
    var enBtn = $('zilux2EnableBtn');
    if (enBtn) { enBtn.textContent = on ? '✓ 当前为 Zilux2 动画（切回原生点上方「原生动画」）' : '启用 Zilux2 动画'; enBtn.classList.toggle('on', on); }
    if (!on) return;

    var modes = $('zilux2Modes');
    if (modes && modes.dataset.sig !== j.ZILUX2.ORDER.join(',')) {
      modes.dataset.sig = j.ZILUX2.ORDER.join(','); modes.innerHTML = '';
      j.ZILUX2.ORDER.forEach(function (id) {
        var def = j.ZILUX2.MODES[id];
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'folia-mode zilux2-mode-card'; b.dataset.mode = id; b.title = (def.desc || '') + '\n' + (def.label || '');
        b.innerHTML = '<canvas width="192" height="108"></canvas><span>' + (def.name || id) + '</span><small style="font-size:10px;color:var(--muted,#8d93a1)">' + (def.label || '').replace(/^Zilux2 · /, '') + '</small>';
        b.addEventListener('click', function () { app() && app().actions.setZilux2Mode && app().actions.setZilux2Mode(id); });
        modes.appendChild(b);
      });
    }
    if (modes) {
      Array.prototype.forEach.call(modes.children, function (b) {
        b.setAttribute('aria-pressed', String(b.dataset.mode === p.zilux2Mode));
        var cv = b.querySelector('canvas'); if (cv) paintThumb(cv, b.dataset.mode, p);
      });
    }

    var pals = $('zilux2Palettes'), ps = j.ZILUX2.palettes();
    var palKeys = j.ZILUX2.PALETTE_KEYS.filter(function (k) { return !!ps[k]; });
    var psig = palKeys.join(',');
    if (pals && pals.dataset.sig !== psig) {
      pals.dataset.sig = psig; pals.innerHTML = '';
      palKeys.forEach(function (id) {
        var pal = ps[id];
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'folia-pal'; b.dataset.pal = id; b.title = pal.name;
        b.innerHTML = '<i style="background:' + pal.bg + '"></i><i style="background:' + pal.accent + '"></i><i style="background:' + (pal.accent2 || pal.fg) + '"></i><span>' + pal.name + '</span>';
        b.addEventListener('click', function () { app() && app().actions.zilux2Palette && app().actions.zilux2Palette(id); });
        pals.appendChild(b);
      });
    }
    if (pals) Array.prototype.forEach.call(pals.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.pal === p.zilux2Palette)); });

    var def = j.ZILUX2.MODES[p.zilux2Mode] || j.ZILUX2.MODES[j.ZILUX2.ORDER[0]];
    var paramsBox = $('zilux2Params'), title = $('zilux2ParamsTitle');
    if (title) title.textContent = (def.name || '') + ' · 参数';
    if (paramsBox && def) {
      var schema = def.params || {}, values = Object.assign(j.ZILUX2.defaultParams(def.id), p.zilux2Params || {});
      var sig = def.id + '|' + Object.keys(schema).join(',');
      if (paramsBox.dataset.sig !== sig) {
        paramsBox.dataset.sig = sig; paramsBox.innerHTML = '';
        Object.keys(schema).forEach(function (k) {
          var s = schema[k]; if (!s) return;
          var row = document.createElement('label'); row.className = 'folia-param';
          if (s.type === 'number') {
            row.innerHTML = '<span>' + (s.label || k) + '</span><input type="range" min="' + s.min + '" max="' + s.max + '" step="' + (s.step || 0.01) + '"><b></b>';
            var inp = row.querySelector('input'), out = row.querySelector('b');
            row._sync = function () { inp.value = String(values[k] != null ? values[k] : s.def); out.textContent = Number(inp.value).toFixed(2); };
            inp.addEventListener('input', function () { out.textContent = Number(inp.value).toFixed(2); app().actions.zilux2Param(k, parseFloat(inp.value)); });
          } else if (s.type === 'bool') {
            row.innerHTML = '<span>' + (s.label || k) + '</span><input type="checkbox">';
            var cb = row.querySelector('input');
            row._sync = function () { cb.checked = !!(values[k] != null ? values[k] : s.def); };
            cb.addEventListener('change', function () { app().actions.zilux2Param(k, cb.checked); });
          }
          if (row._sync) paramsBox.appendChild(row);
        });
      }
      Array.prototype.forEach.call(paramsBox.children, function (r) { if (r._sync) r._sync(); });
    }
    var seed = $('zilux2Seed'); if (seed && document.activeElement !== seed) seed.value = String(p.zilux2Seed || '');
  }

  function addHeaderButton() {
    if ($('btnZilux2Random')) return;
    var fBtn = $('btnFoliaRandom');
    var anchor = fBtn || $('btnOmakaseTop');
    if (!anchor || !anchor.parentNode) return;
    var b = document.createElement('button');
    b.id = 'btnZilux2Random'; b.type = 'button'; b.className = 'ghost';
    b.title = 'Zilux2 随机：随机一套 Zilux2 歌词动画（模式 / 参数 / 配色 / 种子，不影响原生和 Folia 设置）';
    b.textContent = '🎨 Zilux2 随机';
    b.addEventListener('click', function (e) {
      e.preventDefault();
      var a = app();
      if (a && a.actions.zilux2Random) a.actions.zilux2Random();
      else setTimeout(function () { if (app() && app().actions.zilux2Random) app().actions.zilux2Random(); }, 300);
    });
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }

  var booted = false, subscribed = false, panelListenersBound = false, lastSig = '';
  var retryTimer = 0;

  /* 所在 tabpane 隐藏时跳过重绘（首次 boot 的 render() 仍会执行以保证初始内容就绪） */
  function panelVisible() {
    var el = $('zilux2Panel');
    if (!el) return false;
    var pane = el.closest ? el.closest('.tabpane') : null;
    if (pane && pane.hidden) return false;
    return !el.hidden;
  }

  var tick = function () {
    var a = app(); if (!a || !a.state || !a.state.project || !$('zilux2Panel') || !panelVisible()) return;
    var p = a.state.project;
    var sig = [p.mode, p.zilux2Mode, p.zilux2Palette, p.zilux2Seed, JSON.stringify(p.zilux2Params || {})].join('|');
    if (sig !== lastSig) { lastSig = sig; render(); }
  };
  /* 订阅控制器变更 + 面板交互事件（rAF 合并 + 签名幂等），替代常驻 setInterval */
  var rafPending = false;
  var scheduleTick = function () {
    if (rafPending) return;
    rafPending = true;
    var run = function () { rafPending = false; tick(); };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
    else setTimeout(run, 0);
  };

  function boot() {
    try { buildPanel(); addHeaderButton(); } catch (e) { console.warn('[zilux2-ui] buildPanel：', e && e.message); }
    try {
      if (!booted) render();
      lastSig = '';
    } catch (e) { console.warn('[zilux2-ui] 首次渲染跳过非致命异常：', e && e.message); }
    var ensureSubscribed = function (attempt) {
      if (subscribed) return;
      var a = app();
      if (a && typeof a.subscribe === 'function') {
        subscribed = true;
        a.subscribe(scheduleTick);
        scheduleTick();
        return;
      }
      if (attempt < 50) setTimeout(function () { ensureSubscribed(attempt + 1); }, 200);
    };
    ensureSubscribed(0);

    if (!panelListenersBound) {
      var panel = $('zilux2Panel');
      if (panel) {
        panelListenersBound = true;
        ['input', 'change', 'click'].forEach(function (type) { panel.addEventListener(type, scheduleTick); });
      }
    }
    tick();
    window.__JZ_ZILUX2_PROBE = { panel: !!$('zilux2Panel'), randomBtn: !!$('btnZilux2Random'), modeCount: window.J && J().ZILUX2 ? J().ZILUX2.ORDER.length : 0 };
    if (!window.__jzZilux2TabListener) {
      window.__jzZilux2TabListener = true;
      document.addEventListener('click', function (e) {
        var t = e.target;
        if (t && t.closest && t.closest('.tabs button')) { lastSig = ''; scheduleTick(); }
      });
    }
    booted = true;
  }

  function bootOrRetry(attempt) {
    retryTimer = 0;
    if (!booted) boot();
    else {
      buildPanel();
      addHeaderButton();
      if (!subscribed) {
        var a = app();
        if (a && typeof a.subscribe === 'function') { subscribed = true; a.subscribe(scheduleTick); }
      }
      lastSig = '';
      tick();
    }
    if (!$('zilux2Panel') || !$('btnZilux2Random') || !subscribed) {
      if ((attempt || 0) < 50 && !retryTimer) {
        retryTimer = setTimeout(function () { bootOrRetry((attempt || 0) + 1); }, 200);
      }
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      if (!retryTimer) retryTimer = setTimeout(function () { bootOrRetry(0); }, 150);
    }, { once: true });
  } else {
    retryTimer = setTimeout(function () { bootOrRetry(0); }, 150);
  }
  window.addEventListener('jizura:host-ready', function () {
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
    retryTimer = setTimeout(function () { bootOrRetry(0); }, 80);
  }, { once: true });
})();
