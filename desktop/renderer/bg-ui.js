/* ============================================================
   JIZURA desktop — 自定义背景面板
   ------------------------------------------------------------
   挂在「风格」tab 顶部（Folia 面板之上）。独立文件，不手改 legacy-ui.js。
   · 图片入库：J.CUSTOM_BG.importFile（IndexedDB，自动压缩）
   · 全曲默认背景 / 按歌词行分段
   · 与 mobile/src/features/BackgroundPanel.tsx 共用 core/custom-bg.js
   ============================================================ */
(() => {
'use strict';

const $ = (id) => document.getElementById(id);
const app = () => window.JIZURA_APP;
const J = () => window.J;
const bgApi = () => window.J && window.J.CUSTOM_BG;

let images = [];
let busy = false;
let lastSig = '';

function currentLineIndex() {
  const a = app();
  const j = J();
  if (!a || !a.state.plan || !j || !j.FOLIA) return 0;
  const cur = j.FOLIA.lineAt(a.state.plan, a.state.t);
  return cur && Number.isInteger(cur.index) ? Math.max(0, cur.index) : 0;
}

function lineLabel(i) {
  const a = app();
  const ln = a && a.state.plan ? a.state.plan.lines[i] : null;
  if (!ln) return '第 ' + (i + 1) + ' 行';
  if (ln.interlude) return '第 ' + (i + 1) + ' 行 · 间奏';
  const text = String(ln.text || '').replace(/\s+/g, ' ').trim();
  return '第 ' + (i + 1) + ' 行' + (text ? ' · ' + (text.length > 12 ? text.slice(0, 12) + '…' : text) : '');
}

function imgMeta(id) {
  return images.find((m) => m.id === id) || null;
}

function thumbFor(id) {
  const m = imgMeta(id);
  return m && m.thumb ? m.thumb : '';
}

function isVideoId(id) { return typeof id === 'string' && id.indexOf('vid_') === 0; }

function metaLine(id) {
  const m = imgMeta(id);
  if (!m) return '素材缺失（可重新导入）';
  if (m.kind === 'video') {
    const d = Number(m.duration) || 0;
    return `${m.name} · 视频 ${d.toFixed(1)}s · ${m.w}×${m.h}`;
  }
  return m.name || '图片';
}

function defaultCard(bg) {
  const cur = bg.defaultVideo || bg.defaultImage;
  const on = !!cur;
  const thumb = on ? thumbFor(cur) : '';
  return `
    <div class="bg-default${on ? ' is-on' : ''}">
      <div class="bg-default__thumb">${thumb ? `<img src="${thumb}" alt="">` : '<span>跟随风格</span>'}${on && isVideoId(cur) ? '<i class="bg-media-badge">视频</i>' : ''}</div>
      <div class="bg-default__meta">
        <b>全曲默认背景</b>
        <small>${on ? metaLine(cur) : '未设置 · 使用当前风格自带背景'}</small>
      </div>
      <button type="button" class="ghost small" data-bg-clear-default ${on ? '' : 'disabled'}>清除</button>
    </div>`;
}

function segmentRow(seg) {
  const mid = seg.videoId || seg.imageId;
  const thumb = thumbFor(mid);
  const name = (imgMeta(mid) || {}).name || '素材缺失';
  const isVideo = seg.kind === 'video';
  return `
    <details class="bg-seg" data-seg="${seg.id}">
      <summary>
        <span class="bg-seg__thumb">${thumb ? `<img src="${thumb}" alt="">` : '<i>?</i>'}${isVideo ? '<i class="bg-media-badge">视频</i>' : ''}</span>
        <span class="bg-seg__head">
          <b>${lineLabel(seg.from)} → ${lineLabel(seg.to)}</b>
          <small>${name}</small>
        </span>
        <button type="button" class="ghost small bg-seg__del" data-bg-del="${seg.id}">删除</button>
      </summary>
      <div class="bg-seg__body">
        <label class="bg-field">适配
          <select data-seg-field="fit">
            <option value="cover"${seg.fit === 'cover' ? ' selected' : ''}>铺满（裁切）</option>
            <option value="contain"${seg.fit === 'contain' ? ' selected' : ''}>完整显示</option>
          </select>
        </label>
        <div class="bg-rows">
          <label class="bg-range">透明度 <input type="range" min="0" max="1" step="0.01" value="${seg.opacity}" data-seg-field="opacity"><b>${Math.round(seg.opacity * 100)}</b></label>
          <label class="bg-range">压暗 <input type="range" min="0" max="0.9" step="0.01" value="${seg.dim}" data-seg-field="dim"><b>${Math.round(seg.dim * 100)}</b></label>
          <label class="bg-range">模糊 <input type="range" min="0" max="24" step="0.5" value="${seg.blur}" data-seg-field="blur"><b>${seg.blur}</b></label>
          <label class="bg-range">淡入淡出 <input type="range" min="0" max="3" step="0.05" value="${seg.fade}" data-seg-field="fade"><b>${seg.fade}</b></label>
          ${isVideo ? `
          <label class="bg-range">起点 <input type="range" min="0" max="${Math.max(0.1, (Number((imgMeta(mid) || {}).duration) || 1) - 0.1).toFixed(2)}" step="0.1" value="${seg.offset || 0}" data-seg-field="offset"><b>${(seg.offset || 0).toFixed(1)}s</b></label>
          <label class="bg-range">速度 <input type="range" min="0.25" max="3" step="0.05" value="${seg.speed || 1}" data-seg-field="speed"><b>${(seg.speed || 1).toFixed(2)}×</b></label>
          ` : ''}
        </div>
      </div>
    </details>`;
}

function library(bg) {
  if (!images.length) {
    return '<p class="bg-empty">还没有素材。点「＋ 导入图片 / 视频」，素材会存在本机，不会写进项目 JSON。</p>';
  }
  const cur = bg.defaultVideo || bg.defaultImage;
  return images.map((m) => `
    <div class="bg-thumb-wrap">
      <button type="button" class="bg-thumb${cur === m.id ? ' is-on' : ''}" data-bg-pick="${m.id}" title="${m.name}">
        ${m.thumb ? `<img src="${m.thumb}" alt="">` : '<span>无预览</span>'}
        ${m.kind === 'video' ? '<i class="bg-media-badge">视频</i>' : ''}
        <small>${m.name}</small>
      </button>
      <button type="button" class="bg-thumb-del" data-bg-remove="${m.id}" title="从图片库删除此素材" aria-label="删除">×</button>
    </div>`).join('');
}

function renderPanel() {
  const a = app();
  const api = bgApi();
  if (!a || !api || !$('bgPanel')) return;
  const bg = a.queries.background ? a.queries.background() : api.normalize(a.state.project.background);
  const wrap = $('bgPanel');
  if (!wrap.dataset.built) {
    wrap.dataset.built = '1';
    wrap.innerHTML = `
      <div class="bg-head">
        <h3>自定义背景</h3>
        <span class="muted">全曲默认 · 按歌词行分段</span>
      </div>
      <div class="bg-toolbar">
        <button type="button" id="bgImport" class="primary small">＋ 导入图片 / 视频</button>
        <button type="button" id="bgAddSeg" class="ghost small">用当前行新建分段</button>
        <span id="bgStatus" class="muted mono"></span>
      </div>
      <div class="bg-body">
        <div id="bgDefault"></div>
        <h4>图片库</h4>
        <div id="bgLibrary" class="bg-library"></div>
        <h4>分段</h4>
        <div id="bgSegments"></div>
      </div>`;
    $('bgImport').addEventListener('click', doImport);
    $('bgAddSeg').addEventListener('click', doAddSegment);
    $('bgDefault').addEventListener('click', (e) => {
      const b = e.target.closest('[data-bg-clear-default]');
      if (!b) return;
      app()?.actions.clearBackgroundDefault?.();
    });
    $('bgLibrary').addEventListener('click', (e) => {
      const del = e.target.closest('[data-bg-remove]');
      if (del) {
        e.preventDefault(); e.stopPropagation();
        var rid = del.dataset.bgRemove;
        var run = function () {
          var p = app()?.actions.removeBackgroundMedia?.(rid);
          if (p && p.then) p.then(function () { return api.list(); }).then(function (list) { images = list; renderPanel(); });
          else { api.list().then(function (list) { images = list; renderPanel(); }); }
        };
        try {
          if (typeof window.confirm === 'function' && !window.confirm('从图片库删除此素材？已用到它的默认背景/分段也会被移除。')) return;
        } catch (e2) {}
        run();
        return;
      }
      const b = e.target.closest('[data-bg-pick]');
      if (!b) return;
      app()?.actions.setBackgroundDefault?.(b.dataset.bgPick);
    });
    $('bgSegments').addEventListener('click', (e) => {
      const del = e.target.closest('[data-bg-del]');
      if (del) {
        e.preventDefault(); e.stopPropagation();
        app()?.actions.removeBackgroundSegment?.(del.dataset.bgDel);
        return;
      }
    });
    $('bgSegments').addEventListener('input', (e) => {
      const inp = e.target.closest('[data-seg-field]');
      if (!inp) return;
      const row = inp.closest('[data-seg]');
      if (!row) return;
      const seg = (app()?.queries.background?.().segments || []).find((s) => s.id === row.dataset.seg);
      if (!seg) return;
      const field = inp.dataset.segField;
      const val = field === 'fit' ? inp.value : parseFloat(inp.value);
      const b = inp.parentNode.querySelector('b');
      if (b && field !== 'fit') {
        if (field === 'offset') b.textContent = val.toFixed(1) + 's';
        else if (field === 'speed') b.textContent = val.toFixed(2) + '×';
        else if (field === 'blur') b.textContent = String(val);
        else b.textContent = String(Math.round(val * 100));
      }
      app()?.actions.updateBackgroundSegment?.(seg.id, { [field]: val });
    });
    $('bgSegments').addEventListener('change', () => app()?.actions.commitBackground?.());
  }
  $('bgDefault').innerHTML = defaultCard(bg);
  $('bgLibrary').innerHTML = library(bg);
  $('bgSegments').innerHTML = bg.segments.length
    ? bg.segments.map(segmentRow).join('')
    : '<p class="bg-empty">还没有分段。把播放头停在要换背景的那一行，点「用当前行新建分段」。</p>';
}

async function doImport() {
  const a = app();
  const api = bgApi();
  if (!a || !api || busy) return;
  const host = a.getHost ? a.getHost() : null;
  if (!host || typeof host.openFile !== 'function') {
    a.view.onToast('当前环境没有文件选择器');
    return;
  }
  const f = await host.openFile('image/*,video/*');
  if (!f) return;
  busy = true;
  const st = $('bgStatus');
  const isVid = api.isVideoFile ? api.isVideoFile(f) : false;
  if (st) st.textContent = isVid ? '正在读取视频信息…' : '正在处理图片…';
  try {
    const meta = await api.importFile(f);
    images = await api.list();
    renderPanel();
    app()?.actions.setBackgroundDefault?.(meta.id);
    app()?.view.onToast(
      (meta.kind === 'video' ? '背景视频已导入：' : '背景图片已导入：') + meta.name +
      (meta.kind === 'video' ? '（' + Number(meta.duration).toFixed(1) + ' 秒，预览播放时会边播边解码）' : ''),
    );
  } catch (e) {
    app()?.view.onToast('导入失败：' + (e && e.message ? e.message : e));
  } finally {
    busy = false;
    if ($('bgStatus')) $('bgStatus').textContent = '';
  }
}

function doAddSegment() {
  const a = app();
  const api = bgApi();
  if (!a || !api) return;
  const bg = a.queries.background();
  const idx = currentLineIndex();
  const cur = bg.defaultVideo || bg.defaultImage || (images[0] && images[0].id);
  if (!cur) {
    a.view.onToast('先导入一张图片或一段视频');
    return;
  }
  const id = a.actions.setBackgroundSegment(
    isVideoId(cur) ? { videoId: cur, from: idx, to: idx } : { imageId: cur, from: idx, to: idx },
  );
  const row = $('bgSegments') && $('bgSegments').querySelector('[data-seg="' + id + '"]');
  if (row) row.open = true;
}

function boot() {
  const pane = document.querySelector('.tabpane[data-pane="style"]');
  if (!pane) {
    window.__JZ_BG_PROBE = { panel: false, reason: 'style pane missing' };
    return;
  }
  if ($('bgPanel')) {
    window.__JZ_BG_PROBE = { panel: true, reuse: true };
    return;
  }
  const box = document.createElement('section');
  box.id = 'bgPanel';
  box.className = 'bg-panel';
  pane.insertBefore(box, pane.firstChild);
  const api = bgApi();
  if (api) api.list().then((list) => { images = list; renderPanel(); }).catch(() => renderPanel());
  renderPanel();
  try {
    window.__JZ_BG_PROBE = {
      panel: !!$('bgPanel'),
      importBtn: !!$('bgImport'),
      addSegBtn: !!$('bgAddSeg'),
      runtime: !!api,
      imageCount: images.length,
      segments: (app()?.queries.background?.().segments || []).length,
    };
  } catch (e) {
    window.__JZ_BG_PROBE = { panel: false, error: String(e) };
  }
  let last = 0;
  setInterval(() => {
    const a = app();
    if (!a || !a.state.project) return;
    const now = Date.now();
    if (now - last < 350) return;
    last = now;
    const bg = a.queries.background ? a.queries.background() : null;
    const sig = JSON.stringify(bg || {}) + '|' + images.length;
    if (sig !== lastSig) { lastSig = sig; renderPanel(); }
  }, 400);
  renderPanel();
}

window.addEventListener('jizura:host-ready', () => setTimeout(boot, 80), { once: true });
if (window.JIZURA_APP && window.JIZURA_APP.state && window.JIZURA_APP.state.project) setTimeout(boot, 160);
})();
