/* ============================================================
   JIZURA — editor UI
   ============================================================ */
(() => {
'use strict';
if (!document.getElementById('app')) return;          // engine-only pages (tests)
const $ = id => document.getElementById(id);
const LS_KEY = 'jizura.project.v1';
const HUD_CHARS = '0123456789:./-_()【】 · No.LYRICRECUNTITLEDXYlinebpminterlude—─／ ';
const ICON = {
  dice: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2" width="12" height="12" rx="2"/><circle cx="5.5" cy="5.5" r="1" fill="currentColor"/><circle cx="10.5" cy="10.5" r="1" fill="currentColor"/><circle cx="10.5" cy="5.5" r="1" fill="currentColor"/><circle cx="5.5" cy="10.5" r="1" fill="currentColor"/></svg>',
  lock: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg>',
  pen: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 13l1-3.5L11 2.5l2.5 2.5L6.5 12z"/><path d="M9.5 4l2.5 2.5"/></svg>',
  tap: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="2.2" fill="currentColor"/><circle cx="8" cy="8" r="5.5"/></svg>',
  range: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 3v10M13 3v10"/><path d="M5.5 8h5M8.5 5.5L11 8l-2.5 2.5"/></svg>',
};

/* T02 补丁①：复用共享控制器状态（J.ui === JIZURA_APP.state），不再自建状态 */
const S = J.ui;
S.mode = S.mode || 'pro';                          // 桌面专有：'easy' | 'pro'（不再有 'mobile'）
S.lineEls = []; S.curLine = -2; S.scrubbing = false; S.openLine = -1; if (!S.selLines) S.selLines = new Set(); if (S.lastSelLine == null) S.lastSelLine = -1;   // 仅本壳使用的 DOM 字段
if (!S.renderer) S.renderer = new J.Renderer();
const LOOP_CYCLE = ['all', 'line', 'cut', false];
const LOOP_COPY = {
  all:  { ja: '循环', en: 'Loop', titleJa: '循环播放整首', titleEn: 'Loop the whole piece' },
  line: { ja: '行循环', en: 'Line loop', titleJa: '循环播放这一行', titleEn: 'Loop this line' },
  cut:  { ja: '镜头循环', en: 'Cut loop', titleJa: '循环播放这个镜头', titleEn: 'Loop this cut' },
  off:  { ja: '循环', en: 'Loop', titleJa: '不循环', titleEn: 'No loop' },
};
const isEn = () => document.documentElement.lang === 'en';
function cutAround(t) {
  const c = J.cutAt(S.plan, t);
  if (c) return c;
  const cs = S.plan.cuts;
  let ans = null;
  for (let i = 0; i < cs.length; i++) { if (cs[i].start <= t) ans = cs[i]; else break; }
  return ans;
}
function loopRange(t) {
  const T = t != null ? t : S.t;
  const endAll = S.plan.duration;
  if (S.loop === 'cut') {
    const cut = cutAround(T);
    return cut ? { start: cut.start, end: cut.end } : { start: 0, end: endAll };
  }
  if (S.loop === 'line') {
    const cut = cutAround(T);
    if (!cut || cut.line < 0) return cut ? { start: cut.start, end: cut.end } : { start: 0, end: endAll };
    const same = S.plan.cuts.filter(c => c.line === cut.line && c.layout !== 'interlude' && c.layout !== 'title');
    if (!same.length) return { start: cut.start, end: cut.end };
    return { start: same[0].start, end: same[same.length - 1].end };
  }
  return { start: 0, end: endAll };
}
function refreshLoopHold(t) {
  S.loopHold = (S.loop === 'line' || S.loop === 'cut') ? loopRange(t != null ? t : S.t) : null;
}
function activeLoopRange() {
  if ((S.loop === 'line' || S.loop === 'cut') && S.loopHold) return S.loopHold;
  return loopRange(S.t);
}
function syncLoopBtn() {
  const b = $('btnLoop'); if (!b) return;
  const key = S.loop || 'off';
  const copy = LOOP_COPY[key] || LOOP_COPY.off;
  const en = isEn();
  b.textContent = en ? copy.en : copy.ja;
  b.title = en ? copy.titleEn : copy.titleJa;
  b.setAttribute('aria-pressed', String(!!S.loop));
  b.dataset.mode = key;
  refreshLoopHold();
}

/* WebAudio player (works inside sandboxed pages where blob media may be blocked) */
const AP = {
  ctx: null, src: null, startAt: 0, base: 0, rate: 1, gain: null, vol: 0.8, muted: false,
  scheduled: false, armed: false, latency: 0,
  readLatency(ctx) {
    const out = typeof ctx.outputLatency === 'number' && isFinite(ctx.outputLatency) ? ctx.outputLatency : 0;
    const base = typeof ctx.baseLatency === 'number' && isFinite(ctx.baseLatency) ? ctx.baseLatency : 0;
    return Math.max(0, Math.min(0.5, out > 0 ? out : base));
  },
  play(buffer, offset, rate = 1) {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const ctx = this.ctx;
    const begin = () => {
      const off = Math.max(0, offset);
      this.base = off; this.stop();
      if (!this.gain) { this.gain = ctx.createGain(); this.gain.connect(ctx.destination); this.applyVol(); }
      const s = ctx.createBufferSource(); s.buffer = buffer; s.connect(this.gain);
      this.rate = rate > 0 ? rate : 1; s.playbackRate.value = this.rate;
      const at = ctx.currentTime + 0.05;
      if (off < buffer.duration - 0.005) { s.start(at, off); this.src = s; }
      this.startAt = at; this.scheduled = true; this.armed = true; this.latency = this.readLatency(ctx);
    };
    this.base = Math.max(0, offset); this.armed = false;
    if (ctx.state === 'running') { begin(); return; }
    const p = ctx.resume();
    if (p && typeof p.then === 'function') p.then(begin, begin); else begin();
  },
  stop() { this.armed = false; if (this.src) { try { this.src.stop(); } catch (e) {} try { this.src.disconnect(); } catch (e) {} this.src = null; } },
  time() {
    if (!this.ctx || !this.armed) return this.base;
    const now = this.ctx.currentTime;
    if (this.scheduled && now < this.startAt) return this.base;
    this.scheduled = false;
    return this.base + (now - this.startAt) * this.rate - this.latency;
  },
  /* preview volume only (exports keep the original level) */
  fade: 1,
  setVol(v, muted) { if (v != null) this.vol = Math.max(0, Math.min(1, v)); if (muted != null) this.muted = !!muted; this.applyVol(); },
  setFade(f) { const nf = Math.max(0, Math.min(1, f == null ? 1 : f)); if (Math.abs(nf - this.fade) > 0.004) { this.fade = nf; this.applyVol(); } },
  applyVol() { if (!this.gain) return; const v = (this.muted ? 0 : this.vol * this.vol) * (this.fade ?? 1); try { this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.015); } catch (e) { this.gain.gain.value = v; } },
};
/* プレビュー音量: remembered per browser */
window.AP = AP;
function initVolume() {
  const el = $('vol'), mb = $('btnMute'); if (!el || !mb) return;
  let v = 0.8, m = false;
  try { const o = JSON.parse(localStorage.getItem('jizura.previewVolume') || 'null'); if (o) { v = +o.v; m = !!o.m; } } catch (e) {}
  if (!(v >= 0 && v <= 1)) v = 0.8;
  const show = () => { el.value = Math.round(AP.vol * 100); mb.textContent = AP.muted || AP.vol === 0 ? '静音' : '音量'; mb.setAttribute('aria-pressed', String(AP.muted)); el.title = '音量 ' + Math.round(AP.vol * 100) + '%'; };
  const save = () => { try { localStorage.setItem('jizura.previewVolume', JSON.stringify({ v: AP.vol, m: AP.muted })); } catch (e) {} };
  AP.setVol(v, m); show();
  el.addEventListener('input', () => { AP.setVol(el.value / 100, false); show(); save(); });
  mb.addEventListener('click', () => { AP.setVol(null, !AP.muted); show(); save(); });
}

/* ---------------- project persistence ---------------- */
function mergeProject(p) {
  const d = J.defaultProject();
  const o = Object.assign(d, p || {});
  const D0 = J.defaultProject(), obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  o.fx = Object.assign(D0.fx, obj(p && p.fx));
  o.timing = Object.assign(D0.timing, obj(p && p.timing));
  // a broken or hand-edited file (or autosave) must not stop the page: anything unusable falls back to the default
  const D = J.defaultProject();
  for (const k of ['lyrics', 'title', 'artist']) if (typeof o[k] !== 'string') o[k] = o[k] == null || typeof o[k] === 'object' ? D[k] : String(o[k]);
  if (!Object.prototype.hasOwnProperty.call(J.STYLES, o.style)) o.style = D.style;
  if (!J.MOODS || !Object.prototype.hasOwnProperty.call(J.MOODS, o.mood)) o.mood = null;
  if (!['16:9', '9:16', '4:3', '3:4', '1:1', '4:5', '21:9'].includes(o.aspect)) o.aspect = D.aspect;
  if (![720, 1080, 1440, 2160].includes(+o.res)) o.res = D.res; else o.res = +o.res;
  if (![24, 30, 60].includes(+o.fps)) o.fps = D.fps; else o.fps = +o.fps;
  o.seed = Number.isFinite(+o.seed) && o.seed != null ? Math.trunc(+o.seed) : D.seed;
  for (const [k, v] of Object.entries(D.fx)) if (typeof v === 'number' && !(o.fx[k] !== null && Number.isFinite(+o.fx[k]))) o.fx[k] = v;
  o.timing.lineTimes = obj(o.timing.lineTimes);
  o.fadeOut = {
    video: J.clamp(parseFloat(p && p.fadeOut && p.fadeOut.video) || 0, 0, 15),
    audio: J.clamp(parseFloat(p && p.fadeOut && p.fadeOut.audio) || 0, 0, 15),
  };
  const en = J.defaultProject().enabled;
  for (const g of Object.keys(en)) en[g] = Object.assign(en[g], ((p && p.enabled) || {})[g] || {});
  o.enabled = en;
  o.overrides = obj(p && p.overrides);
  for (const [k, v] of Object.entries(o.overrides)) if (!v || typeof v !== 'object') delete o.overrides[k];
  o.locks = { tech: {}, params: {} };
  // project files are untrusted: only plain keys may be locked, and only on (never a value we did not write)
  for (const [g, on] of Object.entries((p && p.locks && p.locks.tech) || {})) if (on === true && /^[\w-]+$/.test(g)) o.locks.tech[g] = true;
  for (const [k, on] of Object.entries((p && p.locks && p.locks.params) || {})) if (on === true && /^[\w-]+$/.test(k)) o.locks.params[k] = true;
  delete o.appVersion;
  // project files are untrusted: colours must be colours, font keys plain keys (they end up in the page's HTML / CSS)
  o.colors = { enabled: !!(p && p.colors && p.colors.enabled) };
  for (const [k, v] of Object.entries((p && p.colors) || {})) {
    if (k === 'enabled') continue;
    if (typeof v === 'boolean') o.colors[k] = v;
    else if (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v)) o.colors[k] = v;
  }
  o.userFonts = (Array.isArray(p && p.userFonts) ? p.userFonts : []).filter(uf => uf && (J.SAFE_FONT_KEY.test(uf.key) || J.LOCAL_FONT_KEY.test(uf.key)))
    .map(uf => ({ key: uf.key, label: String(uf.label || uf.key).slice(0, 80), family: J.LOCAL_FONT_KEY.test(uf.key) ? J.safeLocalFamily(uf.family || uf.key.slice(6)) : J.safeFamily(uf.family || uf.key.slice(5)), weight: J.clamp(parseInt(uf.weight, 10) || 400, 100, 900) }));
  for (const uf of o.userFonts) if (!J.FONTS[uf.key]) J.addUserFont(uf.key, uf.label, uf.family, uf.weight);
  migrateOrder(o, p);
  o.themeId = p && typeof p.themeId === 'string' && J.THEMES && J.THEMES[p.themeId] ? p.themeId : null;
  o.fonts = {};
  for (const [role, k] of Object.entries((p && p.fonts) || {})) if (typeof k === 'string' && J.FONTS[k] && /^[\w-]+$/.test(role)) o.fonts[role] = k;
  return o;
}
/* v0.10: untagged lines of an LRC text now stay where they are written — move per-line settings of older projects along */
function migrateOrder(o, p) {
  const was = p && p.timingOrder; o.timingOrder = 2;
  if (!p || was === 2) return;
  const map = J.parseOrderV1(o.lyrics || ''); if (!map) return;
  const mv = obj => { const r = {}; for (const [k, v] of Object.entries(obj || {})) { const i = +k; r[Number.isInteger(i) && map[i] != null ? map[i] : k] = v; } return r; };
  o.timing.lineTimes = mv(o.timing.lineTimes); o.overrides = mv(o.overrides);
  const R = o.exportRange;
  if (R && Number.isInteger(R.from) && Number.isInteger(R.to)) {
    const idx = []; for (let i = R.from; i <= R.to && i < map.length; i++) idx.push(map[i]);
    o.exportRange = idx.length ? { from: Math.min(...idx), to: Math.max(...idx) } : null;
  }
}
const SET_UI = { horror: { name: '恐怖', badge: '恐' }, typo: { name: '文字排版', badge: '文' }, kinetic: { name: '动态文字', badge: '动' }, extra2: { name: '新增 2', badge: '追2' } };
function setBadges(d) {
  return (d && d.extra ? '<span class="set-badge ex" title="首个公开版之后新增">新增</span>' : '') + (d && d.wa ? '<span class="set-badge" title="和风特效">和</span>' : '')
    + (d && d.set && SET_UI[d.set] ? `<span class="set-badge set-${d.set}" title="${SET_UI[d.set].name}">${SET_UI[d.set].badge}</span>` : '')
    + (d && d.x2 && d.set !== 'extra2' ? `<span class="set-badge set-extra2" title="${SET_UI.extra2.name}">${SET_UI.extra2.badge}</span>` : '');
}
function loadLocal() { try { const s = localStorage.getItem(LS_KEY); if (s) return mergeProject(JSON.parse(s)); } catch (e) {} return mergeProject(null); }
let saveTimer = 0;
function autosave() { clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 700); }
function flushSave() { clearTimeout(saveTimer); try { localStorage.setItem(LS_KEY, JSON.stringify(S.project)); } catch (e) {} }
window.addEventListener('pagehide', () => { if (S.project) flushSave(); });

/* ---------------- planning ---------------- */
function audioLike() {
  const T = S.project.timing;
  if (S.audio) {
    const a = Object.assign({}, S.audio);
    if (T.bpm > 0) a.beats = J.beatGrid(T.bpm, T.beatOffset || 0, S.audio.duration);
    return a;
  }
  if (T.bpm > 0) return { beats: J.beatGrid(T.bpm, T.beatOffset || 0, 600) };
  return null;
}
/* 自动判定のとき、判定結果を言語欄の横に出す */
function langNote() {
  const el = $('langNote'); if (!el) return;
  el.textContent = (S.project.lang || 'auto') === 'auto' ? '→ ' + J.LANG_LABEL[J.resolveLang(S.project)] : '';
  if (langNote.last !== undefined && langNote.last !== J.lang) { try { renderFontRoles(); } catch (e) {} }   // font menus show the language's faces
  langNote.last = J.lang;
}
function replan() {
  S.plan = J.plan(S.project, audioLike());
  // lines locked in older projects (seed only): take a snapshot now, so from here on they stay exactly as they are
  for (const [i, o] of Object.entries(S.project.overrides || {})) if (o && o.lock && !Array.isArray(o.lockedCuts)) { const snap = J.lineSnapshot(S.plan, +i); if (snap) o.lockedCuts = snap; }
  langNote();
  if (S.t > S.plan.duration) S.t = 0;
  refreshLoopHold();
  renderLines(); sizeViewport(); drawTimeline(); updateTimeUI();
  lastCutIdx = -2;
  if (typeof cutPick !== 'undefined' && cutPick.g) fillCutPick();
  S.need = true; autosave(); ensureFonts(); drawSwatch(); showNow();
  clearTimeout(warmTimer); warmTimer = setTimeout(warm, 450);
}
/* pre-decompose glyphs used by piece animations while the editor is idle, so playback does not hitch */
let warmTimer = 0, warmJob = 0;
function warm() {
  const job = ++warmJob;
  const cuts = S.plan.cuts.filter(c => c.enter === 'assemble' || ['explode', 'fall', 'drift'].includes(c.exit));
  const src = $('view');
  const cv = document.createElement('canvas'); cv.width = src.width; cv.height = src.height;
  const ctx = cv.getContext('2d');
  let i = 0;
  const idle = window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 400 }) : (f) => setTimeout(() => f(null), 40);
  const step = (deadline) => {
    if (job !== warmJob || S.exporting) return;
    do {
      const c = cuts[i++]; if (!c) break;
      const ts = [];
      if (c.enter === 'assemble') ts.push(c.start + Math.min(c.inDur * 0.3, c.dur * 0.2));
      if (c.outDur > 0) ts.push(c.end - c.outDur * 0.5);
      for (const t of ts) { try { S.renderer.frame(ctx, S.plan, t, { scale: cv.width / S.plan.W, fast: true, noHud: true, noGhost: true }); } catch (e) {} }
    } while (i < cuts.length && deadline && deadline.timeRemaining() > 10);
    if (i < cuts.length) idle(step);
  };
  idle(step);
}
let replanTimer = 0;
const replanSoon = (ms = 220) => { clearTimeout(replanTimer); replanTimer = setTimeout(replan, ms); };
let fontKey = '';
let thumbFonts = null;
async function ensureFonts() {
  const txt = S.project.lyrics + (S.project.title || '') + (S.project.artist || '') + HUD_CHARS;
  const keys = J.fontsOfPlan(S.plan);                       // only the faces this plan draws with
  const key = txt + '|' + keys.join(',') + '|' + Object.keys(J.FONTS).length + '|' + J.lang;   // the lyric language changes the faces
  if (key === fontKey) return;
  fontKey = key;
  showMsg('正在载入字体…');
  try { await J.ensureFonts(txt, keys); } catch (e) {}
  showMsg(null); S.need = true; drawStyleGrid(); loadThumbFonts();
}
// style thumbnails need two glyphs of every style's display face — fetched only once the style grid is actually shown
function loadThumbFonts() {
  if (thumbFonts || !$('styleGrid').offsetParent) return;
  thumbFonts = J.ensureFonts('字面', [...new Set(J.STYLE_ORDER.map(k => J.STYLES[k].fonts.display[0]))]).then(() => drawStyleGrid()).catch(() => {});
}
function showMsg(m) { const el = $('viewMsg'); if (!m) { el.hidden = true; return; } el.textContent = m; el.hidden = false; }

/* ---------------- viewport & drawing ---------------- */
// 固定表示: on wide & tall windows the page itself doesn't scroll (see style.css html.fixed-ok)
const FIXED_MQ = window.matchMedia ? window.matchMedia('(min-width: 1181px) and (min-height: 620px)') : null;
document.documentElement.classList.add('fixed-ok');
function fixedLayout() { return !!(FIXED_MQ && FIXED_MQ.matches) && document.documentElement.classList.contains('fixed-ok'); }
function sizeViewport() {
  const vp = $('viewport'), c = $('view');
  const ar = S.plan.W / S.plan.H;
  let cssW = vp.clientWidth || 800, cssH = cssW / ar;
  // fixed workspace: the viewport gets whatever height is left under the header / above the transport and timeline
  const maxH = fixedLayout() ? Math.max(160, vp.clientHeight - 2) : Math.max(220, window.innerHeight * 0.68);
  if (cssH > maxH) { cssH = maxH; cssW = cssH * ar; }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pw = Math.round(Math.min(S.plan.W, cssW * dpr)), ph = Math.round(pw / ar);
  if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
  c.style.width = cssW + 'px'; c.style.height = cssH + 'px';
  S.need = true;
}
// preview only: reference image / video underlay or character overlay (never in exports)
const REF = { url: '', name: '', kind: '', el: null, w: 0, h: 0, ready: false, show: true, mode: 'back', opacity: 0.75, buf: null };
function syncRefUI() {
  const has = REF.ready;
  document.querySelectorAll('.ref-name').forEach(el => { el.textContent = has ? REF.name : '仅供确认（不写入导出）'; el.title = has ? REF.name : ''; });
  document.querySelectorAll('.ref-clear,.ref-opts').forEach(el => { el.hidden = !has; });
  document.querySelectorAll('.ref-show').forEach(el => { el.checked = REF.show; });
  document.querySelectorAll('.ref-mode').forEach(el => { el.value = REF.mode; });
  document.querySelectorAll('.ref-alpha').forEach(el => { el.value = String(Math.round(REF.opacity * 100)); });
}
function syncRefVideo(forceSeek) {
  if (!REF.ready || REF.kind !== 'video' || !REF.el) return;
  const v = REF.el, dur = v.duration;
  const target = dur > 0 && isFinite(dur) ? (S.t % dur + dur) % dur : Math.max(0, S.t);
  try { v.playbackRate = playRate(); } catch (e) {}
  if (S.playing && REF.show) {
    if (forceSeek || Math.abs((v.currentTime || 0) - target) > 0.22) { try { v.currentTime = target; } catch (e) {} }
    if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
  } else {
    if (!v.paused) { try { v.pause(); } catch (e) {} }
    if (forceSeek || Math.abs((v.currentTime || 0) - target) > 0.04) { try { v.currentTime = target; } catch (e) {} }
  }
}
function clearRefMedia(silent) {
  if (REF.kind === 'video' && REF.el) { try { REF.el.pause(); REF.el.removeAttribute('src'); REF.el.load(); } catch (e) {} }
  if (REF.url) { try { URL.revokeObjectURL(REF.url); } catch (e) {} }
  REF.url = ''; REF.name = ''; REF.kind = ''; REF.el = null; REF.w = 0; REF.h = 0; REF.ready = false;
  document.querySelectorAll('.ref-file').forEach(el => { el.value = ''; });
  syncRefUI(); S.need = true;
  if (!silent) toast('已清除参考画面');
}
function loadRefFile(f) {
  if (!f) return;
  const isVid = /^video\//i.test(f.type || '') || /\.(mp4|webm|mov|m4v)$/i.test(f.name || '');
  clearRefMedia(true);
  const url = URL.createObjectURL(f);
  REF.url = url; REF.name = f.name || ''; REF.kind = isVid ? 'video' : 'image';
  if (isVid) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.addEventListener('loadeddata', () => {
      if (REF.url !== url) return;
      REF.w = v.videoWidth || 1280; REF.h = v.videoHeight || 720; REF.el = v; REF.ready = true;
      syncRefUI(); syncRefVideo(true); S.need = true;
      toast(`已载入参考画面：${f.name}（不写入导出）`);
    }, { once: true });
    v.addEventListener('seeked', () => { if (REF.url === url) S.need = true; });
    v.addEventListener('error', () => { if (REF.url === url) { clearRefMedia(true); toast('无法读取该图片或视频'); } }, { once: true });
    v.src = url; v.load();
  } else {
    const img = new Image();
    img.onload = () => {
      if (REF.url !== url) return;
      REF.w = img.naturalWidth || img.width || 1280; REF.h = img.naturalHeight || img.height || 720; REF.el = img; REF.ready = true;
      syncRefUI(); S.need = true;
      toast(`已载入参考画面：${f.name}（不写入导出）`);
    };
    img.onerror = () => { if (REF.url === url) { clearRefMedia(true); toast('无法读取该图片或视频'); } };
    img.src = url;
  }
}
function drawRefMedia(ctx, cw, ch) {
  if (!REF.ready || !REF.show || !REF.el || !(REF.w > 0 && REF.h > 0)) return;
  const s = Math.min(cw / REF.w, ch / REF.h), dw = REF.w * s, dh = REF.h * s;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = REF.opacity;
  try { ctx.drawImage(REF.el, (cw - dw) / 2, (ch - dh) / 2, dw, dh); } catch (e) {}
  ctx.restore();
}

