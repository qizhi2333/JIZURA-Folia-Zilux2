/* ============================================================================
 * desktop/renderer/nt-presets.js — 时间轴“预设”枚举（原生风格 / 主题 / Folia 模式）
 * ----------------------------------------------------------------------------
 * 依赖 window.J / window.J.FOLIA；给时间轴检查器与预设轨提供可选项与中文名。
 * ========================================================================== */
(function (global) {
  'use strict';
  var J = global.J;
  function listNativeStyles() {
    var out = [];
    if (J && J.STYLES) Object.keys(J.STYLES).forEach(function (k) {
      var s = J.STYLES[k];
      out.push({ engine: 'native', id: k, name: (s && (s.name || s.label)) || k });
    });
    return out;
  }
  function listThemes() {
    var out = [];
    if (J && J.THEMES) Object.keys(J.THEMES).forEach(function (k) {
      var t = J.THEMES[k];
      out.push({ engine: 'theme', id: k, name: (t && t.name) || k });
    });
    return out;
  }
  function listFoliaModes() {
    var out = [];
    var F = J && J.FOLIA;
    if (F && F.MODES) {
      var order = F.ORDER && F.ORDER.length ? F.ORDER : Object.keys(F.MODES);
      order.forEach(function (k) {
        var d = F.MODES[k];
        out.push({ engine: 'folia', id: k, name: (d && d.name) || k });
      });
    }
    return out;
  }
  function listFoliaPalettes() {
    var out = [];
    var F = J && J.FOLIA;
    if (F && F.PALETTES) (F.PALETTE_ORDER || Object.keys(F.PALETTES)).forEach(function (k) {
      out.push({ id: k, name: (F.PALETTES[k] && F.PALETTES[k].name) || k });
    });
    return out;
  }
  function listZilux2Modes() {
    var out = [], Z = J && J.ZILUX2;
    if (Z && Z.MODES) (Z.ORDER || Object.keys(Z.MODES)).forEach(function (k) { var d = Z.MODES[k]; out.push({ engine: 'zilux2', id: k, name: 'Zilux2·' + ((d && d.name) || k) }); });
    return out;
  }
  function listZilux2Palettes() {
    var out = [], Z = J && J.ZILUX2;
    if (Z) { var ps = Z.palettes(); Z.PALETTE_KEYS.forEach(function (k) { if (ps[k]) out.push({ id: k, name: ps[k].name || k }); }); }
    return out;
  }
  global.NTPresets = {
    nativeStyles: listNativeStyles, themes: listThemes, foliaModes: listFoliaModes, foliaPalettes: listFoliaPalettes,
    zilux2Modes: listZilux2Modes, zilux2Palettes: listZilux2Palettes
  };
})(typeof window !== 'undefined' ? window : this);

