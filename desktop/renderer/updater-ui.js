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
      '        <button class="nt-btn2 ghost" id="upOpenRelBtn" style="margin-left:auto">打开发布页</button>' +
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
    modal.querySelector('#upSaveFeedBtn').onclick = function () {
      global.jzNative.updater.setConfig({ feedUrl: doc.getElementById('upFeedInput').value, autoCheck: doc.getElementById('upAutoCheck').checked }).then(function (c) {
        curCfg = c; doc.getElementById('upErrorText').style.color = '#7ee2a8'; doc.getElementById('upErrorText').textContent = '已保存更新源：' + c.feedUrl;
      });
    };
    return modal;
  }
  function close() { if (modal) modal.style.display = 'none'; }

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
    global.JZ_UPDATER_UI = { open: openModal };
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