// preview only: dotted outline of the centre that 中央を空ける keeps free (never in exports)
function drawCenterGuide(ctx, k) {
  const P = S.plan, z = P.zones; if (!z) return;
  const r = z[0].side === 'left' ? [z[0].w, 0, P.W - z[0].w - z[1].w, P.H] : [0, z[0].h, P.W, P.H - z[0].h - z[1].h];
  ctx.save(); ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.setLineDash([14, 10]); ctx.lineWidth = 2 / k * 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.strokeRect(r[0] + 4, r[1] + 4, r[2] - 8, r[3] - 8);
  ctx.setLineDash([]); ctx.restore();
}
const ctxCache = new WeakMap();
function ctxOf(c) { let x = ctxCache.get(c); if (!x) { x = c.getContext('2d'); ctxCache.set(c, x); } return x; }
const TL_FIT = { w: 0, h: 0, dpr: 0 };
function measureTimeline() {
  const c = $('timeline'), dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(10, Math.round(c.clientWidth * dpr)), h = Math.max(10, Math.round(c.clientHeight * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  TL_FIT.w = w; TL_FIT.h = h; TL_FIT.dpr = dpr;
  return { c, x: ctxOf(c), w, h, dpr };
}
function draw() {
  const c = $('view'), ctx = ctxOf(c), tl = measureTimeline();
  const t0 = performance.now();
  const useRef = REF.ready && REF.show && REF.el;
  if (useRef && REF.kind === 'video') syncRefVideo(false);
  if (useRef && REF.mode === 'back') {
    const B = REF.buf || (REF.buf = document.createElement('canvas'));
    if (B.width !== c.width || B.height !== c.height) { B.width = c.width; B.height = c.height; }
    S.renderer.frame(B.getContext('2d'), S.plan, S.t, { scale: c.width / S.plan.W, fast: S.playing && S.slow, transparent: true });
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0a0a0c'; ctx.fillRect(0, 0, c.width, c.height);
    drawRefMedia(ctx, c.width, c.height);
    ctx.drawImage(B, 0, 0);
    ctx.restore();
  } else {
    S.renderer.frame(ctx, S.plan, S.t, { scale: c.width / S.plan.W, fast: S.playing && S.slow });
    if (useRef) drawRefMedia(ctx, c.width, c.height);
  }
  if (S.plan.centerFree) drawCenterGuide(ctx, c.width / S.plan.W);
  const dt = performance.now() - t0;
  S.slow = S.playing ? (dt > 30 ? true : dt < 14 ? false : S.slow) : false;
  updateTimeUI(); drawTimeline(tl); updateCutInfo();
  if (S.plan && S.plan.timeline && window.NTUI && NTUI.afterDraw) { try { NTUI.afterDraw(); } catch (e) {} }
}
function tick(now) {
  requestAnimationFrame(tick);
  if (S.exporting) return;
  if (S.playing) {
    const t = Math.max(0, S.audio ? AP.time() : (now - S.t0) / 1000 * playRate());
    const fa = !S.tap && S.plan && S.plan.fadeOut ? S.plan.fadeOut.audio || 0 : 0;
    if (AP.setFade) AP.setFade(fa > 0 && t > S.plan.duration - fa ? (S.plan.duration - t) / fa : 1);
    JIZURA_APP.actions.advance(t);
    followTlPlayhead();
  }
  if (S.need) { S.need = false; draw(); }
}
/* 时间 UI：元素缓存 + 值未变不写（每帧 3 次 DOM 写入会持续触发样式重算） */
const TUI = { now: null, dur: null, scrub: null, nowTxt: '', durTxt: '', scrubV: -1 };
function updateTimeUI() {
  if (!TUI.now) { TUI.now = $('timeNow'); TUI.dur = $('timeDur'); TUI.scrub = $('scrub'); }
  const nowTxt = J.fmtTime(S.t);
  if (nowTxt !== TUI.nowTxt) { TUI.now.textContent = nowTxt; TUI.nowTxt = nowTxt; }
  const durTxt = J.fmtTime(S.plan.duration);
  if (durTxt !== TUI.durTxt) { TUI.dur.textContent = durTxt; TUI.durTxt = durTxt; }
  if (!S.scrubbing) {
    const v = Math.round(S.t / Math.max(0.001, S.plan.duration) * 10000);
    if (v !== TUI.scrubV) { TUI.scrub.value = String(v); TUI.scrubV = v; }
  }
}
// タップ同期の速さ (0.5× / 0.75×): only while tapping — the song's own time is what gets stored
const playRate = () => (S.tap && S.tap.rate > 0 ? S.tap.rate : 1);
function play() { JIZURA_APP.actions.play(); }
function pause() { if (AP.setFade) AP.setFade(1); JIZURA_APP.actions.pause(); }
function seek(t) { JIZURA_APP.actions.seek(t); }

/* ---------------- timeline ---------------- */
// zoomable view: [TL.off, TL.off + D / TL.z] seconds; line starts are draggable handles in the top band
const layoutHue = k => (J.LAYOUT_ORDER.indexOf(k) * 37 + 30) % 360;
const TL = { z: 1, off: 0, hover: -1, drag: -1, hoverCut: null, dragCut: null };
function lyricLineCuts(li) {
  return S.plan.cuts.filter(c => c.line === li && J.LAYOUTS[c.layout] && !J.LAYOUTS[c.layout].special);
}
function tlView() {
  const D = Math.max(0.001, S.plan.duration), vd = D / TL.z;
  TL.off = J.clamp(TL.off, 0, Math.max(0, D - vd));
  return { D, vd, off: TL.off };
}
function tlZoom(f, tc) {
  const { D, vd } = tlView();
  const z = J.clamp(TL.z * f, 1, Math.max(1, D / 2));
  const c = tc == null ? S.t : tc, frac = (c - TL.off) / vd;
  TL.z = z; TL.off = c - frac * (D / z); tlView(); drawTimeline();
}
// while playing zoomed in: redraw (which scrolls the view) once the playhead leaves the visible part
function followTlPlayhead() {
  if (!(TL.z > 1) || TL.drag >= 0) return;
  const { vd, off } = tlView();
  if (S.t < off || S.t > off + vd * 0.92) drawTimeline();
}
/* --mono 字体串缓存：getComputedStyle 会强制样式重算，
   原先它在「每个镜头」的绘制分支里逐次调用（每帧 N 次）—— 时间轴卡顿的第二大来源。
   这里只取一次（CSS 变量是静态的）。 */
let TL_MONO = '';
function tlMonoFont(px) {
  if (!TL_MONO) TL_MONO = (getComputedStyle(document.body).getPropertyValue('--mono') || '').trim() || 'monospace';
  return `${px}px ${TL_MONO}`;
}
function drawTimeline(tl) {
  // tl 由 draw() 预先量好（避免在 DOM 写入之后回读布局）；独立调用时自行测量
  const m = tl || measureTimeline();
  const x = m.x, w = m.w, h = m.h, dpr = m.dpr;
  let { D, vd, off } = tlView();
  // follow the playhead while playing (zoomed in)
  if (TL.z > 1 && S.playing && TL.drag < 0 && !TL.dragCut && (S.t < off || S.t > off + vd * 0.92)) { TL.off = S.t - vd * 0.1; ({ D, vd, off } = tlView()); }
  const X = t => (t - off) / vd * w, T = px => off + px / w * vd;
  x.fillStyle = '#131316'; x.fillRect(0, 0, w, h);
  if (S.audio && S.audio.peaks) {
    const pk = S.audio.peaks, n = pk.length, sd = S.audio.duration;
    x.fillStyle = '#2b2b33';
    for (let i = 0; i < w; i += 2) { const t = T(i); if (t > sd) break; if (t < 0) continue; const v = pk[Math.min(n - 1, Math.floor(t / sd * n))]; const hh = v * h * 0.8; x.fillRect(i, h * 0.6 - hh / 2, 1.5, hh); }
  }
  const beats = S.plan.beats || [];
  x.fillStyle = '#3a3a44';
  for (const b of beats) { if (b < off) continue; if (b > off + vd) break; x.fillRect(Math.round(X(b)), h - 6 * dpr, 1, 6 * dpr); }
  const top = h * 0.3, bot = h - 8 * dpr;
  const R = exportRange();
  if (R) { x.fillStyle = 'rgba(245,165,12,0.10)'; x.fillRect(X(R.t0), 0, X(R.t1) - X(R.t0), h); }
  for (const cut of S.plan.cuts) {
    const x0 = X(cut.start), x1 = X(cut.end);
    if (x1 < 0 || x0 > w) continue;
    const hue = layoutHue(cut.layout);
    x.fillStyle = `hsla(${hue},70%,58%,0.28)`; x.fillRect(x0, top, Math.max(1, x1 - x0 - 1), bot - top);
    x.fillStyle = `hsla(${hue},80%,62%,0.95)`; x.fillRect(x0, top, Math.max(1, 2 * dpr), bot - top);
    if (x1 - x0 > 34 * dpr) {
      x.fillStyle = 'rgba(236,231,225,0.85)'; x.font = tlMonoFont(10 * dpr);
      x.save(); x.beginPath(); x.rect(x0, top, x1 - x0 - 3, bot - top); x.clip();
      x.fillText(TL.z > 3 && cut.text ? cut.text : ((J.LAYOUTS[cut.layout] || {}).name || cut.layout), x0 + 5 * dpr, top + 13 * dpr); x.restore();
    }
  }
  // intra-line cut boundary handles (k >= 1): draggable inside the cut band without moving the line's start/end
  const OV = S.project.overrides || {};
  for (const ln of S.plan.lines) {
    if (ln.interlude) continue;
    const lc = lyricLineCuts(ln.index), ct = (OV[ln.index] && OV[ln.index].cutTime) || {};
    for (let k = 1; k < lc.length; k++) {
      const cx = X(lc[k].start);
      if (cx < -10 * dpr || cx > w + 10 * dpr) continue;
      const act = (TL.dragCut && TL.dragCut.line === ln.index && TL.dragCut.k === k) || (TL.hoverCut && TL.hoverCut.line === ln.index && TL.hoverCut.k === k);
      const man = ct[k] != null;
      if (act || man) {
        x.fillStyle = act ? '#f5a50c' : '#6fb7c8';
        x.fillRect(cx - dpr, top, 2.5 * dpr, bot - top);
      }
      const my = (top + bot) * 0.5, r2 = (act ? 4.2 : 3) * dpr;
      x.fillStyle = act ? '#f5a50c' : man ? '#6fb7c8' : 'rgba(236,231,225,0.65)';
      x.beginPath(); x.moveTo(cx, my - r2); x.lineTo(cx + r2, my); x.lineTo(cx, my + r2); x.lineTo(cx - r2, my); x.closePath(); x.fill();
    }
  }
  x.font = tlMonoFont(10 * dpr);
  const LT = S.project.timing.lineTimes || {};
  for (const ln of S.plan.lines) {
    const lx = X(ln.start);
    if (lx < -20 * dpr || lx > w + 2) continue;
    const on = ln.index === TL.drag || ln.index === TL.hover, man = LT[ln.index] != null;
    x.fillStyle = on ? '#f5a50c' : man ? '#6fb7c8' : '#5d5a63'; x.fillRect(lx - (on ? dpr : 0), 0, on ? 2 * dpr : 1, top);
    // handle
    x.beginPath(); x.moveTo(lx - 5 * dpr, 0); x.lineTo(lx + 5 * dpr, 0); x.lineTo(lx, 7 * dpr); x.closePath(); x.fill();
    x.fillStyle = on ? '#f5a50c' : '#8e8a94'; x.fillText(String(ln.index + 1).padStart(2, '0') + (ln.interlude ? ' 间奏' : ''), lx + 4 * dpr, 17 * dpr);
  }
  if (TL.z > 1) {                                          // where the view sits in the whole song
    x.fillStyle = 'rgba(255,255,255,0.18)'; x.fillRect(0, h - 2 * dpr, w, 2 * dpr);
    x.fillStyle = '#f5a50c'; x.fillRect(off / D * w, h - 2 * dpr, Math.max(4, vd / D * w), 2 * dpr);
  }
  if (S.loop === 'line' || S.loop === 'cut') {
    const r = activeLoopRange();
    x.fillStyle = 'rgba(245,165,12,0.16)';
    x.fillRect(X(r.start), 0, Math.max(2 * dpr, X(r.end) - X(r.start)), h);
  }
  const px = X(S.t);
  x.fillStyle = '#f5a50c'; x.fillRect(Math.round(px) - dpr, 0, 2 * dpr, h);
}
function tlTime(ev) {
  const r = $('timeline').getBoundingClientRect(), { vd, off } = tlView();
  return off + J.clamp((ev.clientX - r.left) / r.width, 0, 1) * vd;
}
function timelineSeek(ev) { seek(tlTime(ev)); }
/* the line whose start handle is under the pointer (top band, ±7px) */
function tlHandleAt(ev) {
  const c = $('timeline'), r = c.getBoundingClientRect(), { vd, off } = tlView();
  if (ev.clientY - r.top > r.height * 0.35) return -1;
  let best = -1, bd = 8;
  for (const ln of S.plan.lines) { const d = Math.abs((ln.start - off) / vd * r.width - (ev.clientX - r.left)); if (d < bd) { bd = d; best = ln.index; } }
  return best;
}
/* intra-line cut boundary handle under the pointer (cut band, ±7px, k >= 1) */
function tlCutHandleAt(ev) {
  const c = $('timeline'), r = c.getBoundingClientRect(), { vd, off } = tlView();
  const ry = ev.clientY - r.top;
  if (ry < r.height * 0.28 || ry > r.height - 6) return null;
  let best = null, bd = 7.5;
  for (const ln of S.plan.lines) {
    if (ln.interlude) continue;
    const lc = lyricLineCuts(ln.index);
    for (let k = 1; k < lc.length; k++) {
      const d = Math.abs((lc[k].start - off) / vd * r.width - (ev.clientX - r.left));
      if (d < bd) { bd = d; best = { line: ln.index, k }; }
    }
  }
  return best;
}
function tlCutDragTo(h, ev) {
  const ln = S.plan.lines[h.line]; if (!ln || ln.interlude) return;
  const lc = lyricLineCuts(h.line); if (h.k < 1 || h.k >= lc.length) return;
  let t = tlTime(ev);
  if (!ev.shiftKey && S.plan.beats && S.plan.beats.length) {
    let bt = null, bd = 0.12; for (const b of S.plan.beats) { const d = Math.abs(b - t); if (d < bd) { bd = d; bt = b; } if (b > t + 0.2) break; }
    if (bt != null) t = bt;
  }
  const ct = Object.assign({}, ((S.project.overrides || {})[h.line] || {}).cutTime || {});
  // pin sibling cut boundaries of this line so only cut k-1 and cut k exchange duration
  for (let j = 1; j < lc.length; j++) if (j !== h.k && ct[j] == null) ct[j] = +Math.max(0, lc[j].start - ln.start).toFixed(3);
  const prevT = h.k === 1 ? ln.start : (ct[h.k - 1] != null ? ln.start + +ct[h.k - 1] : lc[h.k - 1].start);
  const nextT = h.k === lc.length - 1 ? ln.visEnd : (ct[h.k + 1] != null ? ln.start + +ct[h.k + 1] : lc[h.k + 1].start);
  const lo = prevT + 0.22, hi = nextT - 0.22;
  t = +J.clamp(t, lo, Math.max(lo, hi)).toFixed(3);
  ct[h.k] = +Math.max(0, t - ln.start).toFixed(3);
  setOv(h.line, { cutTime: ct });
  replan(); seek(t + 0.001);
}
function tlDragTo(i, ev) {
  let t = tlTime(ev);
  if (!ev.shiftKey && S.plan.beats && S.plan.beats.length) {       // snap to the nearest beat (Shift: free)
    let bt = null, bd = 0.12; for (const b of S.plan.beats) { const d = Math.abs(b - t); if (d < bd) { bd = d; bt = b; } if (b > t + 0.2) break; }
    if (bt != null) t = bt;
  }
  const L = S.plan.lines, lo = i > 0 ? L[i - 1].start + 0.2 : 0, hi = i < L.length - 1 ? L[i + 1].start - 0.2 : S.plan.duration - 0.2;
  t = +J.clamp(t, lo, Math.max(lo, hi)).toFixed(3);
  if (!S.project.timing.lineTimes) S.project.timing.lineTimes = {};
  // pin the neighbours too, so moving one boundary never shifts the lines after it
  L.forEach(ln => { if (S.project.timing.lineTimes[ln.index] == null) S.project.timing.lineTimes[ln.index] = +ln.start.toFixed(3); });
  S.project.timing.lineTimes[i] = t;
  replan(); seek(t + 0.001);
}

/* ---------------- keep the playing line in view (the list scrolls inside its column) ---------------- */
let listTouched = 0;
function followLine(li) {
  if (!S.playing || li < 0 || !fixedLayout()) return;
  if (performance.now() - listTouched < 2500) return;                       // the user is scrolling the list
  const el = S.lineEls[li], col = el && el.closest('.col-left');
  if (!el || !col || col.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const tp = $('tapPanel'), pad = tp && !tp.hidden ? tp.offsetHeight + 12 : 8;   // 固定表示中のタップboxの下に隠れないように
  const r = el.getBoundingClientRect(), c = col.getBoundingClientRect();
  if (r.top >= c.top + pad && r.bottom <= c.bottom - 8) return;
  col.scrollTo({ top: col.scrollTop + (r.top - c.top) - Math.max(c.height * 0.3, pad + 24), behavior: 'smooth' });
}
function bindFollow() {
  const col = document.querySelector('.col-left'); if (!col) return;
  const touch = () => { listTouched = performance.now(); };
  col.addEventListener('wheel', touch, { passive: true }); col.addEventListener('touchmove', touch, { passive: true }); col.addEventListener('pointerdown', touch);
}

/* ---------------- cut info ---------------- */
const CHIP_GROUPS = [
  ['layout', 'l', '布局'], ['enter', 'e', '入场'], ['hold', 'h', '保持'], ['exit', 'x', '退场'],
  ['decor', '', '装饰'], ['treat', 't', '文字处理'], ['bg', 'b', '背景'], ['cam', 'c', '运镜'], ['trans', 'c', '转场'],
];
const cutPick = { g: null, line: -1, k: -1 };
let lastCutIdx = -2;

function lyricCutK(cut) {
  if (!cut || cut.line < 0) return -1;
  let k = 0;
  for (const c of S.plan.cuts) {
    if (c.line !== cut.line) continue;
    if (!J.LAYOUTS[c.layout] || J.LAYOUTS[c.layout].special) continue;
    if (c.index === cut.index) return k;
    k++;
  }
  return -1;
}
function cutQuietSlot(line, k) {
  const o = (S.project.overrides || {})[line] || {};
  return (o.cutQuiet && (o.cutQuiet[k] || o.cutQuiet[String(k)])) || {};
}
function markCutQuiet(i, k, groups, on) {
  if (i == null || i < 0 || k == null || k < 0) return;
  const cur = Object.assign({}, S.project.overrides[i] || {});
  const cutQuiet = Object.assign({}, cur.cutQuiet || {});
  const q = Object.assign({}, cutQuiet[k] || cutQuiet[String(k)] || {});
  delete cutQuiet[String(k)];
  groups.forEach(g => { if (on) q[g] = true; else delete q[g]; });
  if (Object.keys(q).length) cutQuiet[k] = q; else delete cutQuiet[k];
  if (Object.keys(cutQuiet).length) cur.cutQuiet = cutQuiet; else delete cur.cutQuiet;
  if (Object.keys(cur).length) S.project.overrides[i] = cur; else delete S.project.overrides[i];
}
function cutTechSlot(line, k) {
  const o = (S.project.overrides || {})[line] || {};
  const t = (o.cutTech && (o.cutTech[k] || o.cutTech[String(k)])) || {};
  const lay = o.cutLayouts && (o.cutLayouts[k] || o.cutLayouts[String(k)]);
  return lay && t.layout == null ? Object.assign({ layout: lay }, t) : t;
}
function cutGroupVal(cut, g) {
  if (g === 'layout') return cut.layout || '';
  if (g === 'enter') return cut.enter || '';
  if (g === 'hold') return cut.hold || '';
  if (g === 'exit') return cut.exit || '';
  if (g === 'treat') return cut.treat || 'none';
  if (g === 'bg') return cut.bg || 'none';
  if (g === 'cam') return cut.cam || 'push';
  if (g === 'trans') return cut.trans || '';
  if (g === 'decor') return (cut.decor && cut.decor[0] && cut.decor[0].id) || '';
  return '';
}
function groupName(g, k) {
  if (!k) return '无';
  const tbl = J.registry(g);
  return (tbl && tbl[k] && tbl[k].name) || k;
}
function pickEnabledTech(g, opts) {
  opts = opts || {};
  const tbl = J.registry(g) || {};
  const en = (S.project.enabled || {})[g] || {};
  let keys = J.order(g).filter(key => {
    const def = tbl[key];
    if (!def || def.special) return false;
    if (en[key] === false) return false;
    return !J.randomOk || J.randomOk(S.project, g, key);
  });
  if (!keys.length) keys = J.order(g).filter(key => tbl[key] && !tbl[key].special && en[key] !== false);
  if (g === 'layout' && opts.n != null) {
    const fit = keys.filter(key => !J.LAYOUTS[key].fits || J.LAYOUTS[key].fits(opts.n));
    if (fit.length) keys = fit;
  }
  if (opts.allowNone && !keys.includes('none')) keys = ['none'].concat(keys);
  if (opts.avoid && keys.length > 1) keys = keys.filter(key => key !== opts.avoid);
  if (!keys.length) return '';
  return keys[(Math.random() * keys.length) | 0];
}
function rerollCurrentCut(kind) {
  if (S.exporting || S.tap) return;
  const cut = J.cutAt(S.plan, S.t);
  const k = lyricCutK(cut);
  if (!cut || k < 0) { toast('这个位置没有可以重新抽选的镜头'); return; }
  remember();
  const n = [...String(cut.text || '').replace(/\s+/g, '')].length;
  const groups = kind === 'omakase'
    ? CHIP_GROUPS.map(x => x[0])
    : ['layout', 'enter', 'hold', 'exit', 'cam', 'trans'];
  const t0 = S.t;
  groups.forEach(g => {
    const allowNone = g === 'decor' || g === 'trans';
    const key = pickEnabledTech(g, { avoid: kind === 'omakase' ? cutGroupVal(cut, g) : null, allowNone, n });
    if (key) setCutTech(cut.line, k, g, key);
  });
  markCutQuiet(cut.line, k, groups, true);
  closeCutPick();
  replan();
  commit();
  seek(t0);
  toast(kind === 'omakase' ? '这个镜头一键随机' : '随机编排这个镜头');
}
function updateCutInfo() {
  const cut = J.cutAt(S.plan, S.t);
  const idx = cut ? cut.index : -1;
  const li = cut ? cut.line : -2;
  if (li !== S.curLine) {
    S.lineEls.forEach((el, i) => el.classList.toggle('cur', i === li));
    if (S.titleEl) S.titleEl.classList.toggle('cur', !!(cut && cut.layout === 'title'));
    S.curLine = li; followLine(li);
  }
  if (idx === lastCutIdx) return;
  lastCutIdx = idx;
  // the cut playing now is marked in the line list
  document.querySelectorAll('.cut-lay.playing').forEach(x => x.classList.remove('playing'));
  if (cut && S.lineEls[li]) { const kk = lyricCutK(cut), cs = kk >= 0 && S.lineEls[li].querySelector(`.cut-lay[data-k="${kk}"]`); if (cs) cs.classList.add('playing'); }
  const el = $('cutInfo');
  if (!cut) { el.innerHTML = '<span class="hint">此位置没有镜头</span>'; closeCutPick(); return; }
  if (S.mode !== 'pro') {          // かんたん／スマホは本家と同じ静的なチップ表示
    closeCutPick();
    const chip = (cls, k, v) => `<span class="chip ${cls}"><b>${k}</b>${v}</span>`;
    const n = (tbl, k) => (tbl[k] ? tbl[k].name : k);
    el.innerHTML = [
      `<span class="chip mono">#${String(cut.index + 1).padStart(2, '0')}</span>`,
      chip('l', '布局', n(J.LAYOUTS, cut.layout)), chip('e', '入场', n(J.ENTER, cut.enter)), chip('h', '保持', n(J.HOLD, cut.hold)), chip('x', '退场', n(J.EXIT, cut.exit)),
      cut.decor && cut.decor.length ? chip('', '装饰', cut.decor.map(d => n(J.DECOR, d.id)).join(' · ')) : '',
      cut.treat && cut.treat !== 'none' ? chip('t', '文字处理', n(J.TREAT, cut.treat)) : '',
      cut.bg && cut.bg !== 'none' ? chip('b', '背景', n(J.BG, cut.bg)) : '',
      cut.cam && cut.cam !== 'push' ? chip('c', '运镜', n(J.CAMERA, cut.cam)) : '',
      cut.trans ? chip('c', '转场', n(J.TRANS, cut.trans)) : '',
    ].join('');
    return;
  }
  const k = lyricCutK(cut);
  const slot = k >= 0 ? cutTechSlot(cut.line, k) : {};
  const quiet = k >= 0 ? cutQuietSlot(cut.line, k) : {};
  const bits = [`<span class="chip mono">#${String(cut.index + 1).padStart(2, '0')}</span>`];
  CHIP_GROUPS.forEach(([g, cls, label]) => {
    const forced = slot[g] != null && slot[g] !== '' && !quiet[g];
    bits.push(`<button type="button" class="chip ${cls}${forced ? ' is-forced' : ''}" data-g="${g}" aria-pressed="${cutPick.g === g ? 'true' : 'false'}" ${k < 0 ? 'disabled' : ''}><b>${label}</b>${escapeHtml(groupName(g, cutGroupVal(cut, g)))}</button>`);
  });
  bits.push(`<button type="button" class="ghost small cut-roll" data-roll="shuffle" ${k < 0 ? 'disabled' : ''} title="只重新抽选这个镜头的编排">随机编排</button>`);
  bits.push(`<button type="button" class="ghost small cut-roll accent" data-roll="omakase" ${k < 0 ? 'disabled' : ''} title="只把这个镜头的手法随机化">一键随机</button>`);
  if (k >= 0) {
    bits.push(`<span class="cut-copy"><select id="copyKind" aria-label="要复制的项目"><option value="motion">整套动态</option><option value="cam">运镜</option><option value="inout">进场与退场</option><option value="layout">布局</option></select>`
      + `<select id="copyScope" aria-label="应用范围"><option value="part">当前段落</option><option value="sel">已选行</option><option value="line">当前行</option><option value="all">所有行</option></select>`
      + `<button type="button" id="btnCopyMotion" class="ghost small">应用</button></span>`);
  }
  el.innerHTML = bits.join('');
  if (k >= 0) {
    el.querySelectorAll('button.chip[data-g]').forEach(b => b.addEventListener('click', () => toggleCutPick(b.dataset.g, cut, k)));
    el.querySelectorAll('button.cut-roll').forEach(b => b.addEventListener('click', () => rerollCurrentCut(b.dataset.roll)));
    const ck = $('copyKind'), cs = $('copyScope'), cb = $('btnCopyMotion');
    if (ck) { ck.value = S.copyKind || 'motion'; ck.addEventListener('change', () => { S.copyKind = ck.value; }); }
    if (cs) { cs.value = S.copyScope || 'part'; cs.addEventListener('change', () => { S.copyScope = cs.value; }); }
    if (cb) cb.addEventListener('click', () => applyCutMotionToScope(cut));
  }
  followCutPick(cut, k);
}
function followCutPick(cut, k) {
  if (S.mode !== 'pro' || !cutPick.g) return;
  const p = $('cutPick');
  if (!cut || k < 0) {
    cutPick.g = null; cutPick.line = -1; cutPick.k = -1;
    if (p) p.hidden = true;
    return;
  }
  cutPick.line = cut.line;
  cutPick.k = k;
  if (p) p.hidden = false;
  fillCutPick();
}
function closeCutPick() {
  cutPick.g = null; cutPick.line = -1; cutPick.k = -1;
  const p = $('cutPick'); if (p) p.hidden = true;
  lastCutIdx = -2;
}
function toggleCutPick(g, cut, k) {
  if (S.mode !== 'pro') return;
  if (cutPick.g === g && cutPick.line === cut.line && cutPick.k === k) { closeCutPick(); updateCutInfo(); return; }
  if (cutPick.g !== g) cutPick.tag = null;
  cutPick.g = g; cutPick.line = cut.line; cutPick.k = k;
  $('cutPick').hidden = false;
  fillCutPick(true);
  lastCutIdx = -2; updateCutInfo();
}
function cutPickMatchTag(def, tag) {
  if (!tag) return true;
  if (tag === 'set:wa') return !!def.wa;
  if (tag === 'set:extra2') return !!(def.x2 || def.set === 'extra2');
  if (tag.startsWith('set:')) return def.set === tag.slice(4);
  if (tag.startsWith('mood:')) return Array.isArray(def.tags) && def.tags.includes(tag.slice(5));
  return true;
}
function renderCutPickTags(allItems, tbl) {
  const box = $('cutPickTags'); if (!box) return;
  const tags = [];
  for (const s of ['typo', 'kinetic', 'horror', 'extra2']) {
    const id = 'set:' + s;
    if (SET_UI[s] && allItems.some(k => cutPickMatchTag(tbl[k], id))) tags.push([id, SET_UI[s].badge, SET_UI[s].name]);
  }
  if (allItems.some(k => tbl[k] && tbl[k].wa)) tags.push(['set:wa', setBadges({ wa: true }).replace(/<[^>]+>/g, ''), '和风特效']);
  for (const [m, M] of Object.entries(J.MOODS || {})) {
    if (m === 'chaos') continue;
    const id = 'mood:' + m;
    if (allItems.some(k => cutPickMatchTag(tbl[k], id))) tags.push([id, M.name, M.name]);
  }
  box.innerHTML = '';
  tags.forEach(([id, label, title]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ghost small';
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-pressed', String(cutPick.tag === id));
    b.addEventListener('click', () => { cutPick.tag = cutPick.tag === id ? null : id; fillCutPick(); });
    box.appendChild(b);
  });
}
function fillCutPick(scrollActive) {
  const g = cutPick.g, grid = $('cutPickGrid');
  if (!g || !grid) return;
  const meta = CHIP_GROUPS.find(x => x[0] === g);
  const cut = J.cutAt(S.plan, S.t);
  $('cutPickTitle').textContent = (meta ? meta[2] : g) + (cut ? ' · #' + String(cut.index + 1).padStart(2, '0') : '');
  const cur = cut ? cutGroupVal(cut, g) : '';
  const forced = cutTechSlot(cutPick.line, cutPick.k)[g];
  const onKey = forced || cur;
  const tbl = J.registry(g) || {};
  const allItems = J.order(g).filter(key => tbl[key] && !tbl[key].special);
  if (cutPick.tag && !allItems.some(key => cutPickMatchTag(tbl[key], cutPick.tag))) cutPick.tag = null;
  renderCutPickTags(allItems, tbl);
  const qEl = $('cutPickFilter'), q = (qEl && qEl.value || '').trim().toLowerCase();
  const items = allItems.filter(key => {
    const def = tbl[key];
    if (!cutPickMatchTag(def, cutPick.tag)) return false;
    if (!q) return true;
    const hay = [def.name, def.en || '', key, ...((def.tags || []).map(t => (J.MOODS[t] ? J.MOODS[t].name : t)))].join(' ').toLowerCase();
    return hay.includes(q);
  });
  const cnt = $('cutPickCount');
  if (cnt) cnt.textContent = (q || cutPick.tag) ? `${items.length}/${allItems.length}` : `${allItems.length}`;
  grid.innerHTML = '';
  if (!q && !cutPick.tag && (g === 'decor' || g === 'trans')) {
    const none = document.createElement('button');
    none.type = 'button';
    none.className = 'tcard' + (forced === 'none' ? ' is-on' : '');
    none.innerHTML = '<span class="tcard-name" style="padding:16px 6px"><span>无</span></span>';
    none.addEventListener('click', () => { setCutTech(cutPick.line, cutPick.k, g, 'none'); replan(); });
    grid.appendChild(none);
  }
  const [W, H] = J.designSize(S.project.aspect || '16:9');
  const th = 80, tw = Math.max(72, Math.round(th * W / H));
  let activeBtn = null;
  items.forEach(key => {
    const def = tbl[key];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tcard' + (key === onKey ? ' is-on' : '');
    b.title = key;
    b.innerHTML = `<canvas width="${tw}" height="${th}" data-g="${g}" data-k="${key}"></canvas><span class="tcard-name"><span>${escapeHtml(def.name)}</span>${setBadges(def)}</span>`;
    b.addEventListener('click', () => {
      setCutTech(cutPick.line, cutPick.k, g, key);
      replan();
    });
    if (key === onKey) activeBtn = b;
    grid.appendChild(b);
  });
  queueThumbs(grid);
  if (scrollActive && activeBtn) requestAnimationFrame(() => { try { activeBtn.scrollIntoView({ block: 'nearest' }); } catch (e) {} });
}

/* ---------------- line list ---------------- */
function renderLines() {
  const ol = $('lineList'); ol.innerHTML = ''; S.lineEls = []; S.titleEl = null; S.curLine = -2;
  for (const idx of [...S.selLines]) if (idx < 0 || idx >= S.plan.lines.length) S.selLines.delete(idx);
  const ov = S.project.overrides, R = exportRangeLines();
  const titleCut = S.plan.cuts.find(c => c.layout === 'title' && c.line === -1);
  if (titleCut) {
    const to = ov.title || {};
    const tli = document.createElement('li');
    tli.className = 'ln is-title';
    tli.innerHTML = `<span class="no">00</span><span class="time mono muted" style="display:inline-block;padding:3px 4px">${titleCut.start.toFixed(2)}</span>`
      + `<span class="txt" title="${escapeHtml(titleCut.text)}">${escapeHtml('〔标题〕' + titleCut.text)}</span>`
      + `<div class="meta"><span class="cuts"></span><span class="tools">`
      + `<button class="icon ghost dice" title="重新随机这一行（播放位置的那一行可按 D 键）">${ICON.dice}</button>`
      + `<button class="icon ghost lock" title="锁定这一行的编排（播放位置的那一行可按 L 键）" aria-pressed="${to.lock ? 'true' : 'false'}">${ICON.lock}</button>`
      + `</span></div>`;
    tli.querySelector('.txt').addEventListener('click', () => seek(titleCut.start + 0.001));
    tli.querySelector('.dice').addEventListener('click', () => rerollTitle());
    tli.querySelector('.lock').addEventListener('click', () => toggleTitleLock());
    ol.appendChild(tli); S.titleEl = tli;
  }
  const layoutOpts = '<option value="">自动</option>' + J.LAYOUT_ORDER.map(k => `<option value="${k}">${J.LAYOUTS[k].name}</option>`).join('');
  // layout menus hold only their current choice until they are used: a long song has hundreds of them
  // (with ~180 options each, building them all made every replan slow)
  const lazyLay = (sel, v) => {
    sel.innerHTML = '<option value="">自动</option>' + (v && J.LAYOUTS[v] ? `<option value="${v}">${J.LAYOUTS[v].name}</option>` : '');
    sel.value = v || '';
    const fill = () => { if (sel.dataset.full) return; const cur = sel.value; sel.innerHTML = layoutOpts; sel.value = cur; sel.dataset.full = '1'; };
    for (const ev of ['pointerdown', 'mousedown', 'focus', 'keydown', 'touchstart']) sel.addEventListener(ev, fill, { capture: true, passive: true });
  };
  const cutOpts = '<option value="">镜头：自动</option>' + [1, 2, 3, 4, 5, 6].map(n => `<option value="${n}">镜头：${n}</option>`).join('');
  S.plan.lines.forEach((ln, i) => {
    const o = ov[i] || {};
    const li = document.createElement('li'); li.className = 'ln' + (ln.interlude ? ' is-inter' : '') + (R && i >= R.from && i <= R.to ? ' in-range' : '');
    const manual = S.project.timing.lineTimes && S.project.timing.lineTimes[i] != null;
    const label = ln.interlude ? `〔间奏${ln.secs ? ' ' + ln.secs + ' 秒' : ''}〕` : ln.text;
    const isLast = i === S.plan.lines.length - 1, ownLast = isLast && S.project.timing.lastDur > 0;
    li.innerHTML = `<span class="no">${String(i + 1).padStart(2, '0')}</span>
      <input class="time mono" type="number" step="0.01" min="0" value="${ln.start.toFixed(2)}" title="开始（秒）${manual ? ' · 手动' : ' · 自动'}" aria-label="第 ${i + 1} 行的开始时间（秒）" style="${manual ? 'border-color:var(--cyan)' : ''}">
      <span class="txt" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
      <div class="meta"><span class="cuts"></span>
      <span class="tools">
        ${isLast ? `<input class="time last-dur pro-only mono" type="number" step="0.05" min="0.4" value="${(ln.end - ln.start).toFixed(2)}" title="最后一行时长（秒）" aria-label="最后一行时长（秒）" style="width:52px;${ownLast ? 'border-color:var(--cyan)' : ''}">` : ''}
        <button class="icon ghost edit" title="修改这一行的歌词" aria-label="修改第 ${i + 1} 行的歌词">${ICON.pen}</button>
        ${ln.interlude ? '' : `<select class="ncut" aria-label="第 ${i + 1} 行的镜头数">${cutOpts}</select>`}
        ${ln.interlude ? '' : `<select class="lay pro-only" aria-label="指定布局"></select>`}
        <button class="icon ghost tapfrom" title="从这一行重新轻点同步" aria-label="从第 ${i + 1} 行开始轻点">${ICON.tap}</button>
        <button class="icon ghost rng" title="设为导出范围（Shift+点击可扩大范围）" aria-pressed="${R && i >= R.from && i <= R.to ? 'true' : 'false'}" aria-label="将第 ${i + 1} 行设为导出范围">${ICON.range}</button>
        <button class="icon ghost dice" title="重新随机这一行（播放位置的那一行可按 D 键）">${ICON.dice}</button>
        <button class="icon ghost lock" title="锁定这一行的编排（播放位置的那一行可按 L 键）" aria-pressed="${o.lock ? 'true' : 'false'}">${ICON.lock}</button>
        <input type="checkbox" class="ln-sel pro-only" ${S.selLines.has(i) ? 'checked' : ''} title="选为批量操作对象（Shift+点击可范围选择）" aria-label="选为批量操作对象">
      </span></div>`;
    const q = sel => li.querySelector(sel);
    if (q('.lay')) lazyLay(q('.lay'), o.layout || '');
    if (q('.ncut')) q('.ncut').value = o.cuts ? String(o.cuts) : '';
    q('.time').addEventListener('change', e => {
      const v = parseFloat(e.target.value);
      pushEdit();
      if (!S.project.timing.lineTimes) S.project.timing.lineTimes = {};
      if (isFinite(v)) {
        // keep the order: a typed time stays between the fixed times (typed or LRC) of the lines around it
        const lt = S.project.timing.lineTimes, L = S.plan.lines;
        const fix = j => (lt[j] != null && isFinite(+lt[j])) ? +lt[j] : (L[j] && L[j].lrc != null ? L[j].lrc : null);
        let lo = 0, hi = Infinity;
        for (let j = i - 1; j >= 0; j--) { const f = fix(j); if (f != null) { lo = f + 0.05; break; } }
        for (let j = i + 1; j < L.length; j++) { const f = fix(j); if (f != null) { hi = f - 0.05; break; } }
        let w = Math.max(0, v);
        if (hi >= lo && (w < lo || w > hi)) { w = J.clamp(w, lo, hi); toast(`为了不与前后的行交换顺序，已设为 ${w.toFixed(2)} 秒`); }
        lt[i] = +w.toFixed(3);
      } else delete S.project.timing.lineTimes[i];
      replan();
    });
    if (q('.last-dur')) q('.last-dur').addEventListener('change', e => {
      const v = parseFloat(e.target.value);
      pushEdit();
      S.project.timing.lastDur = isFinite(v) && e.target.value !== '' ? +J.clamp(v, 0.35, 30).toFixed(2) : 0;
      replan();
    });
    q('.txt').addEventListener('click', () => seek(ln.start + 0.001));
    q('.txt').addEventListener('dblclick', () => editLine(li, ln));
    q('.edit').addEventListener('click', () => editLine(li, ln));
    if (q('.lay')) q('.lay').addEventListener('change', e => { remember(); setOv(i, { layout: e.target.value || undefined, keptCuts: undefined }); replan(); commit(); });
    if (q('.ncut')) q('.ncut').addEventListener('change', e => { remember(); setOv(i, { cuts: +e.target.value || undefined, single: undefined, keptCuts: undefined }); replan(); commit(); seek(ln.start + 0.001); });
    q('.tapfrom').addEventListener('click', () => startTap(i));
    q('.rng').addEventListener('click', e => setExportRange(i, e.shiftKey));
    if (q('.dice')) q('.dice').addEventListener('click', () => rerollLine(i));
    if (q('.lock')) q('.lock').addEventListener('click', () => toggleLineLock(i));
    if (q('.ln-sel')) q('.ln-sel').addEventListener('click', e => {
      const on = e.target.checked;
      if (e.shiftKey && S.lastSelLine >= 0) {
        const a = Math.min(S.lastSelLine, i), b = Math.max(S.lastSelLine, i);
        for (let j = a; j <= b; j++) { if (on) S.selLines.add(j); else S.selLines.delete(j); if (S.lineEls[j]) { const cb = S.lineEls[j].querySelector('.ln-sel'); if (cb) cb.checked = on; } }
      } else {
        if (on) S.selLines.add(i); else S.selLines.delete(i);
      }
      S.lastSelLine = i;
    });
    const cutsEl = q('.cuts');
    const lineCuts = S.plan.cuts.filter(c => c.line === i && J.LAYOUTS[c.layout] && !J.LAYOUTS[c.layout].special);
    const lineDurSpan = Math.max(0.3, ln.end - ln.start);
    // 片段上已保存的手动切点（时间轴/可视化编辑器主数据源）优先用于显示，旧 project.overrides 兜底
    const myClip = lineClipForIndex(i);
    const clipCt = (myClip && myClip.lockedItems && myClip.lockedItems.cutTime) || null;
    const effCt = Object.assign({}, o.cutTime || {}, clipCt || {});
    // 同步把 effCt 写回 project.overrides 供引擎/渲染一致
    lineCuts.forEach((c, k) => {
      const forced = o.cutLayouts && o.cutLayouts[k];
      const sel = document.createElement('select');
      sel.className = 'cut-lay pro-only' + (forced ? ' is-forced' : '');
      lazyLay(sel, forced || c.layout);
      sel.title = `镜头 #${k + 1}：${c.text}｜${J.ENTER[c.enter].name} → ${J.EXIT[c.exit].name}`;
      sel.setAttribute('aria-label', `第 ${i + 1} 行第 ${k + 1} 个镜头的布局`);
      sel.style.borderColor = `hsla(${layoutHue(c.layout)},70%,58%,0.7)`;
      sel.addEventListener('change', e => { setCutLayout(i, k, e.target.value); replan(); });
      sel.dataset.k = String(k);
      const relStart = Math.max(0, c.start - ln.start);
      const cutDur = k + 1 < lineCuts.length ? (lineCuts[k + 1].start - c.start) : (ln.end - c.start);
      const readBounds = () => {
        const b = [0];
        for (let idx = 1; idx < lineCuts.length; idx++) b.push(effCt[idx] != null && isFinite(+effCt[idx]) ? +effCt[idx] : (lineCuts[idx].start - ln.start));
        b.push(lineDurSpan);
        return b;
      };
      const writeBounds = (b) => {
        b[0] = 0; b[b.length - 1] = lineDurSpan;
        for (let j = 1; j < b.length - 1; j++) {
          const lo = b[j - 1] + 0.22, hi = lineDurSpan - (b.length - 1 - j) * 0.22;
          b[j] = +(Math.max(lo, Math.min(b[j], Math.max(lo, hi)))).toFixed(3);
        }
        const ct = {};
        for (let j = 1; j < b.length - 1; j++) ct[j] = b[j];
        const cleanCt = Object.keys(ct).length ? ct : undefined;
        pushEdit(); setOv(i, { cutTime: cleanCt });
        syncCutTimingToClip(i, cleanCt, null); replan();
      };
      const applyLineDurChange = (rawDur) => {
        const nextStart = i + 1 < S.plan.lines.length ? S.plan.lines[i + 1].start : (ln.start + 120);
        const targetDur = +Math.min(Math.max(0.4, nextStart - ln.start - 0.08), Math.max(0.4, rawDur)).toFixed(3);
        pushEdit();
        const cleanCt = Object.keys(effCt).length ? Object.assign({}, effCt) : undefined;
        setOv(i, { cutTime: cleanCt });
        syncCutTimingToClip(i, cleanCt, targetDur); replan();
      };
      const tIn = document.createElement('input');
      const ownT = k > 0 && effCt[k] != null;
      tIn.type = 'number'; tIn.step = '0.05'; tIn.min = '0'; tIn.className = 'cut-time pro-only mono' + (ownT ? ' is-forced' : '');
      tIn.value = relStart.toFixed(2);
      tIn.title = k > 0 ? `镜头 #${k + 1} 距本行开始的秒数（本行绝对起点 ${ln.start.toFixed(2)}s）` : '第 1 个镜头从本行起点播放';
      tIn.disabled = k === 0; tIn.style.opacity = k === 0 ? '0.45' : '1';
      if (k > 0) tIn.addEventListener('change', e => {
        const v = parseFloat(e.target.value); if (!isFinite(v)) return;
        const b = readBounds(); b[k] = Math.max(0.2, v); writeBounds(b);
      });
      const dIn = document.createElement('input');
      const ownD = (k < lineCuts.length - 1 && effCt[k + 1] != null) || k === lineCuts.length - 1 && !!(myClip && Math.abs((myClip.sourceDuration || 0) - lineDurSpan) > 0.02);
      dIn.type = 'number'; dIn.step = '0.05'; dIn.min = '0.2'; dIn.className = 'cut-dur pro-only mono' + (ownD ? ' is-forced' : '');
      dIn.value = cutDur.toFixed(2);
      dIn.title = `镜头 #${k + 1} 持续多少秒${k === lineCuts.length - 1 ? '（最后一个镜头，修改它会调整本句总时长）' : ''}`;
      dIn.addEventListener('change', e => {
        const v = parseFloat(e.target.value);
        if (!isFinite(v) || e.target.value === '') { dIn.value = cutDur.toFixed(2); return; }
        if (k >= lineCuts.length - 1) { applyLineDurChange(v); return; }
        const b = readBounds(); b[k + 1] = b[k] + Math.max(0.2, v); writeBounds(b);
      });
      const pair = document.createElement('div'); pair.className = 'cut-pair';
      pair.title = `镜头 #${k + 1}：左=距行首开始(s)，右=持续时长(s)`;
      const tag = document.createElement('span'); tag.className = 'cut-pair-k'; tag.textContent = '#' + (k + 1);
      pair.append(tag, tIn, dIn, sel); cutsEl.appendChild(pair);
    });
    if (lineCuts.length) {
      const tb = document.createElement('button');
      tb.type = 'button'; tb.className = 'icon ghost ct-visual pro-only'; tb.textContent = '⏱';
      tb.title = '可视化调整本行各镜头的持续时长 / 切分';
      tb.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openLineCutTiming(i); });
      cutsEl.appendChild(tb);
    }
    // T02 补丁③：桌面无手机版「点行展开」行为
    ol.appendChild(li); S.lineEls.push(li);
  });
  $('linesInfo').textContent = `${S.plan.lines.length} 行 / ${S.plan.cuts.length} 个镜头`;
  syncRangeUI();
}

window.__jzRenderLegacyLines = renderLines;
function lineClipForIndex(i) {
  const doc = S.timeline; if (!doc || !window.NT) return null;
  const clips = (doc.clips || []).filter(c => c.kind === 'lyric').sort((a, b) => a.start - b.start);
  const ln = S.plan && S.plan.lines && S.plan.lines[i];
  if (!ln) return clips[i] || null;
  return clips.find(c => ln.clipId && c.id === ln.clipId) || clips[i] || null;
}
function syncCutTimingToClip(i, cutTimeObj, totalDur) {
  try {
    const N = window.NT, A = window.JIZURA_APP; if (!N || !A || !A.state.timeline) return;
    const clip = lineClipForIndex(i); if (!clip) return;
    const li = Object.assign({}, clip.lockedItems || {});
    if (cutTimeObj) li.cutTime = JSON.parse(JSON.stringify(cutTimeObj)); else delete li.cutTime;
    let next = N.updateClip(A.state.timeline, clip.id, { lockedItems: li });
    if (totalDur != null && isFinite(totalDur)) {
      const td = +totalDur;
      next = N.updateClip(next, clip.id, { end: +(clip.start + td).toFixed(3), sourceDuration: +td.toFixed(3) });
      A.state.__ntSyncedProjectLyrics = S.project.lyrics;
    }
    if (A.actions.ntSetDoc) A.actions.ntSetDoc(next, { autosave: true });
  } catch (e) { console.warn('[line cutTime sync]', e); }
}
function openLineCutTiming(i) {
  const clip = lineClipForIndex(i);
  if (window.JIZURA_CUT_TIMING && clip) window.JIZURA_CUT_TIMING.open({ clipId: clip.id });
  else toast('无法定位该行的时间轴片段');
}
window.JIZURA_LINE_TIMING = { open: openLineCutTiming, syncToClip: syncCutTimingToClip };

/* ---------------- 行から歌詞を直す ---------------- */
// the lyrics text is the source: a plan line knows the row it came from (ln.src); LRC time tags on that row are kept
const LRC_PREFIX = /^\s*(?:\[\d+:\d+(?:[.:]\d+)?\])*/;
function editLine(li, ln) {
  if (ln.src == null || li.querySelector('.txt-edit')) return;
  const rows = S.project.lyrics.replace(/\r/g, '').split('\n'), row = rows[ln.src] || '';
  const pre = (row.match(LRC_PREFIX) || [''])[0], body = row.slice(pre.length).trim();
  const txt = li.querySelector('.txt'), inp = document.createElement('input');
  inp.type = 'text'; inp.className = 'txt-edit'; inp.value = body; inp.setAttribute('aria-label', `第 ${ln.index + 1} 行的歌词`);
  inp.title = '这里同样可以使用歌词语法（/ 切分、*强调*、行末 !、| 注释、[间奏 8]）。Enter 确认，Esc 取消';
  txt.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const finish = ok => {
    if (done) return; done = true;
    const v = inp.value.trim();
    if (ok && v && v !== body) {
      pushEdit();
      rows[ln.src] = pre + v;
      S.project.lyrics = rows.join('\n'); $('lyrics').value = S.project.lyrics;
      replan(); flushSave(); toast(`已修改第 ${ln.index + 1} 行的歌词`);
    } else renderLines();
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
  inp.addEventListener('blur', () => finish(true));
}

/* ---------------- 歌詞 · タイミングの取り消し（Ctrl+Z） ---------------- */
// separate from the ◀ ▶ history of looks: lyric edits, dragged / typed / tapped line times
const ED = { undo: [], redo: [] };
// (the cut times of each line and the last line's length belong to the timing, so they go back with it)
const cutTimesOf = ov => Object.fromEntries(Object.entries(ov || {}).filter(([, o]) => o && o.cutTime).map(([k, o]) => [k, o.cutTime]));
const edSnap = () => JSON.stringify({ lyrics: S.project.lyrics, lineTimes: S.project.timing.lineTimes || {}, lastDur: S.project.timing.lastDur || 0, cutTimes: cutTimesOf(S.project.overrides) });
const edSnapAll = () => { const o = JSON.parse(edSnap()); o.ov = S.project.overrides || {}; o.range = S.project.exportRange || null; return JSON.stringify(o); };
const edSame = (a, b) => { const x = JSON.parse(a), y = JSON.parse(b), f = o => JSON.stringify([o.lyrics, o.lineTimes, o.lastDur || 0, o.cutTimes || {}]);
  return f(x) === f(y) && (!('ov' in x) || JSON.stringify([x.ov, x.range]) === JSON.stringify([S.project.overrides || {}, S.project.exportRange || null])); };
function pushEdit() { const s = edSnap(); if (ED.undo[ED.undo.length - 1] !== s) ED.undo.push(s); if (ED.undo.length > 60) ED.undo.shift(); ED.redo = []; updateEditBtns(); }
function edGo(d) {
  const from = d < 0 ? ED.undo : ED.redo, to = d < 0 ? ED.redo : ED.undo;
  while (from.length && edSame(from[from.length - 1], edSnap())) from.pop();       // a click on a handle that moved nothing
  if (!from.length) { updateEditBtns(); return; }
  const o = JSON.parse(from.pop()), cur = JSON.parse(edSnap());
  if ('ov' in o) { cur.ov = S.project.overrides; cur.range = S.project.exportRange || null; }   // clearLyrics() also cleared these
  to.push(JSON.stringify(cur));
  S.project.lyrics = o.lyrics; S.project.timing.lineTimes = o.lineTimes; $('lyrics').value = o.lyrics;
  if (o.lastDur != null) S.project.timing.lastDur = o.lastDur;
  if ('ov' in o) { S.project.overrides = o.ov || {}; S.project.exportRange = o.range || null; }
  else if (o.cutTimes) for (const k of new Set([...Object.keys(S.project.overrides), ...Object.keys(o.cutTimes)])) setOv(k, { cutTime: o.cutTimes[k] });
  lyricBase = null;
  replan(); flushSave(); updateEditBtns();
  toast(d < 0 ? '已撤销' : '已重做');
}
/* Typing in the lyrics box: what was set per line (times, cuts, locks, layouts, export range, ticks) follows its line when
   lines are added, removed or split. Everything is mapped from the text as it was when typing began, so an undo inside the
   box brings the settings back too. */
let lyricBase = null;
const moveKeys = (o, map) => { const r = {}; for (const [k, v] of Object.entries(o || {})) { if (!/^\d+$/.test(k)) r[k] = v; else if (map[k] != null) r[map[k]] = v; } return r; };
function lyricsTyped(text) {
  const P = S.project, now = () => JSON.stringify([P.timing.lineTimes || {}, P.overrides || {}, P.exportRange || null]);
  if (!lyricBase || lyricBase.set !== now()) {
    const s = edSnapAll();
    if (ED.undo[ED.undo.length - 1] !== s) ED.undo.push(s); if (ED.undo.length > 60) ED.undo.shift(); ED.redo = []; updateEditBtns();
    lyricBase = { snap: s, sel: [...S.selLines], hist: H.list.slice(), set: '' };
  }
  const B = JSON.parse(lyricBase.snap), map = J.mapLines(B.lyrics, text);
  P.lyrics = text;
  P.timing.lineTimes = map ? moveKeys(B.lineTimes, map) : B.lineTimes;
  P.overrides = map ? moveKeys(B.ov, map) : B.ov;
  let R = B.range;
  if (map && R) { const idx = []; for (let i = R.from; i <= R.to && i < map.length; i++) if (map[i] != null) idx.push(map[i]); R = idx.length ? { from: Math.min(...idx), to: Math.max(...idx) } : null; }
  P.exportRange = R;
  S.selLines = new Set(map ? lyricBase.sel.map(i => map[i]).filter(i => i != null) : lyricBase.sel); S.lastSelLine = -1;
  // 前の案 / 次の案 hold per-line settings as well
  if (H.list.length === lyricBase.hist.length) H.list = map ? lyricBase.hist.map(h => { const o = JSON.parse(h); o.overrides = moveKeys(o.overrides, map); return JSON.stringify(o); }) : lyricBase.hist.slice();
  lyricBase.set = now();
}
// LRC を読み込む: replaces the lyrics (and everything tied to line numbers, like 歌詞を消す); undoable
function loadLrc(text, sub) {
  if (S.tap || S.exporting) return;
  const P = S.project;
  ED.undo.push(edSnapAll()); if (ED.undo.length > 60) ED.undo.shift(); ED.redo = [];
  pause(); lyricBase = null; S.selLines.clear(); S.lastSelLine = -1;
  P.lyrics = J.applyLrcOffset(String(text).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')).trim(); P.timing.lastDur = 0; P.timing.lineTimes = {}; P.overrides = {}; P.exportRange = null;
  $('lyrics').value = P.lyrics;
  replan(); flushSave(); updateEditBtns(); seek(0);
  const n = J.parseLyrics(P.lyrics).lines.filter(l => l.lrc != null).length;
  if (sub) toast(`已读取字幕文件（${sub.lines} 行 · 间奏 ${sub.gaps} 处 · 可用“撤销”恢复）`);
  else toast(`已读取 LRC（带时间 ${n} 行 · 可用“撤销”恢复）`);
}
function saveLrc() {
  const R = exportRangeLines(), r = exportRange();
  const txt = J.lrcText(S.project, S.plan.lines, R ? { from: R.from, to: R.to, t0: r.t0 } : null);
  J.saveFile(baseName() + rangeSuffix() + '.lrc', new Blob([txt], { type: 'text/plain;charset=utf-8' }));
}
// 歌詞を消す: lyrics + everything tied to line numbers (times, per-line settings, export range); undoable
function clearLyrics() {
  if (S.tap || S.exporting) return;
  const P = S.project;
  if (!P.lyrics.trim() && !Object.keys(P.timing.lineTimes || {}).length) { $('lyrics').focus(); return; }
  ED.undo.push(edSnapAll()); if (ED.undo.length > 60) ED.undo.shift(); ED.redo = [];
  pause(); lyricBase = null; S.selLines.clear(); S.lastSelLine = -1;
  P.lyrics = ''; P.timing.lastDur = 0; P.timing.lineTimes = {}; P.overrides = {}; P.exportRange = null; $('lyrics').value = '';
  replan(); flushSave(); updateEditBtns(); seek(0);
  toast('已清除歌词（可用“撤销”或 Ctrl+Z 找回）');
}
// 初期化: back to a blank project — song (also the copy kept in this browser), settings and both histories go
let audioNameDefault = '';
async function resetAll() {
  if (S.exporting) return;
  if (S.tap) stopTap();
  pause();
  audioSeq++;                                  // a song still being analysed must not come back after the reset
  S.project = mergeProject(null); S.project.lyrics = '';
  S.audio = null; if ($('audioFile')) $('audioFile').value = '';
  clearRefMedia(true);
  if (J.forgetSong) await J.forgetSong();
  $('audioName').textContent = audioNameDefault;
  ED.undo = []; ED.redo = []; H.list = []; H.i = -1; lyricBase = null; S.selLines.clear(); S.lastSelLine = -1;
  TL.z = 1; TL.off = 0;
  $('lyrics').value = ''; fontKey = '';
  syncUI(); replan(); commit(); updateEditBtns(); flushSave(); seek(0);
  toast('已初始化');
}
function updateEditBtns() {
  // T02 补丁②：撤销栈存放在共享状态（state.undo.undo / state.undo.redo），
  // 本壳私有的 ED 在委托后已不再被写入——这里必须读共享栈，否则撤销按钮永不亮起。
  const u = $('btnUndoEdit'); if (u) u.disabled = !(S.undo && S.undo.undo && S.undo.undo.length);
}

/* ---------------- 書き出す範囲（選んだ行だけ） ---------------- */
function exportRangeLines() {
  const r = S.project.exportRange, n = S.plan ? S.plan.lines.length : 0;
  if (!r || !n || !(r.from >= 0)) return null;
  const from = Math.min(n - 1, r.from | 0), to = Math.min(n - 1, Math.max(from, r.to | 0));
  return { from, to };
}
function exportRange() {
  const R = exportRangeLines(); if (!R) return null;
  const L = S.plan.lines, a = L[R.from], b = L[R.to], last = R.to === L.length - 1;
  const t0 = Math.max(0, a.start - 0.25);
  const t1 = last ? S.plan.duration : Math.min(L[R.to + 1].start, (b.interlude ? b.end : b.visEnd) + 0.35);
  return { t0, t1 };
}
function rangeSuffix() { const R = exportRangeLines(); if (!R) return ''; const f = n => String(n + 1).padStart(2, '0'); return '_L' + f(R.from) + (R.to > R.from ? '-' + f(R.to) : ''); }
function setExportRange(i, extend) {
  const R = exportRangeLines();
  if (extend && R) S.project.exportRange = { from: Math.min(R.from, i), to: Math.max(R.to, i) };
  else if (R && R.from === i && R.to === i) S.project.exportRange = null;          // click again: back to the whole song
  else S.project.exportRange = { from: i, to: i };
  flushSave(); renderLines();
  const R2 = exportRangeLines();
  toast(R2 ? `导出范围：第 ${R2.from + 1}${R2.to > R2.from ? '–' + (R2.to + 1) : ''} 行` : '导出范围：全曲');
}
function syncRangeUI() {
  const R = exportRangeLines(), n = S.plan.lines.length;
  const opts = (sel, first) => `<option value="-1">${first}</option>` + S.plan.lines.map((ln, i) => `<option value="${i}">${String(i + 1).padStart(2, '0')} ${escapeHtml((ln.interlude ? '〔间奏〕' : ln.text).slice(0, 14))}</option>`).join('');
  document.querySelectorAll('.rngFrom').forEach(el => { el.innerHTML = opts(el, '全曲'); el.value = R ? String(R.from) : '-1'; });
  document.querySelectorAll('.rngTo').forEach(el => { el.innerHTML = opts(el, '—'); el.value = R ? String(R.to) : '-1'; el.disabled = !R; });
  const r = exportRange();
  document.querySelectorAll('.rngInfo').forEach(el => { el.textContent = r ? `${J.fmtTime(r.t0)} – ${J.fmtTime(r.t1)}（${(r.t1 - r.t0).toFixed(1)} 秒）` : `全曲（${S.plan.duration.toFixed(1)} 秒）`; });
}
function bindRangeUI() {
  document.querySelectorAll('.rngFrom').forEach(el => el.addEventListener('change', () => {
    const v = +el.value, R = exportRangeLines();
    S.project.exportRange = v < 0 ? null : { from: v, to: R ? Math.max(v, R.to) : v };
    flushSave(); renderLines();
  }));
  document.querySelectorAll('.rngTo').forEach(el => el.addEventListener('change', () => {
    const v = +el.value, R = exportRangeLines(); if (!R) return;
    S.project.exportRange = v < 0 ? { from: R.from, to: R.from } : { from: Math.min(R.from, v), to: Math.max(R.from, v) };
    flushSave(); renderLines();
  }));
}
/* Reroll / lock a single line: uses ov.reroll (isolated per-line RNG) and keptCuts on unlock so other unlocked lines never shift (#47) */
function clearUnlockedRerolls() {
  const ov = S.project.overrides || {};
  for (const [k, o] of Object.entries(ov)) {
    if (!o || o.lock) continue;
    delete o.reroll; delete o.keptCuts; delete o.keptInter; delete o.keptCut; delete o.seed;
    if (!Object.keys(o).length) delete ov[k];
  }
}
function stripQuietCutTech(cur) {
  if (!cur.cutQuiet || !cur.cutTech) return { cutTech: cur.cutTech, cutLayouts: cur.cutLayouts, cutQuiet: undefined };
  const ct = {}, cl = Object.assign({}, cur.cutLayouts || {});
  for (const [k, slot] of Object.entries(cur.cutTech)) {
    const q = cur.cutQuiet[k] || {}, next = {};
    for (const [g, v] of Object.entries(slot || {})) { if (!q[g]) next[g] = v; else if (g === 'layout') delete cl[k]; }
    if (Object.keys(next).length) ct[k] = next;
  }
  return { cutTech: Object.keys(ct).length ? ct : undefined, cutLayouts: Object.keys(cl).length ? cl : undefined, cutQuiet: undefined };
}
function lineCutSig(plan, i) {
  const ln = plan.lines[i];
  if (ln && ln.interlude) return plan.cuts.filter(c => c.line === i).map(c => [c.bg, c.cam, c.scheme, (c.decor || []).map(d => d.id).join('+')].join(':')).join('|');
  return plan.cuts.filter(c => c.line === i && c.utext != null).map(c => [c.layout, c.enter, c.hold, c.exit, c.cam, c.bg, c.treat, c.scheme].join(':')).join('|');
}
function rerollOneLineNoCommit(i) {
  const ln = S.plan.lines[i]; if (!ln) return false;
  const cur = (S.project.overrides || {})[i] || {};
  const prevSig = lineCutSig(S.plan, i);
  const clean = stripQuietCutTech(cur);
  let r = (cur.reroll | 0) + 1;
  for (let tries = 0; tries < 6; tries++, r++) {
    setOv(i, Object.assign({ reroll: r, lock: false, lockedSeed: undefined, lockedCuts: undefined, keptCuts: undefined, lockedInter: undefined, keptInter: undefined }, clean));
    const cand = J.plan(S.project, audioLike());
    if (lineCutSig(cand, i) !== prevSig) break;
  }
  return true;
}
function rerollLine(i) {
  const ln = S.plan.lines[i]; if (!ln || S.exporting || S.tap) return;
  remember();
  rerollOneLineNoCommit(i);
  replan(); commit(); seek(S.plan.lines[i].start + 0.001);
}
function setLineLockState(i, wantLock) {
  const ln = S.plan.lines[i]; if (!ln) return;
  const cur = (S.project.overrides || {})[i] || {};
  if (ln.interlude) {
    const snap = J.interludeSnapshot(S.plan, i) || undefined;
    if (!wantLock) setOv(i, { lock: false, lockedInter: undefined, keptInter: cur.lockedInter || snap });
    else setOv(i, { lock: true, lockedInter: snap, keptInter: undefined });
    return;
  }
  const snap = J.lineSnapshot(S.plan, i) || undefined;
  if (!wantLock) setOv(i, { lock: false, lockedSeed: undefined, lockedCuts: undefined, keptCuts: cur.lockedCuts || snap });
  else setOv(i, { lock: true, lockedSeed: ln.seed, lockedCuts: snap, keptCuts: undefined });
}
function toggleLineLock(i) {
  const ln = S.plan.lines[i]; if (!ln || S.exporting || S.tap) return;
  const cur = (S.project.overrides || {})[i] || {};
  remember();
  setLineLockState(i, !cur.lock);
  replan(); commit();
}
function rerollTitle() {
  if (S.exporting || S.tap) return;
  const tc = S.plan.cuts.find(c => c.layout === 'title' && c.line === -1); if (!tc) return;
  const cur = (S.project.overrides || {}).title || {};
  const prevSig = [tc.enter, tc.hold, tc.exit, tc.cam, tc.scheme, JSON.stringify(tc.params)].join(':');
  remember();
  let r = (cur.reroll | 0) + 1;
  for (let tries = 0; tries < 6; tries++, r++) {
    setOv('title', { reroll: r, lock: false, lockedCut: undefined, keptCut: undefined });
    const cand = J.plan(S.project, audioLike());
    const nc = cand.cuts.find(c => c.layout === 'title' && c.line === -1);
    if (!nc || [nc.enter, nc.hold, nc.exit, nc.cam, nc.scheme, JSON.stringify(nc.params)].join(':') !== prevSig) break;
  }
  replan(); commit(); seek(tc.start + 0.001);
}
function toggleTitleLock() {
  if (S.exporting || S.tap) return;
  const tc = S.plan.cuts.find(c => c.layout === 'title' && c.line === -1); if (!tc) return;
  const cur = (S.project.overrides || {}).title || {};
  const snap = J.titleSnapshot(S.plan) || undefined;
  remember();
  if (cur.lock) setOv('title', { lock: false, lockedCut: undefined, keptCut: cur.lockedCut || snap });
  else setOv('title', { lock: true, lockedCut: snap, keptCut: undefined });
  replan(); commit();
}
function sectionLinesOf(refIdx) {
  const L = S.plan.lines;
  if (!L.length) return [];
  let idx = refIdx >= 0 && refIdx < L.length ? refIdx : 0;
  let s = idx, e = idx;
  if (L[idx].interlude) return [idx];
  while (s > 0 && !L[s].gapBefore && !L[s - 1].interlude) s--;
  while (e + 1 < L.length && !L[e + 1].gapBefore && !L[e + 1].interlude) e++;
  const out = [];
  for (let j = s; j <= e; j++) out.push(j);
  return out;
}
function targetLinesForScope(scope, fallbackLine) {
  const n = S.plan.lines.length;
  if (scope === 'line') return fallbackLine >= 0 && fallbackLine < n ? [fallbackLine] : [];
  if (scope === 'all') return S.plan.lines.map((_, i) => i);
  if (scope === 'part') {
    const cur = fallbackLine != null && fallbackLine >= 0 ? fallbackLine : lineAtPlayhead();
    return sectionLinesOf(cur >= 0 ? cur : 0);
  }
  return [...S.selLines].filter(i => i >= 0 && i < n).sort((a, b) => a - b);
}
function applyCutMotionToScope(cut) {
  if (!cut || S.exporting || S.tap) return;
  const kind = ($('copyKind') && $('copyKind').value) || S.copyKind || 'motion';
  const scope = ($('copyScope') && $('copyScope').value) || S.copyScope || 'part';
  const targets = targetLinesForScope(scope, cut.line).filter(i => !S.plan.lines[i].interlude);
  if (!targets.length) { toast('请先选择目标行'); return; }
  const props = kind === 'cam' ? ['cam'] : kind === 'inout' ? ['enter', 'exit'] : kind === 'layout' ? ['layout'] : ['enter', 'hold', 'exit', 'cam'];
  remember();
  const patch = { keptCuts: undefined };
  for (const g of props) patch[g] = cutGroupVal(cut, g);
  targets.forEach(i => {
    const cur = Object.assign({}, (S.project.overrides || {})[i] || {});
    if (cur.lock) return;
    if (cur.cutTech) {
      const ct = {};
      for (const [ck, slot] of Object.entries(cur.cutTech)) {
        const ns = Object.assign({}, slot);
        props.forEach(g => delete ns[g]);
        if (Object.keys(ns).length) ct[ck] = ns;
      }
      cur.cutTech = Object.keys(ct).length ? ct : undefined;
    }
    if (props.includes('layout')) cur.cutLayouts = undefined;
    S.project.overrides[i] = cur;
    setOv(i, patch);
  });
  replan(); commit();
  toast(`已应用到 ${targets.length} 行`);
}
// the lyric line under the playhead (-1: title card or none)
function lineAtPlayhead() { const c = J.cutAt(S.plan, S.t); return c && c.line >= 0 ? c.line : -1; }
function setOv(i, patch) {
  const cur = Object.assign({}, S.project.overrides[i] || {}, patch);
  for (const k of Object.keys(cur)) if (cur[k] === undefined || cur[k] === false || cur[k] === '') delete cur[k];
  if (Object.keys(cur).length) S.project.overrides[i] = cur; else delete S.project.overrides[i];
}
function setCutLayout(i, k, layout) { setCutTech(i, k, 'layout', layout); }
function setCutTech(i, k, group, key) {
  if (i == null || i < 0 || k == null || k < 0) return;
  const cur = Object.assign({}, S.project.overrides[i] || {});
  const cutTech = Object.assign({}, cur.cutTech || {});
  const slot = Object.assign({}, cutTech[k] || cutTech[String(k)] || {});
  delete cutTech[String(k)];
  if (!key) delete slot[group];
  else slot[group] = key;
  if (Object.keys(slot).length) cutTech[k] = slot;
  else delete cutTech[k];
  if (Object.keys(cutTech).length) cur.cutTech = cutTech; else delete cur.cutTech;
  const cutQuiet = Object.assign({}, cur.cutQuiet || {});
  const q = Object.assign({}, cutQuiet[k] || cutQuiet[String(k)] || {});
  delete cutQuiet[String(k)];
  delete q[group];
  if (Object.keys(q).length) cutQuiet[k] = q; else delete cutQuiet[k];
  if (Object.keys(cutQuiet).length) cur.cutQuiet = cutQuiet; else delete cur.cutQuiet;
  if (group === 'layout') {
    const cutLayouts = Object.assign({}, cur.cutLayouts || {});
    if (!key) delete cutLayouts[k]; else cutLayouts[k] = key;
    if (Object.keys(cutLayouts).length) cur.cutLayouts = cutLayouts; else delete cur.cutLayouts;
  }
  if (Object.keys(cur).length) S.project.overrides[i] = cur; else delete S.project.overrides[i];
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ---------------- style tab ---------------- */
function drawStyleGrid() {
  const g = $('styleGrid');
  if (!g.children.length) {
    J.STYLE_ORDER.forEach(k => {
      const b = document.createElement('button'); b.className = 'stile'; b.dataset.k = k;
      b.title = J.STYLES[k].desc;
      b.innerHTML = `<canvas width="192" height="108"></canvas><span>${J.STYLES[k].name}</span><span class="badges">${setBadges(J.STYLES[k])}</span>`;
      b.addEventListener('click', () => { remember(); S.project.style = k; S.project.colors.enabled = false; syncUI(); replan(); commit(); });
      g.appendChild(b);
    });
  }
  [...g.children].forEach(b => {
    const k = b.dataset.k, st = J.STYLES[k], sc = st.schemes[0], cv = b.querySelector('canvas'), x = cv.getContext('2d');
    b.setAttribute('aria-pressed', S.project.style === k ? 'true' : 'false');
    const off = !J.randomOk(S.project, 'style', k);
    b.classList.toggle('set-off', off);
    b.title = st.desc + (off ? (st.extra && S.project.extra !== true ? '（新增内容已关闭，一键生成时不会选用）' : st.set && !J.setOn(S.project, st.set) ? '（此组已关闭，一键生成时不会选用）' : '（和风特效已关闭，一键生成时不会选用）') : '');
    x.fillStyle = sc.bg; x.fillRect(0, 0, 192, 108);
    st.schemes.slice(1, 4).forEach((s2, i) => { x.fillStyle = s2.bg; x.fillRect(192 - 14 * (i + 1), 0, 14, 10); });
    const f = st.fonts.display[0];
    x.font = J.fontCSS(f, 46); x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = sc.ghostB; x.fillText('字面', 96 - 3, 54 - 1);
    x.fillStyle = sc.ghostA; x.fillText('字面', 96 + 3, 54 + 2);
    x.fillStyle = sc.fg; x.fillText('字面', 96, 54);
    x.fillStyle = sc.accent; x.fillRect(12, 90, 30, 4);
    x.font = J.fontCSS('mono', 9); x.textAlign = 'left'; x.fillStyle = sc.sub; x.fillText(k.toUpperCase(), 48, 93);
  });
}
function fontSelectOptions(sel) {
  return '<option value="">风格默认</option>' + Object.entries(J.FONTS).map(([k, f]) => {
    const g = J.faceOf ? J.faceOf(k) : f, alt = g.label && g.label !== f.label ? ' → ' + g.label : '';   // the face actually used for the lyric language
    return `<option value="${escapeHtml(k)}" ${sel === k ? 'selected' : ''}>${escapeHtml(f.label + alt)}</option>`;
  }).join('');
}
function renderFontRoles() {
  const box = $('fontRoles'); box.innerHTML = '';
  [['display', '标题'], ['serif', '衬线体'], ['body', '小字']].forEach(([role, label]) => {
    const row = document.createElement('div'); row.className = 'font-row';
    row.innerHTML = `<span class="muted">${label}</span><select aria-label="${label}字体">${fontSelectOptions(S.project.fonts[role])}</select>`;
    row.querySelector('select').addEventListener('change', e => { if (e.target.value) S.project.fonts[role] = e.target.value; else delete S.project.fonts[role]; fontKey = ''; replan(); });
    box.appendChild(row);
  });
}
const BASE_KEYS = [['bg', '背景'], ['fg', '文字'], ['sub', '辅助']];
const ACCENT_KEYS = [['accent', '强调色'], ['ghostA', '错位色A'], ['ghostB', '错位色B']];
function renderColors() {
  const st = J.STYLES[S.project.style] || J.STYLES.noir, sc = st.schemes[0];
  const c = S.project.colors;
  $('colorOn').checked = !!c.enabled;
  $('accentOn').checked = !!c.accentOn;
  const fill = (rowId, keys, flag) => {
    const row = $(rowId); row.innerHTML = '';
    keys.forEach(([k, label]) => {
      const l = document.createElement('label');
      const v = (c[flag] && c[k]) || c[k] || sc[k];
      l.innerHTML = `${label}<input type="color" value="${toColorInput(v)}">`;
      l.querySelector('input').addEventListener('input', e => {
        c[k] = e.target.value.toUpperCase();
        if (!c[flag]) { c[flag] = true; $(flag === 'enabled' ? 'colorOn' : 'accentOn').checked = true; }
        replanSoon(60); drawSwatch();
      });
      row.appendChild(l);
    });
  };
  fill('colorRow', BASE_KEYS, 'enabled');
  fill('colorRowAccent', ACCENT_KEYS, 'accentOn');
  drawSwatch();
}
const toColorInput = v => { const h = String(v || '#000000'); return /^#[0-9a-f]{6}$/i.test(h) ? h.toLowerCase() : J.toHex(...J.hex(h)).toLowerCase(); };
function swatchHTML(cols) { return cols.filter(c => /^#[0-9a-f]{3,8}$/i.test(String(c))).map(c => `<i style="background:${c}" title="${c}"></i>`).join(''); }
function drawSwatch() {
  const sc = S.plan ? S.plan.style.schemes[0] : null; if (!sc) return;
  $('paletteSwatch').innerHTML = swatchHTML([sc.accent, sc.ghostA, sc.ghostB]);
}
function randomPalette() {
  remember();
  const c = S.project.colors;
  const sc0 = J.STYLES[S.project.style].schemes[0];
  const bg = c.enabled && c.bg ? c.bg : sc0.bg;
  let p, guard = 0;
  do { p = J.randomPalette(bg); } while (guard++ < 6 && p.ghostA === c.ghostA && p.ghostB === c.ghostB);
  Object.assign(c, { accent: p.accent, ghostA: p.ghostA, ghostB: p.ghostB, accentOn: true });
  renderColors(); replan(); commit();
  toast('配色：已更换强调色与错位色 A/B', [p.accent, p.ghostA, p.ghostB]);
}

/* ---------------- history of looks (◀ ▶) ---------------- */
// only the "look" is tracked — lyrics, timing and output settings are never rolled back
const HKEYS = ['style', 'mood', 'seed', 'fx', 'enabled', 'fonts', 'colors', 'overrides', 'locks'];
const H = { list: [], i: -1 };
const lookSnap = () => JSON.stringify(Object.fromEntries(HKEYS.map(k => [k, S.project[k] ?? null])));
function remember() {            // call before changing the look: makes sure the current look is on the stack
  const s = lookSnap();
  if (H.i >= 0 && H.list[H.i] === s) return;
  H.list = H.list.slice(0, H.i + 1); H.list.push(s); H.i = H.list.length - 1;
}
function commit() {              // call after changing the look
  const s = lookSnap();
  if (H.list[H.i] !== s) { H.list = H.list.slice(0, H.i + 1); H.list.push(s); H.i = H.list.length - 1; }
  if (H.list.length > 80) { H.list.splice(0, H.list.length - 80); H.i = H.list.length - 1; }
  updateHist();
}
function histGo(d) {
  if (S.exporting) return;
  remember();                    // hand edits made since the last step become a stop of their own
  const j = H.i + d; if (j < 0 || j >= H.list.length) return;
  H.i = j;
  Object.assign(S.project, JSON.parse(H.list[j]));
  fontKey = ''; syncUI(); replan(); updateHist();
  toast(`方案 ${j + 1} / ${H.list.length}`);
  restartPreview();
}
function updateHist() {
  // T02 补丁②：历史存放在共享状态（state.history / state.histIndex）
  const L = S.history || [], i = S.histIndex;
  const canB = i > 0, canF = i < L.length - 1;
  ['btnPrev', 'btnPrev2'].forEach(id => { const el = $(id); if (el) el.disabled = !canB; });
  ['btnNext', 'btnNext2'].forEach(id => { const el = $(id); if (el) el.disabled = !canF; });
  const hp = $('histPos'); if (hp) hp.textContent = L.length > 1 ? (i + 1) + ' / ' + L.length : '';
}

/* ---------------- locks (what Randomize / Shuffle must not touch) ----------------
   project.locks = { tech: { group: true }, params: { key: true } }
   tech:   freezes that group's ON/OFF selection, i.e. the candidate count the panel shows (120/140, 28/28).
           Randomize re-picks which techniques are candidates, so freezing the pool is what keeps the count —
           this does not pin one technique in place.
   params: freezes the current value of the effects sliders, on-twos and flash.
   Neither goes into J.plan: they only bracket the places that rewrite the look (Randomize, mood reroll). */
const LOCK_TITLE_ON = '锁住，让“随机”与“重新洗牌”不会改动它';
const TECH_LOCK_ON = '锁住，让“随机”不会改动这组的 ON／OFF 选择';
const LOCK_TITLE_OFF = '已锁住，点一下解除';
function locksOf() {
  const P = S.project;
  if (!P.locks) P.locks = { tech: {}, params: {} };
  if (!P.locks.tech) P.locks.tech = {};
  if (!P.locks.params) P.locks.params = {};
  return P.locks;
}
function lockOn(k) { return !!locksOf().params[k]; }
function lockName(k) {
  const f = FX.find(x => x[0] === k);
  return f ? f[1] : k;
}
function groupLabel(g) { const m = GROUPS.find(x => x[0] === g); return m ? m[1] : g; }
function toggleTechLock(g) {
  const L = locksOf();
  remember();
  if (L.tech[g]) { delete L.tech[g]; toast('已解锁：' + groupLabel(g)); }
  else { L.tech[g] = true; toast('已锁住：' + groupLabel(g)); }
  commit(); autosave(); renderTech();
}
function toggleParamLock(k) {
  const L = locksOf();
  remember();
  if (L.params[k]) { delete L.params[k]; toast('已解锁：' + lockName(k)); }
  else { L.params[k] = true; toast('已锁住：' + lockName(k)); }
  commit(); autosave(); renderFx();
}
function lockedEnabled() {                        // ON/OFF selection of every locked group, as it is now
  const P = S.project, out = {};
  for (const g of Object.keys(locksOf().tech)) if (P.enabled && P.enabled[g]) out[g] = Object.assign({}, P.enabled[g]);
  return out;
}
function restoreEnabled(keep) {                   // put the locked groups back after Randomize
  const P = S.project;
  for (const g of Object.keys(keep || {})) { P.enabled = P.enabled || {}; P.enabled[g] = keep[g]; }
}
function lockedParams() {                         // current value of every locked effect / set switch
  const out = {}, L = locksOf(), F = S.project.fx;
  for (const k of Object.keys(L.params)) {
    if (!L.params[k]) continue;
    if (k === 'koma') out[k] = J.komaOf(F);                      // on-twos: freeze the effective value even when unset
    else if (k === 'flash') out[k] = !!F.flash;
    else if (F[k] != null) out[k] = F[k];
  }
  return out;
}
function restoreParams(keep) {
  const P = S.project;
  for (const k of Object.keys(keep || {})) P.fx[k] = keep[k];
}
function lockBtn(k, anchor) {                     // lock button for effects that are not sliders (on-twos, flash)
  const p = anchor.parentElement;
  let b = p.querySelector(':scope > .lk[data-lk="' + k + '"]');
  if (!b) {
    b = document.createElement('button');
    b.type = 'button'; b.className = 'icon ghost lk pro-only'; b.dataset.lk = k;
    b.innerHTML = ICON.lock;
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); toggleParamLock(k); });
    anchor.insertAdjacentElement('afterend', b);
  }
  const on = !!locksOf().params[k];
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? LOCK_TITLE_OFF : LOCK_TITLE_ON;
  return b;
}

/* ---------------- 一键随机 ---------------- */
function restartPreview() { seek(0); if (!S.playing && S.mode !== 'pro') play(); }
const themeName = th => { const o = document.querySelector(`.themeSel option[value="${th}"]`); return o ? o.textContent : th; };
function omakase() {
  if (S.exporting || S.tap) return;
  remember();
  const keepE = lockedEnabled(), keepP = lockedParams();
  const th = J.THEMES[S.project.themeId] ? S.project.themeId : null;
  const r = th ? J.omakase(S.project, Math.random, th) : J.omakase(S.project);
  Object.assign(S.project, r);
  restoreEnabled(keepE); restoreParams(keepP);
  fontKey = ''; syncUI(); replan(); commit();
  toast((th ? `一键随机（${themeName(th)}）：` : '一键随机：') + `${J.STYLES[r.style].name} × ${J.MOODS[r.mood].name}`, r.colors.accentOn ? [r.colors.accent, r.colors.ghostA, r.colors.ghostB] : null);
  restartPreview();
}
// change just one aspect of the current look
function rerollPart(part) {
  if (S.exporting || S.tap) return;
  remember();
  const P = S.project;
  let msg = '';
  if (part === 'style') {
    let pool = J.STYLE_ORDER.filter(k => k !== P.style && J.randomOk(P, 'style', k));
    if (!pool.length) pool = J.STYLE_ORDER.filter(k => k !== P.style);
    P.style = pool[Math.floor(Math.random() * pool.length)];
    P.colors.enabled = false;
    msg = `风格：${J.STYLES[P.style].name}`;
  } else if (part === 'mood') {
    const keepE = lockedEnabled(), keepP = lockedParams();
    const th = J.THEMES[P.themeId] ? P.themeId : null;
    const r = th ? J.omakase(P, Math.random, th) : J.omakase(P);
    Object.assign(P, { mood: r.mood, fx: r.fx, enabled: r.enabled });
    for (const k of ['wa', 'extra', ...J.SET_ORDER]) if (r[k] === true) P[k] = true;     // switches the theme needs
    restoreEnabled(keepE); restoreParams(keepP);
    msg = `氛围：${J.MOODS[r.mood].name}`;
  } else if (part === 'cut') {
    clearUnlockedRerolls();
    P.seed = (Math.random() * 1e9) | 0;
    msg = '编排：已重新随机布局与动态';
  }
  fontKey = ''; syncUI(); replan(); commit();
  toast(msg);
  restartPreview();
}
function showNow() {
  const el = $('easyNow'); if (!el || !S.plan || el.closest('[hidden]')) return;
  const P = S.project, sc = S.plan.style.schemes[0];
  const moodName = P.mood && J.MOODS[P.mood] ? J.MOODS[P.mood].name : '自定义';
  const fk = S.plan.style.fonts.display[0];
  const fontName = J.FONTS[fk] ? (J.faceOf ? J.faceOf(fk) : J.FONTS[fk]).label : fk;   // the face actually drawn for the lyric language
  const cuts = S.plan.cuts.filter(c => c.line >= 0 && c.layout !== 'interlude');
  const kinds = new Set(cuts.map(c => c.layout)).size;
  const row = (k, v) => `<div class="now-row"><span class="k">${k}</span><span class="v">${v}</span></div>`;
  el.innerHTML = row('风格', `<b>${escapeHtml(J.STYLES[P.style].name)}</b>`)
    + row('氛围', escapeHtml(moodName))
    + row('配色', `<span class="swatches">${swatchHTML([sc.bg, sc.fg, sc.accent, sc.ghostA, sc.ghostB])}</span>${P.colors.accentOn ? '<span class="tagl">随机</span>' : ''}`)
    + row('标题字体', escapeHtml(fontName))
    + row('编排', `${cuts.length} 个镜头 · ${kinds} 种布局`)
    + row('特效', `文字处理 ${cuts.filter(c => c.treat && c.treat !== 'none').length} · 背景 ${new Set(cuts.map(c => c.bg).filter(b => b && b !== 'none')).size} 种 · 运镜 ${cuts.filter(c => c.cam && c.cam !== 'push').length}`);
}
let toastTimer = 0;
function toast(m, cols) {
  const el = $('toast'); if (!el) return;
  el.innerHTML = escapeHtml(m) + (cols ? `<span class="swatches">${swatchHTML(cols)}</span>` : '');
  el.hidden = false; el.classList.remove('out'); void el.offsetWidth; el.classList.add('in');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('in'); el.classList.add('out'); toastTimer = setTimeout(() => { el.hidden = true; }, 260); }, 1700);
}

/* ---------------- かんたん / 詳細 ---------------- */
function setMode(m) {
  S.mode = m === 'easy' ? 'easy' : 'pro';                                   // T02 补丁③：桌面只有 easy | pro
  const easy = S.mode === 'easy';
  $('app').classList.toggle('is-easy', easy);
  $('app').classList.remove('is-mobile', 'menu-open');
  $('btnMenu').setAttribute('aria-expanded', 'false');
  document.documentElement.classList.add('fixed-ok');                       // 桌面恒为固定三列布局
  $('easyPanel').hidden = !easy;
  $('modeEasy').setAttribute('aria-pressed', String(S.mode === 'easy'));
  $('modePro').setAttribute('aria-pressed', String(S.mode === 'pro'));
  try { localStorage.setItem('jizura.mode', S.mode); } catch (e) {}
  if (easy) { showNow(); syncOut(); codecNoteSoon(); closeCutPick(); }
  if (S.plan && S.lineEls && S.lineEls.length) { lastCutIdx = -2; updateCutInfo(); }
  sizeViewport(); drawTimeline(); loadThumbFonts();
}

/* T02 补丁⑦：移除 mbar 魔法数字与移动端初始化（桌面无手机版面） */
function mobileBar() {}
function mobileInit() {}

/* ---------------- fx tab ---------------- */
const FX = [['motion', '动态强度'], ['glitch', '故障效果'], ['chroma', '色彩错位'], ['decor', '装饰量'], ['density', '镜头密度'], ['texture', '质感'], ['bgSwitch', '背景切换']];
function renderFx() {
  const box = $('fxSliders'); box.innerHTML = '';
  FX.forEach(([k, label]) => {
    const row = document.createElement('div'); row.className = 'slider';
    const v = S.project.fx[k] ?? 0.5;
    const lk = lockOn(k);
    row.innerHTML = `<label for="fx_${k}">${label}</label><input id="fx_${k}" type="range" min="0" max="1" step="0.01" value="${v}"><output>${Math.round(v * 100)}</output>`
      + `<button type="button" class="icon ghost lk pro-only" data-lk="${k}" aria-pressed="${lk}" title="${lk ? LOCK_TITLE_OFF : LOCK_TITLE_ON}">${ICON.lock}</button>`;
    const inp = row.querySelector('input'), out = row.querySelector('output');
    row.querySelector('.lk').addEventListener('click', () => toggleParamLock(k));
    inp.addEventListener('input', () => { S.project.fx[k] = +inp.value; S.project.mood = null; out.textContent = Math.round(inp.value * 100); replanSoon(120); });
    box.appendChild(row);
  });
  lockBtn('flash', $('fxFlash').closest('label'));
  lockBtn('koma', $('fxKoma').closest('label'));
  $('fxFlash').checked = !!S.project.fx.flash;
  $('fxKoma').value = String(J.komaOf(S.project.fx));
  $('fxHud').value = S.project.fx.hud || 'auto';
  $('fxHideNo').checked = !!S.project.fx.hideNo; $('fxHideTime').checked = !!S.project.fx.hideTime;
  $('seed').value = S.project.seed;
}

/* ---------------- technique tab ---------------- */
const GROUPS = [['layout', '布局'], ['enter', '入场'], ['hold', '保持'], ['exit', '退场'], ['decor', '装饰'], ['treat', '文字处理'], ['bg', '背景'], ['cam', '运镜'], ['fx', '画面效果'], ['trans', '镜头转场']];
const openGroups = new Set();
function techItems(g) { return J.order(g).filter(k => J.registry(g)[k] && !J.registry(g)[k].special); }

const previewR = new J.Renderer();
const previewPlans = new Map();
const previewLive = new Set();
let previewObs = null, previewRaf = 0, previewLast = 0;
/* 项目签名：plan 真正依赖的**全部**输入。
   ★ 不能只写 colors.enabled ? JSON.stringify(colors) : ''：J.resolveStyle 里
   colors.accent / ghostA / ghostB 在 accentOn 为真时**无条件生效**（与 enabled 无关），
   而 randomPalette() 正是写入 {accent,ghostA,ghostB,accentOn:true} 且**不设 enabled**
   → 旧 key 会漏掉「随机配色」这条最常见的路径（改完配色缩略图不更新）。
   keyBg（经 keyMode→keyStyle 改配色）与 res / fx（previewPlan 正文直接读）同理必须进 key。
   ★ 性能：本函数每卡每帧调用（21 卡 × 14fps ≈ 300 次/秒），绝不能每次 JSON.stringify；
   50ms 时间窗把 stringify 压到 ≤20 次/秒（稳态签名不变 → 全部命中缓存）。 */
const SIG_TTL_MS = 50;
let sigCache = { sig: '', at: 0 };
function projectSig() {
  const p = S.project;
  if (!p) return '';
  const now = performance.now();
  if (sigCache.sig && now - sigCache.at < SIG_TTL_MS) return sigCache.sig;
  const lang = document.documentElement ? document.documentElement.lang : '';
  const sig = [
    p.style, p.aspect, p.res, p.keyBg,
    JSON.stringify(p.colors || {}),
    JSON.stringify(p.fx || {}),
    JSON.stringify(p.fonts || {}),
    lang,
  ].join('|');
  sigCache = { sig, at: now };
  return sig;
}
function previewCacheKey(g, k) {
  const s = projectSig();
  return s ? s + '|' + g + '|' + k : '';
}
function getPreviewPlan(g, k) {
  const id = previewCacheKey(g, k);
  let plan = previewPlans.get(id);
  if (plan) return plan;
  plan = J.previewPlan(S.project, g, k);
  previewPlans.set(id, plan);
  if (previewPlans.size > 500) previewPlans.delete(previewPlans.keys().next().value);
  return plan;
}
function previewTime(plan, g, now) {
  const c = plan.cuts[plan.cuts.length - 1];
  const u = now / 1000;
  if (g === 'enter') return c.start + ((u % 1.5) / 1.5) * Math.max(0.3, c.inDur);
  if (g === 'exit') { const od = Math.max(0.3, c.outDur || 0.5); return c.end - od + ((u % 1.5) / 1.5) * od; }
  if (g === 'trans') return c.start + ((u % 1.7) / 1.7) * (c.transDur || 0.35);
  if (g === 'fx') return (u % 1.05);
  const span = Math.max(1.6, c.dur * 0.96);
  return c.start + ((u % span) / span) * (c.dur * 0.96);
}
function paintTechCanvas(cv, g, k, t) {
  const plan = getPreviewPlan(g, k);
  const ctx = cv.getContext('2d');
  try {
    previewR.frame(ctx, plan, t, { scale: cv.width / plan.W, fast: true, noHud: true, noGhost: g !== 'fx' });
  } catch (e) {
    ctx.fillStyle = '#131316'; ctx.fillRect(0, 0, cv.width, cv.height);
  }
  cv.dataset.ready = '1';
}
function techPaneOpen() {
  const pane = $('techLists') && $('techLists').closest('.tabpane');
  const pick = $('cutPick');
  return (pane && !pane.hidden) || (pick && !pick.hidden);
}
function ensurePreviewObs() {
  if (previewObs) return previewObs;
  previewObs = new IntersectionObserver((ents) => {
    const now = performance.now();
    ents.forEach(e => {
      const cv = e.target;
      if (e.isIntersecting && e.intersectionRatio > 0) {
        previewLive.add(cv);
        if (!cv.dataset.ready && cv.dataset.g && cv.dataset.k) paintTechCanvas(cv, cv.dataset.g, cv.dataset.k, previewTime(getPreviewPlan(cv.dataset.g, cv.dataset.k), cv.dataset.g, now));
      } else previewLive.delete(cv);
    });
    kickPreviewLoop();
  }, { root: null, rootMargin: '40px 0px', threshold: [0, 0.12, 0.4] });
  return previewObs;
}
function resetPreviewWatch() {
  previewLive.clear();
  sigCache = { sig: '', at: 0 };
  if (previewObs) { previewObs.disconnect(); previewObs = null; }
}
function watchThumb(cv) { ensurePreviewObs().observe(cv); }
function kickPreviewLoop() {
  if (previewRaf) return;
  const tick = (now) => {
    previewRaf = 0;
    if (document.hidden || S.exporting || !techPaneOpen() || !previewLive.size) return;
    if (now - previewLast >= 70) {
      previewLast = now;
      for (const cv of previewLive) {
        if (!cv.isConnected) { previewLive.delete(cv); continue; }
        const g = cv.dataset.g, k = cv.dataset.k;
        if (!g || !k) continue;
        paintTechCanvas(cv, g, k, previewTime(getPreviewPlan(g, k), g, now));
      }
    }
    previewRaf = requestAnimationFrame(tick);
  };
  previewRaf = requestAnimationFrame(tick);
}
// only the thumbnails on screen are drawn (the observer adds them to the live set when they scroll in)
function queueThumbs(list) {
  [...list.querySelectorAll('canvas[data-g]')].forEach(cv => watchThumb(cv));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) kickPreviewLoop(); });

