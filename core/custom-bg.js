/* ============================================================
   JIZURA — 自定义背景（图片库 + 按歌词行分段 + 渲染接入）
   ------------------------------------------------------------
   设计约束：
   · 只新增，不改 engine.js 一个字节。
   · 图片存 IndexedDB，项目 JSON 只存 imageId；换机/清理后自动回退风格背景。
   · 原生动画：注册 J.BG.customPhoto（special → 不进随机池），由 app.js
     把分段写到 cut.bg / cut.bgP。
   · Folia：F.customBg 提供按时间解析与绘制；folia.js 在模式绘制前调用。
   · 导出：包装 J.exportMP4 / J.exportPNGZip，先等图片解码完成。
   ============================================================ */
(() => {
'use strict';

const J = window.J;
if (!J) throw new Error('custom-bg.js 需要 engine.js 先加载');

const DB_NAME = 'jizura-bg';
const DB_VER = 1;
const STORE = 'images';
const MAX_SIDE = 2560;
const THUMB_SIDE = 360;

/* 视频背景：只在导出/预览需要时按帧解码；
   上限保证 4K 时长片不会把内存打爆。 */
const VIDEO_MAX_SIDE = 1920;
const VIDEO_CACHE_FRAMES = 900;      // ≈ 30s @30fps 或 15s @60fps
const VIDEO_MAX_BYTES = 512 * 1024 * 1024;

let dbp = null;
const cache = new Map();       // id -> { img, w, h, meta }
const loading = new Map();     // id -> Promise
const vcache = new Map();      // videoId -> { el, w, h, duration, meta, frames: Map<frameKey, canvas> }

function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no IndexedDB'));
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
  return dbp;
}

function idbGet(id) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const q = tx.objectStore(STORE).get(id);
    q.onsuccess = () => resolve(q.result || null);
    q.onerror = () => reject(q.error || new Error('IndexedDB get failed'));
  }));
}

function idbPut(id, rec) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(rec, id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('IndexedDB put failed'));
  }));
}

function idbDelete(id) {
  return openDB().then((db) => new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  }));
}

function idbAll() {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const q = tx.objectStore(STORE).getAll();
    q.onsuccess = () => resolve(q.result || []);
    q.onerror = () => reject(q.error || new Error('IndexedDB getAll failed'));
  }));
}

function makeId() {
  return 'bg_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function makeVideoId() {
  return 'vid_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function isVideoFile(file) {
  if (!file) return false;
  const t = String(file.type || '');
  if (/^video\//i.test(t)) return true;
  return /\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(String(file.name || ''));
}

const IMAGE_EXT_RE = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|heic|heif|tiff?|svg)$/i;

/**
 * 判断是不是图片。
 * ★ 不能只看 MIME：不同宿主给的类型不一样（Electron 的 ipc-file 表格未覆盖时会
 *   返回 application/octet-stream，部分 Android 选择器也给空串）。所以
 *   「MIME 是 image/*」或「扩展名看着像图片」任一成立即通过。
 */
function isImageFile(file) {
  if (!file) return false;
  const t = String(file.type || '');
  if (/^image\//i.test(t)) return true;
  return IMAGE_EXT_RE.test(String(file.name || ''));
}

function clamp01(v) {
  return J.clamp(typeof v === 'number' && isFinite(v) ? v : 0, 0, 1);
}

function clampNum(v, lo, hi, def) {
  const n = typeof v === 'number' && isFinite(v) ? v : def;
  return J.clamp(n, lo, hi);
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), type, quality);
    } catch (e) {
      resolve(null);
    }
  });
}

function drawToCanvas(img, w, h) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w));
  cv.height = Math.max(1, Math.round(h));
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  return cv;
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    try {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(fr.error || new Error('FileReader failed'));
      fr.readAsDataURL(blob);
    } catch (e) {
      reject(e);
    }
  });
}

async function decodeBlob(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return { img: bmp, w: bmp.width, h: bmp.height, revoke: null };
    } catch (e) {
      /* fall through to <img> */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('image decode failed'));
      im.src = url;
    });
    return { img, w: img.naturalWidth || img.width, h: img.naturalHeight || img.height, revoke: url };
  } catch (e) {
    try { URL.revokeObjectURL(url); } catch (e2) {}
    throw e;
  }
}

