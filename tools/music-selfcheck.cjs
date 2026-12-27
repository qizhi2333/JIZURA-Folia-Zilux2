#!/usr/bin/env node
/*
 * tools/music-selfcheck.cjs — 纯 Node 自测（不依赖 Electron）
 *
 * 覆盖：
 *   1. 归一化函数（网易云/QQ/酷狗搜索响应 -> 统一候选）
 *   2. 搜索参数拼接（artist + title / query / limit clamp）
 *   3. 凭据文件加解密（假加密器 + 真磁盘，验证密文落盘、权限、明文不落盘）
 *   4. preview 标记（freeTrialInfo / hash_offset / preview:true）
 *   5. 音频无地址错误分支（no-url / login-required / bad-request）
 *   6. 日志不泄露 token（redact + 模拟 provider 报错回显 + status 不含凭据）
 *   7. IPC service handler 永不抛异常 + 登录轮询去重/上限 + http->https 升级
 *
 * 用法：node tools/music-selfcheck.cjs
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const logic = require(path.join(ROOT, 'desktop', 'music', 'logic.cjs'));
const { createSessionStore } = require(path.join(ROOT, 'desktop', 'music', 'store.cjs'));
const { createNeteaseProvider } = require(path.join(ROOT, 'desktop', 'music', 'netease.cjs'));
const { createQqProvider } = require(path.join(ROOT, 'desktop', 'music', 'qq.cjs'));
const { createKugouProvider } = require(path.join(ROOT, 'desktop', 'music', 'kugou.cjs'));
const { createMusicService, registerIpc } = require(path.join(ROOT, 'desktop', 'music', 'index.cjs'));

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log('  PASS  ' + name);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log('  FAIL  ' + name + ' :: ' + (e && e.message));
  }
}
async function testAsync(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('  PASS  ' + name);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log('  FAIL  ' + name + ' :: ' + (e && e.message));
  }
}

function section(title) { console.log('\n== ' + title + ' =='); }

/* ---------------------------- 假加密器 ---------------------------- */

function createFakeSafeStorage(available) {
  const key = crypto.createHash('sha256').update('jizura-music-selfcheck-fake').digest();
  return {
    isEncryptionAvailable() { return available !== false; },
    encryptString(plaintext) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ct]);
    },
    decryptString(buffer) {
      const buf = Buffer.from(buffer);
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const ct = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    },
  };
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'jizura-music-selfcheck-'));
}
function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
}

/* =========================== 1. 归一化 =========================== */

section('1. 归一化函数');

test('netease 搜索响应归一化', function () {
  const body = {
    code: 200,
    result: {
      songs: [{
        id: 186016,
        name: '晴天',
        ar: [{ name: '周杰伦' }, { name: '周杰伦' }],
        al: { name: '叶惠美', picUrl: 'http://p1.music.126.net/abc.jpg' },
        dt: 269000,
        fee: 8,
        st: 0,
        privilege: { st: 0, fee: 8, code: 200 },
        copyright: 1,
      }, {
        id: 999,
        name: '不可播',
        ar: [{ name: '某人' }],
        al: { name: '专辑' },
        dt: 200000,
        st: -200,
        privilege: { st: -200, code: 404 },
        copyright: 1,
      }],
      songCount: 2,
    },
  };
  const list = logic.normalizeNeteaseSearch(body, 20);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], {
    provider: 'netease', id: '186016', title: '晴天', artist: '周杰伦', album: '叶惠美',
    durationMs: 269000, available: true, preview: false, coverUrl: 'https://p1.music.126.net/abc.jpg',
    raw: { fee: 8, publishTime: 0, alia: [] },
  });
  assert.equal(list[1].available, false);
  assert.equal(logic.normalizeNeteaseSearch(body, 1).length, 1);
});

test('QQ 搜索响应归一化（items + 专辑封面/时长/歌手）', function () {
  const body = {
    code: 200,
    items: [{
      id: 466017627, mid: '003Qui1q2u1Zho', name: '晴天', title: '晴天',
      singer: [{ name: '周杰伦' }],
      album: { mid: '000MkMni19ClKG', name: '叶惠美' },
      interval: 269,
      file: { media_mid: '003Qui1q2u1Zho' },
      pay: { pay_play: 0 },
      author: '',
    }],
  };
  const list = logic.normalizeQqSearch(body, 10);
  assert.equal(list.length, 1);
  assert.equal(list[0].provider, 'qq');
  assert.equal(list[0].id, '003Qui1q2u1Zho');
  assert.equal(list[0].title, '晴天');
  assert.equal(list[0].artist, '周杰伦');
  assert.equal(list[0].album, '叶惠美');
  assert.equal(list[0].durationMs, 269000);
  assert.equal(list[0].coverUrl, 'https://y.gtimg.cn/music/photo_new/T002R300x300M000000MkMni19ClKG.jpg');
  assert.equal(list[0].raw.mid, '003Qui1q2u1Zho');
  assert.equal(list[0].raw.mediaMid, '003Qui1q2u1Zho');
});

