#!/usr/bin/env node
/*
 * tools/music-live-smoke.cjs — 用正式 provider 层匿名联网实测（不登录、不落任何凭据）
 *
 * 用法：node tools/music-live-smoke.cjs [netease|qq|kugou|all]
 * 输出只打印结构摘要（数量、字段名、布尔值、主机名、时长），不打印 URL 查询串/cookie/token。
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const { createMusicService } = require(path.join(ROOT, 'desktop', 'music', 'index.cjs'));

const which = process.argv[2] || 'all';

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-music-smoke-'));
  const key = crypto.randomBytes(32);
  return {
    dir,
    save(id, session) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(JSON.stringify(session), 'utf8'), c.final()]);
      fs.writeFileSync(path.join(dir, id + '.json'), Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'));
      return { saved: true };
    },
    load() { return { found: false }; },
    remove(id) { try { fs.unlinkSync(path.join(dir, id + '.json')); } catch (e) {} return { removed: true }; },
    exists(id) { return fs.existsSync(path.join(dir, id + '.json')); },
    cleanup() { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} },
  };
}

function hostOf(url) { try { return new URL(url).host; } catch (e) { return '?'; } }
function paramKeys(url) { try { return Array.from(new URL(url).searchParams.keys()).join(','); } catch (e) { return ''; } }
function shape(v) {
  if (Array.isArray(v)) return 'array(' + v.length + ')';
  if (v && typeof v === 'object') return '{' + Object.keys(v).join(',') + '}';
  return typeof v;
}

async function run(onProvider) {
  const store = makeStore();
  const svc = createMusicService({ sessionStore: store, logger: { warn: function () {}, log: function () {}, error: function () {} } });
  try {
    const st = svc.status();
    for (const p of st.providers) {
      console.log('[' + p.id + '] status available=' + p.available + ' loggedIn=' + p.loggedIn + ' requiresAccount=' + p.requiresAccount +
        ' caps={' + Object.keys(p.capabilities).filter(function (k) { return p.capabilities[k] === true; }).join(',') + '}' + (p.error ? ' error=' + p.error : ''));
    }
    const ids = which === 'all' ? ['netease', 'qq', 'kugou'] : [which];
    for (const id of ids) {
      if (onProvider) await onProvider(id, svc);
      console.log('\n===== ' + id + ' =====');
      // 1) search
      let items = [];
      try {
        const t0 = Date.now();
        const s = await svc.search({ provider: id, artist: '周杰伦', title: '晴天', limit: 3 });
        console.log('search ok=' + s.ok + ' items=' + (s.items ? s.items.length : 0) + ' query=' + (s.query || '') + ' ms=' + (Date.now() - t0) + (s.ok ? '' : ' error=' + s.error + ' code=' + s.code));
        if (s.ok && s.items.length) {
          items = s.items;
          const it = items[0];
          console.log('  first: id-prefix=' + String(it.id).slice(0, 6) + ' title=' + it.title + ' artist=' + it.artist + ' album=' + it.album +
            ' durationMs=' + it.durationMs + ' available=' + it.available + ' preview=' + it.preview + ' cover=' + Boolean(it.coverUrl));
        }
      } catch (e) { console.log('search threw: ' + e.message); }
      if (!items.length) { console.log('  (no items; skip lyrics/audio)'); continue; }

      // 2) lyrics
      try {
        const t0 = Date.now();
        const l = await svc.lyrics({ provider: id, song: items[0] });
        console.log('lyrics ok=' + l.ok + ' lrcLen=' + (l.lrc || '').length + ' translationLen=' + (l.translation || '').length +
          ' romanizationLen=' + (l.romanization || '').length + ' wordByWordLen=' + (l.wordByWord || '').length + ' lines=' + (l.lyrics ? l.lyrics.length : 0) +
          ' ms=' + (Date.now() - t0) + (l.ok ? '' : ' error=' + l.error + ' code=' + l.code));
        if (l.ok && l.lyrics && l.lyrics.length) {
          const line = l.lyrics[0];
          console.log('  first line: startMs=' + line.startMs + ' endMs=' + line.endMs + ' hasWords=' + Array.isArray(line.words) + ' textLen=' + (line.text || '').length);
        }
      } catch (e) { console.log('lyrics threw: ' + e.message); }

      // 3) audio
      try {
        const t0 = Date.now();
        let pick = items[0];
        if (id === 'netease') {
          // 多条候选逐个试地址（最多前 5 条），验证 preview 标记在真实响应上有效
          for (const candidate of items.slice(0, 5)) {
            const a = await svc.audio({ provider: id, song: candidate, quality: 'standard' });
            if (a.ok) { pick = candidate; console.log('audio ok=true host=' + hostOf(a.url) + ' https=' + String(a.url).startsWith('https://') + ' quality=' + a.quality +
              ' mime=' + (a.mime || '-') + ' expiresAt=' + Boolean(a.expiresAt) + ' preview=' + (a.preview ? a.preview.startMs + '-' + a.preview.endMs : 'none') + ' pick=' + pick.title + '/' + pick.artist + ' ms=' + (Date.now() - t0)); break; }
            console.log('audio candidate no-url: ' + a.code + ' ' + a.error + ' pick=' + candidate.title + '/' + candidate.artist);
          }
        } else {
        const a = await svc.audio({ provider: id, song: pick, quality: id === 'qq' || id === 'kugou' ? '128' : 'standard' });
        if (a.ok) {
          console.log('audio ok=true host=' + hostOf(a.url) + ' https=' + String(a.url).startsWith('https://') + ' queryKeys=[' + paramKeys(a.url) + '] quality=' + a.quality +
            ' mime=' + (a.mime || '-') + ' expiresAt=' + Boolean(a.expiresAt) + ' preview=' + (a.preview ? a.preview.startMs + '-' + a.preview.endMs : 'none') + ' ms=' + (Date.now() - t0));
        } else {
          console.log('audio ok=false code=' + a.code + ' loginHint=' + Boolean(a.loginHint) + ' error=' + a.error + ' ms=' + (Date.now() - t0));
        }
        }
      } catch (e) { console.log('audio threw: ' + e.message); }

      // 4) login-start (只取二维码信息，不打印二维码与 key；结束后取消)
      if (process.argv.indexOf('--no-qr') === -1) {
        try {
          const t0 = Date.now();
          const qr = await svc.loginStart({ provider: id });
          console.log('loginStart ok=' + qr.ok + ' key?=' + Boolean(qr.key) + ' img?=' + Boolean(qr.img) + ' url?=' + Boolean(qr.url) +
            ' intervalMs=' + qr.intervalMs + ' ttlMs=' + qr.ttlMs + ' ms=' + (Date.now() - t0) + (qr.ok ? '' : ' error=' + qr.error + ' code=' + qr.code));
          if (qr.ok) {
            // 等一小会儿让一次后台轮询发生，然后读状态（不重复触发）
            await new Promise(function (r) { setTimeout(r, 3500); });
            const poll = await svc.loginPoll({ provider: id, key: qr.key });
            console.log('loginPoll ok=' + poll.ok + ' state=' + poll.state + ' attempts=' + poll.attempts + ' hasUser=' + Boolean(poll.user));
            await svc.loginCancel({ provider: id, key: qr.key });
          }
        } catch (e) { console.log('loginStart threw: ' + e.message); }
      }
    }
  } finally {
    svc.dispose();
    store.cleanup();
  }
}

run().then(function () { process.exit(0); }, function (e) { console.log('smoke fatal: ' + (e && e.message)); process.exit(1); });
