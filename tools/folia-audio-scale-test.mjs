#!/usr/bin/env node
/**
 * tools/folia-audio-scale-test.mjs
 * ---------------------------------------------------------------------------
 * Issue #6 回归测试：原版 Folia 音频桥接必须发送 0..255 量纲的真实音频能量/频谱，
 * 且桌面端与移动端对相同输入给出一致的计算结果。
 *
 * 校验内容：
 *   1. 三种输入（① 无音频、② 已知合成 AudioBuffer、③ 仅 energy 数组）下，
 *      spectrum 为长度 64 的 0..255 整数，audioPower / bands 在 0..255 内；
 *      有信号时经 new Uint8Array(spectrum) 后绝大多数非零频段 > 28（noiseFloor 上限）；
 *      低频激励时 100Hz 处明显高于 15kHz 处，且无音频时不随时间造假跳动；
 *   2. 桌面 computeFoliaAudio 与移动端 buildAudio 输出一致；
 *   3. 30fps 缓存生效：连续多次调用同一 t 只计算一次 PCM；
 *   4. 桌面浏览器路径（vm + mock window/document）sendAudio 实际推送 0..255 数据。
 *
 * 用法：node tools/folia-audio-scale-test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const DESKTOP_REL = 'desktop/renderer/folia-orig-renderer.js';
const MOBILE_REL = 'mobile/src/features/foliaOrigBridge.ts';

/* ---------------------------------------------------------------------------
 * 加载被测模块
 * ------------------------------------------------------------------------- */
function loadDesktopCommonJs() {
  // CommonJS 直接 require：验证无 window/document 时不会抛错且导出纯函数
  const mod = require(resolve(ROOT, DESKTOP_REL));
  assert.equal(typeof mod.computeFoliaAudio, 'function', '桌面模块应导出 computeFoliaAudio');
  return mod;
}

function loadMobileTs() {
  const file = resolve(ROOT, MOBILE_REL);
  const source = readFileSync(file, 'utf8');
  const out = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      strict: true,
    },
    fileName: file,
    reportDiagnostics: true,
  });
  const errors = (out.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error);
  assert.equal(errors.length, 0, 'foliaOrigBridge.ts 转译不应有错误: ' + errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('; '));

  const sandbox = {
    module: { exports: {} },
    exports: {},
    require,
    console,
    Math,
    Date,
    Number,
    Float32Array,
    Float64Array,
    Uint32Array,
    Uint8Array,
  };
  sandbox.exports = sandbox.module.exports;
  vm.createContext(sandbox);
  vm.runInContext(out.outputText, sandbox, { filename: 'foliaOrigBridge.transpiled.cjs' });
  assert.equal(typeof sandbox.module.exports.buildAudio, 'function', '移动端应导出 buildAudio');
  return sandbox.module.exports;
}

/* ---------------------------------------------------------------------------
 * 测试夹具：合成 AudioBuffer（左声道 100Hz + 右声道 4000Hz）
 * ------------------------------------------------------------------------- */
function makeSynthBuffer({ sampleRate = 48000, seconds = 4, offset = 0 } = {}) {
  const len = Math.round(sampleRate * seconds);
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    left[i] = Math.sin((2 * Math.PI * 100 * i) / sampleRate);
    right[i] = Math.sin((2 * Math.PI * 4000 * i) / sampleRate);
  }
  return {
    sampleRate,
    numberOfChannels: 2,
    length: len,
    duration: len / sampleRate,
    offset,
    getChannelData(ch) {
      return ch === 0 ? left : right;
    },
  };
}

function makeCountingBuffer(sampleRate = 48000, seconds = 4) {
  const base = makeSynthBuffer({ sampleRate, seconds });
  const rawL = base.getChannelData(0);
  const rawR = base.getChannelData(1);
  const counters = { getChannelDataCalls: 0, sampleReads: 0 };
  function wrap(arr) {
    return new Proxy(arr, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) counters.sampleReads++;
        return Reflect.get(target, prop, target);
      },
    });
  }
  const proxyL = wrap(rawL);
  const proxyR = wrap(rawR);
  return {
    sampleRate,
    numberOfChannels: 2,
    length: rawL.length,
    getChannelData(ch) {
      counters.getChannelDataCalls++;
      return ch === 0 ? proxyL : proxyR;
    },
    counters,
  };
}