function fitSize(w, h, maxSide) {
  const k = Math.min(1, maxSide / Math.max(1, Math.max(w, h)));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/**
 * 导入一张图片：压到最长边 2560、转 WebP（不支持则 JPEG），
 * 同时生成 360px 缩略图（dataURL，随项目面板显示）。
 */
async function importFile(file) {
  if (!file) throw new Error('没有选择图片或视频');
  const type = String(file.type || '');
  if (isVideoFile(file)) return importVideo(file);
  if (!isImageFile(file)) {
    throw new Error('不是图片或视频文件' + (type ? '（类型 ' + type + '）' : ''));
  }
  const decoded = await decodeBlob(file);
  const src = decoded.img;
  const sw = decoded.w || src.width;
  const sh = decoded.h || src.height;
  const mainSize = fitSize(sw, sh, MAX_SIDE);
  const mainCv = drawToCanvas(src, mainSize.w, mainSize.h);
  let blob = await toBlob(mainCv, 'image/webp', 0.9);
  if (!blob) blob = await toBlob(mainCv, 'image/jpeg', 0.9);
  if (!blob) throw new Error('图片编码失败');

  const thumbSize = fitSize(sw, sh, THUMB_SIDE);
  const thumbCv = drawToCanvas(src, thumbSize.w, thumbSize.h);
  let thumbBlob = await toBlob(thumbCv, 'image/webp', 0.82);
  if (!thumbBlob) thumbBlob = await toBlob(thumbCv, 'image/jpeg', 0.82);
  const thumb = thumbBlob ? await blobToDataURL(thumbBlob) : '';

  const id = makeId();
  const meta = {
    id,
    name: String(file.name || '背景图').slice(0, 120),
    w: mainSize.w,
    h: mainSize.h,
    bytes: blob.size,
    thumb,
    createdAt: Date.now(),
  };

  await idbPut(id, { blob, meta });
  const small = await decodeBlob(blob);
  cache.set(id, { img: small.img, w: small.w, h: small.h, meta, revoke: small.revoke });
  if (decoded.revoke) { try { URL.revokeObjectURL(decoded.revoke); } catch (e) {} }
  return meta;
}

/**
 * 导入一段视频背景：
 * · 原文件存 IndexedDB（不重编码，保留原画质与音轨；背景不需要声音，播放时静音）
 * · 12s 位置抽一帧做缩略图（很多视频首帧是黑的，抽中间更直观）
 * · 记录时长/尺寸；渲染时按帧解码
 */
async function importVideo(file) {
  const size = Number(file.size) || 0;
  if (size > 2 * 1024 * 1024 * 1024) throw new Error('视频超过 2 GB，请先压缩');
  const url = URL.createObjectURL(file);
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.preload = 'metadata';
  el.src = url;
  try {
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('读取视频信息超时（格式可能不受支持）')), 20000);
      el.onloadedmetadata = () => { clearTimeout(to); resolve(); };
      el.onerror = () => { clearTimeout(to); reject(new Error('这个视频格式当前环境无法解码（建议 MP4 / H.264）')); };
    });
    /* MediaRecorder 录出的 WebM 常见 duration = Infinity，
       Chromium 的套路是 seek 到一个极大时间点，浏览器扫完文件后回填真实时长。 */
    let duration = Number(el.duration);
    if (!isFinite(duration) || duration <= 0) {
      duration = await new Promise((resolve) => {
        let done = false;
        const fin = (v) => { if (done) return; done = true; el.removeEventListener('durationchange', onChange); resolve(v); };
        const onChange = () => {
          const d = Number(el.duration);
          if (isFinite(d) && d > 0) fin(d);
        };
        el.addEventListener('durationchange', onChange);
        try {
          const end = el.seekable && el.seekable.length ? el.seekable.end(el.seekable.length - 1) : 0;
          if (isFinite(end) && end > 0) { fin(end); return; }
        } catch (e) {}
        try { el.currentTime = 1e101; } catch (e) {}
        setTimeout(() => fin(Number(el.duration)), 5000);
      });
    }
    if (!isFinite(duration) || duration <= 0) throw new Error('视频时长无效（文件可能损坏或被截断）');

    let thumb = '';
    try {
      el.currentTime = Math.min(Math.max(0.1, duration * 0.25), Math.max(0.1, duration - 0.1));
      await new Promise((resolve) => {
        let done = false;
        const fin = () => { if (!done) { done = true; resolve(); } };
        el.addEventListener('seeked', fin, { once: true });
        setTimeout(fin, 4000);
      });
      const tw = 320;
      const th = Math.max(1, Math.round(tw * (el.videoHeight / Math.max(1, el.videoWidth))));
      const tc = document.createElement('canvas');
      tc.width = tw; tc.height = th;
      tc.getContext('2d').drawImage(el, 0, 0, tw, th);
      const tb = await toBlob(tc, 'image/webp', 0.8) || await toBlob(tc, 'image/jpeg', 0.8);
      if (tb) thumb = await blobToDataURL(tb);
    } catch (e) { /* 缩略图失败不影响导入 */ }

    const id = makeVideoId();
    const meta = {
      id,
      kind: 'video',
      name: String(file.name || '背景视频').slice(0, 120),
      w: el.videoWidth,
      h: el.videoHeight,
      duration: +duration.toFixed(3),
      bytes: size,
      thumb,
      createdAt: Date.now(),
    };
    await idbPut(id, { blob: file, meta });
    vidMeta.set(id, meta);
    return meta;
  } finally {
    try { URL.revokeObjectURL(url); } catch (e) {}
    try { el.removeAttribute('src'); el.load(); } catch (e) {}
  }
}

function load(id) {
  if (!id) return Promise.resolve(null);
  const hit = cache.get(id);
  if (hit) return Promise.resolve(hit);
  if (loading.has(id)) return loading.get(id);
  const p = idbGet(id).then(async (rec) => {
    if (!rec || !rec.blob) return null;
    const decoded = await decodeBlob(rec.blob);
    const item = { img: decoded.img, w: decoded.w, h: decoded.h, meta: rec.meta || { id }, revoke: decoded.revoke };
    cache.set(id, item);
    return item;
  }).catch(() => null).finally(() => loading.delete(id));
  loading.set(id, p);
  return p;
}

function get(id) {
  const hit = cache.get(id);
  return hit ? hit.img : null;
}

function isReady(id) {
  return !!cache.get(id);
}

function hasImage(info) {
  if (!info) return false;
  if (info.videoId) {
    if (!vidMeta.has(info.videoId) && !vidLoading.has(info.videoId)) return false;
    return true;
  }
  const main = !!(info.imageId && cache.get(info.imageId));
  const base = !!(info.baseId && cache.get(info.baseId));
  return main || base;
}

/* ---------------------------------------------------------------------------
 * 视频背景：解码器
 * ---------------------------------------------------------------------------
 * 渲染是同步的（Renderer.frame），而 <video> 取帧必须 await seek。
 * 所以把视频按「帧」预解码到离屏 canvas 缓存，渲染时只做同步 drawImage：
 *   · 预览：缓存窗口跟随播放头，缺帧时先用最近的一帧（预览允许几帧延迟）
 *   · 导出：逐帧 await 精确解码，缺帧直接报错（不静默产生错画面）
 * ------------------------------------------------------------------------- */
const vidLoading = new Map();   // id -> Promise<{el,url,w,h,duration,meta}>
const vidMeta = new Map();      // id -> meta
const frames = new Map();       // key -> { cv, at }
const frameOrder = [];          // LRU
let frameBytes = 0;
let exporting = false;          // 导出期间禁用预览补帧（避免抢占同一个 <video>）

function frameKey(videoId, idx) { return videoId + '#' + idx; }

function touchFrame(key) {
  const i = frameOrder.indexOf(key);
  if (i >= 0) frameOrder.splice(i, 1);
  frameOrder.push(key);
}

function dropFrame(key) {
  const rec = frames.get(key);
  if (!rec) return;
  frames.delete(key);
  frameBytes -= rec.cv.width * rec.cv.height * 4;
  const i = frameOrder.indexOf(key);
  if (i >= 0) frameOrder.splice(i, 1);
}

