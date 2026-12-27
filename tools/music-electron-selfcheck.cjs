#!/usr/bin/env node
/*
 * tools/music-electron-selfcheck.cjs — Electron 运行时适配层验证
 *
 * 运行方式（必须用 Electron 可执行文件 + ELECTRON_RUN_AS_NODE=1，不能拿普通 node 跑）：
 *   powershell:  $env:ELECTRON_RUN_AS_NODE='1'; .\node_modules\electron\dist\electron.exe tools\music-electron-selfcheck.cjs
 * 这会启动真 Electron 内置 Node（检测 require('electron') 是路径字符串而非 API → 作为适配测试需要
 * 通过真实的 Electron 主进程进程内测；见下方说明）。
 *
 * 本脚本做两件事：
 *   1. 语法/要求检查：确认 desktop/music.js 能被解析、导出 register/getService 且不立即 require 失败
 *      （在 ELECTRON_RUN_AS_NODE 下 require('electron') 返回可执行文件路径字符串，不是 API，
 *       所以这里用“桩模块”验证 desktop/music.js 的装配逻辑：创建 sessionStore、向 ipcMain 注册 8 个通道）。
 *   2. 真实 Electron 主进程里的 safeStorage 加密往返：用 electron.exe 直接跑 --music-electron-main-test
 *      由 tools/music-electron-main.cjs 作为主进程入口，启动后调用 app.getPath('userData') 下真实
 *      safeStorage，验证加密→写盘→读盘→解密→删除，及 app 生命周期退出码。
 *
 * 无 --real 参数时只跑第 1 步（快速、不需图形环境）。带 --real 时再启动第二段。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const runReal = process.argv.indexOf('--real') !== -1;
const mode = 'stub';

function section(t) { console.log('\n== ' + t + ' =='); }
const results = [];
function test(name, fn) {
  try { fn(); results.push(true); console.log('  PASS  ' + name); }
  catch (e) { results.push(false); console.log('  FAIL  ' + name + ' :: ' + (e && e.message)); }
}

if (mode === 'stub') {
  section('desktop/music.js 装配逻辑（桩 electron 模块）');
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-music-userdata-'));
  const handlers = {};
  const fakeElectron = {
    app: {
      getPath(name) { if (name === 'userData') return tmpUserData; if (name === 'temp') return os.tmpdir(); throw new Error('unexpected path ' + name); },
      on() {},
    },
    ipcMain: { handle(ch, fn) { handlers[ch] = fn; } },
    safeStorage: {
      isEncryptionAvailable() { return true; },
      encryptString(s) {
        const k = crypto.createHash('sha256').update('stub-electron').digest();
        const iv = crypto.randomBytes(12);
        const c = crypto.createCipheriv('aes-256-gcm', k, iv);
        return Buffer.concat([iv, c.update(String(s), 'utf8'), c.final(), Buffer.alloc(0)]);
      },
      decryptString(b) {
        // 对称伪加密：可逆即可（仅验证 desktop/music.js 把数据交给 safeStorage 并落盘/还原）
        return Buffer.from(b).toString('utf8');
      },
    },
  };
  // intercept require('electron') for desktop/music.js
  const origLoad = Module._load;
  let musicExports = null;
  test('require desktop/music.js（electron 用桩）导出 register/getService', function () {
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') return fakeElectron;
      return origLoad.apply(this, arguments);
    };
    try {
      musicExports = require(path.join(ROOT, 'desktop', 'music.js'));
    } finally {
      Module._load = origLoad;
    }
    assert.equal(typeof musicExports.register, 'function');
    assert.equal(typeof musicExports.getService, 'function');
  });
  test('register() 注册 8 个 music:* 通道（幂等：重复调用不重复）', function () {
    const svc = musicExports.register();
    assert.ok(svc);
    const second = musicExports.register();
    assert.equal(second, svc);
    const expected = ['music:status', 'music:login-start', 'music:login-poll', 'music:logout', 'music:search', 'music:lyrics', 'music:audio', 'music:cancel'];
    assert.deepEqual(Object.keys(handlers).sort(), expected.slice().sort());
  });
  section('摘要');
  (async function () {
    try {
      const r = await handlers['music:status']({});
      assert.equal(r.ok, true);
      assert.deepEqual(r.providers.map(function (p) { return p.id; }), ['netease', 'qq', 'kugou']);
      console.log('  PASS  IPC music:status -> providers=' + r.providers.map(function (p) { return p.id + ':' + p.available; }).join(', '));
      results.push(true);
      console.log('  INFO  userData/music-session exists after register (no login yet): ' + fs.existsSync(path.join(tmpUserData, 'music-session')));
    } catch (e) {
      results.push(false); console.log('  FAIL  IPC music:status :: ' + e.message);
    }
    let realExit = 0;
    if (runReal) {
      section('真实 Electron 主进程 + 真实 safeStorage 往返（electron.exe 44.5.1）');
      const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
      const ud = path.join(os.tmpdir(), 'jz-music-e-main-' + crypto.randomUUID());
      const summary = path.join(os.tmpdir(), 'jz-music-e-summary-' + crypto.randomUUID() + '.json');
      const childEnv = Object.assign({}, process.env);
      delete childEnv.ELECTRON_RUN_AS_NODE;
      const r = spawnSync(electronExe, [path.join(ROOT, 'tools', 'music-electron-main-test.cjs'), '--music-user-data=' + ud, '--summary=' + summary, '--no-sandbox', '--disable-gpu'], {
        encoding: 'utf8', timeout: 40000, windowsHide: true, env: childEnv,
      });
      const lines = String(r.stdout || '').split(/\r?\n/).filter(function (l) { return l.indexOf('[electron]') === 0; });
      for (const l of lines) console.log('  ' + l);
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
    console.log('\nPASS ' + pass + ' / ' + results.length);
    try { fs.rmSync(tmpUserData, { recursive: true, force: true }); } catch (e) {}
    process.exit(pass === results.length && realExit === 0 ? 0 : 1);
  })();
} else {
  console.log('unknown mode ' + mode);
  process.exit(2);
}