function renderTech() {
  resetPreviewWatch();
  const box = $('techLists'); box.innerHTML = '';
  const q = ($('techFilter').value || '').trim().toLowerCase();
  let total = 0, onAll = 0;
  GROUPS.forEach(([g, label]) => {
    const tbl = J.registry(g), items = techItems(g), en = S.project.enabled[g] || (S.project.enabled[g] = {});
    const shown = q ? items.filter(k => (tbl[k].name + ' ' + k).toLowerCase().includes(q)) : items;
    const onN = items.filter(k => en[k] !== false).length;
    total += items.length; onAll += onN;
    if (q && !shown.length) return;
    const d = document.createElement('details'); d.className = 'tgroup';
    d.open = !!q || openGroups.has(g);
    const list = document.createElement('div'); list.className = 'checks tech-grid';
    let built = false;
    const build = () => { if (built) return; built = true; fillCards(); };
    d.addEventListener('toggle', () => { if (d.open) { openGroups.add(g); build(); queueThumbs(list); } else openGroups.delete(g); });
    const lked = !!locksOf().tech[g];
    d.innerHTML = `<summary><span class="tg-name">${label}</span><span class="tg-cnt mono">${onN}/${items.length}</span>`
      + `<button type="button" class="icon ghost lk pro-only" data-lk="${g}" aria-pressed="${lked}" title="${lked ? LOCK_TITLE_OFF : TECH_LOCK_ON}">${ICON.lock}</button></summary><div class="tg-tools"><button class="ghost small" data-a="on">全部开启</button><button class="ghost small" data-a="off">全部关闭</button><button class="ghost small" data-a="flip">反选</button></div>`;
    const [tw, th] = (() => {
      const [W, H] = J.designSize(S.project.aspect || '16:9');
      const h = 90; return [Math.max(80, Math.round(h * W / H)), h];
    })();
    // the cards of a closed group are made when it is first opened (860 cards with canvases made every syncUI slow)
    const fillCards = () => shown.forEach(k => {
      const l = document.createElement('label');
      l.className = 'tcard';
      l.title = k + (tbl[k].tags && tbl[k].tags.length ? '（' + tbl[k].tags.map(t => (J.MOODS[t] ? J.MOODS[t].name : t)).join(' · ') + '）' : '');
      if (!J.randomOk(S.project, g, k)) { l.classList.add('set-off'); l.title += tbl[k].extra && S.project.extra !== true ? '（新增内容已关闭，不会被自动选用）' : tbl[k].set && !J.setOn(S.project, tbl[k].set) ? '（此组已关闭，不会被自动选用）' : '（和风特效已关闭，不会被自动选用）'; }
      l.innerHTML = `<canvas width="${tw}" height="${th}" data-g="${g}" data-k="${k}"></canvas><span class="tcard-name"><input type="checkbox" ${en[k] !== false ? 'checked' : ''}> <span>${escapeHtml(tbl[k].name)}</span>${setBadges(tbl[k])}</span>`;
      const cv = l.querySelector('canvas');
      l.querySelector('input').addEventListener('change', e => { en[k] = e.target.checked; S.project.mood = null; d.querySelector('.tg-cnt').textContent = `${items.filter(x => en[x] !== false).length}/${items.length}`; replanSoon(60); });
      list.appendChild(l);
    });
    d.querySelector('summary .lk').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); toggleTechLock(g); });
    d.querySelectorAll('.tg-tools button').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.a;
      shown.forEach(k => { en[k] = a === 'on' ? true : a === 'off' ? false : en[k] === false; });
      if (g === 'layout' && !items.some(k => en[k] !== false)) en.center = true;
      if (g === 'enter') en.cut = true; if (g === 'exit') en.cut = true; if (g === 'hold') en.still = true;
      if (g === 'treat') en.none = true; if (g === 'bg') en.none = true; if (g === 'cam') en.push = true;
      S.project.mood = null; openGroups.add(g); renderTech(); replan();
    }));
    d.appendChild(list);
    box.appendChild(d);
    if (d.open) { build(); queueThumbs(list); }
  });
  $('techTotal').textContent = `${onAll}/${total}`;
}

