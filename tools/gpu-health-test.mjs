#!/usr/bin/env node
/**
 * tools/gpu-health-test.mjs — desktop/gpu-health.cjs 单元测试（纯 Node，无 Electron 依赖）
 * 用法：node tools/gpu-health-test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const {
  WINDOW_MS,
  loadHealth,
  saveHealth,
  recordGpuCrash,
  shouldUseSoftwareGpu,
} = require(path.resolve(__dirname, '..', 'desktop', 'gpu-health.cjs'));

const MONTH_MS = 30 * 24 * 3600 * 1000;
let passed = 0;
const tmpDirs = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    console.error('  FAIL ' + name);
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

function makeTmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-gpu-health-'));
  tmpDirs.push(dir);
  return dir;
}

const T0 = 1_700_000_000_000;

test('WINDOW_MS 常量等于 24 小时', () => {
  assert.equal(WINDOW_MS, 24 * 3600 * 1000);
});

test('首次崩溃 count=1，不触发软件渲染降级', () => {
  const r1 = recordGpuCrash({ count: 0, lastAt: 0, reason: '' }, T0, 'first crash');
  assert.deepEqual(r1, { count: 1, lastAt: T0, reason: 'first crash' });
  assert.equal(shouldUseSoftwareGpu(r1, T0, {}), false);
  assert.equal(shouldUseSoftwareGpu(r1, T0 + WINDOW_MS, {}), false);
});

test('24h 内第二次崩溃 count=2，触发软件渲染降级；恰在 24h 边界仍降级、超出即失效', () => {
  const r1 = recordGpuCrash(null, T0, 'c1');
  const r2 = recordGpuCrash(r1, T0 + 60_000, 'c2');
  assert.equal(r2.count, 2);
  assert.equal(r2.lastAt, T0 + 60_000);
  assert.equal(r2.reason, 'c2');
  assert.equal(shouldUseSoftwareGpu(r2, T0 + 60_000, {}), true);
  assert.equal(shouldUseSoftwareGpu(r2, T0 + 60_000 + WINDOW_MS, {}), true);
  assert.equal(shouldUseSoftwareGpu(r2, T0 + 60_000 + WINDOW_MS + 1, {}), false);
});

test('两次崩溃间隔 > 24h 重置 count=1 且不降级', () => {
  const r1 = recordGpuCrash({ count: 5, lastAt: T0, reason: 'old' }, T0 + WINDOW_MS + 1, 'new window');
  assert.equal(r1.count, 1);
  assert.equal(r1.lastAt, T0 + WINDOW_MS + 1);
  assert.equal(shouldUseSoftwareGpu(r1, r1.lastAt, {}), false);
});

test('超过 30 天的陈旧记录（即使 lastAt 边界异常）不触发降级且崩溃重新计 1', () => {
  const stale = { count: 9, lastAt: T0, reason: 'ancient' };
  const now = T0 + MONTH_MS + 1000;
  assert.equal(shouldUseSoftwareGpu(stale, now, {}), false);
  assert.equal(recordGpuCrash(stale, now, 'after 30d').count, 1);
  // 30 天内但超出 24h 的记录同样不降级
  const tenDays = { count: 4, lastAt: T0, reason: '10d ago' };
  assert.equal(shouldUseSoftwareGpu(tenDays, T0 + 10 * 24 * 3600 * 1000, {}), false);
});

test('显式 opts.forceSoft === true 始终降级（含空记录 / 0 崩溃）', () => {
  assert.equal(shouldUseSoftwareGpu({ count: 0, lastAt: 0, reason: '' }, T0, { forceSoft: true }), true);
  assert.equal(shouldUseSoftwareGpu(null, T0, { forceSoft: true }), true);
  assert.equal(shouldUseSoftwareGpu({ count: 1, lastAt: T0 }, T0, { forceSoft: false }), false);
  assert.equal(shouldUseSoftwareGpu({ count: 3, lastAt: T0 }, T0, undefined), true);
});

test('reason 截断到 200 字符，缺省 reason 归一为空字符串', () => {
  const longReason = 'x'.repeat(500);
  const r = recordGpuCrash({}, T0, longReason);
  assert.equal(r.reason.length, 200);
  assert.equal(recordGpuCrash({}, T0, undefined).reason, '');
  assert.equal(recordGpuCrash({}, T0, null).reason, '');
  assert.equal(recordGpuCrash({}, T0, '').reason, '');
});

test('saveHealth / loadHealth 写入与读取往返一致（原子写入无残留 .tmp）', () => {
  const dir = makeTmpDir();
  const file = path.join(dir, 'nested', 'gpu-health.json');
  const rec = recordGpuCrash({ count: 1, lastAt: T0 - 1000, reason: 'a' }, T0, 'type=GPU reason=crashed exit=3221225477');
  saveHealth(file, rec);
  assert.deepEqual(loadHealth(file), rec);
  assert.equal(fs.existsSync(file + '.tmp'), false);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(raw.includes('\n  "count"'), '应写入格式化 JSON');
  assert.deepEqual(JSON.parse(raw), rec);

  // 覆盖写第二次同样原子替换
  const rec2 = { count: 4, lastAt: T0 + 5000, reason: 'second' };
  saveHealth(file, rec2);
  assert.deepEqual(loadHealth(file), rec2);
  assert.equal(fs.existsSync(file + '.tmp'), false);
});

test('loadHealth 对缺失文件、损坏 JSON、非对象 JSON 返回空记录', () => {
  const dir = makeTmpDir();
  const missing = path.join(dir, 'does-not-exist.json');
  assert.deepEqual(loadHealth(missing), { count: 0, lastAt: 0, reason: '' });

  const corrupt = path.join(dir, 'gpu-health.json');
  fs.writeFileSync(corrupt, '{ "count": 2, "lastAt": ', 'utf8');
  assert.deepEqual(loadHealth(corrupt), { count: 0, lastAt: 0, reason: '' });
  assert.equal(shouldUseSoftwareGpu(loadHealth(corrupt), T0, {}), false);

  fs.writeFileSync(corrupt, 'null', 'utf8');
  assert.deepEqual(loadHealth(corrupt), { count: 0, lastAt: 0, reason: '' });

  fs.writeFileSync(corrupt, '[1,2,3]', 'utf8');
  assert.deepEqual(loadHealth(corrupt), { count: 0, lastAt: 0, reason: '' });

  fs.writeFileSync(corrupt, '{"count":"2","lastAt":"1700000000000","reason":null}', 'utf8');
  assert.deepEqual(loadHealth(corrupt), { count: 2, lastAt: T0, reason: '' });
});

test('loadHealth 兼容读取旧版文本 soft-gpu.flag 内容存入 reason', () => {
  const dir = makeTmpDir();
  const flag = path.join(dir, 'soft-gpu.flag');
  fs.writeFileSync(flag, 'type=GPU reason=crashed exit=3221225477\n2026-10-01T12:00:00.000Z\n', 'utf8');
  const r = loadHealth(flag);
  assert.equal(r.count, 0);
  assert.equal(r.lastAt, 0);
  assert.ok(r.reason.includes('type=GPU reason=crashed'));
  assert.equal(shouldUseSoftwareGpu(r, Date.now(), {}), false);
});

test('DEDUP_MS 去重：1s 内 child-process-gone 与 gpu-process-crashed 双派发只计 1 次，超过 1s 计第 2 次', () => {
  const r1 = recordGpuCrash(null, T0, 'child-process-gone');
  const r1Dup = recordGpuCrash(r1, T0 + 120, 'gpu-process-crashed');
  assert.equal(r1Dup.count, 1, '同一次崩溃在 1s 内重复派发不得累加');
  assert.equal(r1Dup.lastAt, T0);
  const r2 = recordGpuCrash(r1Dup, T0 + 1500, 'second real crash');
  assert.equal(r2.count, 2);
  assert.equal(r2.reason, 'second real crash');
});

test('时钟回拨（nowMs < lastAt）开启新窗口重新计 1，不继承异常未来时间戳计数', () => {
  const bad = { count: 7, lastAt: T0 + 60_000_000, reason: 'clock skew' };
  const fixed = recordGpuCrash(bad, T0, 'after clock fix');
  assert.equal(fixed.count, 1);
  assert.equal(fixed.lastAt, T0);
  assert.equal(shouldUseSoftwareGpu(fixed, T0, {}), false);
});

/* --------------------------------------------------------------------------
 * 主进程 desktop/main.js GPU 段 VM 仿真：使用真实临时 userData + 真实 gpu-health.cjs
 * ------------------------------------------------------------------------ */
