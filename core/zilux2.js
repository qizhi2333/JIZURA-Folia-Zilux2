/* SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (c) 2026 KaFuuChino2006 (Zilux2) — adapted into JIZURA Canvas2D runtime (2026-12-27).
 * 本文件移植自 Zilux2，按 AGPL-3.0-only 发布；许可证全文见同目录 ZILUX2-LICENSE.txt。
 */
/* ============================================================================
 * JIZURA — Zilux2 歌词动画运行时（Canvas2D 原生模块）
 * ----------------------------------------------------------------------------
 * 动画语汇与运动学移植自 Zilux2（https://github.com/KaFuuChino2006/Zilux2，作者 KaFuuChino2006，AGPL-3.0）：
 *   · letterPose：7 种逐字入场轨迹（stamp / slide / lift / pop / fold / swing / spiral）
 *     与 entryOpacity 按音节时长的渐显（web/src/ui/letterStage/motion.ts）
 *   · matteTrack：临界阻尼闭式镜头角度轨迹（同上）
 *   · flowCurveValue / flowDrift：拼合镜头的三次贝塞尔缓动与多层视差漂移（ui/flowMotion.ts）
 *   · 零散（zhiye.ts）：黄金角螺旋散字 + 唱到才拼 + FOCAL=900 透视镜头推进
 *   · 月落星阶（moonfallScore.ts）：逐词点亮时刻与相邻句过渡窗口
 *   · 文闪 / 重合 / 拼合 / AM / 话语 / 糖果 / 房间 的舞台组织方式
 *
 * 本模块只使用标准 Canvas2D，输出与 JIZURA plan / Renderer / J.exportMP4 完全兼容
 * （预览、浮动预览、导出 MP4 / PNG 序列共用同一渲染入口）。无外部网络请求、无 DOM 依赖。
 * ========================================================================== */