/* ---------------- output tab ---------------- */
function syncOut() {
  $('outAspect').value = S.project.aspect; $('outRes').value = String(S.project.res); $('outFps').value = String(S.project.fps);
  $('eAspect').value = S.project.aspect; $('eRes').value = String(S.project.res); $('eFps').value = String(S.project.fps);
  $('outQuality').value = S.project.quality || 'high'; $('outAudio').checked = S.project.includeAudio !== false;
  const fo = S.project.fadeOut || {};
  if ($('outTail')) $('outTail').value = S.project.timing.tail ?? 0.9;
  if ($('outTailFixed')) $('outTailFixed').checked = !!S.project.timing.tailFixed;
  if ($('outFadeV')) $('outFadeV').value = fo.video || 0;
  if ($('outFadeA')) $('outFadeA').value = fo.audio || 0;
  const k = J.keyMode(S.project) || 'off';
  $('outKey').value = k; $('eKey').value = k;
  $('outCenter').checked = $('eCenter').checked = !!S.project.centerFree;
  const tall = J.designSize(S.project.aspect)[1] > J.designSize(S.project.aspect)[0] * 1.1;
  document.querySelectorAll('.center-dir').forEach(el => { el.hidden = !(S.project.centerFree && tall); });
  document.querySelectorAll('.centerDirSel').forEach(el => { el.value = S.project.centerDir === 'lr' ? 'lr' : 'tb'; });
  const kb = $('keyBadge');
  kb.hidden = k === 'off';
  if (k !== 'off') kb.innerHTML = `<i style="background:${J.KEY_BG[k]}"></i>${k === 'green' ? '绿幕' : '黑底'}`;
}
// the codec check is slow in some browsers: at start-up, let the first preview frames paint before asking
function codecNoteSoon() { (window.requestIdleCallback || (f => setTimeout(f, 400)))(() => codecNote(), { timeout: 1500 }); }
async function codecNote() {
  const [w, h] = J.outputSize(S.project);
  const vc = await J.pickVideoCodec(w, h, S.project.fps, 12e6);
  $('codecNote').textContent = vc ? `此浏览器将以 ${vc.label} 导出（${w}×${h} / ${S.project.fps}fps）。导出期间请不要关闭此标签页。` : '此浏览器不支持视频编码（WebCodecs）。请用最新版 Chrome / Edge 打开，或改用 PNG 序列。';
  $('btnMP4').disabled = !vc; $('eMP4').disabled = !vc;
  ['btnMP4File', 'eMP4File'].forEach(id => { $(id).hidden = !vc || !canPickFile(); });
  if (!vc) $('eMP4').title = '此浏览器不支持导出 MP4（推荐 Chrome / Edge）';
}
const EXP_BTNS = ['btnMP4', 'btnPNG', 'btnPNGA', 'btnPNGL', 'eMP4', 'btnMP4File', 'eMP4File', 'ePNG', 'ePNGA', 'ePNGL'];
function baseName() {
  const k = J.keyMode(S.project);
  return ((S.project.title || 'jizura').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'jizura') + (k ? (k === 'green' ? '_greenback' : '_blackback') : '');
}
const canPickFile = () => typeof window.showSaveFilePicker === 'function' && !document.documentElement.classList.contains('cep') && typeof VideoEncoder !== 'undefined';
async function runExport(kind) {
  if (S.exporting) return;
  // 大きな動画用: the save dialog must open straight from the click (before anything is awaited)
  let file = null, fileName = '';
  if (kind === 'mp4file') {
    try {
      const hnd = await window.showSaveFilePicker({ suggestedName: baseName() + rangeSuffix() + '.mp4', types: [{ description: 'MP4', accept: { 'video/mp4': ['.mp4'] } }] });
      file = await hnd.createWritable(); fileName = hnd.name;
    } catch (e) { if (e && e.name === 'AbortError') return; toast('无法打开保存位置：' + (e && e.message ? e.message : e)); return; }
  }
  pause();
  const ac = new AbortController(); S.exporting = ac;
  const boxes = [...document.querySelectorAll('.exp-box')];
  const setText = m => boxes.forEach(b => { b.querySelector('.exp-text').textContent = m; });
  const txt = { set textContent(m) { setText(m); }, get textContent() { return boxes[0].querySelector('.exp-text').textContent; } };
  boxes.forEach(b => { b.hidden = false; b.querySelector('.exp-bar').style.width = '0%'; });
  setText('准备中…');
  EXP_BTNS.forEach(id => { $(id).disabled = true; });
  const onProgress = (p, m) => { boxes.forEach(b => { b.querySelector('.exp-bar').style.width = (p * 100).toFixed(1) + '%'; }); setText(m); };
  const t0 = performance.now();
  boxes.forEach(b => { const sh = b.querySelector('.exp-share'); if (sh) sh.hidden = true; });
  // keep the phone's screen on while exporting (a sleeping screen stops the encoder)
  let wake = null; try { if (navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); } catch (e) { wake = null; }
  // T02 补丁④：移除移动端 1080p 静默裁剪（P0-17b）。桌面不再限制分辨率。
  const proj = S.project;
  try {
    await J.ensureFonts(S.project.lyrics + (S.project.title || '') + (S.project.artist || '') + HUD_CHARS, J.fontsOfPlan(S.plan));
    const lost = J.missingUserFonts(J.fontsOfPlan(S.plan).concat(Object.values(S.project.fonts || {})));
    if (lost.length) throw new Error(`导入的字体（${[...new Set(lost)].join('、')}）不在此浏览器中，已停止导出。请在“字体”重新导入同一个文件，或选择其他字体`);
    if (kind === 'mp4' || kind === 'mp4file') {
      const plan = S.plan, range = exportRange(), span = J.exportSpan(plan, range);
      const r = await J.exportMP4({ plan, project: proj, audio: S.project.includeAudio !== false ? S.audio : null, quality: S.project.quality || 'high', onProgress, signal: ac.signal, range, file });
      file = null;
      txt.textContent = `完成 ${r.blob ? (r.blob.size / 1048576).toFixed(1) + 'MB · ' : ''}${r.codec}${r.audio ? ' + ' + r.audio.toUpperCase() : ''} · ${((performance.now() - t0) / 1000).toFixed(0)}秒`;
      if (r.blob) {
        const name = baseName() + rangeSuffix() + '.mp4';
        const res = await J.saveFile(name, r.blob);
        if (res === 'declined') txt.textContent += '（已取消保存）';
        offerShare(boxes, r.blob, name);
      } else txt.textContent += `，已保存到“${fileName}”`;
      if (r.tried && r.tried.length) txt.textContent += '（第一种方式失败，已改用其他编码器导出）';
      // audio that some players cannot play (Opus), or none at all: save the soundtrack as WAV next to it
      if (r.audioWanted && r.audio !== 'aac') {
        await J.saveFile(baseName() + rangeSuffix() + '_audio.wav', J.audioWav(S.audio.buffer, span.dur, span.t0, (plan.fadeOut && plan.fadeOut.audio) || 0));
        txt.textContent += r.audio ? '。此浏览器会把音频编码为 Opus，在 iPhone、QuickTime 等上可能没有声音，因此另存了一份 WAV 音频' : '。此浏览器无法导出音频，因此已将音频单独保存为 WAV（请在视频剪辑软件中合并）';
      } else if (S.project.includeAudio !== false && !S.audio && S.project.audioName) txt.textContent += '。未载入音乐，所以视频没有声音（请通过“载入音乐”重新载入）';
    } else {
      const blob = await J.exportPNGZip({ plan: S.plan, project: proj, transparent: kind === 'pnga', layers: kind === 'pngl', onProgress, signal: ac.signal, range: exportRange() });
      txt.textContent = `完成 ${(blob.size / 1048576).toFixed(1)}MB`;
      await J.saveFile(baseName() + rangeSuffix() + (kind === 'pnga' ? '_alpha' : kind === 'pngl' ? '_layers' : '') + '_png.zip', blob);
    }
  } catch (e) {
    txt.textContent = '错误：' + (e && e.message ? e.message : e);
    console.error(e);
    if (file) { try { await file.abort(); } catch (e2) {} }
  } finally {
    S.exporting = null; S.need = true;
    EXP_BTNS.forEach(id => { $(id).disabled = false; });
    try { if (wake) await wake.release(); } catch (e) {}
    codecNote();
  }
}
/* phones: the share sheet is the reliable way to put a video into Photos / Files (a download link often isn't) */
function offerShare(boxes, blob, name) {
  let f = null;
  try { f = new File([blob], name, { type: blob.type || 'video/mp4' }); } catch (e) { return; }
  if (!navigator.canShare || !navigator.share || !navigator.canShare({ files: [f] })) return;
  boxes.forEach(b => {
    const sh = b.querySelector('.exp-share'); if (!sh) return;
    sh.hidden = false;
    sh.onclick = async () => { try { await navigator.share({ files: [f], title: name }); } catch (e) {} };
  });
}

