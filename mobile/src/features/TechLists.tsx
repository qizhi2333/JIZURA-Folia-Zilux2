/**
 * src/features/TechLists.tsx —— 手法清单（启用 / 停用 / 整组锁定 / 全开 / 全关 / 反选 / 筛选）
 * ---------------------------------------------------------------------------
 * 对应桌面 tech tab。分组折叠（默认折叠，避免上百张卡片一次构建）；
 * 展开后为每组卡片懒加载一张缩略图。
 *
 * ★ 卡片缩略图为**动画预览**（与桌面端 / 原版对等）：
 *   手机端此前是「静态单帧」，导致 enter / hold / exit / trans 等文字动画
 *   在列表里看不出效果，用户只能靠封面一帧猜。本文件补齐了动画循环。
 *
 * 开销控制（与桌面端 legacy-ui.js:1257-1341 同构，针对移动端做了收口）：
 *   ① 计划缓存 previewPlans（Map，LRU 上限 500）—— 动画循环里**绝不能**每帧重算
 *      `J.previewPlan`（那是 O(卡片数 × 14/秒) 的灾难）。
 *   ② previewLive —— 只有**进入视口**的卡片才在动画集合里（IntersectionObserver 维护）。
 *   ③ rAF 循环 + 70ms 节流（≈14fps，原版即为此值，移动端友好，别提高）。
 *   ④ 暂停条件：页面隐藏 / 正在导出 / 手法面板不可见 / 无可见卡片 → 停循环。
 *
 * ★ 渲染循环直接读 getApp().state（不进 React），避免 14fps 触发重渲染。
 */

import { useEffect, useRef, useState } from 'react';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

const GROUPS: Array<[string, string]> = [
  ['layout', 'group.layout'],
  ['enter', 'group.enter'],
  ['hold', 'group.hold'],
  ['exit', 'group.exit'],
  ['decor', 'group.decor'],
  ['treat', 'group.treat'],
  ['bg', 'group.bg'],
  ['cam', 'group.cam'],
  ['fx', 'group.fx'],
  ['trans', 'group.trans'],
];

/* ===========================================================================
 * 预览渲染器 + 计划缓存 + 动画循环（模块级，跨卡片复用；同一时刻仅一个 TechLists）
 * ======================================================================== */

/** 共享 Renderer 实例（惰性创建）。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let previewRenderer: any = null;
/** 计划缓存：key → previewPlan（含 LRU 上限，避免长时间浏览把内存撑爆）。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const previewPlans = new Map<string, any>();
/** 当前**在视口内**的卡片画布（只有它们参与动画）。 */
const previewLive = new Set<HTMLCanvasElement>();
/** 视口观察器（懒创建）。 */
let previewObs: IntersectionObserver | null = null;
/** 动画循环的 rAF 句柄（0 = 未在跑）。 */
let previewRaf = 0;
/** 上次绘制的时刻（用于 70ms 节流）。 */
let previewLast = 0;

/**
 * 项目签名：plan 真正依赖的**全部**输入。
 *
 * ★ 为什么不能只写 `colors.enabled ? JSON.stringify(colors) : ''`：
 *   `J.resolveStyle`（core/engine.js）里 `colors.accent / ghostA / ghostB` 在
 *   `ov.accentOn` 为真时**无条件生效**（与 `enabled` 无关）；而 `randomPalette()`
 *   （core/app.js）正是写入 `{accent, ghostA, ghostB, accentOn:true}` 且**不设 enabled**。
 *   → 旧 key 会漏掉「随机配色」这条最常见的路径，改完配色回手法列表缩略图不更新。
 *   同理 keyBg（经 keyMode→keyStyle 改配色）与 res / fx（previewPlan 正文直接读）
 *   也必须进 key。故此处**无条件**把 colors / fx 序列化进去。
 *
 * ★ 性能：本函数被**每张卡每帧**调用（21 卡 × 14fps ≈ 300 次/秒），
 *   绝不能每次调用都跑 JSON.stringify。用 50ms 时间窗缓存把 stringify
 *   压到 ≤20 次/秒（稳态下签名不变 → 全部命中缓存）。
 */
const SIG_TTL_MS = 50;
let sigCache = { sig: '', at: 0 };

