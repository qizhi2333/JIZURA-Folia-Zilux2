/* core/video-compress.js — 可选视频压缩码率/尺寸纯计算模块（UMD，无 DOM / Node 内置依赖）
 *
 * 浏览器 / WebView：经典脚本加载后挂 window.JVC；若 window.J 已存在，追加 J.videoBitrateCompressed
 * 辅助函数（不覆盖 J.videoBitrate 原签名）。
 * Node：CJS 环境 module.exports 导出；ESM 包作用域下同步导出到 globalThis.JVC 供兼容读取。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
  const g = typeof window !== 'undefined' && window ? window : root;
  if (g) g.JVC = api;
  if (root && root !== g) root.JVC = api;
  const J = (g && g.J) || (root && root.J);
  if (J) {
    J.videoBitrateCompressed = function (w, h, fps, quality, compress, durationSec) {
      return api.videoBitrateFor(w, h, fps, quality, compress, durationSec);
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const MODES = ['off', 'light', 'balanced', 'small', 'customSize'];
  const CODECS = ['auto', 'h264', 'h265'];

  const PRESET_MAP = {
    light: { bpp: 0.14, capBps: 18e6 },
    balanced: { bpp: 0.09, capBps: 10e6 },
    small: { bpp: 0.05, capBps: 5e6 },
  };

  function defaultCompressConfig() {
    return {
      mode: 'off',
      targetMB: 100,
      downscale: false,
      stripGrain: false,
      codec: 'auto',
    };
  }

  function toFiniteNumber(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      return Number.isFinite(n) ? n : NaN;
    }
    return NaN;
  }

  function resolveCompressConfig(input) {
    const out = defaultCompressConfig();
    let raw = {};
    if (typeof input === 'string') raw = { mode: input };
    else if (input && typeof input === 'object') raw = input;

    if (typeof raw.mode === 'string' && MODES.indexOf(raw.mode) !== -1) out.mode = raw.mode;

    const mb = toFiniteNumber(raw.targetMB);
    if (Number.isFinite(mb) && mb > 0) {
      out.targetMB = mb < 1 ? 100 : Math.min(8192, Math.max(1, mb));
    }

    if (raw.downscale !== undefined) out.downscale = Boolean(raw.downscale);
    if (raw.stripGrain !== undefined) out.stripGrain = Boolean(raw.stripGrain);
    if (typeof raw.codec === 'string' && CODECS.indexOf(raw.codec) !== -1) out.codec = raw.codec;
    return out;
  }

  /* 与 core/engine.js 中 J.videoBitrate 公式保持一致 */
  function baseVideoBitrate(w, h, fps, quality) {
    const want = w * h * fps * (quality === 'max' ? 0.42 : quality === 'high' ? 0.28 : 0.16);
    const px = w * h, cap = px <= 2.2e6 ? 40e6 : px <= 3.8e6 ? 60e6 : 90e6;
    return Math.round(Math.min(want, cap));
  }

  function audioBitrateFor(compress) {
    const mode = resolveCompressConfig(compress).mode;
    if (mode === 'off') return 192000;
    if (mode === 'small') return 96000;
    return 128000;
  }

  function minFloorForPixels(px) {
    if (px <= 921600) return 800e3;        // ≤ 720p
    if (px <= 2073600) return 1.4e6;       // ≤ 1080p
    return 2.4e6;                          // > 1080p
  }

  function bitrateForMode(w, h, fps, preset, base) {
    const px = w * h;
    const floor = minFloorForPixels(px);
    return Math.min(base, Math.max(floor, Math.min(preset.capBps, Math.round(px * fps * preset.bpp))));
  }

  function videoBitrateFor(w, h, fps, quality, compress, durationSec) {
    const cfg = resolveCompressConfig(compress);
    videoBitrateFor.lastFallback = false;
    const base = baseVideoBitrate(w, h, fps, quality);
    if (cfg.mode === 'off') return base;

    if (cfg.mode === 'customSize') {
      const dur = toFiniteNumber(durationSec);
      if (Number.isFinite(dur) && dur > 0) {
        const totalBps = cfg.targetMB * 8 * 1024 * 1024 / dur * 0.94;
        const videoBps = Math.max(200000, Math.round(totalBps - audioBitrateFor(cfg)));
        return Math.min(base, videoBps);
      }
      videoBitrateFor.lastFallback = true;
      return bitrateForMode(w, h, fps, PRESET_MAP.balanced, base);
    }

    return bitrateForMode(w, h, fps, PRESET_MAP[cfg.mode] || PRESET_MAP.balanced, base);
  }
  videoBitrateFor.lastFallback = false;

  function toEven(n) {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return 2;
    return Math.max(2, Math.round(v / 2) * 2);
  }

  /* 长边降一档阶梯：>2560→1920、>1280→1280、>854→854、其余不变 */
  function effectiveDimensions(w, h, aspect, compress) {
    const cfg = resolveCompressConfig(compress);
    const width = Number(w), height = Number(h);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
      return [toEven(width), toEven(height)];
    }
    if (!cfg.downscale) return [toEven(width), toEven(height)];

    const longEdge = Math.max(width, height);
    let targetLong = longEdge;
    if (longEdge > 2560) targetLong = 1920;
    else if (longEdge > 1280) targetLong = 1280;
    else if (longEdge > 854) targetLong = 854;
    if (targetLong === longEdge) return [toEven(width), toEven(height)];

    const ar = (Number.isFinite(Number(aspect)) && Number(aspect) > 0) ? Number(aspect) : width / height;
    if (width >= height) {
      const nw = toEven(targetLong);
      const nh = toEven(nw / ar);
      return [nw, nh];
    }
    const nh = toEven(targetLong);
    const nw = toEven(nh * ar);
    return [nw, nh];
  }

  function estimateOutputBytes(w, h, fps, quality, compress, durationSec) {
    const dur = toFiniteNumber(durationSec);
    if (!Number.isFinite(dur) || dur <= 0) return 0;
    const dims = effectiveDimensions(w, h, null, compress);
    const videoBps = videoBitrateFor(dims[0], dims[1], fps, quality, compress, dur);
    const audioBps = audioBitrateFor(compress);
    return Math.round(((videoBps + audioBps) * dur / 8) * 1.03);
  }

  function buildCompressVideoFilter(compress) {
    const cfg = resolveCompressConfig(compress);
    return cfg.stripGrain ? 'hqdn3d=1.5:1.5:4:4' : '';
  }

  function buildScaleFilter(w, h, aspect) {
    let tw = Number(w), th = Number(h);
    const ar = Number(aspect);
    if ((!Number.isFinite(tw) || tw <= 0) && Number.isFinite(ar) && ar > 0 && Number.isFinite(th) && th > 0) {
      tw = th * ar;
    } else if ((!Number.isFinite(th) || th <= 0) && Number.isFinite(ar) && ar > 0 && Number.isFinite(tw) && tw > 0) {
      th = tw / ar;
    }
    if (!Number.isFinite(tw) || tw <= 0 || !Number.isFinite(th) || th <= 0) return '';
    return 'scale=' + toEven(tw) + ':' + toEven(th);
  }

  return {
    MODES: MODES.slice(),
    defaultCompressConfig,
    resolveCompressConfig,
    baseVideoBitrate,
    audioBitrateFor,
    videoBitrateFor,
    effectiveDimensions,
    estimateOutputBytes,
    buildCompressVideoFilter,
    buildScaleFilter,
  };
});