/* ---------------------------------------------------------------------------
 * 断言辅助
 * ------------------------------------------------------------------------- */
function assertAudioShape(out, label) {
  assert.ok(out && typeof out === 'object', `${label}: 返回值应为对象`);
  assert.ok(Array.isArray(out.spectrum), `${label}: spectrum 应为数组`);
  assert.equal(out.spectrum.length, 64, `${label}: spectrum 长度应为 64`);
  for (let i = 0; i < 64; i++) {
    const v = out.spectrum[i];
    assert.ok(Number.isInteger(v) && v >= 0 && v <= 255, `${label}: spectrum[${i}]=${v} 不是 0..255 整数`);
  }
  assert.ok(Number.isFinite(out.audioPower) && out.audioPower >= 0 && out.audioPower <= 255, `${label}: audioPower=${out.audioPower} 越界`);
  for (const k of ['bass', 'lowMid', 'mid', 'vocal', 'treble']) {
    const v = out.bands && out.bands[k];
    assert.ok(Number.isFinite(v) && v >= 0 && v <= 255, `${label}: bands.${k}=${v} 越界`);
  }
}

function assertAboveNoiseFloor(out, label) {
  const bytes = Array.from(new Uint8Array(out.spectrum));
  const nonZero = bytes.filter((v) => v > 0);
  assert.ok(nonZero.length >= 1 && Math.max(...bytes) > 28, `${label}: 有音频输入时应有高于 noiseFloor 的频段`);
  const above28 = nonZero.filter((v) => v > 28).length;
  assert.ok(above28 / nonZero.length >= 0.8, `${label}: Uint8Array 后高于 28 的比例过低 (${above28}/${nonZero.length})`);
  assert.ok(new Set(bytes).size > 1, `${label}: spectrum 不应全部相等`);
}

// spectrum 下标 i 对应的近似中心频率（30Hz ~ 16kHz 对数分布）
const binCenterFreq = (i) => 30 * Math.pow(16000 / 30, i / 63);
function bandAvgNear(spec, targetHz) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < 64; i++) {
    const f = binCenterFreq(i);
    if (f >= targetHz * 0.75 && f <= targetHz * 1.33) {
      sum += spec[i];
      n++;
    }
  }
  return n ? sum / n : 0;
}

function assertDesktopMobileMatch(dOut, mOut, label) {
  assertAudioShape(dOut, `desktop/${label}`);
  assertAudioShape(mOut, `mobile/${label}`);
  const maxDiff = Math.max(...dOut.spectrum.map((v, i) => Math.abs(v - mOut.spectrum[i])));
  assert.ok(maxDiff <= 1, `${label}: 桌面与移动端 spectrum 最大差 ${maxDiff} > 1`);
  assert.equal(maxDiff, 0, `${label}: 桌面与移动端使用同一算法时 spectrum 应完全一致`);
  assert.ok(Math.abs(dOut.audioPower - mOut.audioPower) <= 1, `${label}: audioPower 两端不一致`);
  for (const k of ['bass', 'lowMid', 'mid', 'vocal', 'treble']) {
    assert.ok(Math.abs(dOut.bands[k] - mOut.bands[k]) <= 1, `${label}: bands.${k} 两端不一致`);
  }
}

/* ---------------------------------------------------------------------------
 * 主测试流程
 * ------------------------------------------------------------------------- */
