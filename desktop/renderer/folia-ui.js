/* ============================================================
   JIZURA desktop — Folia 面板（独立挂载，不改 legacy-ui.js）
   ------------------------------------------------------------
   挂在「风格」tab 顶部：
     · 原生 / Folia 渲染层切换
     · 15 个 Folia 模式卡片（真实渲染缩略图）
     · 独立「Folia 随机」按钮
     · 调色板 / 参数 / 种子
   ============================================================ */
(() => {
'use strict';

const $ = (id) => document.getElementById(id);
const app = () => window.JIZURA_APP;
const J = () => window.J;

let thumbRenderer = null;
const thumbPlans = new Map();

function thumbPlan(modeId, project) {
  const j = J();
  if (!j || !j.FOLIA) return null;
  const key = modeId + '|' + project.foliaPalette + '|' + project.aspect;
  if (thumbPlans.has(key)) return thumbPlans.get(key);
  const fake = Object.assign({}, project, {
    mode: 'folia',
    foliaMode: modeId,
    foliaParams: j.FOLIA.defaultParams(modeId),
    foliaSeed: 1234567,
  });
  let plan = null;
  try {
    plan = j.plan(fake, null);
    j.FOLIA.attach(plan, fake);
  } catch (e) {
    return null;
  }
  thumbPlans.set(key, plan);
  if (thumbPlans.size > 60) {
    const oldest = thumbPlans.keys().next().value;
    if (oldest !== undefined) thumbPlans.delete(oldest);
  }
  return plan;
}

function paintThumb(cv, modeId, project) {
  const j = J();
  const plan = thumbPlan(modeId, project);
  const ctx = cv.getContext('2d');
  if (!j || !plan) {
    ctx.fillStyle = '#131316';
    ctx.fillRect(0, 0, cv.width, cv.height);
    return;
  }
  if (!thumbRenderer) thumbRenderer = new j.Renderer();
  const line = plan.lines && plan.lines[0];
  const t = line ? line.start + Math.min(1.2, (line.visEnd - line.start) * 0.45) : 1.2;
  try {
    thumbRenderer.frame(ctx, plan, t, {
      scale: Math.min(cv.width / plan.W, cv.height / plan.H),
      fast: true,
    });
  } catch (e) {
    ctx.fillStyle = '#131316';
    ctx.fillRect(0, 0, cv.width, cv.height);
  }
}

/* ---------------------------------------------------------------------------
 * 面板骨架
 * ------------------------------------------------------------------------- */
function buildPanel() {
  const pane = document.querySelector('.tabpane[data-pane="style"]');
  if (!pane || $('foliaPanel')) return;
  const box = document.createElement('section');
  box.id = 'foliaPanel';
  box.className = 'folia-panel';
  box.innerHTML = `
    <div class="folia-head">
      <h3>Folia 动画</h3>
      <span class="muted">独立模式 · 不参与原生随机</span>
    </div>
    <div class="folia-mode-seg" role="radiogroup" aria-label="动画引擎">
      <button type="button" data-folia-mode="native" role="radio">原生动画</button>
      <button type="button" data-folia-mode="folia" role="radio">Folia 动画</button>
      <button type="button" data-folia-mode="zilux2" role="radio">Zilux2 动画</button>
    </div>
    <div class="folia-body" hidden>
      <div class="folia-actions">
        <button type="button" id="foliaRandomBtn" class="primary">✦ Folia 随机</button>
        <span class="muted">模式 · 参数 · 调色板 · 种子</span>
      </div>
      <div id="foliaModes" class="folia-modes"></div>
      <h4>调色板</h4>
      <div id="foliaPalettes" class="folia-palettes"></div>
      <h4 id="foliaParamsTitle">参数</h4>
      <div id="foliaParams" class="folia-params"></div>
      <div class="folia-seed">
        <label>种子 <input id="foliaSeed" type="text" inputmode="numeric"></label>
        <button type="button" id="foliaSeedNew" class="ghost small">新种子</button>
      </div>
    </div>`;
  pane.insertBefore(box, pane.firstChild);

  box.querySelectorAll('[data-folia-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      const a = app();
      if (!a) return;
      a.actions.setRenderMode(b.dataset.foliaMode);
    });
  });
  $('foliaRandomBtn').addEventListener('click', () => app()?.actions.foliaRandom?.());
  $('foliaSeedNew').addEventListener('click', () => {
    const a = app();
    if (!a) return;
    a.state.project.foliaSeed = (Math.random() * 1e9) | 0;
    a.actions.replan();
  });
  $('foliaSeed').addEventListener('change', (e) => {
    const a = app();
    const n = parseInt(e.target.value, 10);
    if (!a || !Number.isFinite(n)) return;
    a.state.project.foliaSeed = n | 0;
    a.actions.replan();
  });
}