const MAIN_JS = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'main.js'), 'utf8');
const GPU_SLICE_START = MAIN_JS.indexOf('function argValue(name) {');
const GPU_SLICE_END = MAIN_JS.indexOf('let appProtocol;');
assert.ok(GPU_SLICE_START > 0 && GPU_SLICE_END > GPU_SLICE_START, '应能从 desktop/main.js 提取 GPU 逻辑代码段');
const GPU_MAIN_SLICE = MAIN_JS.slice(GPU_SLICE_START, GPU_SLICE_END);

function bootMainGpuSlice(opts = {}) {
  const dir = makeTmpDir();
  if (opts.preseed) opts.preseed(dir);
  let fakeNow = opts.now || Date.now();
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [fakeNow])); }
    static now() { return fakeNow; }
  }
  const handlers = new Map();
  const switches = [];
  const relaunchCalls = [];
  const exitCalls = [];
  let disableHwCalled = 0;
  const electronApp = {
    getPath(name) { if (name === 'userData') return dir; return dir; },
    setPath(name, p) { if (name === 'userData') dirOverride = p; },
    disableHardwareAcceleration() { disableHwCalled++; },
    commandLine: { appendSwitch(name, val) { switches.push(val === undefined ? name : `${name}=${val}`); } },
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    relaunch(o) { relaunchCalls.push(o || {}); },
    exit(code) { exitCalls.push(code); },
  };
  let dirOverride = dir;
  electronApp.setPath = (name, p) => { if (name === 'userData') electronApp.__tempUserData = p; };
  electronApp.getPath = (name) => (name === 'userData' ? (electronApp.__tempUserData || dir) : dir);
  // 阻止 SMOKE 临时 userData 落到真实 os.tmpdir 后未清理：用本测试 dir 下的子目录替代
  electronApp.setPath = (name, p) => {
    if (name === 'userData') electronApp.__tempUserData = path.join(dir, 'smoke-userdata');
  };

  const argv = opts.argv || [];
  const env = { ...(opts.env || {}) };
  const ctx = vm.createContext({
    app: electronApp,
    process: { argv, env, pid: process.pid, platform: process.platform },
    fs,
    path,
    os: { tmpdir: () => dir },
    crypto: { createHash: () => ({ update: () => ({ digest: () => '' }) }) },
    console: { log() {}, warn() {}, error() {} },
    Date: FakeDate,
    ROOT: path.resolve(__dirname, '..'),
    require(spec) {
      if (spec === './gpu-health.cjs') return require(path.resolve(__dirname, '..', 'desktop', 'gpu-health.cjs'));
      return createRequire(path.join(ROOT_MAIN, 'desktop', 'main.js'))(spec);
    },
    __dirname: path.join(ROOT_MAIN, 'desktop'),
  });
  vm.runInContext(GPU_MAIN_SLICE + '\n;globalThis.__gpuExports = { SOFT_GPU, FORCE_SOFT, STARTED_AT, GPU_HEALTH_FILE, SOFT_FLAG };', ctx);
  return {
    dir,
    SOFT_GPU: ctx.__gpuExports.SOFT_GPU,
    FORCE_SOFT: ctx.__gpuExports.FORCE_SOFT,
    healthFile: ctx.__gpuExports.GPU_HEALTH_FILE,
    softFlag: ctx.__gpuExports.SOFT_FLAG,
    switches,
    relaunchCalls,
    exitCalls,
    disableHwCalled: () => disableHwCalled,
    emit(event, ...args) { for (const fn of handlers.get(event) || []) fn({}, ...args); },
    advance(ms) { fakeNow += ms; },
  };
}
const ROOT_MAIN = path.resolve(__dirname, '..');

