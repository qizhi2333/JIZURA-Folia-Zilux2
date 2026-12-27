/* ============================================================
   JIZURA desktop — 时间轴面板（剪映 / PR 式）
   ------------------------------------------------------------
   双模式（同一个文件，两种宿主）：
     独立窗口模式：页面是 desktop/renderer/timeline.html（顶层
       BrowserWindow）。可以拖到程序窗口之外 / 副屏。本模式不加载
       引擎，只靠主窗口推来的快照绘制，操作经 IPC 回传。
     内嵌回退模式：主窗口里的 #tlPanel（position:fixed）。用于非
       Electron 环境或旧 preload（没有 timeline IPC）。内嵌模式超出
       主窗口的部分会被窗口裁切，需要拖到副屏请用独立窗口。

   轨道（自上而下）：
     标尺   时间刻度，点击/拖动定位播放头
     间奏   可拖动、可拉伸两端、可删除
     歌词行 每行一个片段：拖动 = 改开始时间；拖右端 = 改显示时长
     镜头   每个镜头一个片段（只读，用于观察编排）
   快捷操作：
     双击空白处        在该处插入 4 秒间奏
     选中片段后 Delete  删除间奏
     Ctrl+滚轮          缩放；Shift+滚轮 / 拖标尺 横向滚动
   ============================================================ */
