/* tools/video-compress-ui-test.mjs — Issue #7 桌面渲染层视频压缩接线测试（纯 Node + vm + DOM 桩）
 *
 * 运行：node tools/video-compress-ui-test.mjs
 * 无需 Electron / 浏览器 / FFmpeg，也不写用户目录。
 */
'use strict';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* -------------------------------------------------------------------------- */
/* 轻量 DOM 桩                                                                 */
/* -------------------------------------------------------------------------- */

function matchesSimpleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  const s = String(sel || '').trim();
  if (!s) return false;
  if (/\s+/.test(s)) {
    const parts = s.split(/\s+/);
    const last = parts[parts.length - 1];
    if (!matchesSimpleSelector(el, last)) return false;
    let anc = el.parentNode;
    let pi = parts.length - 2;
    while (anc && pi >= 0) {
      if (anc.nodeType === 1 && matchesSimpleSelector(anc, parts[pi])) pi -= 1;
      anc = anc.parentNode;
    }
    return pi < 0;
  }
  if (s.startsWith('#')) return el.id === s.slice(1);
  if (s.startsWith('.')) {
    const cls = s.slice(1).split('.');
    const own = String(el.className || '').split(/\s+/);
    return cls.every((c) => own.includes(c));
  }
  return el.tagName === s.toUpperCase();
}

function walk(node, fn) {
  for (const child of node.children || []) {
    fn(child);
    walk(child, fn);
  }
}

class StubElement {
  constructor(tagName, doc) {
    this.ownerDocument = doc;
    this.nodeType = 1;
    this.tagName = String(tagName || 'div').toUpperCase();
    this.id = '';
    this.className = '';
    this.children = [];
    this.childNodes = [];
    this.parentNode = null;
    this.style = { cssText: '', width: '', opacity: '' };
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.textContent = '';
    this.title = '';
  }

  get nextSibling() {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.childNodes || [];
    const idx = siblings.indexOf(this);
    return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
  }

  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    if (node.nodeType === 1) {
      this.children.push(node);
      this.ownerDocument._registerDeep(node);
    }
    return node;
  }

  insertBefore(node, refNode) {
    if (!refNode) return this.appendChild(node);
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    const idx = this.childNodes.indexOf(refNode);
    if (idx < 0) return this.appendChild(node);
    this.childNodes.splice(idx, 0, node);
    if (node.nodeType === 1) {
      const ci = this.children.indexOf(refNode);
      if (ci >= 0) this.children.splice(ci, 0, node);
      else this.children.push(node);
      this.ownerDocument._registerDeep(node);
    }
    return node;
  }

  removeChild(node) {
    const ci = this.children.indexOf(node);
    if (ci >= 0) this.children.splice(ci, 1);
    const ni = this.childNodes.indexOf(node);
    if (ni >= 0) this.childNodes.splice(ni, 1);
    node.parentNode = null;
    return node;
  }

  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'id') {
      this.id = String(v);
      this.ownerDocument.byId.set(this.id, this);
    }
    if (k === 'class') this.className = String(v);
  }

  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }

  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }

  removeEventListener(type, fn) {
    const arr = this.listeners[type] || [];
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  }

  async dispatchEvent(evt) {
    const e = typeof evt === 'string' ? { type: evt } : evt;
    if (!e.target) e.target = this;
    const arr = (this.listeners[e.type] || []).slice();
    const results = [];
    for (const fn of arr) results.push(fn.call(this, e));
    await Promise.all(results);
    return true;
  }

  click() { return this.dispatchEvent({ type: 'click', target: this }); }

  querySelector(sel) {
    let found = null;
    walk(this, (n) => { if (!found && matchesSimpleSelector(n, sel)) found = n; });
    return found;
  }

  querySelectorAll(sel) {
    const out = [];
    walk(this, (n) => { if (matchesSimpleSelector(n, sel)) out.push(n); });
    return out;
  }
}

class StubDocument {
  constructor() {
    this.byId = new Map();
    this.listeners = {};
    this.readyState = 'complete';
    this.activeElement = null;
    this.documentElement = new StubElement('html', this);
    this.body = new StubElement('body', this);
    this.documentElement.appendChild(this.body);
  }