test('静态断言：SOFT_GPU 不再附加 --no-sandbox，--reset-gpu 在读取记录前清理新旧 flag', () => {
  const softBlockStart = MAIN_JS.indexOf('if (SOFT_GPU) {');
  const softBlockEnd = MAIN_JS.indexOf('const STARTED_AT');
  const softBlock = MAIN_JS.slice(softBlockStart, softBlockEnd);
  assert.ok(softBlock.includes("disableHardwareAcceleration()"), 'SOFT_GPU 应禁用硬件加速');
  assert.ok(!softBlock.includes('no-sandbox'), '软渲染不得附带全局 --no-sandbox（会削弱渲染进程沙箱）');
  assert.ok(MAIN_JS.indexOf("if (process.argv.includes('--reset-gpu')) clearGpuHealthFiles();") < MAIN_JS.indexOf('let healthRecord = loadGpuHealthRecord()'));
  assert.ok(MAIN_JS.includes("'child-process-gone'") && MAIN_JS.includes("'gpu-process-crashed'"), '两个 GPU 崩溃事件监听均保留');
});

test('主进程接入：第 1 次崩溃只落盘不重开，1s 内双事件只计 1 次，第 2 次触发防循环重启并在下次启动软渲染', () => {
  const b1 = bootMainGpuSlice({ now: 1_800_000_000_000, argv: ['main.js', '--user-data-dir=x'] });
  assert.equal(b1.SOFT_GPU, false);
  assert.equal(b1.disableHwCalled(), 0);

  // 第 1 次崩溃（child-process-gone 与旧事件名同时到，间隔 50ms）
  b1.emit('child-process-gone', { type: 'GPU', reason: 'crashed', exitCode: 3221225477 });
  b1.advance(50);
  b1.emit('gpu-process-crashed');
  assert.equal(fs.existsSync(b1.softFlag), false, '新逻辑不再写旧 soft-gpu.flag');
  let saved = JSON.parse(fs.readFileSync(b1.healthFile, 'utf8'));
  assert.equal(saved.count, 1, '双事件去重后第 1 次崩溃 count 必须为 1');
  assert.equal(b1.relaunchCalls.length, 0, '第 1 次崩溃绝不自动重启');
  assert.equal(b1.exitCalls.length, 0);
  assert.equal(shouldUseSoftwareGpu(saved, b1.now || 1_800_000_000_100, {}), false);

  // 非 GPU 子进程退出忽略；clean-exit 忽略
  b1.emit('child-process-gone', { type: 'Renderer', reason: 'crashed', exitCode: 1 });
  b1.advance(2000);
  b1.emit('child-process-gone', { type: 'GPU', reason: 'clean-exit', exitCode: 0 });
  saved = JSON.parse(fs.readFileSync(b1.healthFile, 'utf8'));
  assert.equal(saved.count, 1);

  // 第 2 次真实崩溃（距上次 2s，启动后 2.05s < 30s）→ 触发一次重启
  b1.emit('child-process-gone', { type: 'GPU', reason: 'crashed', exitCode: 3221225477 });
  saved = JSON.parse(fs.readFileSync(b1.healthFile, 'utf8'));
  assert.equal(saved.count, 2);
  assert.equal(b1.relaunchCalls.length, 1);
  const relaunchArgs = b1.relaunchCalls[0].args;
  assert.ok(relaunchArgs.includes('--gpu-crash-relaunch'), '重启参数带 --gpu-crash-relaunch 防循环标记');
  assert.ok(!relaunchArgs.includes('--soft-gpu'), '重启不硬塞 --soft-gpu，由落盘记录自然判定');
  assert.deepEqual(b1.exitCalls, [0]);

  // 模拟重启后的新进程：沿用同一 userData 目录中的 gpu-health.json 与 --gpu-crash-relaunch 参数
  const b2 = bootMainGpuSlice({
    now: 1_800_000_003_000,
    argv: relaunchArgs,
    preseed(dir) { fs.writeFileSync(path.join(dir, 'gpu-health.json'), JSON.stringify(saved)); },
  });
  assert.equal(b2.SOFT_GPU, true, '24h 内 2 次崩溃后下次启动自动进入软件渲染');
  assert.equal(b2.disableHwCalled(), 1);
  assert.ok(b2.switches.includes('disable-gpu') && b2.switches.includes('disable-gpu-compositing'));
  assert.ok(!b2.switches.includes('no-sandbox'), '软渲染不得禁用沙箱');
  assert.equal(b2.relaunchCalls.length, 0, '已进入软渲染的进程不再挂崩溃重启监听，绝不循环重启');
});