(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const app = () => window.JIZURA_APP;
const J = () => window.J;

const WIN_MODE = !!window.JZ_TIMELINE_WINDOW;
const RULER_H = 26, TRACK_H = 30, GAP = 4, IL_H = 22, TOP_PAD = 6;
const MIN_ZOOM = 1, MAX_ZOOM = 400;
const state = { z: 1, off: 0, drag: null, hover: null, sel: null, lastW: 0, lastH: 0, built: false, lastSig: '', audioSent: false };

/* 2.x 主题：画布读不到 CSS 变量，取 theme.js 暴露的当前主题色（深/浅自动切换） */
const THEME_FALLBACK = {
  bg: '#151518', bgAlt: '#1c1c20', bandA: '#1c1c20', bandB: '#242429', ruler: '#242429', rulerLine: '#2e2e35',
  tick: '#4a4a55', text: '#8b8882', textStrong: '#b8b5ae', wave: '#2e2e35', beat: 'rgba(255,255,255,0.10)',
  accent: '#8b7bf0', accentSoft: '#a99dff', dim: 'rgba(255,255,255,0.14)',
  clipIdle: '#2a3a48', clipOn: '#4a3f6e', clipIdleEdge: '#5a86a8', clipOnEdge: '#8b7bf0',
  interlude: '#2e2e35', custom: '#8b8882', label: '#e8e6e2', grip: 'rgba(255,255,255,0.45)'
};
function TH() { return window.JZ_THEME_TL || THEME_FALLBACK; }
function rgba(hex, a) {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  if (!isFinite(n)) return 'rgba(255,255,255,' + a + ')';
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}
/* theme.js 只给画布通用色；这里补上本面板专用色 */
function tlColors() {
  const base = window.JZ_THEME;
  if (!base) return THEME_FALLBACK;
  const light = base.bgAlt === '#ffffff';
  return Object.assign({}, THEME_FALLBACK, {
    bg: base.bg, bgAlt: base.bgAlt, ruler: base.panel, rulerLine: base.grid, tick: base.tick,
    text: base.text, textStrong: base.textStrong, wave: base.grid, beat: base.dim,
    accent: base.accent, accentSoft: base.accentSoft, dim: base.dim,
    bandA: base.bgAlt, bandB: base.panel,
    clipIdle: light ? '#d7e2ec' : '#2a3a48', clipOn: light ? '#d5cef2' : '#4a3f6e',
    clipIdleEdge: light ? '#4c8fb4' : '#5a86a8', clipOnEdge: base.accent,
    interlude: base.grid, custom: base.text, label: light ? '#23211f' : '#e8e6e2',
    grip: light ? 'rgba(24,21,18,0.35)' : 'rgba(255,255,255,0.45)'
  });
}
/* 独立窗口模式：主窗口推来的最新快照 */
const remote = { snap: null, lastSent: 0 };

function plan() { return WIN_MODE ? (remote.snap && remote.snap.plan) : (app() ? app().state.plan : null); }
function project() { return WIN_MODE ? (remote.snap && remote.snap.project) : (app() ? app().state.project : null); }
function dur() { const p = plan(); return p ? Math.max(0.001, p.duration) : 1; }
function audio() { return WIN_MODE ? (remote.snap && remote.snap.audio) : (app() ? app().state.audio : null); }
function curT() { return WIN_MODE ? (remote.snap ? remote.snap.t : 0) : app().state.t; }
function isPlaying() { return WIN_MODE ? !!(remote.snap && remote.snap.playing) : !!(app() && app().state.playing); }
function canvas() { return $('tlPanelCanvas'); }
function ctx2d() { const c = canvas(); return c ? c.getContext('2d') : null; }

/* -------------------------------------------- 独立窗口模式：IPC 代理 */
const native = () => (window.jzNative && window.jzNative.timeline) || null;
function sendAction(type) {
  const n = native();
  if (!n || !n.action) return;
  const args = Array.prototype.slice.call(arguments, 1);
  try { n.action({ type: type, args: args }); } catch (e) { /* IPC 不可用时静默 */ }
}
function sendThrottled(type) {
  const now = performance.now();
  if (now - remote.lastSent < 33) return;
  remote.lastSent = now;
  sendAction.apply(null, arguments);
}
function seekTo(t) {
  if (WIN_MODE) { sendAction('seek', t); if (remote.snap) remote.snap.t = t; draw(); return; }
  app().actions.seek(t); draw();
}
function pause() {
  if (WIN_MODE) { if (isPlaying()) sendAction('pause'); return; }
  if (app().state.playing) app().actions.pause();
}
function pushEdit() {
  if (WIN_MODE) { sendAction('pushEdit'); return; }
  const a = app(); if (a && a.actions.pushEdit) a.actions.pushEdit();
}
function flushSave() {
  if (WIN_MODE) { sendAction('flushSave'); return; }
  const a = app(); if (a && a.actions.flushSave) a.actions.flushSave();
}
function toast(msg) {
  if (WIN_MODE) return;
  if (app() && app().view.onToast) app().view.onToast(msg);
}
/* 拖动中：本地先乐观更新让片段跟手，再按约 30Hz 节流回传主窗口。 */
function editLine(i, start) {
  const ln = plan() && plan().lines[i];
  if (!ln) return;
  if (WIN_MODE) { ln.start = start; sendThrottled('setLineTime', i, start); }
  else app().actions.setLineTime(i, start);
}
function editLineDuration(i, secs) {
  const ln = plan() && plan().lines[i];
  if (!ln) return;
  if (WIN_MODE) { ln.visEnd = ln.start + secs; sendThrottled('setLineDuration', i, secs); }
  else app().actions.setLineDuration(i, secs);
}
function editInterlude(id, patch) {
  if (WIN_MODE) {
    const il = ((plan() && plan().interludes) || []).find((it) => it.id === id);
    if (il) Object.assign(il, patch);
    sendThrottled('updateInterlude', id, patch);
  } else app().actions.updateInterlude(id, patch);
}
function addInterlude(t, secs) {
  if (WIN_MODE) sendAction('addInterlude', t, secs);
  else app().actions.addInterlude(t, secs);
}
function removeInterlude(id) {
  if (WIN_MODE) sendAction('removeInterlude', id);
  else app().actions.removeInterlude(id);
}

function view() {
  const D = dur(), vd = D / state.z;
  state.off = Math.min(Math.max(0, state.off), Math.max(0, D - vd));
  return { D: D, vd: vd, off: state.off };
}
function fitAll() { state.z = 1; state.off = 0; draw(); }
function zoomAt(f, t) {
  const v = view();
  const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, state.z * f));
  const frac = (t - v.off) / v.vd;
  state.z = z; state.off = t - frac * (v.D / z); view(); draw();
}
function tAt(ev) {
  const r = canvas().getBoundingClientRect(), v = view();
  return v.off + Math.min(1, Math.max(0, (ev.clientX - r.left) / Math.max(1, r.width))) * v.vd;
}
function xOf(t, w, vd, off) { return (t - off) / vd * w; }

