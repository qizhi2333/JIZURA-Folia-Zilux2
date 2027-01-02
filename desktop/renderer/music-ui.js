/* ============================================================================
 * desktop/renderer/music-ui.js — 音乐平台导入面板（仿 Folia 的“输入歌手/歌名→自动带入”）
 * ----------------------------------------------------------------------------
 * 依赖 window.jzNative.music（preload）与 window.NT / JIZURA_APP。
 * 功能：平台标签（网易云/QQ/酷狗，状态点）→ 扫码登录（JIZURA 自有会话）→ 搜索（歌手 + 歌名）→
 *      候选列表（时长/专辑/试听标记）→ 「预览歌词」→ 「导入到时间轴」：
 *        1) 创建/追加音频片段（若平台返回可用音频地址；试听片段按 preview 起止导入并标注）
 *        2) 把歌词（LRC/逐词时间）生成为 lyric 片段（在音频片段起点处对齐）
 *        3) 若没有可用音频地址：只导入歌词片段，并明确提示“仅歌词”。
 * 说明：音频地址由主进程返回；渲染层只把地址转换成可读取的 ArrayBuffer（fetch），再 J.analyzeAudio 解码。
 *      试听片段只导入平台给出的片段区间，不拼接、不缓存成整首。
 * ========================================================================== */
