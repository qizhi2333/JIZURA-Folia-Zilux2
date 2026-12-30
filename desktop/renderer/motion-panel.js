/* ============================================================================
 * desktop/renderer/motion-panel.js — 可视化镜头动画面板（Motion Studio）
 * ----------------------------------------------------------------------------
 * 对标原项目「手法选择 / 镜头动画面板」：
 *   · 每张手法卡用原引擎 J.previewPlan + J.Renderer 实时绘制动画缩略图
 *   · 左侧实时预览当前歌词片段套用后的真实画面
 *   · 支持整段统一修改，或精确到第 #1 / #2 … 个镜头（cutTech[k]）
 *   · 9 大手法分组 + 关键词搜索 + 氛围 / 套装标签筛选
 *   · 主窗口时间轴与浮动时间轴窗口通用
 * 对外接口：window.NTMotionPanel.openLyric(clipId, opts) / openPreset(clipId) / close()
 * ========================================================================== */
(function (global) {
  'use strict';
  var doc = global.document;
  if (!doc) return;

  var GROUPS = [
    { key: 'layout', label: '布局排版', desc: '歌词在画面里的排列方式' },
    { key: 'enter',  label: '入场动画', desc: '文字出现时的动画' },
    { key: 'exit',   label: '退场动画', desc: '镜头切走时的退出方式' },
    { key: 'hold',   label: '停留动效', desc: '文字停住时的呼吸 / 漂浮' },
    { key: 'cam',    label: '镜头运镜', desc: '推拉摇移等摄像机运动' },
    { key: 'treat',  label: '文字特效', desc: '字体质感与变形处理' },
    { key: 'decor',  label: '装饰点缀', desc: '围绕文字的图形装饰' },
    { key: 'bg',     label: '背景图形', desc: '镜头底层的图形与背景' },
    { key: 'trans',  label: '镜头转场', desc: '两个镜头衔接时的转场' }
  ];
  var SET_LABEL = { typo: '文字排版', kinetic: '动态文字', wa: '和风', extra2: '追加分2', horror: '恐怖' };
  var state = {
    open: false, mode: 'lyric', tab: 'anim', clipId: null,
    group: 'layout', tag: '', query: '',
    targetK: -1,
    modal: null, raf: 0, lastFrame: 0,
    planCache: Object.create(null), cacheSig: '',
    stageCache: null, stageCacheKey: '',
    renderer: null
  };
  function J() { return global.J || null; }
  function NT() { return global.NT || null; }
  function app() { return global.JIZURA_APP || null; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function groupLabel(g) {
    for (var i = 0; i < GROUPS.length; i++) if (GROUPS[i].key === g) return GROUPS[i].label;
    return g;
  }
  function toast(msg) {
    try { var a = app(); if (a && a.view && a.view.onToast) { a.view.onToast(msg); return; } } catch (e) {}
    try { console.log('[motion-panel]', msg); } catch (e) {}
  }
  function getDoc() {
    var a = app(); if (!a || !a.state) return null;
    return a.state.timeline || (global.JZ_TIMELINE_API && global.JZ_TIMELINE_API.ensureDoc(a.state)) || null;
  }
  function getClip() {
    var d = getDoc(), N = NT();
    return (d && N && state.clipId) ? N.clip(d, state.clipId) : null;
  }
  function editDoc(fn) {
    var a = app(), d = getDoc(); if (!a || !d || !a.actions.ntSetDoc) return;
    var next = fn(d);
    if (next && next !== d) {
      a.actions.ntSetDoc(next, { autosave: true });
      state.stageCacheKey = '';
      try { if (global.NTUI && global.NTUI.renderAll) global.NTUI.renderAll(); } catch (e) {}
    }
  }
  function applyTech(group, key) {
    var N = NT();
    if (!N || !getClip()) return;
    editDoc(function (dd) {
      var cur = N.clip(dd, state.clipId); if (!cur) return dd;
      var li = Object.assign({}, cur.lockedItems || {});
      if (state.targetK < 0) {
        if (key) li[group] = key; else delete li[group];
      } else {
        var ct = Object.assign({}, li.cutTech || {});
        var entry = Object.assign({}, ct[state.targetK] || {});
        if (key) entry[group] = key; else delete entry[group];
        ct[state.targetK] = entry;
        li.cutTech = ct;
      }
      return N.updateClip(dd, cur.id, { lockedItems: li });
    });
    renderModalBody();
    var j = J(), reg = j && j.registry(group), nm = key ? ((reg && reg[key] && reg[key].name) || key) : '自动';
    toast('已应用' + groupLabel(group) + '：' + nm);
  }
  function clearGroup(group) { applyTech(group, null); }
  function setCutsCount(n) {
    editDoc(function (dd) {
      var c = NT().clip(dd, state.clipId); if (!c) return dd;
      var li = Object.assign({}, c.lockedItems || {});
      if (n > 0) li.cuts = n; else delete li.cuts;
      return NT().updateClip(dd, c.id, { lockedItems: li });
    });
    renderModalBody();
  }
  function rerollCurrent() {
    var N = NT(); if (!N || !getDoc()) return;
    var r = N.rerollClips(getDoc(), { ids: [state.clipId] });
    if (r.doc) { editDoc(function () { return r.doc; }); toast('已重抽该段外观种子'); }
  }
  function resetSegmentAuto() {
    editDoc(function (dd) {
      var c = NT().clip(dd, state.clipId); if (!c) return dd;
      return NT().updateClip(dd, c.id, { lockedItems: {} });
    });
    toast('已恢复该段自动镜头编排');
    renderModalBody();
  }

  /* ---------------- 预览 Plan 缓存与缩略图循环 ---------------- */
  function projSignature() {
    var a = app(), p = a && a.state && a.state.project;
    if (!p) return 'none';
    return [p.style, p.mood, p.seed, p.aspect, JSON.stringify(p.colors || {}), JSON.stringify(p.fx || {}), JSON.stringify(p.fonts || {}), p.zilux2Mode].join('|');
  }
  function previewPlanFor(group, key) {
    var j = J(); if (!j || !j.previewPlan) return null;
    var sig = projSignature();
    if (state.cacheSig !== sig) { state.cacheSig = sig; state.planCache = Object.create(null); }
    var ck = group + ':' + key;
    if (state.planCache[ck]) return state.planCache[ck];
    try {
      var pl = j.previewPlan(app().state.project, group, key);
      var ks = Object.keys(state.planCache);
      if (ks.length > 420) delete state.planCache[ks[0]];
      state.planCache[ck] = pl;
      return pl;
    } catch (e) { return null; }
  }
  function previewTimeOf(plan, group, nowMs) {
    if (!plan || !plan.cuts || !plan.cuts.length) return 0;
    var c = plan.cuts[plan.cuts.length - 1], u = nowMs / 1000;
    if (group === 'enter') return c.start + ((u % 1.45) / 1.45) * Math.max(0.3, c.inDur || 0.5);
    if (group === 'exit') { var od = Math.max(0.3, c.outDur || 0.5); return c.end - od + ((u % 1.45) / 1.45) * od; }
    if (group === 'trans') return c.start + ((u % 1.6) / 1.6) * (c.transDur || 0.35);
    var span = Math.max(1.5, (c.dur || 2.4) * 0.96);
    return c.start + ((u % span) / span) * span;
  }
  function getRenderer() {
    var j = J(); if (!j || !j.Renderer) return null;
    if (!state.renderer) state.renderer = new j.Renderer();
    return state.renderer;
  }
  function buildOverridesForPreview(c) {
    var li = c.lockedItems || {}, ov = {}, flat = {};
    ['layout', 'enter', 'exit', 'hold', 'cam', 'bg', 'treat'].forEach(function (k) { if (li[k]) flat[k] = li[k]; });
    if (li.cuts) flat.cuts = li.cuts;
    if (li.cutTech) flat.cutTech = li.cutTech;
    if (Object.keys(flat).length) ov['0'] = flat;
    return ov;
  }
  function stagePlan() {
    var j = J(), a = app(), c = getClip();
    if (!j || !a || !c) return null;
    var p = a.state.project || {}, dur = Math.max(1.0, c.end - c.start);
    var ck = [c.id, c.seed, c.text, c.start, c.end, JSON.stringify(c.lockedItems || {}), p.style, p.mode, p.zilux2Mode, p.foliaMode, JSON.stringify(p.overrides ? p.overrides[0] : null)].join('|');
    if (state.stageCache && state.stageCacheKey === ck) return state.stageCache;
    var lyricText = String(c.text || '').trim() || '歌词预览';
    var tmp = Object.assign({}, p, {
      title: '', artist: '', lyrics: '[00:00.05]' + lyricText,
      seed: (c.seed >>> 0) || 1,
      overrides: buildOverridesForPreview(c),
      timing: Object.assign({}, p.timing || {}, { lineTimes: { 0: 0.05 }, lineDurations: { 0: Math.max(0.4, dur - 0.08) }, interludes: [], offset: 0, snap: false, bpm: 0, tail: 0.3 })
    });
    try {
      var pl = j.plan(tmp, null);
      if (j.FOLIA && j.FOLIA.attach) { try { j.FOLIA.attach(pl, tmp); } catch (e) {} }
      if (j.ZILUX2 && j.ZILUX2.attach) { try { j.ZILUX2.attach(pl, tmp); } catch (e) {} }
      state.stageCache = pl; state.stageCacheKey = ck;
      return pl;
    } catch (e) { return null; }
  }
  function drawStagePreview(nowMs) {
    var cv = state.modal && state.modal.querySelector('#ntMpStage');
    if (!cv) return;
    var ctx = cv.getContext('2d'), R = getRenderer(), j = J();
    if (state.mode === 'preset') { drawPresetStage(ctx, R, nowMs); return; }
    var pl = stagePlan();
    if (!pl || !R) { ctx.fillStyle = '#111318'; ctx.fillRect(0, 0, cv.width, cv.height); return; }
    var loopDur = Math.min(Math.max(1.5, pl.duration || 2.2), 2.2), lt = (nowMs / 1000) % loopDur;
    try {
      if (pl.zilux2 && j.ZILUX2) j.ZILUX2.render(R, ctx, pl, lt, { scale: cv.width / pl.W, fast: true });
      else if (pl.folia && j.FOLIA) j.FOLIA.render(R, ctx, pl, lt, { scale: cv.width / pl.W, fast: true });
      else R.frame(ctx, pl, lt, { scale: cv.width / pl.W, fast: true, noHud: true });
    } catch (e) {}
  }
  function tickLoop(now) {
    if (!state.open || !state.modal) { state.raf = 0; return; }
    state.raf = global.requestAnimationFrame(tickLoop);
    if (now - state.lastFrame < 75) return;
    state.lastFrame = now;
    var R = getRenderer(); if (!R) return;
    state.modal.querySelectorAll('canvas[data-mg][data-mk]').forEach(function (cv) {
      if (!cv.isConnected) return;
      var r = cv.getBoundingClientRect(), mh = global.innerHeight || 800;
      if (r.bottom < 60 || r.top > mh + 20 || r.width < 4) return;
      var g = cv.getAttribute('data-mg'), k = cv.getAttribute('data-mk');
      var pl = previewPlanFor(g, k), ctx = cv.getContext('2d');
      if (!pl) { ctx.fillStyle = '#181a22'; ctx.fillRect(0, 0, cv.width, cv.height); return; }
      try { R.frame(ctx, pl, previewTimeOf(pl, g, now), { scale: cv.width / pl.W, fast: true, noHud: true }); } catch (e) {}
    });
    drawStagePreview(now);
  }

  function ensureStyles() {
    if (doc.getElementById('ntMpStyles')) return;
    var st = doc.createElement('style');
    st.id = 'ntMpStyles';
    st.textContent = [
      '#ntMotionMask { position: fixed; inset: 0; z-index: 12000; background: rgba(8,9,14,.62); backdrop-filter: blur(3px); display: flex; align-items: center; justify-content: center; padding: 20px; box-sizing: border-box; }',
      '#ntMotionPanel { width: min(1140px, 96vw); height: min(740px, 90vh); background: var(--jz-s1, #1b1d24); color: var(--jz-tx, #ece9e2); border: 1px solid var(--jz-line2, rgba(255,255,255,.16)); border-radius: 16px; box-shadow: 0 28px 80px rgba(0,0,0,.65); display: flex; flex-direction: column; overflow: hidden; font: 13px/1.45 system-ui, "Microsoft YaHei", sans-serif; }',
      '.ntmp-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--jz-line, rgba(255,255,255,.1)); background: var(--jz-s2, #23252e); flex: 0 0 auto; flex-wrap: wrap; }',
      '.ntmp-title { font-weight: 700; font-size: 15px; display: flex; align-items: center; gap: 8px; min-width: 0; }',
      '.ntmp-title .mp-sub { font-weight: 400; font-size: 12px; color: var(--jz-tx3, #9aa0ae); max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.ntmp-spacer { flex: 1; }',
      '.ntmp-btn { border: 1px solid var(--jz-line2, rgba(255,255,255,.16)); background: var(--jz-s3, rgba(255,255,255,.05)); color: inherit; border-radius: 8px; padding: 6px 11px; font-size: 12px; cursor: pointer; }',
      '.ntmp-btn:hover { border-color: var(--jz-ac, #8b7bf0); }',
      '.ntmp-btn.primary { background: var(--jz-ac, #8b7bf0); color: #fff; border-color: transparent; font-weight: 600; }',
      '.ntmp-body { flex: 1 1 auto; display: flex; min-height: 0; }',
      '.ntmp-left { flex: 0 0 286px; border-right: 1px solid var(--jz-line, rgba(255,255,255,.1)); padding: 12px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; background: var(--jz-s0, #15161b); box-sizing: border-box; }',
      '.ntmp-stage-wrap { position: relative; width: 100%; aspect-ratio: 16/9; border-radius: 10px; overflow: hidden; background: #000; border: 1px solid rgba(255,255,255,.14); }',
      '.ntmp-stage-wrap canvas { width: 100%; height: 100%; display: block; }',
      '.ntmp-stage-tag { position: absolute; left: 8px; bottom: 6px; font-size: 10px; background: rgba(0,0,0,.55); color: #ddd; padding: 1px 6px; border-radius: 4px; pointer-events: none; }',
      '.ntmp-sec-t { font-size: 12px; font-weight: 600; color: var(--jz-tx2, #cfcac2); margin: 2px 0 2px; }',
      '.ntmp-kchips { display: flex; flex-wrap: wrap; gap: 5px; }',
      '.ntmp-kchip { padding: 4px 9px; border-radius: 7px; border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.03); color: inherit; font-size: 11px; cursor: pointer; }',
      '.ntmp-kchip.on { border-color: var(--jz-ac, #8b7bf0); background: rgba(139,123,240,.28); color: #fff; font-weight: 600; }',
      '.ntmp-mini { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; font-size: 11px; color: var(--jz-tx3, #9aa0ae); }',
      '.ntmp-mini button { min-width: 28px; padding: 3px 6px; border-radius: 6px; border: 1px solid rgba(255,255,255,.14); background: transparent; color: inherit; cursor: pointer; font-size: 11px; }',
      '.ntmp-mini button.on { background: var(--jz-ac, #8b7bf0); color: #fff; border-color: transparent; }',
      '.ntmp-sum { font-size: 11.5px; line-height: 1.6; color: var(--jz-tx2, #ccc); background: rgba(255,255,255,.04); padding: 8px 10px; border-radius: 8px; word-break: break-word; }',
      '.ntmp-right { flex: 1 1 auto; display: flex; flex-direction: column; min-width: 0; min-height: 0; }',
      '.ntmp-groups { display: flex; gap: 4px; padding: 10px 14px 6px; overflow-x: auto; flex: 0 0 auto; scrollbar-width: thin; }',
      '.ntmp-gbtn { flex: 0 0 auto; border: none; border-radius: 8px; padding: 7px 13px; background: transparent; color: var(--jz-tx2, #bbb); cursor: pointer; font-size: 12.5px; font-weight: 600; }',
      '.ntmp-gbtn:hover { background: rgba(255,255,255,.07); }',
      '.ntmp-gbtn.on { background: var(--jz-ac, #8b7bf0); color: #fff; }',
      '.ntmp-filter { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 4px 14px 10px; border-bottom: 1px solid rgba(255,255,255,.07); flex: 0 0 auto; }',
      '.ntmp-search { flex: 1 1 180px; min-width: 140px; max-width: 300px; padding: 6px 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,.16); background: var(--jz-s0, #121318); color: inherit; font-size: 12px; outline: none; }',
      '.ntmp-tags { display: flex; flex-wrap: wrap; gap: 4px; flex: 1 1 260px; }',
      '.ntmp-tag { padding: 3px 8px; border-radius: 999px; font-size: 11px; border: 1px solid rgba(255,255,255,.13); background: transparent; color: var(--jz-tx2, #bbb); cursor: pointer; }',
      '.ntmp-tag.on { border-color: var(--jz-ac, #8b7bf0); color: #c5bcff; background: rgba(139,123,240,.16); }',
      '.ntmp-grid-wrap { flex: 1 1 auto; overflow-y: auto; padding: 12px 14px 18px; scrollbar-width: thin; }',
      '.ntmp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(156px, 1fr)); gap: 10px; }',
      '.ntmp-card { position: relative; display: flex; flex-direction: column; padding: 0; border: 1.5px solid var(--jz-line, rgba(255,255,255,.12)); border-radius: 10px; background: var(--jz-s2, #20222b); color: inherit; overflow: hidden; cursor: pointer; text-align: left; transition: transform .1s ease, border-color .12s ease; }',
      '.ntmp-card:hover { transform: translateY(-2px); border-color: var(--jz-ac, #8b7bf0); }',
      '.ntmp-card.on { border-color: var(--jz-ac, #8b7bf0); box-shadow: 0 0 0 2px rgba(139,123,240,.45); }',
      '.ntmp-card canvas { width: 100%; aspect-ratio: 16/9; display: block; background: #101116; }',
      '.ntmp-card .mp-name { padding: 6px 8px 2px; font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.ntmp-card .mp-badges { padding: 0 8px 7px; display: flex; gap: 4px; flex-wrap: wrap; min-height: 15px; }',
      '.ntmp-badge { font-size: 9px; padding: 0 4px; border-radius: 3px; background: rgba(255,255,255,.09); color: #bbb; line-height: 15px; }',
      '.ntmp-card .mp-check { position: absolute; right: 6px; top: 6px; width: 20px; height: 20px; border-radius: 50%; background: var(--jz-ac, #8b7bf0); color: #fff; font-size: 12px; display: none; align-items: center; justify-content: center; }',
      '.ntmp-card.on .mp-check { display: flex; }',
      '.ntmp-empty { padding: 28px; text-align: center; color: var(--jz-tx3, #888); font-size: 13px; }',
      '.ntmp-preset-tabs { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }',
      '.ntmp-pal-row { display: flex; flex-wrap: wrap; gap: 7px; }',
      '.ntmp-pal { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 8px; border-radius: 8px; border: 1px solid rgba(255,255,255,.14); background: transparent; color: inherit; cursor: pointer; font-size: 11px; min-width: 76px; }',
      '.ntmp-pal.on { border-color: var(--jz-ac, #8b7bf0); background: rgba(139,123,240,.16); }',
      '.ntmp-pal-dots { display: flex; gap: 3px; }',
      '.ntmp-pal-dots i { width: 13px; height: 13px; border-radius: 50%; display: block; }'
    ].join('\n');
    doc.head.appendChild(st);
  }
  function ensureModal() {
    ensureStyles();
    if (state.modal && state.modal.isConnected) return state.modal;
    var mask = doc.createElement('div');
    mask.id = 'ntMotionMask';
    mask.innerHTML = '<div id="ntMotionPanel" role="dialog" aria-modal="true" aria-label="镜头动画面板">' +
      '<div class="ntmp-head" id="ntMpHead"></div><div class="ntmp-body" id="ntMpBody"></div></div>';
    doc.body.appendChild(mask);
    mask.addEventListener('pointerdown', function (e) { if (e.target === mask) close(); });
    state.modal = mask;
    return mask;
  }

  function currentValueFor(group) {
    var c = getClip(); if (!c) return '';
    var li = c.lockedItems || {};
    if (state.targetK >= 0) return (li.cutTech && li.cutTech[state.targetK] && li.cutTech[state.targetK][group]) || '';
    return li[group] || '';
  }
  function matchTag(def, tag) {
    if (!tag) return true;
    if (tag.indexOf('mood:') === 0) return Array.isArray(def.tags) && def.tags.indexOf(tag.slice(5)) >= 0;
    var s = tag.indexOf('set:') === 0 ? tag.slice(4) : tag;
    if (s === 'wa') return !!def.wa;
    if (s === 'extra2') return !!(def.x2 || def.set === 'extra2');
    if (s === 'horror') return !!(def.horror || (def.tags && def.tags.indexOf('horror') >= 0));
    return def.set === s || def.pack === s;
  }
  function badgesHtml(def) {
    var out = [], j = J();
    if (def.wa) out.push('和风');
    var tags = Array.isArray(def.tags) ? def.tags : [];
    tags.slice(0, 3).forEach(function (t) { out.push((j && j.MOODS && j.MOODS[t] && j.MOODS[t].name) || t); });
    if (def.x2 || def.set === 'extra2') out.push('追2');
    return out.map(function (b) { return '<span class="mp-badge">' + esc(b) + '</span>'; }).join('');
  }

  function renderHead() {
    var c = getClip(), head = state.modal.querySelector('#ntMpHead');
    if (!head) return;
    var txt = c ? String(c.text || c.name || (c.preset && c.preset.id) || '(片段)') : '';
    var title = state.mode === 'preset' ? '预设片段编辑' : '🎬 镜头动画面板';
    head.innerHTML = '<div class="ntmp-title">' + title + ' <span class="mp-sub" title="' + esc(txt) + '">' + esc(txt.slice(0, 26)) + '</span></div>' +
      '<span class="ntmp-spacer"></span>' +
      '<button type="button" class="ntmp-btn" data-mp-act="reroll">🎲 重抽此段</button>' +
      (state.mode === 'preset' ? '' : '<button type="button" class="ntmp-btn" data-mp-act="reset">↩ 恢复自动编排</button><button type="button" class="ntmp-btn" data-mp-act="editLyric">✎ 改歌词文本</button>') +
      '<button type="button" class="ntmp-btn" data-mp-act="close" aria-label="关闭">✕</button>';
  }

  function renderTabBar(activeTab) {
    return '<div style="display:flex;gap:8px;padding:10px 14px 0;border-bottom:1px solid rgba(255,255,255,.08)">' +
      '<button type="button" data-mp-tab="anim" class="ntmp-btn ' + (activeTab === 'anim' ? 'on' : '') + '" style="border-radius:8px 8px 0 0;padding:8px 16px;font-weight:600;' + (activeTab === 'anim' ? 'background:#8b7bf0;color:#fff;border-color:transparent' : '') + '">🎬 动画效果</button>' +
      '<button type="button" data-mp-tab="time" class="ntmp-btn ' + (activeTab === 'time' ? 'on' : '') + '" style="border-radius:8px 8px 0 0;padding:8px 16px;font-weight:600;' + (activeTab === 'time' ? 'background:#8b7bf0;color:#fff;border-color:transparent' : '') + '">⏱ 更改时间（可视化持续时长）</button></div>';
  }
  function renderTimeBody(body) {
    if (!global.JIZURA_CUT_TIMING) { body.innerHTML = '<div style="padding:20px;color:#ccc">时间编辑器模块未加载</div>'; return; }
    body.innerHTML = '<div style="flex:1 1 auto;overflow-y:auto;background:#1b1e27"><div id="ntMpTimeHost"></div></div>';
    var host = body.querySelector('#ntMpTimeHost');
    global.JIZURA_CUT_TIMING.mountInline(host, { clipId: state.clipId, onClose: function () { state.tab = 'anim'; renderModalBody(); } });
  }
  function renderModalBody() {
    if (!state.modal || !state.open) return;
    renderHead();
    var body = state.modal.querySelector('#ntMpBody');
    if (!body) return;
    var c = getClip(); if (!c) { close(); return; }
    // wrap body into a flex-column container with tab switcher
    body.style.display = 'flex'; body.style.flexDirection = 'column'; body.style.padding = '0'; body.style.overflow = 'hidden';
    var innerId = 'ntMpInnerBody';
    var oldInner = body.querySelector('#' + innerId);
    body.innerHTML = renderTabBar(state.tab || 'anim') + '<div id="' + innerId + '" style="flex:1 1 auto;min-height:0;display:flex;overflow:hidden"></div>';
    body = body.querySelector('#' + innerId);
    if (state.tab === 'time') { renderTimeBody(body); return; }
    if (state.mode === 'preset') { renderPresetBody(body); return; }

    var curGroup = state.group, j = J(), li = c.lockedItems || {};
    var sumTargetLi = state.targetK >= 0 && li.cutTech ? Object.assign({}, li.cutTech[state.targetK] || {}) : li;
    var sumParts = [];
    ['layout', 'enter', 'exit', 'hold', 'cam', 'treat', 'bg'].forEach(function (k) {
      var v = sumTargetLi[k]; if (!v) return;
      var reg = j && j.registry(k), nm = (reg && reg[v] && reg[v].name) || v;
      sumParts.push(groupLabel(k) + '：' + nm);
    });
    if (sumTargetLi.decor && sumTargetLi.decor !== 'none') sumParts.push('装饰点缀：已指定');

    var groupBtns = GROUPS.map(function (g) {
      return '<button type="button" class="ntmp-gbtn' + (curGroup === g.key ? ' on' : '') + '" data-mp-group="' + g.key + '" title="' + esc(g.desc) + '">' + esc(g.label) + '</button>';
    }).join('');

    var tbl = (j && j.registry(curGroup)) || {}, order = (j && j.order(curGroup)) || Object.keys(tbl);
    var allKeys = order.filter(function (k) { return tbl[k] && !tbl[k].special; });
    var tagCandidates = [];
    ['typo', 'kinetic', 'wa', 'extra2', 'horror'].forEach(function (s) {
      var id = 'set:' + s;
      if (allKeys.some(function (k) { return matchTag(tbl[k], id); })) tagCandidates.push([id, SET_LABEL[s] || s]);
    });
    if (j && j.MOODS) Object.keys(j.MOODS).forEach(function (m) {
      if (m === 'chaos') return;
      var id = 'mood:' + m;
      if (allKeys.some(function (k) { return matchTag(tbl[k], id); })) tagCandidates.push([id, j.MOODS[m].name]);
    });

    var q = state.query.trim().toLowerCase();
    var items = allKeys.filter(function (k) {
      var def = tbl[k];
      if (!matchTag(def, state.tag)) return false;
      if (!q) return true;
      var hay = [def.name || '', k, (def.tags || []).map(function (t) { return j.MOODS && j.MOODS[t] ? j.MOODS[t].name : t; }).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    var onKey = currentValueFor(curGroup);
    var aspect = (j && j.designSize ? j.designSize((app().state.project || {}).aspect || '16:9') : [16, 9]);
    var th = 90, tw = Math.max(100, Math.round(th * aspect[0] / aspect[1]));
    var cardsHtml = items.map(function (k) {
      var def = tbl[k], isOn = onKey === k;
      return '<button type="button" class="ntmp-card' + (isOn ? ' on' : '') + '" data-mp-pick="' + esc(k) + '" title="' + esc(def.name || k) + '">' +
        '<canvas width="' + tw + '" height="' + th + '" data-mg="' + curGroup + '" data-mk="' + esc(k) + '"></canvas>' +
        '<span class="mp-name">' + esc(def.name || k) + '</span><span class="mp-badges">' + badgesHtml(def) + '</span><span class="mp-check">✓</span></button>';
    }).join('');
    var noneCard = (curGroup === 'decor' || curGroup === 'bg' || curGroup === 'treat')
      ? '<button type="button" class="ntmp-card' + (onKey === 'none' ? ' on' : '') + '" data-mp-pick="none"><div style="aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;font-size:16px;color:#888;background:#14151c">无 / 关闭</div><span class="mp-name">不叠加' + groupLabel(curGroup) + '</span><span class="mp-badges"></span></button>' : '';
    var tagHtml = tagCandidates.map(function (t) {
      return '<button type="button" class="ntmp-tag' + (state.tag === t[0] ? ' on' : '') + '" data-mp-tag="' + esc(t[0]) + '">' + esc(t[1]) + '</button>';
    }).join('');
    var cutsCount = 1;
    try { cutsCount = (stagePlan() || { cuts: [] }).cuts.filter(function (x) { return j.LAYOUTS[x.layout] && !j.LAYOUTS[x.layout].special; }).length || 1; } catch (e) {}
    var kChips = '<button type="button" class="ntmp-kchip' + (state.targetK < 0 ? ' on' : '') + '" data-mp-k="-1">整段统一</button>';
    for (var kk = 0; kk < Math.max(cutsCount, state.targetK + 1); kk++) {
      kChips += '<button type="button" class="ntmp-kchip' + (state.targetK === kk ? ' on' : '') + '" data-mp-k="' + kk + '">镜头 #' + (kk + 1) + '</button>';
    }

    body.innerHTML =
      '<div class="ntmp-left">' +
        '<div class="ntmp-stage-wrap"><canvas id="ntMpStage" width="480" height="270"></canvas><span class="ntmp-stage-tag">本段实时预览（循环播放）</span></div>' +
        '<div class="ntmp-sec-t">修改范围</div><div class="ntmp-kchips">' + kChips + '</div>' +
        '<div class="ntmp-mini">镜头数量：<button type="button" data-mp-cuts="0" class="' + (!li.cuts ? 'on' : '') + '">自动</button>' +
          [1, 2, 3, 4].map(function (n) { return '<button type="button" data-mp-cuts="' + n + '" class="' + (li.cuts === n ? 'on' : '') + '">' + n + '</button>'; }).join('') + '</div>' +
        '<div class="ntmp-sec-t">当前已指定手法</div><div class="ntmp-sum">' + (sumParts.length ? sumParts.map(esc).join('<br>') : '全部自动（随整体风格与种子编排）') + '</div>' +
        '<button type="button" class="ntmp-btn" data-mp-act="clearGroup">清除本组指定（恢复自动）</button>' +
        '<div style="font-size:11px;color:#8d93a1;line-height:1.55;margin-top:auto">提示：点击右侧动态卡片立即应用到本段歌词；想只改某一个镜头可选「镜头 #1 / #2」。歌词文本与时间保持不变。</div>' +
      '</div>' +
      '<div class="ntmp-right">' +
        '<div class="ntmp-groups">' + groupBtns + '</div>' +
        '<div class="ntmp-filter"><input type="search" class="ntmp-search" id="ntMpSearch" placeholder="搜索手法名称（如：打字、弹、翻、放大…）" value="' + esc(state.query) + '">' +
          '<span style="font-size:11px;color:#8d93a1">' + items.length + '/' + allKeys.length + ' 项</span></div>' +
        (tagHtml ? '<div class="ntmp-filter" style="padding-top:6px;padding-bottom:6px"><div class="ntmp-tags">' + tagHtml + '</div></div>' : '') +
        '<div class="ntmp-grid-wrap" id="ntMpGridWrap"><div class="ntmp-grid">' + cardsHtml + noneCard + '</div>' + (!cardsHtml && !noneCard ? '<div class="ntmp-empty">没有匹配的手法，换个关键词试试</div>' : '') + '</div>' +
      '</div>';
    var search = doc.getElementById('ntMpSearch');
    if (search) {
      search.addEventListener('input', function () {
        var pos = search.selectionStart;
        state.query = search.value; renderModalBody();
        var s2 = doc.getElementById('ntMpSearch');
        if (s2) { s2.focus(); try { s2.setSelectionRange(pos, pos); } catch (e) {} }
      });
    }
  }

  function renderPresetBody(body) {
    var c = getClip(); if (!c) return;
    var j = J(), P = global.NTPresets, pr = c.preset || {}, eng = pr.engine || 'native';
    var list = [];
    if (eng === 'folia' && P) list = P.foliaModes();
    else if (eng === 'zilux2' && P && P.zilux2Modes) list = P.zilux2Modes();
    else if (eng === 'theme' && P) list = P.themes();
    else if (P) list = P.nativeStyles();
    var cards = list.map(function (item) {
      return '<button type="button" class="ntmp-card' + (pr.id === item.id ? ' on' : '') + '" data-mp-preset="' + esc(item.id) + '">' +
        '<canvas width="256" height="144" data-peng="' + esc(eng) + '" data-pid="' + esc(item.id) + '"></canvas>' +
        '<span class="mp-name">' + esc(item.name) + '</span><span class="mp-badges"><span class="mp-badge">' + esc(eng.toUpperCase()) + '</span></span><span class="mp-check">✓</span></button>';
    }).join('');
    var pals = global.NTPresets && global.NTPresets.foliaPalettes ? global.NTPresets.foliaPalettes() : [];
    if (eng === 'zilux2' && P && P.zilux2Palettes) pals = P.zilux2Palettes();
    var palHtml = pals.map(function (p) {
      var jp = {};
      if (j) {
        if (eng === 'zilux2' && j.ZILUX2) jp = j.ZILUX2.resolvePalette(p.id) || {};
        else if (j.FOLIA) jp = j.FOLIA.PALETTES[p.id] || {};
      }
      return '<button type="button" class="ntmp-pal' + (pr.palette === p.id ? ' on' : '') + '" data-mp-pal="' + esc(p.id) + '">' +
        '<span class="ntmp-pal-dots"><i style="background:' + (jp.bg || '#111') + '"></i><i style="background:' + (jp.accent || '#e6c184') + '"></i><i style="background:' + (jp.accent2 || jp.fg || '#fff') + '"></i></span><span>' + esc(p.name) + '</span></button>';
    }).join('');
    body.innerHTML = '<div class="ntmp-left">' +
      '<div class="ntmp-stage-wrap"><canvas id="ntMpStage" width="480" height="270"></canvas><span class="ntmp-stage-tag">预设效果预览</span></div>' +
      '<div class="ntmp-sum">引擎：' + esc(eng) + '<br>预设：' + esc(pr.id || '默认') + '<br>调色板：' + esc(pr.palette || '默认') + '</div>' +
      '<button type="button" class="ntmp-btn" data-mp-act="close">完成</button></div>' +
      '<div class="ntmp-right"><div class="ntmp-preset-tabs" style="padding:10px 14px 0">' +
      [['native', '原生风格'], ['theme', '主题'], ['folia', 'Folia 模式'], ['zilux2', 'Zilux2 动画']].map(function (e2) {
        return '<button type="button" class="ntmp-btn' + (eng === e2[0] ? ' primary' : '') + '" data-mp-eng="' + e2[0] + '">' + e2[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="ntmp-grid-wrap" style="border-top:1px solid rgba(255,255,255,.07);margin-top:8px">' +
      '<div class="ntmp-grid">' + cards + '</div>' +
      '<div class="ntmp-sec-t" style="margin-top:18px">配色 / 调色板</div><div class="ntmp-pal-row">' + palHtml + '</div>' +
      '</div></div>';
    drawPresetThumbsOnce();
  }
  function drawPresetStage(ctx, R, nowMs) {
    var c = getClip(), a = app(), j = J(); if (!c || !a || !j) return;
    var pr = c.preset || {}, eng = pr.engine || 'native', p = a.state.project, pl = null;
    try {
      if (eng === 'folia' || (eng === 'native' && p.mode === 'folia')) {
        var fpr = Object.assign({}, p, { mode: 'folia', foliaMode: pr.id || p.foliaMode || 'sonnet', foliaPalette: pr.palette || p.foliaPalette || 'nocturne' });
        pl = j.plan(fpr, null); j.FOLIA.attach(pl, fpr); R.frame(ctx, pl, (nowMs / 1000) % 3 + 0.5, { scale: ctx.canvas.width / pl.W, fast: true });
      } else if (eng === 'zilux2' && j.ZILUX2) {
        var zpr = Object.assign({}, p, { mode: 'zilux2', zilux2Mode: pr.id || 'wenflash', zilux2Palette: pr.palette || p.zilux2Palette || 'nocturne', lyrics: '[00:00.05]' + (c.name || '预设动画预览'), timing: Object.assign({}, p.timing, { lineTimes: { 0: 0.05 } }) });
        pl = j.plan(zpr, null); j.ZILUX2.attach(pl, zpr);
        j.ZILUX2.render(R, ctx, pl, (nowMs / 1000) % 2.2 + 0.3, { scale: ctx.canvas.width / pl.W, fast: true });
      } else {
        var npr = Object.assign({}, p, { mode: 'native', style: eng === 'native' && pr.id && j.STYLES[pr.id] ? pr.id : p.style });
        if (eng === 'theme' && pr.id) npr.themeId = pr.id;
        pl = j.plan(npr, null);
        R.frame(ctx, pl, (nowMs / 1000) % 2 + 0.35, { scale: ctx.canvas.width / pl.W, fast: true, noHud: true });
      }
    } catch (e) { ctx.fillStyle = '#111318'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); }
  }

  function drawPresetThumbsOnce() {
    var j = J(), a = app(), R = getRenderer(); if (!j || !a || !state.modal || !R) return;
    state.modal.querySelectorAll('canvas[data-peng]').forEach(function (cv) {
      var eng = cv.getAttribute('data-peng'), id = cv.getAttribute('data-pid'), ctx = cv.getContext('2d'), p = a.state.project;
      try {
        if (eng === 'native' || eng === 'theme') {
          var fake = Object.assign({}, p, { mode: 'native', style: eng === 'native' && j.STYLES[id] ? id : p.style, themeId: eng === 'theme' ? id : p.themeId });
          var pl = j.plan(fake, null), c0 = pl.cuts && pl.cuts[0];
          R.frame(ctx, pl, c0 ? c0.start + Math.min(0.5, (c0.dur || 1) * 0.4) : 0.5, { scale: cv.width / pl.W, fast: true, noHud: true });
        } else {
          ctx.fillStyle = '#161822'; ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.fillStyle = '#f2eee8'; ctx.font = '700 28px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          var nm = eng === 'folia' ? ((j.FOLIA.MODES[id] || {}).name || id) : (j.ZILUX2 && j.ZILUX2.MODES[id] ? j.ZILUX2.MODES[id].name : id);
          ctx.fillText(nm, cv.width / 2, cv.height / 2);
        }
      } catch (e) {}
    });
  }

  function bindEvents() {
    if (!state.modal || state.modal.__mpBound) return;
    state.modal.__mpBound = true;
    state.modal.addEventListener('click', function (e) {
      var t = e.target;
      var tabBtn = t.closest('[data-mp-tab]');
      if (tabBtn) { state.tab = tabBtn.getAttribute('data-mp-tab'); renderModalBody(); return; }
      var actEl = t.closest('[data-mp-act]');
      if (actEl) {
        var act = actEl.getAttribute('data-mp-act');
        if (act === 'close') close();
        else if (act === 'reroll') rerollCurrent();
        else if (act === 'reset') resetSegmentAuto();
        else if (act === 'clearGroup') clearGroup(state.group);
        else if (act === 'editLyric') { var cid = state.clipId; close(); try { global.dispatchEvent(new CustomEvent('nt:edit-lyric-text', { detail: { clipId: cid } })); } catch (er) {} }
        return;
      }
      var gBtn = t.closest('[data-mp-group]');
      if (gBtn) { state.group = gBtn.getAttribute('data-mp-group'); state.tag = ''; state.query = ''; renderModalBody(); return; }
      var tagBtn = t.closest('[data-mp-tag]');
      if (tagBtn) { var tg = tagBtn.getAttribute('data-mp-tag'); state.tag = state.tag === tg ? '' : tg; renderModalBody(); return; }
      var kBtn = t.closest('[data-mp-k]');
      if (kBtn) { state.targetK = parseInt(kBtn.getAttribute('data-mp-k'), 10); renderModalBody(); return; }
      var cBtn = t.closest('[data-mp-cuts]');
      if (cBtn) { setCutsCount(parseInt(cBtn.getAttribute('data-mp-cuts'), 10)); return; }
      var pickBtn = t.closest('[data-mp-pick]');
      if (pickBtn) { applyTech(state.group, pickBtn.getAttribute('data-mp-pick')); return; }
      var engBtn = t.closest('[data-mp-eng]');
      if (engBtn) {
        var newEng = engBtn.getAttribute('data-mp-eng');
        editDoc(function (dd) {
          var cc = NT().clip(dd, state.clipId); if (!cc) return dd;
          var pr = Object.assign({}, cc.preset || {}, { engine: newEng, id: '', palette: null });
          return NT().updateClip(dd, cc.id, { preset: pr });
        });
        renderModalBody(); return;
      }
      var preBtn = t.closest('[data-mp-preset]');
      if (preBtn) {
        var pid = preBtn.getAttribute('data-mp-preset');
        editDoc(function (dd) {
          var cc = NT().clip(dd, state.clipId); if (!cc) return dd;
          var pr = Object.assign({}, cc.preset || {}, { id: pid });
          if (pr.engine === 'folia' && !pr.mode) pr.mode = pid;
          if (pr.engine === 'zilux2' && !pr.mode) pr.mode = pid;
          return NT().updateClip(dd, cc.id, { preset: pr });
        });
        renderModalBody(); return;
      }
      var palBtn = t.closest('[data-mp-pal]');
      if (palBtn) {
        var pal = palBtn.getAttribute('data-mp-pal');
        editDoc(function (dd) {
          var cc = NT().clip(dd, state.clipId); if (!cc) return dd;
          var pr = Object.assign({}, cc.preset || {}, { palette: pal });
          return NT().updateClip(dd, cc.id, { preset: pr });
        });
        renderModalBody(); return;
      }
    });
    doc.addEventListener('keydown', function (e) {
      if (!state.open) return;
      var tag = (e.target && e.target.tagName) || '';
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA') { e.preventDefault(); e.stopPropagation(); var a = app(); if (a && a.actions.toggle) a.actions.toggle(); }
    }, true);
  }
  function openLyric(clipId, opts) {
    opts = opts || {};
    var d = getDoc(), N = NT();
    if (!d || !N || !N.clip(d, clipId)) return false;
    state.mode = 'lyric'; state.tab = opts.tab || 'anim'; state.clipId = clipId; state.open = true; state.stageCacheKey = '';
    state.group = opts.group || state.group || 'layout';
    state.targetK = opts.cutIndex != null ? opts.cutIndex : -1;
    ensureModal(); bindEvents(); renderModalBody();
    if (!state.raf) state.raf = global.requestAnimationFrame(tickLoop);
    return true;
  }
  function openPreset(clipId, opts) {
    opts = opts || {};
    var d = getDoc(), N = NT();
    if (!d || !N || !N.clip(d, clipId)) return false;
    state.mode = 'preset'; state.tab = opts.tab || 'anim'; state.clipId = clipId; state.open = true;
    ensureModal(); bindEvents(); renderModalBody();
    if (!state.raf) state.raf = global.requestAnimationFrame(tickLoop);
    return true;
  }
  function close() {
    state.open = false;
    if (state.raf) { global.cancelAnimationFrame(state.raf); state.raf = 0; }
    if (state.modal && state.modal.parentNode) state.modal.parentNode.removeChild(state.modal);
    state.modal = null;
  }
  global.NTMotionPanel = { openLyric: openLyric, openPreset: openPreset, close: close, isOpen: function () { return state.open; }, _state: state };
})(typeof window !== 'undefined' ? window : globalThis);
