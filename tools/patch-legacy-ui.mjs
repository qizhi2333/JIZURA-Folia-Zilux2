#!/usr/bin/env node
/**
 * tools/patch-legacy-ui.mjs
 * ---------------------------------------------------------------------------
 * 把逐字节抽取的原编辑器 UI（desktop/renderer/legacy-ui.raw.js）打上 T02 的 7 处
 * 适配补丁，产出 desktop/renderer/legacy-ui.js。**幂等、可重跑、每处替换断言命中数**。
 *
 * 为什么用脚本而不是手工改：raw 是 1,944 行的原样副本；任何手改都不可复核。
 * 脚本化后，源码更新 → 重跑 extract → 重跑 patch，补丁永远一致。
 *
 * 7 处补丁（架构 T02 清单）：
 *   ① 状态复用：const S = J.ui（不再自建状态）
 *   ② 业务逻辑委托：replan / exportRange / setOv / history / undo / omakase / tap / transport … → JIZURA_APP
 *   ③ 去掉 'mobile' 模式（setMode/boot/行展开/折叠/按钮）
 *   ④ 移除 L37681 的 res=1080 静默裁剪（P0-17b）
 *   ⑤ J.saveFile 包一层走宿主（在 desktop/renderer/desktop-host.js 完成）
 *   ⑥ canPickFile() 保持原样（preload 注入后自然为真）
 *   ⑦ 去掉 --mbar 魔法数字与移动端初始化
 *   ⑧ 性能优化（必须纳入脚本，否则重跑即被静默覆盖）：
 *       - 2D 上下文缓存（ctxOf / ctxCache）
 *       - 时间轴画布尺寸预量（measureTimeline / TL_FIT），仅尺寸变化时重设 buffer
 *       - draw() 顺序调整：先布局读取、后 DOM 写入（消除每帧 layout thrashing）
 *       - updateTimeUI() 元素缓存 + 值未变不写 DOM
 *       - --mono 字体串缓存（tlMonoFont / TL_MONO），替代镜头循环里的 getComputedStyle
 *       - drawTimeline(tl) 接收预量尺寸，不再内部重复测量
 *   ⑨ 陈旧预览修复：previewCacheKey 改为「项目签名 + 组 + 手法」——签名无条件包含
 *       colors / fx（旧写法 `colors.enabled ? JSON.stringify(colors) : ''` 漏掉
 *       randomPalette 的 accentOn 路径），并加 50ms 时间窗缓存（每卡每帧调用，
 *       不能让 JSON.stringify 每帧跑）。与移动端 TechLists.tsx 同构。
 * 另：J.ui / J.uiApi 由 core/app.js 提供，此处不再覆盖；启动延后到宿主就绪事件。
 *
 * 用法：node tools/patch-legacy-ui.mjs [--quiet]
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from './extract-engine.mjs';

const RAW = resolve(ROOT, 'desktop/renderer/legacy-ui.raw.js');
const OUT = resolve(ROOT, 'desktop/renderer/legacy-ui.js');

/* ------------------------------------------------------------------ 适配块 */
const ADAPT_BLOCK = "/* =====================================================================\n   T02 桌面适配层（补丁①②）：共享逻辑改由 core/app.js 统一提供。\n   - 状态已在文件顶部改为 J.ui（补丁①）——与控制器同一对象\n   - 下面把业务函数名重定向到控制器，保证与移动端逐字节一致\n   - 视图 / 渲染 / 音频 / 时钟仍留在本壳，经 view 钩子接线（见 desktop-host.js）\n   ===================================================================== */\n(function () {\n  var A = JIZURA_APP.actions, Q = JIZURA_APP.queries;\n  replan = function () { return JIZURA_APP.actions.replan.apply(JIZURA_APP.actions, arguments); };\n  loadLocal = A.loadLocal; autosave = A.autosave; flushSave = A.flushSave;\n  exportRangeLines = Q.exportRangeLines; exportRange = Q.exportRange;\n  rangeSuffix = Q.rangeSuffix; baseName = Q.baseName; setExportRange = A.setExportRange;\n  setOv = A.setOv; setCutLayout = A.setCutLayout; setCutTech = A.setCutTech;\n  cutGroupVal = Q.cutGroupVal; cutTechSlot = Q.cutTechSlot; cutQuietSlot = Q.cutQuietSlot;\n  groupName = Q.groupName; lyricCutK = Q.lyricCutK; cutAround = Q.cutAround;\n  activeLoopRange = Q.activeLoopRange;\n  rerollCurrentCut = A.rerollCurrentCut;\n  remember = A.remember; commit = A.commit; pushEdit = A.pushEdit;\n  histGo = function (d) { if (d < 0) A.histPrev(); else A.histNext(); };\n  edGo = function (d) { if (d < 0) A.undo(); else A.redo(); };\n  loadLrc = function (t) { return JIZURA_APP.actions.loadLrc.apply(JIZURA_APP.actions, [t]); }; clearLyrics = function () { return JIZURA_APP.actions.clearLyrics.apply(JIZURA_APP.actions, arguments); }; resetAll = function () { return JIZURA_APP.actions.resetAll.apply(JIZURA_APP.actions, arguments); };\n  omakase = A.omakase; rerollPart = A.rerollPart; randomPalette = A.randomPalette;\n  toggleTechLock = A.toggleTechLock; toggleParamLock = A.toggleParamLock;\n  loadAudioFile = A.loadAudioFile; restoreFonts = A.restoreFonts;\n  startTap = A.tapStart; tapNow = A.tapHit; tapCut = A.tapCut; tapBack = A.tapUndo; stopTap = A.tapStop;\n  play = A.play; pause = A.pause; seek = A.seek;\n})();\n\n/* 控制器 → 视图 信号：本壳负责 DOM / 画布 / 音频 */\nfunction renderTap(tap) {\n  const panel = $('tapPanel'), btn = $('tapBtn'), cd = $('tapCountNum');\n  if (tap && tap.countdown != null) { if (cd) { cd.hidden = false; cd.textContent = String(tap.countdown); } return; }\n  if (tap && tap.tap) tap = tap.tap;\n  if (!tap) {\n    if (panel) panel.hidden = true;\n    if (btn) btn.setAttribute('aria-pressed', 'false');\n    if (cd) cd.hidden = true;\n    return;\n  }\n  if (panel) { panel.hidden = false; panel.classList.toggle('compact', (tap.done || []).length >= 3); }\n  if (btn) btn.setAttribute('aria-pressed', 'true');\n  const ln = S.plan && S.plan.lines[tap.i];\n  const tl = $('tapLine'); if (tl) tl.textContent = ln ? (tap.i + 1) + '. ' + (ln.interlude ? '〔间奏〕' : ln.text) : '—';\n  const bb = $('tapBack'); if (bb) bb.disabled = !(tap.done || []).length;\n  if (cd && !tap.counting) cd.hidden = true;\n  const tr = $('tapRate'); if (tr) tr.value = String(tap.rate);\n}\nfunction renderAudio(a, name, note) {\n  const el = $('audioName'); if (!el) return;\n  if (a) el.textContent = name + '（' + note + '）';\n  else if (note) el.textContent = note;\n  else el.textContent = audioNameDefault;\n}\n\n/* 暴露给 desktop-host.js 的视图原语（宿主就绪后由它 JIZURA_APP.init 接线） */\nwindow.JIZURA_UI = {\n  renderLinesNow: function () { renderLines(); },\n  afterPlan: function () {\n    renderLines(); sizeViewport(); drawTimeline(); updateTimeUI();\n    lastCutIdx = -2;\n    if (cutPick.g) fillCutPick();\n    drawSwatch(); showNow(); langNote(); syncRangeUI();\n    clearTimeout(warmTimer); warmTimer = setTimeout(warm, 450);\n  },\n  afterSelection: function () { renderLines(); closeCutPick(); lastCutIdx = -2; updateCutInfo(); },\n  afterFonts: function () { drawStyleGrid(); loadThumbFonts(); },\n  afterReset: function () { syncUI(); updateEditBtns(); },\n  onTime: function () { updateTimeUI(); },\n  repositionAudio: function () {\n    if (!S.playing) return;\n    if (S.audio) AP.play(S.audio.buffer, S.t, playRate());\n    else S.t0 = performance.now() - S.t * 1000 / playRate();\n  },\n  onPlaying: function (playing) {\n    if (playing) { if (S.audio) AP.play(S.audio.buffer, S.t, playRate()); else S.t0 = performance.now() - S.t * 1000 / playRate(); }\n    else AP.stop();\n    const b = $('btnPlay'); if (b) { b.textContent = playing ? '❚❚' : '▶'; b.setAttribute('aria-label', playing ? '暂停' : '播放'); }\n    S.need = true;\n  },\n  syncUI: syncUI, syncLoopBtn: syncLoopBtn, updateHist: updateHist, updateEditBtns: updateEditBtns,\n  renderTap: renderTap, renderAudio: renderAudio, restartPreview: restartPreview, setMode: setMode,\n  toast: toast, showMsg: showMsg, drawTimeline: drawTimeline, sizeViewport: sizeViewport\n};\nwindow.addEventListener('nt:legacy-lines-open', function () { try { renderLines(); } catch (e) {} });\n";

