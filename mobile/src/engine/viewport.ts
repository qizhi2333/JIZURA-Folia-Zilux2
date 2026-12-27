/**
 * src/engine/viewport.ts
 * ---------------------------------------------------------------------------
 * 预览画布视口工具：按画幅（aspect）等比 contain 适配、ResizeObserver 跟随、
 * 以及全屏层（伪全屏 + 系统全屏兜底）。
 *
 * 画幅语义：宽度由容器决定，高度按 aspect 等比计算，**不裁切、不拉伸**
 * （等价 object-fit: contain）。竖屏画幅过高时用 maxHeight 收口（PRD §5.3.3）。
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** 画幅字符串 → 宽高比（数值）。支持 '16:9' / '16x9' / '16/9'，非法回退 16:9。 */
export function parseAspect(aspect: string | null | undefined): number {
  const fallback = 16 / 9;
  if (!aspect) return fallback;
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$/.exec(String(aspect));
  if (!m) return fallback;
  const w = parseFloat(m[1]);
  const h = parseFloat(m[2]);
  if (!(w > 0) || !(h > 0)) return fallback;
  return w / h;
}

/** 在给定容器内按 ratio 等比 contain 计算尺寸。 */
export function fitContain(
  containerWidth: number,
  containerHeight: number,
  ratio: number,
): { width: number; height: number } {
  const cw = Math.max(0, containerWidth);
  const ch = Math.max(0, containerHeight);
  if (cw === 0 || ch === 0 || ratio <= 0) return { width: cw, height: ch };
  const containerRatio = cw / ch;
  if (ratio >= containerRatio) {
    // 容器更高：宽度受限
    return { width: cw, height: Math.round(cw / ratio) };
  }
  // 容器更宽：高度受限
  return { width: Math.round(ch * ratio), height: ch };
}

/** 画布适配选项。 */
export interface CanvasFitOptions {
  /** 容器水平留白（每侧 px），默认 0 */
  insetX?: number;
  /** 最大高度（px 或惰性函数），竖屏画幅时用于收口 */
  maxHeight?: number | (() => number);
  /** 绘制缓冲区宽度上限（px 或惰性函数）；等价桌面端 `Math.min(S.plan.W, cssW*dpr)`，避免渲染超过成片所需像素 */
  maxBufferWidth?: number | (() => number);
  /** 每次成功适配后回调（用于触发重绘：改 canvas.width 会清空画布） */
  onFit?: (size: { width: number; height: number }) => void;
}

function resolveNum(v: number | (() => number) | undefined): number {
  if (typeof v === 'function') return v();
  return typeof v === 'number' && isFinite(v) ? v : 0;
}

/**
 * 依据容器尺寸与画幅，把画布按 contain 适配（同时设置绘制缓冲区与 CSS 尺寸）。
 * 返回实际应用尺寸（CSS 像素）；**容器不可见/未布局时返回 null 且不改动画布**。
 */
export function applyCanvasFit(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  ratio: number,
  options: CanvasFitOptions = {},
): { width: number; height: number } | null {
  const insetX = options.insetX ?? 0;
  const availW = Math.max(0, container.clientWidth - insetX * 2);
  const availH = Math.max(0, container.clientHeight - resolveNum(options.maxHeight));

  // ★★ 容器不可见（display:none，如切到别的 tab）或尚未完成布局 → 量到 0。
  //    必须**直接跳过**，绝不能把画布写成 0：
  //    容器高度由画布内容撑开，而画布高度又由容器高度算出 —— 一旦写入 0，
  //    容器也跟着变 0，此后每次量到的都是 0，形成自我锁死的闭环：
  //    表现为「切走再切回预览后画面消失」，且 ResizeObserver 空转把界面卡死。
  //    跳过即保留画布上一次的有效尺寸，等容器真正可见时（active 变真）再重算。
  if (availW < 1 || availH < 1) return null;

  const fit = fitContain(availW, availH, ratio);

  // ★ 同步设置绘制缓冲区尺寸（等价桌面端 sizeViewport 的 `c.width/height = cssW/H * dpr`）。
  //   只设 CSS 尺寸的话缓冲区会停留在 canvas 默认的 300×150，
  //   渲染循环里 `canvas.width / plan.W` 算出的 scale 恒为错值 → 预览糊/错位。
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  const capW = resolveNum(options.maxBufferWidth) || Infinity;
  const bw = Math.max(1, Math.min(Math.round(fit.width * dpr), Math.round(capW)));
  const bh = Math.max(1, Math.round(bw / ratio));
  if (canvas.width !== bw || canvas.height !== bh) {
    // 注意：赋值会清空画布并重置变换 → 由调用方经 onFit 触发重绘
    canvas.width = bw;
    canvas.height = bh;
  }
  canvas.style.width = `${fit.width}px`;
  canvas.style.height = `${fit.height}px`;
  canvas.style.display = 'block';
  options.onFit?.(fit);
  return fit;
}