function projectSig(): string {
  const p = getApp()?.state?.project as Record<string, unknown> | undefined;
  if (!p) return '';
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (sigCache.sig && now - sigCache.at < SIG_TTL_MS) return sigCache.sig;
  const lang =
    typeof document !== 'undefined' && document.documentElement ? document.documentElement.lang : '';
  const sig = [
    p.style,
    p.aspect,
    p.res,
    p.keyBg,
    JSON.stringify(p.colors || {}), // ★ 无条件（accentOn 独立于 enabled 生效）
    JSON.stringify(p.fx || {}),
    JSON.stringify(p.fonts || {}),
    lang,
  ].join('|');
  sigCache = { sig, at: now };
  // QA 计数钩子：统计「真正执行了序列化」的次数，用于验证 50ms 时间窗确实把
  // JSON.stringify 压到 ≤20 次/秒（每卡每帧调用时约 300 次/秒）。
  // 生产环境 window.__jzSigStat 不存在 → 该分支恒为 false，零开销、无副作用。
  const stat = typeof window !== 'undefined'
    ? (window as unknown as { __jzSigStat?: { n: number } }).__jzSigStat
    : undefined;
  if (stat) stat.n += 1;
  return sig;
}

/** 计划缓存键：项目签名 + 组 + 手法。签名相同（含 TTL 内）时复用同一 plan。 */
function previewCacheKey(g: string, k: string): string {
  const s = projectSig();
  return s ? s + '|' + g + '|' + k : '';
}

/** 取（并缓存）某组某手法的预览 plan。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getPreviewPlan(g: string, k: string): any {
  const id = previewCacheKey(g, k);
  if (!id) return null;
  const cached = previewPlans.get(id);
  if (cached) return cached;
  const app = getApp();
  const J = getEngine();
  if (!app || !J) return null;
  let plan: unknown;
  try {
    plan = J.previewPlan(app.state.project, g, k);
  } catch {
    return null;
  }
  if (!plan) return null;
  previewPlans.set(id, plan);
  // LRU：超出上限时淘汰最早插入的一条（Map 保持插入顺序）。
  if (previewPlans.size > 500) {
    const oldest = previewPlans.keys().next().value;
    if (oldest !== undefined) previewPlans.delete(oldest);
  }
  return plan;
}

/**
 * 按组计算动画相位时间（秒）。
 * enter / exit / trans / fx 各自用固定的循环时长；其余组（hold / layout / decor / …）
 * 覆盖整段 cut 时长的 96%。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function previewTime(plan: any, g: string, now: number): number {
  const c = plan.cuts[plan.cuts.length - 1];
  if (!c) return 0;
  const u = now / 1000;
  if (g === 'enter') return c.start + ((u % 1.5) / 1.5) * Math.max(0.3, c.inDur);
  if (g === 'exit') {
    const od = Math.max(0.3, c.outDur || 0.5);
    return c.end - od + ((u % 1.5) / 1.5) * od;
  }
  if (g === 'trans') return c.start + ((u % 1.7) / 1.7) * (c.transDur || 0.35);
  if (g === 'fx') return u % 1.05;
  const span = Math.max(1.6, c.dur * 0.96);
  return c.start + ((u % span) / span) * (c.dur * 0.96);
}

/** 把某一时刻的 plan 画进卡片画布。 */
function paintTechCanvas(cv: HTMLCanvasElement, g: string, k: string, t: number): void {
  const plan = getPreviewPlan(g, k);
  if (!plan) return;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  try {
    const J = getEngine();
    if (!previewRenderer) previewRenderer = new J.Renderer();
    previewRenderer.frame(ctx, plan, t, {
      scale: cv.width / plan.W,
      fast: true,
      noHud: true,
      noGhost: g !== 'fx',
    });
  } catch {
    ctx.fillStyle = '#131316';
    ctx.fillRect(0, 0, cv.width, cv.height);
  }
  cv.dataset.ready = '1';
}

/** 手法面板是否可见（StyleTab 所在 tab 未被 hidden）。 */
function techPaneOpen(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.querySelector('.jz-pane--style');
  if (!el) return false;
  const pane = el.closest('.jz-tabpane') as HTMLElement | null;
  return !!pane && !pane.hidden;
}

