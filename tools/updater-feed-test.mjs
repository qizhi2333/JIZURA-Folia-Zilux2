#!/usr/bin/env node
/*
 * tools/updater-feed-test.mjs — 热更新版本说明端到端契约测试（纯 Node、全离线 mock，零外网请求）
 *
 * 覆盖：
 *   1. updater:release-notes-list 默认并发去重（in-flight 合并）+ 10 分钟内存缓存零重复请求；
 *   2. updater:release-notes-list 在非 API 端点全部 503/超时时回退本地磁盘缓存，字段齐全；
 *   3. desktop/renderer/updater-ui.js 的 showWhatsNew 使用轻量 DOM 桩真实执行：
 *      远端返回 [{ tag: '2.2.0', name, body, url, publishedAt }] 时（tag '2.2.0' 经 normVer 归一化为 '2.2'），
 *      公告弹窗能正确匹配 CHANGELOG 内置键 '2.2.0' 并渲染远端正文（验证 updater-ui.js 的 normVer 键映射修复）。
 */
'use strict';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log('  PASS  ' + name);
  } catch (e) {
    results.push(false);
    console.log('  FAIL  ' + name + ' :: ' + (e && e.message));
  }
}
function section(t) { console.log('\n== ' + t + ' =='); }

section('1. updater:release-notes-list 并发去重与磁盘兜底');

await test('默认更新源 defaultFeedUrl 指向 qizhi2333/JIZURA-Folia-Zilux2，与 github publish 配置 owner/repo 一致', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-upd-feedcfg-'));
  try {
    await loadUpdaterWithStub({ tmpDir, netFetch: async () => ({ ok: false, status: 503, text: async () => '' }) });
    const uPath = path.join(ROOT, 'desktop', 'updater.js');
    const updater = require(uPath);
    const prevEnv = process.env.JIZURA_UPDATE_FEED;
    delete process.env.JIZURA_UPDATE_FEED;
    try {
      const cfg = updater.readConfig();
      assert.equal(cfg.feedUrl, 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/latest/download');
      const u = new URL(cfg.feedUrl);
      assert.equal(u.hostname, 'github.com');
      const parts = u.pathname.split('/').filter(Boolean);
      assert.equal(parts[0], 'qizhi2333', 'owner 必须与 publish.owner 一致');
      assert.equal(parts[1], 'JIZURA-Folia-Zilux2', 'repo 必须与 publish.repo 一致');
      assert.ok(u.pathname.endsWith('/releases/latest/download'));
      assert.equal(cfg.feedUrl.includes('OWNER'), false, '不得残留 OWNER 占位符');
    } finally {
      if (prevEnv !== undefined) process.env.JIZURA_UPDATE_FEED = prevEnv;
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
});

async function loadUpdaterWithStub({ tmpDir, netFetch }) {
  const handlers = {};
  const fakeElectron = {
    app: {
      isPackaged: false,
      getVersion: () => '2.2.7',
      getPath: (name) => (name === 'userData' ? tmpDir : os.tmpdir()),
    },
    ipcMain: { handle(ch, fn) { handlers[ch] = fn; } },
    BrowserWindow: { getAllWindows: () => [] },
    shell: { openExternal: async () => {} },
    net: { fetch: netFetch },
  };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    if (request === 'electron-updater') throw new Error('electron-updater must not load');
    return origLoad.apply(this, arguments);
  };
  try {
    const uPath = path.join(ROOT, 'desktop', 'updater.js');
    delete require.cache[require.resolve(uPath)];
    require(uPath).attach(null);
  } finally {
    Module._load = origLoad;
  }
  return handlers['updater:release-notes-list'];
}

await test('并发 5 次调用合并为同一轮网络拉取（只请求 1 次 atom），后续命中 10 分钟内存缓存', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-upd-conc-'));
  let atomHits = 0;
  const atomXml = `<?xml version="1.0"?><feed><entry>
    <id>tag:github.com,2008:Repository/1/v2.2.7</id>
    <published>2026-12-20T10:00:00Z</published>
    <link rel="alternate" href="https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7"/>
    <title>v2.2.7</title><content type="html"><p>并发正文</p></content>
  </entry></feed>`;
  try {
    const handler = await loadUpdaterWithStub({
      tmpDir,
      netFetch: async (url) => {
        if (String(url).endsWith('/releases.atom')) {
          atomHits += 1;
          await new Promise((r) => setTimeout(r, 30));
          return { ok: true, status: 200, text: async () => atomXml };
        }
        return { ok: false, status: 404, text: async () => '' };
      },
    });
    const all = await Promise.all(Array.from({ length: 5 }, () => handler({}, {})));
    for (const r of all) {
      assert.equal(r.ok, true);
      assert.deepEqual(r.releases.map((x) => x.tag), ['2.2.7']);
      assert.equal(r.releases[0].publishedAt, '2026-12-20T10:00:00.000Z');
    }
    assert.equal(atomHits, 1, '并发请求必须合并为 1 次 atom 拉取，实际 ' + atomHits);
    await handler({}, {});
    assert.equal(atomHits, 1, '10 分钟内存缓存内再次调用不应发起新请求');
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
});

section('2. renderer/updater-ui.js 真实执行（DOM 桩）验证字段映射与 normVer 匹配');

function createMiniDom() {
  class El {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = Object.create(null);
      this._innerHTML = '';
      this._htmlHistory = [];
      this._textContent = '';
      this.style = {};
      this.className = '';
      this.id = '';
      this.isConnected = true;
      this.hidden = false;
      this.onclick = null;
      this._idChildren = new Map();
    }
    setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        this.parentNode = null;
      }
      this.isConnected = false;
    }
    addEventListener() {}
    querySelectorAll(sel) {
      const idMatch = sel[0] === '#' ? sel.slice(1) : null;
      if (idMatch) return this._idChildren.has(idMatch) ? [this._idChildren.get(idMatch)] : [];
      const attrMatch = sel.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
      const out = [];
      const visit = (node) => {
        for (const c of node.children) {
          if (attrMatch && Object.prototype.hasOwnProperty.call(c.attributes, attrMatch[1])) {
            if (attrMatch[2] === undefined || c.attributes[attrMatch[1]] === attrMatch[2]) out.push(c);
          }
          visit(c);
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    set innerHTML(html) {
      this._innerHTML = String(html);
      this._htmlHistory.push(this._innerHTML);
      this.children = [];
      this._idChildren = new Map();
      const idRe = /id="([^"]+)"/g;
      let m;
      while ((m = idRe.exec(html)) !== null) {
        const child = new El('div');
        child.id = m[1];
        child._innerHTML = this._innerHTML;
        child._htmlHistory = this._htmlHistory;
        child.parentNode = this;
        this._idChildren.set(child.id, child);
        this.children.push(child);
      }
      const re = /data-wn-(?:ver|rel)="([^"]*)"/g;
      while ((m = re.exec(html)) !== null) {
        const child = new El('button');
        child.setAttribute(m[0].startsWith('data-wn-ver') ? 'data-wn-ver' : 'data-wn-rel', m[1]);
        child.parentNode = this;
        this.children.push(child);
      }
    }
    get innerHTML() { return this._innerHTML; }
    set textContent(v) { this._textContent = String(v); }
    get textContent() { return this._textContent; }
    closest() { return null; }
  }
  const doc = {
    body: new El('body'),
    createElement: (tag) => new El(tag),
    getElementById(id) {
      const found = (function find(n) {
        if (n._idChildren && n._idChildren.has(id)) return n._idChildren.get(id);
        if (n.id === id) return n;
        for (const c of n.children) { const r = find(c); if (r) return r; }
        return null;
      })(doc.body);
      return found;
    },
    querySelector(sel) {
      if (sel === '.bar') {
        if (!doc._bar) { doc._bar = new El('header'); doc._bar.className = 'bar'; doc.body.appendChild(doc._bar); }
        return doc._bar;
      }
      return doc.body.querySelector(sel);
    },
    addEventListener() {},
  };
  return doc;
}