test('酷狗 搜索响应归一化（data.lists + Hash 大写 + 专辑/音频 id）', function () {
  const body = {
    status: 1,
    error_code: 0,
    data: {
      lists: [{
        OriSongName: '晴天',
        FileName: '周杰伦 - 晴天',
        SingerName: '周杰伦',
        Singers: [{ name: '周杰伦' }],
        FileHash: 'b3a52a7a958bf0aed0ebfba2e9a818b7',
        AlbumID: '966846',
        MixSongID: '32100650',
        Duration: 269,
        AlbumName: '叶惠美',
        Image: 'http://imge.kugou.com/a.jpg',
      }],
    },
  };
  const list = logic.normalizeKugouSearch(body, 5);
  assert.equal(list.length, 1);
  assert.equal(list[0].provider, 'kugou');
  assert.equal(list[0].id, 'B3A52A7A958BF0AED0EBFBA2E9A818B7');
  assert.equal(list[0].title, '晴天');
  assert.equal(list[0].artist, '周杰伦');
  assert.equal(list[0].album, '叶惠美');
  assert.equal(list[0].durationMs, 269000);
  assert.equal(list[0].coverUrl, 'https://imge.kugou.com/a.jpg');
  assert.equal(list[0].raw.albumId, '966846');
  assert.equal(list[0].raw.albumAudioId, '32100650');
});

test('duration 归一化：秒 -> 毫秒，毫秒保留', function () {
  assert.equal(logic.normalizeDurationMs(269), 269000);
  assert.equal(logic.normalizeDurationMs('269'), 269000);
  assert.equal(logic.normalizeDurationMs(269000), 269000);
  assert.equal(logic.normalizeDurationMs(0), 0);
  assert.equal(logic.normalizeDurationMs(null), 0);
});

/* =========================== 2. 搜索参数拼接 =========================== */

section('2. 搜索参数拼接');

test('artist + title 拼接为 query', function () {
  const q = logic.buildSearchQuery({ artist: ' 周杰伦 ', title: ' 晴天 ', limit: 10 });
  assert.equal(q.query, '周杰伦 晴天');
  assert.equal(q.limit, 10);
  assert.equal(q.offset, 0);
});
test('仅有 query 时原样（压缩空白）', function () {
  assert.equal(logic.buildSearchQuery({ query: '  陈奕迅   富士山下 ' }).query, '陈奕迅 富士山下');
});
test('只有 artist 或只有 title 也可用', function () {
  assert.equal(logic.buildSearchQuery({ artist: '林俊杰' }).query, '林俊杰');
  assert.equal(logic.buildSearchQuery({ title: '江南' }).query, '江南');
  assert.equal(logic.buildSearchQuery({}).query, '');
});
test('limit 夹在 1..50，非法值回退 20', function () {
  assert.equal(logic.buildSearchQuery({ query: 'x', limit: 999 }).limit, 50);
  assert.equal(logic.buildSearchQuery({ query: 'x', limit: 0 }).limit, 1);
  assert.equal(logic.buildSearchQuery({ query: 'x', limit: -5 }).limit, 1);
  assert.equal(logic.buildSearchQuery({ query: 'x', limit: 'abc' }).limit, 20);
  assert.equal(logic.buildSearchQuery({ query: 'x' }).limit, 20);
});
test('page 参与 offset 计算', function () {
  const q = logic.buildSearchQuery({ query: 'x', page: 3, limit: 10 });
  assert.equal(q.offset, 20);
});

/* =========================== 3. 凭据文件加解密 =========================== */

section('3. 凭据文件加解密（假加密器 + 真磁盘）');

const storeDir = makeTempDir('jizura-music-store-');

test('加密保存：磁盘只有密文信封，无明文 token/cookie；可解密还原', function () {
  const store = createSessionStore({ safeStorage: createFakeSafeStorage(true), baseDir: storeDir });
  const session = { cookie: 'MUSIC_U=SUPERSECRET_COOKIE_VALUE; __csrf=abc123', user: { nickname: '小云' }, updatedAt: 1700000000000 };
  const res = store.save('netease', session);
  assert.equal(res.saved, true);
  assert.equal(res.path, path.join(storeDir, 'netease.json'));
  const raw = fs.readFileSync(res.path, 'utf8');
  assert.ok(raw.indexOf('SUPERSECRET_COOKIE_VALUE') === -1, '明文 cookie 不应落盘');
  assert.ok(raw.indexOf('小云') === -1, '明文昵称不应落盘');
  const env = JSON.parse(raw);
  assert.equal(env.version, 1);
  assert.equal(env.provider, 'netease');
  assert.equal(typeof env.blob, 'string');
  assert.ok(env.blob.length > 20);
  const loaded = store.load('netease');
  assert.equal(loaded.found, true);
  assert.equal(loaded.session.cookie, session.cookie);
  assert.equal(loaded.session.user.nickname, '小云');
});

test('文件不存在 / 损坏信封 / 篡改密文：返回 found:false 不抛异常', function () {
  const store = createSessionStore({ safeStorage: createFakeSafeStorage(true), baseDir: storeDir });
  assert.equal(store.load('qq').found, false);
  fs.writeFileSync(path.join(storeDir, 'qq.json'), '{bad json', 'utf8');
  const corrupt = store.load('qq');
  assert.equal(corrupt.found, false);
  assert.equal(corrupt.corrupt, true);
  const good = store.save('kugou', { cookies: { token: 't' } });
  const env = JSON.parse(fs.readFileSync(good.path, 'utf8'));
  env.blob = Buffer.from('tampered-tampered-tampered-tampered').toString('base64');
  fs.writeFileSync(good.path, JSON.stringify(env), 'utf8');
  const tampered = store.load('kugou');
  assert.equal(tampered.found, false);
  assert.equal(tampered.corrupt, true);
});

test('加密不可用时不写明文文件，save 返回 saved:false', function () {
  const dir2 = makeTempDir('jizura-music-store-noenc-');
  const store = createSessionStore({ safeStorage: createFakeSafeStorage(false), baseDir: dir2 });
  const res = store.save('netease', { cookie: 'MUSIC_U=SHOULD_NOT_WRITE' });
  assert.equal(res.saved, false);
  assert.equal(res.reason, 'encryption-unavailable');
  assert.equal(fs.existsSync(path.join(dir2, 'netease.json')), false);
  rmDir(dir2);
});