/** 懒创建视口观察器：进视口 → 加入 previewLive（并补画首帧）；出视口 → 移出。 */
function ensurePreviewObs(): IntersectionObserver | null {
  if (previewObs) return previewObs;
  if (typeof IntersectionObserver === 'undefined') return null;
  previewObs = new IntersectionObserver(
    (ents) => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      for (const e of ents) {
        const cv = e.target as HTMLCanvasElement;
        if (e.isIntersecting && e.intersectionRatio > 0) {
          previewLive.add(cv);
          // 首次进入视口时补画一帧（避免等待下一个 70ms 节拍时出现空窗）。
          if (!cv.dataset.ready && cv.dataset.g && cv.dataset.k) {
            const plan = getPreviewPlan(cv.dataset.g, cv.dataset.k);
            if (plan) paintTechCanvas(cv, cv.dataset.g, cv.dataset.k, previewTime(plan, cv.dataset.g, now));
          }
        } else {
          previewLive.delete(cv);
        }
      }
      kickPreviewLoop();
    },
    { root: null, rootMargin: '40px 0px', threshold: [0, 0.12, 0.4] },
  );
  return previewObs;
}

/** 观察一张卡片画布（进入视口后自动纳入动画集合）。 */
function watchThumb(cv: HTMLCanvasElement): void {
  const obs = ensurePreviewObs();
  if (!obs) {
    // 无 IntersectionObserver：退化为静态单帧（保持可用性）。
    const g = cv.dataset.g;
    const k = cv.dataset.k;
    if (g && k) {
      const plan = getPreviewPlan(g, k);
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (plan) paintTechCanvas(cv, g, k, previewTime(plan, g, now));
    }
    return;
  }
  obs.observe(cv);
}

/** 停循环 + 清空活动集合 + 断开观察器（组件卸载 / 面板关闭时调用，避免野循环）。 */
function resetPreviewWatch(): void {
  if (previewRaf) {
    cancelAnimationFrame(previewRaf);
    previewRaf = 0;
  }
  previewLive.clear();
  previewPlans.clear();
  sigCache = { sig: '', at: 0 };
  if (previewObs) {
    previewObs.disconnect();
    previewObs = null;
  }
  previewLast = 0;
}

/**
 * 启动动画循环（已在跑则空转）。
 * 70ms 节流 ≈ 14fps —— 与桌面端 / 原版一致，移动端友好，不要提高。
 */
function kickPreviewLoop(): void {
  if (previewRaf) return;
  if (typeof requestAnimationFrame === 'undefined') return;
  const tick = (now: number): void => {
    previewRaf = 0;
    const app = getApp();
    // 暂停条件（与桌面端一致）：页面隐藏 / 正在导出 / 面板不可见 / 无可见卡片。
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!app || app.state.exporting) return;
    if (!techPaneOpen() || !previewLive.size) return;
    if (now - previewLast >= 70) {
      previewLast = now;
      for (const cv of previewLive) {
        if (!cv.isConnected) {
          previewLive.delete(cv);
          continue;
        }
        const g = cv.dataset.g;
        const k = cv.dataset.k;
        if (!g || !k) continue;
        const plan = getPreviewPlan(g, k);
        if (plan) paintTechCanvas(cv, g, k, previewTime(plan, g, now));
      }
    }
    previewRaf = requestAnimationFrame(tick);
  };
  previewRaf = requestAnimationFrame(tick);
}

/* 页面重新可见时恢复循环（隐藏时循环已自然停掉，这里把它拉起来）。 */
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) kickPreviewLoop();
  });
}

/* ===========================================================================
 * 组件
 * ======================================================================== */

/** 单张手法卡（含懒加载的动画缩略图）。 */
function TechCard({
  group,
  keyName,
  name,
  checked,
  off,
  onToggle,
}: {
  group: string;
  keyName: string;
  name: string;
  checked: boolean;
  off: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    watchThumb(cv);
    return () => {
      // 卡片卸载（折叠分组 / 切子页）→ 立刻移出动画集合。
      previewLive.delete(cv);
    };
  }, []);
  return (
    <label className={`jz-techcard${off ? ' is-off' : ''}`} title={keyName}>
      <canvas ref={canvasRef} width={96} height={54} data-g={group} data-k={keyName} aria-hidden="true" />
      <span className="jz-techcard__name">
        <input type="checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} />
        <span>{name}</span>
      </span>
    </label>
  );
}