function trackTop() { return TOP_PAD + RULER_H + GAP; }
function ilTop() { return trackTop(); }
function lineTop() { return ilTop() + IL_H + GAP; }
function cutTop() { return lineTop() + TRACK_H + GAP; }

function ensureSize() {
  const c = canvas(); if (!c) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.max(10, c.clientWidth), ch = Math.max(10, c.clientHeight);
  if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) { c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); }
  return { w: c.width, h: c.height, dpr: dpr };
}
function mono(px, dpr) { return Math.round(px * dpr) + 'px ui-monospace, Consolas, monospace'; }
function fmt(t) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60), s = t - m * 60;
  return String(m).padStart(2, '0') + ':' + s.toFixed(2).padStart(5, '0');
}

function draw() {
  const c = canvas(), x = ctx2d(); if (!c || !x) return;
  const P = plan(); if (!P) return;
  const size = ensureSize(), w = size.w, h = size.h, dpr = size.dpr;
  const v = view(), D = v.D, vd = v.vd, off = v.off;
  const X = (t) => xOf(t, w, vd, off);
  const eng = WIN_MODE ? null : J();
  const layoutOrder = eng ? eng.LAYOUT_ORDER : null;
  const layoutDefs = eng ? eng.LAYOUTS : null;
  const C = tlColors();
  x.fillStyle = C.bg; x.fillRect(0, 0, w, h);

  /* 波形（背景层） */
  const A = audio();
  if (A && A.peaks) {
    const pk = A.peaks, n = pk.length, sd = A.duration || D;
    const top = trackTop(), bot = cutTop() + TRACK_H;
    x.fillStyle = C.wave;
    for (let px = 0; px < w; px += 2) {
      const t = off + px / w * vd;
      if (t > sd) break;
      const val = pk[Math.min(n - 1, Math.floor(t / sd * n))] || 0;
      const hh = val * (bot - top) * 0.42;
      x.fillRect(px, (top + bot) / 2 - hh / 2, 1.5, hh);
    }
    if (A.beats && A.beats.length) {
      x.strokeStyle = C.beat; x.lineWidth = Math.max(1, dpr);
      for (const b of A.beats) {
        const bx = X(b); if (bx < 0 || bx > w) continue;
        x.beginPath(); x.moveTo(bx, trackTop() * dpr); x.lineTo(bx, (cutTop() + TRACK_H) * dpr); x.stroke();
      }
    }
  }

  /* 标尺 */
  const ry = TOP_PAD;
  x.fillStyle = C.ruler; x.fillRect(0, ry, w, RULER_H * dpr);
  x.fillStyle = C.rulerLine; x.fillRect(0, ry + RULER_H * dpr - Math.max(1, dpr), w, Math.max(1, dpr));
  const step = niceStep(vd / Math.max(1, w / (90 * dpr)));
  x.font = mono(10, dpr); x.textBaseline = 'middle'; x.textAlign = 'left';
  for (let t = Math.ceil(off / step) * step; t <= off + vd + 1e-6; t += step) {
    const px = Math.round(X(t));
    x.fillStyle = C.tick; x.fillRect(px, ry + RULER_H * dpr - 7 * dpr, Math.max(1, dpr), 7 * dpr);
    x.fillStyle = C.textStrong; x.fillText(fmt(t), px + 4 * dpr, ry + RULER_H * dpr / 2);
  }

  /* 轨道底色 */
  const bands = [[ilTop(), IL_H, C.bandA], [lineTop(), TRACK_H, C.bandB], [cutTop(), TRACK_H, C.bandA]];
  for (const band of bands) { x.fillStyle = band[2]; x.fillRect(0, band[0] * dpr, w, band[1] * dpr); }

  /* 镜头轨（只读） */
  for (const cut of P.cuts) {
    const x0 = X(cut.start), x1 = X(cut.end);
    if (x1 < 0 || x0 > w) continue;
    const hue = layoutOrder ? (layoutOrder.indexOf(cut.layout) * 37 + 30) % 360 : 200;
    x.fillStyle = cut.custom ? rgba(C.custom, .35) : 'hsla(' + hue + ',45%,58%,0.30)';
    x.fillRect(x0, cutTop() * dpr, Math.max(1, x1 - x0 - 1), TRACK_H * dpr);
    x.fillStyle = cut.custom ? C.custom : 'hsla(' + hue + ',55%,62%,0.95)';
    x.fillRect(x0, cutTop() * dpr, Math.max(1, 2 * dpr), TRACK_H * dpr);
    if (x1 - x0 > 40 * dpr) {
      x.save(); x.beginPath(); x.rect(x0, cutTop() * dpr, x1 - x0, TRACK_H * dpr); x.clip();
      x.fillStyle = rgba(C.label, .85); x.font = mono(10, dpr); x.textBaseline = 'middle';
      const def = layoutDefs ? layoutDefs[cut.layout] : null;
      const nm = cut.custom ? '间奏' : ((def && def.name) || cut.layout);
      x.fillText(nm, x0 + 5 * dpr, (cutTop() + TRACK_H / 2) * dpr);
      x.restore();
    }
  }

  /* 歌词行轨 */
  const pj = project();
  const LT = (pj && pj.timing && pj.timing.lineTimes) || {};
  const SK = P.stableKeys || null;
  for (const ln of P.lines) {
    const x0 = X(ln.start), x1 = X(ln.visEnd != null ? ln.visEnd : ln.end);
    if (x1 < 0 || x0 > w) continue;
    const on = (state.hover && state.hover.type === 'line' && state.hover.i === ln.index) ||
               (state.sel && state.sel.type === 'line' && state.sel.i === ln.index);
    const manual = LT[ln.index] != null || Object.keys(LT).some((k) => !/^\d+$/.test(k) && k === (SK && SK[ln.index]));
    x.fillStyle = ln.interlude ? C.interlude : on ? C.clipOn : C.clipIdle;
    x.fillRect(x0, lineTop() * dpr, Math.max(2, x1 - x0 - 1), TRACK_H * dpr);
    x.fillStyle = on ? C.accent : manual ? C.accentSoft : C.clipIdleEdge;
    x.fillRect(x0, lineTop() * dpr, Math.max(1, 2 * dpr), TRACK_H * dpr);
    if (x1 - x0 > 30 * dpr) {
      x.save(); x.beginPath(); x.rect(x0, lineTop() * dpr, x1 - x0 - 2, TRACK_H * dpr); x.clip();
      x.fillStyle = C.label; x.font = mono(11, dpr); x.textBaseline = 'middle';
      x.fillText(String(ln.index + 1).padStart(2, '0') + '  ' + (ln.interlude ? '间奏' : ln.text), x0 + 6 * dpr, (lineTop() + TRACK_H / 2) * dpr);
      x.fillStyle = on ? C.accentSoft : C.grip;
      x.fillRect(x1 - 5 * dpr, (lineTop() + 6) * dpr, 2 * dpr, (TRACK_H - 12) * dpr);
      x.restore();
    }
  }

  /* 间奏轨 */
  for (const il of P.interludes || []) {
    const x0 = X(il.start), x1 = X(il.end);
    if (x1 < 0 || x0 > w) continue;
    const on = state.sel && state.sel.type === 'il' && state.sel.id === il.id;
    x.fillStyle = rgba(C.accent, on ? .55 : .30);
    x.fillRect(x0, ilTop() * dpr, Math.max(2, x1 - x0 - 1), IL_H * dpr);
    x.strokeStyle = C.accent; x.lineWidth = Math.max(1, dpr);
    x.strokeRect(x0 + 0.5, ilTop() * dpr + 0.5, Math.max(2, x1 - x0 - 2), IL_H * dpr - 1);
    if (x1 - x0 > 32 * dpr) {
      x.fillStyle = C.accentSoft; x.font = mono(10, dpr); x.textBaseline = 'middle';
      x.fillText('间奏 ' + (il.end - il.start).toFixed(1) + 's', x0 + 6 * dpr, (ilTop() + IL_H / 2) * dpr);
    }
  }

  /* 导出范围 */
  const R = WIN_MODE ? (remote.snap && remote.snap.range) : app().queries.exportRange();
  if (R) { x.fillStyle = rgba(C.accent, .10); x.fillRect(X(R.t0), 0, X(R.t1) - X(R.t0), h); }

  /* 播放头 */
  const px = Math.round(X(curT()));
  x.fillStyle = C.accent; x.fillRect(px - dpr, 0, 2 * dpr, h);
  x.beginPath(); x.moveTo(px - 6 * dpr, 0); x.lineTo(px + 6 * dpr, 0); x.lineTo(px, 8 * dpr); x.closePath(); x.fill();

  /* 滚动条 */
  if (state.z > 1) {
    x.fillStyle = C.dim; x.fillRect(0, h - 3 * dpr, w, 3 * dpr);
    x.fillStyle = C.accent; x.fillRect(off / D * w, h - 3 * dpr, Math.max(6, vd / D * w), 3 * dpr);
  }
}