/* ---------------- tap sync ---------------- */
// start from any line: playback begins a little before that line, earlier lines keep their times
function startTap(from = 0) {
  if (!S.plan.lines.length) return;
  from = J.clamp(from | 0, 0, S.plan.lines.length - 1);
  pushEdit();
  const opt = tapOpts();
  S.tap = { i: from, from, done: [], rate: opt.rate };
  if (!S.project.timing.lineTimes) S.project.timing.lineTimes = {};
  $('tapPanel').hidden = false; $('btnTap').setAttribute('aria-pressed', 'true');
  $('tapPanel').classList.remove('compact');
  $('tapRate').value = String(opt.rate); $('tapCount').checked = opt.count;
  const prev = from > 0 ? S.plan.lines[from - 1] : null, cur = S.plan.lines[from];
  const t0 = from === 0 ? 0 : Math.max(0, prev.start + 0.01, cur.start - 2.5);      // a little before the line, never before the previous one
  pause(); seek(t0); updateTap();
  $('tapBtn').focus();
  if (from > 0) toast(`从第 ${from + 1} 行开始轻点同步（从 ${J.fmtTime(t0)} 开始播放）`);
  // カウントダウン: 3, 2, 1 — then the song starts
  const tap = S.tap;
  if (opt.count) {
    const el = $('tapCountNum'); let n = 3; tap.counting = true;
    const step = () => {
      if (S.tap !== tap) { el.hidden = true; return; }
      if (n === 0) { el.hidden = true; tap.counting = false; play(); return; }
      el.hidden = false; el.textContent = String(n--); tap.cd = setTimeout(step, 700);
    };
    step();
  } else play();
}
/* タップ同期の速さ · カウントダウン: remembered in this browser */
function tapOpts() {
  let o = null; try { o = JSON.parse(localStorage.getItem('jizura.tapOpts') || 'null'); } catch (e) {}
  const rate = o && [1, 0.75, 0.5].includes(+o.rate) ? +o.rate : 1;
  return { rate, count: !!(o && o.count) };
}
function saveTapOpts() {
  try { localStorage.setItem('jizura.tapOpts', JSON.stringify({ rate: +$('tapRate').value || 1, count: $('tapCount').checked })); } catch (e) {}
}
function tapNow() {
  if (!S.tap || S.tap.counting) return;         // not during the countdown
  const LT = S.project.timing.lineTimes, i = S.tap.i, t = +S.t.toFixed(3);
  S.tap.done.push({ i, had: LT[i] });
  LT[i] = t;
  // later lines tapped earlier (a previous pass) must not come before this one
  for (const k of Object.keys(LT)) if (+k > i && LT[k] <= t + 0.2) delete LT[k];
  S.tap.i++; S.tap.cl = i; S.tap.ck = 1;
  replan();
  if (S.tap.i >= S.plan.lines.length) stopTap(); else updateTap();
}
/* Tab during tap sync: the next cut of the line just tapped starts now (a line with several cuts) */
function tapCut() {
  if (!S.tap || S.tap.counting || S.tap.cl == null) return;
  const li = S.tap.cl, k = S.tap.ck | 0, ln = S.plan.lines[li];
  const n = S.plan.cuts.filter(c => c.line === li && J.LAYOUTS[c.layout] && !J.LAYOUTS[c.layout].special).length;
  if (!ln || k < 1 || k >= n) { toast('这一行没有更多镜头'); return; }
  const cur = S.project.overrides[li] || {}, ct = Object.assign({}, cur.cutTime || {});
  S.tap.done.push({ cut: true, li, k, had: ct[k] });
  ct[k] = +Math.max(0, S.t - ln.start).toFixed(3);
  setOv(li, { cutTime: ct });
  S.tap.ck = k + 1;
  replan(); updateTap();
}
function tapBack() {                    // 1つ戻る: undo the last tap and jump back a little
  if (!S.tap || !S.tap.done.length) return;
  const d = S.tap.done.pop(), LT = S.project.timing.lineTimes;
  if (d.cut) {
    const ct = Object.assign({}, (S.project.overrides[d.li] || {}).cutTime || {});
    if (d.had != null) ct[d.k] = d.had; else delete ct[d.k];
    setOv(d.li, { cutTime: Object.keys(ct).length ? ct : undefined });
    S.tap.cl = d.li; S.tap.ck = d.k;
  } else {
    if (d.had != null) LT[d.i] = d.had; else delete LT[d.i];
    S.tap.i = d.i;
    const prev = [...S.tap.done].reverse().find(x => !x.cut);   // cut taps go on after the line tapped before
    S.tap.cl = prev ? prev.i : null; S.tap.ck = 1 + S.tap.done.filter(x => x.cut && prev && x.li === prev.i).length;
  }
  replan(); updateTap();
  seek(Math.max(0, S.t - 3)); if (!S.playing) play();
}
function stopTap() {
  const slow = S.tap && S.tap.rate !== 1;
  if (S.tap && S.tap.cd) clearTimeout(S.tap.cd); $('tapCountNum').hidden = true; S.tap = null;
  if (slow && S.playing) seek(S.t);             // back to normal speed
  $('tapPanel').hidden = true; $('btnTap').setAttribute('aria-pressed', 'false'); replan(); flushSave(); }