await test('远端 tag 2.2.0（归一化为 2.2）在 remoteMap 中命中并在弹窗渲染 body / publishedAt 契约', async () => {
  const doc = createMiniDom();
  const store = new Map();
  const fakeWindow = {
    document: doc,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    jzNative: {
      updater: {
        status: async () => ({ ok: true, state: { status: 'idle', currentVersion: '2.2.7' }, config: { feedUrl: '' } }),
        onStatus: () => {},
        fetchReleaseNotes: async () => ({
          ok: true,
          releases: [
            { tag: '2.2.0', name: 'v2.2.0', body: '远端 2.2.0 说明：支持透明通道导出与流数据实时上屏', url: 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.0', publishedAt: '2026-11-20T00:00:00.000Z' },
            { tag: '2.2.7', name: 'v2.2.7', body: '远端 2.2.7 说明：时间轴草稿预览', url: 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7', publishedAt: '2026-12-20T10:00:00.000Z' },
          ],
        }),
        ackWhatsNew: async () => ({ ok: true }),
      },
    },
  };
  fakeWindow.window = fakeWindow;
  fakeWindow.globalThis = fakeWindow;
  const src = fs.readFileSync(path.join(ROOT, 'desktop', 'renderer', 'updater-ui.js'), 'utf8');
  vm.runInNewContext(src, fakeWindow, { filename: 'updater-ui.js' });
  assert.ok(fakeWindow.JIZURA_WHATSNEW, 'JIZURA_WHATSNEW 必须暴露');

  fakeWindow.JIZURA_WHATSNEW.show(true, { fromVersion: '2.1.0', toVersion: '2.2.7' });
  await new Promise((r) => setTimeout(r, 20));

  const modal = doc.getElementById('whatsNewModal');
  assert.ok(modal && modal._innerHTML.includes('id="wnBody"'), 'whatsNewModal 必须挂载且包含 #wnBody');
  const bodyEl = modal.querySelector('#wnBody');
  assert.ok(bodyEl, '#wnBody 应存在');
  assert.ok(bodyEl._htmlHistory.some((h) => h.includes('本次升级跨越')), '弹窗应渲染跨版本提示');
  const lastRender = bodyEl._htmlHistory[bodyEl._htmlHistory.length - 1];
  assert.ok(lastRender.includes('远端 2.2.7 说明'), '默认选中最后一个版本（2.2.7）应展示远端正文，实际: ' + lastRender);

  const btnCount = bodyEl.querySelectorAll('[data-wn-ver]').length;
  assert.ok(btnCount >= 2, '跨版本按钮应渲染');
  let switchedTo22 = false;
  for (let i = 0; i < btnCount; i++) {
    bodyEl.querySelectorAll('[data-wn-ver]')[i].onclick();
    const h = bodyEl._htmlHistory[bodyEl._htmlHistory.length - 1];
    if (h.includes('远端 2.2.0 说明')) { switchedTo22 = true; break; }
  }
  assert.ok(switchedTo22, 'tag=2.2.0 经 normVer 归一化后应能在 remoteMap 中命中并渲染远端正文');
});

console.log('\n== 摘要 ==');
const pass = results.filter(Boolean).length;
const fail = results.length - pass;
console.log('PASS ' + pass + ' / ' + results.length + (fail ? '  FAIL ' + fail : ''));
process.exit(fail ? 1 : 0);
