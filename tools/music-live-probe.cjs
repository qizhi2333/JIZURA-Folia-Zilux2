#!/usr/bin/env node
/*
 * 临时探针：匿名请求网易云 / QQ 音乐，确认真实响应形状（不登录、不保存任何凭据、不下载音频）。
 * 用法：node tools/music-live-probe.cjs [netease|qq]
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const which = process.argv[2] || 'all';

function short(value, limit = 500) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s && s.length > limit ? s.slice(0, limit) + '…' : s;
}

async function probeNetease() {
  const pkg = path.join(ROOT, 'node_modules', '@neteasecloudmusicapienhanced', 'api');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-netease-probe-'));
  fs.writeFileSync(path.join(tmp, 'anonymous_token'), '', 'utf-8');
  const origTmp = os.tmpdir;
  os.tmpdir = () => tmp;
  let request;
  try {
    request = require(path.join(pkg, 'util', 'request'));
  } finally {
    os.tmpdir = origTmp;
  }
  const util = require(path.join(pkg, 'util', 'index'));
  global.deviceId = '0'.repeat(32);
  global.cnIp = util.generateRandomChineseIP();
  const mod = (name) => require(path.join(pkg, 'module', name + '.js'));
  const base = { cookie: {}, timeout: 15000, randomCNIP: false };
  try {
    const r = await mod('cloudsearch')({ ...base, keywords: '周杰伦 晴天', type: 1, limit: 3, offset: 0 }, request);
    console.log('[netease] search status', r.status, 'code', r.body && r.body.code, 'songs', r.body?.result?.songs?.length);
    const first = r.body?.result?.songs?.[0];
    if (first) {
      console.log('[netease] song keys', Object.keys(first).join(','));
      console.log('[netease] song sample', short(first, 1100));
      try {
        const l = await mod('lyric_new')({ ...base, id: first.id }, request);
        console.log('[netease] lyric_new keys', Object.keys(l.body || {}).join(','),
          'lrc', (l.body?.lrc?.lyric || '').length, 'yrc', (l.body?.yrc?.lyric || '').length,
          'tlyric', (l.body?.tlyric?.lyric || '').length, 'romalrc', (l.body?.romalrc?.lyric || '').length,
          'ytlrc', (l.body?.ytlrc?.lyric || '').length, 'yromalrc', (l.body?.yromalrc?.lyric || '').length);
        if (l.body?.yrc?.lyric) console.log('[netease] yrc sample', short(l.body.yrc.lyric, 280));
      } catch (e) {
        console.log('[netease] lyric_new error', e && e.status, short(e && (e.body || e.message), 300));
      }
      try {
        const l2 = await mod('lyric')({ ...base, id: first.id }, request);
        const b = l2.body || {};
        console.log('[netease] lyric legacy keys', Object.keys(b).join(','),
          'lrc', (b.lrc?.lyric || '').length, 'yrc', (b.yrc?.lyric || '').length,
          'tlyric', (b.tlyric?.lyric || '').length, 'romalrc', (b.romalrc?.lyric || '').length,
          'klyric', (b.klyric?.lyric || '').length);
      } catch (e) {
        console.log('[netease] lyric legacy error', e && e.status, short(e && (e.body || e.message), 300));
      }
      for (const [label, fn] of [
        ['url_v1 standard', () => mod('song_url_v1')({ ...base, id: first.id, level: 'standard' }, request)],
        ['url_v1 exhigh', () => mod('song_url_v1')({ ...base, id: first.id, level: 'exhigh' }, request)],
        ['url legacy 128k', () => mod('song_url')({ ...base, id: first.id, br: 128000 }, request)],
      ]) {
        try {
          const a = await fn();
          const d = (a.body && a.body.data && a.body.data[0]) || {};
          console.log('[netease] audio', label, 'code', a.body && a.body.code, 'hasUrl', Boolean(d.url),
            'host', d.url ? new URL(d.url).host : '-', 'type', d.type, 'br', d.br, 'size', d.size,
            'fee', d.fee, 'level', d.level, 'freeTrialInfo', short(d.freeTrialInfo, 120), 'expi', d.expi);
        } catch (e) {
          console.log('[netease] audio', label, 'error', e && e.status, short(e && (e.body || e.message), 260));
        }
      }
    }
  } catch (e) {
    console.log('[netease] probe error', e && e.status, short(e && (e.body || e.message), 320));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

async function probeQq() {
  const sl = require(path.join(ROOT, 'node_modules', '@yakult-green-tea', 'qq-music-api', 'dist', 'src', 'serverless', 'index.js'));
  const secret = crypto.randomBytes(32).toString('hex');
  const env = { QQ_SESSION_SECRET: secret, QQ_DISABLE_UPDATE_CHECK: 'true' };
  const call = async (url) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await sl.handleRequest(new Request('http://local' + url), env);
      const text = await res.text();
      let body;
      try { body = JSON.parse(text); } catch { body = text; }
      return { status: res.status, body };
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const r = await call('/search?keyword=' + encodeURIComponent('周杰伦 晴天') + '&type=song&limit=3&page=1');
    console.log('[qq] search status', r.status, 'keys', r.body && Object.keys(r.body).join(','), 'total', r.body?.total, 'items', r.body?.items?.length);
    const item = r.body?.items?.[0];
    if (item) {
      console.log('[qq] item keys', Object.keys(item).join(','));
      console.log('[qq] item sample', short(item, 1500));
      const mid = item.mid || item.songmid;
      if (mid) {
        const l = await call('/getLyric?songmid=' + encodeURIComponent(mid) + '&trans=1');
        console.log('[qq] lyric status', l.status, 'keys', l.body && Object.keys(l.body).join(','),
          'respKeys', l.body?.response && Object.keys(l.body.response).join(','),
          'lyric', (l.body?.response?.lyric || '').length, 'trans', (l.body?.response?.trans || '').length,
          'qrc', (l.body?.response?.qrc || '').length);
        if (l.body?.response?.lyric) console.log('[qq] lyric sample', short(l.body.response.lyric, 260));
        const a = await call('/getMusicPlay/' + encodeURIComponent(mid) + '?quality=128');
        console.log('[qq] audio anon status', a.status, short(a.body, 320));
      }
    }
    const k = await call('/login/qr/key?channel=qq');
    console.log('[qq] qr key status', k.status, short(k.body, 220));
    try {
      const c = await sl.handleRequest(new Request('http://local/getMusicPlay/' + encodeURIComponent(item.mid) + '?quality=128'), env);
      const txt = await c.text();
      console.log('[qq] audio anon (raw Request) status', c.status, short(txt, 320));
    } catch (e) { console.log('[qq] audio raw err', e.message); }
  } catch (e) {
    console.log('[qq] probe error', e && e.message, e && e.cause && e.cause.message);
  }
}

async function probeKugou() {
  process.env.platform = 'lite';
  const api = require(path.join(ROOT, 'node_modules', 'kugoumusicapi'));
  const crypto = require('node:crypto');
  const guid = crypto.randomUUID().replace(/-/g, '').toUpperCase();
  const digest = crypto.createHash('md5').update(guid).digest('hex');
  const cookie = {
    KUGOU_API_PLATFORM: 'lite',
    KUGOU_API_GUID: guid,
    KUGOU_API_MID: BigInt('0x' + digest).toString(10),
    KUGOU_API_DEV: crypto.randomBytes(5).toString('hex').toUpperCase(),
    KUGOU_API_MAC: Array.from(crypto.randomBytes(6)).map((v) => v.toString(16).padStart(2, '0')).join(':').toUpperCase(),
    KUGOU_API_WEBGL: BigInt('0x' + crypto.randomBytes(8).toString('hex')).toString(10),
  };
  const call = (name, params = {}) => Promise.race([
    api[name]({ ...params, cookie: { ...cookie } }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 20000)),
  ]);
  try {
    const reg = await call('register_dev');
    console.log('[kugou] register_dev status', reg.status, 'body.status', reg.body && reg.body.status, 'body.errcode', reg.body && reg.body.errcode,
      'body keys', reg.body && Object.keys(reg.body).join(','), 'cookie keys', (reg.cookie || []).map((c) => String(c).split('=')[0]).join(','));
    let dfid = '';
    for (const c of reg.cookie || []) { const m = /^dfid=([^;]+)/.exec(String(c)); if (m) dfid = m[1]; }
    if (reg.body && reg.body.data && reg.body.data.dfid) dfid = reg.body.data.dfid;
    if (dfid) cookie.dfid = dfid;
    console.log('[kugou] got dfid', Boolean(dfid));

    const qrk = await call('login_qr_key');
    console.log('[kugou] qr key status', qrk.status, 'keys', qrk.body && Object.keys(qrk.body).join(','), 'data keys', qrk.body && qrk.body.data && Object.keys(qrk.body.data).join(','), 'status', qrk.body && qrk.body.status);
    const key = qrk.body && qrk.body.data && (qrk.body.data.qrcode || qrk.body.data.key || qrk.body.data.qrkey);
    console.log('[kugou] qr key present', Boolean(key));
    if (key) {
      const qrc = await call('login_qr_create', { key, qrimg: true });
      console.log('[kugou] qr create', JSON.stringify(qrc.body).slice(0, 180));
      const qrchk = await call('login_qr_check', { key, qrcode: key });
      console.log('[kugou] qr check status', qrchk.status, 'body.status', qrchk.body && qrchk.body.status, 'data.status', qrchk.body && qrchk.body.data && qrchk.body.data.status);
    }

    const s = await call('search', { keywords: '周杰伦 晴天', type: 'song', page: 1, pagesize: 3 });
    console.log('[kugou] search status', s.status, 'error_code', s.body && s.body.error_code, 'status field', s.body && s.body.status,
      'body keys', s.body && Object.keys(s.body).join(','), 'data keys', s.body && s.body.data && Object.keys(s.body.data).join(','));
    const list = (s.body && s.body.data && (s.body.data.info || s.body.data.lists)) || [];
    console.log('[kugou] list len', list.length);
    const first = list[0];
    if (first) {
      console.log('[kugou] item keys', Object.keys(first).join(','));
      console.log('[kugou] item sample', short(first, 1600));
      const sl = await call('search_lyric', { keywords: '晴天 周杰伦', hash: first.hash || first.FileHash, duration: (first.duration || first.Duration) * 1000, man: 'yes' });
      console.log('[kugou] search_lyric status', sl.status, 'body keys', sl.body && Object.keys(sl.body).join(','), 'candidates', sl.body && sl.body.candidates && sl.body.candidates.length);
      const cand = sl.body && sl.body.candidates && sl.body.candidates[0];
      if (cand) {
        console.log('[kugou] lyric candidate keys', Object.keys(cand).join(','), 'id', cand.id, 'accesskey?', Boolean(cand.accesskey));
        const lrc = await call('lyric', { id: cand.id, accesskey: cand.accesskey, fmt: 'lrc', decode: true });
        console.log('[kugou] lyric lrc status', lrc.status, 'body keys', lrc.body && Object.keys(lrc.body).join(','), 'contenttype', lrc.body && lrc.body.contenttype, 'decoded len', (lrc.body && lrc.body.decodeContent || '').length);
        if (lrc.body && lrc.body.decodeContent) console.log('[kugou] lyric sample', short(lrc.body.decodeContent, 240));
        const krc = await call('lyric', { id: cand.id, accesskey: cand.accesskey, fmt: 'krc', decode: true });
        console.log('[kugou] lyric krc status', krc.status, 'decoded len', (krc.body && krc.body.decodeContent || '').length, krc.body && krc.body.contenttype);
        if (krc.body && krc.body.decodeContent) console.log('[kugou] krc head', JSON.stringify(krc.body.decodeContent.slice(0, 360)));
        if (lrc.body && lrc.body.decodeContent) console.log('[kugou] lrc head', JSON.stringify(lrc.body.decodeContent.slice(0, 360)));
      }
      const a = await call('song_url', { hash: first.hash || first.FileHash, album_id: first.album_id || first.AlbumID, album_audio_id: first.album_audio_id || first.MixSongID || first.Audioid || first.EMixSongID, quality: 128 });
      console.log('[kugou] audio raw body', short(a.body, 700));
      const ad = a.body && a.body.data;
      console.log('[kugou] audio status', a.status, 'body.status', a.body && a.body.status, 'body.errcode', a.body && a.body.errcode,
        'has url', Boolean(a.body && a.body.url), 'data has url', Boolean(ad && ad.url), 'data keys', ad && Object.keys(ad).join(','));
      if (a.body && a.body.url) console.log('[kugou] audio url host', new URL(a.body.url).host, 'api host', a.body.url.startsWith('http://') ? 'http' : 'https');
      if (ad && ad.play_url) console.log('[kugou] audio play_url host', new URL(ad.play_url).host);
    }
  } catch (e) {
    console.log('[kugou] probe error', e && (e.message || JSON.stringify(e).slice(0, 300)));
  }
}

(async () => {
  if (which === 'all' || which === 'netease') await probeNetease();
  if (which === 'all' || which === 'qq') await probeQq();
  if (which === 'all' || which === 'kugou') await probeKugou();
  process.exit(0);
})();