(function (global) {
  'use strict';
  var J = global.J;
  if (!J) return;

  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var clamp01 = function (t) { return Math.min(1, Math.max(0, t)); };
  var easeInOut = function (t) { t = clamp01(t); return t * t * (3 - 2 * t); };
  var easeOut = function (t) { t = clamp01(t); return 1 - Math.pow(1 - t, 3); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var TAU = Math.PI * 2;

  function hashStr(str) {
    var h = 0x811c9dc5;
    str = String(str || '');
    for (var k = 0; k < str.length; k++) { h ^= str.charCodeAt(k); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function sample(seed, index, salt) {
    var address = ((seed | 0) + 97 + Math.imul(index | 0, 97)) ^ (salt | 0);
    return (Math.imul(0x9e3779b1, address) >>> 0) / 4294967296;
  }
  function hash3(a, b, c) {
    var h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b) ^ Math.imul(c | 0, 0xc2b2ae35)) | 0;
    h ^= h >>> 15; h = Math.imul(h, 0x2545f491); h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }

  function bezier(curve, progress) {
    var p = clamp01(progress);
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    var x1 = curve[0], y1 = curve[1], x2 = curve[2], y2 = curve[3];
    var cx = function (t) { return 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t; };
    var cy = function (t) { return 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t; };
    var lo = 0, hi = 1, t = p;
    for (var i = 0; i < 26; i++) {
      var g = cx(t);
      if (Math.abs(g - p) < 1e-6) break;
      if (g < p) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return cy(t);
  }
  var CURVE_CONTENT = [0.215, 0.61, 0.355, 1];
  var CURVE_EXIT = [0.65, 0, 0.35, 1];
  var CURVE_CAM = [0.42, 0, 0.58, 1];

  /* Zilux2 letterPose：phase 0（发射）→ 1（落位） */
  var LETTER_ENTRIES = ['stamp', 'slide', 'lift', 'pop', 'fold', 'swing', 'spiral'];
  function letterPose(g, phase, strength) {
    if (strength === 0 || phase >= 1) return { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    var t = clamp01(phase), r = 1 - t;
    var side = g.enterX < 0 ? -1 : 1, size = g.fontSize, arc = 4 * t * r, kick = Math.sin(TAU * t) * r;
    var x = g.enterX * r, y = g.enterY * r, angle = g.enterRotation * r, sx = 1 - (1 - g.enterScale) * r, sy = sx;
    switch (g.enterStyle) {
      case 'stamp': y *= -0.64; sx = 1 + 0.54 * r - 0.23 * arc; sy = 1 + 0.82 * r - 0.46 * arc; break;
      case 'slide': x = side * size * (1.08 * r - 0.32 * arc); y *= 0.18; sx = 1 + 0.45 * r; sy = 1 - 0.25 * r; break;
      case 'lift': y = size * (0.92 * r - 0.34 * arc); x *= 0.4; sy = 1 + 0.34 * r - 0.14 * arc; break;
      case 'pop': x *= 0.22; y *= 0.25; sx = sy = 1 - 0.68 * r + 0.52 * arc; break;
      case 'fold': x *= 0.35; y *= 0.38; sx = 1 - 0.8 * r + 0.24 * arc; sy = 1 + 0.46 * r - 0.23 * arc; angle += side * 0.35 * kick; break;
      case 'swing': angle += side * (1.05 * r - 0.52 * arc); x = side * size * (0.74 * r - 0.36 * arc); y = -size * (0.65 * r * r + 0.16 * kick); break;
      case 'spiral':
        var turn = side * 2.2 * r, radius = size * 0.84 * r;
        x = radius * Math.sin(turn); y = radius * Math.cos(turn); angle += turn; sx = sy = 1 - 0.52 * r + 0.19 * arc; break;
    }
    return {
      x: strength * x, y: strength * y, rotation: strength * angle,
      scaleX: Math.max(0.09, 1 + strength * (sx - 1)), scaleY: Math.max(0.09, 1 + strength * (sy - 1))
    };
  }
  function entryOpacity(g, elapsed, fadeSeconds) {
    if (elapsed < 0) return 0;
    if (fadeSeconds === undefined || fadeSeconds <= 0) return clamp01(elapsed / 0.055);
    var gs = g.endTime != null ? g.endTime : g.end, gt0 = g.startTime != null ? g.startTime : g.start;
    var syllable = Math.max(0.12, gs - gt0);
    var dur = fadeSeconds * Math.min(1, syllable / 0.32);
    return easeInOut(clamp01(elapsed / dur));
  }

  /* Zilux2 matteTrack：临界阻尼采样器 */
  function makeMatteTrack(cues, overlap) {
    var turns = [];
    for (var i = 0; i < cues.length; i++) {
      var cue = cues[i], last = turns[turns.length - 1];
      var lead = i ? Math.min(overlap, 0.75 * (cue.start - cues[i - 1].start)) : 0;
      var start = cue.start - lead, s0 = { angle: 0, velocity: 0 };
      if (last) {
        var dt = Math.max(0, start - last.time), dist = last.from - last.target, sl = last.velocity + last.rate * dist, dec = Math.exp(-last.rate * dt);
        s0 = { angle: last.target + (dist + sl * dt) * dec, velocity: (last.velocity - last.rate * sl * dt) * dec };
      }
      var delta = cue.angle - s0.angle;
      var target = s0.angle + 0.5 * Math.atan2(Math.sin(delta * 2), Math.cos(delta * 2));
      var duration = Math.max(0.48, Math.min(2.8, cue.end - cue.start + lead * 0.45));
      turns.push({ time: start, from: s0.angle, velocity: s0.velocity, target: target, rate: 4.7 / duration });
    }
    return function (time) {
      var lo = 0, hi = turns.length;
      while (lo < hi) { var m = (lo + hi) >>> 1; if (turns[m].time <= time) lo = m + 1; else hi = m; }
      if (!lo) return 0;
      var tr = turns[lo - 1], dt2 = Math.max(0, time - tr.time), d2 = tr.from - tr.target, s2 = tr.velocity + tr.rate * d2;
      return tr.target + (d2 + s2 * dt2) * Math.exp(-tr.rate * dt2);
    };
  }

  var EXTRA_PALETTES = {
    paper:     { name: '纸墨', bg: '#f1ece1', fg: '#211d18', sub: '#7d7568', accent: '#d94f3d', accent2: '#3c7a6e' },
    matcha:    { name: '薄荷抹茶', bg: '#0f2622', fg: '#e4f3ea', sub: '#76ab97', accent: '#8ee6b0', accent2: '#e9c46a' },
    candy:     { name: '软糖', bg: '#24132f', fg: '#fff3fa', sub: '#b99ad0', accent: '#ff7eb6', accent2: '#7ee8fa' },
    goldnight: { name: '星阶', bg: '#0b0e1d', fg: '#f5edd8', sub: '#8d96b8', accent: '#f2c66d', accent2: '#6da8f2' },
    vinyl:     { name: '暖胶', bg: '#1f1712', fg: '#f2e4cf', sub: '#a88f76', accent: '#d99b52', accent2: '#c9623e' }
  };
  function palettes() {
    var out = {};
    if (J.FOLIA && J.FOLIA.PALETTES) {
      Object.keys(J.FOLIA.PALETTES).forEach(function (k) {
        var p = J.FOLIA.PALETTES[k];
        out[k] = { name: p.name || k, bg: p.bg, fg: p.fg || p.text || '#f6f2ea', sub: p.sub || p.muted || '#8f939b', accent: p.accent || '#e6c184', accent2: p.accent2 || '#7fb8ff' };
      });
    }
    Object.keys(EXTRA_PALETTES).forEach(function (k) { out[k] = EXTRA_PALETTES[k]; });
    return out;
  }
  function resolvePaletteKey(k) { var p = palettes(); return p[k] ? k : (p.nocturne ? 'nocturne' : Object.keys(p)[0]); }
  function resolvePalette(k) { var p = palettes(), key = resolvePaletteKey(k); return p[key]; }

  var FONT_SANS = '"Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif';
  var FONT_SERIF = '"Noto Serif SC","Songti SC","SimSun",serif';
  function font(size, serif, weight) { return (weight || 700) + ' ' + Math.round(size) + 'px ' + (serif ? FONT_SERIF : FONT_SANS); }
  function charW(ch) { return (ch.codePointAt(0) || 0) < 128 ? 0.54 : 1; }

  function buildGlyphs(line, nextStart) {
    var text = String(line.text || '').trim(), chars = Array.from(text);
    var start = line.start, end = Math.max(start + 0.25, nextStart != null ? Math.min(line.end, nextStart) : line.end), span = Math.max(0.25, end - start);
    if (Array.isArray(line.wordTimes) && line.wordTimes.length) {
      var flat = [];
      line.wordTimes.forEach(function (w, wi) {
        var c = Array.from(String(w.text || '')), t0 = w.t, t1 = wi + 1 < line.wordTimes.length ? line.wordTimes[wi + 1].t : start + span;
        c.forEach(function (ch, ci) { flat.push({ ch: ch, start: t0 + (t1 - t0) * ci / c.length, end: t0 + (t1 - t0) * (ci + 1) / c.length }); });
      });
      var solid = chars.join('').replace(/\s+/g, '');
      var fjoined = flat.map(function (x) { return x.ch; }).join('').replace(/\s+/g, '');
      if (flat.length === chars.length && solid === fjoined) return chars.map(function (ch, i) { return { ch: ch, start: flat[i].start, end: flat[i].end, spaceBefore: /\s/.test(ch) }; });
    }
    var weights = chars.map(charW), tot = weights.reduce(function (a, b) { return a + b; }, 0) || 1, acc = 0, out = [];
    for (var i = 0; i < chars.length; i++) {
      var ws = start + span * (acc / tot); acc += weights[i];
      var we = start + span * (acc / tot);
      out.push({ ch: chars[i], start: ws, end: we, spaceBefore: /\s/.test(chars[i]) });
    }
    return out;
  }
  function makeTrack(lines, seed) {
    var arr = (lines || []).filter(function (l) { return l && String(l.text || '').trim(); }).map(function (l, i, src) {
      var text = String(l.text || '').trim();
      return {
        index: i, text: text, start: +l.start || 0,
        end: Math.max((+l.start || 0) + 0.3, +l.end || (+l.start || 0) + 2),
        seed: ((l.seed >>> 0) || hashStr(text) || (seed + i)), line: l,
        glyphs: buildGlyphs(l, src[i + 1] ? +src[i + 1].start : null)
      };
    });
    var cues = arr.map(function (ln) {
      var h = hashStr(ln.text + ':' + ln.seed);
      return { start: ln.start, end: ln.end, angle: (h % 1000 / 1000 - 0.5) * 0.28 };
    });
    arr.matte = makeMatteTrack(cues, 0.35);
    return arr;
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function hexA(hex, a) {
    var h = String(hex || '#ffffff').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16) || 0;
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + clamp01(a).toFixed(3) + ')';
  }
  function measureLine(ctx, glyphs, size, track) {
    ctx.font = font(size, false, 700);
    var ws = glyphs.map(function (g) { return ctx.measureText(g.ch).width; });
    var total = ws.reduce(function (a, b) { return a + b; }, 0) + track * (glyphs.length - 1);
    return { ws: ws, total: total };
  }

  var Z = J.ZILUX2 = {
    ORDER: [],
    MODES: {},
    PALETTE_KEYS: ['nocturne', 'paper', 'candy', 'matcha', 'goldnight', 'vinyl'],
    palettes: palettes,
    resolvePaletteKey: resolvePaletteKey,
    resolvePalette: resolvePalette
  };
  function register(def) {
    Z.MODES[def.id] = def;
    if (Z.ORDER.indexOf(def.id) < 0) Z.ORDER.push(def.id);
  }
  Z.defaultParams = function (modeId) {
    var def = Z.MODES[modeId] || Z.MODES[Z.ORDER[0]], out = {}, schema = (def && def.params) || {};
    Object.keys(schema).forEach(function (k) { out[k] = schema[k].def; });
    return out;
  };
  Z.randomize = function (project, rnd, avoidMode) {
    var pool = Z.ORDER.filter(function (m) { return m !== avoidMode; });
    var mode = pool[Math.floor(rnd() * pool.length)] || Z.ORDER[0], def = Z.MODES[mode], params = Z.defaultParams(mode);
    Object.keys(def.params || {}).forEach(function (k) {
      var s = def.params[k];
      if (s.type === 'number') params[k] = Math.round((s.min + rnd() * (s.max - s.min)) / (s.step || 0.01)) * (s.step || 0.01);
      else if (s.type === 'bool') params[k] = rnd() > 0.35;
    });
    var palPool = Z.PALETTE_KEYS.filter(function (k) { return !!palettes()[k]; });
    var palette = palPool[Math.floor(rnd() * palPool.length)] || resolvePaletteKey('nocturne');
    return { mode: mode, params: params, palette: palette, seed: (rnd() * 0xffffffff) >>> 0 };
  };
  Z.attach = function (plan, project) {
    if (!plan || !project || project.mode !== 'zilux2') return plan;
    plan.zilux2 = Z.makeConfig(project);
    plan.hud = false;
    return plan;
  };
  Z.makeConfig = function (project) {
    var mode = Z.MODES[project.zilux2Mode] ? project.zilux2Mode : Z.ORDER[0];
    return {
      mode: mode,
      params: Object.assign(Z.defaultParams(mode), project.zilux2Params || {}),
      paletteKey: resolvePaletteKey(project.zilux2Palette || project.foliaPalette),
      seed: (project.zilux2Seed >>> 0) || (project.seed >>> 0) || 1
    };
  };

  /* 收集某时刻应显示的歌词行（兼容时间轴编译后的顶层 lines 或 section 局部 lines） */
  function activeTrackLines(plan, t) {
    // 顶层 lines（时间轴编译出的 cueLines / 原生 plan.lines）已是全曲绝对时间歌词，优先使用以保证多行运镜连贯
    if (plan && Array.isArray(plan.lines) && plan.lines.length) return plan.lines;
    if (plan && plan.timeline && global.NT && global.NT.activeReplaceSection) {
      var sec = global.NT.activeReplaceSection(plan.timeline, t);
      if (sec && sec.local && sec.local.lines && sec.local.lines.length && !sec.plan.folia) {
        return sec.local.lines.map(function (l, li) {
          var st = sec.start + (+l.start || 0);
          var clipSrc = sec.clip ? (+sec.clip.sourceStart || 0) : 0;
          var baseOffset = (l.lrc != null && isFinite(+l.lrc) ? +l.lrc : clipSrc);
          var wt = null;
          if (Array.isArray(l.wordTimes) && l.wordTimes.length) {
            wt = l.wordTimes.map(function (w) { return { t: st + Math.max(0, (+w.t || 0) - baseOffset), text: w.text }; });
          }
          return Object.assign({}, l, { start: st, end: st + Math.max(0.2, (+l.end || (+l.start || 0) + 1) - (+l.start || 0)), text: sec.clip ? sec.clip.text : l.text, wordTimes: wt });
        });
      }
    }
    return (plan && plan.lines) || [];
  }

  Z.render = function (renderer, ctx, plan, t, opt) {
    opt = opt || {};
    var zc = plan.zilux2, mode = zc && Z.MODES[zc.mode];
    var W = plan.W || 1280, H = plan.H || 720, scale = opt.scale || 1;
    var cw = ctx.canvas.width, ch = ctx.canvas.height;
    var pal = resolvePalette(zc ? zc.paletteKey : 'nocturne');
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.filter = 'none';
    ctx.clearRect(0, 0, cw, ch);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    var rawTrack = makeTrack(activeTrackLines(plan, t), (zc && zc.seed) || 1);
    var tr = rawTrack;
    // 空隙兜底：若当前时刻（片头、句间空隙或结尾后）没有活跃句子，取最近一句重新平移到当前时刻附近，保证画面始终有文字动画
    var hasLive = false;
    for (var li = 0; li < tr.length; li++) { if (t >= tr[li].start - 0.2 && t < (tr[li].end + 0.45)) { hasLive = true; break; } }
    if (!hasLive && tr.length) {
      var bestLn = tr[0];
      for (var lj = 0; lj < tr.length; lj++) { if (tr[lj].start <= t + 0.5) bestLn = tr[lj]; }
      var span2 = Math.min(2.4, Math.max(1.2, bestLn.end - bestLn.start));
      var t0 = t - 0.55, gs = bestLn.glyphs.map(function (g, gi) {
        var f0 = gi / Math.max(1, bestLn.glyphs.length), f1 = (gi + 1) / Math.max(1, bestLn.glyphs.length);
        return { ch: g.ch, spaceBefore: g.spaceBefore, start: t0 + span2 * f0, end: t0 + span2 * f1 };
      });
      var synth = { index: bestLn.index, text: bestLn.text, start: t0, end: t0 + span2, seed: bestLn.seed, line: bestLn.line, glyphs: gs };
      tr = tr.concat([synth]);
    }
    var env = { ctx: ctx, W: W, H: H, t: t, pal: pal, params: (zc && zc.params) || {}, seed: (zc && zc.seed) || 1, plan: plan, opt: opt, track: tr };
    if (!opt.transparent && !plan.keyBg) { ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H); }
    try { if (mode) mode.draw(env); else { ctx.fillStyle = pal.fg; ctx.font = font(H * 0.08); ctx.textAlign = 'center'; ctx.fillText('ZILUX2', W / 2, H / 2); } }
    catch (e) { console.warn('[zilux2] render error', e); }
    ctx.restore();
    return true;
  };

  /* 挂到 Renderer.prototype.frame：整段 Folia 预设片段优先，否则 zilux2 配置存在即绘制 */
  if (J.Renderer && J.Renderer.prototype && !J.Renderer.prototype.__jzZilux2Wrapped) {
    var proto = J.Renderer.prototype, prevFrame = proto.frame;
    proto.frame = function (ctx, plan, t, opt) {
      if (plan && plan.zilux2) {
        var skipForFolia = false;
        if (plan.timeline && global.NT && global.NT.activeReplaceSection) {
          var sec = global.NT.activeReplaceSection(plan.timeline, t);
          if (sec && sec.plan && sec.plan.folia) skipForFolia = true;
        }
        if (!skipForFolia) return Z.render(this, ctx, plan, t, opt || {});
      }
      return prevFrame.call(this, ctx, plan, t, opt || {});
    };
    proto.__jzZilux2Wrapped = true;
  }

  /* 1. 文闪 */
  register({
    id: 'wenflash', name: '文闪', label: 'Zilux2 · 逐字落位', desc: '移植 Zilux2 文闪：7 种逐字落位轨迹，旧句停留后散开',
    params: {
      enterStrength: { type: 'number', label: '入场强度', min: 0, max: 1.6, step: 0.05, def: 1 },
      holdTime: { type: 'number', label: '旧句停留(秒)', min: 0.1, max: 3, step: 0.05, def: 0.65 },
      paperMarks: { type: 'bool', label: '印刷框与墨点', def: true }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params;
      if (P.paperMarks) {
        ctx.save();
        ctx.strokeStyle = hexA(pal.sub, 0.22); ctx.lineWidth = Math.max(1, H * 0.0015);
        ctx.strokeRect(W * 0.045, H * 0.06, W * 0.91, H * 0.88);
        ctx.fillStyle = hexA(pal.accent, 0.85);
        ctx.fillRect(W * 0.045, H * 0.06, W * 0.035, H * 0.008);
        ctx.fillRect(W * 0.92, H * 0.932, W * 0.035, H * 0.008);
        ctx.fillStyle = hexA(pal.sub, 0.55); ctx.font = font(H * 0.017, false, 500); ctx.textAlign = 'left';
        ctx.fillText('ZILUX2 / WENFLASH', W * 0.065, H * 0.105);
        ctx.restore();
      }
      var track = env.track;
      for (var i = 0; i < track.length; i++) {
        var ln = track[i], next = track[i + 1];
        var releaseAt = next ? next.start - 0.08 : ln.end + P.holdTime, goneAt = releaseAt + P.holdTime + 0.55;
        if (t < ln.start - 0.25 || t >= goneAt) continue;
        var outP = clamp01((t - releaseAt - P.holdTime) / 0.55);
        var size = Math.min(H * 0.135, W * 0.86 / Math.max(1, ln.glyphs.reduce(function (s, g) { return s + charW(g.ch); }, 0) + 0.2));
        var layout = measureLine(ctx, ln.glyphs, size, size * 0.06);
        var cx = W * 0.5, cy = H * 0.5 + Math.sin(i * 1.7) * H * 0.04, curX = cx - layout.total / 2;
        ctx.save();
        ctx.translate((i % 2 ? 1 : -1) * outP * W * 0.18, -outP * H * 0.12);
        for (var k = 0; k < ln.glyphs.length; k++) {
          var g = ln.glyphs[k], h = hashStr(env.seed + ':' + i + ':' + k);
          var st = g.spaceBefore ? ' ' : LETTER_ENTRIES[h % LETTER_ENTRIES.length];
          var ang = Math.PI / 2 + (sample(h, k, 149) - 0.5) * 1.7, mag = size * 0.6 * (0.55 + sample(h, k, 151) * 1.05);
          var gl = { fontSize: size, enterX: Math.cos(ang) * mag, enterY: Math.sin(ang) * mag,
            enterRotation: (sample(h, k, 157) - 0.5) * 0.7, enterScale: 0.6 + sample(h, k, 163) * 0.3, enterStyle: st };
          var elapsed = t - g.start, phase = bezier(CURVE_CONTENT, clamp01(elapsed / 0.34)), pose = letterPose(gl, phase, P.enterStrength);
          var alpha = entryOpacity(g, elapsed, 1) * (1 - clamp01((t - releaseAt - P.holdTime * 0.5) / (0.55 + P.holdTime * 0.5)));
          if (alpha > 0.004) {
            ctx.save(); ctx.translate(curX + layout.ws[k] / 2 + pose.x, cy + pose.y); ctx.rotate(pose.rotation); ctx.scale(pose.scaleX, pose.scaleY);
            ctx.globalAlpha = clamp01(alpha); ctx.fillStyle = k % 11 === 4 ? pal.accent : pal.fg;
            ctx.font = font(size, true, 700); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            if (!g.spaceBefore) ctx.fillText(g.ch, 0, 0);
            ctx.restore();
          }
          curX += layout.ws[k] + size * 0.06;
        }
        ctx.restore();
      }
    }
  });

  /* 2. 重合 */
  register({
    id: 'overlap', name: '重合', label: 'Zilux2 · 逐字运镜', desc: '移植 Zilux2 重合：逐字落位 + 临界阻尼转场镜头，上一句留在画面中',
    params: {
      overlapFade: { type: 'number', label: '逐字渐显(秒)', min: 0, max: 0.6, step: 0.02, def: 0.16 },
      ghostLines: { type: 'number', label: '残句层数', min: 1, max: 3, step: 1, def: 2 },
      camSwing: { type: 'bool', label: '镜头转动', def: true }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params;
      var track = env.track, matte = track.matte ? track.matte(t) : 0;
      ctx.save();
      if (P.camSwing) { ctx.translate(W / 2, H / 2); ctx.rotate(matte * 0.6); ctx.scale(1 + Math.abs(matte) * 0.25, 1 + Math.abs(matte) * 0.25); ctx.translate(-W / 2, -H / 2); }
      var maxGhost = Math.max(1, Math.round(P.ghostLines)), lastInWindow = -1;
      for (var j = 0; j < track.length; j++) if (track[j].start <= t) lastInWindow = j;
      for (var i = 0; i < track.length; i++) {
        if (lastInWindow < 0 || i > lastInWindow || i <= lastInWindow - maxGhost) continue;
        var ln = track[i], ageLayer = lastInWindow - i, baseAlpha = ageLayer === 0 ? 1 : Math.pow(0.28, ageLayer), yOff = -ageLayer * H * 0.16;
        var size = ageLayer === 0 ? Math.min(H * 0.15, W * 0.84 / Math.max(4, ln.glyphs.length * 0.95)) : H * 0.06;
        var layout = measureLine(ctx, ln.glyphs, size, size * 0.04), curX = W / 2 - layout.total / 2;
        for (var k = 0; k < ln.glyphs.length; k++) {
          var g = ln.glyphs[k], elapsed = t - g.start, alpha = entryOpacity(g, elapsed, P.overlapFade) * baseAlpha;
          if (alpha > 0.01 && !g.spaceBefore) {
            var h = hashStr(env.seed + ':ov:' + i + ':' + k);
            var gl = { fontSize: size, enterX: (sample(h, 1, 2) - 0.5) * size, enterY: size * 0.4, enterRotation: (sample(h, 2, 3) - 0.5) * 0.3, enterScale: 0.75, enterStyle: 'lift' };
            var pose = letterPose(gl, bezier(CURVE_CONTENT, clamp01(elapsed / 0.4)), ageLayer === 0 ? 1 : 0.3);
            ctx.save(); ctx.globalAlpha = alpha; ctx.translate(curX + layout.ws[k] / 2 + pose.x, H * 0.5 + yOff + pose.y); ctx.rotate(pose.rotation);
            ctx.fillStyle = ageLayer === 0 ? (k % 7 === 2 ? pal.accent : pal.fg) : pal.sub;
            ctx.font = font(size, false, 800); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(g.ch, 0, 0); ctx.restore();
          }
          curX += layout.ws[k] + size * 0.04;
        }
      }
      ctx.restore();
    }
  });

  /* 3. 拼合 */
  register({
    id: 'flow', name: '拼合', label: 'Zilux2 · 分镜推移', desc: '移植 Zilux2 拼合：按句分镜滑动换版与旋转，网点色块配大字逐字入场',
    params: {
      travel: { type: 'number', label: '换版行程', min: 0.2, max: 1, step: 0.05, def: 0.55 },
      intensity: { type: 'number', label: '镜头强度', min: 0.2, max: 1.6, step: 0.05, def: 1 },
      rotation: { type: 'bool', label: '随机旋转分镜', def: true }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params;
      var track = env.track, idx = -1;
      for (var i = 0; i < track.length; i++) if (track[i].start <= t + 0.12) idx = i;
      var dirs = [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI * 0.75];
      ctx.save(); ctx.fillStyle = hexA(pal.sub, 0.16);
      for (var yy = 0; yy < H; yy += 22) for (var xx = (Math.floor(yy / 22) % 2) * 11; xx < W; xx += 22) ctx.fillRect(xx, yy, 3, 3);
      ctx.restore();
      if (idx < 0) return;
      for (var slot = -1; slot <= 1; slot++) {
        var li = idx + slot;
        if (li < 0 || li >= track.length) continue;
        var ln = track[li], start = ln.start - 0.35, exitP = slot === -1 ? bezier(CURVE_EXIT, clamp01((t - (ln.end - 0.35)) / 0.35)) : 0;
        var prog = bezier(CURVE_CAM, clamp01((t - start) / 1.05)), angle = dirs[hashStr(env.seed + ':' + li + ':dir') % dirs.length];
        var dx = Math.cos(angle) * W * P.travel, dy = Math.sin(angle) * H * P.travel;
        var ox = dx * (slot === 1 ? -(1 - prog) : (slot === -1 ? exitP : (1 - prog) * -0.35));
        var oy = dy * (slot === 1 ? -(1 - prog) : (slot === -1 ? exitP : (1 - prog) * -0.35));
        var rot = (P.rotation && li % 3 === 2) ? (slot === 1 ? (1 - prog) * -0.22 : slot === -1 ? exitP * 0.22 : 0) : 0;
        var colBg = li % 3 === 0 ? pal.accent : (li % 3 === 1 ? hexA(pal.fg, 0.16) : hexA(pal.accent2 || pal.accent, 0.75));
        ctx.save(); ctx.translate(W / 2 + ox, H / 2 + oy); ctx.rotate(rot);
        ctx.fillStyle = colBg; roundRect(ctx, -W * 0.42, -H * 0.27, W * 0.84, H * 0.54, H * 0.03); ctx.fill();
        var size = Math.min(H * 0.16, W * 0.72 / Math.max(3, ln.glyphs.length * 0.92));
        var layout = measureLine(ctx, ln.glyphs, size, size * 0.03), curX = -layout.total / 2;
        for (var k = 0; k < ln.glyphs.length; k++) {
          var g = ln.glyphs[k], el = t - g.start;
          if (el >= -0.2) {
            var a = clamp01(el / 0.08), pp = bezier(CURVE_CONTENT, clamp01(el / 0.42));
            ctx.save(); ctx.globalAlpha = a; ctx.translate(curX + layout.ws[k] / 2, (1 - pp) * H * 0.1); ctx.scale(0.8 + 0.2 * pp, 0.8 + 0.2 * pp);
            ctx.fillStyle = li % 3 === 0 ? pal.bg : pal.fg;
            ctx.font = font(size, false, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            if (!g.spaceBefore) ctx.fillText(g.ch, 0, 0);
            ctx.restore();
          }
          curX += layout.ws[k] + size * 0.03;
        }
        ctx.restore();
      }
    }
  });

  /* 4. 零散 */
  register({
    id: 'zhiye', name: '零散', label: 'Zilux2 · 唱到才拼', desc: '移植 Zilux2 零散：黄金角螺旋铺开的散字，镜头推进并在演唱时刻拼成整句',
    params: {
      spread: { type: 'number', label: '散字范围', min: 0.5, max: 1.8, step: 0.05, def: 1 },
      depthScale: { type: 'number', label: '纵深厚度', min: 0.4, max: 1.8, step: 0.05, def: 1 },
      ambientCount: { type: 'number', label: '背景散字', min: 12, max: 90, step: 2, def: 40 }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params, track = env.track, idx = -1;
      for (var i = 0; i < track.length; i++) if (track[i].start - 0.6 <= t) idx = i;
      var cx = W / 2, cy = H / 2, FOCAL = 900, curLn = idx >= 0 ? track[idx] : null;
      var anchor = function (li) { var ang = li * 2.399963, rad = Math.sqrt(li + 0.5) * H * 0.36 * P.spread; return { x: Math.cos(ang) * rad, y: Math.sin(ang) * rad * 0.72, z: ((li % 5) - 2) * 180 * P.depthScale }; };
      var camX = 0, camY = 0, camZ = -220, camYaw = 0;
      if (curLn) {
        var prev = idx > 0 ? track[idx - 1] : null, a0 = prev ? anchor(prev.index) : { x: 0, y: 0, z: 0 }, a1 = anchor(curLn.index);
        var p = bezier(CURVE_CAM, clamp01((t - (curLn.start - 0.85)) / 0.85));
        camX = lerp(a0.x, a1.x, p); camY = lerp(a0.y, a1.y, p); camZ = lerp(a0.z - 180, a1.z - 120, p); camYaw = (1 - p) * ((idx % 2 ? 1 : -1) * 0.22);
      }
      var entries = [];
      for (var li = 0; li < track.length; li++) {
        if (curLn && Math.abs(li - curLn.index) > 4) continue;
        var ln = track[li], a = anchor(li), size0 = H * 0.085, mm = measureLine(ctx, ln.glyphs, size0, size0 * 0.05), px = -mm.total / 2;
        for (var k = 0; k < ln.glyphs.length; k++) {
          var g = ln.glyphs[k];
          var hx = a.x + px + mm.ws[k] / 2 + (hash3(li, k, 7) - 0.5) * size0 * 2.4 * P.spread, hy = a.y + (hash3(li, k, 9) - 0.5) * size0 * 2.2 * P.spread, hz = a.z + (hash3(li, k, 11) - 0.5) * 560 * P.depthScale;
          var sx = a.x + px + mm.ws[k] / 2, sy = a.y, sz = a.z, el = t - g.start;
          var assemble = ln.index === idx ? easeOut(clamp01(el / 0.28)) : (t > ln.end ? 1 - easeOut(clamp01((t - ln.end) / 0.5)) : 0);
          entries.push({ ch: g.ch, x: lerp(hx, sx, assemble), y: lerp(hy, sy, assemble), z: lerp(hz, sz, assemble), rot: (1 - assemble) * (hash3(li, k, 13) - 0.5) * 1.4, alpha: lerp(0.34, 1, assemble), accent: assemble > 0.85 && k % 5 === 1 });
          px += mm.ws[k] + size0 * 0.05;
        }
      }
      var allChars = Array.from(track.map(function (l) { return l.text; }).join('').replace(/\s+/g, '') || 'ZILUX2'), ac = Math.round(P.ambientCount);
      for (var m = 0; m < ac; m++) {
        var ang2 = m * 2.399963 + 0.8, rr = (0.3 + hash3(m, 3, 5)) * H * 1.15 * P.spread;
        var ax = camX + Math.cos(ang2) * rr, ay = camY + Math.sin(ang2) * rr, az = camZ - 600 + hash3(m, 5, 7) * 1900 * P.depthScale;
        if (Math.abs(ax - camX) < W * 0.22 && Math.abs(ay - camY) < H * 0.2) continue;
        entries.push({ ch: allChars[m % allChars.length], x: ax, y: ay, z: az, rot: 0, alpha: 0.24, ambient: true });
      }
      var cosY = Math.cos(camYaw), sinY = Math.sin(camYaw);
      entries.forEach(function (e) { var rx = e.x - camX, rz = e.z - camZ; e.dx = rx * cosY + rz * sinY; e.dz = -rx * sinY + rz * cosY; e.f = FOCAL / Math.max(160, FOCAL + e.dz); });
      entries.sort(function (a, b) { return b.dz - a.dz; });
      entries.forEach(function (e) {
        var s = H * 0.085 * e.f;
        if (s < 8) return;
        var px2 = cx + e.dx * e.f, py2 = cy + e.y * e.f;
        if (px2 < -80 || px2 > W + 80 || py2 < -80 || py2 > H + 80) return;
        ctx.save(); ctx.globalAlpha = clamp01(e.alpha * clamp01(e.f * 1.4)); ctx.translate(px2, py2); ctx.rotate(e.rot);
        ctx.fillStyle = e.accent ? pal.accent : pal.fg; ctx.font = font(s, false, e.ambient ? 500 : 700); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(e.ch, 0, 0); ctx.restore();
      });
    }
  });

  /* 5. AM 样式 */
  register({
    id: 'am', name: 'AM样式', label: 'Zilux2 · 弹簧逐词', desc: '移植 Zilux2 AM 样式：左对齐大字歌词、当前行弹簧放大、上下句虚化、逐词擦亮上浮',
    params: {
      leftAlign: { type: 'bool', label: '左对齐', def: true },
      blurOthers: { type: 'bool', label: '上下句虚化', def: true },
      glow: { type: 'number', label: '当前词光晕', min: 0, max: 30, step: 1, def: 14 }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params, track = env.track, cur = -1;
      for (var i = 0; i < track.length; i++) if (track[i].start <= t) cur = i;
      var anchorIdx = Math.max(0, cur), baseY = H * 0.42, lh = H * 0.135;
      for (var r = -2; r <= 3; r++) {
        var li = anchorIdx + r;
        if (li < 0 || li >= track.length) continue;
        var ln = track[li], isCur = li === cur, y = baseY + (li - anchorIdx) * lh, size = isCur ? H * 0.092 : H * 0.068;
        ctx.save(); ctx.globalAlpha = isCur ? 1 : (r === -1 ? 0.36 : r === 1 ? 0.42 : 0.2); ctx.font = font(size, false, 800);
        ctx.textAlign = P.leftAlign ? 'left' : 'center'; ctx.textBaseline = 'middle';
        var cx = P.leftAlign ? W * 0.09 : W * 0.5 - ctx.measureText(ln.text).width / 2;
        for (var k = 0; k < ln.glyphs.length; k++) {
          var g = ln.glyphs[k], sung = isCur ? clamp01((t - g.start) / Math.max(0.06, (g.end - g.start) * 0.8)) : (t >= ln.end ? 1 : 0), lift = isCur ? -Math.sin(sung * Math.PI) * H * 0.012 : 0;
          if (P.glow > 0 && isCur && sung > 0.05 && sung < 0.98) { ctx.shadowColor = hexA(pal.accent, 0.65); ctx.shadowBlur = P.glow; } else ctx.shadowBlur = 0;
          ctx.fillStyle = sung >= 0.5 ? (k % 9 === 3 ? pal.accent : pal.fg) : hexA(pal.fg, 0.42);
          if (!P.blurOthers || isCur || Math.abs(r) <= 1) ctx.fillText(g.ch, cx, y + lift);
          cx += ctx.measureText(g.ch).width + size * 0.02;
        }
        ctx.restore();
      }
    }
  });

  /* 6. 话语 */
  register({
    id: 'huayu', name: '话语', label: 'Zilux2 · 气泡推进', desc: '移植 Zilux2 话语：每句歌词化作聊天气泡，镜头沿气泡流推进，当前句逐词点亮',
    params: {
      corner: { type: 'number', label: '气泡圆角', min: 8, max: 44, step: 2, def: 26 },
      bubbleGap: { type: 'number', label: '气泡间距', min: 10, max: 60, step: 2, def: 26 }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params, track = env.track, cur = -1;
      for (var i = 0; i < track.length; i++) if (track[i].start <= t) cur = i;
      var stepY = H * 0.2, focusY = H * 0.5, baseIdx = Math.max(0, cur), scroll = cur >= 0 ? bezier(CURVE_CONTENT, clamp01((t - track[baseIdx].start) / 0.45)) : 0;
      for (var r = -3; r <= 3; r++) {
        var li = baseIdx + r;
        if (li < 0 || li >= track.length) continue;
        var ln = track[li], isCur = li === cur, eff = r - (cur >= 0 ? (1 - scroll) : 0), cy = focusY + eff * (stepY + P.bubbleGap * 0.5);
        if (cy < -H * 0.2 || cy > H * 1.2) continue;
        var rightSide = li % 2 === 1, size = H * 0.06;
        ctx.font = font(size, false, 700);
        var tw = ctx.measureText(ln.text).width, bw = Math.min(W * 0.76, tw + size * 1.8), bh = size * 1.95, bx = rightSide ? W * 0.88 - bw : W * 0.12;
        ctx.save(); ctx.globalAlpha = isCur ? 1 : Math.max(0.18, 0.52 - Math.abs(eff) * 0.1);
        ctx.fillStyle = isCur ? (rightSide ? pal.accent : pal.accent2 || pal.accent) : hexA(pal.sub, 0.28);
        roundRect(ctx, bx, cy - bh / 2, bw, bh, P.corner); ctx.fill();
        ctx.fillStyle = pal.bg; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        if (!isCur) { ctx.fillStyle = pal.fg; ctx.fillText(ln.text, bx + size * 0.9, cy + size * 0.05); }
        else {
          var cx2 = bx + size * 0.9;
          for (var k = 0; k < ln.glyphs.length; k++) {
            var g = ln.glyphs[k], up = -Math.max(0, 1 - clamp01((t - g.start) / 0.25)) * size * 0.35;
            ctx.globalAlpha = clamp01((t - g.start) / 0.08); ctx.fillText(g.ch, cx2, cy + up); cx2 += ctx.measureText(g.ch).width;
          }
        }
        ctx.restore();
      }
    }
  });

  /* 7. 月落星阶 */
  register({
    id: 'moonfall', name: '月落星阶', label: 'Zilux2 · 金阶月相', desc: '移植 Zilux2 月落星阶：沿螺旋金阶推进，月相渐变，歌词随阶梯起伏点亮',
    params: {
      moonPhase: { type: 'bool', label: '月相渐变', def: true },
      stars: { type: 'number', label: '星尘密度', min: 20, max: 160, step: 5, def: 80 }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params, nStars = Math.round(P.stars);
      for (var s = 0; s < nStars; s++) {
        var sx = hash3(s, 1, env.seed) * W, sy = ((hash3(s, 2, env.seed) * H - t * (12 + hash3(s, 3) * 22)) % H + H) % H;
        ctx.fillStyle = hexA(pal.fg, 0.2 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2 + s))); ctx.fillRect(sx, sy, 2, 2);
      }
      var mx = W * 0.8, my = H * 0.26, mr = H * 0.11, grad = ctx.createRadialGradient(mx, my, mr * 0.2, mx, my, mr * 1.8);
      grad.addColorStop(0, hexA(pal.accent, 0.35)); grad.addColorStop(1, hexA(pal.accent, 0));
      ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(mx, my, mr * 1.8, 0, TAU); ctx.fill();
      ctx.fillStyle = pal.accent; ctx.beginPath(); ctx.arc(mx, my, mr, 0, TAU); ctx.fill();
      if (P.moonPhase) { ctx.fillStyle = pal.bg; var ph = (t * 0.03) % 1; ctx.beginPath(); ctx.arc(mx + Math.cos(ph * TAU) * mr * 0.85, my, mr * (0.7 + 0.3 * Math.sin(ph * TAU)), 0, TAU); ctx.fill(); }
      var track = env.track, cur = -1;
      for (var i = 0; i < track.length; i++) if (track[i].start <= t) cur = i;
      ctx.save(); ctx.strokeStyle = hexA(pal.accent, 0.35); ctx.lineWidth = 2; ctx.beginPath();
      for (var q = 0; q <= 80; q++) {
        var u = q / 80, ang = u * 5.2 + t * 0.22, rad = H * (0.08 + u * 0.42), sx2 = W * 0.48 + Math.cos(ang) * rad * 1.3, sy2 = H * 0.58 + Math.sin(ang) * rad * 0.45 - (t * 8) % 40;
        if (q === 0) ctx.moveTo(sx2, sy2); else ctx.lineTo(sx2, sy2);
      }
      ctx.stroke(); ctx.restore();
      var base = Math.max(0, cur);
      for (var r = -1; r <= 2; r++) {
        var li = base + r;
        if (li < 0 || li >= track.length) continue;
        var ln = track[li], isCur = li === cur, y = H * 0.5 + r * H * 0.13 + Math.sin(t * 0.8 + li) * 6, x = W * 0.46 + (isCur ? 0 : (li % 2 ? -1 : 1) * W * 0.06), size = isCur ? H * 0.09 : H * 0.058;
        ctx.save(); ctx.font = font(size, true, 700); ctx.textBaseline = 'middle';
        var cx3 = x - ctx.measureText(ln.text).width / 2;
        for (var k = 0; k < ln.glyphs.length; k++) {
          var g = ln.glyphs[k], lit = clamp01((t - g.start) / 0.12);
          ctx.globalAlpha = isCur ? lerp(0.3, 1, lit) : 0.32; ctx.fillStyle = lit > 0.5 && isCur ? pal.accent : pal.fg;
          ctx.shadowColor = hexA(pal.accent, isCur ? 0.5 * lit : 0); ctx.shadowBlur = isCur ? 16 : 0;
          ctx.fillText(g.ch, cx3, y + (1 - lit) * 12); cx3 += ctx.measureText(g.ch).width + size * 0.06;
        }
        ctx.restore();
      }
    }
  });

  /* 8. 糖果飞行 */
  register({
    id: 'candy', name: '糖果飞行', label: 'Zilux2 · 糖衣弹出', desc: '移植 Zilux2 糖果飞行：糖衣字按演唱节拍弹性弹出，镜头在彩色分层之间穿行',
    params: {
      bounce: { type: 'number', label: '弹性幅度', min: 0.3, max: 1.6, step: 0.05, def: 1 },
      confetti: { type: 'bool', label: '糖珠飘浮', def: true }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params;
      for (var layer = 0; layer < 3; layer++) {
        ctx.save(); ctx.fillStyle = hexA(layer === 1 ? pal.accent2 || pal.accent : pal.accent, 0.08 + layer * 0.06);
        ctx.beginPath(); ctx.moveTo(0, H);
        for (var x = 0; x <= W; x += 24) ctx.lineTo(x, H * (0.7 - layer * 0.09) + Math.sin(x * 0.008 + t * (0.7 + layer * 0.2) + layer * 2) * H * 0.04);
        ctx.lineTo(W, H); ctx.closePath(); ctx.fill(); ctx.restore();
      }
      if (P.confetti) {
        var cols = [pal.accent, pal.accent2 || pal.fg, pal.fg];
        for (var b = 0; b < 26; b++) {
          var bx = (((hash3(b, 1, env.seed) * W + Math.sin(t + b) * 30 + t * 18 * (b % 2 ? 1 : -1)) % W) + W) % W;
          var by = ((hash3(b, 2, env.seed) * H - t * (20 + (b % 5) * 8)) % H + H) % H;
          ctx.fillStyle = hexA(cols[b % 3], 0.55); ctx.beginPath(); ctx.arc(bx, by, 4 + (b % 4) * 2.5, 0, TAU); ctx.fill();
        }
      }
      var track = env.track, idx = -1;
      for (var i = 0; i < track.length; i++) if (track[i].start - 0.2 <= t) idx = i;
      if (idx < 0) return;
      var ln = track[idx], size = Math.min(H * 0.15, W * 0.85 / Math.max(2, ln.glyphs.length * 0.95));
      var layout = measureLine(ctx, ln.glyphs, size, size * 0.06), curX = W / 2 - layout.total / 2, cols2 = [pal.fg, pal.accent, pal.accent2 || pal.fg];
      for (var k = 0; k < ln.glyphs.length; k++) {
        var g = ln.glyphs[k], el = t - g.start;
        if (el >= -0.05) {
          var p2 = clamp01((el + 0.05) / 0.32), sc = 0.3 + 0.7 * easeOut(p2) + Math.sin(p2 * TAU) * (1 - p2) * 0.28 * P.bounce, yy2 = H * 0.5 + (1 - easeOut(p2)) * H * 0.3 + Math.sin(t * 2.2 + k * 0.5) * 5;
          ctx.save(); ctx.translate(curX + layout.ws[k] / 2, yy2); ctx.rotate(Math.sin(p2 * TAU) * (1 - p2) * 0.4); ctx.scale(Math.max(0.1, sc), Math.max(0.1, sc));
          ctx.font = font(size, false, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.lineWidth = size * 0.1; ctx.strokeStyle = pal.bg; ctx.lineJoin = 'round'; ctx.strokeText(g.ch, 0, 0); ctx.fillStyle = cols2[(k + idx) % 3]; ctx.fillText(g.ch, 0, 0); ctx.restore();
        }
        curX += layout.ws[k] + size * 0.06;
      }
    }
  });

  /* 9. 房间 */
  register({
    id: 'room', name: '房间', label: 'Zilux2 · 纵深透视', desc: '移植 Zilux2 房间：歌词拆成词散落在三维空间，镜头跟着正在唱的句子推进',
    params: {
      scatter: { type: 'number', label: '离散度', min: 0, max: 1.5, step: 0.05, def: 0.7 },
      fog: { type: 'number', label: '远景雾化', min: 0, max: 1, step: 0.05, def: 0.5 }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params, track = env.track, cur = -1;
      ctx.save(); ctx.strokeStyle = hexA(pal.sub, 0.14); ctx.lineWidth = 1;
      for (var i = -8; i <= 8; i++) { ctx.beginPath(); ctx.moveTo(W / 2 + i * 24, H * 0.56); ctx.lineTo(W / 2 + i * W * 0.16, H); ctx.stroke(); }
      for (var j = 1; j <= 12; j++) { var yy = H * 0.56 + Math.pow(j / 12, 2.2) * H * 0.44; ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke(); }
      ctx.restore();
      for (var q = 0; q < track.length; q++) if (track[q].start - 0.4 <= t) cur = q;
      var items = [];
      for (var li = Math.max(0, cur - 2); li <= Math.min(track.length - 1, cur + 4); li++) {
        if (li < 0) continue;
        var ln = track[li], rel = ln.start - t, z = rel * 520 + (li === cur ? 260 : 0), xBase = ((li % 3) - 1) * W * 0.14 * (1 + P.scatter) + (hash3(li, 9, 1) - 0.5) * 120 * P.scatter;
        items.push({ ln: ln, z: z, x: xBase, active: li === cur });
      }
      items.sort(function (a, b) { return b.z - a.z; });
      items.forEach(function (it) {
        var denom = 420 + it.z;
        if (denom < 120) return;
        var f = 900 / denom, s = H * 0.075 * f, alpha = clamp01(1 - it.z / 2200) * lerp(1, 1 - clamp01(it.z / 900) * 0.75, P.fog), px = W * 0.5 + it.x * f, py = H * 0.5 - it.z * 0.08 * f;
        ctx.save(); ctx.globalAlpha = alpha; ctx.font = font(s, false, it.active ? 800 : 600); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (!it.active) { ctx.fillStyle = pal.sub; ctx.fillText(it.ln.text, px, py); }
        else {
          var tw = ctx.measureText(it.ln.text).width, cx4 = px - tw / 2;
          for (var k = 0; k < it.ln.glyphs.length; k++) {
            var g = it.ln.glyphs[k], lit = clamp01((t - g.start) / 0.1);
            ctx.fillStyle = lit > 0.4 ? (k % 4 === 1 ? pal.accent : pal.fg) : hexA(pal.fg, 0.4); ctx.textAlign = 'left'; ctx.fillText(g.ch, cx4, py); cx4 += ctx.measureText(g.ch).width;
          }
        }
        ctx.restore();
      });
    }
  });

  /* 10. 纯字 */
  register({
    id: 'text', name: '纯字', label: 'Zilux2 · 发光关键字', desc: '移植 Zilux2 纯字：发光大字、关键字自动染色、逐字点亮，背景光柱与雾',
    params: {
      beams: { type: 'bool', label: '背景光柱', def: true },
      fog: { type: 'number', label: '雾浓度', min: 0, max: 1, step: 0.05, def: 0.35 },
      glow: { type: 'number', label: '发光强度', min: 0, max: 32, step: 1, def: 18 }
    },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, P = env.params;
      if (P.beams) {
        for (var b = 0; b < 5; b++) {
          var bx = W * (0.15 + b * 0.175) + Math.sin(t * 0.4 + b) * 30, g1 = ctx.createLinearGradient(bx - 60, 0, bx + 60, 0);
          g1.addColorStop(0, hexA(pal.accent, 0)); g1.addColorStop(0.5, hexA(pal.accent, 0.09)); g1.addColorStop(1, hexA(pal.accent, 0));
          ctx.fillStyle = g1; ctx.beginPath(); ctx.moveTo(bx - 26, 0); ctx.lineTo(bx + 26, 0); ctx.lineTo(bx + 110, H); ctx.lineTo(bx - 110, H); ctx.closePath(); ctx.fill();
        }
      }
      var track = env.track, idx = -1;
      for (var i = 0; i < track.length; i++) if (track[i].start - 0.15 <= t) idx = i;
      if (idx < 0) return;
      var ln = track[idx], outP = clamp01((t - ln.end + 0.05) / 0.35), size = Math.min(H * 0.145, W * 0.84 / Math.max(2, ln.glyphs.length * 0.92));
      var layout = measureLine(ctx, ln.glyphs, size, size * 0.05), curX = W / 2 - layout.total / 2;
      for (var k = 0; k < ln.glyphs.length; k++) {
        var g = ln.glyphs[k], sung = clamp01((t - g.start) / 0.14), hi = sung > 0.5 && (k % 3 === 0 || k === 0);
        ctx.save(); ctx.globalAlpha = clamp01(sung * 1.2) * (1 - outP);
        ctx.translate(curX + layout.ws[k] / 2, H * 0.5 + (1 - easeOut(sung)) * H * 0.06 - outP * H * 0.08);
        ctx.shadowColor = hexA(hi ? pal.accent : pal.fg, 0.65); ctx.shadowBlur = P.glow * (0.4 + 0.6 * sung);
        ctx.fillStyle = hi ? pal.accent : pal.fg; ctx.font = font(size, false, 800); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (!g.spaceBefore) ctx.fillText(g.ch, 0, 0);
        ctx.restore();
        curX += layout.ws[k] + size * 0.05;
      }
    }
  });

  /* 11. 唱片（原版 Vinyl 舞台映射；预览缩略图用简洁转盘示意，正式预览与导出走原版 Vinyl 舞台） */
  register({
    id: 'vinyl', name: '唱片', label: 'Zilux2 · 黑胶唱臂', desc: '原版 Zilux2 唱片舞台：33⅓ 转黑胶与黄铜唱臂，歌词逐词点亮',
    params: { spin: { type: 'number', label: '转速', min: 0.3, max: 2.0, step: 0.05, def: 1 } },
    draw: function (env) {
      var ctx = env.ctx, W = env.W, H = env.H, t = env.t, pal = env.pal, track = env.track;
      var R = H * 0.32, cx = W * 0.32, cy = H * 0.5;
      ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 3.49);
      ctx.fillStyle = '#151517'; ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fill();
      ctx.strokeStyle = hexA('#ffffff', 0.12); ctx.lineWidth = 1;
      for (var r = R * 0.36; r < R; r += 7) { ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke(); }
      ctx.fillStyle = pal.accent; ctx.beginPath(); ctx.arc(0, 0, R * 0.3, 0, TAU); ctx.fill();
      ctx.restore();
      var idx = -1; for (var i = 0; i < track.length; i++) if (track[i].start <= t) idx = i;
      var ln = track[Math.max(0, idx)]; if (ln) { ctx.fillStyle = pal.fg; ctx.font = font(H * 0.075, false, 700); ctx.textAlign = 'left'; ctx.fillText(ln.text, W * 0.62, H * 0.52); }
    }
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = Z;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));