function niceStep(raw) {
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(0.01, raw))));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

/* 命中测试：返回 { type, ... } */
function hit(ev) {
  const r = canvas().getBoundingClientRect();
  const y = ev.clientY - r.top;
  const t = tAt(ev);
  const w = r.width, v = view(), vd = v.vd, off = v.off;
  const px = (t - off) / vd * w;
  const near = (a, b, n) => Math.abs(a - b) <= n;
  const P = plan();
  if (!P) return { type: 'empty' };
  for (const il of (P.interludes || [])) {
    const x0 = xOf(il.start, w, vd, off), x1 = xOf(il.end, w, vd, off);
    if (y >= ilTop() && y <= ilTop() + IL_H) {
      if (near(px, x1, 7)) return { type: 'il-end', id: il.id };
      if (near(px, x0, 7)) return { type: 'il-start', id: il.id };
      if (px > x0 && px < x1) return { type: 'il', id: il.id };
    }
  }
  for (const ln of P.lines) {
    const x0 = xOf(ln.start, w, vd, off), x1 = xOf(ln.visEnd != null ? ln.visEnd : ln.end, w, vd, off);
    if (y >= lineTop() && y <= lineTop() + TRACK_H) {
      if (near(px, x1, 7)) return { type: 'line-end', i: ln.index };
      if (near(px, x0, 7)) return { type: 'line', i: ln.index };
      if (px > x0 && px < x1) return { type: 'line', i: ln.index };
    }
  }
  if (y >= TOP_PAD && y <= TOP_PAD + RULER_H) return { type: 'ruler' };
  return { type: 'empty' };
}