function updateTap() {
  const ln = S.plan.lines[S.tap.i];
  $('tapLine').textContent = ln ? `${S.tap.i + 1}. ${ln.interlude ? '〔间奏〕' : ln.text}` : '—';
  const bb = $('tapBack'); if (bb) bb.disabled = !S.tap.done.length;
  $('tapPanel').classList.toggle('compact', S.tap.done.length >= 3);  // 最初の数回が終わったら説明を畳んで、固定しても邪魔にならないように
}

/* ---------------- sync all inputs from project ---------------- */
function syncUI() {
  $('songTitle').value = S.project.title || ''; $('songArtist').value = S.project.artist || '';
  $('lyrics').value = S.project.lyrics;
  $('bpm').value = S.project.timing.bpm > 0 ? S.project.timing.bpm : '';
  $('bpm').placeholder = S.audio ? `自动 ${S.audio.bpm}` : '无';
  $('offset').value = S.project.timing.offset ?? 0.4;
  $('lineScale').value = S.project.timing.lineScale ?? 1;
  $('snap').checked = !!S.project.timing.snap;
  document.querySelectorAll('.wa-toggle').forEach(el => { el.checked = S.project.wa !== false; });
  document.querySelectorAll('.extra-toggle').forEach(el => { el.checked = S.project.extra === true; });
  for (const set of J.SET_ORDER) document.querySelectorAll('.' + set + '-toggle').forEach(el => { el.checked = J.setOn(S.project, set); });
  document.querySelectorAll('.unify-toggle').forEach(el => { el.checked = S.project.unify === true; });
  document.querySelectorAll('.typeset-toggle').forEach(el => { el.checked = S.project.typeset === true; });
  $('lyricLang').value = J.LANG_LABEL[S.project.lang] ? S.project.lang : 'auto'; langNote();
  document.querySelectorAll('.themeSel').forEach(el => { el.value = J.THEMES[S.project.themeId] ? S.project.themeId : ''; });
  renderFontRoles(); renderColors(); renderFx(); renderTech(); syncOut(); drawStyleGrid();
}

