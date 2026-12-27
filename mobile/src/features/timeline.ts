/**
 * src/features/timeline.ts —— 时间轴绘制 / 命中（纯函数，无 React）
 * ---------------------------------------------------------------------------
 * 由 `TimelineStrip`（底部常驻单行时间轴）与 `TimelineFull`（可选第二形态）共用。
 *
 * 语义（对标结论，MOBILE-UI-BENCHMARK §3 问题 1）：
 *   - 视图窗口 = [off, off + D/z] 秒；z 为缩放（0.5×–20×）。
 *   - 行分隔手柄：顶部条带内、命中宽 ≥24px（±12px）、垂直撑满 ≥44px。
 *   - 吸附：不吸附时（noSnap）拖动不做节拍吸附（等价桌面 Shift）。
 *   - 播放头 / 导出范围 / 循环区间 / 节拍刻度 / 波形 一屏呈现。
 */

import { canvasColors, staticTokens } from '../theme/tokens';

/** 缩放范围（0.5×–20×，对标剪映"秒视图↔帧视图"）。 */
export const TL_MIN_ZOOM = 0.5;
export const TL_MAX_ZOOM = 20;

/** 手柄命中半宽（px）—— 总命中宽 ≥24px。 */
export const HANDLE_HALF_HIT = 12;
/** 手柄命中垂直范围占画布高度比例（顶部条带）—— 配合高度保证 ≥44px。 */
export const HANDLE_TOP_BAND = 0.62;

