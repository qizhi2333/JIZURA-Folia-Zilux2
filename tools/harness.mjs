#!/usr/bin/env node
/**
 * tools/harness.mjs
 * ---------------------------------------------------------------------------
 * 共享测试底座：Node `vm` 沙箱 + 浏览器全局桩，把 `core/` 三文件按**经典脚本**
 * 顺序（mp4-muxer → engine → host → app）在隔离上下文里执行。
 *
 * 为什么不用无头浏览器：本机无头 Edge/Chrome 在沙箱内静默无输出（不可用），
 * vm 沙箱是离线可复现的等价证据；顶层 `var Mp4Muxer` 仅经典脚本才挂全局，
 * 因此该沙箱同样能捕获「误当 ESM 打包」的回归。
 *
 * 供 smoke-load.mjs / t04-selfcheck.mjs 复用，避免沙箱桩两处漂移。
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './extract-engine.mjs';

/* ------------------------------------------------------------------ Canvas 桩 */
function makeCanvasContext() {
  const store = {};
  const gradient = { addColorStop() {} };
  return new Proxy(store, {
    get(t, p) {
      if (p in t) return t[p];
      if (p === 'measureText') return () => ({ width: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 });
      if (p === 'getImageData') return (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, (w | 0) * (h | 0) * 4)), width: w | 0, height: h | 0 });
      if (p === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(Math.max(1, (w | 0) * (h | 0) * 4)), width: w | 0, height: h | 0 });
      if (p === 'createLinearGradient' || p === 'createRadialGradient' || p === 'createConicGradient' || p === 'createPattern') return () => gradient;
      if (typeof p === 'symbol') return undefined;
      return () => {};
    },
    set(t, p, v) { t[p] = v; return true; }
  });
}
function makeCanvas(w, h) {
  const ctx = makeCanvasContext();
  return {
    width: w || 300, height: h || 150, style: {},
    getContext() { return ctx; },
    toBlob(cb) { if (cb) cb(null); },
    toDataURL() { return 'data:,'; },
    addEventListener() {}, removeEventListener() {}
  };
}
function makeElement(tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(), style: {}, dataset: {}, children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    appendChild(c) { this.children.push(c); return c; }, append() {}, removeChild() {},
    addEventListener() {}, removeEventListener() {}, insertAdjacentElement() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }, getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    focus() {}, click() {}, scrollTo() {}, scrollIntoView() {},
    getContext() { return makeCanvasContext(); },
    toBlob(cb) { if (cb) cb(null); }, toDataURL() { return 'data:,'; },
    value: '', textContent: '', innerHTML: '', hidden: false, checked: false, disabled: false,
    offsetWidth: 0, offsetHeight: 0, clientWidth: 0, clientHeight: 0, offsetParent: null
  };
}
function makeStorage() {
  const m = Object.create(null);
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; }, clear() { for (const k in m) delete m[k]; } };
}

/** 构造一个最小浏览器全局桩（含 core 需要的全部 API 面）。 */
export function makeSandbox() {
  const sandbox = {};
  const docEl = makeElement('html');
  docEl.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
  docEl.style = { setProperty() {}, removeProperty() {} };

  const document = {
    readyState: 'complete',
    documentElement: docEl,
    body: makeElement('body'),
    head: makeElement('head'),
    fonts: { add() {}, ready: Promise.resolve(), load: () => Promise.resolve([]), check: () => true },
    createElement: (tag) => (String(tag).toLowerCase() === 'canvas' ? makeCanvas() : makeElement(tag)),
    createElementNS: (ns, tag) => (String(tag).toLowerCase() === 'canvas' ? makeCanvas() : makeElement(tag)),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    hidden: false, visibilityState: 'visible'
  };

  Object.assign(sandbox, {
    document,
    navigator: { userAgent: 'node-harness', language: 'zh-Hans', languages: ['zh-Hans'], platform: 'Win32', wakeLock: null, canShare: null, share: null, hardwareConcurrency: 4, deviceMemory: 8 },
    location: { href: 'file:///harness/', search: '', hash: '', protocol: 'file:' },
    devicePixelRatio: 1,
    innerWidth: 1440, innerHeight: 900,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    requestIdleCallback: (f) => { try { f({ timeRemaining: () => 50 }); } catch (e) {} return 0; }, cancelIdleCallback: () => {},
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    performance: { now: () => Date.now() },
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    IntersectionObserver: class { constructor() {} observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor() {} observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { constructor() {} observe() {} disconnect() {} },
    FontFace: class { constructor() {} load() { return Promise.resolve(this); } },
    Image: class { constructor() {} addEventListener() {} },
    OffscreenCanvas: class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return makeCanvasContext(); } },
    AudioContext: class { constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; } createGain() { return { connect() {}, gain: { setTargetAtTime() {}, value: 1 } }; } createBufferSource() { return { connect() {}, start() {}, stop() {}, disconnect() {}, playbackRate: { value: 1 }, buffer: null }; } resume() {} },
    AbortController, Blob, TextDecoder, TextEncoder, URL, structuredClone, console,
    VideoEncoder: undefined, VideoFrame: undefined, AudioEncoder: undefined,
    requestFileSystem: undefined, webkitAudioContext: undefined
  });
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.top = sandbox;
  sandbox.parent = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  sandbox.dispatchEvent = () => {};
  return sandbox;
}

/** core/ 经典脚本加载顺序（顺序不可改：mp4-muxer → engine → host → app）。 */
export const CORE_FILES = ['core/mp4-muxer.js', 'core/engine.js', 'core/host.js', 'core/app.js'];

/**
 * 把 core/ 四文件作为**顶层经典脚本**在 sandbox 里执行。
 * @returns {{loadErrors: string[]}}
 */
export function loadCore(sandbox) {
  const context = vm.createContext(sandbox);
  const loadErrors = [];
  for (const f of CORE_FILES) {
    const p = resolve(ROOT, f);
    if (!existsSync(p)) { loadErrors.push(f + ': 文件不存在（先跑 tools/extract-engine.mjs）'); continue; }
    const code = readFileSync(p, 'utf8');
    try {
      // 顶层经典脚本：顶层 var 挂到全局（与浏览器 <script> 语义一致）
      new vm.Script(code, { filename: f }).runInContext(context);
    } catch (e) {
      loadErrors.push(f + ': ' + (e && e.message ? e.message : e));
    }
  }
  return { loadErrors, context };
}