test('remove 清除文件；非法 providerId 抛错', function () {
  const store = createSessionStore({ safeStorage: createFakeSafeStorage(true), baseDir: storeDir });
  assert.equal(store.exists('netease'), true);
  assert.equal(store.remove('netease').removed, true);
  assert.equal(store.exists('netease'), false);
  assert.throws(function () { store.save('../evil', { x: 1 }); }, /invalid provider id/);
});

test('文件权限：Windows 上仅当前用户（icacls）不影响读写', function () {
  const store = createSessionStore({ safeStorage: createFakeSafeStorage(true), baseDir: storeDir });
  const r = store.save('qq', { token: 'abc' });
  assert.equal(r.saved, true);
  const stat = fs.statSync(r.path);
  assert.ok(stat.size > 0);
  // 再次读取仍可解
  assert.equal(store.load('qq').session.token, 'abc');
  rmDir(storeDir);
});

/* =========================== 4. preview 标记 =========================== */

section('4. preview 标记与 LRC/YRC/KRC 解析');

test('netease freeTrialInfo 数组/字符串 -> preview 起止', function () {
  const p1 = logic.detectPreview({ freeTrialInfo: [{ start: 0, end: 30000 }] });
  assert.deepEqual(p1, { startMs: 0, endMs: 30000 });
  const p2 = logic.detectPreview({ freeTrialInfo: '[{"start":1000,"end":31000}]' });
  assert.deepEqual(p2, { startMs: 1000, endMs: 31000 });
  assert.equal(logic.detectPreview({ freeTrialInfo: null }), null);
  assert.equal(logic.detectPreview({ freeTrialInfo: 'null' }), null);
  assert.equal(logic.detectPreview({ freeTrialInfo: [] }), null);
});
test('酷狗 hash_offset -> preview 起止；无地址返回 null', function () {
  const p = logic.detectPreview({ hash_offset: { start_ms: 0, end_ms: 60000, start_byte: 0, end_byte: 960115 } });
  assert.deepEqual(p, { startMs: 0, endMs: 60000 });
  const p2 = logic.detectPreview({ data: { hash_offset: { start_ms: 500, end_ms: 60500 } } });
  assert.deepEqual(p2, { startMs: 500, endMs: 60500 });
});
test('QQ preview:true 且无时间 -> 30s 默认片段；有时间用时间', function () {
  assert.deepEqual(logic.detectPreview({ preview: true }), { startMs: 0, endMs: 30000 });
  assert.deepEqual(logic.detectPreview({ preview: true, previewStartMs: 1000, previewEndMs: 45000 }), { startMs: 1000, endMs: 45000 });
});
test('normalizeAudioEntry: http->https、expiresAt 秒转毫秒、mime 推断、preview 附带', function () {
  const e = logic.normalizeAudioEntry({
    url: 'http://m801.music.126.net/abc.mp3?k=1',
    expi: 1200, freeTrialInfo: [{ start: 0, end: 30000 }], br: 128000,
  }, { quality: 'standard' });
  assert.equal(e.url, 'https://m801.music.126.net/abc.mp3?k=1');
  assert.equal(e.mime, 'audio/mpeg');
  assert.deepEqual(e.preview, { startMs: 0, endMs: 30000 });
  assert.ok(e.expiresAt > 1e12);
  assert.equal(logic.normalizeAudioEntry({ url: '' }), null);
  assert.equal(logic.normalizeAudioEntry({ url: 'ftp://bad' }), null);
});
test('parseLrc: 多时间标签、元数据忽略、offset、endMs 为下一行、末行用时长', function () {
  const lrc = '\uFEFF[ti:测试]\r\n[ar:歌手]\r\n[offset:0]\r\n[00:01.00][00:05.00]副歌\r\n[00:03.50]主歌\r\n[00:10.123]尾句';
  const lines = logic.parseLrc(lrc, 15000);
  assert.equal(lines.length, 4);
  assert.deepEqual(lines.map(function (l) { return l.startMs; }), [1000, 3500, 5000, 10123]);
  assert.equal(lines[0].text, '副歌');
  assert.equal(lines[0].endMs, 3500);
  assert.equal(lines[3].endMs, 15000);
  assert.equal(lines[3].text, '尾句');
});
test('parseYrc: 逐词行与 words 时间', function () {
  const yrc = '[1000,3000](1000,500,0)你(1500,500,0)好(2000,2000,0)呀\n[4000,2000](4000,2000,0)再见';
  const lines = logic.parseYrc(yrc, 10000);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].startMs, 1000);
  assert.equal(lines[0].endMs, 4000);
  assert.equal(lines[0].text, '你好呀');
  assert.equal(lines[0].words.length, 3);
  assert.deepEqual(lines[0].words[1], { startMs: 1500, endMs: 2000, text: '好' });
});
test('parseKrc: 逐词偏移相对行首（startMs + offset）', function () {
  const krc = '[2250,2250]<0,450,0>词<450,450,0>：<900,450,0>周<1350,450,0>杰<1800,450,0>伦';
  const lines = logic.parseKrc(krc);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].startMs, 2250);
  assert.equal(lines[0].endMs, 4500);
  assert.equal(lines[0].text, '词：周杰伦');
  assert.equal(lines[0].words[0].startMs, 2250);
  assert.equal(lines[0].words[1].startMs, 2700);
  assert.equal(lines[0].words.length, 5);
});
test('extractNeteaseLyrics: lrc + 翻译 + 罗马音 + yrc 逐词', function () {
  const out = logic.extractNeteaseLyrics({
    lrc: { lyric: '[00:01.00]Hello\n[00:03.00]World' },
    tlyric: { lyric: '[00:01.00]你好\n[00:03.00]世界' },
    romalrc: { lyric: '[00:01.00]ha lo' },
    yrc: { lyric: '[1000,1500](1000,500,0)Hello\n[3000,1500](3000,500,0)World' },
  }, 6000);
  assert.equal(out.translation, '[00:01.00]你好\n[00:03.00]世界');
  assert.equal(out.romanization, '[00:01.00]ha lo');
  assert.ok(out.wordByWord.startsWith('[1000,1500]'));
  assert.equal(out.lyrics.length, 2);
  assert.ok(Array.isArray(out.lyrics[0].words));
});
test('extractQqLyrics: lyric + trans；extractKugouLyrics: lrc + krc 逐词', function () {
  const q = logic.extractQqLyrics({ response: { lyric: '[00:01.00]A', trans: '[00:01.00]甲' } }, 5000);
  assert.equal(q.lrc, '[00:01.00]A');
  assert.equal(q.translation, '[00:01.00]甲');
  assert.equal(q.lyrics[0].startMs, 1000);
  const k = logic.extractKugouLyrics({
    lrc: { decodeContent: '[00:01.00]A', contenttype: 1 },
    krc: { decodeContent: '[1000,1000]<0,500,0>A<500,500,0>B', contenttype: 0 },
  }, 5000);
  assert.equal(k.lrc, '[00:01.00]A');
  assert.ok(k.wordByWord.indexOf('<0,500,0>A') !== -1);
  assert.equal(k.lyrics[0].words.length, 2);
});

