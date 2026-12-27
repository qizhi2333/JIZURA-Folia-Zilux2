/* ============================================================
   JIZURA — 时间编辑扩展（间奏 / 单行时长 / 稳定行键 / 水印）
   ------------------------------------------------------------
   设计约束：
   · 不改 engine.js 一个字节。全部以「包装 J.computeTiming / J.plan /
     Renderer.prototype.frame」的方式挂载。
   · 间奏与单行时长是独立数据（project.timing.interludes /
     timing.lineDurations），不写进歌词文本，因此增删间奏不会让
     歌词行号变化，行设置与时间点不会错位。
   · 稳定行键：lineTimes / lineDurations 的键由「行号」升级为
     「LRC 时间戳或行文本」派生的稳定键。在 LRC 文本里插入一行后，
     旧行的时间设置自动跟着走，后面的行不再整体错位。
   ============================================================ */
(() => {
'use strict';

const J = window.J;
if (!J) throw new Error('edit-ext.js 需要 engine.js 先加载');
if (J.__EDIT_EXT) return;
J.__EDIT_EXT = true;

/* ------------------------------------------------------------
   稳定行键
   key = 't' + LRC 秒（带时间戳的行）
       | 's' + 行文本（无时间戳的行）
       | 'i' + 行号（兜底）
   ------------------------------------------------------------ */
function stableKeyOf(parsed, i) {
  const l = parsed.lines[i];
  if (!l) return 'i' + i;
  if (l.lrc != null && isFinite(l.lrc)) return 't' + (+l.lrc).toFixed(3);
  const txt = String(l.text || '').replace(/\s+/g, ' ').trim();
  if (txt) return 's' + txt;
  return 'i' + i;
}
function keyIndex(parsed) { return parsed.lines.map((_, i) => stableKeyOf(parsed, i)); }

function readMap(map, parsed, i) {
  if (!map) return null;
  const k = stableKeyOf(parsed, i);
  const v = map[k] != null ? map[k] : map[i];
  return typeof v === 'number' && isFinite(v) ? v : null;
}
function writeMap(map, parsed, i, v) {
  const k = stableKeyOf(parsed, i);
  if (v == null || !isFinite(v)) { delete map[k]; delete map[i]; return null; }
  map[k] = v; delete map[i];
  return v;
}
/* 把稳定键映射翻译成「行号 → 秒」，供原版 computeTiming 使用 */
function remapByStableKeys(lineTimes, parsed) {
  const out = {};
  if (!lineTimes) return out;
  for (let i = 0; i < parsed.lines.length; i++) {
    const v = readMap(lineTimes, parsed, i);
    if (v != null) out[i] = v;
  }
  return out;
}

/* ------------------------------------------------------------
   间奏：project.timing.interludes = [{ id, start, end }]
   不显示歌词，只显示背景与装饰。可与歌词行重叠；重叠部分歌词让位。
   ------------------------------------------------------------ */
const IL_MIN = 0.5;
const IL_MAX = 600;
let ilSeq = 0;
function newIlId() { ilSeq = (ilSeq + 1) % 1e6; return 'il' + Date.now().toString(36) + ilSeq.toString(36); }
function normInterludes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const s = Math.max(0, +it.start), e0 = +it.end;
    if (!isFinite(s) || !isFinite(e0)) continue;
    const e = Math.min(IL_MAX, Math.max(s + IL_MIN, e0));
    out.push({ id: typeof it.id === 'string' && /^[\w-]{1,40}$/.test(it.id) ? it.id : newIlId(), start: +s.toFixed(3), end: +e.toFixed(3) });
  }
  out.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const it of out) {
    const last = merged[merged.length - 1];
    if (last && it.start < last.end) { last.end = Math.max(last.end, it.end); continue; }
    merged.push(it);
  }
  return merged;
}