test('主进程接入：单次偶发崩溃运行中不重启；下一次启动（24h 内）仍保持硬件加速', () => {
  const b = bootMainGpuSlice({
    now: 1_800_100_000_000,
    preseed(dir) {
      fs.writeFileSync(path.join(dir, 'gpu-health.json'), JSON.stringify({ count: 1, lastAt: 1_800_099_900_000, reason: 'prev' }));
    },
  });
  assert.equal(b.SOFT_GPU, false);
  // 本次运行首次崩溃发生在启动 40s 后（>=30s 启动窗口）→ 只记数不立即重启
  b.advance(40_000);
  b.emit('child-process-gone', { type: 'GPU', reason: 'crashed', exitCode: 123 });
  const saved = JSON.parse(fs.readFileSync(b.healthFile, 'utf8'));
  assert.equal(saved.count, 2, '累计已达 2 次，落盘 count=2');
  assert.equal(b.relaunchCalls.length, 0, '超出 30s 启动窗口不立即重启打断用户工作');
});

test('旧版 soft-gpu.flag 平滑迁移：新鲜文件记 1 次、超 24h 记 0 次，迁移后删除旧 flag', () => {
  const now = Date.now();
  const fresh = bootMainGpuSlice({
    now,
    preseed(dir) { fs.writeFileSync(path.join(dir, 'soft-gpu.flag'), 'type=GPU reason=crashed\n', 'utf8'); },
  });
  assert.equal(fresh.SOFT_GPU, false, '迁移旧 flag 后本次仍给一次硬件加速机会');
  assert.equal(fs.existsSync(fresh.softFlag), false, '迁移成功后旧 soft-gpu.flag 已删除');
  const rec = JSON.parse(fs.readFileSync(fresh.healthFile, 'utf8'));
  assert.equal(rec.count, 1);
  assert.ok(rec.reason.includes('legacy soft-gpu.flag'));

  const stale = bootMainGpuSlice({
    now,
    preseed(dir) {
      const f = path.join(dir, 'soft-gpu.flag');
      fs.writeFileSync(f, 'old crash\n', 'utf8');
      const past = new Date(now - 3 * 24 * 3600 * 1000);
      fs.utimesSync(f, past, past);
    },
  });
  assert.equal(stale.SOFT_GPU, false);
  assert.equal(fs.existsSync(stale.softFlag), false);
  const staleRec = JSON.parse(fs.readFileSync(stale.healthFile, 'utf8'));
  assert.equal(staleRec.count, 0, '超 24h 的旧 flag 迁移为 count=0');
  assert.equal(shouldUseSoftwareGpu(staleRec, now, {}), false);
});