/**
 * React hook：把画布绑定到容器，随容器尺寸与画幅变化自动 contain 适配。
 * T04 的 PreviewCanvas 直接使用。
 *
 * @param active 容器当前是否可见（如「预览」tab 是否在前台）。
 *   **必须传**：不可见时容器尺寸为 0，此时不做任何测量，等重新可见再适配一次。
 *   这样切走再切回能可靠恢复，也不会把画布写坏。
 */
export function useCanvasViewport(
  containerRef: RefObject<HTMLElement | null>,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  aspect: string | null | undefined,
  options: CanvasFitOptions = {},
  active = true,
): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const refit = useCallback(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    applyCanvasFit(container, canvas, parseAspect(aspect), optionsRef.current);
  }, [containerRef, canvasRef, aspect]);

  useEffect(() => {
    // 不可见时不观察、不测量：既避免读到 0，也避免 ResizeObserver 空转。
    if (!active) return;
    refit();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => refit());
    ro.observe(container);
    return () => ro.disconnect();
  }, [containerRef, refit, active]);
}

/* ---------------------------------------------------------------------------
 * 全屏层：系统全屏 API，不支持时回退「伪全屏」（铺满页面 + 隐藏顶栏/底栏）
 * ------------------------------------------------------------------------- */

type FsElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void>;
};
type FsDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void>;
};

/** 进入系统全屏（失败返回 false）。 */
export async function requestSystemFullscreen(el: HTMLElement): Promise<boolean> {
  const target = el as FsElement;
  try {
    if (typeof target.requestFullscreen === 'function') {
      await target.requestFullscreen();
      return true;
    }
    if (typeof target.webkitRequestFullscreen === 'function') {
      await target.webkitRequestFullscreen();
      return true;
    }
  } catch {
    /* 用户拒绝 / 不支持：回退伪全屏 */
  }
  return false;
}

/** 退出系统全屏（无则忽略）。 */
export async function exitSystemFullscreen(): Promise<void> {
  const doc = document as FsDocument;
  try {
    if (typeof doc.exitFullscreen === 'function' && doc.fullscreenElement) {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === 'function' && doc.webkitFullscreenElement) {
      await doc.webkitExitFullscreen();
    }
  } catch {
    /* 忽略 */
  }
}

/** 当前是否处于系统全屏。 */
export function isSystemFullscreen(): boolean {
  const doc = document as FsDocument;
  return !!(doc.fullscreenElement || doc.webkitFullscreenElement);
}

/**
 * React hook：全屏层控制。
 * `active` 为真表示已进入全屏（系统或伪全屏）。`toggle` 优先系统全屏，失败则伪全屏。
 */
export function useFullscreen(containerRef: RefObject<HTMLElement | null>): {
  active: boolean;
  enter: () => Promise<void>;
  exit: () => Promise<void>;
  toggle: () => Promise<void>;
} {
  const [active, setActive] = useState(false);
  const pseudoRef = useRef(false);

  useEffect(() => {
    const onChange = (): void => {
      setActive(isSystemFullscreen() || pseudoRef.current);
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange as EventListener);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange as EventListener);
    };
  }, []);

  const exit = useCallback(async () => {
    pseudoRef.current = false;
    const el = containerRef.current;
    if (el) el.classList.remove('is-pseudo-fs');
    document.body.style.overflow = '';
    await exitSystemFullscreen();
    setActive(false);
  }, [containerRef]);

  const enter = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    const ok = await requestSystemFullscreen(el);
    if (!ok) {
      // 伪全屏兜底：铺满 + 锁定滚动
      pseudoRef.current = true;
      el.classList.add('is-pseudo-fs');
      document.body.style.overflow = 'hidden';
    }
    setActive(true);
  }, [containerRef]);

  const toggle = useCallback(async () => {
    if (active) await exit();
    else await enter();
  }, [active, enter, exit]);

  return { active, enter, exit, toggle };
}