function dragStart(ev) {
  const h = hit(ev);
  if (h.type === 'ruler') { state.drag = { type: 'seek' }; seekTo(tAt(ev)); return; }
  if (h.type === 'empty') { state.sel = null; draw(); return; }
  pushEdit();
  pause();
  state.drag = h; state.sel = h; draw();
}

function dragMove(ev) {
  if (!state.drag) {
    const nh = hit(ev);
    if (JSON.stringify(nh) !== JSON.stringify(state.hover)) { state.hover = nh; canvas().style.cursor = cursorFor(nh); draw(); }
    return;
  }
  const d = state.drag, t = tAt(ev);
  const D = dur();
  if (d.type === 'seek') { seekTo(t); return; }
  const P = plan(); if (!P) return;
  if (d.type === 'il' || d.type === 'il-start' || d.type === 'il-end') {
    const il = (P.interludes || []).find((it) => it.id === d.id); if (!il) return;
    if (d.type === 'il') {
      const len = il.end - il.start;
      const s = Math.min(Math.max(0, t), Math.max(0, D - len));
      editInterlude(d.id, { start: s, end: s + len });
    } else if (d.type === 'il-start') {
      editInterlude(d.id, { start: Math.min(t, il.end - 0.5) });
    } else {
      editInterlude(d.id, { end: Math.max(t, il.start + 0.5) });
    }
  } else if (d.type === 'line') {
    const ln = P.lines[d.i]; if (!ln) return;
    if (Math.abs(t - ln.start) < 0.01) return;
    editLine(d.i, t);
  } else if (d.type === 'line-end') {
    const ln = P.lines[d.i]; if (!ln) return;
    editLineDuration(d.i, Math.max(0.4, t - ln.start));
  }
  draw();
}