function evictFrames(keepKey) {
  /* 双重上限：帧数 + 估算字节数。导出时 1080p 一帧约 8 MB，只留很小窗口。 */
  while (frameOrder.length > VIDEO_CACHE_FRAMES || frameBytes > VIDEO_MAX_BYTES) {
    const oldest = frameOrder.find((k) => k !== keepKey);
    if (!oldest) break;
    dropFrame(oldest);
  }
}

function clearVideoFrames(videoId) {
  const prefix = videoId + '#';
  for (const key of Array.from(frames.keys())) if (key.indexOf(prefix) === 0) dropFrame(key);
}

/** 打开视频元素（保留在内存里复用；seek 到任意位置比反复创建快得多）。 */
function loadVideo(id) {
  if (!id) return Promise.resolve(null);
  const hit = vidLoading.get(id);
  if (hit) return hit;
  const p = idbGet(id).then(async (rec) => {
    if (!rec || !rec.blob) return null;
    const url = URL.createObjectURL(rec.blob);
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    el.src = url;
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('视频加载超时')), 20000);
      el.onloadeddata = () => { clearTimeout(to); resolve(); };
      el.onerror = () => { clearTimeout(to); reject(new Error('视频解码失败（格式可能不受支持）')); };
    });
    /* 同 importVideo：WebM 可能先给出 Infinity，需回填真实时长 */
    let dur = Number(el.duration);
    if (!isFinite(dur) || dur <= 0) {
      dur = await new Promise((resolve) => {
        let done = false;
        const fin = (v) => { if (done) return; done = true; el.removeEventListener('durationchange', onChange); resolve(v); };
        const onChange = () => { const d = Number(el.duration); if (isFinite(d) && d > 0) fin(d); };
        el.addEventListener('durationchange', onChange);
        try {
          const end = el.seekable && el.seekable.length ? el.seekable.end(el.seekable.length - 1) : 0;
          if (isFinite(end) && end > 0) { fin(end); return; }
        } catch (e) {}
        try { el.currentTime = 1e101; } catch (e) {}
        setTimeout(() => fin(Number(el.duration)), 5000);
      });
    }
    const meta = Object.assign({ id, kind: 'video' }, rec.meta || {}, {
      duration: isFinite(dur) && dur > 0 ? dur : (rec.meta && rec.meta.duration) || 0,
      w: el.videoWidth,
      h: el.videoHeight,
    });
    vidMeta.set(id, meta);
    return { el, url, w: el.videoWidth, h: el.videoHeight, duration: meta.duration, meta };
  }).catch(() => null).finally(() => vidLoading.delete(id));
  vidLoading.set(id, p);
  return p;
}

/** 精确 seek 到 t 秒（返回后 drawImage 拿到的一定是该时刻的画面）。 */
function seekVideo(el, t) {
  return new Promise((resolve, reject) => {
    const dur = Number(el.duration);
    const target = Math.max(0, Math.min(isFinite(dur) && dur > 0 ? dur - 1e-3 : t, t));
    if (!el.seeking && Math.abs(el.currentTime - target) < 1e-4 && el.readyState >= 2) return resolve();
    let done = false;
    const fin = () => { if (done) return; done = true; cleanup(); resolve(); };
    const fail = () => { if (done) return; done = true; cleanup(); reject(new Error('视频定位失败')); };
    const cleanup = () => {
      clearTimeout(to);
      el.removeEventListener('seeked', fin);
      el.removeEventListener('error', fail);
    };
    const to = setTimeout(fail, 5000);
    el.addEventListener('seeked', fin, { once: true });
    el.addEventListener('error', fail, { once: true });
    try { el.currentTime = target; } catch (e) { fail(); }
  });
}

/** 把视频某一时刻画进离屏 canvas 并放进缓存。 */
async function decodeFrame(videoId, idx, fps, maxSide) {
  const v = await loadVideo(videoId);
  if (!v) return null;
  const key = frameKey(videoId, idx);
  const hit = frames.get(key);
  if (hit) { touchFrame(key); return hit.cv; }

  const t = Math.max(0, idx / Math.max(1, fps));
  await seekVideo(v.el, t);

  const side = Math.max(1, Math.max(v.w, v.h));
  const k = Math.min(1, maxSide / side);
  const cw = Math.max(1, Math.round(v.w * k));
  const ch = Math.max(1, Math.round(v.h * k));
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const cx = cv.getContext('2d');
  cx.drawImage(v.el, 0, 0, cw, ch);

  frames.set(key, { cv, at: t });
  frameBytes += cw * ch * 4;
  touchFrame(key);
  evictFrames(key);
  return cv;
}

/** 取已缓存的最近一帧（预览用；找不到返回 null）。 */
function nearestFrame(videoId, idx, maxBack = 24) {
  for (let d = 0; d <= maxBack; d++) {
    const hit = frames.get(frameKey(videoId, idx - d));
    if (hit) { touchFrame(frameKey(videoId, idx - d)); return hit.cv; }
    if (d > 0) {
      const ahead = frames.get(frameKey(videoId, idx + d));
      if (ahead) { touchFrame(frameKey(videoId, idx + d)); return ahead.cv; }
    }
  }
  return null;
}

/** 预览用后台补帧：把播放头附近的帧补齐，不阻塞渲染。 */
const pumpState = new Map();   // videoId -> { idx, fps, maxSide, running }
function pumpAround(videoId, idx, fps, maxSide, ahead) {
  let st = pumpState.get(videoId);
  if (!st) { st = { idx: -1, fps, maxSide, running: false }; pumpState.set(videoId, st); }
  st.idx = idx; st.fps = fps; st.maxSide = maxSide;
  if (st.running) return;
  st.running = true;
  (async () => {
    try {
      let guard = 0;
      while (guard++ < 64) {
        const want = st.idx;
        /* ★ 当前帧优先：先补 want 本身，再往后补窗口。
           只往后追会让「首次进入某段」的那一帧永远没有画面。 */
        if (!frames.get(frameKey(videoId, want))) {
          await decodeFrame(videoId, want, st.fps, st.maxSide);
          continue;
        }
        let missing = -1;
        for (let d = 1; d <= ahead; d++) {
          if (!frames.get(frameKey(videoId, want + d))) { missing = want + d; break; }
        }
        if (missing < 0) break;
        /* 播放头已经走远就不追了（拖动后会重新计算） */
        if (Math.abs(missing - st.idx) > ahead) break;
        await decodeFrame(videoId, missing, st.fps, st.maxSide);
      }
    } catch (e) {
      /* 预览补帧失败：保留已有帧，不打断播放 */
    } finally {
      st.running = false;
    }
  })();
}

