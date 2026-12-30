/* desktop/renderer/updater-ui.js — 检查更新面板 */
(function (global) {
  'use strict';
  var doc = global.document;
  var modal = null, curState = null, curCfg = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function ensureModal() {
    if (modal && modal.isConnected) return modal;
    modal = doc.createElement('div');
    modal.className = 'nt-modal-mask';
    modal.id = 'updateModal';
    modal.style.zIndex = '12000';
    modal.innerHTML =
      '<div class="nt-modal" style="max-width:540px;width:92vw">' +
      '  <div class="nt-modal-head"><h3>检查更新</h3><button class="nt-x" id="upCloseX">×</button></div>' +
      '  <div class="nt-modal-body" style="max-height:65vh;overflow:auto;font-size:13px;line-height:1.8">' +
      '    <section style="padding:14px 16px;border-radius:10px;background:rgba(139,123,240,.09)">' +
      '      <div style="display:flex;align-items:center;justify-content:space-between"><span><b>当前版本：</b>v<span id="upCurVer">—</span></span><span id="upStatusText" style="color:#cfc8ff">就绪</span></div>' +
      '      <div id="upProgressBar" style="height:6px;background:rgba(255,255,255,.1);border-radius:4px;margin:10px 0;overflow:hidden"><i id="upProgressFill" style="display:block;height:100%;width:0;background:#8b7bf0;transition:width .2s"></i></div>' +
      '      <div id="upErrorText" style="color:#ff8080;font-size:12px"></div>' +
      '      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">' +
      '        <button class="nt-btn2 primary" id="upCheckBtn">检查更新</button>' +
      '        <button class="nt-btn2" id="upDownloadBtn" hidden>下载更新包</button>' +
      '        <button class="nt-btn2 primary" id="upInstallBtn" hidden>安装并重启</button>' +
      '        <button class="nt-btn2 ghost" id="upWhatsNewBtn" style="margin-left:auto">更新说明</button>' +
      '        <button class="nt-btn2 ghost" id="upOpenRelBtn">打开发布页</button>' +
      '      </div>' +
      '    </section>' +
      '    <details style="margin-top:10px;font-size:12px;color:#b5bac6"><summary style="cursor:pointer">高级设置（自动检查 / 自定义更新源）</summary>' +
      '      <div style="margin-top:8px;padding:10px 12px;border-radius:8px;background:rgba(255,255,255,.04)">' +
      '        <input type="text" id="upFeedInput" style="width:100%;box-sizing:border-box;padding:6px 8px">' +
      '        <div style="margin-top:8px;display:flex;align-items:center;gap:12px"><label><input type="checkbox" id="upAutoCheck"> 启动时自动检查更新</label><button class="nt-btn2" id="upSaveFeedBtn">保存</button></div>' +
      '      </div>' +
      '    </details>' +
      '  </div>' +
      '  <div class="nt-modal-foot"><span class="nt-note">更新仅更新软件本体，已安装的识别模型不受影响</span><span class="nt-spacer"></span><button class="nt-btn2" id="upCloseBtn">关闭</button></div>' +
      '</div>';
    doc.body.appendChild(modal);
    modal.querySelector('#upCloseX').onclick = close;
    modal.querySelector('#upCloseBtn').onclick = close;
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
    modal.querySelector('#upCheckBtn').onclick = function () { global.jzNative.updater.check(); };
    modal.querySelector('#upDownloadBtn').onclick = function () { global.jzNative.updater.download(); };
    modal.querySelector('#upInstallBtn').onclick = function () { global.jzNative.updater.install(); };
    modal.querySelector('#upOpenRelBtn').onclick = function () { global.jzNative.updater.openReleases(); };
    modal.querySelector('#upWhatsNewBtn').onclick = function () { showWhatsNew(true); };
    modal.querySelector('#upSaveFeedBtn').onclick = function () {
      global.jzNative.updater.setConfig({ feedUrl: doc.getElementById('upFeedInput').value, autoCheck: doc.getElementById('upAutoCheck').checked }).then(function (c) {
        curCfg = c; doc.getElementById('upErrorText').style.color = '#7ee2a8'; doc.getElementById('upErrorText').textContent = '已保存更新源：' + c.feedUrl;
      });
    };
    return modal;
  }
  function close() { if (modal) modal.style.display = 'none'; }

  /* ---------------------------------------------------------------- 版本更新后简短公告（每版本仅自动弹一次） */
  var CHANGELOG = {
    '2.2.6': [
      '新增可视化「更改时间」：双击镜头进入动画面板，点「⏱ 更改时间」即可拖动切点、直接改各镜头持续时长，并支持本句总时长调节与一键均分。',
      '旧版行列表区分「距行首开始秒数 / 持续秒数」两个输入框，并新增行内「⏱」可视化调时按钮。',
      '修复旧版列表修改镜头时间后数值回弹的问题，主界面、时间轴与浮动窗口同步生效。',
      '修复时间轴放大（Ctrl+滚轮或缩放滑块）后出现两条不重合播放线的问题。',
      '兼容逐字 JSON 歌词数据，不再把原始 JSON 显示在歌词块或导出画面中。'
    ]
  };
  var SEEN_KEY = 'jizura.whatsNewSeenVersion';
  function cmpVer(a, b) {
    var pa = String(a || '').replace(/^v/, '').split('.').map(Number), pb = String(b || '').replace(/^v/, '').split('.').map(Number);
    for (var i = 0; i < 3; i++) { var x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x - y; }
    return 0;
  }
  function latestChangelog() {
    var keys = Object.keys(CHANGELOG).sort(cmpVer);
    return keys.length ? { ver: keys[keys.length - 1], items: CHANGELOG[keys[keys.length - 1]] } : null;
  }
  function showWhatsNew(force) {
    var cl = latestChangelog(); if (!cl) return;
    var seen = '';
    try { seen = localStorage.getItem(SEEN_KEY) || ''; } catch (e) {}
    if (!force && seen === cl.ver) return;
    var old = doc.getElementById('whatsNewModal'); if (old) old.remove();
    var mask = doc.createElement('div');
    mask.id = 'whatsNewModal'; mask.className = 'nt-modal-mask';
    mask.style.cssText = 'z-index:13000;display:flex;align-items:center;justify-content:center';
    var lis = cl.items.map(function (t) { return '<li style="margin:7px 0;padding-left:2px;color:#e8e4dc">' + esc(t) + '</li>'; }).join('');
    mask.innerHTML =
      '<div class="nt-modal" style="max-width:540px;width:92vw;border:1px solid rgba(139,123,240,.45);border-radius:14px;background:#1e222c;color:#ece9e2;box-shadow:0 24px 70px rgba(0,0,0,.6)">' +
      '  <div class="nt-modal-head" style="border-bottom:1px solid rgba(255,255,255,.1)"><h3 style="margin:0;font-size:16px">✨ v' + esc(cl.ver) + ' 更新啦</h3><button class="nt-x" id="wnCloseX" style="font-size:18px">×</button></div>' +
      '  <div class="nt-modal-body" style="padding:16px 20px;font-size:13px;line-height:1.7">' +
      '    <ul style="margin:0;padding-left:20px">' + lis + '</ul>' +
      '    <div style="margin-top:14px;padding:9px 12px;border-radius:8px;background:rgba(139,123,240,.1);font-size:12px;color:#c5bcff">提示：本地音频识别模型不包含在更新内；未安装模型的朋友解压到 %APPDATA%\\JIZURA\\asr-models 即可使用语音识别。</div>' +
      '  </div>' +
      '  <div class="nt-modal-foot" style="border-top:1px solid rgba(255,255,255,.1);padding:12px 20px">' +
      '    <button class="nt-btn2 ghost" id="wnFullRel" style="margin-right:auto">查看完整发布页</button>' +
      '    <button class="nt-btn2" id="wnLater">稍后</button>' +
      '    <button class="nt-btn2 primary" id="wnOk" style="background:#8b7bf0;color:#fff;border:none;padding:6px 18px;border-radius:7px;font-weight:600;cursor:pointer;margin-left:8px">好，去体验</button>' +
      '  </div>' +
      '</div>';
    doc.body.appendChild(mask);
    function dismiss() { try { localStorage.setItem(SEEN_KEY, cl.ver); } catch (e) {} if (mask.parentNode) mask.parentNode.removeChild(mask); }
    mask.querySelector('#wnCloseX').onclick = dismiss;
    mask.querySelector('#wnLater').onclick = dismiss;
    mask.querySelector('#wnOk').onclick = dismiss;
    mask.addEventListener('click', function (e) { if (e.target === mask) dismiss(); });
    mask.querySelector('#wnFullRel').onclick = function () {
      dismiss();
      try { if (global.jzNative && global.jzNative.updater && global.jzNative.updater.openReleases) global.jzNative.updater.openReleases(); } catch (e) {}
    };
  }

  function renderStatus(st) {
    curState = st; if (!modal || !st) return;
    var map = { idle: '就绪', checking: '正在检查更新…', available: '发现新版本 ' + st.version, latest: '当前已是最新版本', downloading: '正在下载 ' + st.percent + '%', downloaded: '下载完成，可重启安装', error: '更新出错' };
    var set = function (id, v) { var el = doc.getElementById(id); if (el) el.textContent = v; };
    set('upCurVer', st.currentVersion || '');
    var msgMap = { idle: '', checking: '', available: '', latest: '', downloading: st.percent + '%', downloaded: '', error: '' };
    set('upStatusText', msgMap[st.status] !== undefined ? msgMap[st.status] : (map[st.status] || st.status || ''));
    var dBtn = doc.getElementById('upDownloadBtn'), iBtn = doc.getElementById('upInstallBtn');
    if (dBtn) dBtn.hidden = !(st.status === 'available');
    if (iBtn) iBtn.hidden = !(st.status === 'downloaded');
    var fill = doc.getElementById('upProgressFill'); if (fill) fill.style.width = (st.percent || 0) + '%';
    var err = doc.getElementById('upErrorText'); if (err) { err.style.color = '#ff8080'; err.textContent = st.error || ''; }
  }

  function openModal() {
    var m = ensureModal(); m.style.display = 'flex';
    if (!global.jzNative || !global.jzNative.updater) return;
    global.jzNative.updater.status().then(function (r) {
      if (!r) return;
      curCfg = r.config; curState = r.state;
      doc.getElementById('upCurVer').textContent = r.state.currentVersion || '';
      doc.getElementById('upFeedInput').value = curCfg.feedUrl || '';
      doc.getElementById('upAutoCheck').checked = !!curCfg.autoCheck;
      if (!r.isPackaged) doc.getElementById('upStatusText').textContent = '开发运行模式';
      else renderStatus(curState);
    });
  }

  function mountTopButtons() {
    var bar = doc.querySelector('.bar') || doc.querySelector('header');
    if (bar && !bar.querySelector('.acts') && doc.getElementById('btnTerms')) bar = doc.getElementById('btnTerms').parentNode;
    if (!bar || doc.getElementById('btnLiveStreamTop')) return;
    var b1 = doc.createElement('button');
    b1.id = 'btnLiveStreamTop'; b1.type = 'button'; b1.className = 'ghost small';
    b1.textContent = '📡 流上屏'; b1.title = '流数据上屏（HTTP / WebSocket / UDP / MIDI 实时推文字）';
    b1.style.cssText = 'margin-left:6px;padding:5px 10px;border:1px solid rgba(139,123,240,.45);border-radius:7px;background:rgba(139,123,240,.12);color:#d8d0ff;cursor:pointer';
    b1.addEventListener('click', function () { if (global.JZ_LIVE_STREAM) global.JZ_LIVE_STREAM.togglePanel(); });
    var b2 = doc.createElement('button');
    b2.id = 'btnUpdaterTop'; b2.type = 'button'; b2.className = 'ghost small';
    b2.textContent = '⟳ 更新'; b2.title = '检查软件更新';
    b2.style.cssText = 'margin-left:6px;padding:5px 10px;border:1px solid rgba(139,123,240,.35);border-radius:7px;background:transparent;color:#c5bcff;cursor:pointer';
    b2.addEventListener('click', openModal);
    var host = doc.querySelector('.acts') || doc.getElementById('statusbar') || bar.querySelector('.bar-right') || bar;
    host.appendChild(b1); host.appendChild(b2);
  }

  function boot() {
    if (global.jzNative && global.jzNative.updater && typeof global.jzNative.updater.onStatus === 'function') {
      global.jzNative.updater.onStatus(function (st) { curState = st; renderStatus(st); if (st.status === 'available' && modal && modal.style.display !== 'flex') { /* 静默提示角标 */ } });
    }
    mountTopButtons();
    setTimeout(mountTopButtons, 1500);
    global.JZ_UPDATER_UI = { open: openModal, whatsNew: function () { showWhatsNew(true); } };
    // 更新后自动弹出简短公告：热更新重启回来立即弹出；覆盖安装且已有本地工程存档的老用户在非引导态弹出一次
    var seen0 = '';
    try { seen0 = localStorage.getItem(SEEN_KEY) || ''; } catch (e) {}
    if (seen0 !== '2.2.6' && global.jzNative && global.jzNative.updater) {
      global.jzNative.updater.status().then(function (r) {
        var fromUpd = r && r.updatedFromInstall && String(r.updatedFromInstall).replace(/^v/, '') === '2.2.6';
        if (!fromUpd) return;
        setTimeout(function () {
          showWhatsNew(false);
          if (global.jzNative.updater.ackWhatsNew) global.jzNative.updater.ackWhatsNew();
        }, 1500);
      }).catch(function () {});
      var tries = 0;
      var timer = setInterval(function () {
        tries++;
        var s = '';
        try { s = localStorage.getItem(SEEN_KEY) || ''; } catch (e) {}
        if (s === '2.2.6' || tries >= 12) { clearInterval(timer); return; }
        var tour = doc.getElementById('tour');
        if (tour && !tour.hidden) return;
        var hasProject = false;
        try { hasProject = Object.keys(localStorage).some(function (k) { return /jizura/i.test(k) && k !== SEEN_KEY; }); } catch (e) {}
        if (hasProject) { clearInterval(timer); showWhatsNew(false); }
      }, 2500);
    }
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