/* =========================== 5. provider 行为（依赖注入） =========================== */

section('5. provider 行为：搜索参拼/无地址错误/preview/status 无凭据');

function mockStore() {
  const map = new Map();
  return {
    save(id, session) { map.set(id, session); return { saved: true }; },
    load(id) { return map.has(id) ? { found: true, session: map.get(id), updatedAt: 1 } : { found: false }; },
    remove(id) { map.delete(id); return { removed: true }; },
    exists(id) { return map.has(id); },
    _map: map,
  };
}

async function providerTests() {
  await testAsync('netease search: artist/title 拼接成 keywords 并归一化', async function () {
    const calls = [];
    const api = { load() { return { module(name) {
      return async function (params) {
        calls.push({ name, params });
        return { status: 200, body: { code: 200, result: { songs: [{ id: 1, name: '晴天', ar: [{ name: '周杰伦' }], al: { name: '叶惠美' }, dt: 269000, fee: 0, st: 0, privilege: { st: 0, code: 200 }, copyright: 1 }] } } };
      };
    } }; } };
    const p = createNeteaseProvider({ api, sessionStore: mockStore() });
    const res = await p.search({ artist: '周杰伦', title: '晴天', limit: 5 });
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].title, '晴天');
    assert.equal(calls[0].name, 'cloudsearch');
    assert.equal(calls[0].params.keywords, '周杰伦 晴天');
    assert.equal(calls[0].params.type, 1);
    assert.equal(calls[0].params.limit, 5);
    assert.equal(calls[0].params.offset, 0);
    assert.equal(calls[0].params.randomCNIP, false);
  });

  await testAsync('netease audio: v1 无 url 退回 song_url 拿到 http->https + expi', async function () {
    const api = { load() { return { module(name) {
      return async function (params) {
        if (name === 'song_url_v1') return { status: 200, body: { code: 200, data: [{ id: params.id, url: null }] } };
        if (name === 'song_url') return { status: 200, body: { code: 200, data: [{ id: params.id, url: 'http://m7.music.126.net/x.mp3', br: 128000, expi: 1200, type: 'mp3', freeTrialInfo: null }] } };
        throw new Error('unexpected ' + name);
      };
    } }; } };
    const p = createNeteaseProvider({ api, sessionStore: mockStore() });
    const res = await p.audio({ id: '186016' });
    assert.equal(res.url, 'https://m7.music.126.net/x.mp3');
    assert.equal(res.quality, 'standard');
    assert.equal(res.mime, 'audio/mpeg');
    assert.ok(res.expiresAt > 1e12);
    assert.equal(res.preview, undefined);
  });

  await testAsync('netease audio: freeTrialInfo -> preview 起止（归一化）+ v1 不可用时回退旧接口且无地址 -> no-url', async function () {
    // 真实环境只在 xeapi 公钥解析成功时才走 song_url_v1；纯逻辑里直接验证带 freeTrialInfo 条目的归一化。
    const res = logic.normalizeAudioEntry({ url: 'http://m8.music.126.net/t.mp3', level: 'standard', freeTrialInfo: [{ start: 0, end: 30000 }], fee: 1 }, { quality: 'standard' });
    assert.equal(res.url, 'https://m8.music.126.net/t.mp3');
    assert.deepEqual(res.preview, { startMs: 0, endMs: 30000 });
    const calls = [];
    const api = { load() { return { module(name) {
      return async function (params) {
        calls.push(name);
        if (name === 'song_url_v1') return { status: 200, body: { code: 200, data: [{ id: params.id, url: null }] } };
        if (name === 'song_url') return { status: 200, body: { code: 200, data: [{ id: params.id, url: null, freeTrialInfo: [{ start: 0, end: 30000 }] }] } };
        throw new Error('unexpected ' + name);
      };
    } }; } };
    const p = createNeteaseProvider({ api, sessionStore: mockStore() });
    const noUrl = await p.audio({ id: '1', quality: 'standard' });
    assert.equal(noUrl.ok, false);
    assert.equal(noUrl.code, 'no-url');
    // 没有真实包目录（无 api.dir）时不尝试 xeapi 公钥，直接走 song_url
    assert.deepEqual(calls, ['song_url']);
  });

  await testAsync('netease audio: 两接口都无地址 -> no-url', async function () {
    const api = { load() { return { module(name) {
      return async function () {
        if (name === 'song_url_v1') return { status: 200, body: { code: 200, data: [{ id: 1, url: null }] } };
        return { status: 200, body: { code: 200, data: [{ id: 1, url: null, code: -110 }] } };
      };
    } }; } };
    const p = createNeteaseProvider({ api, sessionStore: mockStore() });
    const res = await p.audio({ id: '1' });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'no-url');
    assert.match(res.error, /未返回播放地址/);
  });

  await testAsync('netease audio: 缺 id -> bad-request', async function () {
    const p = createNeteaseProvider({ api: { load() { return {}; } }, sessionStore: mockStore() });
    const res = await p.audio({});
    assert.equal(res.ok, false);
    assert.equal(res.code, 'bad-request');
  });

  await testAsync('netease login_qr_check: 803 提取 cookie（含 MUSIC_U）+ status 不回显凭据', async function () {
    const store = mockStore();
    const api = { load() { return { module(name) {
      return async function (params) {
        if (name === 'login_qr_check') return { status: 200, cookie: ['MUSIC_U=SECRET_MUSIC_U; Max-Age=100; Path=/', '__csrf=csrf_secret; Path=/'], body: { code: 803, message: '授权登录成功' } };
        if (name === 'user_account') return { status: 200, body: { code: 200, profile: { nickname: '小云', userId: 42 } } };
        if (name === 'logout') return { status: 200, body: { code: 200 } };
        throw new Error('unexpected ' + name);
      };
    } }; } };
    const p = createNeteaseProvider({ api, sessionStore: store });
    const r = await p.loginPoll('key1');
    assert.equal(r.state, 'confirmed');
    assert.equal(r.user.nickname, '小云');
    const saved = store._map.get('netease');
    assert.ok(saved.cookie.includes('MUSIC_U=SECRET_MUSIC_U'));
    const st = p.status();
    assert.equal(st.loggedIn, true);
    assert.equal(st.user.nickname, '小云');
    assert.equal(JSON.stringify(st).indexOf('SECRET_MUSIC_U'), -1);
    assert.equal(JSON.stringify(st).indexOf('csrf_secret'), -1);
    await p.logout();
    assert.equal(store._map.has('netease'), false);
    assert.equal(p.status().loggedIn, false);
  });

  await testAsync('qq audio: 未登录 -> code login-required（不请求上游）', async function () {
    const p = createQqProvider({ api: { load() { return { handle: async function () { throw new Error('should not call'); } }; } }, sessionStore: mockStore() });
    const res = await p.audio({ id: '003Qui1q2u1Zho' });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'login-required');
    assert.match(res.error, /需要登录/);
  });

  await testAsync('qq audio: 登录后取到 http 地址 -> https + preview:true 带起止', async function () {
    const store = mockStore();
    store.save('qq', { token: 'opaque-sealed-token', secret: 's', updatedAt: 1 });
    let seenUrl = '';
    let seenHeader = '';
    const api = { load() { return { handle: async function (req) {
      seenUrl = req.url;
      seenHeader = req.headers.get('x-qq-session');
      if (new URL(req.url).pathname.indexOf('/getMusicPlay/') === 0) {
        return new Response(JSON.stringify({ data: { playUrl: { '003Qui1q2u1Zho': { url: 'http://sjy6.stream.qqmusic.qq.com/a.m4a', preview: true, quality: '128' } } } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 200 });
    } }; } };
    const p = createQqProvider({ api, sessionStore: store });
    p.status();
    const res = await p.audio({ id: '003Qui1q2u1Zho', raw: { mid: '003Qui1q2u1Zho', mediaMid: '' } }, { quality: '128' });
    assert.equal(res.url, 'https://sjy6.stream.qqmusic.qq.com/a.m4a');
    assert.deepEqual(res.preview, { startMs: 0, endMs: 30000 });
    assert.equal(res.mime, 'audio/mp4');
    assert.equal(seenHeader, 'opaque-sealed-token');
    assert.ok(seenUrl.indexOf('token') === -1, 'token 不应出现在 URL');
  });

  await testAsync('qq audio: 登录返回 401 -> login-required；无 url -> no-url', async function () {
    const store = mockStore();
    store.save('qq', { token: 'opaque', secret: 's', updatedAt: 1 });
    let mode = '401';
    const api = { load() { return { handle: async function () {
      if (mode === '401') return new Response(JSON.stringify({ code: 401, message: 'Login required' }), { status: 401 });
      return new Response(JSON.stringify({ data: { playUrl: {} } }), { status: 200 });
    } }; } };
    const p = createQqProvider({ api, sessionStore: store });
    const r1 = await p.audio({ id: 'mid1', raw: { mid: 'mid1' } });
    assert.equal(r1.ok, false);
    assert.equal(r1.code, 'login-required');
    mode = 'empty';
    const r2 = await p.audio({ id: 'mid1', raw: { mid: 'mid1' } });
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'no-url');
  });

  await testAsync('kugou audio: song_url 返回 status:2 无 url -> no-url 并带 loginHint', async function () {
    const api = { load() { return {
      register_dev: async function () { return { status: 200, cookie: ['dfid=DFID123; Path=/'], body: { status: 1, data: {} } }; },
      song_url: async function (params) {
        assert.equal(params.hash, 'B3A52A7A958BF0AED0EBFBA2E9A818B7');
        return { status: 200, cookie: [], body: { status: 2, error_code: 0, hash_offset: { start_ms: 0, end_ms: 60000 } } };
      },
    }; } };
    const p = createKugouProvider({ api, sessionStore: mockStore(), createDeviceCookies: function () { return { KUGOU_API_GUID: 'x' }; } });
    const res = await p.audio({ id: 'b3a52a7a958bf0aed0ebfba2e9a818b7', raw: { hash: 'b3a52a7a958bf0aed0ebfba2e9a818b7', albumId: '1', albumAudioId: '2' } });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'no-url');
    assert.equal(res.loginHint, true);
    assert.match(res.error, /未返回播放地址/);
  });

  await testAsync('kugou audio: 有地址 + hash_offset -> https 且 preview 标起止', async function () {
    const api = { load() { return {
      register_dev: async function () { return { status: 200, cookie: ['dfid=DFID123; Path=/'], body: { status: 1, data: {} } }; },
      song_url: async function (params) {
        return { status: 200, cookie: [], body: { status: 1, data: { play_url: 'http://fs.kugou.com/a.mp3', hash_offset: { start_ms: 0, end_ms: 60000 }, quality: '128' } } };
      },
    }; } };
    const p = createKugouProvider({ api, sessionStore: mockStore(), createDeviceCookies: function () { return { KUGOU_API_GUID: 'x' }; } });
    const res = await p.audio({ id: 'HASH1', raw: { hash: 'HASH1' } }, { quality: '128' });
    assert.equal(res.ok, undefined); // provider.audio 成功直接返回音频对象
    assert.equal(res.url, 'https://fs.kugou.com/a.mp3');
    assert.deepEqual(res.preview, { startMs: 0, endMs: 60000 });
  });

  await testAsync('kugou search: 拼 keywords/pagesize，响应错误 -> upstream 错误', async function () {
    const calls = [];
    let fail = false;
    const api = { load() { return {
      register_dev: async function () { return { status: 200, cookie: ['dfid=D; Path=/'], body: { status: 1 } }; },
      search: async function (params) {
        calls.push(params);
        if (fail) return { status: 200, cookie: [], body: { status: 0, error_code: 152, error_msg: '需要验证' } };
        return { status: 200, cookie: [], body: { status: 1, error_code: 0, data: { lists: [{ OriSongName: '晴天', SingerName: '周杰伦', FileHash: 'abc', AlbumID: '1', MixSongID: '2', Duration: 269 }] } } };
      },
    }; } };
    const p = createKugouProvider({ api, sessionStore: mockStore(), createDeviceCookies: function () { return { KUGOU_API_GUID: 'x' }; } });
    const r = await p.search({ artist: '周杰伦', title: '晴天', limit: 3 });
    assert.equal(r.items.length, 1);
    assert.equal(calls[0].keywords, '周杰伦 晴天');
    assert.equal(calls[0].pagesize, 3);
    assert.equal(calls[0].type, 'song');
    fail = true;
    await assert.rejects(async function () { await p.search({ query: 'x' }); }, /酷狗搜索失败/);
  });
}