async function list() {
  try {
    const recs = await idbAll();
    return recs
      .filter((r) => r && r.meta && r.meta.id)
      .map((r) => r.meta)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch (e) {
    return [];
  }
}

async function remove(id) {
  if (!id) return false;
  const hit = cache.get(id);
  if (hit && hit.revoke) { try { URL.revokeObjectURL(hit.revoke); } catch (e) {} }
  cache.delete(id);
  loading.delete(id);
  /* 视频缓存也释放，否则删掉后再次导入同 id 会读到旧帧 */
  try {
    const vh = vcache.get(id);
    if (vh) {
      if (vh.el) { try { vh.el.removeAttribute('src'); vh.el.load(); } catch (e) {} }
      vcache.delete(id); vidMeta.delete(id); vidLoading.delete(id);
    }
  } catch (e) {}
  return idbDelete(id);
}

function normalize(bg) {
  const out = { version: 2, defaultImage: null, defaultVideo: null, segments: [] };
  if (!bg || typeof bg !== 'object') return out;
  if (typeof bg.defaultImage === 'string' && bg.defaultImage.trim()) out.defaultImage = bg.defaultImage.trim().slice(0, 80);
  if (typeof bg.defaultVideo === 'string' && bg.defaultVideo.trim()) out.defaultVideo = bg.defaultVideo.trim().slice(0, 80);
  const segs = Array.isArray(bg.segments) ? bg.segments : [];
  const seen = new Set();
  for (const s of segs) {
    if (!s || typeof s !== 'object') continue;
    const videoId = typeof s.videoId === 'string' && s.videoId.trim() ? s.videoId.trim().slice(0, 80) : null;
    const imageId = typeof s.imageId === 'string' && s.imageId.trim() ? s.imageId.trim().slice(0, 80) : null;
    if (!videoId && !imageId) continue;
    const from = Math.max(0, parseInt(s.from, 10) || 0);
    const to = Math.max(from, parseInt(s.to, 10) || from);
    const id = typeof s.id === 'string' && s.id.trim() ? s.id.trim().slice(0, 80) : makeId();
    if (seen.has(id)) continue;
    seen.add(id);
    const seg = {
      id,
      from,
      to,
      fit: s.fit === 'contain' ? 'contain' : 'cover',
      opacity: clamp01(s.opacity == null ? 1 : s.opacity),
      dim: clampNum(s.dim, 0, 0.9, 0.22),
      blur: clampNum(s.blur, 0, 24, 0),
      fade: clampNum(s.fade, 0, 3, 0.35),
    };
    if (videoId) {
      seg.kind = 'video';
      seg.videoId = videoId;
      /* 视频从哪一秒开始播；循环续播 */
      seg.offset = clampNum(s.offset, 0, 86400, 0);
      seg.loop = s.loop !== false;
      seg.speed = clampNum(s.speed, 0.25, 3, 1);
      seg.volume = 0;    // 背景视频一律静音（音轨只走歌曲）
    } else {
      seg.kind = 'image';
      seg.imageId = imageId;
    }
    out.segments.push(seg);
  }
  out.segments.sort((a, b) => a.from - b.from || a.to - b.to);
  return out;
}

function collectIds(project) {
  const bg = normalize(project && project.background);
  const ids = [];
  if (bg.defaultImage) ids.push(bg.defaultImage);
  if (bg.defaultVideo) ids.push(bg.defaultVideo);
  for (const s of bg.segments) {
    const id = s.videoId || s.imageId;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function prefetchProject(project) {
  const ids = collectIds(project);
  if (!ids.length) return Promise.resolve([]);
  return Promise.all(ids.map((id) => {
    if (String(id).indexOf('vid_') === 0) return loadVideo(id);
    return load(id);
  })).then((items) => items.filter(Boolean));
}

/* ---------------------------------------------------------------------------
 * 导出前预解码
 * ---------------------------------------------------------------------------
 * WebCodecs 导出循环是同步渲染，不能 await。所以在导出开始前，把成片用到的
 * 视频背景按「每一帧」解好放进缓存，导出时只做同步 drawImage。
 * 只解这一个落点真正需要的帧（按 t0..t1 映射），不做整段视频。
 * ------------------------------------------------------------------------- */
/** 项目里是否存在视频背景（决定导出走哪条通路）。 */
function hasVideoBackground(project) {
  const bg = normalize(project && project.background);
  return !!(bg.defaultVideo || bg.segments.some((s) => s.kind === 'video'));
}

/* ---------------------------------------------------------------------------
 * 视频背景专用导出（MP4）
 * ---------------------------------------------------------------------------
 * 与引擎 encodeMP4 等价，唯一区别：每帧渲染前 await 解出该时刻的视频画面。
 * 复用引擎已公开的能力：outputSize / videoBitrate / videoAttempts /
 * pickAudioCodec / audioWav；MP4 封装用同一个 Mp4Muxer。
 * ------------------------------------------------------------------------- */
const MP4_FRAME_BUDGET_BYTES = 24 * 1024 * 1024;   // 帧缓存上限（约 3 张 1080p）

/* 按位置写入的分块缓冲（引擎内 BlockStore 是私有的，这里做一个等价实现） */
class BgBlockStore {
  constructor() { this.blocks = []; this.end = 0; }
  write(data, pos) {
    let u = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (pos == null) pos = this.end;
    if (pos > this.end) { this.blocks.push({ pos: this.end, u: new Uint8Array(pos - this.end) }); this.end = pos; }
    /* 覆盖已写入的区段（mp4-muxer 在 finalize 时会回填 mdat 大小） */
    for (const b of this.blocks) {
      if (pos >= this.end || !u.length) break;
      const s0 = Math.max(pos, b.pos), s1 = Math.min(pos + u.length, b.pos + b.u.length);
      if (s1 > s0) b.u.set(u.subarray(s0 - pos, s1 - pos), s0 - b.pos);
    }
    if (pos + u.length > this.end) {
      const from = Math.max(0, this.end - pos);
      this.blocks.push({ pos: this.end, u: u.slice(from) });
      this.end = pos + u.length;
    }
  }
  blob(type) { return new Blob(this.blocks.map((b) => b.u), { type }); }
}

async function exportVideoBgMP4(o) {
  const { plan, project, audio, quality = 'high', onProgress, signal, range, file = null } = o;
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('此环境不支持视频编码（WebCodecs），无法导出带视频背景的成片。');
  }
  const [w, h] = J.outputSize(project);
  const fps = plan.fps;
  const bitrate = J.videoBitrate(w, h, fps, quality);
  const attempts = await J.videoAttempts(w, h, fps, bitrate);
  if (!attempts.length) throw new Error('此环境没有可用的视频编码器');
  const maxSide = Math.min(VIDEO_MAX_SIDE, Math.max(plan.W, plan.H));

  exporting = true;
  const tried = [];
  try {
    for (const vc of attempts) {
      try {
        if (file) { try { await file.seek(0); await file.truncate(0); } catch (e) {} }
        return await encodeWithVideoBg({
          plan, project, audio, quality, onProgress, signal, range, file, w, h, fps, vc, maxSide,
          note: tried.length ? `（${vc.label}，重试 ${tried.length}）` : '',
        });
      } catch (e) {
        if (signal && signal.aborted) throw new Error('已取消');
        if (e && e.jzFatal) throw e;
        tried.push(`${vc.label}/${vc.hw}: ${e && e.message ? e.message : e}`);
        console.warn('[custom-bg] 视频背景导出重试', vc.codec, vc.hw, e);
      }
    }
  } finally {
    exporting = false;
  }
  const err = new Error('视频背景导出失败。详细：' + tried.join(' ／ '));
  err.detail = tried;
  throw err;
}

async function encodeWithVideoBg({ plan, project, audio, quality, onProgress, signal, range, file, w, h, fps, vc, maxSide, note }) {
  const span = J.exportSpan(plan, range);
  const store = file ? null : new BgBlockStore();
  const target = file
    ? new Mp4Muxer.FileSystemWritableFileStreamTarget(file, { chunkSize: 8 * 1048576 })
    : new Mp4Muxer.StreamTarget({ onData: (data, pos) => store.write(data, pos), chunked: true, chunkSize: 8 * 1048576 });
  const muxOpts = { target, video: { codec: vc.mux, width: w, height: h, frameRate: fps }, fastStart: false, firstTimestampBehavior: 'offset' };
  const ac = (audio && audio.buffer && project.includeAudio !== false)
    ? await J.pickAudioCodec(48000, Math.min(2, audio.buffer.numberOfChannels)) : null;
  if (ac) muxOpts.audio = { codec: ac.mux, numberOfChannels: Math.min(2, audio.buffer.numberOfChannels), sampleRate: ac.sr };
  const muxer = new Mp4Muxer.Muxer(muxOpts);

  let err = null, outFrames = 0;
  const venc = new VideoEncoder({
    output: (chunk, meta) => { outFrames++; try { muxer.addVideoChunk(chunk, meta); } catch (e) { err = e; } },
    error: (e) => { err = e; },
  });
  venc.configure(Object.assign({}, vc.cfg, { latencyMode: 'quality' }));

  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false });
  const R = new J.Renderer();
  const total = Math.max(1, Math.round(span.dur * fps));
  const scale = w / plan.W;
  const prevRes = J.glyphs.maxRes;
  J.glyphs.maxRes = h >= 1000 ? 768 : 512;
  const closeEnc = () => { try { if (venc.state !== 'closed') venc.close(); } catch (e) {} };

  try {
    for (let i = 0; i < total; i++) {
      if (signal && signal.aborted) { closeEnc(); throw new Error('已取消'); }
      if (err) throw err;
      if (venc.state === 'closed') throw new Error('编码器已停止');
      const t = span.t0 + i / fps;
      /* ★ 与普通导出的唯一区别：先把这一帧要用到的视频画面解好 */
      await prepareFrameForExport(plan, t, maxSide);
      if (frameBytes > MP4_FRAME_BUDGET_BYTES) {
        /* 只留最近几帧，内存不随歌曲长度增长 */
        while (frameOrder.length > 6) dropFrame(frameOrder[0]);
      }
      /* exporting:true → 告诉渲染层不要再启动预览补帧，避免和这里的 await 抢 video 元素 */
      R.frame(ctx, plan, t, { scale, exporting: true });
      const vf = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      try { venc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); } finally { vf.close(); }
      let spins = 0;
      while (venc.encodeQueueSize > 4 && !err) {
        await new Promise((r) => setTimeout(r, 2));
        if (!document.hidden && ++spins > 15000) throw new Error('编码器没有响应');
      }
      if (i === Math.min(total - 1, fps * 3) && outFrames === 0) { await venc.flush(); if (!outFrames) throw new Error('编码器没有输出'); }
      if (i % 3 === 0) { onProgress && onProgress(i / total, `帧 ${i + 1}/${total}${note || ''}`); await new Promise((r) => setTimeout(r, 0)); }
    }
    await venc.flush();
    if (err) throw err;
  } catch (e) {
    closeEnc();
    throw e;
  } finally {
    J.glyphs.maxRes = prevRes;
  }
  closeEnc();
  if (outFrames < total * 0.98) throw new Error(`帧数不足（${outFrames}/${total}）`);

  if (ac) {
    onProgress && onProgress(0.99, '正在编码音频');
    const rs = await resampleAudio(audio.buffer, ac.sr, span.dur, span.t0);
    const chn = rs.numberOfChannels;
    let aChunks = 0, aEnd = 0, aErr = null;
    const aenc = new AudioEncoder({
      output: (chunk, meta) => { aChunks++; aEnd = Math.max(aEnd, chunk.timestamp + (chunk.duration || 0)); muxer.addAudioChunk(chunk, meta); },
      error: (e) => { aErr = e; },
    });
    aenc.configure({ codec: ac.codec, sampleRate: ac.sr, numberOfChannels: chn, bitrate: 192000 });
    const framesN = rs.length, block = 4800;
    for (let off = 0; off < framesN; off += block) {
      if (aErr) break;
      const n = Math.min(block, framesN - off);
      const data = new Float32Array(n * chn);
      for (let c = 0; c < chn; c++) data.set(rs.getChannelData(c).subarray(off, off + n), c * n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: ac.sr, numberOfFrames: n, numberOfChannels: chn, timestamp: Math.round(off * 1e6 / ac.sr), data });
      aenc.encode(ad); ad.close();
      if (aenc.encodeQueueSize > 16) await new Promise((r) => setTimeout(r, 1));
    }
    await aenc.flush(); aenc.close();
    const fatal = (m) => { const e = new Error(m); e.jzFatal = true; return e; };
    if (aErr) throw fatal('音频编码失败：' + (aErr.message || aErr));
    if (!aChunks || aEnd < (Math.min(span.dur, audio.buffer.duration - span.t0) - 0.5) * 1e6) throw fatal('音频编码中途停止了');
  }
  onProgress && onProgress(0.995, '正在完成文件');
  muxer.finalize();
  if (file) await file.close();
  onProgress && onProgress(1, '完成');
  const size = file ? null : store.end;
  return {
    blob: file ? null : store.blob('video/mp4'),
    size,
    codec: vc.label + (vc.hw === 'prefer-software' ? '（软件）' : '') + ' · 视频背景',
    audio: ac ? ac.mux : null,
    audioWanted: !!(audio && audio.buffer && project.includeAudio !== false),
    width: w, height: h, toFile: !!file,
  };
}

