#!/usr/bin/env node
/*
 * tools/release-notes-test.mjs — 版本说明解析与 403 限流规避离线测试
 *
 * 全程不访问外网（不访问 api.github.com，也不访问 github.com）：
 *   1. parseReleasesAtom / parseReleasesHtml / parseTagPageHtml 纯解析测试；
 *   2. fetchReleaseNotes 拉取链路测试：atom 优先 + 空正文 tag 页补齐（最多 5 个）→ /releases HTML 回退 → 缓存兜底；
 *   3. 桩 Electron 模块加载 desktop/updater.js，真实执行 updater:release-notes-list handler，
 *      验证 api.github.com 返回 403 也不受影响，返回字段与 desktop/renderer/updater-ui.js 消费契约一致。
 */
'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  parseReleasesAtom,
  parseReleasesHtml,
  parseTagPageHtml,
  fetchReleaseNotes,
  DEFAULT_REPO_WEB_URL,
} = require(path.join(ROOT, 'desktop', 'release-notes-parser.cjs'));

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('  PASS  ' + name);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log('  FAIL  ' + name + ' :: ' + (e && e.message));
  }
}
function section(t) { console.log('\n== ' + t + ' =='); }

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const ATOM_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en-US">
  <id>tag:github.com,2008:https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases</id>
  <title>Releases · qizhi2333/JIZURA-Folia-Zilux2</title>
  <entry>
    <id>tag:github.com,2008:Repository/123456/v2.2.7</id>
    <updated>2026-12-20T10:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7"/>
    <title>v2.2.7</title>
    <content type="html">${escapeXml('<p><strong>新功能</strong>：优化时间轴拖拽 &amp; 随机编排</p><ul><li>修复导入音频失败</li><li>支持 <code>v2.2.7</code> 热更新</li></ul><br><p>详见 <a href="https://example.com">发布说明</a></p>')}</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/123456/v2.2.6</id>
    <updated>2026-12-10T08:30:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.6"/>
    <title>版本 2.2.6 · 稳定性更新</title>
    <content type="html"><![CDATA[<div><p>修复崩溃问题</p><p>兼容旧工程文件</p></div>]]></content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/123456/v2.2.5</id>
    <updated>2026-12-01T08:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.5"/>
    <title>v2.2.5</title>
    <content type="html"></content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/123456/v2.2.8-beta.1</id>
    <updated>2026-12-25T08:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.8-beta.1"/>
    <title>v2.2.8-beta.1 (Pre-release)</title>
    <category term="prerelease"/>
    <content type="html"><p>测试预发布</p></content>
  </entry>
</feed>`;

function makeTagPageHtml(titleText, bodyInnerHtml) {
  return `<!doctype html><html><body>
    <div class="release-header">
      <h1 class="d-flex flex-wrap"><a href="/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/${encodeURIComponent(titleText)}" class="Link--primary">${escapeXml(titleText)}</a></h1>
    </div>
    <div class="markdown-body my-3">` + bodyInnerHtml + `</div>
  </body></html>`;
}

const RELEASES_HTML_FIXTURE = `<!doctype html><html><body>
  <div id="releases">
    <div class="Box">
      <div class="release-entry">
        <h2 class="mb-2"><a href="/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7">v2.2.7</a></h2>
        <div class="labels"><span class="Label">Latest</span></div>
        <time datetime="2026-12-20T10:00:00Z"></time>
        <div class="markdown-body">
          <h3>主要更新</h3>
          <ul><li>时间轴拖动更流畅</li><li>修复音频 <b>403</b> 拉取失败 &amp; 重试逻辑</li></ul>
        </div>
      </div>
    </div>
    <div class="Box">
      <div class="release-entry">
        <h2 class="mb-2"><a href="/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.6">版本 2.2.6</a></h2>
        <div class="markdown-body">
          <p>紧急修复安装器路径问题</p>
        </div>
      </div>
    </div>
    <div class="Box">
      <div class="release-entry">
        <h2 class="mb-2"><a href="/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.8-rc.1">v2.2.8-rc.1</a></h2>
        <div class="labels"><span class="Label Label--warning" title="Pre-release">Pre-release</span></div>
        <div class="markdown-body"><p>预发布说明</p></div>
      </div>
    </div>
  </div>