function dragEnd() {
  if (!state.drag) return;
  state.drag = null;
  flushSave();
  draw();
}

function cursorFor(h) {
  if (h.type === 'il-start' || h.type === 'il-end' || h.type === 'line-end') return 'ew-resize';
  if (h.type === 'il' || h.type === 'line') return 'grab';
  if (h.type === 'ruler') return 'col-resize';
  return 'default';
}

function bindCanvas() {
  const c = canvas();
  c.addEventListener('pointerdown', (ev) => { c.setPointerCapture(ev.pointerId); dragStart(ev); });
  c.addEventListener('pointermove', dragMove);
  c.addEventListener('pointerup', dragEnd);
  c.addEventListener('pointercancel', dragEnd);
  c.addEventListener('dblclick', (ev) => {
    if (hit(ev).type !== 'empty') return;
    addInterlude(tAt(ev), 4);
    state.sel = { type: 'il' };
    draw();
  });
  c.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    if (ev.ctrlKey) { zoomAt(Math.exp(-ev.deltaY * 0.01), tAt(ev)); return; }
    const vd = view().vd;
    const dir = ev.shiftKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY);
    state.off += (dir ? (ev.deltaX || ev.deltaY) : ev.deltaY) / c.clientWidth * vd;
    draw();
  }, { passive: false });
}

function isTyping(ev) { const el = ev.target; return el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName); }
function isVisible() { const p = $('tlPanel'); return p && !p.hidden; }

/* 独立窗口模式：✕ / 复位经 IPC 交给主进程（窗口显隐与位置由主进程管理）。 */
function winClose() { const n = native(); if (n && n.close) n.close(); }
function winReset() { const n = native(); if (n && n.reset) n.reset(); }

function show() { const p = $('tlPanel'); if (!p) return; p.hidden = false; draw(); }
function hide() { const p = $('tlPanel'); if (p) p.hidden = true; }
/* 按钮入口：有 timeline IPC → 开独立窗口；否则回退内嵌面板。
 * 独立窗口的开关状态由主进程管理，这里不做本地 toggle。 */
function toggle() {
  const n = native();
  if (n && n.open) { n.open(); return; }
  if (isVisible()) hide(); else show();
}
/* 内嵌模式复位：回到 CSS 默认位置与大小 */
function resetPosition() {
  const p = $('tlPanel'); if (!p) return;
  p.style.left = ''; p.style.top = ''; p.style.right = ''; p.style.bottom = '';
  p.style.width = ''; p.style.height = '';
  p.hidden = false; fitAll(); draw();
}

/* ------------------------------------------- 独立窗口模式：收快照 / 发动作 */
function initWindowMode() {
  const n = native();
  if (!n || !n.onState) return false;
  n.onState((snap) => { remote.snap = snap; draw(); });
  return true;
}

/* ------------------------------------- 主窗口侧：生成快照 / 处理回传动作 */
/** 精简快照：只带时间轴绘制必需的字段，避免 IPC 负载过大。 */
function buildSnapshot() {
  const a = app(); if (!a || !a.state.plan) return null;
  const P = a.state.plan, pj = a.state.project;
  const T = (pj && pj.timing) || {};
  const LT = T.lineTimes || {};
  const stable = Object.keys(LT).some((k) => !/^\d+$/.test(k));
  return {
    t: a.state.t,
    playing: !!a.state.playing,
    plan: {
      duration: P.duration,
      lines: P.lines.map((l) => ({ index: l.index, text: l.text, interlude: !!l.interlude, start: l.start, end: l.end, visEnd: l.visEnd })),
      cuts: P.cuts.map((c) => ({ start: c.start, end: c.end, layout: c.layout, custom: !!c.custom, line: c.line })),
      interludes: (P.interludes || []).map((it) => ({ id: it.id, start: it.start, end: it.end })),
      stableKeys: stable ? P.stableKeys : null
    },
    project: { timing: { lineTimes: LT } },
    audio: null,
    range: null
  };
}
function audioSnapshot() {
  const A = app() && app().state.audio;
  if (!A || !A.peaks) return null;
  return { peaks: Array.from(A.peaks), duration: A.duration, beats: A.beats ? A.beats.slice(0, 2000) : null };
}

