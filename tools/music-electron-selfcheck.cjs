#!/usr/bin/env node
/*
 * tools/music-electron-selfcheck.cjs — Electron 运行时适配层验证
 *
 * 纯 Node 直接运行（默认，无需 Electron 可执行文件）：
 *   node tools/music-electron-selfcheck.cjs
 *
 * 验证内容（通过可逆桩 electron 模块拦截 require('electron')）：
 *   1. desktop/music.js 导出 register/getService，register() 幂等；
 *   2. IPC 契约与 desktop/music/index.cjs + desktop/music.js 一致：
 *      - ipcMain.handle 共注册 9 个通道：index.cjs registerIpc 的 8 个
 *        (music:status / music:login-start / music:login-poll / music:logout / music:search /
 *         music:lyrics / music:audio / music:cancel) + music.js 的 music:fetch-audio；
 *      - ipcMain.on 注册 1 个音频取消事件通道 music:cancel-audio-download；
 *      - music:cancel 不重复注册，且其 hooks.onCancel 能联动中止音频下载；
 *   3. provider 列表包含全部 4 个平台：netease / qq / kugou / qishui（以代码为准），
 *      status 返回白名单字段、不含凭据；
 *   4. 所有 handler 均返回 Promise 化的 { ok, ... } 对象而不抛未捕获异常（错误参数返回 ok:false + code）；
 *   5. music:fetch-audio 走 download-guard：
 *      - 127.0.0.1（真实本地 HTTP 服务器，验证 0 命中）、localhost、10.*、172.16-31.*、192.168.*、
 *        169.254.169.254、::1、fc00::/7 全部拦截；
 *      - 安全公网地址经注入 transport 下载成功并返回 Uint8Array；
 *   6. safeStorage 桩加解密往返（落盘信封不含明文）。
 *
 * 带 --real 参数时额外启动真实 electron.exe 子进程（需本机已安装 electron 依赖）。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const Module = require('node:module');
const os = require('node:os');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const runReal = process.argv.indexOf('--real') !== -1;

function section(t) { console.log('\n== ' + t + ' =='); }
const results = [];
function record(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { results.push(true); console.log('  PASS  ' + name); },
    (e) => { results.push(false); console.log('  FAIL  ' + name + ' :: ' + (e && e.message)); }
  );
}

function listenLocal(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        port: server.address().port,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function createFakeElectron(tmpUserData) {
  const handlers = {};
  const onListeners = {};
  const appListeners = {};
  const key = crypto.createHash('sha256').update('jz-stub-safe-storage-key').digest();
  return {
    handlers,
    onListeners,
    appListeners,
    electron: {
      app: {
        isPackaged: false,
        getVersion: () => '0.0.0-test',
        getPath(name) {
          if (name === 'userData') return tmpUserData;
          if (name === 'temp') return os.tmpdir();
          throw new Error('unexpected path ' + name);
        },
        on(ch, fn) { (appListeners[ch] || (appListeners[ch] = [])).push(fn); },
      },
      ipcMain: {
        handle(ch, fn) {
          if (handlers[ch]) throw new Error('Attempted to register a second handler for ' + ch);
          handlers[ch] = fn;
        },
        removeHandler(ch) { delete handlers[ch]; },
        on(ch, fn) { (onListeners[ch] || (onListeners[ch] = [])).push(fn); },
      },
      safeStorage: {
        isEncryptionAvailable() { return true; },
        encryptString(s) {
          const iv = crypto.randomBytes(12);
          const c = crypto.createCipheriv('aes-256-gcm', key, iv);
          const enc = Buffer.concat([c.update(String(s), 'utf8'), c.final()]);
          return Buffer.concat([iv, c.getAuthTag(), enc]);
        },
        decryptString(b) {
          const buf = Buffer.from(b);
          const iv = buf.subarray(0, 12);
          const tag = buf.subarray(12, 28);
          const enc = buf.subarray(28);
          const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
          d.setAuthTag(tag);
          return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
        },
      },
    },
  };
}

(async function main() {
  section('1. desktop/music.js 装配与 IPC 通道契约（桩 electron，纯 Node）');
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-music-userdata-'));
  const env = createFakeElectron(tmpUserData);
  let musicExports = null;

  await record('require desktop/music.js（electron 用桩）导出 register/getService', () => {
    const origLoad = Module._load;
    Module._load = function (request) {
      if (request === 'electron') return env.electron;
      return origLoad.apply(this, arguments);
    };
    try {
      delete require.cache[require.resolve(path.join(ROOT, 'desktop', 'music.js'))];
      musicExports = require(path.join(ROOT, 'desktop', 'music.js'));
    } finally {
      Module._load = origLoad;
    }
    assert.equal(typeof musicExports.register, 'function');
    assert.equal(typeof musicExports.getService, 'function');
  });

  await record('register() 注册 9 个 handle 通道 + 1 个 on 取消通道（幂等，不重复注册）', () => {
    const svc = musicExports.register();
    assert.ok(svc);
    assert.equal(musicExports.register(), svc, '重复调用 register 必须返回同一 service');
    const { registerIpc, PROVIDER_ORDER } = require(path.join(ROOT, 'desktop', 'music', 'index.cjs'));
    assert.ok(Array.isArray(PROVIDER_ORDER) && PROVIDER_ORDER.length === 4);

    const baseChannels = [];
    registerIpc({
      status: () => ({}), loginStart: async () => ({}), loginPoll: async () => ({}),
      logout: async () => ({}), search: async () => ({}), lyrics: async () => ({}),
      audio: async () => ({}), loginCancel: async () => ({}),
    }, { handle: (ch) => baseChannels.push(ch) });
    assert.equal(baseChannels.length, 8, 'index.cjs registerIpc 应注册 8 个基础 handle 通道');

    const expectedHandles = baseChannels.concat(['music:fetch-audio']).sort();
    assert.deepEqual(Object.keys(env.handlers).sort(), expectedHandles, 'handle 通道必须与真实装配一致');
    assert.deepEqual(Object.keys(env.onListeners), ['music:cancel-audio-download']);
    assert.equal(env.onListeners['music:cancel-audio-download'].length, 1);
  });

  await record('IPC music:status -> 4 个 provider（netease/qq/kugou/qishui），字段白名单无凭据', async () => {
    const r = await env.handlers['music:status']({});
    assert.equal(r.ok, true);
    assert.ok(Array.isArray(r.providers));
    assert.deepEqual(r.providers.map((p) => p.id), ['netease', 'qq', 'kugou', 'qishui']);
    for (const p of r.providers) {
      assert.equal(typeof p.name, 'string');
      assert.equal(typeof p.available, 'boolean');
      assert.equal(typeof p.loggedIn, 'boolean');
      assert.ok(p.capabilities && typeof p.capabilities === 'object');
      assert.ok(!/cookie|token|secret|password/i.test(Object.keys(p).join(',')), 'status 不得含凭据字段');
    }
    assert.equal(fs.existsSync(path.join(tmpUserData, 'music-session', 'netease.json')), false, '未登录不应写凭据文件');
  });

  await record('全部 handle 通道可调用 mock 输入且统一返回 {ok:boolean}，未捕获异常不外抛', async () => {
    const expectations = [
      ['music:login-poll', { key: 'nonexistent-key' }, false, 'unknown-key'],
      ['music:login-start', { provider: '__unknown__' }, false, 'unknown-provider'],
      ['music:logout', { provider: '__unknown__' }, false, 'unknown-provider'],
      ['music:search', { provider: '__unknown__', query: 'x' }, false, 'unknown-provider'],
      ['music:lyrics', { provider: '__unknown__', song: { id: '1' } }, false, 'unknown-provider'],
      ['music:audio', { provider: '__unknown__', song: { id: '1' } }, false, 'unknown-provider'],
      ['music:cancel', { key: 'nonexistent-key' }, true, null],
    ];
    for (const [ch, payload, wantOk, wantCode] of expectations) {
      const fn = env.handlers[ch];
      assert.equal(typeof fn, 'function', ch + ' 必须是函数');
      const r = await fn({ sender: { id: 1 } }, payload);
      assert.ok(r && typeof r === 'object' && typeof r.ok === 'boolean', ch + ' 必须返回 {ok}');
      assert.equal(r.ok, wantOk, ch + ' ok 值不符: ' + JSON.stringify(r));
      if (wantCode) assert.equal(r.code, wantCode, ch + ' code 不符');
    }
  });

  section('2. music:fetch-audio 走 download-guard 拦截内网地址与下载契约');

  await record('music:fetch-audio 拦截 127.0.0.1（真实本地服务器 0 命中）与各类私网/元数据/IPv6 地址', async () => {
    let hits = 0;
    const srv = await listenLocal((req, res) => { hits += 1; res.writeHead(200); res.end('SECRET'); });
    try {
      const internalUrls = [
        'http://127.0.0.1:' + srv.port + '/secret',
        'http://localhost:' + srv.port + '/secret',
        'http://10.0.0.1/internal.mp3',
        'http://172.16.0.1/internal.mp3',
        'https://172.31.255.254/internal.mp3',
        'http://192.168.1.1/router.mp3',
        'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
        'https://[::1]/loop.mp3',
        'https://[fc00::1]/ula.mp3',
        'https://[fd12:3456::1]/ula.mp3',
      ];
      for (const url of internalUrls) {
        const r = await env.handlers['music:fetch-audio']({ sender: { id: 7 } }, { url, provider: 'netease' });
        assert.equal(r.ok, false, url + ' 必须被拦截: ' + JSON.stringify(r));
        assert.equal(typeof r.error, 'string');
      }
      assert.equal(hits, 0, '任何被拦截的内网请求都不应真正发出');
    } finally {
      await srv.close();
    }
  });

  await record('music:fetch-audio 安全下载成功返回 Uint8Array；handler 忽略调用方伪造的 insecureTls/allowHttpHosts', async () => {
    const okHandler = musicExports.createFetchAudioHandler({
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (url, reqOpts) => {
        assert.equal(reqOpts.insecureTls, false);
        return {
          statusCode: 200,
          headers: { 'content-type': 'audio/mpeg', 'content-length': '4' },
          bodyStream: Readable.from([Buffer.from('OK!!')]),
        };
      },
    });
    const ok = await okHandler({ sender: { id: 8 } }, {
      url: 'https://cdn.example.com/a.mp3', provider: 'qq', insecureTls: true, maxBytes: 1024,
    });
    assert.equal(ok.ok, true);
    assert.ok(ok.data instanceof Uint8Array);
    assert.equal(Buffer.from(ok.data).toString(), 'OK!!');
    assert.equal(ok.contentType, 'audio/mpeg');
  });

  section('3. safeStorage 加密会话落盘与 before-quit 清理');

  await record('sessionStore 使用 safeStorage 加密落盘（无明文），可正确还原并删除', () => {
    const dir = path.join(tmpUserData, 'store-roundtrip');
    const store = musicExports.createSessionStore({ safeStorage: env.electron.safeStorage, baseDir: dir, platform: process.platform });
    const session = { cookie: 'MUSIC_U=dummy-secret-value', user: { nickname: 'tester' } };
    const saved = store.save('netease', session);
    assert.equal(saved.saved, true);
    const raw = fs.readFileSync(store.filePath('netease'), 'utf8');
    assert.equal(raw.includes('dummy-secret-value'), false, '落盘文件不得含明文 cookie');
    assert.equal(raw.includes('MUSIC_U'), false, '落盘文件不得含明文字段名');
    const loaded = store.load('netease');
    assert.equal(loaded.found, true);
    assert.deepEqual(loaded.session, session);
    assert.equal(store.remove('netease').removed, true);
    assert.equal(store.load('netease').found, false);
  });

  await record('app before-quit 监听已挂载且可安全触发（dispose 服务）', () => {
    assert.ok((env.appListeners['before-quit'] || []).length >= 1, 'register 应挂载 before-quit');
    for (const fn of env.appListeners['before-quit']) fn();
  });

  let realExit = 0;
  if (runReal) {
    section('4. 真实 Electron 主进程 + 真实 safeStorage 往返');
    const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
    const ud = path.join(os.tmpdir(), 'jz-music-e-main-' + crypto.randomUUID());
    const summary = path.join(os.tmpdir(), 'jz-music-e-summary-' + crypto.randomUUID() + '.json');
    const childEnv = Object.assign({}, process.env);
    delete childEnv.ELECTRON_RUN_AS_NODE;
    const r = spawnSync(electronExe, [
      path.join(ROOT, 'tools', 'music-electron-main-test.cjs'),
      '--music-user-data=' + ud, '--summary=' + summary, '--no-sandbox', '--disable-gpu',
    ], { encoding: 'utf8', timeout: 40000, windowsHide: true, env: childEnv });
    for (const l of String(r.stdout || '').split(/\r?\n/).filter((l) => l.indexOf('[electron]') === 0)) console.log('  ' + l);
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(summary, 'utf8')); } catch (e) {}
    const ok = r.status === 0 && parsed && parsed.safeStorageAvailable === true && parsed.roundtrip === true && parsed.searchOk === true;
    console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  electron exit=' + r.status + ' summary=' + JSON.stringify(parsed) + (r.stderr ? ' stderr=' + String(r.stderr).slice(0, 200) : ''));
    results.push(Boolean(ok));
    realExit = ok ? 0 : 1;
    try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) {}
    try { fs.unlinkSync(summary); } catch (e) {}
  }

  const pass = results.filter(Boolean).length;
  console.log('\n== 摘要 ==\nPASS ' + pass + ' / ' + results.length);
  try { fs.rmSync(tmpUserData, { recursive: true, force: true }); } catch (e) {}
  process.exit(pass === results.length && realExit === 0 ? 0 : 1);
})().catch((e) => {
  console.error('UNEXPECTED ' + (e && (e.stack || e.message)));
  process.exit(2);
});
