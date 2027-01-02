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
    '2.2.9': [
      '修复 v2.2.8 安装包漏带热更新组件导致「检查更新」报错的问题；桌面端恢复正常在线升级（本次需手动下载安装一次）。',
      '手机/平板新增自动检查更新：软件内可检查新版本、查看更新说明、带进度下载并调起系统安装，支持后台静默提醒且可忽略当前版本。',
      '修正手机「关于 / 使用说明」页版本号显示不准确的问题，现在显示设备上实际安装的版本号。',
      '打包环境与构建脚本统一 Node 24 运行要求，安装包增加热更新组件完整性自动校验，杜绝漏打包问题。'
    ],
    '2.2.8': [
      '新增可选视频压缩：导出面板可选轻度/均衡/小巧档位或指定目标大小（MB），支持降一档分辨率；菜单新增「压缩已有视频…」工具，可对已有视频做清晰优先、HEVC 或目标大小压缩。',
      '安装包与热更新不再捆绑语音识别模型（包体更小，模型请从网盘或群公告单独下载一次）：Windows 端可在「音频识别」里一键导入模型包 (.zip) 或指定模型文件夹，带完整性校验与多重安全防护，分包导入互不覆盖。',
      'Android 手机/平板端新增模型导入入口：在「歌词」页可导入模型包 (.zip) 或模型文件夹，可查看模型占用空间与删除模型；未安装模型时点识别会直接引导导入。',
      '修复原版 Folia 画面音频动效几乎不动的问题：桌面与手机统一按原版标准传入真实音乐频谱能量，频谱与背景随音乐真实跳动。',
      '修正显卡异常后的降级策略：不再因一次显卡异常永久关闭硬件加速，也不会额外关闭沙箱保护；菜单「设置」里可一键重置显卡加速恢复硬解。',
      '减少后台空转与卡顿：清理多处常驻定时轮询，改为事件驱动刷新，降低空闲时的 CPU 占用。',
      '加固音乐下载安全：音频下载强制校验 HTTPS 证书、拦截内网与恶意重定向地址，关闭弹窗即可取消正在进行的下载。',
      '修复热更新说明偶尔提示 403 无法加载的问题：改用公开页面拉取并加本地缓存，跨版本升级后弹窗说明也能准确匹配。'
    ],
    '2.2.7': [
      '大幅优化时间轴操作流畅度：拖动片段、边缘裁切拉伸、框选与时长进度条调整为草稿预览、松手一次提交，消除拖动卡顿。',
      '优化时间轴片段与音频波形渲染缓存，减少重复重建与全曲重算，提升长歌词工程响应速度。',
      '预览画面在拖动过程中支持轻量实时跟随，松手后自动对齐完整编排。'
    ],
    '2.1': [
      '多轨时间轴增强：支持片段移动、边缘裁切、分割与只重抽选中片段。',
      '优化音乐平台导入流程与歌词同步，改进导入音频后的播放稳定性。',
      '改进歌词识别与 LRC 导入兼容性。'
    ],
    '2.1.1': [
      '优化一键随机与随机编排的稳定性。',
      '改进界面交互细节，修复若干已知小问题。'
    ],
    '2.2.0': [
      '原版 Zilux2 动画引擎接入，支持独立「Zilux2 随机」模式。',
      '音频识别模型外置：安装包不再捆绑模型，支持自定义模型目录。',
      '新增透明通道视频导出（WebM / MOV）与流数据实时上屏功能。'
    ],
    '2.2.4': [
      '修复预览窗口浮动后时间轴铺满全屏、遮挡歌词栏与设置栏的问题，恢复正常三列布局与原位提示卡。',
      '优化普通模式下时间轴高度拖动的边界与流畅度。'
    ],
    '2.2.5': [
      '新增可视化「更改时间」：双击镜头进入动画面板，点「⏱ 更改时间」即可拖动切点、直接改各镜头持续时长。',
      '修复旧版列表修改镜头时间后数值回弹的问题，以及时间轴放大后出现两条播放线的问题。',
      '兼容逐字 JSON 歌词数据，不再把原始 JSON 显示在歌词块或画面中。'
    ],
    '2.2.6': [
      '新增可视化「更改时间」：双击镜头进入动画面板，点「⏱ 更改时间」即可拖动切点、直接改各镜头持续时长，并支持本句总时长调节与一键均分。',
      '旧版行列表区分「距行首开始秒数 / 持续秒数」两个输入框，并新增行内「⏱」可视化调时按钮。',
      '修复旧版列表修改镜头时间后数值回弹的问题，主界面、时间轴与浮动窗口同步生效。',
      '修复时间轴放大（Ctrl+滚轮或缩放滑块）后出现两条不重合播放线的问题。',
      '兼容逐字 JSON 歌词数据，不再把原始 JSON 显示在歌词块或导出画面中。'
    ]
  };
  var SEEN_KEY = 'jizura.whatsNewSeenVersion';
  function normVer(v) {
    var parts = String(v || '').replace(/^v/i, '').split('.');
    while (parts.length > 2 && (parts[parts.length - 1] === '0')) parts.pop();
    return parts.join('.');
  }
  function cmpVer(a, b) {
    var pa = normVer(a).split('.').map(Number), pb = normVer(b).split('.').map(Number);
    for (var i = 0; i < 3; i++) { var x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x - y; }
    return 0;
  }
  function latestChangelog() {
    var keys = Object.keys(CHANGELOG).sort(cmpVer);
    return keys.length ? { ver: keys[keys.length - 1], items: CHANGELOG[keys[keys.length - 1]] } : null;
  }
  var MIN_LOG_VER = '2.1.0';
  function computeMissedVersions(fromVer, toVer, extraVerList) {
    var map = Object.create(null), result = [];
    var f = String(fromVer || '0').replace(/^v/i, ''), t = String(toVer || '').replace(/^v/i, '');
    function add(v) {
      if (!v) return; v = normVer(v);
      if (cmpVer(v, MIN_LOG_VER) < 0) return;
      if (f && cmpVer(v, f) <= 0) return;
      if (cmpVer(v, t) > 0) return;
      if (!map[v]) { map[v] = true; result.push(v); }
    }
    Object.keys(CHANGELOG).forEach(add);
    if (extraVerList && extraVerList.length) extraVerList.forEach(add);
    result.sort(cmpVer); return result;
  }
  function markdownToHtml(md) {
    return String(md || '').split(/\r?\n/).map(function (raw) {
      var line = esc(raw.trim()); if (!line) return '';
      line = line.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code style="background:rgba(255,255,255,.08);padding:1px 4px;border-radius:3px">$1</code>');
      if (/^[-*]\s+/.test(line)) return '<div style="padding-left:10px;margin:3px 0;color:#dcd8e2">• ' + line.replace(/^[-*]\s+/, '') + '</div>';
      if (/^#{1,4}\s*/.test(raw.trim())) return '<div style="font-weight:700;color:#f0d491;margin:8px 0 4px">' + line.replace(/^#+\s*/, '') + '</div>';
      return '<div style="margin:4px 0">' + line + '</div>';
    }).join('');
  }
  function showWhatsNew(force, opts) {
    opts = opts || {};
    var cl = latestChangelog(); if (!cl) return;
    var seen = opts.fromVersion != null ? String(opts.fromVersion).replace(/^v/i, '') : '';
    if (!seen && !force) { try { seen = localStorage.getItem(SEEN_KEY) || ''; } catch (e) {} }
    if (!force && seen === cl.ver) return;
    var targetVer = opts.toVersion || cl.ver;
    var fromV = seen || '0';
    if (force && opts.fromVersion == null && (!seen || cmpVer(seen, targetVer) >= 0)) fromV = targetVer;
    var old = doc.getElementById('whatsNewModal'); if (old) old.remove();
    var mask = doc.createElement('div');
    mask.id = 'whatsNewModal'; mask.className = 'nt-modal-mask';
    mask.style.cssText = 'z-index:13000;display:flex;align-items:center;justify-content:center';
    var initVersions = computeMissedVersions(fromV, targetVer);
    if (!initVersions.length) initVersions = [targetVer];
    var stateObj = { versions: initVersions, curIdx: initVersions.length - 1, expandAll: false, remoteMap: Object.create(null) };

    function cardHtml(v) {
      var hit = stateObj.remoteMap[v], items = CHANGELOG[v];
      var inner = '';
      if (hit && hit.body) inner = markdownToHtml(hit.body);
      else if (items) inner = '<ul style="margin:0;padding-left:20px">' + items.map(function (t) { return '<li style="margin:5px 0">' + esc(t) + '</li>'; }).join('') + '</ul>';
      else inner = '<div style="color:#b5b0be;font-size:12px">该版本暂无内置摘要。<button type="button" data-wn-rel="1" style="background:none;border:none;color:#b9aeff;cursor:pointer;text-decoration:underline;padding:0;font-size:12px">在发布页查看详情 →</button></div>';
      return '<div style="padding:11px 13px;border-radius:10px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.08);margin-bottom:9px"><div style="font-weight:700;color:#f5d27a;margin-bottom:5px;font-size:13px">v' + esc(v) + '</div>' + inner + '</div>';
    }
    function renderBody() {
      var bodyEl = mask.querySelector('#wnBody'); if (!bodyEl) return;
      var vs = stateObj.versions, top = '', bodyHtml = '';
      if (vs.length > 1) {
        top = '<div style="margin-bottom:10px;padding:8px 11px;border-radius:8px;background:rgba(139,123,240,.1);font-size:12px;color:#d4ceff;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>本次升级跨越 ' + vs.length + ' 个版本，可逐个查看跳过的更新：</span><button type="button" class="nt-btn2" id="wnToggleAll" style="padding:3px 9px;font-size:11px;cursor:pointer">' + (stateObj.expandAll ? '只看单个版本' : '展开全部') + '</button></div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' + vs.map(function (v, idx) {
            var on = !stateObj.expandAll && idx === stateObj.curIdx;
            return '<button type="button" data-wn-ver="' + idx + '" style="padding:4px 11px;border-radius:999px;font-size:12px;cursor:pointer;border:1px solid ' + (on ? '#8b7bf0' : 'rgba(255,255,255,.18)') + ';background:' + (on ? '#8b7bf0' : 'rgba(255,255,255,.04)') + ';color:' + (on ? '#fff' : '#d6d2dc') + '">v' + esc(v) + '</button>';
          }).join('') + '</div>';
      }
      if (stateObj.expandAll || vs.length === 1) bodyHtml = vs.map(cardHtml).join('');
      else bodyHtml = cardHtml(vs[Math.min(stateObj.curIdx, vs.length - 1)] || targetVer);
      bodyEl.innerHTML = top + bodyHtml + '<div style="margin-top:6px;padding:9px 12px;border-radius:8px;background:rgba(139,123,240,.1);font-size:12px;color:#c5bcff">提示：本地音频识别模型不包含在更新内；未安装模型的朋友解压到 %APPDATA%\\JIZURA\\asr-models 即可使用语音识别。</div>';
      bodyEl.querySelectorAll('[data-wn-ver]').forEach(function (btn) { btn.onclick = function () { stateObj.curIdx = +btn.getAttribute('data-wn-ver'); stateObj.expandAll = false; renderBody(); }; });
      var tog = bodyEl.querySelector('#wnToggleAll'); if (tog) tog.onclick = function () { stateObj.expandAll = !stateObj.expandAll; renderBody(); };
      bodyEl.querySelectorAll('[data-wn-rel]').forEach(function (b) { b.onclick = function () { try { global.jzNative.updater.openReleases(); } catch (e) {} }; });
    }
    mask.innerHTML =
      '<div class="nt-modal" style="max-width:580px;width:92vw;border:1px solid rgba(139,123,240,.45);border-radius:14px;background:#1e222c;color:#ece9e2;box-shadow:0 24px 70px rgba(0,0,0,.6)">' +
      '  <div class="nt-modal-head" style="border-bottom:1px solid rgba(255,255,255,.1)"><h3 style="margin:0;font-size:16px">✨ v' + esc(targetVer) + ' 更新啦</h3><button class="nt-x" id="wnCloseX" style="font-size:18px">×</button></div>' +
      '  <div class="nt-modal-body" id="wnBody" style="padding:14px 18px;font-size:13px;line-height:1.65;max-height:62vh;overflow-y:auto"></div>' +
      '  <div class="nt-modal-foot" style="border-top:1px solid rgba(255,255,255,.1);padding:12px 20px">' +
      '    <button class="nt-btn2 ghost" id="wnFullRel" style="margin-right:auto">查看完整发布页</button>' +
      '    <button class="nt-btn2" id="wnLater">稍后</button>' +
      '    <button class="nt-btn2 primary" id="wnOk" style="background:#8b7bf0;color:#fff;border:none;padding:6px 18px;border-radius:7px;font-weight:600;cursor:pointer;margin-left:8px">好，去体验</button>' +
      '  </div></div>';
    doc.body.appendChild(mask);
    renderBody();
    if (global.jzNative && global.jzNative.updater && typeof global.jzNative.updater.fetchReleaseNotes === 'function') {
      global.jzNative.updater.fetchReleaseNotes().then(function (r) {
        if (!mask.isConnected || !r || !r.ok || !Array.isArray(r.releases)) return;
        var remoteVers = r.releases.map(function (x) { return x.tag; });
        var merged = computeMissedVersions(fromV, targetVer, remoteVers);
        if (!merged.length) merged = [targetVer];
        r.releases.forEach(function (x) {
          if (!x || x.tag == null) return;
          stateObj.remoteMap[normVer(x.tag)] = x;
          stateObj.remoteMap[x.tag] = x;
        });
        stateObj.versions = merged; stateObj.curIdx = merged.length - 1;
        renderBody();
      }).catch(function () {});
    }
    function dismiss() { try { localStorage.setItem(SEEN_KEY, targetVer); } catch (e) {} if (mask.parentNode) mask.parentNode.removeChild(mask); }
    mask.querySelector('#wnCloseX').onclick = dismiss;
    mask.querySelector('#wnLater').onclick = dismiss;
    mask.querySelector('#wnOk').onclick = dismiss;
    mask.addEventListener('click', function (e) { if (e.target === mask) dismiss(); });
    mask.querySelector('#wnFullRel').onclick = function () {
      dismiss();
      try { if (global.jzNative && global.jzNative.updater && global.jzNative.updater.openReleases) global.jzNative.updater.openReleases(); } catch (e) {}
    };
  }
  global.JIZURA_WHATSNEW = { show: showWhatsNew, computeMissedVersions: computeMissedVersions };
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
        var fromUpd = r && r.updatedFromInstall && String(r.updatedFromInstall).replace(/^v/, '') === '2.2.7';
        if (!fromUpd) return;
        setTimeout(function () {
          showWhatsNew(false, r.prevVersionBeforeUpdate ? { fromVersion: r.prevVersionBeforeUpdate } : {});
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