/* ---------------------------------------------------------------------------
 * 渲染
 * ------------------------------------------------------------------------- */
function render() {
  const a = app();
  const j = J();
  if (!a || !j || !j.FOLIA || !$('foliaPanel')) return;
  const p = a.state.project;
  if (!p) return;

  const isFolia = p.mode === 'folia';
  document.querySelectorAll('[data-folia-mode]').forEach((b) => {
    const m = b.dataset.foliaMode;
    b.setAttribute('aria-pressed', String(m === p.mode));
    b.classList.toggle('on', m === p.mode);
  });
  const body = document.querySelector('#foliaPanel .folia-body');
  if (body) body.hidden = !isFolia;
  if (!isFolia) return;

  /* 模式卡片 */
  const modes = $('foliaModes');
  /* 原版 Folia 模式表（与 core/folia-orig 构建一致）：15 个内建模式 */
  const ORIG_LABEL = {
    sonnet: '商籁', tempera: '拼贴', lumiere: '绘光', hanabi: '花火', pendolo: '时计',
    diorama: '镜台', partita: '云阶', cadenza: '心象', cappella: '群唱', claddagh: '环誓',
    fume: '浮名', monet: '莫奈', classic: '经典', still: '静帧', tilt: '倾斜',
  };
  const ORIG_ORDER = window.FOLIA_ORIG ? window.FOLIA_ORIG.ORIG_MODES.slice() : [];
  const useOrig = ORIG_ORDER.length > 0;
  const list = useOrig ? ORIG_ORDER : j.FOLIA.ORDER;
  if (modes && modes.dataset.sig !== list.join(',')) {
    modes.dataset.sig = list.join(',');
    modes.innerHTML = '';
    for (const id of list) {
      const def = j.FOLIA.MODES[id] || {};
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'folia-mode' + (useOrig ? ' orig-mode' : '');
      b.dataset.mode = id;
      b.title = (useOrig ? '原版 Folia · ' : '') + (def.desc || def.name || id);
      if (useOrig) {
        b.innerHTML = `<span class="folia-orig-glyph">${ORIG_LABEL[id] || id}</span>`;
      } else {
        b.innerHTML = `<canvas width="192" height="108"></canvas><span>${(def.name) || id}</span>`;
      }
      b.addEventListener('click', () => app()?.actions.setFoliaMode?.(id));
      modes.appendChild(b);
    }
  }
  if (modes) {
    for (const b of modes.children) {
      b.setAttribute('aria-pressed', String(b.dataset.mode === p.foliaMode));
      const cv = b.querySelector('canvas');
      if (cv) paintThumb(cv, b.dataset.mode, p);
    }
  }

  /* 调色板 */
  const pals = $('foliaPalettes');
  if (pals && pals.dataset.sig !== j.FOLIA.PALETTE_ORDER.join(',')) {
    pals.dataset.sig = j.FOLIA.PALETTE_ORDER.join(',');
    pals.innerHTML = '';
    for (const id of j.FOLIA.PALETTE_ORDER) {
      const pal = j.FOLIA.PALETTES[id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'folia-pal';
      b.dataset.pal = id;
      b.title = pal.name;
      b.innerHTML = `<i style="background:${pal.bg}"></i><i style="background:${pal.accent}"></i><i style="background:${pal.accent2}"></i><span>${pal.name}</span>`;
      b.addEventListener('click', () => app()?.actions.foliaPalette?.(id));
      pals.appendChild(b);
    }
  }
  if (pals) for (const b of pals.children) b.setAttribute('aria-pressed', String(b.dataset.pal === p.foliaPalette));

  /* 参数 */
  const def = j.FOLIA.MODES[p.foliaMode];
  const paramsBox = $('foliaParams');
  const title = $('foliaParamsTitle');
  if (title) title.textContent = (def ? def.name : '') + ' 参数';
  if (paramsBox && def) {
    const schema = def.params || {};
    const values = Object.assign(j.FOLIA.defaultParams(p.foliaMode), p.foliaParams || {});
    const sig = p.foliaMode + '|' + Object.keys(schema).join(',');
    if (paramsBox.dataset.sig !== sig) {
      paramsBox.dataset.sig = sig;
      paramsBox.innerHTML = '';
      for (const k of Object.keys(schema)) {
        const s = schema[k];
        if (!s || typeof s !== 'object') continue;
        const row = document.createElement('label');
        row.className = 'folia-param';
        row.dataset.key = k;
        if (s.type === 'number') {
          row.innerHTML = `<span>${s.label || k}</span><input type="range" min="${s.min ?? 0}" max="${s.max ?? 1}" step="${s.step ?? 0.01}"><b></b>`;
          const input = row.querySelector('input');
          const out = row.querySelector('b');
          const sync = () => {
            const v = parseFloat(input.value);
            out.textContent = String(Math.round(v * 100));
          };
          input.addEventListener('input', () => {
            sync();
            app()?.actions.foliaParam?.(k, parseFloat(input.value));
          });
          row._sync = () => {
            input.value = String(values[k] != null ? values[k] : (s.def ?? s.min ?? 0));
            sync();
          };
        } else if (s.type === 'bool') {
          row.innerHTML = `<span>${s.label || k}</span><input type="checkbox">`;
          const input = row.querySelector('input');
          input.addEventListener('change', () => app()?.actions.foliaParam?.(k, input.checked));
          row._sync = () => { input.checked = values[k] != null ? !!values[k] : !!s.def; };
        } else if (s.type === 'pick') {
          row.innerHTML = `<span>${s.label || k}</span><select>${(s.options || []).map((o) => `<option value="${o}">${o}</option>`).join('')}</select>`;
          const sel = row.querySelector('select');
          sel.addEventListener('change', () => app()?.actions.foliaParam?.(k, sel.value));
          row._sync = () => { sel.value = String(values[k] != null ? values[k] : (s.def ?? (s.options || [''])[0])); };
        }
        if (row._sync) paramsBox.appendChild(row);
      }
    }
    for (const row of paramsBox.children) if (row._sync) row._sync();
  }

  const seed = $('foliaSeed');
  if (seed && document.activeElement !== seed) seed.value = String(p.foliaSeed ?? '');
}

/* ---------------------------------------------------------------------------
 * 头部按钮 + 订阅
 * ------------------------------------------------------------------------- */
function addHeaderButton() {
  if ($('btnFoliaRandom')) return;
  const top = $('btnOmakaseTop');
  if (!top || !top.parentNode) return;
  const b = document.createElement('button');
  b.id = 'btnFoliaRandom';
  b.className = 'ghost';
  b.title = '只随机 Folia 模式、参数、调色板与种子（不影响原生风格）';
  b.textContent = '✧ Folia 随机';
  b.addEventListener('click', () => app()?.actions.foliaRandom?.());
  top.parentNode.insertBefore(b, top.nextSibling);
}

let booted = false;
let subscribed = false;
let panelListenersBound = false;
let lastSig = '';

/* 仅当面板所在 tabpane 当前可见时才做完整 render（避免在「导出/特效」页后台重绘参数/缩略图）。
   boot 首次渲染无条件执行一次以保证打开即有内容；之后隐藏时不重绘，切回可见时通过 tab 点击事件补一次。 */
function panelVisible() {
  const el = $('foliaPanel');
  if (!el) return false;
  const pane = el.closest ? el.closest('.tabpane') : null;
  if (pane && pane.hidden) return false;
  return !el.hidden;
}

/* 状态刷新：JIZURA_APP.subscribe + 面板 input/change/click 事件（rAF 合并），
   配合签名比对保证轻量幂等，不再使用常驻 setInterval 轮询。 */
const tick = () => {
  const a = app();
  if (!a || !a.state || !a.state.project || !$('foliaPanel') || !panelVisible()) return;
  const p = a.state.project;
  const sig = [p.mode, p.foliaMode, p.foliaPalette, p.foliaSeed, JSON.stringify(p.foliaParams || {})].join('|');
  if (sig !== lastSig) { lastSig = sig; render(); }
};
let rafPending = false;
const scheduleTick = () => {
  if (rafPending) return;
  rafPending = true;
  const run = () => { rafPending = false; tick(); };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 0);
};