/* 音频重采样：与引擎内部 resample 等价（引擎未导出该函数）。 */
async function resampleAudio(buffer, sr, duration, offset = 0) {
  const chn = Math.min(2, buffer.numberOfChannels);
  const len = Math.ceil(duration * sr);
  const oc = new OfflineAudioContext(chn, len, sr);
  const src = oc.createBufferSource();
  src.buffer = buffer;
  src.connect(oc.destination);
  src.start(0, Math.max(0, offset));
  return oc.startRendering();
}

/* ---------------------------------------------------------------------------
 * 视频背景专用导出（PNG 序列 ZIP）
 * ------------------------------------------------------------------------- */
/* ZIP（store，不压缩）：与引擎内置 ZipWriter 等价（引擎内为私有类） */
const BG_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function bgCrc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = BG_CRC[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
class BgZipWriter {
  constructor() { this.parts = []; this.central = []; this.offset = 0; }
  add(name, u8) {
    const nb = new TextEncoder().encode(name);
    if (this.central.length / 2 >= 0xffff) throw new Error('ZIP 过大（最多 65,535 个文件）');
    if (this.offset + 30 + nb.length + u8.length > 0xffffffff) throw new Error('ZIP 超过 4GB');
    const crc = bgCrc32(u8);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, u8.length, true); lh.setUint32(22, u8.length, true);
    lh.setUint16(26, nb.length, true); lh.setUint16(28, 0, true);
    this.parts.push(lh.buffer, nb, u8);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, 0, true);
    ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true); ch.setUint32(20, u8.length, true);
    ch.setUint32(24, u8.length, true); ch.setUint16(28, nb.length, true); ch.setUint32(42, this.offset, true);
    this.central.push(ch.buffer, nb);
    this.offset += 30 + nb.length + u8.length;
  }
  finish() {
    const cdSize = this.central.reduce((s, p) => s + (p.byteLength != null ? p.byteLength : p.length), 0);
    const n = this.central.length / 2;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, n, true); end.setUint16(10, n, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, end.buffer], { type: 'application/zip' });
  }
}

