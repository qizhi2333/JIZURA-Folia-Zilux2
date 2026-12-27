/* ============================================================================
 * desktop/renderer/theme.js — 主题切换 + 画布配色同步（2.x）
 * ----------------------------------------------------------------------------
 * 1. data-theme="dark|light" 写在 <html> 上，CSS 变量整体切换（见 theme.css）。
 * 2. 画布绘制代码（时间轴 / 标尺 / 波形）读不到 CSS 变量，这里把当前主题的
 *    画布色暴露成 window.JZ_THEME，并在切换时派发 jz:theme 事件。
 * 3. 经典脚本（非 ESM），放在全部脚本之后加载。
 * ========================================================================== */
(function () {
  'use strict';

  var KEY = 'jizura.theme';
  var root = document.documentElement;

  var CANVAS = {
    dark: {
      bg: '#151518', bgAlt: '#1c1c20', panel: '#242429', grid: '#2e2e35',
      tick: '#4a4a55', text: '#8b8882', textStrong: '#b8b5ae',
      accent: '#8b7bf0', accentSoft: '#a99dff', wave: 'rgba(190,225,240,.55)',
      dim: 'rgba(255,255,255,.10)', handle: '#6f6c67'
    },
    light: {
      bg: '#f6f5f3', bgAlt: '#ffffff', panel: '#f1efec', grid: '#e7e4e0',
      tick: '#c9c4bc', text: '#7d7871', textStrong: '#4b4742',
      accent: '#6557dd', accentSoft: '#7d70e6', wave: 'rgba(70,110,140,.45)',
      dim: 'rgba(24,21,18,.10)', handle: '#9a958d'
    }
  };

  function stored() {
    try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : null; } catch (e) { return null; }
  }
  function preferred() {
    try { return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; }
    catch (e) { return 'dark'; }
  }

  var current = stored() || preferred();

  function apply(next, persist) {
    current = next === 'light' ? 'light' : 'dark';
    root.setAttribute('data-theme', current);
    window.JZ_THEME = CANVAS[current];
    if (persist) { try { localStorage.setItem(KEY, current); } catch (e) {} }
    try { window.dispatchEvent(new CustomEvent('jz:theme', { detail: { theme: current, colors: CANVAS[current] } })); }
    catch (e) { try { window.dispatchEvent(new Event('jz:theme')); } catch (e2) {} }
  }

  function toggle() { apply(current === 'dark' ? 'light' : 'dark', true); }

  apply(current, false);

  /* 顶栏切换按钮（index.html 里的 #btnTheme） */
  function bind() {
    var btn = document.getElementById('btnTheme');
    if (btn && !btn.__jzThemeBound) {
      btn.__jzThemeBound = true;
      btn.addEventListener('click', toggle);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  /* 跟随系统：仅在用户未手动选过时生效 */
  try {
    var mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
    if (mq && mq.addEventListener) {
      mq.addEventListener('change', function (e) { if (!stored()) apply(e.matches ? 'light' : 'dark', false); });
    }
  } catch (e) {}

  window.JZ_THEME_API = {
    get: function () { return current; },
    set: function (t) { apply(t, true); },
    toggle: toggle,
    colors: function () { return CANVAS[current]; }
  };
})();