/* ---------------- wiring ---------------- */
function bind() {
  $('lyrics').addEventListener('input', e => { lyricsTyped(e.target.value); replanSoon(260); });
  $('lyrics').addEventListener('blur', () => { lyricBase = null; });
  $('lyricLang').addEventListener('change', e => {
    remember();
    S.project.lang = e.target.value; replan(); renderFontRoles(); commit(); flushSave();
    const l = J.resolveLang(S.project);
    toast((S.project.lang === 'auto' ? '歌词语言：自动识别 → ' : '歌词语言：') + J.LANG_LABEL[l]);
  });
  $('songTitle').addEventListener('input', e => { S.project.title = e.target.value; replanSoon(300); });
  $('songArtist').addEventListener('input', e => { S.project.artist = e.target.value; replanSoon(300); });
  $('btnSyntax').addEventListener('click', e => { const s = $('syntax'); s.hidden = !s.hidden; e.target.setAttribute('aria-expanded', String(!s.hidden)); });
  $('bpm').addEventListener('change', e => { S.project.timing.bpm = Math.max(0, parseFloat(e.target.value) || 0); replan(); });
  $('offset').addEventListener('change', e => { S.project.timing.offset = Math.max(0, parseFloat(e.target.value) || 0); replan(); });
  {
    const lo = $('lyricOffset');
    if (lo) {
      lo.addEventListener('change', e => {
        const v = parseFloat(e.target.value);
        S.project.timing.lyricOffset = isFinite(v) ? J.clamp(v, -10, 10) : 0;
        replan();
      });
    }
  }
  $('lineScale').addEventListener('change', e => { S.project.timing.lineScale = J.clamp(parseFloat(e.target.value) || 1, 0.3, 4); replan(); });
  $('snap').addEventListener('change', e => { S.project.timing.snap = e.target.checked; replan(); });
  $('btnResetTimes').addEventListener('click', () => { pushEdit(); S.project.timing.lineTimes = {}; S.project.timing.lastDur = 0; replan(); });
  $('audioFile').addEventListener('change', e => { const f = e.target.files && e.target.files[0]; if (f) loadAudioFile(f); e.target.value = ''; });
  $('btnTap').addEventListener('click', () => (S.tap ? stopTap() : startTap()));
  $('tapBtn').addEventListener('click', tapNow);
  $('tapRate').addEventListener('change', () => { JIZURA_APP.actions.setTapRate(+$('tapRate').value || 1); $('tapBtn').focus(); });
  $('tapCount').addEventListener('change', () => { JIZURA_APP.actions.setTapCount($('tapCount').checked); $('tapBtn').focus(); });
  $('tapStop').addEventListener('click', () => { pause(); stopTap(); });
  $('btnPlay').addEventListener('click', () => (S.playing ? pause() : play()));
  const cutPickAuto = $('cutPickAuto'), cutPickClose = $('cutPickClose'), cutPickFilter = $('cutPickFilter');
  if (cutPickClose) cutPickClose.addEventListener('click', () => { closeCutPick(); updateCutInfo(); });
  if (cutPickFilter) cutPickFilter.addEventListener('input', () => fillCutPick());
  if (cutPickAuto) cutPickAuto.addEventListener('click', () => {
    if (!cutPick.g) return;
    setCutTech(cutPick.line, cutPick.k, cutPick.g, '');
    replan();
  });
  $('btnLoop').addEventListener('click', () => {
    const i = LOOP_CYCLE.indexOf(S.loop);
    S.loop = LOOP_CYCLE[(i < 0 ? 0 : i + 1) % LOOP_CYCLE.length];
    syncLoopBtn(); S.need = true;
  });
  $('btnShuffle').addEventListener('click', () => { remember(); clearUnlockedRerolls(); S.project.seed = (Math.random() * 1e9) | 0; $('seed').value = S.project.seed; replan(); commit(); });
  const sc = $('scrub');
  sc.addEventListener('input', () => { S.scrubbing = true; seek(sc.value / 10000 * S.plan.duration); });
  sc.addEventListener('change', () => { S.scrubbing = false; });
  const tl = $('timeline');
  let drag = false, raf = 0, dragNow = null;
  const flushDrag = () => { const f = dragNow; dragNow = null; if (f) f(); };        // at most once per frame; the last one also on release
  tl.addEventListener('pointerdown', e => {
    tl.setPointerCapture(e.pointerId);
    if (!S.tap && !S.exporting) {
      const h = tlHandleAt(e);
      if (h >= 0) { pushEdit(); TL.drag = h; pause(); tl.style.cursor = 'ew-resize'; return; }
      const ch = tlCutHandleAt(e);
      if (ch) { pushEdit(); TL.dragCut = ch; pause(); tl.style.cursor = 'ew-resize'; return; }
    }
    drag = true; timelineSeek(e);
  });
  tl.addEventListener('dblclick', e => {
    if (S.tap || S.exporting) return;
    const ch = tlCutHandleAt(e);
    if (!ch) return;
    const cur = (S.project.overrides || {})[ch.line] || {};
    if (!cur.cutTime || cur.cutTime[ch.k] == null) return;
    pushEdit();
    const ct = Object.assign({}, cur.cutTime); delete ct[ch.k];
    setOv(ch.line, { cutTime: Object.keys(ct).length ? ct : undefined });
    replan();
  });
  tl.addEventListener('pointermove', e => {
    if (TL.drag >= 0) { const ev = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey }, i = TL.drag; dragNow = () => tlDragTo(i, ev); cancelAnimationFrame(raf); raf = requestAnimationFrame(flushDrag); return; }
    if (TL.dragCut) { const ev = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey }, hc = TL.dragCut; dragNow = () => tlCutDragTo(hc, ev); cancelAnimationFrame(raf); raf = requestAnimationFrame(flushDrag); return; }
    if (drag) { timelineSeek(e); return; }
    const hv = tlHandleAt(e), hc = hv >= 0 ? null : tlCutHandleAt(e);
    const sameCut = (a, b) => (a === b) || !!(a && b && a.line === b.line && a.k === b.k);
    if (hv !== TL.hover || !sameCut(hc, TL.hoverCut)) {
      TL.hover = hv; TL.hoverCut = hc;
      tl.style.cursor = (hv >= 0 || hc) ? 'ew-resize' : 'pointer';
      drawTimeline();
    }
  });
  const endDrag = () => {
    cancelAnimationFrame(raf); flushDrag();
    if (TL.drag >= 0 || TL.dragCut) { TL.drag = -1; TL.dragCut = null; flushSave(); renderLines(); drawTimeline(); }
    drag = false;
  };
  tl.addEventListener('pointerup', endDrag); tl.addEventListener('pointercancel', endDrag);
  tl.addEventListener('pointerleave', () => {
    if ((TL.hover >= 0 || TL.hoverCut) && TL.drag < 0 && !TL.dragCut) { TL.hover = -1; TL.hoverCut = null; drawTimeline(); }
  });
  tl.addEventListener('wheel', e => {
    e.preventDefault();
    const { vd } = tlView();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { TL.off += (e.shiftKey ? e.deltaY : e.deltaX) / tl.clientWidth * vd; tlView(); drawTimeline(); }
    else tlZoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), tlTime(e));
  }, { passive: false });
  $('tlIn').addEventListener('click', () => tlZoom(1.6));
  $('tlOut').addEventListener('click', () => tlZoom(1 / 1.6));
  $('tlFit').addEventListener('click', () => { TL.z = 1; TL.off = 0; drawTimeline(); });
  $('btnUndoEdit').addEventListener('click', () => edGo(-1));
  $('tapBack').addEventListener('click', tapBack);
  bindRangeUI();
  if ($('batchSelAll')) $('batchSelAll').addEventListener('click', () => {
    const all = S.selLines.size === S.plan.lines.length;
    S.selLines.clear();
    if (!all) S.plan.lines.forEach((_, i) => S.selLines.add(i));
    renderLines();
  });
  if ($('batchCuts')) $('batchCuts').addEventListener('change', e => {
    const raw = e.target.value; e.target.value = '';
    if (raw === '' || S.exporting || S.tap) return;
    const scope = ($('batchScope') && $('batchScope').value) || 'sel';
    const targets = targetLinesForScope(scope).filter(i => !S.plan.lines[i].interlude && !((S.project.overrides || {})[i] || {}).lock);
    if (!targets.length) { toast('请先选择目标行'); return; }
    const n = +raw;
    remember();
    targets.forEach(i => setOv(i, { cuts: n > 0 ? n : undefined, single: undefined, keptCuts: undefined }));
    replan(); commit();
    toast(`已应用到 ${targets.length} 行`);
  });
  if ($('batchReroll')) $('batchReroll').addEventListener('click', () => {
    if (S.exporting || S.tap) return;
    const scope = ($('batchScope') && $('batchScope').value) || 'sel';
    const targets = targetLinesForScope(scope).filter(i => !((S.project.overrides || {})[i] || {}).lock);
    if (!targets.length) { toast('请先选择目标行'); return; }
    remember();
    targets.forEach(i => rerollOneLineNoCommit(i));
    replan(); commit();
    toast(`已应用到 ${targets.length} 行`);
  });
  if ($('batchLock')) $('batchLock').addEventListener('click', () => {
    if (S.exporting || S.tap) return;
    const scope = ($('batchScope') && $('batchScope').value) || 'sel';
    const targets = targetLinesForScope(scope);
    if (!targets.length) { toast('请先选择目标行'); return; }
    remember();
    targets.forEach(i => setLineLockState(i, true));
    replan(); commit();
    toast(`已应用到 ${targets.length} 行`);
  });
  if ($('batchUnlock')) $('batchUnlock').addEventListener('click', () => {
    if (S.exporting || S.tap) return;
    const scope = ($('batchScope') && $('batchScope').value) || 'sel';
    const targets = targetLinesForScope(scope);
    if (!targets.length) { toast('请先选择目标行'); return; }
    remember();
    targets.forEach(i => setLineLockState(i, false));
    replan(); commit();
    toast(`已应用到 ${targets.length} 行`);
  });
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('.tabpane').forEach(p => { p.hidden = p.dataset.pane !== b.dataset.tab; });
    if (b.dataset.tab === 'out') codecNote();
    if (b.dataset.tab === 'tech') kickPreviewLoop();
    loadThumbFonts();
  }));
  $('fxFlash').addEventListener('change', e => { S.project.fx.flash = e.target.checked; replan(); });
  $('techFilter').addEventListener('input', () => renderTech());
  const setSwitch = (cls, key, on, msgOn, msgOff) => document.querySelectorAll('.' + cls).forEach(el => el.addEventListener('change', e => {
    remember();
    S.project[key] = e.target.checked;
    document.querySelectorAll('.' + cls).forEach(x => { x.checked = e.target.checked; });
    renderTech(); drawStyleGrid(); replan(); commit(); flushSave();
    toast(e.target.checked ? msgOn : msgOff);
  }));
  setSwitch('extra-toggle', 'extra', true, '新增特效：使用', '新增特效：不使用（只用首个公开版的特效）');
  setSwitch('wa-toggle', 'wa', true, '和风特效：使用', '和风特效：不使用（一键生成和随机编排时不会选用）');
  setSwitch('typo-toggle', 'typo', true, '文字排版部件：使用', '文字排版部件：不使用（一键生成与随机重排不会选用）');
  setSwitch('kinetic-toggle', 'kinetic', true, '动态文字部件：使用', '动态文字部件：不使用（一键生成与随机重排不会选用）');
  setSwitch('extra2-toggle', 'extra2', true, '新增特效 2：使用', '新增特效 2：不使用');
  setSwitch('horror-toggle', 'horror', true, '恐怖特效：使用（一键生成的氛围会加入“恐怖”）', '恐怖特效：不使用');
  setSwitch('unify-toggle', 'unify', true, '统一感：开启（段落一致，并使用亮点、变形、粗细）', '统一感：关闭');
  setSwitch('typeset-toggle', 'typeset', true, '文字排列：开启（字距、助词、英文、提前 0.2 秒、效果节制）', '文字排列：关闭');
  $('fxKoma').addEventListener('change', e => { const k = +e.target.value; S.project.fx.koma = k; S.project.fx.onTwos = k > 0; S.project.mood = null; replan(); });
  $('fxHud').addEventListener('change', e => { S.project.fx.hud = e.target.value; replan(); });
  $('fxHideNo').addEventListener('change', e => { remember(); S.project.fx.hideNo = e.target.checked; replan(); commit(); });
  $('fxHideTime').addEventListener('change', e => { remember(); S.project.fx.hideTime = e.target.checked; replan(); commit(); });
  $('seed').addEventListener('change', e => { clearUnlockedRerolls(); S.project.seed = parseInt(e.target.value, 10) || 0; replan(); });
  $('btnSeed').addEventListener('click', () => { remember(); clearUnlockedRerolls(); S.project.seed = (Math.random() * 1e9) | 0; $('seed').value = S.project.seed; replan(); commit(); });
  const colorToggle = (flag, keys) => e => {
    remember();
    const c = S.project.colors; c[flag] = e.target.checked;
    if (c[flag]) { const sc0 = J.STYLES[S.project.style].schemes[0]; keys.forEach(([k]) => { if (!c[k]) c[k] = sc0[k]; }); }
    renderColors(); replan(); commit();
  };
  $('colorOn').addEventListener('change', colorToggle('enabled', BASE_KEYS));
  $('accentOn').addEventListener('change', colorToggle('accentOn', ACCENT_KEYS));
  $('btnRandPalette').addEventListener('click', randomPalette);
  $('btnAddFont').addEventListener('click', () => {
    const name = J.safeLocalFamily($('localFont').value); if (!name) return;
    const key = J.localFontKey(name);
    const weight = /bold|太|black|heavy|w[6-9]|[6-9]00/i.test(name) ? 700 : 400;
    J.addUserFont(key, name + '（本机）', name, weight);
    S.project.userFonts = (S.project.userFonts || []).filter(u => u.key !== key).concat([{ key, label: name + '（本机）', family: name, weight }]);
    S.project.fonts.display = key; $('localFont').value = '';
    fontKey = ''; renderFontRoles(); replan();
  });
  $('fontFile').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    e.target.value = '';                                   // the same file can be chosen again
    try {
      const uf = await J.loadFontFile(f);
      S.project.userFonts = (S.project.userFonts || []).filter(x => x.key !== uf.key).concat([uf]);
      S.project.fonts.display = uf.key; fontKey = ''; renderFontRoles(); replan(); flushSave();
    }
    catch (err) { showMsg('无法载入字体'); setTimeout(() => showMsg(null), 2500); }
  });
  ['outAspect', 'eAspect'].forEach(id => $(id).addEventListener('change', e => { S.project.aspect = e.target.value; syncOut(); replan(); codecNote(); }));
  ['outRes', 'eRes'].forEach(id => $(id).addEventListener('change', e => { S.project.res = +e.target.value; syncOut(); autosave(); codecNote(); }));
  ['outFps', 'eFps'].forEach(id => $(id).addEventListener('change', e => { S.project.fps = +e.target.value; syncOut(); replan(); codecNote(); }));
  $('outQuality').addEventListener('change', e => { S.project.quality = e.target.value; autosave(); });
  ['outKey', 'eKey'].forEach(id => $(id).addEventListener('change', e => {
    S.project.keyBg = e.target.value; syncOut(); replan(); flushSave();
    const k = J.keyMode(S.project);
    toast(k ? `背景：${k === 'green' ? '绿幕' : '黑底'}（仅白色文字和特效）` : '背景：常规（风格配色）');
  }));
  $('outAudio').addEventListener('change', e => { S.project.includeAudio = e.target.checked; autosave(); });
  if ($('outTail')) $('outTail').addEventListener('change', e => { S.project.timing.tail = J.clamp(parseFloat(e.target.value) || 0, 0, 30); replan(); });
  if ($('outTailFixed')) $('outTailFixed').addEventListener('change', e => { S.project.timing.tailFixed = e.target.checked; replan(); });
  if ($('outFadeV')) $('outFadeV').addEventListener('change', e => { S.project.fadeOut = Object.assign({}, S.project.fadeOut, { video: J.clamp(parseFloat(e.target.value) || 0, 0, 15) }); replan(); });
  if ($('outFadeA')) $('outFadeA').addEventListener('change', e => { S.project.fadeOut = Object.assign({}, S.project.fadeOut, { audio: J.clamp(parseFloat(e.target.value) || 0, 0, 15) }); replan(); });
  document.querySelectorAll('.centerDirSel').forEach(el => el.addEventListener('change', e => {
    S.project.centerDir = e.target.value; syncOut(); replan(); flushSave();
    toast(e.target.value === 'lr' ? '竖屏画面：分成左右' : '竖屏画面：分成上下');
  }));
  ['outCenter', 'eCenter'].forEach(id => $(id).addEventListener('change', e => {
    S.project.centerFree = e.target.checked; syncOut(); replan(); flushSave();
    const tall = S.plan.H > S.plan.W * 1.1 && S.project.centerDir !== 'lr';
    toast(e.target.checked ? `已留出中央：文字与特效放在${tall ? '上下' : '左右'}` : '已取消留出中央');
  }));
  document.querySelectorAll('.ref-file').forEach(el => el.addEventListener('change', e => { const f = e.target.files && e.target.files[0]; if (f) loadRefFile(f); }));
  document.querySelectorAll('.ref-clear').forEach(el => el.addEventListener('click', () => clearRefMedia(false)));
  document.querySelectorAll('.ref-show').forEach(el => el.addEventListener('change', e => { REF.show = e.target.checked; syncRefUI(); syncRefVideo(true); S.need = true; }));
  document.querySelectorAll('.ref-mode').forEach(el => el.addEventListener('change', e => { REF.mode = e.target.value; syncRefUI(); S.need = true; }));
  document.querySelectorAll('.ref-alpha').forEach(el => el.addEventListener('input', e => { REF.opacity = J.clamp((+e.target.value || 75) / 100, 0.1, 1); syncRefUI(); S.need = true; }));
  $('btnMP4').addEventListener('click', () => runExport('mp4'));
  ['btnMP4File', 'eMP4File'].forEach(id => $(id).addEventListener('click', () => runExport('mp4file')));
  $('btnPNG').addEventListener('click', () => runExport('png'));
  $('btnPNGA').addEventListener('click', () => runExport('pnga'));
  $('btnPNGL').addEventListener('click', () => runExport('pngl'));
  $('ePNG').addEventListener('click', () => runExport('png'));
  $('ePNGA').addEventListener('click', () => runExport('pnga'));
  $('ePNGL').addEventListener('click', () => runExport('pngl'));
  document.querySelectorAll('.exp-cancel').forEach(b => b.addEventListener('click', () => { if (S.exporting) S.exporting.abort(); }));
  $('eMP4').addEventListener('click', () => runExport('mp4'));
  // かんたんモード
  $('modeEasy').addEventListener('click', () => setMode('easy'));
  // T02 补丁③：桌面无「手机」模式按钮
  $('btnOmakaseTop').addEventListener('click', omakase);
  $('btnMenu').addEventListener('click', () => { const on = !$('app').classList.contains('menu-open'); $('app').classList.toggle('menu-open', on); $('btnMenu').setAttribute('aria-expanded', String(on)); });
  // T02 补丁③：桌面无 .sec 标题折叠（手机版行为）
  // T02 补丁⑦：移除 .bar 的 mbar 观察（桌面无手机版面）
  $('modePro').addEventListener('click', () => setMode('pro'));
  $('btnOmakase').addEventListener('click', omakase);
  $('btnOmakaseBig').addEventListener('click', omakase);
  ['btnPrev', 'btnPrev2'].forEach(id => $(id).addEventListener('click', () => histGo(-1)));
  ['btnNext', 'btnNext2'].forEach(id => $(id).addEventListener('click', () => histGo(1)));
  $('eStyle').addEventListener('click', () => rerollPart('style'));
  $('eMood').addEventListener('click', () => rerollPart('mood'));
  $('eCut').addEventListener('click', () => rerollPart('cut'));
  $('ePalette').addEventListener('click', () => { randomPalette(); restartPreview(); });
  // 利用について（出力物の権利 · ライセンス）
  const dlg = $('termsDlg');
  const openTerms = () => { if (dlg.showModal) { if (!dlg.open) dlg.showModal(); } else dlg.setAttribute('open', ''); };
  document.querySelectorAll('.terms-open').forEach(b => b.addEventListener('click', openTerms));
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close ? dlg.close() : dlg.removeAttribute('open'); });   // click on the backdrop
  $('btnSave').addEventListener('click', () => J.saveFile(baseName() + '.jizura.json', JSON.stringify(Object.assign({}, S.project, { appVersion: '0.14.2' }), null, 1)));
  $('btnAE').addEventListener('click', () => J.saveFile(baseName() + rangeSuffix() + '_ae.json', JSON.stringify(J.planForAE(S.plan, S.project, exportRange()), null, 1)));
  audioNameDefault = $('audioName').textContent;
  $('btnClearLyrics').addEventListener('click', clearLyrics);
  document.querySelectorAll('.themeSel').forEach(el => el.addEventListener('change', () => {
    S.project.themeId = J.THEMES[el.value] ? el.value : null;
    document.querySelectorAll('.themeSel').forEach(x => { x.value = el.value; });
    flushSave();
  }));
  $('fileLrc').addEventListener('change', e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; openLyricFile(f); });
  ['btnLRC', 'eLRC'].forEach(id => $(id).addEventListener('click', saveLrc));
  $('btnReset').addEventListener('click', () => {
    const dlg = $('resetDlg');
    if (!dlg || typeof dlg.showModal !== 'function') { if (window.confirm('要清除歌词、歌曲、设置与历史，回到最初的状态吗？此操作无法撤销。')) resetAll(); return; }
    dlg.returnValue = ''; dlg.showModal();
  });
  $('resetDlg').addEventListener('close', () => { if ($('resetDlg').returnValue === 'reset') resetAll(); });
  $('fileProject').addEventListener('change', async e => { const f = e.target.files && e.target.files[0]; await openProjectFile(f); e.target.value = ''; });
  document.addEventListener('keydown', e => {
    const tag = (e.target && e.target.tagName) || '';
    const typing = /INPUT|TEXTAREA|SELECT/.test(tag) && e.target.type !== 'range' && e.target.type !== 'checkbox';
    if (S.tap && (e.code === 'Space' || e.code === 'Enter') && !typing) { e.preventDefault(); if (!e.repeat) tapNow(); return; }     // a held key is one tap
    if (S.tap && e.code === 'Escape') { pause(); stopTap(); return; }
    if (S.tap && e.code === 'Backspace' && !typing) { e.preventDefault(); tapBack(); return; }
    if (S.tap && e.code === 'Tab' && !typing) { e.preventDefault(); if (!e.repeat) tapCut(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !typing && !S.tap) { e.preventDefault(); edGo(e.shiftKey ? 1 : -1); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY' && !typing && !S.tap) { e.preventDefault(); edGo(1); return; }
    if (typing || $('termsDlg').open || $('resetDlg').open) return;
    if (/^Arrow/.test(e.code) && e.target.type === 'range') return;                  // the arrows belong to the slider
    if (e.repeat && !/^Arrow/.test(e.code)) { if (e.code === 'Space') e.preventDefault(); return; }
    if (e.code === 'Space') { e.preventDefault(); S.playing ? pause() : play(); }
    else if (e.code === 'ArrowRight') seek(S.t + (e.shiftKey ? 1 : 1 / S.plan.fps));
    else if (e.code === 'ArrowLeft') seek(S.t - (e.shiftKey ? 1 : 1 / S.plan.fps));
    else if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey && !e.altKey && !S.exporting) { e.preventDefault(); omakase(); }
    else if (e.code === 'KeyD' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const c = J.cutAt(S.plan, S.t);
      if (c && c.layout === 'title') { e.preventDefault(); rerollTitle(); }
      else { const i = lineAtPlayhead(); if (i >= 0) { e.preventDefault(); rerollLine(i); } }
    }
    else if (e.code === 'KeyL' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const c = J.cutAt(S.plan, S.t);
      if (c && c.layout === 'title') { e.preventDefault(); toggleTitleLock(); }
      else { const i = lineAtPlayhead(); if (i >= 0) { e.preventDefault(); toggleLineLock(i); } }
    }
  });
  window.addEventListener('resize', () => { sizeViewport(); drawTimeline(); });
  if (window.ResizeObserver) new ResizeObserver(() => { sizeViewport(); drawTimeline(); }).observe($('viewport'));
  bindFollow();
  bindDrop();
}