/* 给 plan 重新切分镜头：间奏区间生成 interlude 镜头，与之重叠的歌词镜头被裁掉 */
function applyInterludes(plan, list) {
  if (!plan || !plan.cuts || !list.length) return;
  const cuts = [];
  for (const c of plan.cuts) {
    let segs = [[c.start, c.end]];
    for (const il of list) {
      const next = [];
      for (const [s, e] of segs) {
        if (il.end <= s || il.start >= e) { next.push([s, e]); continue; }
        if (il.start > s) next.push([s, il.start]);
        if (il.end < e) next.push([il.end, e]);
      }
      segs = next;
    }
    if (segs.length === 1 && segs[0][0] === c.start && segs[0][1] === c.end) { cuts.push(c); continue; }
    for (const [s, e] of segs) {
      if (e - s < 0.12) continue;
      const n = Object.assign({}, c); n.start = s; n.end = e; n.dur = e - s;
      const f = Math.min(1, n.dur / Math.max(0.001, c.dur));
      n.inDur = Math.min(n.inDur, Math.max(0.08, c.inDur * f)); n.outDur = Math.min(n.outDur, Math.max(0.06, c.outDur * f));
      cuts.push(n);
    }
  }
  for (const il of list) {
    cuts.push({
      text: '', lineText: '', line: -1, start: il.start, end: il.end, dur: il.end - il.start, layout: 'interlude',
      enter: 'blur', exit: 'blur', hold: 'still', inDur: 0.4, outDur: 0.4, stagger: 0.04, decor: [], params: { variant: 'quiet', showTitle: false },
      scheme: 0, emph: false, words: [], note: null, treat: 'none', treatP: {}, bg: 'none', bgP: {}, cam: 'push', camP: {}, interlude: true, custom: true,
    });
  }
  cuts.sort((a, b) => a.start - b.start);
  cuts.forEach((c, i) => { c.index = i; });
  plan.cuts = cuts;
}

/* ------------------------------------------------------------
   挂载：computeTiming（稳定键 + 单行时长）→ plan（间奏镜头）
   ------------------------------------------------------------ */
const origTiming = J.computeTiming;
J.computeTiming = function (project, parsed, audio) {
  const T = (project && project.timing) || {};
  const P2 = (T.lineTimes && Object.keys(T.lineTimes).some(k => !/^\d+$/.test(k)))
    ? Object.assign({}, project, { timing: Object.assign({}, T, { lineTimes: remapByStableKeys(T.lineTimes, parsed) }) })
    : project;
  const tm = origTiming.call(J, P2, parsed, audio);
  const LD = T.lineDurations || {};
  if (tm && tm.starts && Object.keys(LD).length) {
    const nL = parsed.lines.length;
    const durOf = i => { const v = readMap(LD, parsed, i); return v == null ? null : Math.max(0.4, Math.min(120, v)); };
    /* 手动时长只推开「没有固定时间」的行；LRC / 手动时间的行保持原位，
       与前一行重叠时，前一行在该处被截断（时长记为「到下一行开始」）。 */
    const pinned = parsed.lines.map((l, i) => readMap(T.lineTimes, parsed, i) != null || l.lrc != null);
    const starts = tm.starts.slice();
    for (let pass = 0; pass < 2; pass++) {
      let lastEnd = -1;
      for (let i = 0; i < nL; i++) {
        if (!pinned[i] && lastEnd >= 0 && starts[i] < lastEnd) starts[i] = lastEnd;
        const d = durOf(i);
        /* 本行结束：有手动时长取时长，否则沿用原引擎结果（下一行开始） */
        lastEnd = d != null ? starts[i] + d : (i < nL - 1 ? Math.max(starts[i + 1], starts[i] + 0.35) : -1);
      }
    }
    tm.starts = starts.map((t) => +t.toFixed(3));
    tm.ends = tm.ends.map((e, i) => i < nL - 1 ? Math.max(starts[i] + 0.35, starts[i + 1]) : Math.max(e, starts[i] + (durOf(i) != null ? durOf(i) : 0.35)));
    if (nL) tm.ends[nL - 1] = Math.max(tm.ends[nL - 1], starts[nL - 1] + (durOf(nL - 1) != null ? durOf(nL - 1) : 0.35));
    tm.duration = Math.max(tm.duration, tm.ends[nL - 1] + (T.tail ?? 0.9));
  }
  return tm;
};