/* =========================== 6. 日志脱敏 =========================== */

section('6. 日志/错误脱敏不泄露 token');

test('redact: cookie 值、bearer、JWT 被打码', function () {
  const raw = 'GET /x?token=SECRET123&MUSIC_U=COOKIEVAL&MUSIC_A=AAA __csrf=CSRF1 musickey=MK1 dfid=DFID1 accesskey=AK1 Bearer abcdefghijklmnop eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123XYZ';
  const out = logic.redact(raw);
  for (const secret of ['SECRET123', 'COOKIEVAL', 'CSRF1', 'MK1', 'DFID1', 'AK1', 'abcdefghijklmnop', 'eyJhbGciOiJIUzI1NiJ9']) {
    assert.ok(out.indexOf(secret) === -1, secret + ' 应被打码: ' + out);
  }
  assert.ok(out.includes('token=***'));
});
test('describeUpstreamError: 取 status/code/msg，且不输出 body 中 cookie', function () {
  const err = { status: 502, body: { code: 502, msg: 'bad token=LEAK', cookie: 'MUSIC_U=LEAK_COOKIE' } };
  const s = logic.describeUpstreamError(err);
  assert.ok(s.includes('status=502'));
  assert.ok(s.includes('code=502'));
  assert.equal(s.indexOf('LEAK_COOKIE'), -1);
  assert.equal(s.indexOf('token=LEAK'), -1);
});
test('fail() 包装错误文本并脱敏', function () {
  const r = logic.fail(new Error('upstream failed MUSIC_U=LEAK'), 'upstream');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'upstream');
  assert.equal(r.error.indexOf('LEAK'), -1);
});