/* lyric file (.lrc / .txt, or .srt / .vtt subtitles): from the file input or dropped on the window */
async function openLyricFile(f) {
  if (!f || S.tap || S.exporting) return;
  if (f.size > 2e6) { toast('LRC 文件太大'); return; }
  let text = '';
  try { text = J.decodeLyricBytes(await f.arrayBuffer()); }
  catch (err) { toast('无法读取 LRC'); return; }
  if (S.project.lyrics.trim() && !window.confirm('要用 LRC 的内容替换当前歌词吗？（各行时间、指定和导出范围也会清除。可用“撤销”恢复）')) return;
  // SRT / WebVTT subtitles: each block becomes a timed line, and a pause after a block's end time becomes an interlude
  if (J.isSubtitleText(text)) { const sub = J.srtToLyrics(text); if (!sub) { toast('无法读取 LRC'); return; } loadLrc(sub.lyrics, sub); }
  else loadLrc(text);
}
/* saved project (.json) */
async function openProjectFile(f) {
  if (!f || S.exporting) return;
  try {
    const raw = JSON.parse(await f.text());
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('lyrics' in raw || 'timeline' in raw)) throw new Error('not a JIZURA project');
    JIZURA_APP.actions.loadProject(raw);
    restoreFonts();
  }
  catch (err) { showMsg('无法打开项目'); setTimeout(() => showMsg(null), 2500); }
}
/* files dropped anywhere on the window: a song, lyrics (LRC / SRT / VTT / text) or a saved project */
function bindDrop() {
  const hint = $('dropHint'); let depth = 0;
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  const show = on => { if (hint) hint.hidden = !on; };
  window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; show(true); });
  window.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) show(false); });
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; show(false);
    if (S.exporting || S.tap) return;
    const files = Array.from(e.dataTransfer.files || []);
    const ext = f => (f.name.match(/\.([^.]+)$/) || ['', ''])[1].toLowerCase();
    const song = files.find(f => /^audio\//.test(f.type) || ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext(f)));
    const proj = files.find(f => ext(f) === 'json');
    const lyr = files.find(f => ['lrc', 'srt', 'vtt', 'txt'].includes(ext(f)));
    if (proj) { openProjectFile(proj); return; }            // a project brings its own lyrics
    if (!song && !lyr) { toast('可以读取的是歌曲、歌词（LRC / SRT）和项目（.json）'); return; }
    (async () => { if (lyr) await openLyricFile(lyr); if (song) loadAudioFile(song); })();
  });
}

/* song file -> beat analysis (file input, or a host such as the After Effects panel) */
let audioSeq = 0;
async function loadAudioFile(f, restored) {
  const my = ++audioSeq;                      // only the latest choice may win (an earlier, slower analysis is dropped)
  $('audioName').textContent = '正在分析音频…';
  try {
    pause();
    const a = await J.analyzeAudio(f);
    if (my !== audioSeq) return false;
    S.audio = a;
    $('audioName').textContent = `${f.name}（${J.fmtTime(S.audio.duration)} · 约 ${S.audio.bpm}BPM）` + (restored ? ' · 上次的音乐' : '');
    S.project.audioName = f.name;
    if (!restored && J.saveSong) J.saveSong(f);             // kept in this browser: a reload does not drop the song from exports
    S.project.timing.snap = true;
    syncUI(); replan();
    return true;
  } catch (err) { if (my !== audioSeq) return false; $('audioName').textContent = '无法载入：' + err.message; if (S.audio) { S.audio = null; $('bpm').placeholder = '无'; replan(); } return false; }
}

/* ---------------- かんたんモードの案内ツアー ---------------- */
const TOUR = [
  { t: () => $('lyrics'), title: '1. 输入歌词', text: '1 行就是 1 句。空行会留出短暂停顿；写 [间奏 8] 则生成 8 秒的间奏（只有背景和装饰）。' },
  { t: () => $('audioFile').closest('label') || $('audioFile'), title: '2. 载入音乐', text: '载入 mp3 等文件后会检测节拍，让镜头切换踩在拍子上。没有音乐也能制作。还可以用“轻点同步”对齐每行的开头。' },
  { t: () => $('btnOmakaseBig'), title: '3. 一键生成', text: '风格、氛围、动态、配色、编排一次全部决定。每按一次就换一个方案，按“◀ 上一个”可以返回。' },
  { t: () => $('btnPlay'), title: '4. 播放查看', text: '播放看看效果吧。在下方时间轴上可以拖动行分隔标记（＋−缩放）。' },
  { t: () => $('lineList'), title: '5. 只改不满意的行', text: '每一行都可以修改歌词（✎）、设定镜头数、从该行重新轻点（◎），或只重新生成这一行（骰子）。' },
  { t: () => $('eMP4').closest('.easy-sec') || $('eMP4'), title: '6. 导出', text: '选择画面比例（如竖屏 9:16）和分辨率，然后导出 MP4。也可以通过“导出范围”只导出选中的行。' },
];
const TR = { i: -1 };
function tourShow(i) {
  const el = $('tour'), n = TOUR.length;
  if (i < 0 || i >= n) return tourEnd();
  TR.i = i;
  const st = TOUR[i], tg = st.t();
  el.hidden = false;
  el.querySelector('.tour-step').textContent = `${i + 1} / ${n}`;
  el.querySelector('.tour-title').textContent = st.title;
  el.querySelector('.tour-text').textContent = st.text;
  el.querySelector('.tour-prev').disabled = i === 0;
  el.querySelector('.tour-next').textContent = i === n - 1 ? '开始' : '下一步';
  if (tg && tg.scrollIntoView) tg.scrollIntoView({ block: 'center', behavior: 'auto' });
  requestAnimationFrame(() => tourPlace(tg));
  el.querySelector('.tour-next').focus();
}
function tourPlace(tg) {
  const el = $('tour'), spot = el.querySelector('.tour-spot'), bub = el.querySelector('.tour-bub');
  const vw = window.innerWidth, vh = window.innerHeight, pad = 6;
  const r = tg ? tg.getBoundingClientRect() : { left: vw / 2, top: vh / 2, width: 0, height: 0, right: vw / 2, bottom: vh / 2 };
  const x0 = Math.max(4, r.left - pad), y0 = Math.max(4, r.top - pad), x1 = Math.min(vw - 4, r.right + pad), y1 = Math.min(vh - 4, r.bottom + pad);
  Object.assign(spot.style, { left: x0 + 'px', top: y0 + 'px', width: Math.max(0, x1 - x0) + 'px', height: Math.max(0, y1 - y0) + 'px' });
  const bw = bub.offsetWidth, bh = bub.offsetHeight, gap = 12;
  let top = y1 + gap <= vh - bh - 8 ? y1 + gap : y0 - gap - bh >= 8 ? y0 - gap - bh : Math.max(8, vh - bh - 8);
  let left = J.clamp(x0 + (x1 - x0) / 2 - bw / 2, 8, vw - bw - 8);
  Object.assign(bub.style, { top: top + 'px', left: left + 'px' });
}
function tourStart() {
  if (S.exporting || S.tap) return;
  if (S.mode !== 'easy') setMode('easy');
  pause(); tourShow(0);
}
function tourEnd() {
  $('tour').hidden = true; TR.i = -1;
  try { localStorage.setItem('jizura.tourDone', '1'); } catch (e) {}
}
function bindTour() {
  const el = $('tour');
  el.querySelector('.tour-next').addEventListener('click', () => tourShow(TR.i + 1));
  el.querySelector('.tour-prev').addEventListener('click', () => tourShow(TR.i - 1));
  el.querySelector('.tour-skip').addEventListener('click', tourEnd);
  $('btnTour').addEventListener('click', tourStart);
  document.addEventListener('keydown', e => {
    if (TR.i < 0) return;
    if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); tourShow(TR.i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopImmediatePropagation(); tourShow(TR.i - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); tourEnd(); }
    else if (e.key !== 'Tab') { e.stopImmediatePropagation(); }
  }, true);
  window.addEventListener('resize', () => { if (TR.i >= 0) tourPlace(TOUR[TR.i].t()); });
  window.addEventListener('scroll', () => { if (TR.i >= 0) tourPlace(TOUR[TR.i].t()); }, true);
}

/* uploaded faces: bring them back from this browser; say so when a project uses one that is not here */
async function restoreFonts() {
  const list = S.project.userFonts || [];
  if (!list.length) return;
  const missing = await J.restoreUserFonts(list);
  fontKey = ''; renderFontRoles(); replan();
  if (missing.length) toast(`导入的字体（${missing.join('、')}）不在此浏览器中。请在“字体”重新导入同一个文件（在此之前以相近的字体显示）`);
}

/* ---------------- boot ---------------- */
function boot() {
  S.project = loadLocal();
  bind(); initVolume(); syncUI(); syncLoopBtn(); replan();
  restoreFonts();
  // first visit on a phone: スマホ mode
  let mode = 'easy';   // T02 补丁③：桌面不再有 mobile 模式
  try { mode = localStorage.getItem('jizura.mode') || mode; } catch (e) {}
  setMode(mode); commit();
  bindTour();
  let seen = false; try { seen = localStorage.getItem('jizura.tourDone') === '1'; } catch (e) {}
  if (!seen && S.mode === 'easy' && !window.__adobe_cep__) setTimeout(tourStart, 600);   // first visit: show the tour once
  // open on a representative frame (end of the first cut's entrance)
  const c0 = S.plan.cuts.find(c => c.line >= 0);
  if (c0) seek(c0.start + Math.min(c0.dur * 0.6, c0.inDur + 0.25));
  requestAnimationFrame(tick);
  // the song used last time (same name as the saved project's) comes back after a reload
  if (J.loadSong && S.project.audioName) J.loadSong().then(f => { if (f && f.name === S.project.audioName && !S.audio) loadAudioFile(f, true); });
}
/* =====================================================================
   T02 桌面适配层（补丁①②）：共享逻辑改由 core/app.js 统一提供。
   - 状态已在文件顶部改为 J.ui（补丁①）——与控制器同一对象
   - 下面把业务函数名重定向到控制器，保证与移动端逐字节一致
   - 视图 / 渲染 / 音频 / 时钟仍留在本壳，经 view 钩子接线（见 desktop-host.js）
   ===================================================================== */
(function () {
  var A = JIZURA_APP.actions, Q = JIZURA_APP.queries;
  replan = function () { return JIZURA_APP.actions.replan.apply(JIZURA_APP.actions, arguments); };
  loadLocal = A.loadLocal; autosave = A.autosave; flushSave = A.flushSave;
  exportRangeLines = Q.exportRangeLines; exportRange = Q.exportRange;
  rangeSuffix = Q.rangeSuffix; baseName = Q.baseName; setExportRange = A.setExportRange;
  setOv = A.setOv; setCutLayout = A.setCutLayout; setCutTech = A.setCutTech;
  cutGroupVal = Q.cutGroupVal; cutTechSlot = Q.cutTechSlot; cutQuietSlot = Q.cutQuietSlot;
  groupName = Q.groupName; lyricCutK = Q.lyricCutK; cutAround = Q.cutAround;
  activeLoopRange = Q.activeLoopRange;
  rerollCurrentCut = A.rerollCurrentCut;
  remember = A.remember; commit = A.commit; pushEdit = A.pushEdit;
  histGo = function (d) { if (d < 0) A.histPrev(); else A.histNext(); };
  edGo = function (d) { if (d < 0) A.undo(); else A.redo(); };
  loadLrc = function (t) { return JIZURA_APP.actions.loadLrc.apply(JIZURA_APP.actions, [t]); }; clearLyrics = function () { return JIZURA_APP.actions.clearLyrics.apply(JIZURA_APP.actions, arguments); }; resetAll = function () { return JIZURA_APP.actions.resetAll.apply(JIZURA_APP.actions, arguments); };
  omakase = A.omakase; rerollPart = A.rerollPart; randomPalette = A.randomPalette;
  toggleTechLock = A.toggleTechLock; toggleParamLock = A.toggleParamLock;
  loadAudioFile = A.loadAudioFile; restoreFonts = A.restoreFonts;
  startTap = A.tapStart; tapNow = A.tapHit; tapCut = A.tapCut; tapBack = A.tapUndo; stopTap = A.tapStop;
  play = A.play; pause = A.pause; seek = A.seek;
})();

/* 控制器 → 视图 信号：本壳负责 DOM / 画布 / 音频 */
function renderTap(tap) {
  const panel = $('tapPanel'), btn = $('tapBtn'), cd = $('tapCountNum');
  if (tap && tap.countdown != null) { if (cd) { cd.hidden = false; cd.textContent = String(tap.countdown); } return; }
  if (tap && tap.tap) tap = tap.tap;
  if (!tap) {
    if (panel) panel.hidden = true;
    if (btn) btn.setAttribute('aria-pressed', 'false');
    if (cd) cd.hidden = true;
    return;
  }
  if (panel) { panel.hidden = false; panel.classList.toggle('compact', (tap.done || []).length >= 3); }
  if (btn) btn.setAttribute('aria-pressed', 'true');
  const ln = S.plan && S.plan.lines[tap.i];
  const tl = $('tapLine'); if (tl) tl.textContent = ln ? (tap.i + 1) + '. ' + (ln.interlude ? '〔间奏〕' : ln.text) : '—';
  const bb = $('tapBack'); if (bb) bb.disabled = !(tap.done || []).length;
  if (cd && !tap.counting) cd.hidden = true;
  const tr = $('tapRate'); if (tr) tr.value = String(tap.rate);
}
function renderAudio(a, name, note) {
  const el = $('audioName'); if (!el) return;
  if (a) el.textContent = name + '（' + note + '）';
  else if (note) el.textContent = note;
  else el.textContent = audioNameDefault;
}

/* 暴露给 desktop-host.js 的视图原语（宿主就绪后由它 JIZURA_APP.init 接线） */
window.JIZURA_UI = {
  renderLinesNow: function () { renderLines(); },
  afterPlan: function () {
    renderLines(); sizeViewport(); drawTimeline(); updateTimeUI();
    lastCutIdx = -2;
    if (cutPick.g) fillCutPick();
    drawSwatch(); showNow(); langNote(); syncRangeUI();
    clearTimeout(warmTimer); warmTimer = setTimeout(warm, 450);
  },
  afterSelection: function () { renderLines(); closeCutPick(); lastCutIdx = -2; updateCutInfo(); },
  afterFonts: function () { drawStyleGrid(); loadThumbFonts(); },
  afterReset: function () { syncUI(); updateEditBtns(); },
  onTime: function () { updateTimeUI(); },
  repositionAudio: function () {
    if (!S.playing) return;
    if (S.audio) AP.play(S.audio.buffer, S.t, playRate());
    else S.t0 = performance.now() - S.t * 1000 / playRate();
  },
  onPlaying: function (playing) {
    if (playing) { if (S.audio) AP.play(S.audio.buffer, S.t, playRate()); else S.t0 = performance.now() - S.t * 1000 / playRate(); }
    else AP.stop();
    const b = $('btnPlay'); if (b) { b.textContent = playing ? '❚❚' : '▶'; b.setAttribute('aria-label', playing ? '暂停' : '播放'); }
    S.need = true;
  },
  syncUI: syncUI, syncLoopBtn: syncLoopBtn, updateHist: updateHist, updateEditBtns: updateEditBtns,
  renderTap: renderTap, renderAudio: renderAudio, restartPreview: restartPreview, setMode: setMode,
  toast: toast, showMsg: showMsg, drawTimeline: drawTimeline, sizeViewport: sizeViewport
};
window.addEventListener('nt:legacy-lines-open', function () { try { renderLines(); } catch (e) {} });

/* T02 补丁②：启动延后到宿主就绪（desktop-host.js 完成 JIZURA_APP.init 后派发 jizura:host-ready） */
window.addEventListener('jizura:host-ready', function () { boot(); }, { once: true });
window.addEventListener('nt:legacy-lines-open', function () { try { renderLines(); } catch (e) {} });
// T02 补丁②：J.ui / J.uiApi 由 core/app.js 统一提供（此处不再覆盖，避免契约被本壳遮蔽）
})();