const origPlan = J.plan;
J.plan = function (project, audio) {
  const plan = origPlan.call(J, project, audio);
  /* 手动单行时长 → 覆盖该行的显示终点 visEnd（镜头会按新的时长重新切分） */
  const LD = project && project.timing && project.timing.lineDurations;
  if (plan && plan.lines && LD && Object.keys(LD).length) {
    const parsed = J.parseLyrics(project.lyrics);
    plan.lines.forEach((ln) => {
      const d = readMap(LD, parsed, ln.index);
      if (d == null || ln.interlude) return;
      const next = plan.lines[ln.index + 1];
      const cap = next ? next.start : plan.duration;
      /* 该行的镜头边界按新时长等比缩放（镜头内容/手法不变，只是时间被拉伸或压缩） */
      const oldVis = ln.visEnd;
      ln.visEnd = Math.max(ln.start + 0.4, Math.min(ln.start + d, cap));
      ln.end = Math.max(ln.end, ln.visEnd);
      const mine = plan.cuts.filter((c) => c.line === ln.index && !c.custom);
      if (mine.length > 1 && ln.visEnd > oldVis + 0.01) {
        const k = (ln.visEnd - ln.start) / Math.max(0.001, oldVis - ln.start);
        mine.forEach((c) => { c.start = ln.start + (c.start - ln.start) * k; c.end = ln.start + (c.end - ln.start) * k; c.dur = c.end - c.start; });
      } else if (mine.length && ln.visEnd < oldVis - 0.01) {
        mine.forEach((c) => { c.end = Math.min(c.end, ln.visEnd); c.dur = c.end - c.start; });
      }
    });
  }
  const list = normInterludes(project && project.timing && project.timing.interludes);
  if (list.length) applyInterludes(plan, list);
  plan.interludes = list;
  plan.stableKeys = keyIndex(J.parseLyrics(project.lyrics));
  plan.watermark = J.WATERMARK.normalize(project.watermark);
  return plan;
};
/* ------------------------------------------------------------
   动作：间奏增删改
   ------------------------------------------------------------ */
J.EDIT_EXT = {
  stableKeyOf, keyIndex, readMap, writeMap, remapByStableKeys, normInterludes,
  addInterlude(list, t, secs) {
    const s = Math.max(0, +t || 0), d = Math.max(IL_MIN, Math.min(IL_MAX, +secs || 4));
    return normInterludes((list || []).concat([{ id: newIlId(), start: s, end: s + d }]));
  },
  updateInterlude(list, id, patch) {
    return normInterludes((list || []).map(it => it.id !== id ? it : Object.assign({}, it, patch)));
  },
  removeInterlude(list, id) { return normInterludes((list || []).filter(it => it.id !== id)); },
};

/* ------------------------------------------------------------
   水印：project.watermark = { mode:'off'|'image'|'text', image:{…}, text:{…} }
   image: { imageId, opacity, x, y, scale }（x/y 为 0~1 的画面比例坐标，scale 为宽度占画面宽的比例）
   text : { text, font, color, size, opacity, x, y }
   绘制在整帧最上层；MP4 / PNG 导出同样生效。
   ------------------------------------------------------------ */
