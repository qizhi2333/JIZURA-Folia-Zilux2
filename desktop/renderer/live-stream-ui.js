/* desktop/renderer/live-stream-ui.js — 流数据上屏（Live Feed Overlay）
 * 支持来源：HTTP POST / WebSocket 服务端 / UDP / 客户端连外部 WS / MIDI 输入（DNI/MIDI 控台类信号）
 * 数据协议：纯文本（"今晚好"）或 JSON（{text:"今晚好", key:"hp"} / 任意键值对供 {字段名} 模板取用）
 * 绘制层：
 *   - 原生 / Zilux2：挂进 J.Renderer.prototype.frame 尾部，预览与 MP4 导出同步写入画面
 *   - Folia 原版 iframe / 浮动预览：顶部透明覆盖 canvas（position:absolute 叠在 viewport 上）
 */
(function (global) {
  'use strict';
  var doc = global.document;
  var DEFAULTS = {
    enabled: false, httpEnabled: false, httpPort: 18877, udpEnabled: false, udpPort: 18878,
    extWsEnabled: false, extWsUrl: '', midiEnabled: false, midiTrigger: true,
    textTemplate: '{text}', holdSec: 4, fadeSec: 0.4, fontSize: 64, fontFamily: 'sans-serif', fontWeight: 800,
    color: '#ffffff', accentColor: '#8b7bf0', stroke: true, bgBox: true, opacity: 0.96,
    x: 0.5, y: 0.16, align: 'center', multiline: true,
    autoClearLyric: false
  };
  var cfg = Object.assign({}, DEFAULTS), state = { text: '', fields: {}, lastAt: 0, source: '', count: 0, connected: false, midiCount: 0, lastMidi: '' };
  var panelOpen = false, box = null, overlayCv = null, extWs = null, midiAcc = null;

  function loadCfg() {
    try { var raw = localStorage.getItem('jizura.liveStream.v1'); if (raw) cfg = Object.assign({}, DEFAULTS, JSON.parse(raw)); } catch (e) {}
  }
  function saveCfg() { try { localStorage.setItem('jizura.liveStream.v1', JSON.stringify(cfg)); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function applyIncoming(d) {
    if (!d) return;
    state.text = d.text != null ? String(d.text) : '';
    state.fields = d.fields && typeof d.fields === 'object' ? d.fields : {};
    state.lastAt = Date.now(); state.source = d.source || 'http'; state.count++;
    if (cfg.autoClearLyric && state.text) { /* 仅保留最新数据文本，不动歌词轨 */ }
    state.connected = true;
    refreshLiveView();
  }

  function midiToLine(d) {
    state.lastMidi = d.text || ''; state.midiCount++; state.connected = true;
    if (cfg.midiTrigger) {
      var m = /^(\S+)\s*(.*)$/.exec(state.lastMidi);
      state.text = m ? (m[1] + (m[2] ? (' ' + m[2]) : '')) : state.lastMidi;
      state.fields = Object.assign({ midi: state.lastMidi }, state.fields || {});
      state.source = 'midi'; state.lastAt = Date.now();
    }
    refreshLiveView();
  }

  function connectExternalWs() {
    if (extWs) { try { extWs.close(); } catch (e) {} extWs = null; }
    if (!cfg.extWsEnabled || !cfg.extWsUrl) { state.connected = false; refreshLiveView(); return; }
    try {
      extWs = new WebSocket(cfg.extWsUrl);
      extWs.onopen = function () { state.connected = true; refreshLiveView(); };
      extWs.onclose = function () { state.connected = false; refreshLiveView(); };
      extWs.onerror = function () { state.connected = false; refreshLiveView(); };
      extWs.onmessage = function (ev) {
        var raw = ev.data, obj = null;
        try { obj = JSON.parse(raw); } catch (e) {}
        if (!obj) obj = { text: raw };
        var txt = obj.text != null ? obj.text : (obj.value != null ? obj.value : JSON.stringify(obj));
        applyIncoming({ text: txt, fields: obj, source: 'ext-ws' });
      };
    } catch (e) { state.connected = false; }
  }

  function syncBridgeServers() {
    var n = global.jzNative; if (!n || !n.live) return;
    if (cfg.enabled || cfg.httpEnabled || cfg.udpEnabled) {
      n.live.start({ httpPort: +cfg.httpPort || 18877, udpPort: +cfg.udpPort || 18878 });
    } else if (n.live.stop) n.live.stop();
  }

  /* ---------- 模板与绘制 ---------- */
  function renderTextNow(now) {
    if (!cfg.enabled || !state.lastAt) return '';
    var age = (now - state.lastAt) / 1000;
    if (age > cfg.holdSec + cfg.fadeSec) return '';
    var tpl = cfg.textTemplate || '{text}';
    var out = tpl.replace(/\{([^}]+)\}/g, function (_, k) {
      k = k.trim();
      if (k === 'text') return state.text;
      if (k === 'age') return age.toFixed(1);
      var v = state.fields[k];
      return v != null ? (typeof v === 'object' ? JSON.stringify(v) : String(v)) : '';
    });
    return out;
  }
  function drawOverlayOn(ctx, W, H, now) {
    if (!cfg.enabled || !state.lastAt) return;
    var age = (now - state.lastAt) / 1000;
    if (age > cfg.holdSec + cfg.fadeSec) return;
    var alpha = cfg.opacity;
    if (age > cfg.holdSec) alpha *= Math.max(0, 1 - (age - cfg.holdSec) / Math.max(0.05, cfg.fadeSec));
    else alpha *= Math.min(1, 1 + (cfg.fadeSec - age) / Math.max(0.05, cfg.fadeSec) * 0.2);
    var txt = renderTextNow(now); if (!txt.trim()) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    var size = Math.max(12, cfg.fontSize * (W / 1920));
    ctx.font = cfg.fontWeight + ' ' + size + 'px ' + cfg.fontFamily + ', "Microsoft YaHei", sans-serif';
    ctx.textAlign = cfg.align || 'center'; ctx.textBaseline = 'middle';
    var lines = cfg.multiline ? txt.split('\n') : [txt.replace(/\n/g, ' ')];
    var x = W * cfg.x, y = H * cfg.y, lh = size * 1.28;
    var maxW = 0;
    for (var i = 0; i < lines.length; i++) maxW = Math.max(maxW, ctx.measureText(lines[i]).width);
    var padX = size * 0.55, padY = size * 0.32;
    var boxH = lh * lines.length + padY * 2 - (lh - size);
    var boxLeft = cfg.align === 'left' ? x - padX : (cfg.align === 'right' ? x - maxW - padX : x - maxW / 2 - padX);
    if (cfg.bgBox) {
      ctx.fillStyle = 'rgba(10,12,18,0.72)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(boxLeft, y - size * 0.5 - padY + lh / 2 - lh * lines.length / 2 - size * 0.14, maxW + padX * 2, boxH, size * 0.18);
      else ctx.rect(boxLeft, y - size * 0.5 - padY + lh / 2 - lh * lines.length / 2 - size * 0.14, maxW + padX * 2, boxH);
      ctx.fill();
      ctx.fillStyle = cfg.accentColor;
      ctx.fillRect(boxLeft, y - size * 0.5 - padY + lh / 2 - lh * lines.length / 2 - size * 0.14, Math.max(3, size * 0.06), boxH);
    }
    var startY = y - (lines.length - 1) * lh / 2;
    for (var j = 0; j < lines.length; j++) {
      if (cfg.stroke) { ctx.lineWidth = Math.max(2, size * 0.12); ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.strokeText(lines[j], x, startY + j * lh); }
      ctx.fillStyle = cfg.color; ctx.fillText(lines[j], x, startY + j * lh);
    }
    ctx.restore();
  }

  function wrapRendererForOverlay() {
    var J = global.J; if (!J || !J.Renderer || !J.Renderer.prototype || J.Renderer.prototype.__jzLiveOverlay) return;
    var proto = J.Renderer.prototype, prev = proto.frame;
    proto.frame = function (ctx, plan, t, opt) {
      var r = prev.call(this, ctx, plan, t, opt);
      try {
        // 仅真实画布帧叠上屏文字（缩略图 opt.thumb / 部分局部编译带 W/H 一致同样叠加）
        if (opt && opt.noHud && ctx.canvas.width < 900) return r;  // 缩略图/预设小卡不叠流数据文字
        var scale = (opt && opt.scale) || 1;
        var cw = ctx.canvas.width / scale, ch = ctx.canvas.height / scale;
        var W = (plan && plan.W) || cw, H = (plan && plan.H) || ch;
        ctx.save();
        ctx.setTransform(ctx.canvas.width / W, 0, 0, ctx.canvas.height / H, 0, 0);
        drawOverlayOn(ctx, W, H, Date.now());
        ctx.restore();
      } catch (e) {}
      return r;
    };
    proto.__jzLiveOverlay = true;
  }

  function ensureOverlayCanvas() {
    if (overlayCv && overlayCv.isConnected) return overlayCv;
    var vp = doc.getElementById('viewport'); if (!vp) return null;
    overlayCv = doc.createElement('canvas');
    overlayCv.id = 'liveStreamOverlay';
    overlayCv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6;display:none';
    vp.appendChild(overlayCv);
    return overlayCv;
  }
  function drawIframeOverlay() {
    var cv = ensureOverlayCanvas(); if (!cv) return;
    var show = cfg.enabled && !!renderTextNow(Date.now()) && global.JIZURA_APP && global.JIZURA_APP.state && global.JIZURA_APP.state.project && global.JIZURA_APP.state.project.mode === 'folia';
    cv.style.display = show ? 'block' : 'none';
    if (!show) return;
    var dpr = Math.min(2, global.devicePixelRatio || 1), w = Math.max(320, cv.clientWidth), h = Math.max(180, cv.clientHeight);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    var ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    // drawOverlayOn 用相对 W/H 的缩放，按 1920 宽基准映射
    drawOverlayOn(ctx, w, h, Date.now());
  }

  function refreshLiveView() {
    if (!box || !panelOpen) return;
    var st = doc.getElementById('lsLiveText'), meta = doc.getElementById('lsMeta');
    if (st) st.textContent = state.text || '（等待数据…）';
    if (meta) meta.textContent = (state.connected ? '● 已连接' : '○ 等待数据源') + ' · 已收 ' + state.count + ' 条' + (state.source ? ' · 最近来源 ' + state.source : '') + (state.lastMidi ? ' · 最近MIDI ' + state.lastMidi : '');
  }

  function buildPanel() {
    if (box && box.isConnected) return box;
    box = doc.createElement('section');
    box.id = 'liveStreamPanel';
    box.className = 'ls-panel';
    box.style.cssText = 'margin:12px 0;padding:12px;border-radius:10px;background:var(--jz-s1,#191c23);border:1px solid var(--jz-line,rgba(255,255,255,.1));font-size:12px;color:var(--jz-tx,#e6e3dc)';
    box.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">' +
      '  <h3 style="margin:0;font-size:14px">📡 流数据上屏（Live Feed）</h3>' +
      '  <label style="margin-left:auto;display:flex;align-items:center;gap:5px;cursor:pointer"><input type="checkbox" id="lsEnabled"> 上屏开关</label>' +
      '</div>' +
      '<div style="background:rgba(139,123,240,.1);padding:7px 9px;border-radius:6px;margin-bottom:9px">' +
      '  <div id="lsLiveText" style="font-weight:700;font-size:14px;color:#d8d0ff;min-height:20px">（等待数据…）</div>' +
      '  <div id="lsMeta" style="font-size:11px;color:var(--jz-tx3,#8d93a1);margin-top:3px">○ 等待数据源</div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
      '  <label>HTTP / WS 本地端口 <input type="number" id="lsHttpPort" value="' + cfg.httpPort + '" style="width:80px;margin-left:4px"> <label style="font-size:11px"><input type="checkbox" id="lsHttpEnabled"> 启用</label></label>' +
      '  <label>UDP 端口 <input type="number" id="lsUdpPort" value="' + cfg.udpPort + '" style="width:80px;margin-left:4px"> <label style="font-size:11px"><input type="checkbox" id="lsUdpEnabled"> 启用</label></label>' +
      '</div>' +
      '<div class="muted" style="font-size:11px;color:#9aa0ad;margin:6px 0">外部程序向 <code>POST http://127.0.0.1:' + cfg.httpPort + '/live</code> 发送文本或 JSON <code>{"text":"..."}</code> 即可上屏；也可连 WebSocket <code>ws://127.0.0.1:' + cfg.httpPort + '/ws</code> 推送。</div>' +
      '<div style="margin:6px 0"><label><input type="checkbox" id="lsExtWs"> 连接外部 WebSocket 地址</label> <input type="text" id="lsExtWsUrl" placeholder="ws://127.0.0.1:8080/stream" value="' + esc(cfg.extWsUrl) + '" style="width:100%;margin-top:4px;box-sizing:border-box"></div>' +
      '<div style="margin:6px 0"><label><input type="checkbox" id="lsMidi"> 启用 MIDI / 控制信号输入</label> <span style="color:#9aa0ad;font-size:11px">（浏览器 WebMIDI，CC/Note 可触发上屏，可在模板用 {midi}</span></div>' +
      '<div style="margin:8px 0"><label style="display:block;margin-bottom:3px">显示模板（{text}=文本，任意 JSON 键名可直接引用）</label><input type="text" id="lsTemplate" value="' + esc(cfg.textTemplate) + '" style="width:100%;box-sizing:border-box"></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
      '  <label>停留秒数 <input type="number" id="lsHold" value="' + cfg.holdSec + '" step="0.5" min="0.5" style="width:70px"></label>' +
      '  <label>字号 <input type="number" id="lsFontSize" value="' + cfg.fontSize + '" min="12" max="200" style="width:70px"></label>' +
      '  <label>文字颜色 <input type="color" id="lsColor" value="' + cfg.color + '"></label>' +
      '  <label>底色/描边 <label><input type="checkbox" id="lsBgBox" ' + (cfg.bgBox ? 'checked' : '') + '> 底框</label></label>' +
      '  <label>横向位置 <input type="range" id="lsX" min="0.05" max="0.95" step="0.01" value="' + cfg.x + '"></label>' +
      '  <label>纵向位置 <input type="range" id="lsY" min="0.05" max="0.95" step="0.01" value="' + cfg.y + '"></label>' +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">' +
      '  <button type="button" class="ghost small" id="lsDemoBtn">▶ 模拟推一条测试</button>' +
      '  <button type="button" class="ghost small" id="lsCopyApiBtn">复制 HTTP 推送示例</button>' +
      '  <button type="button" class="ghost small" id="lsClearBtn">清空上屏</button>' +
      '</div>' +
      '<p class="muted" style="font-size:11px;color:#9aa0ad;margin:8px 0 0">提示：原生/Zilux2 模式文字会写入导出成片；Folia 原版模式会在预览上实时叠加，导出成片建议用原生/Zilux2 或另录屏。</p>';
    box.style.display = panelOpen ? 'block' : 'none';
    return box;
  }

  function mountPanel() {
    if (panelOpen && !box) buildPanel();
    if (!box) buildPanel();
    var pane = doc.querySelector('.tabpane[data-pane="style"]') || doc.getElementById('ntDock') || doc.body;
    if (box.parentNode !== pane) {
      if (pane.id === 'ntDock') {
        var wrap = doc.getElementById('liveStreamFloatWrap');
        if (!wrap) {
          wrap = doc.createElement('div'); wrap.id = 'liveStreamFloatWrap';
          wrap.style.cssText = 'position:fixed;right:16px;top:80px;width:380px;max-height:80vh;overflow:auto;z-index:9600;box-shadow:0 12px 40px rgba(0,0,0,.5);border-radius:10px';
          box.style.margin = '0'; doc.body.appendChild(wrap); wrap.appendChild(box);
        } else if (box.parentNode !== wrap) wrap.appendChild(box);
      } else { box.style.position = ''; box.style.width = ''; pane.appendChild(box); }
    }
    box.style.display = panelOpen ? 'block' : 'none';
    bindEvents();
  }

  function bindEvents() {
    if (box.__bound) return; box.__bound = true;
    var set = function (k, v) { cfg[k] = v; saveCfg(); };
    box.querySelector('#lsEnabled').checked = cfg.enabled;
    box.querySelector('#lsHttpEnabled').checked = cfg.httpEnabled;
    box.querySelector('#lsUdpEnabled').checked = cfg.udpEnabled;
    box.querySelector('#lsExtWs').checked = cfg.extWsEnabled;
    box.querySelector('#lsMidi').checked = cfg.midiEnabled;
    box.addEventListener('change', function (e) {
      var id = e.target.id;
      if (id === 'lsEnabled') { set('enabled', e.target.checked); syncBridgeServers(); }
      else if (id === 'lsHttpEnabled') { set('httpEnabled', e.target.checked); syncBridgeServers(); }
      else if (id === 'lsUdpEnabled') { set('udpEnabled', e.target.checked); syncBridgeServers(); }
      else if (id === 'lsHttpPort') { set('httpPort', +e.target.value || 18877); syncBridgeServers(); }
      else if (id === 'lsUdpPort') { set('udpPort', +e.target.value || 18878); syncBridgeServers(); }
      else if (id === 'lsExtWs') { set('extWsEnabled', e.target.checked); connectExternalWs(); }
      else if (id === 'lsExtWsUrl') { set('extWsUrl', e.target.value); connectExternalWs(); }
      else if (id === 'lsMidi') { set('midiEnabled', e.target.checked); initMidi(); }
      else if (id === 'lsTemplate') set('textTemplate', e.target.value);
      else if (id === 'lsHold') set('holdSec', Math.max(0.5, +e.target.value || 4));
      else if (id === 'lsFontSize') set('fontSize', Math.max(12, +e.target.value || 64));
      else if (id === 'lsColor') set('color', e.target.value);
      else if (id === 'lsBgBox') set('bgBox', e.target.checked);
      else if (id === 'lsX') set('x', +e.target.value);
      else if (id === 'lsY') set('y', +e.target.value);
    });
    box.querySelector('#lsDemoBtn').addEventListener('click', function () {
      applyIncoming({ text: '实时流数据测试 ' + new Date().toLocaleTimeString(), fields: { text: '实时流数据测试' }, source: 'demo' });
      cfg.enabled = true; box.querySelector('#lsEnabled').checked = true; saveCfg(); syncBridgeServers();
    });
    box.querySelector('#lsCopyApiBtn').addEventListener('click', function () {
      var cmd = 'curl -X POST http://127.0.0.1:' + cfg.httpPort + '/live -H "Content-Type: application/json" -d "{\\"text\\":\\"你好，弹幕\\"}"';
      try { navigator.clipboard.writeText(cmd); } catch (e) {}
      alert('已复制示例命令（可直接发给 Python/弹幕姬/控台脚本）：\n\n' + cmd);
    });
    box.querySelector('#lsClearBtn').addEventListener('click', function () { state.lastAt = 0; refreshLiveView(); });
  }

  function initMidi() {
    if (!cfg.midiEnabled || !global.navigator || !navigator.requestMIDIAccess) return;
    navigator.requestMIDIAccess({ sysex: false }).then(function (access) {
      function bindInputs() {
        access.inputs.forEach(function (inp) {
          inp.onmidimessage = function (msg) {
            var d = msg.data; if (!d || d.length < 3) return;
            var type = d[0] & 0xF0, ch = (d[0] & 0x0F) + 1, note = d[1], vel = d[2];
            var label = (type === 0x90 ? 'NOTE_ON' : type === 0x80 ? 'NOTE_OFF' : type === 0xB0 ? 'CC' : 'MIDI') + ' ch' + ch + ' #' + note + '=' + vel;
            midiToLine({ text: label });
          };
        });
      }
      bindInputs();
      access.onstatechange = bindInputs;
    }).catch(function () {});
  }

  function boot() {
    loadCfg();
    wrapRendererForOverlay();
    ensureOverlayCanvas();
    var n = global.jzNative;
    if (n && n.live && typeof n.live.onData === 'function') n.live.onData(applyIncoming);
    if (cfg.enabled || cfg.httpEnabled || cfg.udpEnabled) syncBridgeServers();
    if (cfg.extWsEnabled) connectExternalWs();
    if (cfg.midiEnabled) initMidi();
    setInterval(drawIframeOverlay, 60);
    global.JZ_LIVE_STREAM = {
      cfg: cfg, state: state, push: applyIncoming, draw: drawOverlayOn,
      togglePanel: function (force) {
        panelOpen = force != null ? !!force : !panelOpen;
        mountPanel();
        if (!panelOpen && box) {
          // 若浮动层包裹则隐藏
          var w = doc.getElementById('liveStreamFloatWrap'); if (w && box.parentNode === w) box.style.display = 'none';
        }
        return panelOpen;
      },
      openPanel: function () { panelOpen = true; mountPanel(); },
    };
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
