/* ============================================================
   JIZURA desktop — 水印面板
   ------------------------------------------------------------
   挂在「风格」tab（背景面板之下）。两类水印：
     · 图片：仅 PNG（透明图层），可调透明度 / 位置 / 大小
     · 文字：可调字体 / 颜色 / 位置 / 透明度 / 大小
   数据在 project.watermark，由 core/edit-ext.js 绘制。
   ============================================================ */
(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const app = () => window.JIZURA_APP;
const cur = () => { const a = app(); return a && a.state.plan ? a.state.plan.watermark : null; };
/* 勾选「启用」时若既无图片也无文字，自动填入的默认文字（保证启用后水印立即可见） */
const WM_DEFAULT_TEXT = 'JIZURA';
const WM_STATE = { sliding: () => false };
/** 按 patch 推导应写入的 mode：
 *  · patch.mode === 'off' → 'off'
 *  · 'image' → 有 imageId 才生效，否则回退文字
 *  · 'text' → 文字为空时自动填入默认文字（而非被 wmNorm 打回 off） */
function applyMode(patch) {
  const w = cur(); if (!w) return patch || {};
  const p = Object.assign({}, patch || {});
  const img = Object.assign({}, w.image, p.image || {});
  const txt = Object.assign({}, w.text, p.text || {});
  if (p.mode === 'off') return p;
  if (p.mode === 'image') {
    if (img.imageId) return p;
    p.mode = 'text';                       // 没有图片：回退文字水印
  }
  if (p.mode === 'text') {
    if (!String(txt.text || '').trim()) { p.text = Object.assign({}, txt, { text: WM_DEFAULT_TEXT }); p.mode = 'text'; }
    return p;
  }
  return p;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (v) => Math.round(v * 100);
const isText = (w) => w.mode === 'text';
function previewOf(id) { const J = window.J; if (!J || !J.CUSTOM_BG || !J.CUSTOM_BG.get) return ''; const img = J.CUSTOM_BG.get(id); if (img && img.width) { try { const c = document.createElement('canvas'); const k = 96 / Math.max(img.width, img.height); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/png'); } catch (e) { return ''; } } return ''; }

function fontOptions(sel) {
  const J = window.J;
  if (!J || !J.FONTS) return '<option value="">默认字体</option>';
  return '<option value="">默认字体</option>' + Object.entries(J.FONTS).map(([k, f]) =>
    `<option value="${esc(k)}" ${sel === k ? 'selected' : ''}>${esc(f.label || k)}</option>`).join('');
}

function build() {
  const w = cur(); if (!w) return;
  const imgOn = w.mode === 'image';
  const op = pct(imgOn ? w.image.opacity : w.text.opacity);
  const px = pct(imgOn ? w.image.x : w.text.x);
  const py = pct(imgOn ? w.image.y : w.text.y);
  const box = $('wmPanel');
  box.innerHTML = `
    <div class="wm-head">
      <h3>水印</h3>
      <label class="check"><input id="wmOn" type="checkbox" ${w.mode !== 'off' ? 'checked' : ''}><span>启用</span></label>
      <div class="wm-kind">
        <button type="button" data-wm-kind="image" aria-pressed="${imgOn}">PNG 图片</button>
        <button type="button" data-wm-kind="text" aria-pressed="${isText(w)}">文字</button>
      </div>
    </div>
    <div class="wm-body" ${w.mode === 'off' ? 'hidden' : ''}>
      <div class="wm-grid">
        <label class="wm-slot" id="wmSlot" title="点击选择 PNG（必须带透明图层）">${previewOf(w.image.imageId) ? `<img src="${previewOf(w.image.imageId)}" alt="">` : '<span>＋ 导入 PNG</span>'}</label>
        <div class="wm-fields">
          <label class="field">透明度<input id="wmOpacity" type="range" min="5" max="100" step="1" value="${op}"><b id="wmOpacityV">${op}%</b></label>
          <label class="field" data-only="text">文字<input id="wmText" type="text" maxlength="200" placeholder="例如：@你的名字" value="${esc(w.text.text)}"></label>
          <label class="field" data-only="text">字体<select id="wmFont">${fontOptions(w.text.font)}</select></label>
          <label class="field" data-only="text">颜色<input id="wmColor" type="color" value="${esc(w.text.color)}"></label>
          <label class="field" data-only="text">大小<input id="wmSize" type="number" min="6" max="250" step="1" value="${Math.round(w.text.size)}"></label>
          <label class="field" data-only="image">大小<input id="wmScale" type="range" min="5" max="100" step="1" value="${pct(w.image.scale)}"><b id="wmScaleV">${pct(w.image.scale)}%</b></label>
        </div>
      </div>
      <div class="wm-pos">
        <span class="muted">位置</span>
        <label class="field">横向<input id="wmX" type="range" min="0" max="100" step="1" value="${px}"><b id="wmXV">${px}%</b></label>
        <label class="field">纵向<input id="wmY" type="range" min="0" max="100" step="1" value="${py}"><b id="wmYV">${py}%</b></label>
      </div>
      <p class="wm-tip muted">PNG 需带透明图层。文字水印使用所选字体，默认为系统无衬线字体。</p>
    </div>`;
  applyKind(box, imgOn);
  bind(box);
}

function setBoth(key, v) { app().actions.setWatermark({ image: Object.assign({}, cur().image, { [key]: v }), text: Object.assign({}, cur().text, { [key]: v }) }); }

function applyKind(box, imgOn) {
  box.querySelectorAll('[data-only]').forEach((el) => { el.hidden = imgOn ? el.dataset.only !== 'image' : el.dataset.only !== 'text'; });
}

function bind(box) {
  if (box.dataset.bound) return;
  box.dataset.bound = '1';
  /* 拖动滑条期间不重建 DOM：input → setWatermark → onWatermark → rebuild 会把正在拖的滑条销毁，
     表现为「只能点一下、拖不动」。拖动中只更新右侧数值文本，松手后再整体同步。 */
  let sliding = false;
  WM_STATE.sliding = () => sliding;
  box.addEventListener('click', (e) => {
    const kind = e.target.closest('[data-wm-kind]');
    if (kind) { app().actions.setWatermark(applyMode({ mode: kind.dataset.wmKind })); build(); return; }
    if (e.target.closest('#wmSlot') || e.target.id === 'wmSlot') importPng();
  });
  box.addEventListener('change', (e) => {
    const id = e.target.id, v = e.target.value;
    if (id === 'wmOn') { app().actions.setWatermark(e.target.checked ? applyMode({ mode: cur().image.imageId ? 'image' : 'text' }) : { mode: 'off' }); build(); return; }
    if (id === 'wmText') { app().actions.setWatermark({ mode: 'text', text: Object.assign({}, cur().text, { text: v }) }); return; }
    if (id === 'wmFont') { app().actions.setWatermark({ mode: 'text', text: Object.assign({}, cur().text, { font: v }) }); return; }
    if (id === 'wmColor') { app().actions.setWatermark({ mode: 'text', text: Object.assign({}, cur().text, { color: v }) }); return; }
    if (id === 'wmSize') { app().actions.setWatermark({ mode: 'text', text: Object.assign({}, cur().text, { size: +v }) }); return; }
  });
  box.addEventListener('input', (e) => {
    const id = e.target.id, raw = e.target.value;
    sliding = true;
    if (id === 'wmOpacity') { const v = +raw / 100; setBoth('opacity', v); $('wmOpacityV').textContent = raw + '%'; return; }
    if (id === 'wmScale') { app().actions.setWatermark({ image: Object.assign({}, cur().image, { scale: +raw / 100 }) }); $('wmScaleV').textContent = raw + '%'; return; }
    if (id === 'wmX') { const v = +raw / 100; setBoth('x', v); $('wmXV').textContent = raw + '%'; return; }
    if (id === 'wmY') { const v = +raw / 100; setBoth('y', v); $('wmYV').textContent = raw + '%'; return; }
    sliding = false;
  });
  /* 松手：结束拖动态，同步一次面板（不丢焦点） */
  box.addEventListener('pointerup', () => { if (sliding) { sliding = false; syncValues(box); } });
  box.addEventListener('pointercancel', () => { sliding = false; });
  box.addEventListener('change', (e) => { if (e.target.type === 'range') { sliding = false; syncValues(box); } });
}

/* 只刷新数值显示，不重建 DOM（保留正在交互的控件） */
function syncValues(box) {
  const w = cur(); if (!w) return;
  const imgOn = w.mode === 'image';
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set('wmOpacityV', Math.round((imgOn ? w.image.opacity : w.text.opacity) * 100) + '%');
  set('wmScaleV', Math.round(w.image.scale * 100) + '%');
  set('wmXV', Math.round((imgOn ? w.image.x : w.text.x) * 100) + '%');
  set('wmYV', Math.round((imgOn ? w.image.y : w.text.y) * 100) + '%');
}

async function importPng() {
  const a = app();
  const host = a && a.getHost ? a.getHost() : null;
  if (!host || typeof host.openFile !== 'function') { a.view.onToast('当前环境没有文件选择器'); return; }
  const f = await host.openFile('image/png');
  if (!f) return;
  if (!/\.png$/i.test(f.name || '') && f.type !== 'image/png') { a.view.onToast('水印只支持 PNG（透明图层）图片'); return; }
  try {
    const meta = await window.J.CUSTOM_BG.importFile(f);
    a.actions.setWatermark({ mode: 'image', image: Object.assign({}, cur().image, { imageId: meta.id }) });
    a.actions.replan();
    build();
    a.view.onToast('水印图片已导入：' + meta.name);
  } catch (e) { a.view.onToast('水印导入失败：' + (e && e.message ? e.message : e)); }
}

function boot() {
  const pane = document.querySelector('.tabpane[data-pane="style"]');
  if (!pane || $('wmPanel')) return;
  const box = document.createElement('section');
  box.id = 'wmPanel';
  box.className = 'wm-panel';
  const bg = $('bgPanel');
  if (bg && bg.parentNode === pane) bg.insertAdjacentElement('afterend', box); else pane.insertBefore(box, pane.firstChild);
  build();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
/* 控制器 → 面板：拖动滑条期间跳过重建，避免销毁正在拖的控件 */
window.__JZ_WM = {
  rebuild: () => { if (WM_STATE.sliding()) return; build(); },
};
})();
