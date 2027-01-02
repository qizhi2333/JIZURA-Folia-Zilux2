#!/usr/bin/env node
/**
 * tools/zilux2-mode-switch-test.mjs
 * Regression test for Zilux2 mode card switching (Issue #40):
 *   1. jz-bridge.js must invalidate Zm() mode cache on mode change (same-window localStorage.setItem
 *      does not fire a window "storage" event).
 *   2. jz-bridge.js doc signature must reflect middle-line lyric edits (not just first/last line).
 *   3. zilux2-orig-renderer.js SSE styles must include zilux2.lumiere so SSE-only frames (e.g. floating preview)
 *      also switch stages.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function testBridge() {
  const src = fs.readFileSync(path.join(ROOT, 'core/zilux2-orig/jz-bridge.js'), 'utf8');
  const store = new Map();
  const windowListeners = {};
  let applyLumiereCalls = 0, reloadSharedCalls = 0, externalDocs = [];
  let fakeZmCache = null;
  const storeSet = (k, v) => {
    store.set(k, String(v));
  };
  const fakeView = {
    root: { className: '' },
    state: {},
    applyLumiereMode() {
      if (fakeZmCache === null) fakeZmCache = store.get('zilux2.lumiere') || 'off';
      this.mode = fakeZmCache;
      applyLumiereCalls++;
    },
    applyExternalDoc(doc) { this.doc = doc; externalDocs.push(doc); },
    refreshSharedStyle() { this.applyLumiereMode(); },
    applyExternalSpectrum() {},
    schedule() {},
    syncProgress() {},
  };
  const win = {
    __jzLyricsView: fakeView,
    __jzApplyPlayback() {},
    __jzReloadShared() { fakeZmCache = null; reloadSharedCalls++; },
    addEventListener(type, fn) { (windowListeners[type] ||= []).push(fn); },
    dispatchEvent(ev) { for (const fn of windowListeners[ev.type] || []) fn(ev); return true; },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: storeSet, removeItem: (k) => store.delete(k) },
    StorageEvent: function (type, init) { this.type = type; this.key = init && init.key; this.newValue = init && init.newValue; },
    Event: function (type) { this.type = type; },
    performance: { now: () => Date.now() },
    requestAnimationFrame() { return 1; },
    setTimeout, clearTimeout, setInterval() { return 1; }, clearInterval() {},
    JSON, Date, Math, Number, String, Array, Object, Promise,
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(src, win, { filename: 'jz-bridge.js' });

  function sendFrame(payload) {
    for (const fn of windowListeners.message || []) {
      fn({ type: 'message', data: { type: 'jz-zl-frame', seq: 1, payload }, source: { postMessage() {} } });
    }
  }
  const track = { source: 'local', id: 't1', title: 'T', artist: 'A', durationMs: 6000 };
  const baseDoc = { kind: 'qrc', trackKey: 'local:t1', lines: [
    { timeMs: 0, durationMs: 2000, text: '第一句', words: [{ text: '第', startMs: 0, endMs: 1000 }, { text: '一', startMs: 1000, endMs: 2000 }] },
    { timeMs: 2000, durationMs: 2000, text: '中间原句', words: [{ text: '中', startMs: 2000, endMs: 3000 }] },
    { timeMs: 4000, durationMs: 2000, text: '最后一句', words: [{ text: '最', startMs: 4000, endMs: 5000 }] },
  ] };

  sendFrame({ mode: 'room', track, doc: baseDoc, positionMs: 100, playing: true });
  assert.equal(fakeView.mode, 'room', 'initial mode should be room');

  sendFrame({ mode: 'huayu', track, doc: baseDoc, positionMs: 120, playing: true });
  assert.equal(fakeView.mode, 'huayu', 'mode must switch to huayu even when styles payload is unchanged');

  sendFrame({ mode: 'wenflash', track, doc: baseDoc, positionMs: 130, playing: true });
  assert.equal(fakeView.mode, 'wenflash', 'mode must switch to wenflash');

  storeSet('zilux2.lumiere', 'overlap');
  fakeZmCache = 'overlap';
  sendFrame({ mode: 'overlap', track, doc: baseDoc, positionMs: 140, playing: true });
  assert.equal(fakeView.mode, 'overlap', 'mode must resync when localStorage was changed externally');

  const editedDoc = { ...baseDoc, lines: baseDoc.lines.map((l, i) => i === 1 ? { ...l, text: '中间改后' } : l) };
  const beforeDocs = externalDocs.length;
  sendFrame({ mode: 'overlap', track, doc: editedDoc, positionMs: 150, playing: true });
  assert.equal(externalDocs.length, beforeDocs + 1, 'middle-line lyric edit must call applyExternalDoc');
  assert.equal(externalDocs[externalDocs.length - 1].lines[1].text, '中间改后');

  assert.ok(reloadSharedCalls >= 3, '__jzReloadShared should be invoked to clear cached mode');
  assert.ok(applyLumiereCalls > 0);
  return { applyLumiereCalls, reloadSharedCalls };
}

function testRendererSource() {
  const src = fs.readFileSync(path.join(ROOT, 'desktop/renderer/zilux2-orig-renderer.js'), 'utf8');
  assert.ok(src.includes("payload.styles['zilux2.lumiere'] = payload.mode"), 'SSE payload must carry zilux2.lumiere for floating preview');
  assert.ok(/'zilux2\.lumiere':\s*resolveMode\(/.test(src), 'buildStyles must include zilux2.lumiere');
}

async function testSseClockSmoothness() {
  const modSrc = fs.readFileSync(path.join(ROOT, 'desktop/zilux2-orig.js'), 'utf8');
  // Extract the clock block without executing electron requires.
  const start = modSrc.indexOf('const sseClock = {');
  const end = modSrc.indexOf('function handleStatic(');
  assert.ok(start >= 0 && end > start, 'sseClock block must exist in desktop/zilux2-orig.js');
  const block = modSrc.slice(start, end);
  const ctx = {
    performance: { now: () => 0 },
    clients: new Set(),
    lastFrame: { media: { playing: true, positionMs: 0, durationMs: 100000 } },
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
    Math, Number, Object, Date,
  };
  vm.createContext(ctx);
  vm.runInContext(block + '\nthis.__api = { ingestClockTarget, currentSsePos, sseClock };', ctx);
  const { ingestClockTarget, currentSsePos, sseClock } = ctx.__api;

  // Start playback at t=1000ms, perf=1000ms.
  ctx.performance.now = () => 1000;
  ingestClockTarget(1000, true, 100000);

  // Feed 25 jittery updates (±60ms noise around a 1.0x clock, delivered every 100ms) while advancing perf clock.
  let prev = 1000;
  for (let i = 1; i <= 25; i++) {
    const now = 1000 + i * 100;
    ctx.performance.now = () => now;
    const truePos = 1000 + i * 100;
    const jitter = ((i * 37) % 61) - 30; // deterministic ±30ms jitter
    ingestClockTarget(truePos + jitter, true, 100000);
    const out = currentSsePos(now);
    assert.ok(out >= prev - 1e-6, `SSE clock must not move backwards (step ${i}: ${out} < ${prev})`);
    assert.ok(Math.abs(out - truePos) < 120, `SSE clock stays close to real position (step ${i}: drift=${(out - truePos).toFixed(1)}ms)`);
    prev = out;
  }

  // Simulate a real seek from ~3500ms to 500ms: must snap immediately (no slow catch-up).
  ctx.performance.now = () => 3500;
  ingestClockTarget(500, true, 100000);
  assert.ok(Math.abs(currentSsePos(3500) - 500) < 1e-6, 'SSE clock must snap on seek divergence');
  ctx.performance.now = () => 3700;
  assert.ok(Math.abs(currentSsePos(3700) - 700) < 1e-6, 'SSE clock resumes 1.0x right after seek');

  // Pause: position must stay frozen.
  ctx.performance.now = () => 3800;
  ingestClockTarget(800, false, 100000);
  ctx.performance.now = () => 4800;
  assert.ok(Math.abs(currentSsePos(4800) - 800) < 1e-6, 'SSE clock must freeze while paused');
  assert.equal(sseClock.playing, false);
}

const info = testBridge();
testRendererSource();
await testSseClockSmoothness();
console.log('zilux2-mode-switch-test: PASS', JSON.stringify(info));