(function (global) {
  'use strict';
  var doc = global.document; if (!doc) return;
  var $ = function (id) { return doc.getElementById(id); };
  function A() { return global.JIZURA_APP; }
  function NT() { return global.NT; }
  var S = {
    providers: [], provider: 'netease', tab: 'search',
    artist: '', title: '', query: '',
    searching: false, candidates: [], selected: -1,
    lyrics: null, lyricsSong: null,
    importing: false, importToken: 0, login: null, pollTimer: 0, error: '', notice: ''
  };
  var modal = null;
  function bridge() { return global.jzNative && global.jzNative.music; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#34;', "'": '&#39;' }[c]; }); }
  function fmtDur(ms) { var s = Math.round((ms || 0) / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

  function ensureModal() {
    if (modal && modal.isConnected) return modal;
    var m = doc.createElement('div'); m.className = 'nt-modal-mask'; m.id = 'ntMusicModal';
    m.innerHTML = [
      '<div class="nt-modal nt-music-modal" role="dialog" aria-label="音乐平台导入">',
      '  <div class="nt-modal-head"><h3>🎵 音乐平台导入</h3><span class="nt-sub">输入歌手 / 歌名 → 搜索候选 → 选择后自动带入歌词与音频</span><button class="nt-x" id="ntMusX" title="关闭">×</button></div>',
      '  <div class="nt-modal-body">',
      '    <div class="ntm-topbar">',
      '      <label class="ntm-field"><span class="ntm-lab">音乐平台</span><select id="ntMusProvider" class="ntm-select" aria-label="选择音乐平台"></select></label>',
      '      <div id="ntMusAccount" class="ntm-account"></div>',
      '    </div>',
      '    <div id="ntMusLogin" class="ntm-login-panel" hidden></div>',
      '    <div id="ntMusPanel">',
      '      <div class="ntm-search">',
      '        <input id="ntMusArtist" type="text" placeholder="歌手（可选）" autocomplete="off">',
      '        <input id="ntMusTitle" type="text" placeholder="歌名 / 关键词" autocomplete="off">',
      '        <button class="nt-btn2 primary" id="ntMusGo">搜索</button>',
      '      </div>',
      '      <div class="nt-row" id="ntMusStatusRow"><span class="nt-note" id="ntMusStatus"></span></div>',
      '      <div id="ntMusCandidates" class="ntm-candidates"></div>',
      '      <div id="ntMusLyricBox" class="ntm-lyricbox" hidden><div class="nt-row"><b class="ntm-seltitle" id="ntMusSelTitle"></b><span class="nt-note" id="ntMusSelMeta"></span><span style="flex:1"></span><button class="nt-btn2" id="ntMusPreview">查看歌词</button></div><div class="nt-lyric-preview" id="ntMusLyricPrev"></div></div>',
      '    </div>',
      '  </div>',
      '  <div class="nt-modal-foot"><span class="nt-note" id="ntMusHint">仅使用你在 JIZURA 内登录的会话；试听片段会按试听导入。</span><span class="nt-spacer"></span><button class="nt-btn2" id="ntMusClose">取消</button><button class="nt-btn2 primary" id="ntMusImport" disabled>导入到时间轴</button></div>',
      '</div>'
    ].join('\n');
    doc.body.appendChild(m); modal = m; bind(m); return m;
  }
  function bind(m) {
    $('ntMusX').addEventListener('click', closeModal); $('ntMusClose').addEventListener('click', closeModal);
    $('ntMusGo').addEventListener('click', doSearch);
    $('ntMusTitle').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSearch(); });
    $('ntMusArtist').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSearch(); });
    $('ntMusImport').addEventListener('click', doImport);
    $('ntMusPreview').addEventListener('click', function () { if (S.lyrics) showLyrics(S.lyrics); else fetchLyrics(); });
    m.addEventListener('click', function (e) { if (e.target === m) closeModal(); });
    $('ntMusProvider').addEventListener('change', function (e) {
      S.provider = e.target.value || S.provider;
      S.candidates = []; S.selected = -1; S.lyrics = null; S.lyricsSong = null;
      stopLoginPoll();
      var lp = $('ntMusLogin'); if (lp) { lp.hidden = true; lp.innerHTML = ''; }
      $('ntMusCandidates').innerHTML = '';
      $('ntMusLyricBox').hidden = true;
      $('ntMusImport').disabled = true;
      $('ntMusHint').textContent = '仅使用你在 JIZURA 内登录的会话；试听片段会按试听导入。';
      renderAccount(); renderProvidersInfo();
    });
    m.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('[data-mus-act]'); if (!b) return;
      var act = b.dataset.musAct;
      if (act === 'login') startLogin();
      else if (act === 'logout') doLogout();
      else if (act === 'close-login') { stopLoginPoll(); cancelMusicSideEffects(); var lp = $('ntMusLogin'); if (lp) { lp.hidden = true; lp.innerHTML = ''; } }
    });
  }
  function cancelMusicSideEffects() {
    var b = bridge();
    if (!b) return;
    try { if (typeof b.cancelAudioDownload === 'function') b.cancelAudioDownload(); } catch (e) {}
    try { if (typeof b.cancel === 'function') b.cancel({ provider: S.provider }); } catch (e) {}
  }
  function closeModal() {
    stopLoginPoll();
    cancelMusicSideEffects();
    if (S.importing) {
      S.importToken = (S.importToken || 0) + 1;
      S.importing = false;
      if ($('ntMusImport')) $('ntMusImport').disabled = true;
      if ($('ntMusHint')) $('ntMusHint').textContent = '已取消导入';
    }
    if (modal) modal.style.display = 'none';
  }
  function openModal() {
    var m = ensureModal(); m.style.display = 'flex';
    if (!bridge()) { $('ntMusStatus').textContent = '当前环境没有音乐平台桥（仅内置桌面版可用）'; return; }
    loadStatus();
  }
  function loadStatus() {
    bridge().status().then(function (r) {
      if (!r || !r.ok) { $('ntMusStatus').textContent = (r && r.error) || '平台不可用'; return; }
      S.providers = r.providers || [];
      /* 若当前选中的平台不在列表里（例如被禁用），回退到第一个可用平台 */
      if (!S.providers.some(function (p) { return p.id === S.provider; })) {
        var firstOk = S.providers.find(function (p) { return p.available; }) || S.providers[0];
        if (firstOk) S.provider = firstOk.id;
      }
      renderProviderSelect(); renderAccount(); renderProvidersInfo();
    }).catch(function (e) { $('ntMusStatus').textContent = '状态查询失败：' + (e && e.message || e); });
  }
  /* 平台下拉：所有平台收进一个选项框 */
  function renderProviderSelect() {
    var sel = $('ntMusProvider'); if (!sel) return;
    var html = '';
    S.providers.forEach(function (p) {
      var mark = !p.available ? '（不可用）' : (p.loggedIn ? (p.user && p.user.nickname ? ' · ' + p.user.nickname : ' · 已登录') : '');
      html += '<option value="' + esc(p.id) + '"' + (p.id === S.provider ? ' selected' : '') + '>' + esc(p.name || p.id) + esc(mark) + '</option>';
    });
    sel.innerHTML = html;
    sel.value = S.provider;
  }
  /* 账号栏：昵称 + 退出登录 / 扫码登录 */
  function renderAccount() {
    var box = $('ntMusAccount'); if (!box) return;
    var p = providerInfo();
    if (!p) { box.innerHTML = ''; return; }
    if (!p.available) {
      box.innerHTML = '<span class="ntm-user"><span class="ntm-dot bad"></span>此平台组件不可用</span>';
      return;
    }
    if (p.loggedIn) {
      var nick = (p.user && p.user.nickname) ? esc(p.user.nickname) : '已登录';
      box.innerHTML = '<span class="ntm-user" title="当前账号只保存在本机，加密存储"><span class="ntm-dot ok"></span>已登录：<b>' + nick + '</b></span>' +
        '<button type="button" class="nt-btn2 danger" data-mus-act="logout" id="ntMusLogout" title="退出当前平台账号并清除本机保存的会话">退出登录</button>';
    } else {
      box.innerHTML = '<span class="ntm-user"><span class="ntm-dot warn"></span>未登录</span>' +
        '<button type="button" class="nt-btn2" data-mus-act="login" id="ntMusLoginStart" title="用手机 App 扫码登录当前平台">扫码登录</button>';
    }
  }
  function doLogout() {
    var p = providerInfo(); if (!p) return;
    stopLoginPoll();
    var lp = $('ntMusLogin'); if (lp) { lp.hidden = true; lp.innerHTML = ''; }
    var box = $('ntMusAccount'); if (box) box.innerHTML = '<span class="ntm-user"><span class="nt-spinner"></span>正在退出 ' + esc(p.name || p.id) + '…</span>';
    bridge().logout(S.provider).then(function (r) {
      if (!r || !r.ok) { toast('退出登录失败：' + ((r && r.error) || '未知')); }
      return loadStatus();
    }).then(function () {
      var p2 = providerInfo();
      toast('已退出 ' + ((p2 && p2.name) || p.name || p.id));
    }).catch(function (e) { toast('退出登录失败：' + (e && e.message || e)); loadStatus(); });
  }
  function providerInfo() { return S.providers.find(function (p) { return p.id === S.provider; }) || null; }
  function renderProvidersInfo() {
    var p = providerInfo(); if (!p) return;
    var txt = '';
    if (!p.available) txt = '此平台组件未安装或不可用';
    else if (p.loggedIn) txt = '已登录' + (p.user && p.user.nickname ? '：' + p.user.nickname : '') + ' · 可搜索并导入完整音频与歌词';
    else if (p.id === 'qishui') txt = '未登录 · 汽水音乐播放地址需要先扫码登录（搜索与歌词不登录也能用）';
    else if (p.id === 'qq') txt = '未登录 · QQ 音乐播放地址需要登录后获取（歌词与搜索可用）';
    else txt = '未登录 · 可先搜索，歌词/音频可能受限';
    $('ntMusStatus').textContent = txt;
  }
  function stopLoginPoll() { if (S.pollTimer) { clearInterval(S.pollTimer); S.pollTimer = 0; } }
  function startLogin() {
    stopLoginPoll();
    var panel = $('ntMusLogin'); if (!panel) return;
    panel.hidden = false;
    panel.innerHTML = '<div class="ntm-login-head"><b>扫码登录 · ' + esc((providerInfo() && providerInfo().name) || S.provider) + '</b><button type="button" class="nt-btn2" data-mus-act="close-login">收起</button></div><div id="ntMusQrBox"><div class="nt-row"><span class="nt-spinner"></span><span>正在获取登录二维码…</span></div></div>';
    var box = $('ntMusQrBox');
    bridge().loginStart(S.provider).then(function (r) {
      if (!r || !r.ok) { if (box) box.innerHTML = '<div class="nt-warn">' + esc((r && r.error) || '无法开始登录') + '</div>'; return; }
      var key = r.key || r.token || r.session || '';
      var img = r.qrImage || r.qrDataUrl || r.img || r.qrcodeImage || '';
      var url = r.qrUrl || r.url || r.qr || '';
      if (img && !/^data:image\//.test(img)) img = 'data:image/png;base64,' + img;
      var h = '<div class="nt-qr">';
      if (img) h += '<img src="' + esc(img) + '" alt="登录二维码">';
      h += '<div class="nt-qr-info"><b>用 ' + esc(providerInfo() && providerInfo().name || S.provider) + ' App 扫码登录</b><br>' + (url ? '<span style="word-break:break-all;font-size:11px">' + esc(url) + '</span><br>' : '') + '<span id="ntMusQrState">等待扫码…</span></div></div>';
      if (box) box.innerHTML = h;
      if (key) {
        /* 汽水面板：login_qr_check 的 state=confirmed 即已写入会话；走同一轮询路径 */
        S.pollTimer = setInterval(function () {
          bridge().loginPoll(S.provider, key).then(function (st) {
            var stateEl = $('ntMusQrState'); if (!st) return;
            var s = st.state || st.status || '';
            if (s === 'confirmed' || s === 'success' || s === 'authenticated' || st.ok && st.loggedIn) {
              stopLoginPoll(); if (stateEl) stateEl.textContent = '登录成功'; loadStatus(); setTimeout(function () { if (modal) { var lp = $('ntMusLogin'); if (lp) { lp.hidden = true; lp.innerHTML = ''; } renderAccount(); renderProvidersInfo(); } }, 600);
            } else if (s === 'expired' || s === 'timeout') { stopLoginPoll(); if (stateEl) stateEl.textContent = '二维码已过期，请重新获取'; }
            else if (s === 'scanned' || s === 'waiting-confirm') { if (stateEl) stateEl.textContent = '已扫码，请在手机上确认…'; }
            else if (s === 'error' || st.ok === false) { stopLoginPoll(); if (stateEl) stateEl.textContent = '登录失败：' + (st.error || '未知'); }
          }).catch(function () {});
        }, 1800);
      }
    }).catch(function (e) { if (box) box.innerHTML = '<div class="nt-warn">' + esc(e && e.message || e) + '</div>'; });
  }
  function doSearch() {
    if (!bridge() || S.searching) return;
    S.artist = ($('ntMusArtist').value || '').trim(); S.title = ($('ntMusTitle').value || '').trim();
    S.query = [S.artist, S.title].filter(Boolean).join(' ');
    if (!S.query) { $('ntMusStatus').textContent = '请输入歌手或歌名'; return; }
    S.searching = true; S.candidates = []; S.selected = -1; S.lyrics = null;
    $('ntMusCandidateList') && 0;
    var box = $('ntMusCandidates'); box.innerHTML = '<div class="nt-empty-box"><span class="nt-spinner"></span> 搜索中…</div>';
    $('ntMusStatus').textContent = '正在搜索：' + S.query;
    $('ntMusLyricBox').hidden = true; $('ntMusImport').disabled = true;
    bridge().search({ provider: S.provider, query: S.query, artist: S.artist, title: S.title, limit: 20 }).then(function (r) {
      S.searching = false;
      if (!r || !r.ok) { box.innerHTML = '<div class="nt-empty-box">' + esc((r && r.error) || '搜索失败') + '</div>'; $('ntMusStatus').textContent = ''; return; }
      S.candidates = r.items || r.songs || r.results || [];
      renderCandidates();
    }).catch(function (e) { S.searching = false; box.innerHTML = '<div class="nt-empty-box">' + esc(e && e.message || e) + '</div>'; });
  }
  function renderCandidates() {
    var box = $('ntMusCandidates'); if (!box) return;
    if (!S.candidates.length) { box.innerHTML = '<div class="nt-empty-box">没有结果</div>'; return; }
    $('ntMusStatus').textContent = '找到 ' + S.candidates.length + ' 个候选（' + (providerInfo() && providerInfo().name || S.provider) + '）';
    box.innerHTML = '';
    S.candidates.forEach(function (c, i) {
      var row = doc.createElement('div'); row.className = 'nt-candidate'; row.dataset.i = String(i);
      var artist = c.artist || c.artists || (c.singers && c.singers.map(function (x) { return x.name || x; }).join(' / ')) || '';
      row.innerHTML = (c.coverUrl ? '<img class="nt-cover" src="' + esc(c.coverUrl) + '" loading="lazy" alt="">' : '<div class="nt-cover"></div>') +
        '<div class="nt-meta"><div class="nt-title">' + esc((c.title || c.name || '')) + '</div><div class="nt-artist">' + esc(artist) + (c.album ? ' · ' + esc(c.album) : '') + '</div></div>' +
      (c.preview ? '<span class="nt-pv">试听</span>' : '') + (c.available === false ? '<span class="nt-pv" style="color:var(--jz-dg);border-color:color-mix(in srgb, var(--jz-dg) 45%, transparent)">不可播</span>' : '') +
        '<span class="nt-dur">' + (c.durationMs ? fmtDur(c.durationMs) : '') + '</span>';
      row.addEventListener('click', function () { selectCandidate(i); });
      box.appendChild(row);
    });
  }
  function selectCandidate(i) {
    var c = S.candidates[i]; if (!c) return;
    S.selected = i; S.lyrics = null;
    Array.prototype.slice.call($('ntMusCandidates').querySelectorAll('.nt-candidate')).forEach(function (el) { el.classList.toggle('on', +el.dataset.i === i); });
    var artist = c.artist || c.artists || (c.singers && c.singers.map(function (x) { return x.name || x; }).join(' / ')) || '';
    $('ntMusSelTitle').textContent = c.title || c.name || '';
    $('ntMusSelMeta').textContent = (artist ? artist + ' · ' : '') + (c.album ? c.album + ' · ' : '') + (c.durationMs ? fmtDur(c.durationMs) : '');
    $('ntMusLyricBox').hidden = false;
    $('ntMusLyricPrev').textContent = '点击「查看歌词」从平台获取（不会自动写入）';
    $('ntMusImport').disabled = false;
    fetchLyrics();
  }
  function fetchLyrics() {
    var c = S.candidates[S.selected]; if (!c) return;
    $('ntMusLyricPrev').textContent = '获取歌词中…';
    bridge().lyrics({ provider: S.provider, song: c }).then(function (r) {
      if (!r || !r.ok) { $('ntMusLyricPrev').textContent = '歌词获取失败：' + ((r && r.error) || '未知'); S.lyrics = null; return; }
      S.lyrics = r; S.lyricsSong = c; showLyrics(r);
    }).catch(function (e) { $('ntMusLyricPrev').textContent = '歌词获取失败：' + (e && e.message || e); });
  }
  function showLyrics(r) {
    var txt = r.lrc || r.lyrics || r.mainText || '';
    if (typeof txt === 'object' && txt && Array.isArray(txt.lines)) txt = txt.lines.map(function (l) { return '[' + ((l.startMs || 0) / 1000).toFixed(2) + ']' + (l.text || l.fullText || ''); }).join('\n');
    var sub = [];
    if (r.wordByWord || r.wordByWordText) sub.push('逐词');
    if (r.translation || r.translationText) sub.push('翻译');
    if (r.romanization || r.romanizationText) sub.push('罗马音');
    $('ntMusLyricPrev').textContent = (sub.length ? '（含 ' + sub.join(' / ') + '）\n' : '') + String(txt || '（无歌词）');
  }
  function parseLrc(text) {
    // 返回 [{start,end,text,words?}]（秒）。支持 [mm:ss.xx]、<mm:ss.xx> 逐词、多行翻译。
    var rows = String(text || '').replace(/\r/g, '').split('\n');
    var out = []; var meta = {}; var others = {};
    rows.forEach(function (row) {
        var tr = row.trim();
        if (tr.charAt(0) === '{') {
          try {
            var obj = JSON.parse(tr);
            if (obj && Array.isArray(obj.c) && obj.c.length) {
              var ms = +obj.t || 0, mm = Math.floor(ms / 60000), ss = ((ms % 60000) / 1000).toFixed(2);
              if (ss.length < 5) ss = '0' + ss;
              row = '[' + mm + ':' + ss + ']' + obj.c.map(function (w) { return (w && w.tx) || ''; }).join('');
            }
          } catch (e) {}
        }
      var tags = []; var rest = row; var t;
      var re = /^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/;
      while ((t = rest.match(re))) { tags.push(+t[1] * 60 + parseFloat(t[2].replace(':', '.'))); rest = rest.slice(t[0].length); }
      var mt = rest.match(/^\[(ti|ar|al|offset):([^\]]*)\]/); if (mt && !tags.length) { meta[mt[1]] = mt[2]; return; }
      if (!tags.length) return;
      // 逐词 <mm:ss.xx>
      var words = []; var clean = rest; var wm; var wreg = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/g; var marks = [];
      while ((wm = wreg.exec(rest))) marks.push({ t: +wm[1] * 60 + parseFloat(wm[2].replace(':', '.')), at: wm.index, end: wreg.lastIndex });
      if (marks.length) {
        clean = rest.replace(wreg, '');
        for (var k = 0; k < marks.length; k++) { var stop = k + 1 < marks.length ? marks[k + 1].at : rest.length; var wt = rest.slice(marks[k].end, stop).replace(/<[^>]+>/g, '').trim(); if (wt) words.push({ t: marks[k].t, text: wt }); }
      }
      var txt = clean.trim();
      tags.forEach(function (st) {
        var wlist = words.length ? words.map(function (w) { return { t: w.t - st, text: w.text }; }) : null;
        if (!txt) { if (wlist) out.push({ start: st, text: '', words: wlist, empty: true }); return; } // 空行（间奏）跳过
        out.push({ start: st, text: txt, words: wlist });
        others[st] = (others[st] || 0) + 1;
      });
    });
    out.sort(function (a, b) { return a.start - b.start; });
    // 同一时间戳多条：常见于「主歌词 + 翻译」双行。保留文本较长的第一条为主，其余作为 translation 字段（不丢弃信息）
    var merged = [];
    var byStart = {};
    out.forEach(function (o) {
      var key = o.start.toFixed(2);
      if (!byStart[key]) { byStart[key] = o; merged.push(o); }
      else {
        var host = byStart[key];
        if (host.empty && !host.text && o.text) { host.text = o.text; host.words = o.words; host.empty = false; return; }
        if (!host.translation) host.translation = o.text;
        else host.translation += '\n' + o.text;
      }
    });
    out = merged.filter(function (o) { return String(o.text || '').trim().length > 0 || (o.words && o.words.length); });
    // 过滤纯占位行（如作曲/作词等署名行通常位于最前，保留不影响）
    out.forEach(function (o, i) { o.end = i + 1 < out.length ? out[i + 1].start : Math.max(o.start + 1.5, (out[i].words && out[i].words.length ? o.start + out[i].words[out[i].words.length - 1].t + 0.8 : o.start + 4)); if (o.end <= o.start) o.end = o.start + 0.5; });
    return { lines: out, meta: meta };
  }
  function doImport() {
    if (S.importing) return;
    var c = S.candidates[S.selected]; if (!c) return;
    var importToken = (S.importToken || 0) + 1; S.importToken = importToken;
    S.importing = true; $('ntMusImport').disabled = true;
    var hint = $('ntMusHint'); hint.innerHTML = '<span class="nt-spinner"></span> 正在获取音频地址并导入…';
    window.__ntLastImport = { at: Date.now(), title: c.title, provider: S.provider, stage: 'start' };
    var app = A(); var s = app && app.state; if (!s) return;
    var d = s.timeline || (global.JZ_TIMELINE_API && global.JZ_TIMELINE_API.ensureDoc(s));
    var NTns = NT();
    var audioClip = null, previewInfo = null, importedAudio = false, reason = '';
    bridge().audio({ provider: S.provider, song: c }).then(function (ar) {
      if (importToken !== S.importToken) return { clipStart: 0, srcDur: 0, audioStart: 0, cancelled: true, noAudio: true };
      if (window.__ntLastImport) { window.__ntLastImport.stage = 'audio-resp'; window.__ntLastImport.audioOk = !!(ar && ar.ok); if (ar && !ar.ok) window.__ntLastImport.audioErr = String((ar && ar.error) || '').slice(0, 200); }
      if (ar && ar.ok && ar.url) {
        if (ar.preview && (ar.preview.startMs != null || ar.preview.start != null)) previewInfo = ar.preview;
        return fetchAudioBuffer(ar.url, S.provider).then(function (buf) {
          if (importToken !== S.importToken) throw new Error('已取消');
          if (window.__ntLastImport) { window.__ntLastImport.stage = 'fetched'; window.__ntLastImport.bytes = buf && buf.byteLength || 0; }
          return decodeBuffer(buf).then(function (decoded) {
            // 用 analyzeAudio 风格分析（需要 File/Blob）
            var blob = new Blob([buf]);
            var fakeFile = Object.assign(blob, { name: (c.title || 'audio') + '.audio' });
            try { if (typeof fakeFile.arrayBuffer !== 'function') fakeFile = new File([blob], (c.title || 'audio') + '.audio', { type: blob.type || 'audio/mpeg' }); } catch (e) {}
            return (global.J && J.analyzeAudio ? J.analyzeAudio(fakeFile) : Promise.resolve({ buffer: decoded, duration: decoded.duration })).then(function (an) {
              var srcDur = (an && an.duration) || decoded.duration || 0;
              // 下载得到的 decoded 本身就是平台试听切片（文件内部从 0 秒开始）！
              // 因此 sourceStart 必须取 0，片段长度取解码后真实时长（并与 preview 声明时长取合理交集），
              // 而 preview 的原曲起点 startMs 只用于把「原曲绝对时间戳的歌词」平移到片段内。
              var ps = 0, pe = 0;
              if (previewInfo) {
                var rawS = previewInfo.startMs != null ? previewInfo.startMs : (previewInfo.start != null ? previewInfo.start * 1000 : 0);
                var rawE = previewInfo.endMs != null ? previewInfo.endMs : (previewInfo.end != null ? previewInfo.end * 1000 : 0);
                if (isFinite(rawS)) ps = Math.max(0, rawS / 1000);
                if (isFinite(rawE)) pe = Math.max(0, rawE / 1000);
              }
              var clipDur = srcDur || Math.max(0.5, pe - ps) || 1;
              if (previewInfo && pe > ps && (pe - ps) < clipDur - 0.25) clipDur = pe - ps;
              clipDur = Math.max(0.2, clipDur);
              var clipStart = 0, clipEnd = clipDur;  // clipStart 此处为源内起点=0
              // 注册源缓冲到 state.audioSources
              s.audioSources = s.audioSources || {};
              var aid = 'music-' + (c.id || Date.now()) + '-' + Date.now().toString(36);
              s.audioSources[aid] = { buffer: (an && an.buffer) || decoded, duration: srcDur, name: c.title || '在线音频' };
              // ★ 关键修复：每次导入新歌都必须把「原始源」更新为当前这首新歌（原来只在为空时赋值，导致一直保留第一首音频，replan/随机后回跳上一首）
              var decodedBuf = (an && an.buffer) || decoded;
              s.audioOriginal = (an && an.buffer) ? an : Object.assign({}, an || {}, { buffer: decodedBuf, duration: srcDur, peaks: (an && an.peaks) || [] });
              s.__ntOrigSaved = true;
              s.__ntOnlineAudioLoaded = true;
              // 清掉不再被任何音频片段引用的旧 audioSources，避免多曲源残留串音
              // 旧 audioSources 在音频片段替换完成后统一按剩余引用清理
              s.__ntMixedSig = ''; s.__ntComposeSig = ''; s.__ntComposedMixed = null; s.__ntComposedAudio = null;
              /* 导入新歌：先清掉旧的音频片段和旧歌词片段（避免新旧歌词/音频融合或叠加播放） */
              var oldAudio = NTns.audioClipsOf(d); var oldLyric = NTns.lyricClipsOf(d);
              var dropIds = oldAudio.map(function (x) { return x.id; }).concat(oldLyric.map(function (x) { return x.id; }));
              if (dropIds.length) d = NTns.removeClips(d, dropIds);
              var startAt = 0;
              var r = NTns.addClip(d, {
                trackId: d.tracks[0].id, kind: 'audio', name: (c.title || '音频') + (previewInfo ? '（试听）' : ''), start: startAt, end: Math.max(0.1, clipEnd - clipStart),
                sourceStart: clipStart, sourceDuration: srcDur, gain: 1, fadeIn: 0, fadeOut: 0, audioId: aid,
                source: { type: 'online', provider: S.provider, id: c.id, title: c.title, artist: c.artist, preview: previewInfo || null }
              });
              if (r.doc) { d = r.doc; audioClip = r.clip; d = Object.assign({}, d, { duration: Math.max(d.duration || 0, Math.max(0.1, clipEnd - clipStart)) }); state_setTimeline(app, d); importedAudio = true; }
              // 清理已被替换掉的旧 audioSources 引用（保留仍被片段引用的源）
              var usedAids = { main: true }; usedAids[aid] = true;
              NTns.audioClipsOf(d).forEach(function (ac) { if (ac.audioId) usedAids[ac.audioId] = true; });
              Object.keys(s.audioSources || {}).forEach(function (k) { if (!usedAids[k]) delete s.audioSources[k]; });
              return { clipStart: ps, srcDur: srcDur, clipDur: clipDur, audioStart: startAt, hasAudio: true };
            });
          });
        }).catch(function (e) { reason = '音频解码/下载失败：' + (e && e.message || e); return { clipStart: 0, srcDur: 0, audioStart: 0, failed: true, cancelled: /已取消/.test(String(e && e.message || e)) }; });
      } else {
        reason = (ar && ar.error) || '平台未返回可播放音频地址';
        return { clipStart: 0, srcDur: 0, audioStart: 0, noAudio: true };
      }
    }).catch(function (e) { reason = e && e.message || String(e); return { clipStart: 0, srcDur: 0, audioStart: 0, noAudio: true }; }).then(function (info) {
      if (importToken !== S.importToken || (info && info.cancelled)) {
        S.importing = false;
        if ($('ntMusImport')) $('ntMusImport').disabled = false;
        return null;
      }
      // 歌词：使用已获取或立即获取
      var pLy = S.lyrics && S.lyricsSong === c ? Promise.resolve(S.lyrics) : bridge().lyrics({ provider: S.provider, song: c }).catch(function (e) { return { ok: false, error: e && e.message }; });
      return pLy.then(function (lr) {
        var parsedArr = lr && Array.isArray(lr.lyrics) ? lr.lyrics : null;
        var lines = [];
        if (parsedArr && parsedArr.length && parsedArr[0] && typeof parsedArr[0].start === 'number') {
          lines = parsedArr.map(function (l) {
            var st = +l.start || 0, en = (l.end != null && isFinite(+l.end)) ? +l.end : st + 2.5;
            return { start: st, end: Math.max(st + 0.15, en), text: String(l.text || l.fullText || '').trim(), words: Array.isArray(l.words) ? l.words : null };
          }).filter(function (l) { return l.text.length > 0; });
        } else {
          var lrc = lr && lr.ok ? (lr.lrc || lr.lyrics || lr.mainText || '') : '';
          if (typeof lrc === 'object') lrc = '';
          var parsed = parseLrc(lrc);
          lines = parsed.lines;
        }
        var base = info.audioStart || 0;
        // 歌词时间原点：原曲 0 秒 → 映射到音频片段在时间线的位置（若源起点非 0，仍以源 0 为基准：偏移 = base - sourceStart）
        var offset = base - (info.clipStart || 0);
        var audLen = info.clipDur || info.srcDur || 0;
        var durDoc = Math.max(audLen || d.duration, base + (audLen || 0));
        var lyricTrack = d.tracks[2];
        /* 清掉旧歌词片段（可能还有未清的，兜底）、清空旧歌词文本与旧逐行时间，避免新旧歌词混在一起 */
        var stale = NTns.lyricClipsOf(d); if (stale.length) d = NTns.removeClips(d, stale.map(function (x) { return x.id; }));
        /* 试听片段只保留落在音频范围内的歌词行 */
        var keptLines = lines.filter(function (ln) {
          if (!info.hasAudio || !previewInfo || !audLen) return true;
          var st0 = ln.start, en0 = Math.max(ln.end, ln.start + 0.1);
          return en0 > (info.clipStart || 0) + 0.05 && st0 < ((info.clipStart || 0) + audLen) - 0.05;
        });
        var lrcOut = [];
        keptLines.forEach(function (ln, i) {
          var st = Math.max(0, offset + ln.start), en = Math.max(st + 0.15, offset + ln.end);
          if (!info.hasAudio) { st = base + ln.start; en = base + Math.max(ln.end, ln.start + 1.2); }
          if (st < 0) { st = 0; }
          var r = NTns.addClip(d, {
            trackId: lyricTrack.id, kind: 'lyric', name: '歌词', start: st, end: en, sourceStart: ln.start, sourceDuration: Math.max(0.1, ln.end - ln.start),
            text: ln.text, wordTimes: ln.words, lineKey: 'music-' + S.provider + '-' + (c.id || Date.now()) + '-' + i,
            seed: NTns.hashSeed((Math.floor(Math.random() * 0xffffffff) >>> 0), i + 13),
            source: { type: 'music', provider: S.provider, id: c.id, title: c.title, artist: c.artist }
          });
          if (r.doc) d = r.doc;
          if (en > durDoc) durDoc = en;
          var mm = Math.floor(ln.start / 60), ss = ln.start - mm * 60;
          lrcOut.push('[' + String(mm).padStart(2, '0') + ':' + (ss < 10 ? '0' : '') + ss.toFixed(2) + ']' + ln.text);
        });
        if (durDoc > d.duration) d = Object.assign({}, d, { duration: NTns.round3(durDoc) });
        /* 同步 project.lyrics / 清空旧 timing 手动时间，旧歌词文本不再残留在左侧歌词框或导出里 */
        try {
          if (app && app.state && app.state.project) {
            app.state.project.lyrics = lrcOut.join('\n');
            app.state.project.audioName = c.title || app.state.project.audioName || '';
            if (!app.state.project.title) app.state.project.title = c.title || '';
            if (!app.state.project.artist && c.artist) app.state.project.artist = c.artist || '';
            if (app.state.project.timing) {
              app.state.project.timing.lineTimes = {};
              app.state.project.timing.lineDurations = {};
              app.state.project.timing.interludes = [];
            }
            if (app.view && typeof app.view.onLyrics === 'function') app.view.onLyrics(app.state.project.lyrics);
          }
        } catch (e) {}
        lines = keptLines;
        state_setTimeline(app, d);
        S.importing = false; $('ntMusImport').disabled = false;
        var msg = '已导入：' + c.title + '（音频' + (importedAudio ? (previewInfo ? '试听片段' : '完整') : '未导入：' + (reason || '无地址')) + '，歌词 ' + lines.length + ' 行，已替换旧歌词）';
        if (hint) hint.textContent = msg;
        if (importedAudio) {
          // 合成音频供预览：确保合成缓冲写入主播放音频上下文并立即替换 state.audio，后续随机/replan 不会退回旧缓冲
          try {
            var actx = global.AP && global.AP.ctx ? global.AP.ctx : new (global.AudioContext || global.webkitAudioContext)();
            var comp = global.JZ_TIMELINE_API.rebuildAudio(s, actx);
            if (comp && comp.applied) {
              s.audio = comp.audio || s.__ntComposedAudio || s.audio;
              if (s.audio) s.audio.name = (c.title || '音乐') + (previewInfo ? '（试听）' : '');
              if (!s.audioOriginal) s.audioOriginal = s.audio;
              if (app.view && typeof app.view.onAudio === 'function') app.view.onAudio(s.audio, c.title || '音乐', '已导入 · ' + (Math.round((s.audio.duration || 0)) + 's'));
            }
          } catch (e) {}
          try { if (global.J && global.J.forgetSong) global.J.forgetSong(); } catch (e) {}
          toast('导入成功：' + c.title + (lines.length ? '（含歌词 ' + lines.length + ' 行）' : '（无歌词）'));
          closeModal();
        } else toast('仅导入歌词 ' + lines.length + ' 行：' + (reason || '无可用音频'));
      });
    }).catch(function (e) {
      if (importToken !== S.importToken) return;
      S.importing = false; $('ntMusImport').disabled = false; if (hint) hint.textContent = '导入失败：' + (e && e.message || e);
    });
  }
  function state_setTimeline(app, d) { app.actions.ntSetDoc(d, { autosave: true }); }
  function fetchAudioBuffer(url, provider) {
    /* 平台 CDN 有 CORS/Referer 限制：桌面端统一走主进程安全代下（music:fetch-audio）。
       主进程失败/取消/安全拦截时绝不回退渲染层 fetch，避免绕过 SSRF、大小上限与取消控制。 */
    var br = bridge();
    if (br && typeof br.fetchAudio === 'function') {
      return br.fetchAudio({ url: url, provider: provider || S.provider }).then(function (r) {
        if (!r || !r.ok || !r.data) throw new Error((r && r.error) || '主进程下载失败');
        var u = r.data;
        if (u instanceof ArrayBuffer) return u;
        if (u.buffer) return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
        return new Uint8Array(u).buffer;
      });
    }
    return fetch(url, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); });
  }
  function decodeBuffer(ab) {
    var AC = global.AudioContext || global.webkitAudioContext;
    return new Promise(function (resolve, reject) {
      var ctx; try { ctx = new AC(); } catch (e) { reject(e); return; }
      ctx.decodeAudioData(ab.slice(0), function (buf) { try { ctx.close(); } catch (e) {} resolve(buf); }, function (err) { reject(err || new Error('decodeAudioData failed')); });
    });
  }
  function toast(msg) { var t = $('toast'); if (t) { t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 3000); } }
  function boot() {
    /* 由下方 document 级事件委托绑定 #btnMusic（按钮可能被移动/重建） */
    global.NTMUSIC = { open: openModal, close: closeModal, state: S, parseLrc: parseLrc };
  }
  /* 事件委托兜底：即使按钮在脚本执行后被重建/移动，也始终可点 */
  doc.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('#btnMusic');
    if (b) { e.preventDefault(); openModal(); }
  }, false);
  boot();
  doc.addEventListener('DOMContentLoaded', boot);
  setTimeout(boot, 300); setTimeout(boot, 1200);
})(window);
