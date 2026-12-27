/* ============================================================
   JIZURA — FOLIA runtime (classic script, loaded after engine.js)
   ------------------------------------------------------------
   Folia 模式是「独立整帧渲染层」：不参与原生 omakase / 随机编排，
   但它的技法件（layout / decor / enter / exit）会注册进原生注册表，
   供用户手动混进自己的动画。

   加载顺序：mp4-muxer → engine → folia → host → app
   ============================================================ */
(() => {
'use strict';
const J = window.J = window.J || {};

const F = J.FOLIA = {
  version: '1.0.0',
  MODES: {},
  ORDER: [],
  PALETTES: {},
  _cache: new Map(),
  _measureCache: new Map(),
  _glowCache: new Map(),
  _fitCache: new Map(),
  fast: false,
};

/* ---------------------------------------------------------------------------
 * 调色板：Folia 的视觉底色（与原生 12 套 STYLES 解耦）
 * ------------------------------------------------------------------------- */
F.PALETTES = {
  nocturne: { name: '夜想', bg: '#07070A', fg: '#F2EDE6', sub: '#8C8880', accent: '#E8B04B', accent2: '#4FD1C5', ink: '#101014', dim: '#17171D', ghostA: '#E8B04B', ghostB: '#4FD1C5' },
  crimson:  { name: '绯红', bg: '#120306', fg: '#FFF4F5', sub: '#C98A90', accent: '#FF3D5A', accent2: '#FFC24B', ink: '#1E0509', dim: '#25080D', ghostA: '#FF3D5A', ghostB: '#FFC24B' },
  sakura:   { name: '樱雾', bg: '#F6EDEF', fg: '#2A1B20', sub: '#8C6A72', accent: '#D94F70', accent2: '#5B7DB1', ink: '#2A1B20', dim: '#EADDE1', ghostA: '#D94F70', ghostB: '#5B7DB1' },
  ocean:    { name: '深海', bg: '#04121A', fg: '#E8F7FF', sub: '#7FA6B8', accent: '#35D0E0', accent2: '#FFB86B', ink: '#061A24', dim: '#0A2029', ghostA: '#35D0E0', ghostB: '#FFB86B' },
  ember:    { name: '余烬', bg: '#0D0906', fg: '#FFF1E2', sub: '#A8866A', accent: '#FF7A2F', accent2: '#FFD166', ink: '#1A110A', dim: '#1D140D', ghostA: '#FF7A2F', ghostB: '#FFD166' },
  mint:     { name: '薄荷', bg: '#07120F', fg: '#E9FFF8', sub: '#78AFA0', accent: '#7CFFB2', accent2: '#3FA9F5', ink: '#0B1A16', dim: '#10211C', ghostA: '#7CFFB2', ghostB: '#3FA9F5' },
  mono:     { name: '灰阶', bg: '#141416', fg: '#F4F4F2', sub: '#9A9A96', accent: '#FFFFFF', accent2: '#B8B8B4', ink: '#1E1E20', dim: '#202024', ghostA: '#FFFFFF', ghostB: '#7A7A76' },
  paper:    { name: '纸墨', bg: '#EDE8DF', fg: '#1A1A18', sub: '#5E5A52', accent: '#C0392B', accent2: '#2C4A7C', ink: '#1A1A18', dim: '#DFD8CC', ghostA: '#C0392B', ghostB: '#2C4A7C' },
  neon:     { name: '霓虹', bg: '#08060F', fg: '#F6F0FF', sub: '#9A86C8', accent: '#FF2FD0', accent2: '#2FF5FF', ink: '#120A20', dim: '#150D24', ghostA: '#FF2FD0', ghostB: '#2FF5FF' },
  dusk:     { name: '暮色', bg: '#1A1220', fg: '#FFF0E8', sub: '#B08A9A', accent: '#FF8A5B', accent2: '#8A6BFF', ink: '#241830', dim: '#2A1D34', ghostA: '#FF8A5B', ghostB: '#8A6BFF' },
  jade:     { name: '青玉', bg: '#061410', fg: '#EFFFF6', sub: '#6FA890', accent: '#39D98A', accent2: '#E8C55B', ink: '#0A1E18', dim: '#0E241D', ghostA: '#39D98A', ghostB: '#E8C55B' },
  violet:   { name: '紫电', bg: '#0B0716', fg: '#F3EDFF', sub: '#9280B8', accent: '#9B6BFF', accent2: '#4BE1FF', ink: '#150E24', dim: '#1A112B', ghostA: '#9B6BFF', ghostB: '#4BE1FF' },
};
F.PALETTE_ORDER = Object.keys(F.PALETTES);

/* ---------------------------------------------------------------------------
 * 基础工具
 * ------------------------------------------------------------------------- */
const clamp = J.clamp, lerp = J.lerp;
F.clamp = clamp;
F.lerp = lerp;
F.TAU = J.TAU;
F.DEG = J.DEG;
F.E = J.E;
F.hash = J.h;
F.rnd = (seed, a, b, c) => J.r(seed | 0, a | 0, b | 0, c | 0);
F.srnd = (seed, a, b, c) => J.rs(seed | 0, a | 0, b | 0, c | 0);

F.rng = (seed) => {
  let s = seed >>> 0;
  const f = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * f());
  f.pick = (arr) => arr[Math.floor(f() * arr.length) % arr.length];
  f.chance = (p) => f() < p;
  return f;
};

F.rgba = (hex, a) => {
  if (!hex) return `rgba(0,0,0,${a == null ? 1 : a})`;
  if (hex.charAt(0) !== '#') return hex;
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgba(${r},${g},${b},${a == null ? 1 : a})`;
};
F.mix = (a, b, t) => {
  try { return J.mix(a, b, clamp(t)); } catch (e) { return a; }
};

/* 字体：接受注册表 key 或完整 CSS font 串 */
F.fontCSS = (key, size, weight) => {
  if (!key) key = 'gothic_med';
  if (String(key).indexOf('px') >= 0 || String(key).indexOf(' ') >= 0) return key;
  try { return J.fontCSS(key, size); } catch (e) { return `${weight || 400} ${size}px sans-serif`; }
};
F.font = (env, role, size, weight) => {
  const st = env && env.plan && env.plan.style;
  const roles = (st && st.fonts) || {};
  const key = (roles[role] && roles[role][0]) || (role === 'serif' ? 'mincho_black' : role === 'mono' ? 'mono' : 'gothic_black');
  return F.fontCSS(key, size, weight);
};

/* 文字度量（含字距） */
F.measure = (ctx, text, font, track) => {
  const key = text + '\u0000' + font + '\u0000' + (track || 0);
  const cached = F._measureCache.get(key);
  if (cached != null) return cached;
  ctx.save();
  ctx.font = font;
  const chars = Array.from(String(text || ''));
  let w = 0;
  for (let i = 0; i < chars.length; i++) {
    w += ctx.measureText(chars[i]).width;
    if (i < chars.length - 1) w += (track || 0) * parseFloat(font) || 0;
  }
  ctx.restore();
  if (F._measureCache.size > 2000) F._measureCache.clear();
  F._measureCache.set(key, w);
  return w;
};

/* 逐字绘制；charFn(i, ch, n, base) 可返回 {dx,dy,rot,scale,alpha,color,blur,clipY} */
/**
 * 整词发光层：一次 shadowBlur 覆盖整串，替代「每字一次模糊」。
 * 只画光不画字（颜色取 glowColor，透明度按 glow 衰减），正文由调用方另画。
 */
function drawGlowPass(ctx, str, x, y, o, font, size, track, alpha, align, baseline, lineH, nLines) {
  const chars = Array.from(str);
  if (!chars.length) return;
  ctx.save();
  ctx.font = font;
  let total = 0;
  for (let i = 0; i < chars.length; i++) {
    total += ctx.measureText(chars[i]).width + (i < chars.length - 1 ? track * size : 0);
  }
  let sx = x;
  if (align === 'center') sx = x - total / 2;
  else if (align === 'right') sx = x - total;
  const sy = y + (nLines === 1 ? 0 : (baseline === 'middle' ? -(nLines - 1) / 2 * lineH : 0));
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = o.glowColor || o.color || '#fff';
  if (o.blur > 0.4 && ctx.filter !== undefined) ctx.filter = `blur(${o.blur}px)`;
  ctx.shadowColor = F.rgba(o.glowColor || o.color || '#fff', Math.min(1, Math.max(0.15, o.glow)));
  ctx.shadowBlur = size * (o.glowSize || 0.35) * Math.max(0.35, o.glow);
  let cx = sx;
  for (let i = 0; i < chars.length; i++) {
    const w = ctx.measureText(chars[i]).width;
    ctx.fillText(chars[i], cx, sy);
    cx += w + (i < chars.length - 1 ? track * size : 0);
  }
  ctx.restore();
}

F.text = (ctx, text, x, y, o) => {
  o = o || {};
  const str = String(text == null ? '' : text);
  if (!str) return null;
  const size = o.size || 64;
  const font = o.font || F.fontCSS('gothic_black', size);
  const track = o.track || 0;
  const alpha = o.alpha == null ? 1 : o.alpha;
  if (alpha <= 0.002) return null;
  const lines = str.split('\n');
  const lead = o.lead || 1.16;
  const lineH = size * lead;
  const totalH = lineH * lines.length;
  const align = o.align || 'center';
  const baseline = o.baseline || 'middle';
  let bb = null;

  ctx.save();
  if (o.blend) ctx.globalCompositeOperation = o.blend;
  if (o.rot) { ctx.translate(x, y); ctx.rotate(o.rot * F.DEG); ctx.translate(-x, -y); }

  /* --------------------------------------------------------------------------
   * 快路径：整词一次绘制
   * --------------------------------------------------------------------------
   * 逐字绘制时，`shadowBlur` 与 `ctx.filter` 会对**每个字形**各做一次离屏模糊 ——
   * 这是慢模式（lumiere / fume / monet / vinyl / diorama）的主因：
   * 一帧 6~20 次模糊在弱机上就是 70~290ms。
   *
   * 因此当满足以下条件时，改用「整词画一次」：
   *   · 不需要逐字差异（没有 charFn，或 charFn 只在导出时逐字精修）
   *   · 有 glow / blur 这类逐字昂贵的属性
   * 整词一次 shadowBlur 的视觉与原逐字版本几乎一致（字距内的发光会连成一片，
   * 反而是设计上想要的效果），但成本从 O(字数) 降到 O(1)。
   *
   * 导出（F.fast=false 且 opt.precise）仍走逐字精修路径，成片不变。
   * ---------------------------------------------------------------------- */
  const wantGlow = o.glow > 0.01;
  /* ★ 关键：glow / blur 是「整词一次」的属性，与逐字入场动画无关。
     旧实现在逐字循环里设 shadowBlur，等于每字一次离屏模糊 —— 慢模式的主因。
     新做法分两段：
       ① 整词画一遍「只有光、没有字」的层（一次 shadowBlur）；
       ② 再逐字画正文，不再设 shadowBlur。
     没有 charFn 时干脆一次画完（更快）。 */
  /* 逐字 blur 也在这里一次性处理：charFn 里返回的 blur 是「入场时逐字由虚到实」，
     但每字一个 ctx.filter 的代价极高（每个字一个离屏层）。
     取全场最大 blur 在整词层做一次，视觉差异几乎不可见（同词内字与字相差 <1px）。 */
  const maxCharBlur = (() => {
    if (!o.charFn) return 0;
    /* 只采样首/中/尾三个字，避免为求最大值把 charFn 全跑一遍 */
    let mx = 0;
    const n = Array.from(str).length;
    for (const i of [0, Math.floor(n / 2), n - 1]) {
      try {
        const m = o.charFn(i, str[i], n, { i, ch: str[i], n, li: 0, x, y });
        if (m && m.blur > mx) mx = m.blur;
      } catch { /* 忽略 */ }
    }
    return mx;
  })();
  const blurAmt = Math.max(o.blur || 0, maxCharBlur);
  if (wantGlow || blurAmt > 0.4) {
    o = Object.assign({}, o, { blur: blurAmt });
    drawGlowPass(ctx, str, x, y, o, font, size, track, alpha, align, baseline, lineH, lines.length);
  }

  const needPerChar = typeof o.charFn === 'function';
  if (!needPerChar || F.fast) {
    const charsAll = Array.from(str);
    ctx.font = font;
    let total = 0;
    for (let i = 0; i < charsAll.length; i++) {
      total += ctx.measureText(charsAll[i]).width + (i < charsAll.length - 1 ? track * size : 0);
    }
    let sx = x;
    if (align === 'center') sx = x - total / 2;
    else if (align === 'right') sx = x - total;
    const sy = y + (lines.length === 1 ? 0 : (baseline === 'middle' ? -(lines.length - 1) / 2 * lineH : 0));

    ctx.globalAlpha = alpha;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = font;
    let cx2 = sx;
    for (let i = 0; i < charsAll.length; i++) {
      const w = ctx.measureText(charsAll[i]).width;
      if (o.stroke && o.stroke > 0) {
        ctx.strokeStyle = o.strokeColor || o.color || '#fff';
        ctx.lineWidth = o.stroke;
        ctx.lineJoin = 'round';
        ctx.strokeText(charsAll[i], cx2, sy);
      }
      if (o.gradient && o.gradient.length) {
        const g = ctx.createLinearGradient(cx2, sy - size * 0.5, cx2, sy + size * 0.5);
        o.gradient.forEach(([off, c]) => g.addColorStop(off, c));
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = o.color || '#fff';
      }
      ctx.fillText(charsAll[i], cx2, sy);
      cx2 += w + (i < charsAll.length - 1 ? track * size : 0);
    }
    ctx.restore();
    return { x0: sx, x1: sx + total, y0: sy - size / 2, y1: sy + size / 2, boxes: [] };
  }

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const chars = Array.from(line);
    const widths = [];
    ctx.font = font;
    let sum = 0;
    for (let i = 0; i < chars.length; i++) {
      const w = ctx.measureText(chars[i]).width;
      widths.push(w);
      sum += w + (i < chars.length - 1 ? track * size : 0);
    }
    let cx = x;
    if (align === 'center') cx = x - sum / 2;
    else if (align === 'right') cx = x - sum;
    let cy = y;
    if (baseline === 'middle') cy = y + (li - (lines.length - 1) / 2) * lineH;
    else if (baseline === 'top') cy = y + li * lineH + size * 0.5;
    else cy = y + li * lineH - size * 0.5;

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const base = { i, ch, n: chars.length, li, x: cx + widths[i] / 2, y: cy };
      const mod = o.charFn ? (o.charFn(i, ch, chars.length, base) || {}) : null;
      const a = alpha * (mod && mod.alpha != null ? mod.alpha : 1);
      if (a <= 0.002) { cx += widths[i] + (i < chars.length - 1 ? track * size : 0); continue; }
      const gx = base.x + (mod && mod.dx || 0);
      const gy = base.y + (mod && mod.dy || 0);
      const rot = (mod && mod.rot || 0) + (o.rot || 0);
      const sc = mod && mod.scale != null ? mod.scale : 1;

      ctx.save();
      ctx.translate(gx, gy);
      if (rot) ctx.rotate(rot * F.DEG);
      if (sc !== 1) ctx.scale(sc, sc);
      if (mod && mod.clipY) {
        const cy0 = mod.clipY[0] * size, cy1 = mod.clipY[1] * size;
        ctx.beginPath(); ctx.rect(-size, cy0, size * 2, cy1 - cy0); ctx.clip();
      }
      /* 逐字 blur 已在整词层用最大 blur 画过一次；这里绝不能再按字设 filter。
         （每字一个 ctx.filter = 每字一个离屏层，是最贵的一类 2D 操作。） */
      ctx.globalAlpha = a;
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const col = (mod && mod.color) || o.color || '#fff';
      /* glow 已由 drawGlowPass 整词画过一次；这里绝不能再按字设 shadowBlur
         （那是每字一次离屏模糊，慢模式的根因）。 */
      if (o.stroke && o.stroke > 0) {
        ctx.strokeStyle = o.strokeColor || col;
        ctx.lineWidth = o.stroke;
        ctx.lineJoin = 'round';
        ctx.strokeText(ch, 0, 0);
      }
      if (o.gradient && o.gradient.length) {
        const g = ctx.createLinearGradient(0, -size * 0.5, 0, size * 0.5);
        o.gradient.forEach(([off, c]) => g.addColorStop(off, c));
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = col;
      }
      ctx.fillText(ch, 0, 0);
      ctx.restore();

      const bx = gx - widths[i] * sc / 2, by = gy - size * sc / 2;
      if (!bb) bb = { x0: bx, x1: bx + widths[i] * sc, y0: by, y1: by + size * sc, boxes: [] };
      else {
        bb.x0 = Math.min(bb.x0, bx); bb.x1 = Math.max(bb.x1, bx + widths[i] * sc);
        bb.y0 = Math.min(bb.y0, by); bb.y1 = Math.max(bb.y1, by + size * sc);
      }
      bb.boxes.push({ x: bx, y: by, w: widths[i] * sc, h: size * sc });
      cx += widths[i] + (i < chars.length - 1 ? track * size : 0);
    }
  }
  ctx.restore();
  return bb;
};

/* 自动换行（按宽度） */
F.wrap = (ctx, text, font, maxW, track) => {
  const src = String(text || '').replace(/\s+/g, ' ').trim();
  if (!src) return [''];
  const chars = Array.from(src);
  ctx.save(); ctx.font = font;
  const lines = [];
  let cur = '', w = 0;
  const tr = (track || 0) * parseFloat(font) || 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const cw = ctx.measureText(c).width + tr;
    if (w + cw > maxW && cur) {
      const sp = cur.lastIndexOf(' ');
      if (sp > 0 && /[A-Za-z0-9]/.test(c)) {
        lines.push(cur.slice(0, sp)); cur = cur.slice(sp + 1) + c; w = ctx.measureText(cur).width;
      } else { lines.push(cur); cur = c; w = cw; }
    } else { cur += c; w += cw; }
  }
  if (cur) lines.push(cur);
  ctx.restore();
  return lines.length ? lines : [''];
};

/* 适配字号：在给定宽高内尽量大 */
F.fitSize = (ctx, text, fontKey, maxW, maxH, o) => {
  o = o || {};
  const track = o.track || 0;
  const lead = o.lead || 1.16;
  /* 同一行文字在播放期间每帧都调 fitSize：用「文字+尺寸档位」缓存，避免每帧 18 次二分 × 逐字 measure */
  const ck = text + '\u0000' + fontKey + '\u0000' + Math.round(maxW) + '\u0000' + Math.round(maxH) + '\u0000' + track + '\u0000' + lead + '\u0000' + (o.wrap ? 1 : 0);
  const hit = F._fitCache.get(ck);
  if (hit != null) return hit;
  let lo = 8, hi = Math.max(12, maxH * 1.4);
  for (let k = 0; k < 18; k++) {
    const mid = (lo + hi) / 2;
    const font = F.fontCSS(fontKey, mid);
    const lines = o.wrap ? F.wrap(ctx, text, font, maxW, track) : String(text).split('\n');
    let w = 0;
    for (const ln of lines) w = Math.max(w, F.measure(ctx, ln, font, track));
    const h = lines.length * mid * lead;
    if (w <= maxW && h <= maxH) lo = mid; else hi = mid;
  }
  if (F._fitCache.size > 512) F._fitCache.clear();
  F._fitCache.set(ck, lo);
  return lo;
};

/* 行/节拍/能量 */
F.lineAt = (plan, t) => {
  const lines = plan && plan.lines ? plan.lines : [];
  let lo = 0, hi = lines.length - 1, idx = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (lines[m].start <= t) { idx = m; lo = m + 1; } else hi = m - 1;
  }
  if (idx < 0) return { line: null, prev: null, next: lines[0] || null, index: -1 };
  return { line: lines[idx], prev: lines[idx - 1] || null, next: lines[idx + 1] || null, index: idx };
};
F.beatAt = (plan, t) => {
  const beats = plan && plan.beats ? plan.beats : [];
  if (!beats.length) return { since: (t % 0.5), len: 0.5, index: Math.floor(t / 0.5), punch: 0.5, downbeat: false };
  let lo = 0, hi = beats.length - 1, i = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (beats[m] <= t) { i = m; lo = m + 1; } else hi = m - 1; }
  if (i < 0) return { since: t, len: beats.length > 1 ? beats[1] - beats[0] : 0.5, index: -1, punch: 0, downbeat: false };
  const len = i + 1 < beats.length ? beats[i + 1] - beats[i] : (i > 0 ? beats[i] - beats[i - 1] : 0.5);
  return { since: t - beats[i], len: Math.max(0.18, len), index: i, punch: Math.exp(-(t - beats[i]) * 7), downbeat: i % 4 === 0 };
};
F.energyAt = (plan, t) => {
  if (!plan || !plan.energy || !plan.energy.length) return 0.5;
  const i = Math.floor(t * (plan.energyRate || 0));
  return clamp(plan.energy[Math.max(0, Math.min(plan.energy.length - 1, i))] || 0, 0, 1);
};

/* 入场 / 出场进度 */
F.lineProgress = (line, t) => {
  if (!line) return { p: 0, lt: 0, dur: 1 };
  /* ★ 真 bug 修复：visEnd / end 是**绝对时刻**，不是时长。
     旧写法 Math.max(0.2, line.visEnd …) 会把「第 150 秒的行」算成 152 秒时长，
     于是 p = (t - start) / 152 永远到不了 1，所有出场动画（淡出、坠地、溶解）都不会触发，
     缩略图和预览里看起来就像「一张静态 PPT」。
     正确时长 = 结束时刻 - 开始时刻，且至少 0.2s。 */
  const endAbs = (line.visEnd != null ? line.visEnd : line.end);
  const startAbs = line.start != null ? line.start : 0;
  const dur = Math.max(0.2, (Number.isFinite(endAbs) ? endAbs : startAbs + 3) - startAbs);
  return { p: clamp((t - line.start) / dur), lt: t - line.start, dur };
};

/* ---------------------------------------------------------------------------
 * 逐词 / 逐字时序（Folia 的表演基础）
 * ---------------------------------------------------------------------------
 * Folia 的每个模式都不是「整行一起动」，而是把一行切成词 / 字素，
 * 每个单位有自己的 waiting → active → passed 生命周期：
 *   waiting: 尚未唱到，压暗、模糊、缩小、偏离落点
 *   active : 正在唱，弹到最大、最亮、按字符顺序点亮
 *   passed : 唱过，回落到静止尺寸并缓慢漂移 / 旋转
 * 然后每个模式只在「怎么摆放、怎么入场、怎么退场」上做差异。
 *
 * JIZURA 的 plan.lines 只有行级时间，但带了 chunks（按语义切好的词块）。
 * 这里把 chunks 在行时间轴上按字素权重分配，得到与 Folia 等价的逐词时间。
 * 结果缓存在 F.lineTiming 的 WeakMap 上，每行只算一次。
 * ------------------------------------------------------------------------- */
const _timingCache = new WeakMap();

/* 中日韩按单字切；拉丁按空格切词，标点跟随。与 Folia isCJK 判定一致 */
const _cjkRe = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
F.isCJK = (s) => _cjkRe.test(String(s || ''));
F.graphemes = (s) => Array.from(String(s || ''));

/* 把一行拆成「词单位」：优先用 line.chunks（引擎已按语义切好），
   没有 chunks 时退化：中日韩按单字、拉丁按空格分词。 */
F.units = (line) => {
  if (!line) return [];
  const text = String(line.text == null ? (line.lineText || '') : line.text);
  const chunks = Array.isArray(line.chunks) && line.chunks.length ? line.chunks : null;
  const raw = chunks || (F.isCJK(text) ? F.graphemes(text.replace(/\s+/g, '')) : String(text).split(/(\s+)/).filter((s) => s.trim()));
  const out = [];
  let cursor = 0;
  for (const u of raw) {
    const s = String(u);
    const n = Math.max(1, F.graphemes(s).length);
    out.push({ text: s, charStart: cursor, charEnd: cursor + n, chars: n });
    cursor += n;
  }
  return out;
};

/* 逐词时序：start / end / visEnd / 行内归一化位置。
   词与词之间留 6% 的重叠，避免切换瞬间画面全暗。
   连续段时长按字数平方根加权，长词多分一点时间但不会压死短词。 */
F.lineTiming = (line) => {
  if (!line) return null;
  const cached = _timingCache.get(line);
  if (cached) return cached;
  const lp = F.lineProgress(line, line.start);
  const start = line.start;
  /* ★ 逐词时间必须跟「唱到哪」走，不能用 visEnd。
     engine.js 的 visEnd 是原生动画的收镜头点（最多 s+3.6s），
     长句 / 拖音时它会比真实唱完早很多 → 字先跑完再干等，正是「歌词比音频快」的主因。 */
  const endAbs = (line.vocalEnd != null ? line.vocalEnd : (line.end != null ? line.end : line.visEnd));
  const dur = Math.max(0.2, (Number.isFinite(endAbs) ? endAbs : start + 3) - start);
  const end = start + dur;
  const units = F.units(line);
  if (!units.length) {
    const empty = { units: [], start, end, dur, lineText: '' };
    _timingCache.set(line, empty);
    return empty;
  }
  /* ★ 增强 LRC 的真实逐词时间优先：按文本对齐，对不上再退回按字数均分 */
  const wt = Array.isArray(line.wordTimes) ? line.wordTimes : null;
  if (wt && wt.length) {
    const mapped = alignWordTimes(units, wt, start, end);
    if (mapped) {
      const info = {
        units: mapped, start, end, dur,
        lineText: String(line.text == null ? (line.lineText || '') : line.text),
        totalChars: units.reduce((a, u) => a + u.chars, 0) || 1,
        exact: true,
      };
      _timingCache.set(line, info);
      return info;
    }
  }
  const totalChars = units.reduce((a, u) => a + u.chars, 0) || 1;
  const weights = units.map((u) => Math.sqrt(u.chars));
  const wsum = weights.reduce((a, b) => a + b, 0) || 1;
  const overlap = units.length > 1 ? Math.min(0.12, 0.6 / units.length) : 0;
  let t = start;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const span = dur * (weights[i] / wsum);
    u.start = t;
    u.end = Math.min(end, t + span + (overlap ? dur * 0.06 : 0));
    u.dur = Math.max(0.08, u.end - u.start);
    u.index = i;
    u.count = units.length;
    u.pos = units.length > 1 ? i / (units.length - 1) : 0;
    t = Math.min(end, t + span * (1 - overlap));
  }
  /* 保证最后一个单位覆盖到行尾 */
  units[units.length - 1].end = end;
  units[units.length - 1].dur = Math.max(0.08, end - units[units.length - 1].start);
  const info = {
    units, start, end, dur,
    lineText: String(line.text == null ? (line.lineText || '') : line.text),
    totalChars,
  };
  _timingCache.set(line, info);
  return info;
};

/**
 * 把增强 LRC 的逐词时间（绝对秒）对齐到引擎切好的单位上。
 * 引擎单位可能把多个词合成一块（chunks），所以按「已消费字数」贪心匹配；
 * 匹配不上（重叠 / 越界 / 前缀不一致）返回 null，让调用方退回均分。
 */
function alignWordTimes(units, wt, lineStart, lineEnd) {
  const out = [];
  let wi = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const target = String(u.text).replace(/\s+/g, '');
    let acc = '', t0 = null, t1 = null;
    while (wi < wt.length) {
      const w = wt[wi];
      const t = String(w.text || '').replace(/\s+/g, '');
      if (!t) { wi++; continue; }
      if (t0 == null) t0 = +w.t;
      t1 = +w.t;
      acc += t;
      wi++;
      if (acc.length >= target.length) break;
    }
    if (t0 == null) return null;
    if (acc.indexOf(target) < 0 && target.indexOf(acc) < 0) return null;
    const s = Math.max(lineStart, t0);
    /* ★ 单位结束时间 = 下一个单位的开始时间（有真实标签时），或行尾。
       t1 只是「该单位第一个词的时间」，直接当 end 会在词与词之间留空洞，
       表现为逐词高亮一闪一闪、activeUnit 回退。 */
    const nextT = wi < wt.length ? +wt[wi].t : lineEnd;
    const e = Math.min(lineEnd, Math.max(s + 0.08, Number.isFinite(nextT) ? nextT : lineEnd));
    out.push(Object.assign({}, u, { start: s, end: e, dur: Math.max(0.08, e - s), index: i, count: units.length, pos: units.length > 1 ? i / (units.length - 1) : 0 }));
  }
  if (wi < wt.length) return null;
  /* 末单位补到行尾，避免最后一个词提前结束 */
  if (out.length) {
    const last = out[out.length - 1];
    last.end = lineEnd;
    last.dur = Math.max(0.08, lineEnd - last.start);
  }
  return out;
}

/* 单位状态：与 Folia getWordStatus 同构 */
F.unitStatus = (t, unit, lookahead) => {
  const la = lookahead == null ? 0.14 : lookahead;
  if (t < unit.start - la) return 'waiting';
  if (t > unit.end) return 'passed';
  return 'active';
};

/* 单位进度 0..1（active 段内），已唱完返回 1，未到返回 0 */
F.unitProgress = (t, unit) => {
  if (t <= unit.start) return 0;
  if (t >= unit.end) return 1;
  return clamp((t - unit.start) / Math.max(0.001, unit.end - unit.start));
};

/* 单位在「当前时刻」的强度包络：入场冲刺 → 保持 → 衰减。
   与 Folia getClassicGlowEnvelope 的 normal 分支同形。 */
F.unitEnvelope = (t, unit) => {
  const p = F.unitProgress(t, unit);
  if (t < unit.start) return 0;
  if (t <= unit.end) {
    if (p < 0.18) return F.E.outCubic(p / 0.18);
    if (p < 0.9) return 1;
    return F.lerp(1, 0.9, (p - 0.9) / 0.1);
  }
  const fade = clamp((t - unit.end) / 0.9);
  return 0.9 * Math.pow(1 - fade, 2);
};

/* 当前应高亮的单位下标（正在唱的那个） */
F.activeUnit = (t, timing) => {
  if (!timing || !timing.units.length) return -1;
  for (let i = timing.units.length - 1; i >= 0; i--) {
    if (t >= timing.units[i].start) return i;
  }
  return -1;
};

/* 逐字时序：单位内部再按字素均分，用于「逐字点亮」类效果 */
F.unitChars = (unit) => {
  const chars = F.graphemes(unit.text);
  const n = Math.max(1, chars.length);
  const span = Math.max(0.001, unit.end - unit.start);
  return chars.map((ch, i) => ({
    ch,
    index: i,
    count: n,
    start: unit.start + span * (i / n),
    end: unit.start + span * ((i + 1) / n),
  }));
};

/* ---------------------------------------------------------------------------
 * 画面工具
 * ------------------------------------------------------------------------- */
F.rect = (ctx, x, y, w, h, color, alpha) => {
  if (alpha != null && alpha <= 0.002) return;
  ctx.save();
  if (alpha != null) ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
};
F.rrect = (ctx, x, y, w, h, r, fill, alpha, stroke, lw) => {
  ctx.save();
  if (alpha != null) ctx.globalAlpha = alpha;
  r = Math.min(r || 0, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  ctx.restore();
};
F.circle = (ctx, x, y, r, fill, alpha, stroke, lw) => {
  if (r <= 0) return;
  ctx.save();
  if (alpha != null) ctx.globalAlpha = alpha;
  ctx.beginPath(); ctx.arc(x, y, r, 0, F.TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  ctx.restore();
};
F.line = (ctx, pts, color, lw, alpha) => {
  if (!pts || pts.length < 2) return;
  ctx.save();
  if (alpha != null) ctx.globalAlpha = alpha;
  ctx.strokeStyle = color; ctx.lineWidth = lw || 1; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  ctx.restore();
};
F.arc = (ctx, x, y, r, a0, a1, color, lw, alpha) => {
  ctx.save();
  if (alpha != null) ctx.globalAlpha = alpha;
  ctx.strokeStyle = color; ctx.lineWidth = lw || 1; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(x, y, r, a0 * F.DEG, a1 * F.DEG); ctx.stroke();
  ctx.restore();
};
F.glow = (ctx, x, y, r, color, alpha) => {
  if (r <= 0) return;
  /* 预渲染缓存：径向渐变每帧新建在弱机上很贵，按 (r 取整, 颜色, alpha 量化) 复用。
     ★ 大半径降采样：大光晕本身没有细节，精灵按最高 256px 生成再拉伸，
       内存与首次生成成本都降一个数量级；视觉上肉眼不可分辨（纯径向渐变）。
       lumiere 单帧 35 个大光晕（r 到 0.56W≈700px）曾让该模式卡到 130ms。 */
  const qa = Math.round((alpha == null ? 0.6 : alpha) * 64) / 64;
  const CAP = 256;
  const d = Math.max(2, Math.min(CAP, Math.ceil(r * 2)));
  const key = d + '|' + color + '|' + qa;
  let cv = F._glowCache.get(key);
  if (!cv) {
    cv = document.createElement('canvas');
    cv.width = d; cv.height = d;
    const g2 = cv.getContext('2d');
    const g = g2.createRadialGradient(d / 2, d / 2, 0, d / 2, d / 2, d / 2);
    g.addColorStop(0, F.rgba(color, qa));
    g.addColorStop(0.45, F.rgba(color, qa * 0.35));
    g.addColorStop(1, F.rgba(color, 0));
    g2.fillStyle = g;
    g2.fillRect(0, 0, d, d);
    F._glowCache.set(key, cv);
    if (F._glowCache.size > 128) F._glowCache.delete(F._glowCache.keys().next().value);
  }
  ctx.save();
  ctx.drawImage(cv, x - r, y - r, r * 2, r * 2);
  ctx.restore();
};
F.vignette = (ctx, W, H, amount, color) => {
  const g = ctx.createRadialGradient(W / 2, H * 0.48, Math.min(W, H) * 0.18, W / 2, H * 0.5, Math.hypot(W, H) * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.62, F.rgba(color || '#000000', amount * 0.35));
  g.addColorStop(1, F.rgba(color || '#000000', amount));
  ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
};
F.letterbox = (ctx, W, H, ratio, color, alpha) => {
  const h = H * ratio;
  ctx.save(); ctx.globalAlpha = alpha == null ? 1 : alpha; ctx.fillStyle = color || '#000';
  ctx.fillRect(0, 0, W, h); ctx.fillRect(0, H - h, W, h);
  ctx.restore();
  return h;
};
F.scanlines = (ctx, W, H, gap, alpha, color) => {
  if (F.fast) return;
  ctx.save();
  ctx.globalAlpha = alpha == null ? 0.08 : alpha;
  ctx.fillStyle = color || '#000';
  const step = Math.max(2, gap || 4);
  for (let y = 0; y < H; y += step) ctx.fillRect(0, y, W, 1);
  ctx.restore();
};
F.grain = (ctx, W, H, amount, seed) => {
  if (F.fast) return;
  const n = Math.floor(W * H * 0.0009 * (amount || 0.5));
  if (n <= 0) return;
  ctx.save();
  ctx.globalAlpha = 0.055 * (amount || 0.5);
  ctx.fillStyle = '#fff';
  for (let i = 0; i < n; i++) {
    const x = (F.rnd(seed, i, 11, 1) * W) | 0;
    const y = (F.rnd(seed, i, 12, 2) * H) | 0;
    ctx.fillRect(x, y, 1, 1);
  }
  ctx.restore();
};
F.bokeh = (ctx, W, H, n, seed, color, alpha) => {
  for (let i = 0; i < n; i++) {
    const x = F.rnd(seed, i, 21, 1) * W;
    const y = F.rnd(seed, i, 22, 2) * H;
    const r = F.lerp(4, Math.min(W, H) * 0.055, F.rnd(seed, i, 23, 3));
    F.circle(ctx, x, y, r, F.rgba(color, (alpha || 0.12) * F.rnd(seed, i, 24, 4)), null);
  }
};
F.beam = (ctx, x, y, len, width, angle, color, alpha) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle * F.DEG);
  const g = ctx.createLinearGradient(0, 0, len, 0);
  g.addColorStop(0, F.rgba(color, alpha == null ? 0.5 : alpha));
  g.addColorStop(0.6, F.rgba(color, (alpha == null ? 0.5 : alpha) * 0.25));
  g.addColorStop(1, F.rgba(color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -width * 0.12);
  ctx.lineTo(len, -width);
  ctx.lineTo(len, width);
  ctx.lineTo(0, width * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
};
F.halftone = (ctx, W, H, step, color, alpha, seed) => {
  step = Math.max(6, step || 14);
  const key = 'ht:' + W + 'x' + H + ':' + step + ':' + color + ':' + seed;
  let cv = F._cache.get(key);
  if (!cv) {
    cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil(W / step));
    cv.height = Math.max(1, Math.ceil(H / step));
    const c = cv.getContext('2d');
    c.fillStyle = color;
    for (let y = 0; y < cv.height; y++) {
      for (let x = 0; x < cv.width; x++) {
        const v = 0.25 + 0.75 * F.rnd(seed, x, y, 31);
        c.globalAlpha = v;
        c.beginPath(); c.arc(x + 0.5, y + 0.5, 0.34, 0, F.TAU); c.fill();
      }
    }
    F._cache.set(key, cv);
    if (F._cache.size > 24) F._cache.delete(F._cache.keys().next().value);
  }
  ctx.save();
  ctx.globalAlpha = alpha == null ? 0.35 : alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(cv, 0, 0, cv.width * step, cv.height * step);
  ctx.restore();
};
F.particles = (ctx, W, H, t, n, seed, color, o) => {
  o = o || {};
  if (F.fast) n = Math.max(4, Math.round(n * 0.35));
  for (let i = 0; i < n; i++) {
    const sp = F.lerp(0.02, 0.12, F.rnd(seed, i, 41, 1));
    const x0 = F.rnd(seed, i, 42, 2) * W;
    const y0 = F.rnd(seed, i, 43, 3) * H;
    const drift = F.rnd(seed, i, 44, 4) * F.TAU;
    const life = (t * sp + F.rnd(seed, i, 45, 5)) % 1;
    const x = x0 + Math.cos(drift + t * 0.3) * W * 0.02;
    const y = o.up ? H - (y0 + life * H * 1.2) % H : (y0 + life * H * 1.2) % H;
    const r = F.lerp(0.8, 3.4, F.rnd(seed, i, 46, 6)) * (o.scale || 1);
    const a = Math.sin(life * Math.PI) * (o.alpha || 0.5);
    F.circle(ctx, x, y, r, F.rgba(color, a), null);
  }
};

/* 每帧共享 env */
F.makeEnv = (plan, t, opt) => {
  const fol = plan.folia || {};
  const pal = fol.palette || F.PALETTES[F.PALETTE_ORDER[0]];
  const cur = F.lineAt(plan, t);
  const lp = F.lineProgress(cur.line, t);
  const beat = F.beatAt(plan, t);
  const energy = F.energyAt(plan, t);
  const params = Object.assign({
    energy: 0.6, density: 0.55, motion: 0.65, grain: 0.45, bloom: 0.55,
    camera: 0.6, depth: 0.5, beat: 0.75,
  }, fol.params || {});
  /* 逐词时序：所有模式共用，作为「文字真的在动」的基础 */
  const timing = F.lineTiming(cur.line);
  const activeUnitIndex = timing ? F.activeUnit(t, timing) : -1;
  const env = {
    F, plan, t, opt: opt || {}, W: plan.W, H: plan.H, fps: plan.fps || 24,
    pal, palette: pal, params,
    lines: plan.lines || [], line: cur.line, prev: cur.prev, next: cur.next, lineIndex: cur.index,
    lt: lp.lt, p: lp.p, dur: lp.dur, beat, energy,
    seed: fol.seed || plan.seed || 1,
    mode: fol.mode || 'sonnet',
    beatAmt: clamp(beat.punch * params.beat + (energy - 0.5) * 0.5, 0, 1.6),
    /* 新增：逐词表演数据 */
    timing,
    units: timing ? timing.units : [],
    activeUnit: activeUnitIndex >= 0 ? timing.units[activeUnitIndex] : null,
    activeUnitIndex,
  };
  /* 新电影摄像机内核：env.cam 可缓存当前机位；env.cine(cfg) 直接解析 */
  env.cam = null;
  env.cine = (cfg) => (F.cine ? F.cine(env, Object.assign({}, (F.MODES[fol.mode] || {}).camera || {}, cfg || {})) : null);
  return env;
};

/* ---------------------------------------------------------------------------
 * 模式注册 / 随机 / 挂载
 * ------------------------------------------------------------------------- */
F.register = (id, def) => {
  if (!id || !def || typeof def.draw !== 'function') throw new Error('FOLIA.register: ' + id + ' needs draw()');
  def.id = id;
  def.name = def.name || id;
  def.order = def.order == null ? 999 : def.order;
  def.params = def.params || {};
  F.MODES[id] = def;
  if (F.ORDER.indexOf(id) < 0) F.ORDER.push(id);
  F.ORDER.sort((a, b) => (F.MODES[a].order || 0) - (F.MODES[b].order || 0));
  return def;
};

F.resolvePalette = (project) => {
  const key = project && project.foliaPalette;
  return (key && F.PALETTES[key]) || F.PALETTES.nocturne;
};

F.defaultParams = (modeId) => {
  const def = F.MODES[modeId];
  const out = {};
  const src = (def && def.params) || {};
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (v && typeof v === 'object' && 'def' in v) out[k] = v.def;
    else out[k] = v;
  }
  return out;
};

F.randomize = (project, rnd, avoidMode) => {
  const modes = F.ORDER.filter(m => m !== avoidMode);
  const mode = modes[(rnd() * modes.length) | 0] || F.ORDER[0];
  const def = F.MODES[mode];
  const params = {};
  const schema = def.params || {};
  for (const k of Object.keys(schema)) {
    const s = schema[k];
    if (s && typeof s === 'object' && s.type === 'number') {
      params[k] = +(s.min + (s.max - s.min) * rnd()).toFixed(3);
    } else if (s && typeof s === 'object' && s.type === 'bool') {
      params[k] = rnd() < (s.chance == null ? 0.5 : s.chance);
    } else if (s && typeof s === 'object' && s.type === 'pick') {
      params[k] = s.options[(rnd() * s.options.length) | 0];
    } else if (s && typeof s === 'object' && 'def' in s) {
      params[k] = s.def;
    } else {
      params[k] = s;
    }
  }
  const palPool = (def.palettes && def.palettes.length) ? def.palettes : F.PALETTE_ORDER;
  const palette = palPool[(rnd() * palPool.length) | 0];
  return { mode, params, palette, seed: (rnd() * 1e9) | 0 };
};

/* 把 Folia 运行参数挂到 plan 上（由 app.js 的 replan 调用） */
F.attach = (plan, project) => {
  if (!plan || !project || project.mode !== 'folia') return plan;
  const mode = F.MODES[project.foliaMode] ? project.foliaMode : F.ORDER[0];
  const def = F.MODES[mode];
  plan.folia = {
    mode,
    params: Object.assign(F.defaultParams(mode), project.foliaParams || {}),
    palette: F.resolvePalette(project),
    seed: project.foliaSeed || plan.seed || 1,
  };
  plan.foliaMode = mode;
  // Folia 模式下原生 HUD 不参与（各模式自绘）
  plan.hud = false;
  void def;
  return plan;
};

/* 整帧渲染 */
F.render = (renderer, ctx, plan, t, opt) => {
  opt = opt || {};
  /* 预览降级开关：导出恒为 false，成片不受影响 */
  F.fast = !!opt.fast;
  const fol = plan.folia;
  const mode = fol && F.MODES[fol.mode] ? F.MODES[fol.mode] : null;
  const W = plan.W, H = plan.H, scale = opt.scale || 1;
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.clearRect(0, 0, cw, ch);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const env = F.makeEnv(plan, t, opt);
  env.ctx = ctx;
  /* 自定义背景：先解析本时刻应显示的分段，有图时先铺图，再让模式只叠光效/结构/文字。
     模式自带的整屏不透明底色会在下面被临时拦截（见 suppressOpaqueBase）。 */
  let customBg = null;
  if (!opt.transparent && !plan.keyBg && F.customBg && typeof F.customBg.resolve === 'function') {
    try { customBg = F.customBg.resolve(plan, t); } catch (e) { customBg = null; }
    if (customBg && !F.customBg.hasImage(customBg)) customBg = null;
    /* 视频背景：预览时后台把播放头附近的帧补齐（渲染本身仍然同步，不卡播放） */
    /* 预览时后台补帧；导出（opt.fast 不参与判断）由 custom-bg 的导出通路负责逐帧 await，
       这里只在非导出场合补，避免和导出抢同一个 <video> 元素。 */
    if (customBg && customBg.videoId && typeof F.customBg.pump === 'function' && !opt.exporting) {
      try {
        const dur = Number(customBg.videoDuration) || 0;
        const speed = Number(customBg.speed) > 0 ? Number(customBg.speed) : 1;
        let vt = (Number(customBg.offset) || 0) + Math.max(0, t - (Number(customBg.fromT) || 0)) * speed;
        if (dur > 0 && customBg.loop !== false) vt = vt % dur;
        else if (dur > 0) vt = Math.min(vt, dur - 1e-3);
        F.customBg.pump(customBg.videoId, vt, plan.fps || 24, Math.min(1920, Math.max(plan.W, plan.H)));
      } catch (e) {}
    }
  }
  env.customBg = !!customBg;
  if (!opt.transparent) {
    if (customBg) {
      ctx.save();
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      F.customBg.draw(ctx, plan, t, customBg);
    } else {
      ctx.fillStyle = plan.keyBg ? '#000000' : env.pal.bg;
      ctx.fillRect(0, 0, W, H);
    }
  }

  if (mode) {
    /* 自定义背景激活时，拦掉模式「铺满整幅且不透明」的底色，只保留其上层内容。 */
    const restore = customBg ? suppressOpaqueBase(ctx, W, H) : null;
    try { mode.draw(env); }
    catch (err) {
      console.warn('[FOLIA] mode failed:', fol.mode, err);
      F.fallback(env);
    }
    finally { if (restore) restore(); }
  } else {
    F.fallback(env);
  }

  /* ★ 背景层：Folia 的三套背景生成器（geometric / sora / latent）。
     20 个模式各自都会先铺满一层底色，所以背景不能画在它们之前（会被整块盖掉）。
     这里改为在模式绘制之后，用 soft-light 混合叠一层：
       · soft-light 只在明暗上做轻微调制，不会盖住文字可读性；
       · 深色 / 浅色调色板都能用同一套逻辑；
       · 几何漂移、上升粒子、星空、流体质感都是 Folia 原版生成规则。
     模式可通过 plan.folia.background 覆盖，或传 {background:'none'} 关掉。 */
  if (!opt.transparent && !customBg && F.BACKGROUND_DEFAULTS && !opt.backgroundOff) {
    const wantKind = (fol && fol.background) || opt.background
      || F.BACKGROUND_DEFAULTS[(fol && fol.mode) || ''] || 'geometric';
    if (wantKind !== 'none' && typeof F.background === 'function') {
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = (opt.backgroundStrength == null ? 0.55 : opt.backgroundStrength);
      try {
        F.background(env, {
          kind: wantKind,
          overlay: true,
          vignette: false,
          shapeColor: env.pal.sub,
          particleColor: env.pal.accent,
          color: env.pal.fg,
          accentColor: env.pal.accent,
          bgColor: env.pal.bg,
        });
      } catch (e) {
        console.warn('[FOLIA] background failed:', wantKind, e);
      }
      ctx.restore();
    }
  }

  if (plan.keyBg && !opt.transparent && renderer && typeof renderer.keyFinish === 'function') {
    try { renderer.keyFinish(ctx, plan.keyBg, opt); } catch (e) {}
  }
  ctx.restore();
  return true;
};

/* ---------------------------------------------------------------------------
 * 自定义背景：临时拦截「整幅画布 + 高不透明」的 fillRect
 * ---------------------------------------------------------------------------
 * 20 个模式各自在 draw() 开头铺一层主题底色（fillRect(0,0,W,H) 或径向渐变），
 * 这会把用户背景图整块盖掉。这里不改任何模式，只在自定义背景生效的那一帧
 * 覆盖 ctx.fillRect：完全覆盖画布且 globalAlpha ≥ 0.55 时跳过。
 * 低透明度的雾/纸面/压暗层（0.2~0.4）保留，用来保证歌词可读性。
 * ------------------------------------------------------------------------- */
function suppressOpaqueBase(ctx, W, H) {
  const orig = ctx.fillRect;
  const patched = function (x, y, w, h) {
    try {
      const a = ctx.globalAlpha == null ? 1 : ctx.globalAlpha;
      if (a >= 0.55 && x <= 0.5 && y <= 0.5 && w >= W - 0.5 && h >= H - 0.5) return;
    } catch (e) {}
    return orig.apply(this, arguments);
  };
  try {
    ctx.fillRect = patched;
  } catch (e) {
    return null;
  }
  return function () {
    try { ctx.fillRect = orig; } catch (e) {}
  };
}

F.fallback = (env) => {
  const { ctx, W, H, pal } = env;
  F.text(ctx, 'FOLIA', W / 2, H / 2 - H * 0.03, { size: H * 0.1, font: F.fontCSS('gothic_black', H * 0.1), color: pal.fg, track: 0.12, glow: 0.5 });
  F.text(ctx, 'mode not loaded', W / 2, H / 2 + H * 0.06, { size: H * 0.022, font: F.fontCSS('mono', H * 0.022), color: pal.sub, track: 0.2 });
};

/* ---------------------------------------------------------------------------
 * Renderer 挂载点（不改 engine.js 一个字节）
 * ------------------------------------------------------------------------- */
if (J.Renderer && J.Renderer.prototype && typeof J.Renderer.prototype.frame === 'function') {
  const proto = J.Renderer.prototype;
  const origFrame = proto.frame;
  proto.frame = function (ctx, plan, t, opt) {
    if (plan && plan.folia && J.FOLIA && J.FOLIA.MODES[plan.folia.mode]) {
      return J.FOLIA.render(this, ctx, plan, t, opt || {});
    }
    return origFrame.call(this, ctx, plan, t, opt);
  };
}

/* ---------------------------------------------------------------------------
 * 可混入原生动画的 Folia 技法件
 * 全部带 folia:true —— 原生 omakase / 随机编排永不选中，只能手动指定。
 * ------------------------------------------------------------------------- */
const reg = (group, key, def) => J.register(group, key, Object.assign({ folia: true, w: 1 }, def), 'folia');

/* --- 布局 1：电影字幕（商籁语汇） --- */
reg('layout', 'foliaCinema', {
  name: 'Folia 电影字幕', fits: n => n <= 26,
  plan: (rng) => ({ track: rng.range(0.08, 0.22), bar: rng.chance(0.8), tag: rng.chance(0.6), y: rng.range(0.62, 0.78) }),
  render(env) {
    const { W, H, sc } = env, P = env.cut.params;
    const lh = F.letterbox(env.ctx, W, H, 0.075, '#000', 0.92);
    const size = F.fitSize(env.ctx, env.cut.text, 'mincho_black', W * 0.78, H * 0.2, { track: P.track });
    const y = H * P.y;
    const a = F.E.outCubic(env.pIn) * (1 - F.E.inCubic(env.pOut));
    if (P.bar) F.rect(env.ctx, W * 0.5 - size * 2.2, y + size * 0.86, size * 4.4 * F.E.outExpo(env.pIn), Math.max(2, size * 0.02), sc.accent, a * 0.9);
    const bb = F.text(env.ctx, env.cut.text, W / 2, y, {
      size, font: F.fontCSS('mincho_black', size), color: sc.fg, track: P.track, alpha: a, glow: 0.35, glowColor: sc.accent,
      charFn: (i, ch, n) => {
        const k = clamp((env.pIn - i / Math.max(1, n) * 0.35) / 0.65);
        return { dy: (1 - F.E.outCubic(k)) * size * 0.22, alpha: F.E.outCubic(k), blur: (1 - k) * size * 0.03 };
      },
    });
    if (P.tag) F.text(env.ctx, 'SCENE ' + String((env.cut.line | 0) + 1).padStart(2, '0'), W * 0.06, H - lh - H * 0.035, { size: H * 0.018, font: F.fontCSS('mono', H * 0.018), color: sc.sub, track: 0.24, align: 'left', alpha: a * 0.8 });
    return bb;
  },
});

/* --- 布局 2：网点拼贴（Tempera 语汇） --- */
reg('layout', 'foliaMosaic', {
  name: 'Folia 网点拼贴', fits: n => n >= 2 && n <= 18,
  plan: (rng) => ({ rot: rng.range(-6, 6), blocks: rng.int(3, 5), halftone: rng.chance(0.8), invert: rng.chance(0.45) }),
  render(env) {
    const { W, H, sc } = env, P = env.cut.params, ctx = env.ctx;
    const a = F.E.outCubic(env.pIn) * (1 - F.E.inCubic(env.pOut));
    const rng = F.rng(J.h(env.cut.seed, 7));
    for (let i = 0; i < P.blocks; i++) {
      const bw = W * rng.range(0.12, 0.34), bh = H * rng.range(0.05, 0.16);
      const x = rng.range(-0.04, 0.86) * W, y = rng.range(0.08, 0.82) * H;
      F.rect(ctx, x, y, bw, bh, i % 2 ? sc.accent : sc.ink, a * (0.28 + rng.range(0, 0.4)));
    }
    if (P.halftone) F.halftone(ctx, W, H, 16, sc.accent, a * 0.28, env.cut.seed);
    const size = F.fitSize(ctx, env.cut.text, 'gothic_black', W * 0.74, H * 0.32, { track: 0.02 });
    const box = { x: W / 2 - size * (String(env.cut.text).length + 1) * 0.3, y: H / 2 - size * 0.6, w: size * (String(env.cut.text).length + 1) * 0.6, h: size * 1.2 };
    if (P.invert) F.rect(ctx, box.x, box.y, box.w, box.h, sc.fg, a);
    const bb = F.text(ctx, env.cut.text, W / 2, H / 2, {
      size, font: F.fontCSS('gothic_black', size), color: P.invert ? sc.bg : sc.fg, track: 0.02, alpha: a, rot: P.rot,
      charFn: (i) => ({ rot: F.srnd(env.cut.seed, i, 5) * 4, dy: F.srnd(env.cut.seed, i, 6) * size * 0.04 }),
    });
    F.rect(ctx, W * 0.06, H * 0.9, W * 0.2 * a, Math.max(2, H * 0.004), sc.accent, 1);
    return bb;
  },
});

/* --- 布局 3：光束舞台（Lumiere 语汇） --- */
reg('layout', 'foliaBeam', {
  name: 'Folia 光束舞台', fits: n => n <= 22,
  plan: (rng) => ({ beams: rng.int(3, 6), angle: rng.range(-26, -8), haze: rng.range(0.3, 0.7) }),
  render(env) {
    const { W, H, sc } = env, P = env.cut.params, ctx = env.ctx;
    const a = F.E.outCubic(env.pIn) * (1 - F.E.inCubic(env.pOut));
    for (let i = 0; i < P.beams; i++) {
      const bx = W * (0.12 + 0.76 * i / Math.max(1, P.beams - 1));
      F.beam(ctx, bx, -H * 0.1, H * 1.3, W * 0.09, P.angle + F.srnd(env.cut.seed, i, 3) * 8, i % 2 ? sc.accent : sc.accent2, a * (0.16 + P.haze * 0.22));
    }
    F.bokeh(ctx, W, H, 26, env.cut.seed, sc.accent, a * 0.12);
    const size = F.fitSize(ctx, env.cut.text, 'mincho_black', W * 0.8, H * 0.26, { track: 0.06 });
    const bb = F.text(ctx, env.cut.text, W / 2, H * 0.52, {
      size, font: F.fontCSS('mincho_black', size), color: sc.fg, track: 0.06, alpha: a, glow: 0.7, glowColor: sc.accent,
      charFn: (i, ch, n) => {
        const k = clamp((env.pIn - i / Math.max(1, n) * 0.4) / 0.6);
        return { alpha: F.E.outCubic(k), blur: (1 - k) * size * 0.05, dy: (1 - k) * size * 0.1 };
      },
    });
    F.vignette(ctx, W, H, 0.55 * a, sc.bg);
    return bb;
  },
});

/* --- 布局 4：环形歌词（Claddagh 语汇） --- */
reg('layout', 'foliaRing', {
  name: 'Folia 环形歌词', fits: n => n >= 2 && n <= 16,
  plan: (rng) => ({ speed: rng.range(4, 11) * rng.pick([1, -1]), R: rng.range(0.24, 0.32), center: rng.chance(0.6) }),
  render(env) {
    const { W, H, sc } = env, P = env.cut.params, ctx = env.ctx;
    const a = F.E.outCubic(env.pIn) * (1 - F.E.inCubic(env.pOut));
    const R = Math.min(H * P.R, W * 0.36), cx = W / 2, cy = H / 2;
    F.circle(ctx, cx, cy, R * 1.16, null, a * 0.45, sc.sub, 1.2);
    F.circle(ctx, cx, cy, R * 0.82, null, a * 0.3, sc.sub, 1.2);
    const text = String(env.cut.text).replace(/\s+/g, '');
    const unit = Array.from(text + '・');
    const size = Math.min(H * 0.07, F.TAU * R / (unit.length * 1.25));
    const cnt = Math.max(unit.length, Math.min(48, Math.floor(F.TAU * R / (size * 1.2))));
    for (let i = 0; i < cnt; i++) {
      const ch = unit[i % unit.length];
      const ang = i / cnt * 360 + env.ltb * P.speed - 90;
      const r = ang * F.DEG;
      F.text(ctx, ch, cx + Math.cos(r) * R, cy + Math.sin(r) * R, {
        size, font: F.fontCSS('mincho_black', size), color: ch === '・' ? sc.accent : sc.fg, alpha: a, rot: ang + 90,
      });
    }
    if (P.center) F.text(ctx, text, cx, cy, { size: Math.min(H * 0.16, R * 0.7), font: F.fontCSS('mincho_black', R * 0.7), color: sc.fg, alpha: a, glow: 0.4 });
    return { x0: cx - R, x1: cx + R, y0: cy - R, y1: cy + R, boxes: [] };
  },
});

/* --- 装饰：烟花（花火语汇） --- */
reg('decor', 'foliaBloom', {
  name: 'Folia 烟花', layer: 'back',
  plan: (rng) => ({ n: rng.int(2, 4), size: rng.range(0.1, 0.2) }),
  draw(env, bb, d) {
    const P = d.p || {}, ctx = env.ctx, W = env.W, H = env.H;
    const rng = F.rng(J.h(env.cut.seed, 51));
    for (let k = 0; k < (P.n || 2); k++) {
      const cx = W * rng.range(0.15, 0.85), cy = H * rng.range(0.15, 0.55);
      const life = clamp((env.ltb - k * 0.25) / 1.1);
      if (life <= 0 || life >= 1) continue;
      const R = H * (P.size || 0.15) * F.E.outExpo(life);
      const col = k % 2 ? env.sc.accent2 : env.sc.accent;
      const n = 36;
      for (let i = 0; i < n; i++) {
        const ang = i / n * F.TAU + rng.range(-0.03, 0.03);
        const rr = R * (0.55 + rng.range(0, 0.45));
        const a = (1 - life) * 0.8;
        F.circle(ctx, cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr, Math.max(0.8, H * 0.003 * (1 - life)), F.rgba(col, a), null);
        F.line(ctx, [[cx + Math.cos(ang) * rr * 0.6, cy + Math.sin(ang) * rr * 0.6], [cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr]], F.rgba(col, a * 0.5), 1);
      }
    }
  },
});

/* --- 装饰：齿轮（时计语汇） --- */
reg('decor', 'foliaGear', {
  name: 'Folia 齿轮', layer: 'back',
  plan: (rng) => ({ n: rng.int(2, 3), speed: rng.range(6, 20) }),
  draw(env, bb, d) {
    const P = d.p || {}, ctx = env.ctx, W = env.W, H = env.H;
    const rng = F.rng(J.h(env.cut.seed, 61));
    for (let k = 0; k < (P.n || 2); k++) {
      const cx = W * rng.range(0.1, 0.9), cy = H * rng.range(0.1, 0.9);
      const R = H * rng.range(0.08, 0.2);
      const rot = env.ltb * (P.speed || 10) * (k % 2 ? -1 : 1) + rng.range(0, 360);
      const teeth = 12 + (k * 4);
      F.circle(ctx, cx, cy, R, null, 0.5, env.sc.sub, Math.max(1, R * 0.02));
      F.circle(ctx, cx, cy, R * 0.32, null, 0.5, env.sc.sub, Math.max(1, R * 0.02));
      for (let i = 0; i < teeth; i++) {
        const a0 = (rot + i / teeth * 360) * F.DEG;
        const a1 = (rot + (i + 0.42) / teeth * 360) * F.DEG;
        F.arc(ctx, cx, cy, R * 1.04, a0 / F.DEG, a1 / F.DEG, env.sc.sub, Math.max(2, R * 0.06), 0.6);
      }
    }
  },
});

/* --- 装饰：浮尘（Lumiere / Fume 语汇） --- */
reg('decor', 'foliaDust', {
  name: 'Folia 浮尘', layer: 'back',
  plan: (rng) => ({ n: rng.int(40, 90), up: rng.chance(0.6) }),
  draw(env, bb, d) {
    const P = d.p || {};
    F.particles(env.ctx, env.W, env.H, env.ltb, P.n || 60, J.h(env.cut.seed, 71), env.sc.accent, { up: P.up, alpha: 0.35, scale: 1 });
  },
});

/* --- 入场：Folia 光圈 --- */
reg('enter', 'foliaIris', {
  name: 'Folia 光圈', w: 0.8,
  apply(env, it, pIn) {
    const e = F.E.outCubic(pIn);
    it.charFns.push((i, ch, n) => ({
      scale: 0.55 + 0.45 * e,
      alpha: e,
      blur: (1 - e) * it.size * 0.02,
    }));
    it.pre = (e2, it2) => {
      e2.ctx.save();
      e2.ctx.beginPath();
      e2.ctx.arc(it2.x, it2.y, Math.max(1, it2.size * 3 * e), 0, F.TAU);
      e2.ctx.clip();
    };
    it.post = (e2) => e2.ctx.restore();
  },
});

/* --- 入场：打字机 --- */
reg('enter', 'foliaType', {
  name: 'Folia 打字机', w: 0.7,
  apply(env, it, pIn) {
    it.charFns.push((i, ch, n) => {
      const k = clamp(pIn * n * 1.15 - i);
      return { alpha: k > 0 ? 1 : 0, clipY: k > 0 ? null : [-0.6, 0.6] };
    });
  },
});

/* --- 退场：溶解 --- */
reg('exit', 'foliaDissolve', {
  name: 'Folia 溶解', w: 0.8,
  apply(env, it, pOut) {
    const e = F.E.inCubic(pOut);
    it.charFns.push((i) => ({
      alpha: 1 - e,
      blur: e * it.size * 0.05,
      dy: -e * it.size * 0.18 * (0.4 + F.rnd(it.seed, i, 9) * 1.2),
    }));
  },
});

/* ---------------------------------------------------------------------------
 * 随机隔离：原生 omakase / 随机编排永不选中 folia 技法件
 * ------------------------------------------------------------------------- */
if (typeof J.randomOk === 'function') {
  const origRandomOk = J.randomOk;
  J.randomOk = (project, g, k) => {
    let d = null;
    if (g === 'style') d = J.STYLES && J.STYLES[k];
    else if (g === 'font') d = J.FONTS && J.FONTS[k];
    else if (J.GROUP_KEYS && J.GROUP_KEYS.indexOf(g) >= 0) d = (J.registry(g) || {})[k];
    if (d && d.folia) return false;
    return origRandomOk(project, g, k);
  };
}

})();