/* 快照缓存：播放头每帧都在动，但行 / 镜头 / 间奏这些结构只有编辑时才变。
   原先每 33ms 把 lines、cuts 全量 map 一遍（一首长歌几百个镜头 → 每秒上万个对象分配
   + 30 次跨进程序列化），是 Folia 等重渲染模式下「卡卡的」的直接来源之一。
   这里按 plan 引用 + 规模做指纹：结构没变就复用上次的 plan/project 部分，只刷新 t / playing / range。 */
let snapCache = null;
function planFingerprint(a) {
  const P = a.state.plan, T = (a.state.project && a.state.project.timing) || {};
  const LT = T.lineTimes || {};
  return [P, P.lines.length, P.cuts.length, (P.interludes || []).length, Object.keys(LT).length, Object.keys(T.lineDurations || {}).length].join('|');
}

/** 主窗口侧按约 30Hz 向时间轴窗口推送快照（播放头跟随）。 */
let lastPushAt = 0, pendingPush = false, pushTimer = 0, audioSent = false;
function pushFrame(force) {
  const n = native();
  if (!n || !n.state) return;
  const now = performance.now();
  if (!force && now - lastPushAt < 33) { pendingPush = true; return; }
  lastPushAt = now; pendingPush = false;
  const a = app();
  const fp = a ? planFingerprint(a) : '';
  if (snapCache && snapCache.fp === fp && snapCache.plan) {
    snapCache.snap.t = a.state.t;
    snapCache.snap.playing = !!a.state.playing;
    try { snapCache.snap.range = a.queries.exportRange(); } catch (e) { snapCache.snap.range = null; }
    try { n.state(snapCache.snap); } catch (e) { /* 忽略 */ }
    return;
  }
  const snap = buildSnapshot();
  if (!snap) return;
  try { snap.range = app().queries.exportRange(); } catch (e) { snap.range = null; }
  if (!audioSent) { snap.audio = audioSnapshot(); audioSent = true; }
  snapCache = { fp: fp, snap: snap, plan: snap.plan };
  try { n.state(snap); } catch (e) { /* 忽略 */ }
}
function schedulePush() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = 0;
    if (!pendingPush) return;
    const s = native();
    if (!s || !s.state) return;
    pushFrame(true);
  }, 34);
}

/** 主窗口侧：执行时间轴窗口回传的动作。 */
function runAction(msg) {
  const a = app(); if (!a || !msg || !msg.type) return;
  const A = Array.isArray(msg.args) ? msg.args : [];
  const i = A[0], v = A[1];
  switch (msg.type) {
    case 'seek': a.actions.seek(+i || 0); break;
    case 'pause': a.actions.pause(); break;
    case 'pushEdit': a.actions.pushEdit(); break;
    case 'flushSave': a.actions.flushSave(); break;
    case 'setLineTime': a.actions.setLineTime(i | 0, +v); break;
    case 'setLineDuration': a.actions.setLineDuration(i | 0, +v); break;
    case 'addInterlude': a.actions.addInterlude(+i || 0, +v || 4); break;
    case 'updateInterlude': a.actions.updateInterlude(String(i), v && typeof v === 'object' ? { start: +v.start, end: +v.end } : v); break;
    case 'removeInterlude': a.actions.removeInterlude(String(i)); break;
    default: return;
  }
  pushFrame(true);
}

function bindButtons() {
  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  on('tlPanelClose', () => { if (WIN_MODE) winClose(); else hide(); });
  on('tlPanelFit', () => fitAll());
  on('tlPanelZoomIn', () => zoomAt(1.5, curT()));
  on('tlPanelZoomOut', () => zoomAt(1 / 1.5, curT()));
  on('tlPanelAddIl', () => { addInterlude(curT(), 4); draw(); });
  on('tlPanelDelIl', () => {
    const s = state.sel;
    if (s && s.type === 'il' && s.id) { removeInterlude(s.id); state.sel = null; draw(); }
    else toast('先在间奏轨上选中一段间奏');
  });
  on('tlPanelReset', () => { if (WIN_MODE) winReset(); else resetPosition(); });
  window.addEventListener('resize', () => draw());
  document.addEventListener('keydown', (ev) => {
    if (WIN_MODE && document.activeElement && document.activeElement.tagName === 'INPUT') return;
    if (!WIN_MODE && (!isVisible() || isTyping(ev))) return;
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && state.sel && state.sel.type === 'il' && state.sel.id) {
      ev.preventDefault(); removeInterlude(state.sel.id); state.sel = null; draw();
    } else if (ev.key === 'Escape') { state.sel = null; draw(); }
  });
}