export interface TimelineView {
  /** 总时长（秒，≥0.001） */
  D: number;
  /** 可视时长（秒） */
  vd: number;
  /** 可视起点（秒） */
  off: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** '#rrggbb' + alpha → 'rgba(r,g,b,a)'（画布上叠加半透明色用）。 */
function rgba(hex: string, a: number): string {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return `rgba(255,255,255,${a})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** 缩放夹取到 [0.5, 20]。 */
export function clampZoom(z: number): number {
  return clamp(z || 1, TL_MIN_ZOOM, TL_MAX_ZOOM);
}

/** 计算并夹取视图窗口。 */
export function timelineView(duration: number, z: number, off: number): TimelineView {
  const D = Math.max(0.001, duration || 0);
  const zz = clampZoom(z);
  const vd = D / zz;
  const o = clamp(off || 0, 0, Math.max(0, D - vd));
  return { D, vd, off: o };
}

/** 缩放并保持锚点时间不动（锚点缺省用当前播放头）。 */
export function zoomAt(
  duration: number,
  z: number,
  off: number,
  factor: number,
  anchor: number,
): { z: number; off: number } {
  const { D, vd, off: o } = timelineView(duration, z, off);
  const nz = clampZoom(z * factor);
  const frac = (anchor - o) / vd;
  const noff = anchor - frac * (D / nz);
  const v = timelineView(D, nz, noff);
  return { z: v.D === 0 ? nz : nz, off: v.off };
}

/** 像素 X → 时间。 */
export function timeAtX(x: number, width: number, vd: number, off: number): number {
  if (width <= 0) return off;
  return off + clamp(x / width, 0, 1) * vd;
}

/** 时间 → 像素 X。 */
export function xAtTime(t: number, width: number, vd: number, off: number): number {
  if (vd <= 0) return 0;
  return ((t - off) / vd) * width;
}

/** 布局 → 色相（与桌面一致，保证同一布局色相同）。 */
export function layoutHue(order: string[], key: string): number {
  return ((order.indexOf(key) * 37 + 30) % 360 + 360) % 360;
}

/**
 * 命中顶部条带里的行分隔手柄。
 * @returns 行索引；无命中返回 -1。
 */
export function lineHandleAt(
  x: number,
  y: number,
  width: number,
  height: number,
  plan: { lines: Array<{ index: number; start: number }> } | null,
  vd: number,
  off: number,
): number {
  if (!plan || !plan.lines || height <= 0) return -1;
  if (y > height * HANDLE_TOP_BAND) return -1;
  let best = -1;
  let bestDist = HANDLE_HALF_HIT + 1;
  for (const ln of plan.lines) {
    const lx = xAtTime(ln.start, width, vd, off);
    const d = Math.abs(lx - x);
    if (d < bestDist) {
      bestDist = d;
      best = ln.index;
    }
  }
  return best;
}

export interface DrawTimelineOptions {
  ctx: CanvasRenderingContext2D;
  /** CSS 像素尺寸（内部已按 dpr 缩放） */
  width: number;
  height: number;
  dpr: number;
  plan: any;
  project: any;
  t: number;
  z: number;
  off: number;
  audio: any | null;
  exportRange: { t0: number; t1: number } | null;
  loopRange: { start: number; end: number } | null;
  /** 悬停 / 拖动中的行索引（-1 无） */
  hoverLine: number;
  dragLine: number;
  layoutOrder: string[];
  /** 是否绘制波形（默认 true） */
  showWaveform?: boolean;
}

/**
 * 把时间轴绘制到 canvas（暗色系，与桌面同语言）。
 * 调用方负责设置 canvas.width/height = css*dpr。
 */
export function drawTimeline(o: DrawTimelineOptions): void {
  const { ctx, width: w, height: h, dpr, plan } = o;
  if (!plan) return;
  const { D, vd, off } = timelineView(plan.duration, o.z, o.off);
  const X = (t: number): number => xAtTime(t, w, vd, off);
  const T = (px: number): number => timeAtX(px, w, vd, off);

  /* 画布读不到 CSS 变量：取当前主题的画布色（深 / 浅自动切换） */
  const C = canvasColors();
  const MONO = staticTokens.mono;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = C.bgAlt;
  ctx.fillRect(0, 0, w, h);

  /* 波形（若已载入音频） */
  if (o.showWaveform !== false && o.audio && o.audio.peaks) {
    const pk = o.audio.peaks as ArrayLike<number>;
    const n = pk.length;
    const sd = o.audio.duration as number;
    ctx.fillStyle = C.wave;
    for (let i = 0; i < w; i += 2) {
      const t = T(i);
      if (t > sd) break;
      if (t < 0) continue;
      const v = pk[Math.min(n - 1, Math.floor((t / sd) * n))];
      const hh = v * h * 0.8;
      ctx.fillRect(i, h * 0.6 - hh / 2, 1.5, hh);
    }
  }

  /* 节拍刻度（底部短竖线） */
  const beats: number[] = plan.beats || [];
  ctx.fillStyle = C.tick;
  for (const b of beats) {
    if (b < off) continue;
    if (b > off + vd) break;
    ctx.fillRect(Math.round(X(b)), h - 6 * dpr, 1, 6 * dpr);
  }

  const top = h * 0.32;
  const bot = h - 8 * dpr;

  /* 导出范围高亮 */
  const R = o.exportRange;
  if (R) {
    ctx.fillStyle = rgba(C.accent, 0.1);
    ctx.fillRect(X(R.t0), 0, Math.max(1, X(R.t1) - X(R.t0)), h);
  }

  /* 循环区间高亮 */
  if (o.loopRange) {
    ctx.fillStyle = rgba(C.accent, 0.18);
    ctx.fillRect(X(o.loopRange.start), 0, Math.max(2 * dpr, X(o.loopRange.end) - X(o.loopRange.start)), h);
  }

  /* 镜头块 */
  const cuts: any[] = plan.cuts || [];
  for (const cut of cuts) {
    const x0 = X(cut.start);
    const x1 = X(cut.end);
    if (x1 < 0 || x0 > w) continue;
    const hue = layoutHue(o.layoutOrder, cut.layout);
    ctx.fillStyle = `hsla(${hue},45%,58%,0.28)`;
    ctx.fillRect(x0, top, Math.max(1, x1 - x0 - 1), bot - top);
    ctx.fillStyle = `hsla(${hue},55%,62%,0.95)`;
    ctx.fillRect(x0, top, Math.max(1, 2 * dpr), bot - top);
    if (x1 - x0 > 34 * dpr) {
      ctx.fillStyle = rgba(C.textStrong, 0.9);
      ctx.font = `${10 * dpr}px ${MONO}`;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, top, x1 - x0 - 3, bot - top);
      ctx.clip();
      const label = o.z > 3 && cut.text ? cut.text : (cut.layout || '');
      ctx.fillText(String(label), x0 + 5 * dpr, top + 13 * dpr);
      ctx.restore();
    }
  }

  /* 行分隔手柄（顶部三角 + 序号） */
  ctx.font = `${10 * dpr}px ${MONO}`;
  const LT = (o.project && o.project.timing && o.project.timing.lineTimes) || {};
  const stableKeys: string[] = plan.stableKeys || [];
  const isManual = (i: number): boolean => LT[i] != null || (!!stableKeys[i] && LT[stableKeys[i]] != null);
  const lines: any[] = plan.lines || [];
  for (const ln of lines) {
    const lx = X(ln.start);
    if (lx < -20 * dpr || lx > w + 2) continue;
    const on = ln.index === o.dragLine || ln.index === o.hoverLine;
    const manual = isManual(ln.index);
    ctx.fillStyle = on ? C.accent : manual ? C.accentSoft : C.text;
    ctx.fillRect(lx - (on ? dpr : 0), 0, on ? 2 * dpr : 1, top);
    ctx.beginPath();
    ctx.moveTo(lx - 5 * dpr, 0);
    ctx.lineTo(lx + 5 * dpr, 0);
    ctx.lineTo(lx, 7 * dpr);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = on ? C.accent : C.text;
    ctx.fillText(String(ln.index + 1).padStart(2, '0') + (ln.interlude ? ' 间奏' : ''), lx + 4 * dpr, 17 * dpr);
  }

  /* 间奏（project.timing.interludes，由 core/edit-ext.js 落到 plan.interludes）：强调色横条 */
  const interludes: any[] = plan.interludes || [];
  for (const il of interludes) {
    const x0 = X(il.start);
    const x1 = X(il.end);
    if (x1 < 0 || x0 > w) continue;
    ctx.fillStyle = rgba(C.accent, 0.3);
    ctx.fillRect(x0, top, Math.max(2, x1 - x0 - 1), Math.max(4, bot - top));
    ctx.fillStyle = C.accent;
    ctx.fillRect(x0, top, Math.max(1, 2 * dpr), Math.max(4, bot - top));
    if (x1 - x0 > 34 * dpr) {
      ctx.font = `${10 * dpr}px ${MONO}`;
      ctx.fillText('间奏', x0 + 5 * dpr, top + 13 * dpr);
    }
  }

  /* 缩放时：底部全曲定位条 */
  if (o.z > 1.001) {
    ctx.fillStyle = C.dim;
    ctx.fillRect(0, h - 2 * dpr, w, 2 * dpr);
    ctx.fillStyle = C.accent;
    ctx.fillRect((off / D) * w, h - 2 * dpr, Math.max(4, (vd / D) * w), 2 * dpr);
  }

  /* 播放头 */
  const px = X(o.t);
  ctx.fillStyle = C.accent;
  ctx.fillRect(Math.round(px) - dpr, 0, 2 * dpr, h);
}