</body></html>`;

/* ============================ 1. 纯解析器测试 ============================ */
section('1. Atom / HTML / Tag 页解析');

await test('parseReleasesAtom：提取 tag（去 v）/ name / 纯文本 body / url，跳过预发布与空内容不误伤', () => {
  const list = parseReleasesAtom(ATOM_FIXTURE);
  assert.equal(list.length, 3, '预发布条目应被过滤，剩余 3 条');
  assert.deepEqual(list.map((r) => r.tag), ['2.2.7', '2.2.6', '2.2.5']);

  const r0 = list[0];
  assert.equal(r0.tag, '2.2.7', 'tag 必须去掉开头 v（与 updater-ui.js computeMissedVersions 兼容）');
  assert.equal(r0.name, 'v2.2.7');
  assert.equal(r0.url, 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7');
  assert.equal(r0.publishedAt, '2026-12-20T10:00:00.000Z', 'publishedAt 应从 <updated>/<published> 提取为 ISO 字符串');
  assert.ok(!/<[a-z/]/i.test(r0.body), 'body 不应残留 HTML 标签：' + r0.body);
  assert.ok(r0.body.includes('优化时间轴拖拽 & 随机编排'), 'HTML 实体 &amp; 应解码为 &');
  assert.ok(r0.body.includes('修复导入音频失败') && r0.body.includes('支持 v2.2.7 热更新'));
  assert.ok(r0.body.includes('\n'), 'li / p / br 应转换成换行');
  assert.ok(!r0.body.includes('<p>') && !r0.body.includes('<li>'));

  const r1 = list[1];
  assert.equal(r1.tag, '2.2.6');
  assert.equal(r1.name, '版本 2.2.6 · 稳定性更新');
  assert.ok(r1.body.includes('修复崩溃问题') && r1.body.includes('兼容旧工程文件'));
  assert.ok(r1.body.includes('\n'));

  const r2 = list[2];
  assert.equal(r2.tag, '2.2.5');
  assert.equal(r2.body, '');
});

await test('parseReleasesAtom 兼容 /releases/tag/ 链接优先于 <id>（避免数字 Repository id 干扰）', () => {
  const xml = `<feed><entry>
    <id>tag:github.com,2008:Repository/999888/v2.2.7</id>
    <link href="https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7"/>
    <title>v2.2.7</title><content type="html"><p>ok</p></content>
  </entry></feed>`;
  const list = parseReleasesAtom(xml);
  assert.equal(list.length, 1);
  assert.equal(list[0].tag, '2.2.7');
});

await test('parseReleasesHtml：从发布列表页提取 tag（去 v）、标题、markdown-body 正文，去重并跳过 Pre-release', () => {
  const list = parseReleasesHtml(RELEASES_HTML_FIXTURE);
  assert.equal(list.length, 2, 'Pre-release 卡片应跳过');
  assert.equal(list[0].tag, '2.2.7');
  assert.equal(list[0].name, 'v2.2.7');
  assert.ok(list[0].body.includes('时间轴拖动更流畅'));
  assert.ok(list[0].body.includes('修复音频 403 拉取失败 & 重试逻辑'));
  assert.ok(!list[0].body.includes('<li>') && !list[0].body.includes('<ul>'));
  assert.equal(list[0].url, 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7');
  assert.equal(list[0].publishedAt, '2026-12-20T10:00:00.000Z', 'HTML 列表应从 <time datetime> 提取 publishedAt');
  assert.equal(list[1].tag, '2.2.6');
  assert.equal(list[1].name, '版本 2.2.6');
  assert.ok(list[1].body.includes('紧急修复安装器路径问题'));
});

await test('parseTagPageHtml：从单个 tag 发布页提取说明正文（支持嵌套 div 与 test-selector 兜底）', () => {
  const parsed = parseTagPageHtml(makeTagPageHtml('v2.2.5', '<h2>补充说明</h2><ul><li>补齐音频解码器</li><li>优化导出</li></ul>'), 'v2.2.5');
  assert.equal(parsed.tag, '2.2.5');
  assert.equal(parsed.name, 'v2.2.5');
  assert.ok(parsed.body.includes('补齐音频解码器'));
  assert.ok(parsed.body.includes('优化导出'));
  assert.ok(!parsed.body.includes('<li>'));

  const selHtml = `<html><body><div data-test-selector="body-content"><p>特殊容器正文</p></div></body></html>`;
  const parsed2 = parseTagPageHtml(selHtml, 'v2.2.4');
  assert.equal(parsed2.body, '特殊容器正文');
});

/* ============================ 2. fetchReleaseNotes 流程 ============================ */
section('2. fetchReleaseNotes 拉取策略与缓存');

await test('① api.github.com 即使 403 也绝不调用；atom 200 + 空正文 tag 页补齐成功', async () => {
  const urls = [];
  const fetchText = async (url) => {
    urls.push(url);
    if (url.includes('api.github.com')) return { status: 403, text: '{"message":"API rate limit exceeded"}' };
    if (url.endsWith('/releases.atom')) return { status: 200, text: ATOM_FIXTURE };
    if (url.endsWith('/releases/tag/v2.2.5')) {
      return { status: 200, text: makeTagPageHtml('v2.2.5', '<p>版本 2.2.5 来自 tag 页补齐的正文</p>') };
    }
    return { status: 404, text: '' };
  };
  const cache = { at: 0, releases: [] };
  let savedDisk = null;
  const out = await fetchReleaseNotes({
    fetchText, cache, repoWebUrl: DEFAULT_REPO_WEB_URL,
    saveDiskCache: async (releases, at) => { savedDisk = { releases, at }; },
  });
  assert.equal(out.ok, true);
  assert.equal(out.releases.length, 3);
  assert.deepEqual(out.releases.map((r) => r.tag), ['2.2.7', '2.2.6', '2.2.5']);
  assert.equal(out.releases[2].body, '版本 2.2.5 来自 tag 页补齐的正文', '空 content 条目应从 tag 页补齐正文');
  assert.ok(out.releases.every((r) => typeof r.tag === 'string' && typeof r.name === 'string' && typeof r.body === 'string' && typeof r.url === 'string'));
  assert.ok(out.releases.every((r) => Object.keys(r).sort().join(',') === 'body,name,publishedAt,tag,url'), '返回条目字段必须包含 tag/name/body/url/publishedAt');
  assert.ok(out.releases.every((r) => typeof r.publishedAt === 'string' && (!r.publishedAt || !Number.isNaN(Date.parse(r.publishedAt)))), 'publishedAt 必须是字符串（有值时为合法 ISO 时间）');
  assert.equal(out.releases[0].publishedAt, '2026-12-20T10:00:00.000Z');
  assert.equal(urls.some((u) => u.includes('api.github.com')), false, '绝不请求 api.github.com');
  assert.deepEqual(urls, [
    DEFAULT_REPO_WEB_URL + '/releases.atom',
    DEFAULT_REPO_WEB_URL + '/releases/tag/v2.2.5',
  ]);
  assert.ok(cache.releases.length === 3 && cache.at > 0, '内存缓存应被填充');
  assert.ok(savedDisk && savedDisk.releases.length === 3, '磁盘缓存回调应被调用');
});

await test('空正文 tag 页补齐最多只拉前 5 个', async () => {
  const entries = [];
  for (let i = 1; i <= 8; i++) {
    entries.push(`<entry><id>tag:github.com,2008:Repository/1/v3.0.${i}</id><link rel="alternate" href="https://github.com/x/y/releases/tag/v3.0.${i}"/><title>v3.0.${i}</title><content type="html"></content></entry>`);
  }
  const xml = `<?xml version="1.0"?><feed>${entries.join('')}</feed>`;
  let tagPageCalls = 0;
  const fetchText = async (url) => {
    if (url.endsWith('/releases.atom')) return { status: 200, text: xml };
    tagPageCalls += 1;
    return { status: 200, text: makeTagPageHtml('v', '<p>tag body</p>') };
  };
  const out = await fetchReleaseNotes({ fetchText, cache: { at: 0, releases: [] } });
  assert.equal(out.ok, true);
  assert.equal(out.releases.length, 8);
  assert.equal(tagPageCalls, 5, 'tag 页请求上限必须是 5');
});

await test('② atom 网络失败/非 200 时回退 /releases HTML 成功', async () => {
  const urls = [];
  const fetchText = async (url) => {
    urls.push(url);
    if (url.endsWith('/releases.atom')) throw new Error('network down');
    if (url.endsWith('/releases')) return { status: 200, text: RELEASES_HTML_FIXTURE };
    return { status: 404, text: '' };
  };
  const out = await fetchReleaseNotes({ fetchText, cache: { at: 0, releases: [] } });
  assert.equal(out.ok, true);
  assert.deepEqual(out.releases.map((r) => r.tag), ['2.2.7', '2.2.6']);
  assert.ok(out.releases[0].body.includes('时间轴拖动更流畅'));
  assert.deepEqual(urls, [DEFAULT_REPO_WEB_URL + '/releases.atom', DEFAULT_REPO_WEB_URL + '/releases']);
});

await test('③ 全部网络失败但有缓存（内存过期缓存 / loadDiskCache 磁盘缓存）时返回缓存且不抛错', async () => {
  const cachedReleases = [
    { tag: '2.2.1', name: 'v2.2.1', body: '旧版本缓存说明', url: 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.1', publishedAt: '2026-11-01T00:00:00.000Z' },
  ];
  const failFetch = async () => { throw new Error('offline'); };

  // a) 内存缓存已过期，但网络全部失败 -> 用内存缓存兜底
  const memCache = { at: 1000, releases: cachedReleases };
  let clock = 1000;
  const outMem = await fetchReleaseNotes({
    fetchText: failFetch, cache: memCache, now: () => clock, cacheTtlMs: 10 * 60 * 1000,
  });
  clock += 11 * 60 * 1000; // 超过 10 分钟 TTL
  const outStale = await fetchReleaseNotes({
    fetchText: failFetch, cache: memCache, now: () => clock, cacheTtlMs: 10 * 60 * 1000,
  });
  assert.equal(outMem.ok, true);
  assert.equal(outStale.ok, true);
  assert.deepEqual(outStale.releases, cachedReleases);

  // b) 内存为空，网络全部失败 -> 读 loadDiskCache
  const outDisk = await fetchReleaseNotes({
    fetchText: failFetch,
    cache: { at: 0, releases: [] },
    loadDiskCache: async () => ({ at: 5000, releases: cachedReleases }),
  });
  assert.equal(outDisk.ok, true);
  assert.deepEqual(outDisk.releases, cachedReleases);

  // c) 网络返回非 200 且缓存为空 -> { ok: false, releases: [] } 不抛错
  const outEmpty = await fetchReleaseNotes({
    fetchText: async () => ({ status: 502, text: '' }),
    cache: { at: 0, releases: [] },
    loadDiskCache: async () => null,
  });
  assert.equal(outEmpty.ok, false);
  assert.deepEqual(outEmpty.releases, []);
});

await test('④ 内存缓存 10 分钟 TTL 内命中时零网络请求；超期后重新拉取', async () => {
  let netCalls = 0;
  const fetchText = async (url) => {
    netCalls += 1;
    return { status: 200, text: RELEASES_HTML_FIXTURE };
  };
  let fakeNow = 100000;
  const cache = { at: 0, releases: [] };
  // 首次 atom 返回非 200 -> 走 /releases HTML
  const f1 = async (url) => (url.endsWith('/releases.atom') ? { status: 503, text: '' } : fetchText(url));
  const r1 = await fetchReleaseNotes({ fetchText: f1, cache, now: () => fakeNow, cacheTtlMs: 600000 });
  assert.equal(r1.ok, true);
  assert.equal(netCalls, 1);

  fakeNow += 5 * 60 * 1000; // 5 分钟内
  const r2 = await fetchReleaseNotes({ fetchText: f1, cache, now: () => fakeNow, cacheTtlMs: 600000 });
  assert.equal(r2.ok, true);
  assert.equal(netCalls, 1, 'TTL 内不应再发网络请求');

  fakeNow += 6 * 60 * 1000; // 总计 11 分钟，超期
  const r3 = await fetchReleaseNotes({ fetchText: f1, cache, now: () => fakeNow, cacheTtlMs: 600000 });
  assert.equal(r3.ok, true);
  assert.equal(netCalls, 2, '超期后应重新拉取');
});

/* ============================ 3. updater.js 端到端（桩 Electron） ============================ */
section('3. desktop/updater.js IPC 端到端（api.github.com 403 场景）');

await test('updater:release-notes-list 在 GitHub API 403 时仍返回 {ok:true, releases} 且兼容 updater-ui.js', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-updater-test-'));
  const fetchedUrls = [];
  const fakeElectron = {
    app: {
      isPackaged: false,
      getVersion: () => '2.2.7',
      getPath: (name) => (name === 'userData' ? tmpDir : os.tmpdir()),
    },
    ipcMain: {
      _handlers: {},
      handle(ch, fn) { this._handlers[ch] = fn; },
    },
    BrowserWindow: { getAllWindows: () => [] },
    shell: { openExternal: async () => {} },
    net: {
      fetch: async (url) => {
        fetchedUrls.push(url);
        if (url.includes('api.github.com')) {
          return { ok: false, status: 403, json: async () => ({ message: 'API rate limit exceeded' }), text: async () => 'rate limit' };
        }
        if (url.endsWith('/releases.atom')) {
          return { ok: true, status: 200, text: async () => ATOM_FIXTURE };
        }
        if (url.endsWith('/releases/tag/v2.2.5')) {
          return { ok: true, status: 200, text: async () => makeTagPageHtml('v2.2.5', '<ul><li>tag 页补齐</li></ul>') };
        }
        return { ok: false, status: 404, text: async () => '' };
      },
    },
  };

  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    if (request === 'electron-updater') throw new Error('electron-updater should not load in this test');
    return origLoad.apply(this, arguments);
  };
  try {
    const uPath = path.join(ROOT, 'desktop', 'updater.js');
    delete require.cache[require.resolve(uPath)];
    const updater = require(uPath);
    updater.attach(null);
    const handler = fakeElectron.ipcMain._handlers['updater:release-notes-list'];
    assert.equal(typeof handler, 'function');
    const r = await handler({}, {});
    assert.equal(r.ok, true);
    assert.equal(Array.isArray(r.releases), true);
    assert.deepEqual(r.releases.map((x) => x.tag), ['2.2.7', '2.2.6', '2.2.5']);
    assert.equal(fetchedUrls.some((u) => u.includes('api.github.com')), false, '不得请求 api.github.com');
    // 消费方式与 desktop/renderer/updater-ui.js 完全一致：
    //   remoteVers = r.releases.map(x => x.tag); remoteMap[x.tag] = x; hit.body -> markdownToHtml(hit.body)
    const remoteMap = {};
    const remoteVers = r.releases.map((x) => x.tag);
    r.releases.forEach((x) => { remoteMap[x.tag] = x; });
    assert.ok(remoteVers.includes('2.2.7'));
    assert.ok(remoteMap['2.2.7'].body.includes('优化时间轴拖拽 & 随机编排'));
    assert.ok(remoteMap['2.2.5'].body.includes('tag 页补齐'));
    assert.equal(remoteMap['2.2.7'].publishedAt, '2026-12-20T10:00:00.000Z');
    // 本地缓存文件已写入临时 userData
    assert.ok(fs.existsSync(path.join(tmpDir, 'release-notes-cache.json')), '本地缓存文件应写入 userData');
  } finally {
    Module._load = origLoad;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
});

await test('updater.js 源码不再包含 api.github.com 请求字符串', () => {
  const src = fs.readFileSync(path.join(ROOT, 'desktop', 'updater.js'), 'utf8');
  assert.equal(src.includes('api.github.com'), false);
});

/* ============================ 4. updater:release-notes-list 映射 / 回退 / 缓存 ============================ */
section('4. updater:release-notes-list 数据映射、非 API 回退与缓存（mock net.fetch，零外网）');

async function runUpdaterIpcScenario({ netFetch, callPayload, preWriteDiskCache }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-updater-scenario-'));
  if (preWriteDiskCache) {
    fs.writeFileSync(path.join(tmpDir, 'release-notes-cache.json'), JSON.stringify(preWriteDiskCache), 'utf8');
  }
  const calls = [];
  const fakeElectron = {
    app: {
      isPackaged: false,
      getVersion: () => '2.2.7',
      getPath: (name) => (name === 'userData' ? tmpDir : os.tmpdir()),
    },
    ipcMain: {
      _handlers: {},
      handle(ch, fn) { this._handlers[ch] = fn; },
    },
    BrowserWindow: { getAllWindows: () => [] },
    shell: { openExternal: async () => {} },
    net: {
      fetch: async (url, opts) => {
        calls.push({ url: String(url), headers: (opts && opts.headers) || {} });
        return netFetch(String(url), opts || {});
      },
    },
  };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    if (request === 'electron-updater') throw new Error('electron-updater should not load in this test');
    return origLoad.apply(this, arguments);
  };
  try {
    const uPath = path.join(ROOT, 'desktop', 'updater.js');
    delete require.cache[require.resolve(uPath)];
    const updater = require(uPath);
    updater.attach(null);
    const handler = fakeElectron.ipcMain._handlers['updater:release-notes-list'];
    const r = await handler({}, callPayload);
    return { r, calls, tmpDir };
  } finally {
    Module._load = origLoad;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
}

await test('atom 与 API 同时失败（API 403）时回退 /releases HTML，映射 tag/name/body/url/publishedAt 且不请求 API', async () => {
  const { r, calls } = await runUpdaterIpcScenario({
    netFetch: async (url) => {
      if (url.includes('api.github.com')) return { ok: false, status: 403, text: async () => 'rate limit' };
      if (url.endsWith('/releases.atom')) return { ok: false, status: 503, text: async () => '' };
      if (url.endsWith('/releases')) return { ok: true, status: 200, text: async () => RELEASES_HTML_FIXTURE };
      return { ok: false, status: 404, text: async () => '' };
    },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.releases.map((x) => x.tag), ['2.2.7', '2.2.6']);
  for (const item of r.releases) {
    assert.deepEqual(Object.keys(item).sort(), ['body', 'name', 'publishedAt', 'tag', 'url']);
    assert.equal(typeof item.name, 'string');
    assert.equal(typeof item.body, 'string');
    assert.equal(typeof item.url, 'string');
    assert.equal(typeof item.publishedAt, 'string');
  }
  assert.equal(r.releases[0].publishedAt, '2026-12-20T10:00:00.000Z');
  assert.equal(calls.some((c) => c.url.includes('api.github.com')), false, '默认绝不请求 API');
  assert.deepEqual(calls.map((c) => c.url), [DEFAULT_REPO_WEB_URL + '/releases.atom', DEFAULT_REPO_WEB_URL + '/releases']);
});

await test('非 API 全失败且未显式开启 allowApiFallback 时绝不请求 API（返回 ok:false）', async () => {
  const { r, calls } = await runUpdaterIpcScenario({
    netFetch: async () => ({ ok: false, status: 403, text: async () => 'forbidden' }),
  });
  assert.equal(r.ok, false);
  assert.deepEqual(r.releases, []);
  assert.equal(calls.some((c) => c.url.includes('api.github.com')), false);
});

await test('显式 allowApiFallback:true 时非 API 失败后回退 API，携带 Accept: application/vnd.github+json 且正确映射 published_at', async () => {
  const apiBody = JSON.stringify([
    { tag_name: 'v2.2.7', name: 'v2.2.7', body: 'API 兜底正文', html_url: 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7', draft: false, prerelease: false, published_at: '2026-12-21T01:02:03Z' },
    { tag_name: 'v2.3.0-beta', name: 'beta', body: 'pre', draft: false, prerelease: true, published_at: '2026-12-22T00:00:00Z' },
    { tag_name: 'v2.2.4-draft', name: 'draft', body: 'draft', draft: true, prerelease: false },
  ]);
  const { r, calls } = await runUpdaterIpcScenario({
    callPayload: { allowApiFallback: true },
    netFetch: async (url) => {
      if (url.includes('api.github.com')) return { ok: true, status: 200, text: async () => apiBody };
      return { ok: false, status: 503, text: async () => '' };
    },
  });
  assert.equal(r.ok, true);
  assert.equal(r.releases.length, 1, 'draft 与 prerelease 都应过滤');
  assert.deepEqual(r.releases[0], {
    tag: '2.2.7',
    name: 'v2.2.7',
    body: 'API 兜底正文',
    url: 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.7',
    publishedAt: '2026-12-21T01:02:03.000Z',
  });
  const apiCall = calls.find((c) => c.url.includes('api.github.com'));
  assert.ok(apiCall, '显式开启后应回退请求 API');
  assert.equal(apiCall.headers['Accept'], 'application/vnd.github+json', 'API 请求必须携带 Accept 头');
  assert.ok(calls.findIndex((c) => c.url.endsWith('/releases')) < calls.findIndex((c) => c.url.includes('api.github.com')), 'API 兜底必须在非 API 端点之后');
});

await test('磁盘缓存 10 分钟 TTL 内命中时零网络请求；过期且网络失败时用磁盘缓存兜底', async () => {
  const diskCache = {
    at: Date.now(),
    releases: [{ tag: '2.2.6', name: 'v2.2.6', body: '磁盘缓存正文', url: 'https://github.com/qizhi2333/JIZURA-Folia-Zilux2/releases/tag/v2.2.6', publishedAt: '2026-12-10T08:30:00.000Z' }],
  };
  const fresh = await runUpdaterIpcScenario({
    preWriteDiskCache: diskCache,
    netFetch: async () => { throw new Error('fresh disk cache should not hit network'); },
  });
  assert.equal(fresh.r.ok, true);
  assert.equal(fresh.calls.length, 0, '新鲜磁盘缓存命中时零网络请求');
  assert.equal(fresh.r.releases[0].body, '磁盘缓存正文');

  const stale = await runUpdaterIpcScenario({
    preWriteDiskCache: { at: Date.now() - 11 * 60 * 1000, releases: diskCache.releases },
    netFetch: async () => { throw new Error('network offline'); },
  });
  assert.equal(stale.r.ok, true);
  assert.ok(stale.calls.length >= 2, '过期磁盘缓存应先尝试网络（atom + HTML）');
  assert.equal(stale.r.releases[0].body, '磁盘缓存正文', '网络失败时用磁盘缓存兜底');
});

console.log('\n== 摘要 ==');
const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
console.log('PASS ' + pass + ' / ' + results.length + (fail ? '  FAIL ' + fail : ''));
if (fail) {
  for (const r of results.filter((x) => !x.ok)) console.log('FAILED: ' + r.name + '\n' + (r.error && (r.error.stack || r.error.message)));
  process.exit(1);
}
process.exit(0);