function clamp01(v, d) { const x = +v; return isFinite(x) ? Math.min(1, Math.max(0, x)) : d; }
function wmNorm(w) {
  const d = { mode: 'off', image: { imageId: null, opacity: 1, x: 0.97, y: 0.96, scale: 0.18 }, text: { text: '', font: '', color: '#ffffff', size: 28, opacity: 0.8, x: 0.5, y: 0.94 } };
  if (!w || typeof w !== 'object') return d;
  const n = Object.assign({}, d, w);
  n.image = Object.assign({}, d.image, w.image || {});
  n.text = Object.assign({}, d.text, w.text || {});
  n.mode = w.mode === 'image' && n.image.imageId ? 'image' : w.mode === 'text' && String(n.text.text || '').trim() ? 'text' : 'off';
  n.image.opacity = clamp01(n.image.opacity, 1); n.image.x = clamp01(n.image.x, 0.97); n.image.y = clamp01(n.image.y, 0.96);
  n.image.scale = isFinite(+n.image.scale) && +n.image.scale > 0 ? Math.min(4, +n.image.scale) : 0.18;
  n.text.opacity = clamp01(n.text.opacity, 0.8); n.text.x = clamp01(n.text.x, 0.5); n.text.y = clamp01(n.text.y, 0.94);
  n.text.color = /^#[0-9a-f]{3,8}$/i.test(String(n.text.color)) ? n.text.color : '#ffffff';
  n.text.text = String(n.text.text || '').slice(0, 200);
  n.text.size = J.clamp(+n.text.size || 28, 6, 400);
  n.text.font = typeof n.text.font === 'string' ? n.text.font.slice(0, 64) : '';
  return n;
}
let wmBusy = null;
function wmPrefetch(imageId) {
  if (!imageId || wmBusy === imageId) return;
  const api = J.CUSTOM_BG;
  if (!api || typeof api.load !== 'function') return;
  wmBusy = imageId;
  Promise.resolve().then(() => api.load(imageId)).catch(() => {}).then(() => { wmBusy = null; });
}
function drawWatermark(ctx, W, H, wm) {
  if (!wm || wm.mode === 'off') return;
  if (wm.mode === 'image') {
    const img = J.CUSTOM_BG && J.CUSTOM_BG.get ? J.CUSTOM_BG.get(wm.image.imageId) : null;
    if (!img || !img.width) { wmPrefetch(wm.image.imageId); return; }
    const kw = Math.max(8, wm.image.scale * W), kh = kw * img.height / img.width;
    ctx.save(); ctx.globalAlpha = wm.image.opacity;
    ctx.drawImage(img, wm.image.x * W - kw / 2, wm.image.y * H - kh / 2, kw, kh);
    ctx.restore();
  } else {
    const size = wm.text.size * (H / 1080);
    ctx.save(); ctx.globalAlpha = wm.text.opacity;
    ctx.font = wm.text.font && J.FONTS[wm.text.font] && J.fontCSS ? J.fontCSS(wm.text.font, size) : `${size}px sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = wm.text.color;
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = size * 0.08; ctx.shadowOffsetY = size * 0.008;
    ctx.fillText(wm.text.text, wm.text.x * W, wm.text.y * H);
    ctx.restore();
  }
}

/* 挂到 Renderer.frame 末尾（原生与 Folia 两条渲染通路都经过它） */
const proto = J.Renderer.prototype;
const origFrame = proto.frame;
proto.frame = function (ctx, plan, t, opt) {
  const r = origFrame.call(this, ctx, plan, t, opt);
  if (opt && (opt.noWatermark || opt.transparent)) return r;
  try { drawWatermark(ctx, ctx.canvas.width, ctx.canvas.height, plan && plan.watermark); } catch (e) { /* 水印失败不影响成片 */ }
  return r;
};

/* 导出前等待水印图解码 */
for (const name of ['exportMP4', 'exportPNGZip']) {
  const orig = J[name];
  if (typeof orig !== 'function' || orig.__wmWrapped) continue;
  const wrapped = async function (o) {
    const wm = wmNorm(o && o.project && o.project.watermark);
    if (wm.mode === 'image') { try { await J.CUSTOM_BG.load(wm.image.imageId); } catch (e) {} }
    return orig.apply(J, arguments);
  };
  wrapped.__wmWrapped = true;
  J[name] = wrapped;
}

J.WATERMARK = { normalize: wmNorm };

})();