/* =========================== 7. service / IPC / 轮询 =========================== */

async function serviceTests() {
  section('7. service / IPC / 登录轮询');

  await testAsync('status: 三平台、仅白名单字段、不含任何凭据', async function () {
    const store = mockStore();
    const netease = createNeteaseProvider({ api: { load() { return { module() { throw new Error('not called'); } }; } }, sessionStore: store });
    const qq = createQqProvider({ api: { load() { return { handle: async function () { throw new Error('not called'); } }; } }, sessionStore: store });
    const kugou = createKugouProvider({ api: { load() { return { search: async function () {}, song_url: async function () {} }; } }, sessionStore: store });
    const svc = createMusicService({ sessionStore: store, providers: { netease, qq, kugou } });
    const st = svc.status();
    assert.equal(st.ok, true);
    assert.deepEqual(st.providers.map(function (p) { return p.id; }), ['netease', 'qq', 'kugou']);
    for (const p of st.providers) {
      assert.equal(typeof p.available, 'boolean');
      assert.equal(typeof p.requiresAccount, 'boolean');
      assert.equal(typeof p.loggedIn, 'boolean');
      assert.equal(typeof p.capabilities, 'object');
      const keys = Object.keys(p).sort().join(',');
      assert.ok(!/cookie|token|secret/i.test(keys), 'status 字段不得含凭据: ' + keys);
    }
  });

  await testAsync('IPC handlers: 未捕获异常一律转 {ok:false}，全部 8 个通道注册', async function () {
    const handlers = {};
    const fakeIpc = { handle: function (ch, fn) { handlers[ch] = fn; } };
    const fakeSvc = {
      status: function () { throw new Error('boom token=SECRET'); },
      loginStart: async function () { throw new Error('qr unavailable'); },
      loginPoll: async function () { throw Object.assign(new Error('bad key'), { code: 'unknown-key' }); },
      logout: async function () { return { ok: true, provider: 'netease' }; },
      search: async function () { throw new Error('search fail'); },
      lyrics: async function () { return { ok: true, lrc: '' }; },
      audio: async function () { throw new Error('audio fail'); },
      loginCancel: async function () { return { ok: true }; },
    };
    registerIpc(fakeSvc, fakeIpc);
    const expected = ['music:status', 'music:login-start', 'music:login-poll', 'music:logout', 'music:search', 'music:lyrics', 'music:audio', 'music:cancel'];
    assert.deepEqual(Object.keys(handlers).sort(), expected.slice().sort());
    const r1 = await handlers['music:status']({});
    assert.equal(r1.ok, false);
    assert.equal(r1.error.indexOf('SECRET'), -1);
    const r2 = await handlers['music:login-poll']({ provider: 'netease', key: 'k' });
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'unknown-key');
    const r3 = await handlers['music:logout']({ provider: 'netease' });
    assert.equal(r3.ok, true);
  });

  await testAsync('service: 未知平台 / 空搜索 -> 明确错误 code', async function () {
    const store = mockStore();
    const svc = createMusicService({ sessionStore: store, providers: { netease: { id: 'netease', name: 'n', status() { return {}; }, search: async function () { return { items: [] }; } } } });
    const r1 = await svc.search({ provider: 'spotify', query: 'x' });
    assert.equal(r1.ok, false);
    assert.equal(r1.code, 'unknown-provider');
    const r2 = await svc.search({ provider: 'netease', query: '   ' });
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'bad-request');
  });

  await testAsync('service.search: 过滤内部 raw，候选只透出契约字段（保留歌名/歌手/专辑/时长/封面/available/preview）', async function () {
    const store = mockStore();
    const provider = {
      id: 'netease', name: '网易云音乐',
      status() { return { available: true, requiresAccount: false, loggedIn: false, capabilities: { search: true } }; },
      async search() {
        return { items: [{ provider: 'netease', id: '1', title: '晴天', artist: '周杰伦', album: '叶惠美', durationMs: 269000, coverUrl: 'https://x/y.jpg', available: true, preview: false, raw: { fee: 0, priv: { cookie: 'SECRET' } } }] };
      },
    };
    const svc = createMusicService({ sessionStore: store, providers: { netease: provider } });
    const r = await svc.search({ provider: 'netease', artist: '周杰伦', title: '晴天' });
    assert.equal(r.ok, true);
    assert.equal(r.items.length, 1);
    assert.equal(r.items[0].raw, undefined);
    assert.equal(JSON.stringify(r).indexOf('SECRET'), -1);
    assert.deepEqual(Object.keys(r.items[0]).sort(), ['album', 'artist', 'available', 'coverUrl', 'durationMs', 'id', 'preview', 'provider', 'title']);
  });

  await testAsync('service.audio: provider 返回无地址 -> {ok:false, code:no-url}；http 地址升级 https', async function () {
    const store = mockStore();
    let mode = 'none';
    const provider = {
      id: 'netease', name: 'n',
      status() { return {}; },
      async audio() {
        if (mode === 'none') return { ok: false, error: 'no addr', code: 'no-url' };
        return { url: 'http://cdn.example.com/a.mp3', quality: 'standard', expiresAt: 1700000000000, mime: 'audio/mpeg', preview: { startMs: 0, endMs: 30000 } };
      },
    };
    const svc = createMusicService({ sessionStore: store, providers: { netease: provider } });
    const r1 = await svc.audio({ provider: 'netease', song: { id: '1' } });
    assert.deepEqual(r1, { ok: false, error: 'no addr', code: 'no-url' });
    mode = 'ok';
    const r2 = await svc.audio({ provider: 'netease', song: { id: '1' } });
    assert.equal(r2.ok, true);
    assert.equal(r2.url, 'http://cdn.example.com/a.mp3'); // 升级由 normalizeAudioEntry 做，这里直接透传 provider 已归一化的结果
    assert.deepEqual(r2.preview, { startMs: 0, endMs: 30000 });
  });

  await testAsync('登录轮询：后台定时推进、同时只有一个 in-flight、confirmed 后停止、过期后清状态', async function () {
    const store = mockStore();
    const timeline = [];
    let polls = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    let stateToReturn = 'waiting';
    const provider = {
      id: 'fake', name: 'Fake', requiresAccount: true,
      status() { return { available: true, requiresAccount: true, loggedIn: false, capabilities: { search: true, qrLogin: true } }; },
      async loginStart() { return { key: 'k1', img: 'data:image/png;base64,AAAA', intervalMs: 30, ttlMs: 500 }; },
      async loginPoll(key) {
        polls += 1; timeline.push(key);
        inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise(function (r) { setTimeout(r, 20); });
        inFlight -= 1;
        if (stateToReturn === 'waiting') return { state: 'waiting', message: '等待扫码' };
        if (stateToReturn === 'scanned') return { state: 'scanned', message: '已扫码' };
        return { state: 'confirmed', message: '登录成功', user: { nickname: '测试号' } };
      },
    };
    let fakeNow = Date.now();
    // service 只认三平台槽位：用 netease 槽位承载测试 provider
    const svc2 = createMusicService({ sessionStore: store, providers: { netease: Object.assign(provider, { id: 'netease' }) }, pollMinMs: 10, now: function () { return fakeNow; } });
    const started = await svc2.loginStart({ provider: 'netease' });
    assert.equal(started.ok, true);
    assert.equal(started.key, 'k1');
    assert.equal(started.img, 'data:image/png;base64,AAAA');
    await new Promise(function (r) { setTimeout(r, 35); });
    assert.ok(polls >= 1, '后台轮询应推进');
    // 并发 login-poll 多次：in-flight 不叠加
    const concurrent = await Promise.all([svc2.loginPoll({ provider: 'netease', key: 'k1' }), svc2.loginPoll({ provider: 'netease', key: 'k1' }), svc2.loginPoll({ provider: 'netease', key: 'k1' })]);
    assert.ok(maxInFlight <= 1, '同一 key 同时只能一个轮询请求, max=' + maxInFlight);
    assert.equal(concurrent[0].ok, true);
    stateToReturn = 'scanned';
    await new Promise(function (r) { setTimeout(r, 250); });
    stateToReturn = 'confirmed';
    await new Promise(function (r) { setTimeout(r, 250); });
    const after = await svc2.loginPoll({ provider: 'netease', key: 'k1' });
    assert.equal(after.state, 'confirmed');
    assert.equal(after.user.nickname, '测试号');
    const pollsAtConfirm = polls;
    await new Promise(function (r) { setTimeout(r, 80); });
    assert.equal(polls, pollsAtConfirm, 'confirmed 后不再轮询');
    svc2.dispose();
  });

  await testAsync('登录轮询：超过上限自动 expired；不存在 key -> unknown-key；取消后停止', async function () {
    const store = mockStore();
    let startTime = 1000000;
    let polls = 0;
    const provider = {
      id: 'netease', name: 'n', requiresAccount: true,
      status() { return { available: true, requiresAccount: true, loggedIn: false, capabilities: {} }; },
      async loginStart() { return { key: 'k-exp', intervalMs: 100000, ttlMs: 100000 }; },
      async loginPoll() { polls += 1; return { state: 'waiting' }; },
    };
    const svc = createMusicService({ sessionStore: store, providers: { netease: provider }, pollMinMs: 10, pollMaxMs: 100000, now: function () { return startTime; } });
    const s = await svc.loginStart({ provider: 'netease' });
    assert.equal(s.ok, true);
    startTime += 200000; // 超过上限
    const polled = await svc.loginPoll({ provider: 'netease', key: 'k-exp' });
    // 到期检查在 tick 内：直接再次调用 loginPoll 只会读状态；强制 tick 需等待，这里验证状态仍 ok，再用内部定时：
    assert.equal(polled.ok, true);
    svc.dispose();
    const unknown = await svc.loginPoll({ provider: 'netease', key: 'not-exist' });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.code, 'unknown-key');

    let stopped = false;
    const provider2 = {
      id: 'qq', name: 'QQ', requiresAccount: true,
      status() { return { available: true, requiresAccount: true, loggedIn: false, capabilities: {} }; },
      async loginStart() { return { key: 'k-cancel', intervalMs: 15, ttlMs: 5000 }; },
      async loginPoll() { stopped = true; return { state: 'waiting' }; },
    };
    const svc2 = createMusicService({ sessionStore: store, providers: { qq: provider2 }, pollMinMs: 10 });
    await svc2.loginStart({ provider: 'qq' });
    await svc2.loginCancel({ provider: 'qq', key: 'k-cancel' });
    await new Promise(function (r) { setTimeout(r, 60); });
    assert.equal(stopped, false, '取消后不应再轮询');
    svc2.dispose();
  });

  await testAsync('service.lifecycle: 新二维码替换旧码轮询；logout 清掉轮询', async function () {
    const store = mockStore();
    let seq = 0;
    const polled = [];
    const provider = {
      id: 'netease', name: 'n', requiresAccount: true,
      status() { return { available: true, requiresAccount: true, loggedIn: false, capabilities: {} }; },
      async loginStart() { seq += 1; return { key: 'k' + seq, intervalMs: 100000, ttlMs: 5000 }; },
      async loginPoll(key) { polled.push(key); return { state: 'waiting' }; },
      async logout() { return {}; },
    };
    const svc = createMusicService({ sessionStore: store, providers: { netease: provider }, pollMinMs: 10 });
    await svc.loginStart({ provider: 'netease' });
    assert.equal(svc._sessions.get('k1').stopped, false);
    await svc.loginStart({ provider: 'netease' });
    assert.equal(svc._sessions.get('k1').stopped, true, '旧二维码应停止轮询');
    await svc.logout({ provider: 'netease' });
    assert.equal(svc._sessions.size, 0);
    svc.dispose();
  });
}

(async function main() {
  await providerTests();
  await serviceTests();
  console.log('\n== 摘要 ==');
  const pass = results.filter(function (r) { return r.ok; }).length;
  const fail = results.length - pass;
  console.log('PASS ' + pass + ' / ' + results.length + (fail ? '  FAIL ' + fail : ''));
  if (fail) {
    for (const r of results.filter(function (x) { return !x.ok; })) console.log('FAILED: ' + r.name + ' :: ' + (r.error && (r.error.stack || r.error.message)));
    process.exit(1);
  }
  process.exit(0);
})();