test('--reset-gpu / 菜单重置同时清除 gpu-health.json、.tmp 与旧 soft-gpu.flag；--soft-gpu 与 JIZURA_SOFT_GPU=1 强制软渲染', () => {
  const seedFiles = (dir) => {
    fs.writeFileSync(path.join(dir, 'gpu-health.json'), JSON.stringify({ count: 5, lastAt: Date.now(), reason: 'c' }));
    fs.writeFileSync(path.join(dir, 'gpu-health.json.tmp'), '{}');
    fs.writeFileSync(path.join(dir, 'soft-gpu.flag'), 'legacy');
  };
  const resetBoot = bootMainGpuSlice({ argv: ['main.js', '--reset-gpu'], preseed: seedFiles });
  assert.equal(resetBoot.SOFT_GPU, false);
  assert.equal(fs.existsSync(path.join(resetBoot.dir, 'gpu-health.json')), false, '--reset-gpu 清除 gpu-health.json');
  assert.equal(fs.existsSync(path.join(resetBoot.dir, 'gpu-health.json.tmp')), false);
  assert.equal(fs.existsSync(path.join(resetBoot.dir, 'soft-gpu.flag')), false, '--reset-gpu 同时清除旧 soft-gpu.flag');

  const cliSoft = bootMainGpuSlice({ argv: ['main.js', '--soft-gpu'] });
  assert.equal(cliSoft.SOFT_GPU, true);
  assert.equal(cliSoft.disableHwCalled(), 1);
  assert.ok(!cliSoft.switches.includes('no-sandbox'));

  const envSoft = bootMainGpuSlice({ env: { JIZURA_SOFT_GPU: '1' } });
  assert.equal(envSoft.SOFT_GPU, true);
  assert.equal(envSoft.disableHwCalled(), 1);

  // 过期 24h 窗口的记录不触发降级，窗口外再次发生崩溃时重置为 1
  const expired = bootMainGpuSlice({
    now: 1_800_000_200_000,
    preseed(dir) {
      fs.writeFileSync(path.join(dir, 'gpu-health.json'), JSON.stringify({ count: 3, lastAt: 1_800_000_200_000 - 25 * 3600 * 1000, reason: 'old' }));
    },
  });
  assert.equal(expired.SOFT_GPU, false);
  expired.emit('child-process-gone', { type: 'GPU', reason: 'crashed', exitCode: 1 });
  const afterWindowCrash = JSON.parse(fs.readFileSync(expired.healthFile, 'utf8'));
  assert.equal(afterWindowCrash.count, 1, '窗口外新崩溃应重新计 1 而不是累加到 4');
  assert.equal(expired.relaunchCalls.length, 0);
});