/* ------------------------------------------ 内嵌模式：面板拖动 / 调整大小 */
function bindEmbeddedDrag() {
  const panel = $('tlPanel'), bar = $('tlPanelBar');
  if (!panel || !bar) return;
  let mv = null;
  bar.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('button')) return;
    const r = panel.getBoundingClientRect();
    mv = { dx: ev.clientX - r.left, dy: ev.clientY - r.top };
    bar.setPointerCapture(ev.pointerId);
  });
  bar.addEventListener('pointermove', (ev) => {
    if (!mv) return;
    panel.style.left = (ev.clientX - mv.dx) + 'px';
    panel.style.top = (ev.clientY - mv.dy) + 'px';
    panel.style.right = 'auto'; panel.style.bottom = 'auto';
  });
  bar.addEventListener('pointerup', () => { mv = null; });
  bar.addEventListener('pointercancel', () => { mv = null; });
  const rz = $('tlPanelResizer');
  if (rz) {
    let rs = null;
    rz.addEventListener('pointerdown', (ev) => {
      const r = panel.getBoundingClientRect();
      rs = { w: r.width, h: r.height, x: ev.clientX, y: ev.clientY };
      rz.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    rz.addEventListener('pointermove', (ev) => {
      if (!rs) return;
      panel.style.width = Math.max(420, rs.w + (ev.clientX - rs.x)) + 'px';
      panel.style.height = Math.max(200, rs.h + (ev.clientY - rs.y)) + 'px';
      draw();
    });
    rz.addEventListener('pointerup', () => { rs = null; });
    rz.addEventListener('pointercancel', () => { rs = null; });
  }
}

function init() {
  if (state.built || !$('tlPanelCanvas')) return;
  state.built = true;
  bindCanvas();
  bindButtons();
  if (WIN_MODE) {
    if (!initWindowMode()) {
      const bar = $('tlPanelBar');
      if (bar) { const s = document.createElement('span'); s.className = 'muted'; s.textContent = '（主窗口未连接）'; bar.appendChild(s); }
    }
    draw();
  } else {
    bindEmbeddedDrag();
    /* 内嵌模式每帧跟随：播放头 / 间奏 / 行变化时重绘 */
    const tick = () => {
      requestAnimationFrame(tick);
      const n = native();
      if (n && n.state) {
        /* 独立窗口已打开：以约 30Hz 推送快照，窗口隐藏时主进程不再转发 */
        if (tlOpen) { pushFrame(false); schedulePush(); }
        return;
      }
      if (!isVisible()) return;
      const P = plan();
      const sig = P ? [Math.floor((app().state.t < 0 ? 0 : app().state.t) * 30), P.cuts.length, (P.interludes || []).length, app().state.playing].join('|') : '';
      if (sig !== state.lastSig) { state.lastSig = sig; draw(); }
    };
    let tlOpen = false;
    const n0 = native();
    if (n0 && n0.onOpenChanged) n0.onOpenChanged((open) => { tlOpen = open; if (open) pushFrame(true); });
    if (n0 && n0.onAction) n0.onAction((msg) => runAction(msg));
    if (n0 && n0.bounds) n0.bounds().then((b) => { if (b && b.visible) tlOpen = true; });
    requestAnimationFrame(tick);
  }
}

window.JZ_TIMELINE = {
  show: show, hide: hide, toggle: toggle, redraw: draw,
  /* 「复位」统一入口：有独立窗口时复位它，否则复位内嵌面板 */
  reset: function () { const n = native(); if (n && n.reset) { n.reset(); return; } resetPosition(); },
  pushFrame: pushFrame, runAction: runAction, buildSnapshot: buildSnapshot
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