const PATCHES = [
  {
    "desc": "① 状态复用：const S = J.ui",
    "find": "const S = { project: null, plan: null, audio: null, renderer: new J.Renderer(), playing: false, t: 0, t0: 0, loop: 'all', loopHold: null, need: true, exporting: null, tap: null, slow: false, lineEls: [], titleEl: null, selLines: new Set(), lastSelLine: -1, copyKind: 'motion', copyScope: 'part', curLine: -2 };",
    "replace": "/* T02 补丁①：复用共享控制器状态（J.ui === JIZURA_APP.state），不再自建状态 */\nconst S = J.ui;\nS.mode = S.mode || 'pro';                          // 桌面专有：'easy' | 'pro'（不再有 'mobile'）\nS.lineEls = []; S.curLine = -2; S.scrubbing = false; S.openLine = -1; if (!S.selLines) S.selLines = new Set(); if (S.lastSelLine == null) S.lastSelLine = -1;   // 仅本壳使用的 DOM 字段\nif (!S.renderer) S.renderer = new J.Renderer();"
  },
  {
    "desc": "③ boot 不再进入 mobile 模式",
    "find": "  let mode = window.matchMedia && window.matchMedia('(max-width: 760px)').matches ? 'mobile' : 'easy';",
    "replace": "  let mode = 'easy';   // T02 补丁③：桌面不再有 mobile 模式"
  },
  {
    "desc": "③ setMode 收敛为 easy|pro",
    "find": "function setMode(m) {\n  S.mode = m === 'easy' ? 'easy' : m === 'mobile' ? 'mobile' : 'pro';\n  const mobile = S.mode === 'mobile', easy = S.mode === 'easy' || mobile;   // スマホ = the かんたん panel, laid out for a phone\n  $('app').classList.toggle('is-easy', easy);\n  $('app').classList.toggle('is-mobile', mobile);\n  $('app').classList.remove('menu-open'); $('btnMenu').setAttribute('aria-expanded', 'false');\n  document.documentElement.classList.toggle('fixed-ok', !mobile);           // one scrolling page on a phone\n  $('easyPanel').hidden = !easy;\n  $('modeMobile').setAttribute('aria-pressed', String(mobile));\n  $('modeEasy').setAttribute('aria-pressed', String(S.mode === 'easy'));\n  $('modePro').setAttribute('aria-pressed', String(S.mode === 'pro'));\n  try { localStorage.setItem('jizura.mode', S.mode); } catch (e) {}\n  if (mobile) mobileInit();\n    if (easy) { showNow(); syncOut(); codecNoteSoon(); }\n    if (easy) closeCutPick();\n    if (S.plan && S.lineEls && S.lineEls.length) { lastCutIdx = -2; updateCutInfo(); }\n  sizeViewport(); drawTimeline(); loadThumbFonts();\n}",
    "replace": "function setMode(m) {\n  S.mode = m === 'easy' ? 'easy' : 'pro';                                   // T02 补丁③：桌面只有 easy | pro\n  const easy = S.mode === 'easy';\n  $('app').classList.toggle('is-easy', easy);\n  $('app').classList.remove('is-mobile', 'menu-open');\n  $('btnMenu').setAttribute('aria-expanded', 'false');\n  document.documentElement.classList.add('fixed-ok');                       // 桌面恒为固定三列布局\n  $('easyPanel').hidden = !easy;\n  $('modeEasy').setAttribute('aria-pressed', String(S.mode === 'easy'));\n  $('modePro').setAttribute('aria-pressed', String(S.mode === 'pro'));\n  try { localStorage.setItem('jizura.mode', S.mode); } catch (e) {}\n  if (easy) { showNow(); syncOut(); codecNoteSoon(); closeCutPick(); }\n  if (S.plan && S.lineEls && S.lineEls.length) { lastCutIdx = -2; updateCutInfo(); }\n  sizeViewport(); drawTimeline(); loadThumbFonts();\n}"
  },
  {
    "desc": "④ 移除 res=1080 静默裁剪（P0-17b）",
    "find": "  // スマホ: at most 1080p (phones run out of memory / encoder time at 1440p and 4K)\n  const proj = S.mode === 'mobile' && (S.project.res || 1080) > 1080 ? Object.assign({}, S.project, { res: 1080 }) : S.project;\n  if (proj !== S.project) toast('手机版面最高以 1080p 导出');",
    "replace": "  // T02 补丁④：移除移动端 1080p 静默裁剪（P0-17b）。桌面不再限制分辨率。\n  const proj = S.project;"
  },
  {
    "desc": "⑦ 移除 --mbar 与移动端初始化",
    "find": "/* スマホ: the preview sticks right under the header; the first time, a phone-friendly size and the line list folded */\nfunction mobileBar() { const b = document.querySelector('.bar'); if (b) document.documentElement.style.setProperty('--mbar', b.offsetHeight + 'px'); }\nfunction mobileInit() {\n  mobileBar();\n  let first = true; try { first = localStorage.getItem('jizura.mobileInit') !== '1'; localStorage.setItem('jizura.mobileInit', '1'); } catch (e) {}\n  if (first) {\n    if ((S.project.res || 1080) > 720) { S.project.res = 720; syncOut(); autosave(); }\n    const sec = $('lineList') && $('lineList').closest('.sec'); if (sec) sec.classList.add('fold');\n  }\n}",
    "replace": "/* T02 补丁⑦：移除 mbar 魔法数字与移动端初始化（桌面无手机版面） */\nfunction mobileBar() {}\nfunction mobileInit() {}"
  },
  {
    "desc": "③ 行列表不再有点行展开（mobile）",
    "find": "    // スマホ: a row is one line of text; tapping it opens its tools (and jumps there)\n    if (S.openLine === i) li.classList.add('open');\n    li.addEventListener('click', e => {\n      if (S.mode !== 'mobile' || e.target.closest('button, select, input, .cuts')) return;\n      const was = li.classList.contains('open');\n      S.lineEls.forEach(x => x.classList.remove('open'));\n      if (!was) { li.classList.add('open'); S.openLine = i; } else S.openLine = -1;\n    });",
    "replace": "    // T02 补丁③：桌面无手机版「点行展开」行为"
  },
  {
    "desc": "② tick 的时间推进/循环回绕交给控制器",
    "find": "function tick(now) {\n  requestAnimationFrame(tick);\n  if (S.exporting) return;\n  if (S.playing) {\n    // rAF timestamps can precede the moment play()/seek() stamped t0 → clamp so t never goes negative\n    let t = Math.max(0, S.audio ? AP.time() : (now - S.t0) / 1000 * playRate());\n    const range = activeLoopRange();\n    if (t >= range.end - 1e-3) {\n      if (S.loop && !S.tap) { seek(range.start); t = range.start; }\n      else { pause(); t = Math.min(t, S.plan.duration - 1e-3); if (S.tap) stopTap(); }\n    }\n    const fa = !S.tap && S.plan && S.plan.fadeOut ? S.plan.fadeOut.audio || 0 : 0;\n    AP.setFade(fa > 0 && t > S.plan.duration - fa ? (S.plan.duration - t) / fa : 1);\n    S.t = t; S.need = true;\n    followTlPlayhead();\n  }\n  if (S.need) { S.need = false; draw(); }\n}",
    "replace": "function tick(now) {\n  requestAnimationFrame(tick);\n  if (S.exporting) return;\n  if (S.playing) {\n    const t = Math.max(0, S.audio ? AP.time() : (now - S.t0) / 1000 * playRate());\n    const fa = !S.tap && S.plan && S.plan.fadeOut ? S.plan.fadeOut.audio || 0 : 0;\n    if (AP.setFade) AP.setFade(fa > 0 && t > S.plan.duration - fa ? (S.plan.duration - t) / fa : 1);\n    JIZURA_APP.actions.advance(t);\n    followTlPlayhead();\n  }\n  if (S.need) { S.need = false; draw(); }\n}"
  },
  {
    "desc": "② play/pause/seek 委托控制器（音/按钮经 view 钩子）",
    "find": "function play() {\n  refreshLoopHold();\n  if (S.audio) AP.play(S.audio.buffer, S.t, playRate());\n  else S.t0 = performance.now() - S.t * 1000 / playRate();\n  S.playing = true; syncRefVideo(true); $('btnPlay').textContent = '❚❚'; $('btnPlay').setAttribute('aria-label', '暂停');\n}\nfunction pause() {\n  S.playing = false; AP.stop(); AP.setFade(1); syncRefVideo(false);\n  $('btnPlay').textContent = '▶'; $('btnPlay').setAttribute('aria-label', '播放'); S.need = true;\n}\nfunction seek(t) {\n  S.t = J.clamp(t, 0, Math.max(0, S.plan.duration - 1e-3));\n  if (S.audio) { if (S.playing) AP.play(S.audio.buffer, S.t, playRate()); }\n  else S.t0 = performance.now() - S.t * 1000 / playRate();\n  syncRefVideo(true);\n  refreshLoopHold();\n  S.need = true;\n}",
    "replace": "function play() { JIZURA_APP.actions.play(); }\nfunction pause() { if (AP.setFade) AP.setFade(1); JIZURA_APP.actions.pause(); }\nfunction seek(t) { JIZURA_APP.actions.seek(t); }"
  },
  {
    "desc": "③ tapRate/tapCount 写回控制器",
    "find": "  $('tapRate').addEventListener('change', () => {\n    saveTapOpts();\n    if (!S.tap) return;\n    S.tap.rate = +$('tapRate').value || 1;\n    if (S.playing) seek(S.t);                 // restart at the new speed from where it is\n    $('tapBtn').focus();\n  });\n  $('tapCount').addEventListener('change', () => { saveTapOpts(); $('tapBtn').focus(); });",
    "replace": "  $('tapRate').addEventListener('change', () => { JIZURA_APP.actions.setTapRate(+$('tapRate').value || 1); $('tapBtn').focus(); });\n  $('tapCount').addEventListener('change', () => { JIZURA_APP.actions.setTapCount($('tapCount').checked); $('tapBtn').focus(); });"
  },
  {
    "desc": "③ 去掉「手机」按钮绑定",
    "find": "  $('modeMobile').addEventListener('click', () => setMode('mobile'));\n",
    "replace": "  // T02 补丁③：桌面无「手机」模式按钮\n"
  },
  {
    "desc": "③ 去掉 .sec 标题的手机折叠",
    "find": "  document.querySelectorAll('.sec > .sec-h h2').forEach(h => h.addEventListener('click', () => { if (S.mode === 'mobile') h.closest('.sec').classList.toggle('fold'); }));",
    "replace": "  // T02 补丁③：桌面无 .sec 标题折叠（手机版行为）"
  },
  {
    "desc": "③ 菜单按钮不再调用 mobileBar",
    "find": "  $('btnMenu').addEventListener('click', () => { const on = !$('app').classList.contains('menu-open'); $('app').classList.toggle('menu-open', on); $('btnMenu').setAttribute('aria-expanded', String(on)); mobileBar(); });",
    "replace": "  $('btnMenu').addEventListener('click', () => { const on = !$('app').classList.contains('menu-open'); $('app').classList.toggle('menu-open', on); $('btnMenu').setAttribute('aria-expanded', String(on)); });"
  },
  {
    "desc": "⑦ 不再观察 .bar 设置 --mbar",
    "find": "  if (window.ResizeObserver) new ResizeObserver(mobileBar).observe(document.querySelector('.bar'));",
    "replace": "  // T02 补丁⑦：移除 .bar 的 mbar 观察（桌面无手机版面）"
  },
  {
    "desc": "② updateHist 读共享历史",
    "find": "function updateHist() {\n  const canB = H.i > 0, canF = H.i < H.list.length - 1;\n  ['btnPrev', 'btnPrev2'].forEach(id => { $(id).disabled = !canB; });\n  ['btnNext', 'btnNext2'].forEach(id => { $(id).disabled = !canF; });\n  $('histPos').textContent = H.list.length > 1 ? `${H.i + 1} / ${H.list.length}` : '';\n}",
    "replace": "function updateHist() {\n  // T02 补丁②：历史存放在共享状态（state.history / state.histIndex）\n  const L = S.history || [], i = S.histIndex;\n  const canB = i > 0, canF = i < L.length - 1;\n  ['btnPrev', 'btnPrev2'].forEach(id => { const el = $(id); if (el) el.disabled = !canB; });\n  ['btnNext', 'btnNext2'].forEach(id => { const el = $(id); if (el) el.disabled = !canF; });\n  const hp = $('histPos'); if (hp) hp.textContent = L.length > 1 ? (i + 1) + ' / ' + L.length : '';\n}"
  },
  {
    "desc": "② 打开项目委托控制器",
    "find": "async function openProjectFile(f) {\n  if (!f || S.exporting) return;\n  try {\n    const raw = JSON.parse(await f.text());\n    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('lyrics' in raw)) throw new Error('not a JIZURA project');   // e.g. the JSON made for After Effects\n    const np = mergeProject(raw);\n    if (S.tap) stopTap();\n    pause();\n    S.project = np;\n    // another project: undo and 前の案 / 次の案 belonged to the old one\n    ED.undo = []; ED.redo = []; H.list = []; H.i = -1; lyricBase = null; S.selLines.clear(); S.lastSelLine = -1;\n    syncUI(); replan(); restoreFonts(); commit(); updateEditBtns(); flushSave();\n  }\n  catch (err) { showMsg('无法打开项目'); setTimeout(() => showMsg(null), 2500); }\n}",
    "replace": "async function openProjectFile(f) {\n  if (!f || S.exporting) return;\n  try {\n    const raw = JSON.parse(await f.text());\n    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('lyrics' in raw || 'timeline' in raw)) throw new Error('not a JIZURA project');\n    JIZURA_APP.actions.loadProject(raw);\n    restoreFonts();\n  }\n  catch (err) { showMsg('无法打开项目'); setTimeout(() => showMsg(null), 2500); }\n}"
  },
  {
    "desc": "② updateEditBtns 读共享撤销栈",
    "find": "function updateEditBtns() { const u = $('btnUndoEdit'); if (u) u.disabled = !ED.undo.length; }",
    "replace": "function updateEditBtns() {\n  // T02 补丁②：撤销栈存放在共享状态（state.undo.undo / state.undo.redo），\n  // 本壳私有的 ED 在委托后已不再被写入——这里必须读共享栈，否则撤销按钮永不亮起。\n  const u = $('btnUndoEdit'); if (u) u.disabled = !(S.undo && S.undo.undo && S.undo.undo.length);\n}"
  },
  {
    "desc": "② 插入适配块 + 启动延后到宿主就绪",
    "find": "if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();",
    "replace": ADAPT_BLOCK + "\n/* T02 补丁②：启动延后到宿主就绪（desktop-host.js 完成 JIZURA_APP.init 后派发 jizura:host-ready） */\nwindow.addEventListener('jizura:host-ready', function () { boot(); }, { once: true });\nwindow.addEventListener('nt:legacy-lines-open', function () { try { renderLines(); } catch (e) {} });",
  },
  {
    "desc": "② J.ui / J.uiApi 交给 core/app.js（此处不再覆盖）",
    "find": "J.ui = S;\n// hooks for hosts that embed the app (the After Effects CEP panel)\nJ.uiApi = { toast, replan, syncUI, pause, seek, flushSave, loadAudioFile, restartPreview, exportRange, exportRangeLines };",
    "replace": "// T02 补丁②：J.ui / J.uiApi 由 core/app.js 统一提供（此处不再覆盖，避免契约被本壳遮蔽）"
  },
  {
    "desc": "⑧ 性能：2D 上下文缓存 + 时间轴尺寸预量 + draw 顺序（消 layout thrashing）",
    "find": "function draw() {\n  const c = $('view'), ctx = c.getContext('2d');\n  const t0 = performance.now();\n  const useRef = REF.ready && REF.show && REF.el;\n  if (useRef && REF.kind === 'video') syncRefVideo(false);\n  if (useRef && REF.mode === 'back') {\n    const B = REF.buf || (REF.buf = document.createElement('canvas'));\n    if (B.width !== c.width || B.height !== c.height) { B.width = c.width; B.height = c.height; }\n    S.renderer.frame(B.getContext('2d'), S.plan, S.t, { scale: c.width / S.plan.W, fast: S.playing && S.slow, transparent: true });\n    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);\n    ctx.fillStyle = '#0a0a0c'; ctx.fillRect(0, 0, c.width, c.height);\n    drawRefMedia(ctx, c.width, c.height);\n    ctx.drawImage(B, 0, 0);\n    ctx.restore();\n  } else {\n    S.renderer.frame(ctx, S.plan, S.t, { scale: c.width / S.plan.W, fast: S.playing && S.slow });\n    if (useRef) drawRefMedia(ctx, c.width, c.height);\n  }\n  if (S.plan.centerFree) drawCenterGuide(ctx, c.width / S.plan.W);\n  const dt = performance.now() - t0;\n  S.slow = S.playing ? (dt > 30 ? true : dt < 14 ? false : S.slow) : false;\n  updateTimeUI(); drawTimeline(); updateCutInfo();\n}",
    "replace": "const ctxCache = new WeakMap();\nfunction ctxOf(c) { let x = ctxCache.get(c); if (!x) { x = c.getContext('2d'); ctxCache.set(c, x); } return x; }\nconst TL_FIT = { w: 0, h: 0, dpr: 0 };\nfunction measureTimeline() {\n  const c = $('timeline'), dpr = Math.min(2, window.devicePixelRatio || 1);\n  const w = Math.max(10, Math.round(c.clientWidth * dpr)), h = Math.max(10, Math.round(c.clientHeight * dpr));\n  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }\n  TL_FIT.w = w; TL_FIT.h = h; TL_FIT.dpr = dpr;\n  return { c, x: ctxOf(c), w, h, dpr };\n}\nfunction draw() {\n  const c = $('view'), ctx = ctxOf(c), tl = measureTimeline();\n  const t0 = performance.now();\n  const useRef = REF.ready && REF.show && REF.el;\n  if (useRef && REF.kind === 'video') syncRefVideo(false);\n  if (useRef && REF.mode === 'back') {\n    const B = REF.buf || (REF.buf = document.createElement('canvas'));\n    if (B.width !== c.width || B.height !== c.height) { B.width = c.width; B.height = c.height; }\n    S.renderer.frame(B.getContext('2d'), S.plan, S.t, { scale: c.width / S.plan.W, fast: S.playing && S.slow, transparent: true });\n    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);\n    ctx.fillStyle = '#0a0a0c'; ctx.fillRect(0, 0, c.width, c.height);\n    drawRefMedia(ctx, c.width, c.height);\n    ctx.drawImage(B, 0, 0);\n    ctx.restore();\n  } else {\n    S.renderer.frame(ctx, S.plan, S.t, { scale: c.width / S.plan.W, fast: S.playing && S.slow });\n    if (useRef) drawRefMedia(ctx, c.width, c.height);\n  }\n  if (S.plan.centerFree) drawCenterGuide(ctx, c.width / S.plan.W);\n  const dt = performance.now() - t0;\n  S.slow = S.playing ? (dt > 30 ? true : dt < 14 ? false : S.slow) : false;\n  updateTimeUI(); drawTimeline(tl); updateCutInfo();\n  if (S.plan && S.plan.timeline && window.NTUI && NTUI.afterDraw) { try { NTUI.afterDraw(); } catch (e) {} }\n}"
  },
  {
    "desc": "⑧ 性能：updateTimeUI 元素缓存 + 值未变不写 DOM",
    "find": "function updateTimeUI() {\n  $('timeNow').textContent = J.fmtTime(S.t);\n  $('timeDur').textContent = J.fmtTime(S.plan.duration);\n  if (!S.scrubbing) $('scrub').value = String(Math.round(S.t / Math.max(0.001, S.plan.duration) * 10000));\n}",
    "replace": "/* 时间 UI：元素缓存 + 值未变不写（每帧 3 次 DOM 写入会持续触发样式重算） */\nconst TUI = { now: null, dur: null, scrub: null, nowTxt: '', durTxt: '', scrubV: -1 };\nfunction updateTimeUI() {\n  if (!TUI.now) { TUI.now = $('timeNow'); TUI.dur = $('timeDur'); TUI.scrub = $('scrub'); }\n  const nowTxt = J.fmtTime(S.t);\n  if (nowTxt !== TUI.nowTxt) { TUI.now.textContent = nowTxt; TUI.nowTxt = nowTxt; }\n  const durTxt = J.fmtTime(S.plan.duration);\n  if (durTxt !== TUI.durTxt) { TUI.dur.textContent = durTxt; TUI.durTxt = durTxt; }\n  if (!S.scrubbing) {\n    const v = Math.round(S.t / Math.max(0.001, S.plan.duration) * 10000);\n    if (v !== TUI.scrubV) { TUI.scrub.value = String(v); TUI.scrubV = v; }\n  }\n}"
  },
  {
    "desc": "⑧ 性能：drawTimeline 接收预量尺寸 + --mono 字体串缓存",
    "find": "function drawTimeline() {\n  const c = $('timeline'), dpr = Math.min(2, window.devicePixelRatio || 1);\n  const w = Math.max(10, Math.round(c.clientWidth * dpr)), h = Math.max(10, Math.round(c.clientHeight * dpr));\n  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }",
    "replace": "/* --mono 字体串缓存：getComputedStyle 会强制样式重算，\n   原先它在「每个镜头」的绘制分支里逐次调用（每帧 N 次）—— 时间轴卡顿的第二大来源。\n   这里只取一次（CSS 变量是静态的）。 */\nlet TL_MONO = '';\nfunction tlMonoFont(px) {\n  if (!TL_MONO) TL_MONO = (getComputedStyle(document.body).getPropertyValue('--mono') || '').trim() || 'monospace';\n  return `${px}px ${TL_MONO}`;\n}\nfunction drawTimeline(tl) {\n  // tl 由 draw() 预先量好（避免在 DOM 写入之后回读布局）；独立调用时自行测量\n  const m = tl || measureTimeline();\n  const x = m.x, w = m.w, h = m.h, dpr = m.dpr;"
  },
  {
    "desc": "⑧ 性能：drawTimeline 不再重复取上下文",
    "find": "  const x = c.getContext('2d'), X = t => (t - off) / vd * w, T = px => off + px / w * vd;",
    "replace": "  const X = t => (t - off) / vd * w, T = px => off + px / w * vd;"
  },
  {
    "desc": "⑧ 性能：镜头标签字体走缓存（不再每镜头 getComputedStyle）",
    "find": "      x.fillStyle = 'rgba(236,231,225,0.85)'; x.font = `${10 * dpr}px ${getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace'}`;",
    "replace": "      x.fillStyle = 'rgba(236,231,225,0.85)'; x.font = tlMonoFont(10 * dpr);"
  },
  {
    "desc": "⑧ 性能：行号字体走缓存",
    "find": "  x.font = `${10 * dpr}px monospace`;",
    "replace": "  x.font = tlMonoFont(10 * dpr);"
  },
  {
    "desc": "⑨ 陈旧预览：previewCacheKey 改为「项目签名 + 组 + 手法」（签名带 50ms 时间窗缓存）",
    "find": "function previewCacheKey(g, k) {\n  const p = S.project;\n  return [p.style, p.aspect, g, k, p.colors && p.colors.enabled ? JSON.stringify(p.colors) : '', JSON.stringify(p.fonts || {})].join('|');\n}",
    "replace": "/* 项目签名：plan 真正依赖的**全部**输入。\n   ★ 不能只写 colors.enabled ? JSON.stringify(colors) : ''：J.resolveStyle 里\n   colors.accent / ghostA / ghostB 在 accentOn 为真时**无条件生效**（与 enabled 无关），\n   而 randomPalette() 正是写入 {accent,ghostA,ghostB,accentOn:true} 且**不设 enabled**\n   → 旧 key 会漏掉「随机配色」这条最常见的路径（改完配色缩略图不更新）。\n   keyBg（经 keyMode→keyStyle 改配色）与 res / fx（previewPlan 正文直接读）同理必须进 key。\n   ★ 性能：本函数每卡每帧调用（21 卡 × 14fps ≈ 300 次/秒），绝不能每次 JSON.stringify；\n   50ms 时间窗把 stringify 压到 ≤20 次/秒（稳态签名不变 → 全部命中缓存）。 */\nconst SIG_TTL_MS = 50;\nlet sigCache = { sig: '', at: 0 };\nfunction projectSig() {\n  const p = S.project;\n  if (!p) return '';\n  const now = performance.now();\n  if (sigCache.sig && now - sigCache.at < SIG_TTL_MS) return sigCache.sig;\n  const lang = document.documentElement ? document.documentElement.lang : '';\n  const sig = [\n    p.style, p.aspect, p.res, p.keyBg,\n    JSON.stringify(p.colors || {}),\n    JSON.stringify(p.fx || {}),\n    JSON.stringify(p.fonts || {}),\n    lang,\n  ].join('|');\n  sigCache = { sig, at: now };\n  return sig;\n}\nfunction previewCacheKey(g, k) {\n  const s = projectSig();\n  return s ? s + '|' + g + '|' + k : '';\n}"
  },
  {
    "desc": "⑨ 陈旧预览：resetPreviewWatch 一并重置 sigCache",
    "find": "function resetPreviewWatch() {\n  previewLive.clear();\n  if (previewObs) { previewObs.disconnect(); previewObs = null; }\n}",
    "replace": "function resetPreviewWatch() {\n  previewLive.clear();\n  sigCache = { sig: '', at: 0 };\n  if (previewObs) { previewObs.disconnect(); previewObs = null; }\n}"
  },
  {
    "desc": "⑩ 音画同步：音频时钟等 resume 完成后再排程 + 扣输出延迟",
    "find": "  play(buffer, offset, rate = 1) {\n    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();\n    if (this.ctx.state === 'suspended') this.ctx.resume();\n    this.stop();\n    if (!this.gain) { this.gain = this.ctx.createGain(); this.gain.connect(this.ctx.destination); this.applyVol(); }\n    const s = this.ctx.createBufferSource(); s.buffer = buffer; s.connect(this.gain);\n    const off = Math.max(0, offset);\n    this.rate = rate > 0 ? rate : 1; s.playbackRate.value = this.rate;\n    // the video can be longer than the song: past its end only the clock runs\n    if (off < buffer.duration - 0.005) { s.start(0, off); this.src = s; }\n    this.startAt = this.ctx.currentTime; this.base = off;\n  },\n  stop() { if (this.src) { try { this.src.stop(); } catch (e) {} try { this.src.disconnect(); } catch (e) {} this.src = null; } },\n  time() { return this.ctx ? this.base + (this.ctx.currentTime - this.startAt) * this.rate : 0; },",
    "replace": "  scheduled: false, armed: false, latency: 0,\n  readLatency(ctx) {\n    const out = typeof ctx.outputLatency === 'number' && isFinite(ctx.outputLatency) ? ctx.outputLatency : 0;\n    const base = typeof ctx.baseLatency === 'number' && isFinite(ctx.baseLatency) ? ctx.baseLatency : 0;\n    return Math.max(0, Math.min(0.5, out > 0 ? out : base));\n  },\n  play(buffer, offset, rate = 1) {\n    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();\n    const ctx = this.ctx;\n    const begin = () => {\n      const off = Math.max(0, offset);\n      this.base = off; this.stop();\n      if (!this.gain) { this.gain = ctx.createGain(); this.gain.connect(ctx.destination); this.applyVol(); }\n      const s = ctx.createBufferSource(); s.buffer = buffer; s.connect(this.gain);\n      this.rate = rate > 0 ? rate : 1; s.playbackRate.value = this.rate;\n      const at = ctx.currentTime + 0.05;\n      if (off < buffer.duration - 0.005) { s.start(at, off); this.src = s; }\n      this.startAt = at; this.scheduled = true; this.armed = true; this.latency = this.readLatency(ctx);\n    };\n    this.base = Math.max(0, offset); this.armed = false;\n    if (ctx.state === 'running') { begin(); return; }\n    const p = ctx.resume();\n    if (p && typeof p.then === 'function') p.then(begin, begin); else begin();\n  },\n  stop() { this.armed = false; if (this.src) { try { this.src.stop(); } catch (e) {} try { this.src.disconnect(); } catch (e) {} this.src = null; } },\n  time() {\n    if (!this.ctx || !this.armed) return this.base;\n    const now = this.ctx.currentTime;\n    if (this.scheduled && now < this.startAt) return this.base;\n    this.scheduled = false;\n    return this.base + (now - this.startAt) * this.rate - this.latency;\n  },"
  },
  {
    "desc": "⑩ 音画同步：歌词偏移输入框接线（timing.lyricOffset）",
    "find": "  $('offset').addEventListener('change', e => { S.project.timing.offset = Math.max(0, parseFloat(e.target.value) || 0); replan(); });",
    "replace": "  $('offset').addEventListener('change', e => { S.project.timing.offset = Math.max(0, parseFloat(e.target.value) || 0); replan(); });\n  {\n    const lo = $('lyricOffset');\n    if (lo) {\n      lo.addEventListener('change', e => {\n        const v = parseFloat(e.target.value);\n        S.project.timing.lyricOffset = isFinite(v) ? J.clamp(v, -10, 10) : 0;\n        replan();\n      });\n    }\n  }"
  }
];