test('菜单「重置显卡加速设置」：清理三种 flag、测试模式不重启、send 函数引用顺序正常', () => {
  const menuPath = path.resolve(__dirname, '..', 'desktop', 'menu.js');
  const dir = makeTmpDir();
  const sent = [];
  const relaunches = [];
  const exits = [];
  const win = {
    isDestroyed: () => false,
    webContents: { send: (...args) => sent.push(args) },
  };
  const electronMock = {
    Menu: {
      buildFromTemplate: (t) => t,
      setApplicationMenu() {},
    },
    app: {
      getPath: (k) => (k === 'userData' ? dir : dir),
      getVersion: () => '0.0.0-test',
      relaunch: (o) => relaunches.push(o),
      exit: (c) => exits.push(c),
    },
    shell: { openExternal() {} },
    BrowserWindow: { getFocusedWindow: () => win },
  };
  const sandbox = {
    require(spec) {
      if (spec === 'electron') return electronMock;
      if (spec === './recent') return { list: () => [], add() {} };
      return createRequire(menuPath)(spec);
    },
    process: { argv: ['electron', 'main.js', '--soft-gpu', '--gpu-crash-relaunch'], env: { JIZURA_NO_GPU_RELAUNCH: '1' } },
    console,
    __dirname: path.dirname(menuPath),
  };
  const code = fs.readFileSync(menuPath, 'utf8') + '\n;module.exports = { build, apply, send };';
  sandbox.module = { exports: {} };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(code, sandbox, { filename: 'menu.js' });
  const menuMod = sandbox.module.exports;

  // 1) 测试模式点击重置：清三个文件、发 toast、不 relaunch
  fs.writeFileSync(path.join(dir, 'gpu-health.json'), '{"count":3}');
  fs.writeFileSync(path.join(dir, 'gpu-health.json.tmp'), '{}');
  fs.writeFileSync(path.join(dir, 'soft-gpu.flag'), 'legacy');
  const tpl = menuMod.build(win);
  const helpMenu = tpl.find((m) => m.label === '帮助');
  const resetItem = helpMenu.submenu.find((m) => typeof m.label === 'string' && m.label.includes('重置显卡加速设置'));
  assert.ok(resetItem && typeof resetItem.click === 'function', '帮助菜单必须包含「重置显卡加速设置」项');
  resetItem.click();
  assert.equal(fs.existsSync(path.join(dir, 'gpu-health.json')), false);
  assert.equal(fs.existsSync(path.join(dir, 'gpu-health.json.tmp')), false);
  assert.equal(fs.existsSync(path.join(dir, 'soft-gpu.flag')), false);
  assert.equal(relaunches.length, 0, '测试模式不自动重启');
  assert.ok(sent.some((s) => s[0] === 'jz:command' && s[1] === 'toast' && String(s[2]).includes('已清除显卡降级记录')), '点击后应通过 send(win, ...) 发送 toast');

  // 2) 验证原有 send 引用与菜单项派发顺序未破坏
  sent.length = 0;
  const termsItem = helpMenu.submenu.find((m) => m.label === '使用说明');
  termsItem.click();
  assert.deepEqual(sent[0], ['jz:command', 'terms', undefined]);
  menuMod.send(null, 'custom-cmd', 42);
  assert.deepEqual(sent[1], ['jz:command', 'custom-cmd', 42], 'send(win=null) 回退到 BrowserWindow.getFocusedWindow 可用');

  // 3) 正常模式点击：清除参数中的 --soft-gpu / --gpu-crash-relaunch 后 relaunch + exit(0)
  sandbox.process.env = {};
  fs.writeFileSync(path.join(dir, 'gpu-health.json'), '{"count":2}');
  resetItem.click();
  assert.equal(relaunches.length, 1);
  const args = relaunches[0].args;
  assert.ok(!args.includes('--soft-gpu') && !args.includes('--gpu-crash-relaunch') && !args.includes('--reset-gpu'));
  assert.deepEqual(exits, [0]);
  assert.equal(fs.existsSync(path.join(dir, 'gpu-health.json')), false);
});

process.on('exit', () => {
  for (const dir of tmpDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
  }
});

if (process.exitCode) {
  console.error(`\nGPU health tests failed (passed=${passed})`);
} else {
  console.log(`\nAll ${passed} GPU health tests passed.`);
}