async function exportVideoBgPNG(o) {
  const { plan, project, transparent, layers, onProgress, signal, every = 1, range } = o;
  const span = J.exportSpan(plan, range);
  const [w, h] = J.outputSize(project);
  const fps = plan.fps || 24;
  const total = Math.max(1, Math.round(span.dur * fps));
  const nFiles = Math.ceil(total / every) * (layers ? 2 : 1);
  if (nFiles > 0xffff) throw new Error('ZIP 过大（最多 65,535 个文件），请缩小范围或降低分辨率');

  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const R = new J.Renderer();
  const scale = w / plan.W;
  const maxSide = Math.min(VIDEO_MAX_SIDE, Math.max(plan.W, plan.H));
  const zip = new BgZipWriter();

  for (let i = 0; i < total; i += every) {
    if (signal && signal.aborted) throw new Error('已取消');
    const t = span.t0 + i / fps;
    await prepareFrameForExport(plan, t, maxSide);
    while (frameOrder.length > 6) dropFrame(frameOrder[0]);
    const name = `jizura_${String(i).padStart(5, '0')}.png`;
    for (const layer of (layers ? ['back', 'front'] : [null])) {
      R.frame(ctx, plan, t, { scale, transparent: transparent || !!layers, layer });
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      zip.add((layer ? layer + '/' : '') + name, new Uint8Array(await blob.arrayBuffer()));
    }
    onProgress && onProgress(i / total, `PNG ${i + 1}/${total}`);
  }
  onProgress && onProgress(1, '完成');
  return zip.finish();
}

/**
 * 导出时把「当前这一帧」需要的视频画面解好并画进目标 ctx。
 * 与 encodeMP4 的循环一一对应：调用方 await 本函数后再同步 frame()。
 * 只保留最近若干帧，内存恒定，与歌曲长度无关。
 */
async function prepareFrameForExport(plan, t, maxSide) {
  const bg = plan && plan.background;
  if (!bg || (!bg.defaultVideo && !bg.segments.some((s) => s.kind === 'video'))) return null;
  const fps = plan.fps || 24;
  const lines = plan.lines || [];
  let li = -1;
  for (let i = 0; i < lines.length; i++) { if (lines[i].start <= t) li = i; else break; }
  const seg = segmentForLine(bg, li);
  const info = infoOf(seg, bg, seg ? lineRange(plan, seg) : null, fps);
  if (!info || !info.videoId) return null;
  const vt = videoTimeAt(info, t);
  const idx = Math.floor(vt * fps + 1e-6);
  /* 只需要当前帧 + 少量邻帧（应对重复时间戳） */
  await decodeFrame(info.videoId, idx, fps, maxSide);
  return info;
}

/** 导出结束后释放帧缓存，避免长期占用内存。 */
function releaseExportCache() {
  frameOrder.slice().forEach(dropFrame);
}