  _registerDeep(node) {
    if (node.id) this.byId.set(node.id, node);
    for (const c of node.children || []) this._registerDeep(c);
  }

  createElement(tag) { return new StubElement(tag, this); }

  createTextNode(text) {
    return { nodeType: 3, textContent: String(text), parentNode: null };
  }

  getElementById(id) {
    const el = this.byId.get(String(id));
    if (el) return el;
    let found = null;
    walk(this.documentElement, (n) => { if (!found && n.id === String(id)) found = n; });
    if (found) this.byId.set(String(id), found);
    return found || null;
  }

  querySelector(sel) {
    if (String(sel).startsWith('#')) return this.getElementById(String(sel).slice(1));
    return this.documentElement.querySelector(sel);
  }

  querySelectorAll(sel) {
    if (String(sel).startsWith('#')) {
      const el = this.getElementById(String(sel).slice(1));
      return el ? [el] : [];
    }
    return this.documentElement.querySelectorAll(sel);
  }

  addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); }
  removeEventListener() {}
}

function makeOption(doc, parent, value, text) {
  const opt = doc.createElement('option');
  opt.value = value;
  opt.textContent = text || value;
  parent.appendChild(opt);
  if (!parent.value) parent.value = value;
  return opt;
}

function createHarness(opts = {}) {
  const document = new StubDocument();
  const storageMap = new Map();
  const localStorage = {
    getItem: (k) => (storageMap.has(String(k)) ? storageMap.get(String(k)) : null),
    setItem: (k, v) => { storageMap.set(String(k), String(v)); },
    removeItem: (k) => { storageMap.delete(String(k)); },
  };

  const fields = document.createElement('div');
  fields.className = 'fields';
  document.body.appendChild(fields);

  const qualityLabel = document.createElement('label');
  qualityLabel.className = 'field';
  fields.appendChild(qualityLabel);
  const outQuality = document.createElement('select');
  outQuality.id = 'outQuality';
  makeOption(document, outQuality, 'standard', '标准');
  makeOption(document, outQuality, 'high', '高');
  outQuality.value = 'high';
  qualityLabel.appendChild(outQuality);

  const keyLabel = document.createElement('label');
  keyLabel.className = 'field field-wide';
  fields.appendChild(keyLabel);
  const outKey = document.createElement('select');
  outKey.id = 'outKey';
  outKey.value = 'off';
  makeOption(document, outKey, 'off', '常规');
  keyLabel.appendChild(outKey);

  const expBox = document.createElement('div');
  expBox.className = 'exp-box';
  expBox.hidden = true;
  const expText = document.createElement('span');
  expText.className = 'exp-text muted mono';
  expText.textContent = '—';
  expBox.appendChild(expText);
  const expBar = document.createElement('i');
  expBar.className = 'exp-bar';
  expBox.appendChild(expBar);
  document.body.appendChild(expBox);

  if (opts.defaultCompress) storageMap.set('jizura.compress', JSON.stringify(opts.defaultCompress));

  const autosaveCalls = [];
  const appState = {
    project: {
      res: 1080, fps: 30, aspect: '16:9', quality: 'high',
      ...(opts.project || {}),
    },
    plan: { W: 1920, H: 1080, fps: 30, duration: 20, ...(opts.plan || {}) },
  };
  const subscribers = [];
  const JIZURA_APP = {
    state: appState,
    subscribe: (fn) => { subscribers.push(fn); return () => { const i = subscribers.indexOf(fn); if (i >= 0) subscribers.splice(i, 1); }; },
    actions: {
      autosave: () => { autosaveCalls.push(1); },
      flushSave: () => {},
    },
    queries: { exportRange: () => null },
    view: { onToast: () => {} },
  };

  const origCalls = [];
  const originalBytes = new Uint8Array(2 * 1024 * 1024);
  originalBytes.fill(0x41);
  const fixedResult = {
    blob: new Blob([originalBytes], { type: 'video/mp4' }),
    size: originalBytes.length,
    codec: 'AVC1',
    audio: null,
    toFile: false,
  };
  const fileFixedResult = {
    blob: null,
    size: originalBytes.length,
    codec: 'AVC1',
    audio: null,
    toFile: true,
  };
  const J = {
    exportMP4: async (o) => {
      origCalls.push(o);
      if (typeof o.onProgress === 'function') o.onProgress(1, '导出完成');
      return o.file ? fileFixedResult : fixedResult;
    },
    outputSize: (project) => {
      const shortSide = project && project.res ? Number(project.res) : 1080;
      return [Math.round(shortSide * 16 / 9 / 2) * 2, shortSide];
    },
    exportSpan: (plan, range) => {
      const t0 = range ? range.t0 : 0;
      const t1 = range ? range.t1 : plan.duration;
      return { t0, dur: t1 - t0 };
    },
  };

  const vcCalls = { startBuffer: [], startFile: [], cancel: 0, openFolder: [], pick: 0, probe: [] };
  const progressListeners = new Set();
  const vcBehavior = opts.vcBehavior || {};
  const vcompress = {
    pick: async () => {
      vcCalls.pick += 1;
      return vcBehavior.pickResult || { ok: true, canceled: false, filePath: '/videos/demo.mp4', sizeBytes: 130 * 1048576 };
    },
    probe: async (inputPath) => {
      vcCalls.probe.push(inputPath);
      return vcBehavior.probeResult || { ok: true, duration: 120, durationKnown: true, width: 1920, height: 1080, sizeBytes: 130 * 1048576 };
    },
    startFile: async (payload) => {
      vcCalls.startFile.push(payload);
      for (const fn of progressListeners) fn({ percent: 45, stage: '压缩中' });
      if (typeof vcBehavior.startFile === 'function') return vcBehavior.startFile(payload);
      return { ok: true, outputPath: '/videos/demo_compressed.mp4', originalBytes: 130 * 1048576, outputBytes: 48 * 1048576, savedPercent: 63.1 };
    },
    startBuffer: async (payload) => {
      vcCalls.startBuffer.push(payload);
      if (typeof vcBehavior.startBuffer === 'function') return vcBehavior.startBuffer(payload);
      const src = payload.bytes || new Uint8Array(1024);
      const out = new Uint8Array(Math.max(16, Math.floor(src.length / 4)));
      out[4] = 0x66; out[5] = 0x74; out[6] = 0x79; out[7] = 0x70;
      for (const fn of progressListeners) fn({ percent: 60, stage: '压缩中' });
      return {
        ok: true,
        bytes: out,
        originalBytes: src.length,
        outputBytes: out.length,
        savedPercent: 75,
        largerThanOriginal: false,
      };
    },
    cancel: async () => { vcCalls.cancel += 1; return { ok: true }; },
    openFolder: async (filePath) => { vcCalls.openFolder.push(filePath); return { ok: true }; },
    onProgress: (fn) => {
      progressListeners.add(fn);
      return () => { progressListeners.delete(fn); };
    },
  };

  const commandHandlers = [];
  const window = {
    document,
    J,
    JIZURA_APP,
    localStorage,
    jzNative: {
      vcompress,
      onCommand: (fn) => { commandHandlers.push(fn); return () => { const i = commandHandlers.indexOf(fn); if (i >= 0) commandHandlers.splice(i, 1); }; },
    },
    location: { search: opts.search || '' },
    confirm: () => (typeof opts.confirm === 'function' ? opts.confirm() : true),
  };
  window.window = window;

  const sandbox = {
    window,
    document,
    localStorage,
    location: window.location,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    Promise,
    Uint8Array,
    ArrayBuffer,
    Blob,
    JSON,
    Math,
    Number,
    String,
    Object,
    Array,
    RegExp,
    Error,
    isFinite,
    parseInt,
    parseFloat,
    URLSearchParams,
  };
  vm.createContext(sandbox);

  const coreCode = fs.readFileSync(path.join(ROOT, 'core', 'video-compress.js'), 'utf8');
  vm.runInContext(coreCode, sandbox, { filename: 'core/video-compress.js' });
  assert.equal(typeof window.JVC, 'object', 'core/video-compress.js 必须在 window 挂载 JVC');
  assert.equal(typeof J.videoBitrateCompressed, 'function', 'JVC 应挂接 J.videoBitrateCompressed');

  const uiCode = fs.readFileSync(path.join(ROOT, 'desktop', 'renderer', 'video-compress-ui.js'), 'utf8');
  vm.runInContext(uiCode, sandbox, { filename: 'desktop/renderer/video-compress-ui.js' });

  return {
    document, window, J, JIZURA_APP, localStorage, appState, autosaveCalls, origCalls,
    originalBytes, fixedResult, fileFixedResult, vcCalls, vcompress, commandHandlers, subscribers,
    emitCommand: (name, arg) => { for (const fn of commandHandlers.slice()) fn(name, arg); },
    stop: () => { if (window.JZ_VIDEO_COMPRESS_UI) window.JZ_VIDEO_COMPRESS_UI._stopTimers(); },
  };
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  PASS  ' + name);
  } catch (err) {
    failed += 1;
    const msg = String((err && err.stack) || err || '');
    console.error('  FAIL  ' + name + '\n    ' + (msg.length > 1500 ? msg.slice(0, 1500) + '\n…[已截断超长堆栈]' : msg));
  }
}