PATCHES.push({
  desc: '⑪ 桥接共享 AP：暴露给时间轴混音器复用 AudioContext',
  find: "function initVolume() {",
  replace: "window.AP = AP;\nfunction initVolume() {"
});

PATCHES.push({
  desc: '⑫ 旧版行列表：镜头开始/持续双输入 + 可视化调时（写入片段 lockedItems.cutTime 主数据）',
  find: ["    const cutsEl = q('.cuts');",
    "    S.plan.cuts.filter(c => c.line === i && J.LAYOUTS[c.layout] && !J.LAYOUTS[c.layout].special).forEach((c, k) => {",
    "      const forced = o.cutLayouts && o.cutLayouts[k];",
    "      const sel = document.createElement('select');",
    "      sel.className = 'cut-lay pro-only' + (forced ? ' is-forced' : '');",
    "      lazyLay(sel, forced || c.layout);",
    "      sel.title = `${c.text}｜${J.ENTER[c.enter].name} → ${J.EXIT[c.exit].name}`;",
    "      sel.setAttribute('aria-label', `第 ${i + 1} 行第 ${k + 1} 个镜头的布局`);",
    "      sel.style.borderColor = `hsla(${layoutHue(c.layout)},70%,58%,0.7)`;",
    "      sel.addEventListener('pointerdown', () => seek(c.start + Math.min(c.dur * 0.5, c.inDur + 0.05)));",
    "      sel.addEventListener('change', e => { setCutLayout(i, k, e.target.value); replan(); seek(c.start + Math.min(c.dur * 0.5, c.inDur + 0.05)); });",
    "      sel.dataset.k = String(k);",
    "      // 镜头の開始時刻 (詳細モード): the first cut starts with the line; the others can be typed (empty = automatic)",
    "      if (k > 0) {",
    "        const tIn = document.createElement('input');",
    "        const own = o.cutTime && o.cutTime[k] != null;",
    "        tIn.type = 'number'; tIn.step = '0.01'; tIn.min = '0'; tIn.className = 'cut-time pro-only mono' + (own ? ' is-forced' : '');",
    "        tIn.value = c.start.toFixed(2); tIn.title = own ? '此镜头的开始时间（手动）。清空即恢复自动' : '此镜头的开始时间（自动）。输入数值即可固定';",
    "        tIn.setAttribute('aria-label', `第 ${i + 1} 行 镜头 ${k + 1} 的开始时间`);",
    "        tIn.addEventListener('change', e => {",
    "          const v = parseFloat(e.target.value);",
    "          pushEdit();",
    "          const ct = Object.assign({}, (S.project.overrides[i] || {}).cutTime || {});",
    "          if (isFinite(v) && e.target.value !== '') ct[k] = +Math.max(0, v - ln.start).toFixed(3); else delete ct[k];",
    "          setOv(i, { cutTime: Object.keys(ct).length ? ct : undefined }); replan(); seek(Math.max(0, (isFinite(v) ? v : c.start)) + 0.001);",
    "        });",
    "        const pair = document.createElement('div'); pair.className = 'cut-pair';",
    "        pair.append(tIn, sel); cutsEl.appendChild(pair);",
    "      } else cutsEl.appendChild(sel);",
    "    });"].join('\n'),
  replace: ["    const cutsEl = q('.cuts');",
    "    const lineCuts = S.plan.cuts.filter(c => c.line === i && J.LAYOUTS[c.layout] && !J.LAYOUTS[c.layout].special);",
    "    const lineDurSpan = Math.max(0.3, ln.end - ln.start);",
    "    // 片段上已保存的手动切点（时间轴/可视化编辑器主数据源）优先用于显示，旧 project.overrides 兜底",
    "    const myClip = lineClipForIndex(i);",
    "    const clipCt = (myClip && myClip.lockedItems && myClip.lockedItems.cutTime) || null;",
    "    const effCt = Object.assign({}, o.cutTime || {}, clipCt || {});",
    "    // 同步把 effCt 写回 project.overrides 供引擎/渲染一致",
    "    lineCuts.forEach((c, k) => {",
    "      const forced = o.cutLayouts && o.cutLayouts[k];",
    "      const sel = document.createElement('select');",
    "      sel.className = 'cut-lay pro-only' + (forced ? ' is-forced' : '');",
    "      lazyLay(sel, forced || c.layout);",
    "      sel.title = `镜头 #${k + 1}：${c.text}｜${J.ENTER[c.enter].name} → ${J.EXIT[c.exit].name}`;",
    "      sel.setAttribute('aria-label', `第 ${i + 1} 行第 ${k + 1} 个镜头的布局`);",
    "      sel.style.borderColor = `hsla(${layoutHue(c.layout)},70%,58%,0.7)`;",
    "      sel.addEventListener('change', e => { setCutLayout(i, k, e.target.value); replan(); });",
    "      sel.dataset.k = String(k);",
    "      const relStart = Math.max(0, c.start - ln.start);",
    "      const cutDur = k + 1 < lineCuts.length ? (lineCuts[k + 1].start - c.start) : (ln.end - c.start);",
    "      const readBounds = () => {",
    "        const b = [0];",
    "        for (let idx = 1; idx < lineCuts.length; idx++) b.push(effCt[idx] != null && isFinite(+effCt[idx]) ? +effCt[idx] : (lineCuts[idx].start - ln.start));",
    "        b.push(lineDurSpan);",
    "        return b;",
    "      };",
    "      const writeBounds = (b) => {",
    "        b[0] = 0; b[b.length - 1] = lineDurSpan;",
    "        for (let j = 1; j < b.length - 1; j++) {",
    "          const lo = b[j - 1] + 0.22, hi = lineDurSpan - (b.length - 1 - j) * 0.22;",
    "          b[j] = +(Math.max(lo, Math.min(b[j], Math.max(lo, hi)))).toFixed(3);",
    "        }",
    "        const ct = {};",
    "        for (let j = 1; j < b.length - 1; j++) ct[j] = b[j];",
    "        const cleanCt = Object.keys(ct).length ? ct : undefined;",
    "        pushEdit(); setOv(i, { cutTime: cleanCt });",
    "        syncCutTimingToClip(i, cleanCt, null); replan();",
    "      };",
    "      const applyLineDurChange = (rawDur) => {",
    "        const nextStart = i + 1 < S.plan.lines.length ? S.plan.lines[i + 1].start : (ln.start + 120);",
    "        const targetDur = +Math.min(Math.max(0.4, nextStart - ln.start - 0.08), Math.max(0.4, rawDur)).toFixed(3);",
    "        pushEdit();",
    "        const cleanCt = Object.keys(effCt).length ? Object.assign({}, effCt) : undefined;",
    "        setOv(i, { cutTime: cleanCt });",
    "        syncCutTimingToClip(i, cleanCt, targetDur); replan();",
    "      };",
    "      const tIn = document.createElement('input');",
    "      const ownT = k > 0 && effCt[k] != null;",
    "      tIn.type = 'number'; tIn.step = '0.05'; tIn.min = '0'; tIn.className = 'cut-time pro-only mono' + (ownT ? ' is-forced' : '');",
    "      tIn.value = relStart.toFixed(2);",
    "      tIn.title = k > 0 ? `镜头 #${k + 1} 距本行开始的秒数（本行绝对起点 ${ln.start.toFixed(2)}s）` : '第 1 个镜头从本行起点播放';",
    "      tIn.disabled = k === 0; tIn.style.opacity = k === 0 ? '0.45' : '1';",
    "      if (k > 0) tIn.addEventListener('change', e => {",
    "        const v = parseFloat(e.target.value); if (!isFinite(v)) return;",
    "        const b = readBounds(); b[k] = Math.max(0.2, v); writeBounds(b);",
    "      });",
    "      const dIn = document.createElement('input');",
    "      const ownD = (k < lineCuts.length - 1 && effCt[k + 1] != null) || k === lineCuts.length - 1 && !!(myClip && Math.abs((myClip.sourceDuration || 0) - lineDurSpan) > 0.02);",
    "      dIn.type = 'number'; dIn.step = '0.05'; dIn.min = '0.2'; dIn.className = 'cut-dur pro-only mono' + (ownD ? ' is-forced' : '');",
    "      dIn.value = cutDur.toFixed(2);",
    "      dIn.title = `镜头 #${k + 1} 持续多少秒${k === lineCuts.length - 1 ? '（最后一个镜头，修改它会调整本句总时长）' : ''}`;",
    "      dIn.addEventListener('change', e => {",
    "        const v = parseFloat(e.target.value);",
    "        if (!isFinite(v) || e.target.value === '') { dIn.value = cutDur.toFixed(2); return; }",
    "        if (k >= lineCuts.length - 1) { applyLineDurChange(v); return; }",
    "        const b = readBounds(); b[k + 1] = b[k] + Math.max(0.2, v); writeBounds(b);",
    "      });",
    "      const pair = document.createElement('div'); pair.className = 'cut-pair';",
    "      pair.title = `镜头 #${k + 1}：左=距行首开始(s)，右=持续时长(s)`;",
    "      const tag = document.createElement('span'); tag.className = 'cut-pair-k'; tag.textContent = '#' + (k + 1);",
    "      pair.append(tag, tIn, dIn, sel); cutsEl.appendChild(pair);",
    "    });",
    "    if (lineCuts.length) {",
    "      const tb = document.createElement('button');",
    "      tb.type = 'button'; tb.className = 'icon ghost ct-visual pro-only'; tb.textContent = '⏱';",
    "      tb.title = '可视化调整本行各镜头的持续时长 / 切分';",
    "      tb.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openLineCutTiming(i); });",
    "      cutsEl.appendChild(tb);",
    "    }"].join('\n')
});
PATCHES.push({
  desc: '⑫b 旧版行列表辅助函数',
  find: '/* ---------------- 行から歌詞を直す ---------------- */',
  replace: ["window.__jzRenderLegacyLines = renderLines;",
    "function lineClipForIndex(i) {",
    "  const doc = S.timeline; if (!doc || !window.NT) return null;",
    "  const clips = (doc.clips || []).filter(c => c.kind === 'lyric').sort((a, b) => a.start - b.start);",
    "  const ln = S.plan && S.plan.lines && S.plan.lines[i];",
    "  if (!ln) return clips[i] || null;",
    "  return clips.find(c => ln.clipId && c.id === ln.clipId) || clips[i] || null;",
    "}",
    "function syncCutTimingToClip(i, cutTimeObj, totalDur) {",
    "  try {",
    "    const N = window.NT, A = window.JIZURA_APP; if (!N || !A || !A.state.timeline) return;",
    "    const clip = lineClipForIndex(i); if (!clip) return;",
    "    const li = Object.assign({}, clip.lockedItems || {});",
    "    if (cutTimeObj) li.cutTime = JSON.parse(JSON.stringify(cutTimeObj)); else delete li.cutTime;",
    "    let next = N.updateClip(A.state.timeline, clip.id, { lockedItems: li });",
    "    if (totalDur != null && isFinite(totalDur)) {",
    "      const td = +totalDur;",
    "      next = N.updateClip(next, clip.id, { end: +(clip.start + td).toFixed(3), sourceDuration: +td.toFixed(3) });",
    "      A.state.__ntSyncedProjectLyrics = S.project.lyrics;",
    "    }",
    "    A.state.timeline = next;",
    "  } catch (e) { console.warn('[line cutTime sync]', e); }",
    "}",
    "function openLineCutTiming(i) {",
    "  const clip = lineClipForIndex(i);",
    "  if (window.JIZURA_CUT_TIMING && clip) window.JIZURA_CUT_TIMING.open({ clipId: clip.id });",
    "  else toast('无法定位该行的时间轴片段');",
    "}",
    "window.JIZURA_LINE_TIMING = { open: openLineCutTiming, syncToClip: syncCutTimingToClip };",
    "",
    "/* ---------------- 行から歌詞を直す ---------------- */"].join('\n')
});