function drawFitted(ctx, W, H, img, fit, alpha, blur) {
  const iw = img.width || img.videoWidth || 1;
  const ih = img.height || img.videoHeight || 1;
  const ar = iw / ih;
  const target = W / H;
  let dw, dh;
  if (fit === 'contain') {
    if (ar > target) { dw = W; dh = W / ar; } else { dh = H; dw = H * ar; }
  } else if (ar > target) {
    dh = H; dw = H * ar;
  } else {
    dw = W; dh = W / ar;
  }
  if (alpha <= 0.002) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (blur > 0.2 && ctx.filter !== undefined) ctx.filter = 'blur(' + blur.toFixed(2) + 'px)';
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  ctx.restore();
}

function fadeAlpha(info, t) {
  const from = Number(info.fromT);
  /* toT 可能为 null（全曲默认背景）→ Number(null) === 0，会把整段判成「已结束」
     并返回 0 透明度，表现为背景完全不显示。必须先判空。 */
  const to = info.toT == null ? Infinity : Number(info.toT);
  const fade = Math.max(0, Number(info.fade) || 0);
  if (!isFinite(from) || to <= from) return 1;
  if (!isFinite(to)) {
    if (t < from) return 0;
    if (fade <= 0.001) return 1;
    return J.clamp((t - from) / fade, 0, 1);
  }
  if (t < from || t > to) return 0;
  if (fade <= 0.001) return 1;
  return J.clamp(Math.min((t - from) / fade, (to - t) / fade, 1), 0, 1);
}

/* 视频在时间轴上的取帧位置：循环播放，可设起点与速度。 */
function videoTimeAt(info, t) {
  /* 计划阶段视频元数据可能还没加载好 → 用 id 反查一次，避免整段都取第 0 帧 */
  let dur = Number(info.videoDuration);
  if ((!isFinite(dur) || dur <= 0) && info.videoId) {
    const vm = vidMeta.get(info.videoId);
    if (vm && vm.duration > 0) dur = Number(vm.duration);
  }
  if (!isFinite(dur) || dur <= 0) return Math.max(0, Number(info.offset) || 0);
  const fromT = Number.isFinite(Number(info.fromT)) ? Number(info.fromT) : 0;
  const speed = Number(info.speed) > 0 ? Number(info.speed) : 1;
  let vt = (Number(info.offset) || 0) + Math.max(0, t - fromT) * speed;
  if (info.loop !== false) vt = vt % dur;
  else vt = Math.min(vt, Math.max(0, dur - 1e-3));
  return Math.max(0, vt);
}

function drawVideo(ctx, W, H, info, t) {
  const fps = Math.max(1, Number(info.fps) || 24);
  const vt = videoTimeAt(info, t);
  const idx = Math.floor(vt * fps + 1e-6);
  /* ★ 缓存里存的是 { cv, at } 记录，必须取 .cv —— 直接拿记录对象 drawImage 会抛异常，
     而引擎外层 try/catch 会把它静默吞掉，表现为「背景完全不显示」。 */
  const hit = frames.get(frameKey(info.videoId, idx));
  const cv = (hit && hit.cv) || nearestFrame(info.videoId, idx);
  const alpha = clamp01(info.opacity == null ? 1 : info.opacity) * fadeAlpha(info, t);
  if (!cv) {
    /* 预览：这一帧还没解出来 → 后台补上，本次先留空（不阻塞渲染）。
       导出时不会走到这里（导出前已 await 解好当前帧），且 _exporting 期间禁掉，
       避免异步补帧和导出抢同一个 <video> 元素。 */
    if (!exporting && typeof pumpAround === 'function') {
      try { pumpAround(info.videoId, idx, fps, Math.min(VIDEO_MAX_SIDE, Math.max(W, H)), 12); } catch (e) {}
    }
    return false;
  }
  if (alpha <= 0.002) return false;
  const fit = info.fit || 'cover';
  const ar = cv.width / Math.max(1, cv.height);
  const target = W / H;
  let dw, dh;
  if (fit === 'contain') {
    if (ar > target) { dw = W; dh = W / ar; } else { dh = H; dw = H * ar; }
  } else if (ar > target) { dh = H; dw = H * ar; } else { dw = W; dh = W / ar; }
  ctx.save();
  ctx.globalAlpha = alpha;
  if (info.blur > 0.2 && ctx.filter !== undefined) ctx.filter = 'blur(' + Number(info.blur).toFixed(2) + 'px)';
  ctx.drawImage(cv, (W - dw) / 2, (H - dh) / 2, dw, dh);
  ctx.restore();
  const dim = clampNum(info.dim, 0, 0.9, 0);
  if (dim > 0.002) {
    ctx.save();
    ctx.globalAlpha = dim;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  return true;
}

function drawPhoto(ctx, W, H, info, t) {
  if (!info) return false;
  if (info.videoId) return drawVideo(ctx, W, H, info, t);
  if (!info.imageId) return false;
  const primary = get(info.imageId);
  const base = info.baseId ? get(info.baseId) : null;
  if (!primary && !base) return false;
  const alpha = clamp01(info.opacity == null ? 1 : info.opacity) * fadeAlpha(info, t);
  if (alpha <= 0.002) return false;
  if (base && info.baseId !== info.imageId) drawFitted(ctx, W, H, base, info.fit || 'cover', clamp01(info.opacity == null ? 1 : info.opacity), info.blur || 0);
  if (primary) drawFitted(ctx, W, H, primary, info.fit || 'cover', alpha, info.blur || 0);
  const dim = clampNum(info.dim, 0, 0.9, 0);
  if (dim > 0.002) {
    ctx.save();
    ctx.globalAlpha = dim;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  return true;
}

function lineRange(plan, seg) {
  const lines = (plan && plan.lines) || [];
  const a = lines[Math.max(0, Math.min(lines.length - 1, seg.from))];
  const b = lines[Math.max(0, Math.min(lines.length - 1, seg.to))];
  if (!a || !b) return null;
  const fromT = Number.isFinite(a.start) ? a.start : 0;
  const toT = Number.isFinite(b.visEnd) ? b.visEnd : (Number.isFinite(b.end) ? b.end : fromT + 3);
  return { fromT, toT: Math.max(fromT + 0.05, toT) };
}

function segmentForLine(bg, line) {
  if (!bg || !Array.isArray(bg.segments)) return null;
  for (const seg of bg.segments) {
    if (line >= seg.from && line <= seg.to) return seg;
  }
  return null;
}

/** 把一个分段（或全曲默认）解析成渲染用的信息对象。 */
function infoOf(seg, bg, range, fps) {
  if (seg && seg.kind === 'video') {
    const vm = vidMeta.get(seg.videoId) || {};
    return {
      videoId: seg.videoId,
      videoDuration: vm.duration || 0,
      baseId: null,
      fromT: range ? range.fromT : 0,
      toT: range ? range.toT : null,
      fit: seg.fit, opacity: seg.opacity, dim: seg.dim, blur: seg.blur, fade: seg.fade,
      offset: seg.offset, loop: seg.loop, speed: seg.speed, fps,
      segmentId: seg.id,
    };
  }
  if (seg) {
    return {
      imageId: seg.imageId,
      baseId: bg.defaultImage,
      fromT: range ? range.fromT : 0,
      toT: range ? range.toT : null,
      fit: seg.fit, opacity: seg.opacity, dim: seg.dim, blur: seg.blur, fade: seg.fade,
      segmentId: seg.id,
    };
  }
  if (bg.defaultVideo) {
    const vm = vidMeta.get(bg.defaultVideo) || {};
    return {
      videoId: bg.defaultVideo,
      videoDuration: vm.duration || 0,
      baseId: null,
      fromT: 0,
      toT: null,
      fit: 'cover', opacity: 1, dim: 0.18, blur: 0, fade: 0,
      offset: 0, loop: true, speed: 1, fps,
      segmentId: null,
    };
  }
  if (bg.defaultImage) {
    return {
      imageId: bg.defaultImage,
      baseId: null,
      fromT: 0,
      toT: null,
      fit: 'cover', opacity: 1, dim: 0.18, blur: 0, fade: 0,
      segmentId: null,
    };
  }
  return null;
}

function applyToPlan(plan, project) {
  if (!plan) return plan;
  const bg = normalize(project && project.background);
  plan.background = bg;
  if (!bg.defaultImage && !bg.defaultVideo && !bg.segments.length) return plan;
  const cuts = plan.cuts || [];
  const fps = plan.fps || 24;
  for (const cut of cuts) {
    if (!cut) continue;
    const seg = segmentForLine(bg, cut.line);
    if (!seg && !bg.defaultImage && !bg.defaultVideo) continue;
    const range = seg ? lineRange(plan, seg) : null;
    const info = infoOf(seg, bg, range, fps);
    if (!info) continue;
    cut.bg = 'customPhoto';
    cut.bgP = Object.assign({}, info, { toT: info.toT == null ? (plan.duration || 0) : info.toT });
  }
  return plan;
}

function resolveFolia(plan, t) {
  if (!plan || plan.keyBg) return null;
  const bg = plan.background;
  if (!bg || (!bg.defaultImage && !bg.defaultVideo && !bg.segments.length)) return null;
  let lineIndex = -1;
  const lines = plan.lines || [];
  if (J.FOLIA && J.FOLIA.lineAt) {
    const cur = J.FOLIA.lineAt(plan, t);
    lineIndex = cur && Number.isInteger(cur.index) ? cur.index : -1;
  } else {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].start <= t) lineIndex = i; else break;
    }
  }
  const seg = segmentForLine(bg, lineIndex);
  if (!seg && !bg.defaultImage && !bg.defaultVideo) return null;
  const range = seg ? lineRange(plan, seg) : null;
  const info = infoOf(seg, bg, range, plan.fps || 24);
  if (!info) return null;
  info.toT = info.toT == null ? (plan.duration || 0) : info.toT;
  return info;
}

