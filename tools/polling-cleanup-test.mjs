#!/usr/bin/env node
/**
 * tools/polling-cleanup-test.mjs — 常驻定时轮询清理改动的静态与 VM 行为测试（纯 Node，不启动 Electron）
 * 用法：node tools/polling-cleanup-test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection in polling cleanup test:\n' + (err && err.stack ? err.stack : String(err)));
  process.exit(1);
});
const require = createRequire(import.meta.url);
const ts = require('typescript');

let jsdomCtor = null;
try { jsdomCtor = require('jsdom').JSDOM; } catch (e) { /* 无 jsdom 时仅跳过 DOM 集成子项 */ }

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.error('  FAIL ' + name);
    console.error(err && err.stack ? err.stack : err);
  }
}

async function asyncTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.error('  FAIL ' + name);
    console.error(err && err.stack ? err.stack : err);
  }
}

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* --------------------------------------------------------------------------
 * 1. 语法检查（node --check）
 * ------------------------------------------------------------------------ */
const JS_FILES = [
  'desktop/main.js',
  'desktop/menu.js',
  'desktop/gpu-health.cjs',
  'desktop/renderer/folia-orig-settings.js',
  'desktop/renderer/folia-ui.js',
  'desktop/renderer/zilux2-ui.js',
];
test('node --check 校验所有改动的 .js/.cjs 文件语法', () => {
  for (const rel of JS_FILES) {
    const r = spawnSync(process.execPath, ['--check', path.join(ROOT, rel)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${rel} 语法检查失败：\n${r.stderr}`);
  }
});

/* --------------------------------------------------------------------------
 * 2. 精确静态断言（不误伤合理的 rAF / 单次 setTimeout / 其它模块节流定时器）
 * ------------------------------------------------------------------------ */
test('engineStore.ts：移除 safetyTimer 与 250ms 安全轮询，改为 app.subscribe + 幂等取消', () => {
  const src = read('mobile/src/engine/engineStore.ts');
  assert.ok(!/\bsafetyTimer\b/.test(src), '不应残留 safetyTimer 变量');
  assert.ok(!/\bsetInterval\s*\(/.test(src), 'engineStore 不应再有 setInterval');
  assert.ok(!/setInterval\s*\(\s*checkForChanges/.test(src), '不应残留 setInterval(checkForChanges');
  assert.ok(/app\.subscribe\(checkForChanges\)/.test(src), '应订阅 app.subscribe(checkForChanges)');
  assert.ok(/unsubscribeCore\(\)/.test(src) && /unsubscribeCore\s*=\s*null/.test(src), 'stopWatching 应取消并置空 unsubscribeCore');
  assert.ok(/if\s*\(\s*watching\s*\|\|\s*unsubscribeCore\s*!==\s*null\s*\)\s*return;/.test(src), 'startWatching 应有 watching/unsubscribeCore 防重入保护');
});

test('ExportPanel.tsx：无 250ms setInterval 轮询 isCapacitor，改为 useMemo 一次性探测且引用路径正确', () => {
  const src = read('mobile/src/features/ExportPanel.tsx');
  assert.ok(!/\bsetInterval\s*\(/.test(src), 'ExportPanel 不应残留 setInterval');
  assert.ok(!/setNativeEnv/.test(src), '不应残留 setNativeEnv');
  assert.ok(/useMemo(?:<boolean>)?\(\s*\(\)\s*=>\s*isCapacitor\(\),\s*\[\]\s*\)/.test(src), 'isCapacitor 应通过 useMemo(..., []) 只求值一次');
  for (const m of src.matchAll(/from\s+'(\.[^']+)'/g)) {
    const base = path.resolve(ROOT, 'mobile/src/features', m[1]);
    const exists = ['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'].some((ext) => fs.existsSync(base + ext)) || fs.existsSync(base);
    assert.ok(exists, `ExportPanel 引用不存在：${m[1]}`);
  }
  const tabSrc = read('mobile/src/tabs/ExportTab.tsx');
  assert.ok(/from\s+'\.\.\/features\/ExportPanel'/.test(tabSrc), 'ExportTab 应继续从 ../features/ExportPanel 导入');
  assert.ok(fs.existsSync(path.join(ROOT, 'mobile/src/features/ExportPanel.tsx')));
});

test('folia-orig-settings.js：无常驻 setInterval，MutationObserver 挂载/超时/卸载时 disconnect', () => {
  const src = read('desktop/renderer/folia-orig-settings.js');
  assert.ok(!/\bsetInterval\s*\(/.test(src) && !/\bmountTimer\b/.test(src), '挂载逻辑不应残留常驻 interval');
  assert.ok(/mountObserver\.disconnect\(\)/.test(src), 'stopMountWatch 必须 disconnect observer');
  assert.ok(/clearTimeout\(mountTimeout\)/.test(src), '必须清理 15s 超时定时器');
  assert.ok(/addEventListener\('pagehide'/.test(src) && /addEventListener\('unload'/.test(src), '必须监听 pagehide/unload 做清理');
});

test('folia-ui.js / zilux2-ui.js：无常驻 setInterval，含首渲、subscribe、可见性门控与防重入', () => {
  for (const rel of ['desktop/renderer/folia-ui.js', 'desktop/renderer/zilux2-ui.js']) {
    const src = read(rel);
    assert.ok(!/\bsetInterval\s*\(/.test(src), `${rel} 不应再有常驻 setInterval`);
    assert.ok(/\.subscribe\(scheduleTick\)/.test(src), `${rel} 应使用 JIZURA_APP.subscribe(scheduleTick)`);
    assert.ok(/if\s*\(!booted\)\s*render\(\)/.test(src), `${rel} 首次 boot 应无条件 render 一次`);
    assert.ok(/panelVisible\(\)/.test(src), `${rel} 后续 tick 应做面板可见性门控`);
    assert.ok(/retryTimer/.test(src), `${rel} 重试应使用单实例 retryTimer 避免叠加`);
  }
});

/* --------------------------------------------------------------------------
 * 3. engineStore.ts VM 行为测试：StrictMode 双调用 / 多订阅者 / 幂等取消
 * ------------------------------------------------------------------------ */
function loadEngineStore(fakeWindow) {
  const src = read('mobile/src/engine/engineStore.ts');
  const out = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    window: fakeWindow,
    queueMicrotask: (fn) => queueMicrotask(fn),
    setTimeout,
    clearTimeout,
    console,
  });
  vm.runInContext(out, ctx, { filename: 'engineStore.ts' });
  return mod.exports;
}

function makeFakeCoreApp() {
  const subs = new Set();
  let subscribeCalls = 0;
  let unsubCalls = 0;
  let snap = { project: { n: 0 }, plan: { v: 1 }, t: 0 };
  const app = {
    subscribe(fn) {
      subscribeCalls++;
      subs.add(fn);
      let off = false;
      return () => {
        if (off) return;
        off = true;
        unsubCalls++;
        subs.delete(fn);
      };
    },
    snapshot() { return snap; },
    __emit(mutator) {
      mutator();
      snap = Object.assign({}, snap, { project: Object.assign({}, snap.project) });
      for (const fn of Array.from(subs)) fn();
    },
    __stats() { return { subscribeCalls, unsubCalls, activeCoreSubs: subs.size }; },
  };
  return app;
}

test('engineStore 行为：StrictMode mount→unmount→mount 与多订阅者不丢监听、不泄漏核心订阅', async () => {
  const coreApp = makeFakeCoreApp();
  const store = loadEngineStore({ JIZURA_APP: coreApp });
  let hitsA = 0, hitsB = 0, hitsC = 0;
  const fnA = () => { hitsA++; };
  const fnB = () => { hitsB++; };
  const fnC = () => { hitsC++; };

  // React StrictMode 首次挂载 + 立即卸载
  const u1 = store.subscribe(fnA);
  assert.equal(coreApp.__stats().subscribeCalls, 1);
  assert.equal(coreApp.__stats().activeCoreSubs, 1);
  u1();
  assert.equal(coreApp.__stats().unsubCalls, 1);
  assert.equal(coreApp.__stats().activeCoreSubs, 0);

  // 第二次挂载：核心重新订阅成功
  const u2 = store.subscribe(fnA);
  assert.equal(coreApp.__stats().subscribeCalls, 2);
  assert.equal(coreApp.__stats().activeCoreSubs, 1);
  coreApp.__emit(() => {});
  assert.equal(hitsA, 1, 'StrictMode 重挂后必须仍能收到核心 emit');

  // 第二个组件订阅不会重复注册核心订阅
  const uB = store.subscribe(fnB);
  assert.equal(coreApp.__stats().subscribeCalls, 2, '已 watching 时第二个订阅者不应重复 app.subscribe');
  coreApp.__emit(() => {});
  assert.equal(hitsA, 2);
  assert.equal(hitsB, 1, '仍在订阅中的 B 应收到核心 emit');
  uB();
  assert.equal(coreApp.__stats().activeCoreSubs, 1, '还有订阅者时不得断开核心订阅');
  coreApp.__emit(() => {});
  assert.equal(hitsB, 1, '退订后 B 不再收到通知');
  assert.equal(hitsA, 3);

  // 重复调用同一个取消函数是幂等 no-op（此时 u2 仍在订阅，核心订阅不应被取消）
  uB();
  assert.equal(coreApp.__stats().unsubCalls, 1, 'uB 重复取消不应触碰共享的核心订阅');
  assert.equal(coreApp.__stats().activeCoreSubs, 1);

  // 全部取消后核心订阅被解除；再次挂载依然正常
  u2();
  assert.equal(coreApp.__stats().unsubCalls, 2, '最后一个订阅者离开后核心订阅被取消');
  assert.equal(coreApp.__stats().activeCoreSubs, 0);
  coreApp.__emit(() => {});
  assert.equal(hitsA, 3, '最后一个订阅者离开后不应再收到回调');
  const uC = store.subscribe(fnC);
  assert.equal(coreApp.__stats().subscribeCalls, 3);
  coreApp.__emit(() => {});
  assert.equal(hitsC, 1);
  uC();
  assert.equal(coreApp.__stats().activeCoreSubs, 0);
  await sleep(10);
});

/* --------------------------------------------------------------------------
 * 4. folia-orig-settings.js MutationObserver 断连与 pagehide 清理（VM）
 * ------------------------------------------------------------------------ */
test('folia-orig-settings.js：MutationObserver 在挂载成功后 disconnect，超时与 pagehide 也断开', () => {
  const src = read('desktop/renderer/folia-orig-settings.js');
  function runCase({ mountInDomInitially, mountViaMutation, triggerTimeout, triggerPageHide }) {
    const intervals = new Map();
    const timeouts = new Map();
    let intervalSeq = 0, timeoutSeq = 0;
    const observers = [];
    const winListeners = new Map();
    const fakeBody = { nodeName: 'BODY' };
    let hostEl = mountInDomInitially ? { appendChild() {}, contains() { return false; } } : null;
    const docListeners = new Map();
    const doc = {
      readyState: 'complete',
      body: fakeBody,
      activeElement: null,
      createElement() {
        const el = {
          style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {} },
          dataset: {}, children: [], hidden: false, parentNode: null, textContent: '', innerHTML: '',
          appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
          addEventListener() {}, setAttribute() {}, removeAttribute() {},
          querySelector() { return null; }, querySelectorAll() { return []; },
        };
        return el;
      },
      querySelector(sel) {
        if (sel === '#foliaPanel .folia-body') return hostEl;
        return null;
      },
      querySelectorAll() { return []; },
      addEventListener(type, fn) { docListeners.set(type, fn); },
      removeEventListener() {},
    };
    class FakeMutationObserver {
      constructor(cb) { this.cb = cb; this.disconnected = false; this.disconnectCount = 0; observers.push(this); }
      observe() {}
      disconnect() { this.disconnected = true; this.disconnectCount++; }
      takeRecords() { return []; }
    }
    const sandbox = {
      document: doc,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      MutationObserver: FakeMutationObserver,
      setInterval: (fn, ms) => { const id = ++intervalSeq; intervals.set(id, { fn, ms }); return id; },
      clearInterval: (id) => intervals.delete(id),
      setTimeout: (fn, ms) => { const id = ++timeoutSeq; timeouts.set(id, { fn, ms }); return id; },
      clearTimeout: (id) => timeouts.delete(id),
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener() {},
      requestAnimationFrame: (fn) => setTimeout(fn, 0),
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      navigator: {},
      console,
    };
    sandbox.globalThis = sandbox;
    sandbox.window = sandbox;
    vm.runInNewContext(src, sandbox, { filename: 'folia-orig-settings.js' });

    assert.equal(intervals.size, 0, '初始化后不得有任何 setInterval 存活');
    if (mountInDomInitially) {
      assert.equal(observers.length, 0, '初始就有宿主时不创建 observer');
      assert.equal(timeouts.size, 0, '初始就有宿主时不留超时定时器');
      return;
    }
    assert.equal(observers.length, 1, '未挂载时应创建 1 个 MutationObserver');
    const obs = observers[0];
    assert.equal(obs.disconnected, false);

    if (mountViaMutation) {
      hostEl = { appendChild(c) { c.parentNode = this; }, contains() { return false; } };
      obs.cb([]);
      assert.equal(obs.disconnected, true, 'observer 回调发现宿主后必须 disconnect');
      assert.equal(obs.disconnectCount, 1, '挂载成功后重复回调不应再重复清理或挂载');
      assert.equal(timeouts.size, 0, '挂载成功后超时定时器应被 clearTimeout');
    } else if (triggerTimeout) {
      const entries = Array.from(timeouts.values());
      const t15 = entries.find((x) => x.ms === 15000);
      assert.ok(t15, '应设置 15000ms 超时兜底');
      t15.fn();
      assert.equal(obs.disconnected, true, '超时后必须 disconnect observer');
      assert.equal(timeouts.size, 0, '超时后所有 mount 定时器清空');
    } else if (triggerPageHide) {
      const handlers = winListeners.get('pagehide') || [];
      for (const h of handlers) h({ persisted: false });
      assert.equal(obs.disconnected, true, 'pagehide 必须 disconnect observer');
      assert.equal(timeouts.size, 0, 'pagehide 必须清空超时定时器');
    }
  }

  runCase({ mountInDomInitially: true });
  runCase({ mountViaMutation: true });
  runCase({ triggerTimeout: true });
  runCase({ triggerPageHide: true });
});

/* --------------------------------------------------------------------------
 * 5. folia-ui.js / zilux2-ui.js 在真实 DOM（jsdom）下的首渲、订阅与隐藏门控
 * ------------------------------------------------------------------------ */
if (jsdomCtor) {
  await asyncTest('folia-ui.js / zilux2-ui.js：首次进入面板初始化渲染、状态切换订阅更新、隐藏时不重绘', async () => {
    for (const spec of [
      {
        file: 'desktop/renderer/folia-ui.js',
        panelId: 'foliaPanel',
        bodySel: '#foliaPanel .folia-body',
        modeKey: 'mode',
        activeMode: 'folia',
        paramKey: 'foliaParams',
        probeKey: '__JZ_FOLIA_PROBE',
        seedWindowJ: () => ({
          FOLIA: {
            ORDER: ['sonnet'],
            PALETTE_ORDER: ['nocturne'],
            PALETTES: { nocturne: { name: '夜曲', bg: '#111', accent: '#888', accent2: '#ccc' } },
            MODES: { sonnet: { name: 'Sonnet', params: {} } },
            defaultParams: () => ({}),
            attach() {},
          },
        }),
      },
      {
        file: 'desktop/renderer/zilux2-ui.js',
        panelId: 'zilux2Panel',
        bodySel: '#zilux2Panel .zilux2-body',
        modeKey: 'mode',
        activeMode: 'zilux2',
        paramKey: 'zilux2Params',
        probeKey: '__JZ_ZILUX2_PROBE',
        seedWindowJ: () => ({
          ZILUX2: {
            ORDER: ['wen-shan'], MODES: { 'wen-shan': { id: 'wen-shan', name: '文闪', params: {} } },
            PALETTE_KEYS: ['nocturne'], palettes: () => ({ nocturne: { name: '夜曲' } }),
            defaultParams: () => ({}),
          },
        }),
      },
    ]) {
      const html = `<!doctype html><html><body>
        <div id="btnOmakaseTop"></div>
        <nav class="tabs"><button data-tab="style">风格</button><button data-tab="out">导出</button></nav>
        <div class="tabpane" data-pane="style"><div class="folia-body" id="foliaBodyStub"></div></div>
        <div class="tabpane" data-pane="out" hidden></div>
      </body></html>`;
      const dom = new jsdomCtor(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'app://jizura/desktop/renderer/index.html' });
      const { window } = dom;
      try {
        window.J = spec.seedWindowJ();
        // jsdom 无原生 canvas：提供最小 2D context stub，避免 paintThumb 在无 canvas 包环境下取到 null
        window.HTMLCanvasElement.prototype.getContext = function () {
          const noop = () => {};
          return new Proxy({ measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }) }, {
            get(target, prop) { return prop in target ? target[prop] : noop; },
            set() { return true; },
          });
        };
        let project = {
          mode: 'native',
          foliaMode: 'sonnet', foliaPalette: 'nocturne', foliaSeed: 123, foliaParams: {},
          zilux2Mode: 'wen-shan', zilux2Palette: 'nocturne', zilux2Seed: 456, zilux2Params: {},
          aspect: '16:9', timing: { lineTimes: {} },
        };
        const subs = new Set();
        let subCalls = 0;
        window.JIZURA_APP = {
          state: { get project() { return project; } },
          subscribe(fn) { subCalls++; subs.add(fn); return () => subs.delete(fn); },
          actions: { replan() {}, setRenderMode(m) { project.mode = m; for (const f of Array.from(subs)) f(); } },
        };
        const stylePane = window.document.querySelector('.tabpane[data-pane="style"]');
        async function countMutations(fn) {
          let count = 0;
          const target = window.document.getElementById(spec.panelId);
          const mo = new window.MutationObserver((records) => { count += records.length; });
          if (target) mo.observe(target, { attributes: true, childList: true, characterData: true, subtree: true });
          fn();
          await sleep(60);
          mo.disconnect();
          return count;
        }

        window.eval(read(spec.file));
        // 双触发模拟 host-ready 与兜底定时器同时命中，验证订阅幂等
        let bootMutations = 0;
        {
          let count = 0;
          const mo = new window.MutationObserver((r) => { count += r.length; });
          mo.observe(window.document.body, { attributes: true, childList: true, characterData: true, subtree: true });
          window.dispatchEvent(new window.CustomEvent('jizura:host-ready'));
          await sleep(260);
          await sleep(120);
          mo.disconnect();
          bootMutations = count;
        }

        assert.ok(window.document.getElementById(spec.panelId), `${spec.file} 应挂载面板 DOM`);
        assert.ok(window[spec.probeKey] && window[spec.probeKey].panel, `${spec.file} 探针应报告面板已就绪`);
        assert.equal(subCalls, 1, `${spec.file} 多次 bootOrRetry 只能订阅一次`);
        assert.ok(bootMutations > 0, `${spec.file} 首次 boot 必须实际写入 DOM（挂载并初始化渲染）`);
        assert.equal(window.document.querySelector(spec.bodySel).hidden, true, 'native 模式下折叠 body 初始隐藏');

        // 切换到激活模式 → subscribe 通知 → 面板 body 展开并渲染卡片
        await countMutations(() => { window.JIZURA_APP.actions.setRenderMode(spec.activeMode); });
        assert.equal(window.document.querySelector(spec.bodySel).hidden, false, '切到对应引擎后 body 必须可见（证明首渲/订阅已生效）');
        const modesBox = window.document.querySelector(spec.file.includes('zilux2') ? '#zilux2Modes' : '#foliaModes');
        assert.ok(modesBox && modesBox.children.length >= 1, '切到对应引擎后模式列表必须渲染出非空卡片（不空白）');

        // 模拟关闭页面后以激活模式重新进入：首次 boot 无需任何 subscribe 事件就直接渲染非空卡片
        {
          const fresh = new jsdomCtor(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'app://jizura/desktop/renderer/index.html' });
          try {
            fresh.window.HTMLCanvasElement.prototype.getContext = window.HTMLCanvasElement.prototype.getContext;
            fresh.window.J = spec.seedWindowJ();
            const activeProj = Object.assign({}, project, { mode: spec.activeMode });
            let freshSubs = 0;
            fresh.window.JIZURA_APP = { state: { project: activeProj }, subscribe() { freshSubs++; return () => {}; }, actions: {} };
            fresh.window.eval(read(spec.file));
            await sleep(300);
            const b = fresh.window.document.querySelector(spec.bodySel);
            const m = fresh.window.document.querySelector(spec.file.includes('zilux2') ? '#zilux2Modes' : '#foliaModes');
            assert.equal(b.hidden, false, '初始已是激活模式时，首渲 body 直接展开');
            assert.ok(m && m.children.length >= 1, '初始已是激活模式时，首次 boot 不等 subscribe 就渲染出卡片');
          } finally {
            fresh.window.close();
          }
        }

        // 面板所在 tabpane 隐藏时不做无意义重绘
        stylePane.hidden = true;
        const hiddenWrites = await countMutations(() => {
          project[spec.paramKey] = { hue: 99 };
          for (const f of Array.from(subs)) f();
        });
        assert.equal(hiddenWrites, 0, '面板所在 tab 隐藏时不应发生 DOM 重绘属性写入');

        // 切回 style tab → document click 事件驱动补一次重绘
        stylePane.hidden = false;
        const backWrites = await countMutations(() => {
          window.document.querySelector('.tabs button[data-tab="style"]').click();
        });
        assert.ok(backWrites > 0, '切回可见 tab 时必须通过 click 事件补偿重绘一次');
      } finally {
        dom.window.close();
      }
    }
  });
} else {
  console.log('  skip  未安装 jsdom，跳过 folia-ui / zilux2-ui DOM 集成子项');
}

try {
  if (failures.length) {
    console.error(`\nPolling cleanup tests failed (${passed} passed, ${failures.length} failed)`);
    process.exitCode = 1;
  } else {
    console.log(`\nAll ${passed} polling cleanup tests passed.`);
  }
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