function main() {
  const desktop = loadDesktopCommonJs();
  const mobile = loadMobileTs();
  const computeDesktop = (t, audio, playing, now) =>
    desktop.computeFoliaAudio({ t, audio, playing, now: now == null ? 1234567890 : now });
  const computeMobile = (t, audio, playing, now) =>
    mobile.buildAudio(t, audio, playing, now == null ? 1234567890 : now);

  const results = [];
  const check = (name, fn) => {
    fn();
    results.push(name);
    console.log('  ✓ ' + name);
  };

  console.log('Folia audio 0..255 spectrum scale tests');

  check('① 无音频输入：全 0 量纲合法、不随时间造假正弦、两端一致', () => {
    for (const playing of [true, false]) {
      const frames = [0, 1.0, 2.5, 10.3].map((t) => {
        const d = computeDesktop(t, null, playing);
        const m = computeMobile(t, null, playing);
        assertDesktopMobileMatch(d, m, `no-audio t=${t} playing=${playing}`);
        return d;
      });
      for (const f of frames) {
        assert.equal(f.audioPower, 0, '未载入音频时 audioPower 应为 0');
        assert.ok(f.spectrum.every((v) => v === 0), '未载入音频时 spectrum 应全为 0');
        for (const k of ['bass', 'lowMid', 'mid', 'vocal', 'treble']) assert.equal(f.bands[k], 0);
      }
      assert.deepEqual(frames[0].spectrum, frames[3].spectrum);
    }
  });

  check('② 合成 AudioBuffer（L=100Hz, R=4kHz）在 t=1.0：0..255 有效频谱与真实分频', () => {
    const buffer = makeSynthBuffer();
    const audio = { buffer, duration: buffer.duration, sampleRate: buffer.sampleRate };
    for (const playing of [true, false]) {
      const d = computeDesktop(1.0, audio, playing);
      const m = computeMobile(1.0, audio, playing);
      assertDesktopMobileMatch(d, m, `pcm t=1.0 playing=${playing}`);
      assertAboveNoiseFloor(d, `pcm playing=${playing}`);
      const low100 = bandAvgNear(d.spectrum, 100);
      const high15k = bandAvgNear(d.spectrum, 15000);
      if (playing) {
        assert.ok(low100 > 100, `播放态 100Hz 处能量应显著高于 noiseFloor，实际 ${low100}`);
        assert.ok(low100 > high15k + 100, `播放态 100Hz (${low100}) 应明显大于 15kHz (${high15k})`);
      } else {
        // 暂停时为 0.35 倍低幅静态值，仍需高于 noiseFloor 且低频远强于 15kHz
        assert.ok(low100 > 40, `暂停态 100Hz 处应高于 noiseFloor，实际 ${low100}`);
        assert.ok(low100 > high15k * 2 + 20, `暂停态 100Hz (${low100}) 应明显大于 15kHz (${high15k})`);
      }
      assert.ok(d.audioPower > 0, '有 PCM 信号时 audioPower 应大于 0');
      assert.ok(d.bands.bass > d.bands.vocal, `100Hz 正弦的 bass (${d.bands.bass}) 应大于 vocal (${d.bands.vocal})`);
    }
  });

  check('②b 纯 15kHz 高频信号落在高频段、低频段不冒假能量', () => {
    const sr = 48000;
    const len = sr * 2;
    const mono = new Float32Array(len);
    for (let i = 0; i < len; i++) mono[i] = Math.sin((2 * Math.PI * 15000 * i) / sr) * 0.8;
    const buffer = { sampleRate: sr, numberOfChannels: 1, length: len, getChannelData: () => mono };
    const d = computeDesktop(1.0, { buffer }, true);
    const m = computeMobile(1.0, { buffer }, true);
    assertDesktopMobileMatch(d, m, '15kHz');
    assertAboveNoiseFloor(d, '15kHz');
    const low100 = bandAvgNear(d.spectrum, 100);
    const high15k = bandAvgNear(d.spectrum, 15000);
    assert.ok(high15k > 100 && high15k > low100 + 100, `15kHz (${high15k}) 应明显大于 100Hz (${low100})`);
    assert.ok(d.bands.treble > d.bands.bass, '高频正弦的 treble 应大于 bass');
  });

  check('③ 仅 energy 数组无 buffer：按 energy 映射到 0..255 且高于 noiseFloor', () => {
    const energy = new Float32Array(200).fill(0.5);
    const audio = { energy, energyRate: 100 };
    const d = computeDesktop(1.0, audio, true);
    const m = computeMobile(1.0, audio, true);
    assertDesktopMobileMatch(d, m, 'energy-only t=1.0');
    assertAboveNoiseFloor(d, 'energy-only');
    assert.ok(d.audioPower >= 120 && d.audioPower <= 135, `energy=0.5 时 audioPower 应约为 127，实际 ${d.audioPower}`);
    assert.ok(bandAvgNear(d.spectrum, 100) > bandAvgNear(d.spectrum, 15000), 'energy 映射形状低频应略高于高频');

    const silent = new Float32Array(200).fill(0);
    const ds = computeDesktop(1.0, { energy: silent, energyRate: 100 }, true);
    const ms = computeMobile(1.0, { energy: silent, energyRate: 100 }, true);
    assertDesktopMobileMatch(ds, ms, 'energy-silent');
    assert.equal(ds.audioPower, 0);
    assert.ok(ds.spectrum.every((v) => v === 0), 'energy=0 静音段 spectrum 应全 0');
  });

  check('多种 t / offset / 声道配置下两端输出完全一致', () => {
    const buf = makeSynthBuffer({ offset: 0.75 });
    const energy = Float32Array.from({ length: 400 }, (_, i) => (i % 7) / 7);
    const cases = [
      { t: 0, audio: { buffer: buf }, playing: true },
      { t: 1.234, audio: { buffer: buf, offset: 0.5 }, playing: true },
      { t: 2.567, audio: { buffer: buf, energy, energyRate: 50 }, playing: true },
      { t: 3.333, audio: { buffer: buf, energy, energyRate: 50 }, playing: false },
      { t: 10.01, audio: { energy: [0, 0.25, 0.75, 1], energyRate: 1 }, playing: true },
    ];
    for (const c of cases) {
      const d = computeDesktop(c.t, c.audio, c.playing);
      const m = computeMobile(c.t, c.audio, c.playing);
      assertDesktopMobileMatch(d, m, JSON.stringify({ t: c.t, playing: c.playing, hasBuf: !!c.audio.buffer }));
    }
  });

  check('缓存生效：连续 10 次调用同一 t 只计算一次 PCM', () => {
    for (const [label, fn] of [
      ['desktop', (t, au) => desktop.computeFoliaAudio({ t, audio: au, playing: true, now: 42 })],
      ['mobile', (t, au) => mobile.buildAudio(t, au, true, 42)],
    ]) {
      const buf = makeCountingBuffer();
      const au = { buffer: buf };
      const first = fn(2.0, au);
      assertAudioShape(first, label + '/cache-first');
      const afterFirst = { ...buf.counters };
      assert.ok(afterFirst.sampleReads > 0, `${label}: 首次调用应读取 PCM 采样`);

      for (let i = 0; i < 10; i++) {
        const out = fn(2.0, au);
        assert.deepEqual(out.spectrum, first.spectrum);
      }
      assert.equal(buf.counters.sampleReads, afterFirst.sampleReads, `${label}: 同一 t 命中缓存时不应再读取 PCM 采样`);
      assert.equal(buf.counters.getChannelDataCalls, afterFirst.getChannelDataCalls, `${label}: 同一 t 命中缓存时不应再调用 getChannelData`);

      fn(2.004, au);
      fn(2.01, au);
      assert.equal(buf.counters.sampleReads, afterFirst.sampleReads, `${label}: 同一 30fps 桶内不应重算 PCM`);

      const later = fn(2.2, au);
      assertAudioShape(later, label + '/cache-later');
      assert.ok(buf.counters.sampleReads > afterFirst.sampleReads, `${label}: 时间桶变化后应重新计算 PCM`);
    }
  });

  check('性能：未命中缓存的 PCM 分频平均耗时 < 5ms', () => {
    const buf = makeSynthBuffer({ seconds: 10 });
    const au = { buffer: buf };
    computeDesktop(0, au, true, 1);
    const start = performance.now();
    const N = 120;
    for (let i = 0; i < N; i++) computeDesktop(1 + i * 0.033, au, true, i);
    const avgMs = (performance.now() - start) / N;
    console.log(`    实测桌面未缓存 PCM 分频平均耗时：${avgMs.toFixed(3)} ms/次`);
    assert.ok(avgMs < 5, `平均耗时 ${avgMs.toFixed(3)}ms 超出预算`);
  });

  check('EMPTY_SPECTRUM 导出保持 readonly number[] 全 0 且长度 64', () => {
    assert.ok(Array.isArray(mobile.EMPTY_SPECTRUM));
    assert.equal(mobile.EMPTY_SPECTRUM.length, 64);
    assert.ok(mobile.EMPTY_SPECTRUM.every((v) => v === 0));
  });

  check('桌面浏览器 IIFE 路径（vm mock window/document）sendAudio 推送 0..255 数据', () => {
    const pushed = [];
    const buf = makeSynthBuffer();
    const noop = () => {};
    const makeEl = () => ({
      style: {},
      classList: { add: noop, remove: noop },
      appendChild: noop,
      addEventListener: noop,
      setAttribute: noop,
      isConnected: true,
    });
    const elements = { viewport: makeEl(), view: makeEl() };
    const documentMock = {
      readyState: 'complete',
      getElementById: (id) => elements[id] || null,
      createElement: () => makeEl(),
      addEventListener: noop,
    };
    const windowMock = {
      document: documentMock,
      JIZURA_APP: {
        state: {
          t: 1.0,
          playing: true,
          audio: { buffer: buf },
          project: { mode: 'folia', foliaMode: 'sonnet', lyrics: 'hello\nworld' },
          plan: { duration: 4, lines: [] },
        },
      },
      jzNative: {
        foliaOrig: {
          push: (kind, data) => { pushed.push({ kind, data }); },
          url: () => Promise.resolve({ ok: false }),
        },
      },
      FOLIA_ORIG_SETTINGS: null,
      setInterval: () => 1,
      clearInterval: noop,
      setTimeout: () => 1,
      clearTimeout: noop,
      Date,
      Math,
      Promise,
    };
    windowMock.window = windowMock;
    const sandbox = {
      window: windowMock,
      document: documentMock,
      setInterval: windowMock.setInterval,
      clearInterval: windowMock.clearInterval,
      setTimeout: windowMock.setTimeout,
      clearTimeout: windowMock.clearTimeout,
      Date,
      Math,
      Promise,
      console,
    };
    vm.createContext(sandbox);
    const code = readFileSync(resolve(ROOT, DESKTOP_REL), 'utf8');
    vm.runInContext(code, sandbox, { filename: 'folia-orig-renderer.js' });
    assert.ok(windowMock.FOLIA_ORIG, '浏览器环境下应挂载 window.FOLIA_ORIG');
    pushed.length = 0;
    windowMock.FOLIA_ORIG.tick();
    const audioMsg = pushed.filter((p) => p.kind === 'audio').pop();
    assert.ok(audioMsg, 'tick 应推送 audio 事件');
    assertAudioShape(audioMsg.data, 'vm/sendAudio playing=true');
    assertAboveNoiseFloor(audioMsg.data, 'vm/sendAudio playing=true');

    windowMock.JIZURA_APP.state.audio = null;
    windowMock.JIZURA_APP.state.playing = false;
    pushed.length = 0;
    windowMock.FOLIA_ORIG.tick();
    const idleMsg = pushed.filter((p) => p.kind === 'audio').pop();
    assertAudioShape(idleMsg.data, 'vm/sendAudio idle');
    assert.equal(idleMsg.data.audioPower, 0);
    assert.ok(idleMsg.data.spectrum.every((v) => v === 0));
  });

  console.log(`\nIS_PASS: YES — ${results.length}/${results.length} Folia 音频量纲与频谱测试通过`);
}

main();