export function TechLists() {
  const { t } = useI18n();
  const project = useEngineSelector((s) => s.project);
  const enabled = project?.enabled ?? {};
  const locks = project?.locks ?? null;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState('');

  // 卸载（离开手法子页 / 折叠整棵列表）→ 停循环 + 清活动集合 + 断开观察器。
  useEffect(() => () => resetPreviewWatch(), []);

  const J = getEngine();
  if (!J || !project) return null;

  const q = filter.trim().toLowerCase();
  let total = 0;
  let onAll = 0;

  const setEn = (g: string, k: string, on: boolean): void => {
    const app = getApp();
    if (!app) return;
    if (!app.state.project.enabled[g]) app.state.project.enabled[g] = {};
    app.state.project.enabled[g][k] = on;
    app.state.project.mood = null;
    app.actions.replanSoon?.(60);
  };

  const bulk = (g: string, action: 'on' | 'off' | 'flip', keys: string[], allKeys: string[]): void => {
    const app = getApp();
    if (!app) return;
    const en = (app.state.project.enabled[g] = app.state.project.enabled[g] || {});
    for (const k of keys) en[k] = action === 'on' ? true : action === 'off' ? false : en[k] === false;
    // 保底：每组的「无 / 静止 / 推」等中性项至少留一个。
    // ★ 与原版一致（index.html:37614）：layout 的保底判断用**该组全量 items**，而非筛选后的 shown。
    if (g === 'layout' && !allKeys.some((k) => en[k] !== false)) en.center = true;
    if (g === 'enter') en.cut = true;
    if (g === 'exit') en.cut = true;
    if (g === 'hold') en.still = true;
    if (g === 'treat') en.none = true;
    if (g === 'bg') en.none = true;
    if (g === 'cam') en.push = true;
    app.state.project.mood = null;
    app.actions.replan();
  };

  return (
    <div className="jz-tech">
      <div className="jz-tech__head">
        <input
          className="jz-tech__filter"
          type="search"
          value={filter}
          placeholder={t('style.techSearch')}
          aria-label={t('style.techSearch')}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="jz-badge">
          {t('style.techTotal', { on: onAll, all: total })}
        </span>
      </div>

      {GROUPS.map(([g, labelKey]) => {
        const tbl = J.registry(g) || {};
        const items: string[] = (J.order(g) || []).filter((k: string) => tbl[k] && !tbl[k].special);
        const en = enabled[g] || {};
        const shown = q ? items.filter((k) => `${tbl[k].name} ${k}`.toLowerCase().includes(q)) : items;
        const onN = items.filter((k) => en[k] !== false).length;
        total += items.length;
        onAll += onN;
        if (q && !shown.length) return null;
        const isOpen = !!q || !!open[g];
        const lked = !!locks?.tech?.[g];
        return (
          <details
            key={g}
            className="jz-tech__group"
            open={isOpen}
            onToggle={(e) => setOpen((o) => ({ ...o, [g]: (e.target as HTMLDetailsElement).open }))}
          >
            <summary>
              <span className="jz-tech__gname">{t(labelKey as never)}</span>
              <span className="jz-badge">
                {onN}/{items.length}
              </span>
              <button
                type="button"
                className="jz-icon-btn jz-icon-btn--sm"
                aria-pressed={lked}
                aria-label={t('style.groupLock')}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  getApp()?.actions.toggleTechLock?.(g);
                }}
              >
                {lked ? '🔒' : '🔓'}
              </button>
            </summary>
            <div className="jz-tech__tools">
              <button type="button" className="jz-chip jz-chip--sm" onClick={() => bulk(g, 'on', shown, items)}>
                {t('style.allOn')}
              </button>
              <button type="button" className="jz-chip jz-chip--sm" onClick={() => bulk(g, 'off', shown, items)}>
                {t('style.allOff')}
              </button>
              <button type="button" className="jz-chip jz-chip--sm" onClick={() => bulk(g, 'flip', shown, items)}>
                {t('style.invert')}
              </button>
            </div>
            {isOpen ? (
              <div className="jz-tech__grid">
                {shown.map((k) => (
                  <TechCard
                    key={k}
                    group={g}
                    keyName={k}
                    name={tbl[k].name}
                    checked={en[k] !== false}
                    off={!J.randomOk(project, g, k)}
                    onToggle={(on) => setEn(g, k, on)}
                  />
                ))}
              </div>
            ) : null}
          </details>
        );
      })}
    </div>
  );
}

export default TechLists;