/* ---------- 原生动画背景注册（special：不进随机池） ---------- */
if (J.register) {
  J.register('bg', 'customPhoto', {
    name: '自定义背景',
    special: true,
    draw(env, P) {
      /* 视频与图片二选一：只判 imageId 会把视频背景直接吞掉 */
      if (!P || (!P.imageId && !P.videoId) || !env || !env.ctx) return;
      drawPhoto(env.ctx, env.W, env.H, P, env.t);
    },
  }, 'custom-bg');
}

/* ---------- Folia 绘制入口（folia.js 调用） ---------- */
if (J.FOLIA) {
  J.FOLIA.customBg = {
    resolve: resolveFolia,
    hasImage,
    pump(videoId, t, fps, maxSide) {
      const vm = vidMeta.get(videoId);
      const dur = vm && vm.duration ? vm.duration : 0;
      const idx = Math.floor((dur > 0 ? (t % dur) : t) * Math.max(1, fps));
      pumpAround(videoId, idx, fps, maxSide, 12);
    },
    draw(ctx, plan, t, info) {
      return drawPhoto(ctx, plan.W, plan.H, info, t);
    },
  };
}

/* ---------- 导出前等待图片解码 ---------- */
const origMP4 = J.exportMP4;
if (typeof origMP4 === 'function') {
  J.exportMP4 = async function (o) {
    if (!o || !o.project) return origMP4.call(J, o);
    try { await prefetchProject(o.project); } catch (e) {}
    let warmed = null;
    /* 有视频背景时走专用导出（逐帧异步解码，帧精确、内存恒定）；
       纯图片背景继续走原引擎导出，行为零变化。 */
    if (hasVideoBackground(o.project)) {
      try { return await exportVideoBgMP4(o); }
      finally { releaseExportCache(); }
    }
    return origMP4.call(J, o);
  };
}
const origPNG = J.exportPNGZip;
if (typeof origPNG === 'function') {
  J.exportPNGZip = async function (o) {
    if (!o || !o.project) return origPNG.call(J, o);
    try { await prefetchProject(o.project); } catch (e) {}
    let warmed = null;
    if (hasVideoBackground(o.project)) {
      try { return await exportVideoBgPNG(o); }
      finally { releaseExportCache(); }
    }
    return origPNG.call(J, o);
  };
}

J.CUSTOM_BG = {
  importFile,
  importVideo,
  isVideoFile,
  isImageFile,
  load,
  loadVideo,
  get,
  isReady,
  hasImage,
  list,
  remove,
  normalize,
  collectIds,
  prefetchProject,
  releaseExportCache,
  decodeFrame,
  nearestFrame,
  videoTimeAt,
  applyToPlan,
  resolveFolia,
  drawPhoto,
  clearVideoFrames,
  DB_NAME,
};
})();