/* ------------------------------------------------------------------ 执行 */
/**
 * 纯内存应用全部 legacy UI 补丁，不写文件。
 * 匹配在 LF 归一文本上进行；若传入 rawText 为 CRLF，输出同样恢复为 CRLF，
 * 从而兼容 autocrlf=true 工作区与 CI Linux LF 工作区。
 */
export function patchLegacyUi(rawText, { quiet = true } = {}) {
  if (typeof rawText !== 'string') throw new TypeError('rawText must be a string');
  const useCrlf = rawText.includes('\r\n');
  let src = rawText.replace(/\r\n/g, '\n');
  const failures = [];
  const applied = [];

  PATCHES.forEach((p, i) => {
    const count = src.split(p.find).length - 1;
    if (count !== 1) {
      failures.push({ index: i + 1, desc: p.desc, count });
      return;
    }
    src = src.replace(p.find, () => p.replace);
    applied.push({ index: i + 1, desc: p.desc });
  });

  if (failures.length) {
    const lines = failures.map(f => `  ✗ [${f.index}] ${f.desc} —— 期望命中 1 处，实得 ${f.count} 处`);
    const err = new Error(`patch-legacy-ui 失败：${failures.length} 处补丁未命中（源码可能已变，请核对 raw）\n${lines.join('\n')}`);
    err.failures = failures;
    throw err;
  }

  // 健全性：补丁后不应再有 mobile 模式残留
  const leftovers = [
    [/S\.mode === 'mobile'/, "残留 S.mode === 'mobile'"],
    [/S\.mode !== 'mobile'/, "残留 S.mode !== 'mobile'"],
    [/\$\('modeMobile'\)/, "残留 $('modeMobile')"],
    [/--mbar/, '残留 --mbar'],
    [/res: 1080 \}\) : S\.project/, '残留 res=1080 裁剪'],
    [/^J\.ui = S;$/m, '残留 J.ui = S'],
    [/^J\.uiApi = \{/m, '残留 J.uiApi 覆盖']
  ];
  const bad = [];
  for (const [re, msg] of leftovers) if (re.test(src)) {
    const m = src.match(re);
    const at = m ? m.index : -1;
    bad.push(msg + (at >= 0 ? '  @' + at + ' :: ' + JSON.stringify(src.slice(Math.max(0, at - 40), at + 40)) : ''));
  }
  if (bad.length) {
    throw new Error(`patch-legacy-ui 健全性检查失败（${bad.length} 项）\n  ✗ ${bad.join('\n  ✗ ')}`);
  }

  if (!quiet) {
    for (const a of applied) console.log(`  ✓ [${a.index}] ${a.desc}`);
  }
  if (useCrlf) src = src.replace(/\n/g, '\r\n');
  return { text: src, count: PATCHES.length };
}

/** 仅返回补丁后字符串的纯函数别名，供 build-core / verify 复用。 */
export function applyLegacyPatches(rawText) {
  return patchLegacyUi(rawText, { quiet: true }).text;
}

export { PATCHES };

function main() {
  const quiet = process.argv.includes('--quiet');
  if (!existsSync(RAW)) {
    console.error(`✗ 缺少 ${RAW}——请先跑 npm run build:core`);
    process.exit(1);
  }
  try {
    const { text, count } = patchLegacyUi(readFileSync(RAW, 'utf8'), { quiet });
    writeFileSync(OUT, text, 'utf8');
    const nl = text.includes('\r\n') ? '\r\n' : '\n';
    console.log(`\n✓ 已写出 ${OUT}（${count} 处补丁，${text.split(nl).length} 行）`);
  } catch (err) {
    console.error('✗ ' + (err && err.message ? err.message : err));
    process.exit(1);
  }
}

import { fileURLToPath } from 'node:url';

// 仅在直接执行时运行（被 import 时不产生副作用）
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