console.log('\n[1] index.html 脚本加载顺序与 preload/IPC 通道契约');

await test('index.html 在 engine/app/legacy-ui/desktop-host/updater-ui 之后加载 core/video-compress.js 与 video-compress-ui.js', () => {
  const html = fs.readFileSync(path.join(ROOT, 'desktop', 'renderer', 'index.html'), 'utf8');
  const pos = (needle) => {
    const idx = html.indexOf(needle);
    assert.ok(idx >= 0, 'index.html 应包含 ' + needle);
    return idx;
  };
  const pCore = pos('<script src="../../core/video-compress.js"></script>');
  const pUi = pos('<script src="./video-compress-ui.js"></script>');
  for (const pre of ['../../core/engine.js', '../../core/app.js', './legacy-ui.js', './desktop-host.js', './updater-ui.js']) {
    assert.ok(pCore > pos(`<script src="${pre}"></script>`), 'core/video-compress.js 必须在 ' + pre + ' 之后');
  }
  assert.ok(pUi > pCore, 'video-compress-ui.js 必须在 core/video-compress.js 之后');
});

await test('preload.js 的 vcompress 块方法齐全，且所有 invoke / on 通道与主进程注册一一对应', () => {
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'preload.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'video-compress.js'), 'utf8');

  const vcStart = preloadSrc.indexOf('vcompress: {');
  assert.ok(vcStart > 0, 'preload.js 必须包含 vcompress 块');
  const alphaPos = preloadSrc.indexOf('alphaExport: {');
  assert.ok(alphaPos > 0 && vcStart > alphaPos, 'vcompress 块必须放在 alphaExport 块之后');

  const vcEnd = preloadSrc.indexOf('\n  },', vcStart);
  assert.ok(vcEnd > vcStart);
  const block = preloadSrc.slice(vcStart, vcEnd);

  for (const method of ['pick', 'probe', 'startFile', 'startBuffer', 'cancel', 'openFolder', 'onProgress']) {
    assert.ok(new RegExp(`\\b${method}\\s*:`).test(block), 'vcompress 缺少方法 ' + method);
  }

  const invokeChannels = [...block.matchAll(/ipcRenderer\.invoke\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const onChannels = [...block.matchAll(/ipcRenderer\.(?:on|removeListener)\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(invokeChannels)].sort(), [
    'jz:vcompress-cancel',
    'jz:vcompress-open-folder',
    'jz:vcompress-pick',
    'jz:vcompress-probe',
    'jz:vcompress-start',
    'jz:vcompress-start-buffer',
  ].sort());

  const handledChannels = [...mainSrc.matchAll(/ipcMain\.handle\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  for (const ch of new Set(invokeChannels)) {
    assert.ok(handledChannels.includes(ch), `preload 调用的通道 ${ch} 未在 desktop/video-compress.js 注册 ipcMain.handle`);
  }
  assert.ok(onChannels.includes('jz:vcompress-progress'), 'onProgress 应监听 jz:vcompress-progress');
  assert.ok(mainSrc.includes("safeSender(event, 'jz:vcompress-progress'"), '主进程应向 jz:vcompress-progress 推送进度');
});

console.log('\n[2] 导出面板控件注入与配置持久化');

await test('含 outQuality 的 DOM 中成功插入 #vcPanel、#vcMode、#btnVcompressExisting', () => {
  const h = createHarness();
  try {
    const panel = h.document.getElementById('vcPanel');
    assert.ok(panel, '#vcPanel 应被创建');
    assert.ok(h.document.getElementById('btnVcompressExisting'), '#btnVcompressExisting 应存在');
    assert.ok(h.document.getElementById('vcMode'));
    assert.ok(h.document.getElementById('vcTargetMB'));
    assert.ok(h.document.getElementById('vcDownscale'));
    assert.ok(h.document.getElementById('vcStripGrain'));
    assert.ok(h.document.getElementById('vcEstimate'));

    const parent = panel.parentNode;
    assert.equal(parent, h.document.body);
    const pIdx = parent.childNodes.indexOf(panel);
    const fieldsIdx = parent.childNodes.indexOf(h.document.getElementById('outQuality').parentNode.parentNode);
    assert.ok(fieldsIdx >= 0 && pIdx === fieldsIdx + 1, '#vcPanel 应紧跟 .fields 容器');
  } finally { h.stop(); }
});

await test('切换 vcMode=balanced 触发 change → project.compress.mode=balanced 且调用 autosave 并写 localStorage', async () => {
  const h = createHarness();
  try {
    const modeEl = h.document.getElementById('vcMode');
    modeEl.value = 'balanced';
    await modeEl.dispatchEvent({ type: 'change' });
    assert.equal(h.appState.project.compress.mode, 'balanced');
    assert.equal(h.autosaveCalls.length, 1, '应调用 JIZURA_APP.actions.autosave');
    const saved = JSON.parse(h.localStorage.getItem('jizura.compress'));
    assert.equal(saved.mode, 'balanced');
  } finally { h.stop(); }
});

await test('customSize 显示目标 MB 输入框，off 禁用附加项；切换项目时控件跟随 project.compress', async () => {
  const h = createHarness({ project: { compress: { mode: 'small', targetMB: 50, downscale: true, stripGrain: true } } });
  try {
    const modeEl = h.document.getElementById('vcMode');
    assert.equal(modeEl.value, 'small', '初始面板应跟随 project.compress.mode');
    assert.equal(h.document.getElementById('vcDownscale').checked, true);
    assert.equal(h.document.getElementById('vcDownscale').disabled, false);
    assert.equal(h.document.getElementById('vcTargetMBLabel').hidden, true, '非 customSize 时隐藏目标大小输入');

    modeEl.value = 'customSize';
    await modeEl.dispatchEvent({ type: 'change' });
    assert.equal(h.appState.project.compress.mode, 'customSize');
    assert.equal(h.document.getElementById('vcTargetMBLabel').hidden, false, 'customSize 时显示目标大小输入');

    modeEl.value = 'off';
    await modeEl.dispatchEvent({ type: 'change' });
    assert.equal(h.appState.project.compress.mode, 'off');
    assert.equal(h.document.getElementById('vcDownscale').disabled, true, 'off 时降分辨率复选框禁用');

    h.appState.project = { res: 1080, fps: 30, quality: 'high', compress: { mode: 'light' } };
    for (const fn of h.subscribers) fn();
    assert.equal(modeEl.value, 'light', '切换项目后 mode 控件应跟随 project.compress.mode');
  } finally { h.stop(); }
});

await test('有 plan 与时长时 #vcEstimate 显示预估大小对比', () => {
  const h = createHarness({ project: { compress: { mode: 'balanced' } } });
  try {
    modeChange(h, 'balanced');
    const tip = h.document.getElementById('vcEstimate').textContent;
    assert.ok(/预估/.test(tip) && /MB/.test(tip), '预估提示应包含大小数值，实际：' + tip);
  } finally { h.stop(); }
});

function modeChange(h, mode) {
  const el = h.document.getElementById('vcMode');
  el.value = mode;
  el.dispatchEvent({ type: 'change' });
}

console.log('\n[3] J.exportMP4 导出自动压缩包装');

await test('mode=off 时返回原导出结果且不调用 startBuffer', async () => {
  const h = createHarness({ project: { compress: { mode: 'off' } } });
  try {
    const r = await h.J.exportMP4({ project: h.appState.project, plan: h.appState.plan, file: null });
    assert.equal(r, h.fixedResult, 'off 模式必须直接返回 orig(o) 的同一结果对象');
    assert.equal(h.vcCalls.startBuffer.length, 0);
  } finally { h.stop(); }
});

await test('smoke=1 或 __JZ_DISABLE_COMPRESS__ 时即使 mode!=off 也直接走原始导出', async () => {
  for (const variant of ['search', 'flag']) {
    const h = createHarness({
      search: variant === 'search' ? '?smoke=1&smokeRes=360' : '',
      project: { compress: { mode: 'small' } },
    });
    try {
      if (variant === 'flag') h.window.__JZ_DISABLE_COMPRESS__ = true;
      const r = await h.J.exportMP4({ project: h.appState.project, plan: h.appState.plan, file: null, onProgress() {} });
      assert.equal(h.vcCalls.startBuffer.length, 0, variant + ' 下不应调用 startBuffer');
      assert.equal(r.blob.size, h.originalBytes.length, variant + ' 下 Blob 应为未压缩原大小');
      assert.equal(r.codec, 'AVC1');
    } finally { h.stop(); }
  }
});

await test('mode=small 时调用 startBuffer 并把压缩 bytes 组装为更小的 MP4 Blob', async () => {
  const h = createHarness({ project: { compress: { mode: 'small', targetMB: 100, downscale: false, stripGrain: false, codec: 'auto' } } });
  try {
    assert.equal(typeof h.J.__vcOriginalExportMP4, 'function', 'J.exportMP4 应被包装');
    const o = {
      project: h.appState.project, plan: h.appState.plan, quality: 'high',
      file: null, onProgress: () => {},
    };
    const r = await h.J.exportMP4(o);
    assert.equal(h.vcCalls.startBuffer.length, 1, 'startBuffer 应被调用一次');
    const payload = h.vcCalls.startBuffer[0];
    assert.ok(payload.bytes instanceof Uint8Array, '传给主进程的 bytes 必须是 Uint8Array');
    assert.equal(payload.compress.mode, 'small');
    assert.equal(payload.width, 1920, 'width 应来自 J.outputSize');
    assert.equal(payload.height, 1080);
    assert.equal(payload.durationSec, 20, 'durationSec 应来自 J.exportSpan');

    assert.ok(r.blob instanceof Blob);
    assert.equal(r.blob.type, 'video/mp4');
    assert.ok(r.blob.size < h.originalBytes.length, '返回的 blob 必须比原导出更小');
    assert.equal(r.blob.size, Math.floor(h.originalBytes.length / 4));
    assert.equal(r.size, r.blob.size);
    assert.ok(r.codec.includes('已压缩') && r.codec.includes('75'), 'codec 应标注已压缩与节省比例：' + r.codec);
    assert.ok(h.document.querySelector('.exp-box .exp-text').textContent.includes('压缩'), '导出进度框文字应反映压缩阶段');
  } finally { h.stop(); }
});

await test('largerThanOriginal 时保留原 Blob 并标注「原文件已足够小」', async () => {
  const h = createHarness({
    project: { compress: { mode: 'light' } },
    vcBehavior: {
      startBuffer: async () => ({ ok: true, largerThanOriginal: true, savedPercent: 0, originalBytes: 1024, outputBytes: 1100 }),
    },
  });
  try {
    const r = await h.J.exportMP4({ project: h.appState.project, plan: h.appState.plan, file: null });
    assert.equal(r.blob.size, h.originalBytes.length, '应保留原始导出的 blob');
    assert.ok(r.codec.includes('原文件已足够小'), 'codec=' + r.codec);
  } finally { h.stop(); }
});

await test('压缩失败抛中文错误；取消抛出 AbortError', async () => {
  for (const c of [
    { behavior: { startBuffer: async () => ({ ok: false, error: 'ffmpeg 异常退出' }) }, expectMsg: /视频压缩失败.*ffmpeg 异常退出/ },
    { behavior: { startBuffer: async () => ({ ok: false, cancelled: true, error: '已取消压缩' }) }, expectName: 'AbortError' },
  ]) {
    const h = createHarness({ project: { compress: { mode: 'balanced' } }, vcBehavior: c.behavior });
    try {
      let caught = null;
      try {
        await h.J.exportMP4({ project: h.appState.project, plan: h.appState.plan, file: null });
      } catch (e) { caught = e; }
      assert.ok(caught, '应当抛出异常');
      if (c.expectMsg) assert.match(caught.message, c.expectMsg);
      if (c.expectName) assert.equal(caught.name, c.expectName);
    } finally { h.stop(); }
  }
});

await test('o.file 存在（mp4file 大文件模式）时改为内存导出→压缩→写回 writable', async () => {
  const h = createHarness({ project: { compress: { mode: 'small' } } });
  try {
    const calls = [];
    const written = [];
    const fakeWritable = {
      seek: async (p) => { calls.push(['seek', p]); },
      truncate: async (s) => { calls.push(['truncate', s]); },
      write: async (blob) => { written.push(blob); calls.push(['write', blob.size]); },
      close: async () => { calls.push(['close']); },
      abort: async () => { calls.push(['abort']); },
    };
    const r = await h.J.exportMP4({
      project: h.appState.project, plan: h.appState.plan, file: fakeWritable, onProgress() {},
    });
    assert.equal(h.origCalls.length, 1);
    assert.equal(h.origCalls[0].file, null, '有 o.file 且需压缩时应先用 file:null 在内存导出');
    assert.equal(h.vcCalls.startBuffer.length, 1);
    assert.deepEqual(calls[0], ['seek', 0]);
    assert.deepEqual(calls[1], ['truncate', 0]);
    assert.equal(written.length, 1);
    assert.ok(written[0].size < h.originalBytes.length, '写入 writable 的 Blob 应为压缩后的小文件');
    assert.deepEqual(calls[calls.length - 1], ['close']);
    assert.equal(r.blob, null);
    assert.equal(r.toFile, true);
    assert.equal(r.size, written[0].size);
    assert.ok(r.codec.includes('已压缩'));
  } finally { h.stop(); }
});

console.log('\n[4] 「压缩已有视频」弹窗与菜单命令');

await test('点击 #btnVcompressExisting 或收到 vcompress-file 命令均打开弹窗；选择文件、预设、执行压缩与打开文件夹', async () => {
  const h = createHarness();
  try {
    h.emitCommand('vcompress-file');
    const overlay = h.document.getElementById('vcModalOverlay');
    assert.ok(overlay, 'vcModalOverlay 应创建');
    assert.equal(overlay.hidden, false, '收到 vcompress-file 命令后弹窗应显示');

    await h.document.getElementById('vcModalPick').click();
    assert.equal(h.vcCalls.pick, 1);
    assert.deepEqual(h.vcCalls.probe, ['/videos/demo.mp4']);
    assert.ok(h.document.getElementById('vcModalFileInfo').textContent.includes('1920×1080'));

    const presetSel = h.document.getElementById('vcModalPreset');
    presetSel.value = 'crf-hevc';
    await presetSel.dispatchEvent({ type: 'change' });
    assert.equal(h.document.getElementById('vcModalHevcNote').hidden, false);
    assert.equal(h.document.getElementById('vcModalCrf').value, '26');

    presetSel.value = 'target-size';
    await presetSel.dispatchEvent({ type: 'change' });
    assert.equal(h.document.getElementById('vcModalTargetRow').hidden, false);
    assert.equal(h.document.getElementById('vcModalCrfRow').hidden, true);

    presetSel.value = 'crf-clear';
    await presetSel.dispatchEvent({ type: 'change' });
    assert.equal(h.document.getElementById('vcModalCrf').value, '23');
    h.document.getElementById('vcModalDownscale').checked = true;
    h.document.getElementById('vcModalStripGrain').checked = true;

    await h.document.getElementById('vcModalStart').click();
    assert.equal(h.vcCalls.startFile.length, 1);
    const sOpts = h.vcCalls.startFile[0];
    assert.equal(sOpts.inputPath, '/videos/demo.mp4');
    assert.equal(sOpts.preset, 'crf-clear');
    assert.equal(sOpts.crf, 23);
    assert.equal(sOpts.stripGrain, true);
    assert.deepEqual(Array.from(sOpts.resolution), [1280, 720]);

    const resultText = h.document.getElementById('vcModalResult').textContent;
    assert.ok(/原\s*130\.0 MB\s*→\s*新\s*48\.0 MB（节省 63%）/.test(resultText), '结果文案格式不符：' + resultText);
    const folderBtn = h.document.getElementById('vcModalOpenFolder');
    assert.equal(folderBtn.hidden, false);
    await folderBtn.click();
    assert.deepEqual(h.vcCalls.openFolder, ['/videos/demo_compressed.mp4']);

    await h.document.getElementById('vcModalClose').click();
    assert.equal(overlay.hidden, true);
  } finally { h.stop(); }
});

await test('按钮 #btnVcompressExisting 点击也能打开弹窗', async () => {
  const h = createHarness();
  try {
    await h.document.getElementById('btnVcompressExisting').click();
    assert.equal(h.document.getElementById('vcModalOverlay').hidden, false);
  } finally { h.stop(); }
});

await test('弹窗运行中关闭：confirm 拒绝时保留弹窗，confirm 同意时调用 cancel 并关闭', async () => {
  let confirmAnswer = false;
  let finishJob = null;
  const h = createHarness({
    confirm: () => confirmAnswer,
    vcBehavior: {
      startFile: () => new Promise((resolve) => { finishJob = resolve; }),
    },
  });
  try {
    h.window.JZ_VIDEO_COMPRESS_UI.openExistingModal();
    h.window.JZ_VIDEO_COMPRESS_UI.modalState.filePath = '/videos/demo.mp4';
    const startP = h.document.getElementById('vcModalStart').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(h.window.JZ_VIDEO_COMPRESS_UI.modalState.running, true);

    await h.document.getElementById('vcModalClose').click();
    assert.equal(h.document.getElementById('vcModalOverlay').hidden, false, 'confirm=false 时弹窗保持打开');
    assert.equal(h.vcCalls.cancel, 0);

    confirmAnswer = true;
    await h.document.getElementById('vcModalClose').click();
    assert.equal(h.vcCalls.cancel, 1, 'confirm=true 时应调用 vcompress.cancel');
    assert.equal(h.document.getElementById('vcModalOverlay').hidden, true);

    finishJob({ ok: false, cancelled: true, error: '已取消压缩' });
    await startP;
    assert.equal(h.window.JZ_VIDEO_COMPRESS_UI.modalState.running, false);
  } finally { h.stop(); }
});

await test('无 jzNative.vcompress 桥时 exportMP4 保持原样导出（不抛错）', async () => {
  const h = createHarness({ project: { compress: { mode: 'small' } } });
  try {
    h.window.jzNative.vcompress = null;
    const r = await h.J.exportMP4({ project: h.appState.project, plan: h.appState.plan, file: null });
    assert.equal(r.blob.size, h.originalBytes.length);
    assert.equal(h.vcCalls.startBuffer.length, 0);
  } finally { h.stop(); }
});

console.log('\n================ UI 测试汇总 ================');
console.log(`video-compress-ui 测试：${passed} 项 PASS，${failed} 项 FAIL`);
if (failed > 0) process.exit(1);
console.log('ALL PASS');
process.exit(0);