let retryTimer = 0;

function boot() {
  buildPanel();
  addHeaderButton();
  try {
    if (!booted) render();
    lastSig = '';
    tick();
  } catch (e) {
    console.warn('[folia-ui] 首次渲染跳过非致命异常：', e && e.message);
  }

  /* 订阅控制器状态变更；若控制器尚未挂载到 window 则用一次性 setTimeout 有界重试。 */
  const ensureSubscribed = (attempt) => {
    if (subscribed) return;
    const a = app();
    if (a && typeof a.subscribe === 'function') {
      subscribed = true;
      a.subscribe(scheduleTick);
      scheduleTick();
      return;
    }
    if (attempt < 50) setTimeout(() => ensureSubscribed(attempt + 1), 200);
  };
  ensureSubscribed(0);

  if (!panelListenersBound) {
    const panel = $('foliaPanel');
    if (panel) {
      panelListenersBound = true;
      for (const type of ['input', 'change', 'click']) panel.addEventListener(type, scheduleTick);
    }
  }
  if (!window.__jzFoliaTabListener) {
    window.__jzFoliaTabListener = true;
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('.tabs button')) { lastSig = ''; scheduleTick(); }
    });
  }

  /* 冒烟/自动化探针：把面板与模式注册情况挂到 window，供外部验证 */
  try {
    const j = J();
    window.__JZ_FOLIA_PROBE = {
      panel: !!$('foliaPanel'),
      randomBtn: !!$('btnFoliaRandom'),
      modeCards: document.querySelectorAll('#foliaModes .folia-mode').length,
      paletteChips: document.querySelectorAll('#foliaPalettes .folia-pal').length,
      runtimeModes: j && j.FOLIA ? j.FOLIA.ORDER.length : 0,
      runtimeLoaded: !!(j && j.FOLIA && j.FOLIA.MODES && Object.keys(j.FOLIA.MODES).length),
    };
  } catch (e) { window.__JZ_FOLIA_PROBE = { error: String(e) }; }
  booted = true;
}

function bootOrRetry(attempt) {
  retryTimer = 0;
  if (!booted) boot();
  else {
    buildPanel();
    addHeaderButton();
    if (!subscribed) {
      const a = app();
      if (a && typeof a.subscribe === 'function') {
        subscribed = true;
        a.subscribe(scheduleTick);
      }
    }
    lastSig = '';
    tick();
  }
  /* 面板 DOM、顶栏按钮或订阅尚未就绪时补挂（一次性 setTimeout，不常驻轮询） */
  if (!$('foliaPanel') || !$('btnFoliaRandom') || !subscribed) {
    if ((attempt || 0) < 50 && !retryTimer) {
      retryTimer = setTimeout(() => bootOrRetry((attempt || 0) + 1), 200);
    }
  }
}

window.addEventListener('jizura:host-ready', () => {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
  setTimeout(() => bootOrRetry(0), 60);
}, { once: true });
/* 兜底：宿主事件若早于本文件，直接尝试一次 */
if (window.JIZURA_APP && window.JIZURA_APP.state && window.JIZURA_APP.state.project) {
  setTimeout(() => { if (!retryTimer) bootOrRetry(0); }, 120);
}

})();

