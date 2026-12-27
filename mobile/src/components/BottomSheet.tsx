import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { sheetSnap } from '../theme/tokens';

export type SheetSnap = 'half' | 'full';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  /** 标题（同时用作 aria-label） */
  title?: ReactNode;
  /** 初始吸附档位（默认 half） */
  snap?: SheetSnap;
  children?: ReactNode;
  /** 底部固定操作条 */
  footer?: ReactNode;
  /** 是否允许拖拽把手（默认 true） */
  draggable?: boolean;
  /** 关闭按钮无障碍标签 */
  closeLabel?: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function viewportHeight(): number {
  return typeof window !== 'undefined' ? window.innerHeight : 800;
}

/**
 * 底部抽屉 —— 替代桌面右列长面板。
 *
 * - 两档吸附：50% / 90%（sheetSnap）
 * - 拖拽把手 36×4；可上/下拖拽，松手吸附到最近档位，拖过阈值则关闭
 * - 遮罩点击关闭；ESC 关闭；关闭后焦点归还触发元素
 * - 内容区 `overscroll-behavior: contain`（防滚动穿透）
 * - 尊重 `prefers-reduced-motion`（在 mobile.css 里置零过渡）
 */
export function BottomSheet({
  open,
  onClose,
  title,
  snap: snapProp,
  children,
  footer,
  draggable = true,
  closeLabel = '关闭',
}: BottomSheetProps) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  const [snap, setSnap] = useState<SheetSnap>(snapProp ?? 'half');
  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  const dragState = useRef<{ startY: number; pointerId: number } | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (snapProp) setSnap(snapProp);
  }, [snapProp]);

  /* 挂载 / 卸载 + 进入/退出动画 */
  useEffect(() => {
    if (open) {
      lastFocus.current = (document.activeElement as HTMLElement | null) ?? null;
      setMounted(true);
      /* ★ 进出场靠 translateY：shown=false 时整个面板被推到屏幕外。
         进入动画用 rAF 置位 shown，但**部分 WebView / 被节流的后台页不会触发 rAF**，
         于是抽屉会「已挂载却停在屏幕外」——测试查得到元素，用户却什么都看不到。
         故再加一个 setTimeout 兜底：两者谁先到算谁，保证 shown 最终必为 true。 */
      let done = false;
      const show = (): void => {
        if (done) return;
        done = true;
        setShown(true);
      };
      const raf = requestAnimationFrame(show);
      const fallback = window.setTimeout(show, 64);
      return () => {
        done = true;
        cancelAnimationFrame(raf);
        window.clearTimeout(fallback);
      };
    }
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), 260);
    return () => window.clearTimeout(timer);
  }, [open]);

  /* 打开时锁定 body 滚动 */
  useEffect(() => {
    if (!mounted) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mounted]);

  /* 关闭后焦点归还 */
  useEffect(() => {
    if (mounted) return;
    const el = lastFocus.current;
    if (el && typeof el.focus === 'function') {
      try {
        el.focus();
      } catch {
        /* 元素已卸载：忽略 */
      }
    }
    lastFocus.current = null;
  }, [mounted]);

  /* ESC 关闭 */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const panelHeight = useCallback(() => viewportHeight() * sheetSnap.full, []);
  const halfOffset = useCallback(() => (sheetSnap.full - sheetSnap.half) * viewportHeight(), []);

  const baseOffset = shown ? (snap === 'full' ? 0 : halfOffset()) : panelHeight();
  const currentOffset = shown ? clamp(baseOffset + dragOffset, 0, panelHeight()) : panelHeight();
  const backdropOpacity = clamp(1 - currentOffset / panelHeight(), 0, 1);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggable) return;
    // 关闭按钮不参与拖拽
    if ((e.target as HTMLElement).closest('.jz-sheet-close')) return;
    dragState.current = { startY: e.clientY, pointerId: e.pointerId };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 某些环境不支持指针捕获：忽略 */
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const st = dragState.current;
    if (!st) return;
    setDragOffset(e.clientY - st.startY);
  };

  const onPointerUp = (): void => {
    const st = dragState.current;
    if (!st) return;
    dragState.current = null;
    setDragging(false);

    const offset = clamp(baseOffset + dragOffset, 0, panelHeight());
    setDragOffset(0);

    if (offset > panelHeight() * 0.72) {
      onClose();
      return;
    }
    setSnap(offset > halfOffset() * 0.5 ? 'half' : 'full');
  };

  if (!mounted) return null;

  return createPortal(
    <div className="jz-sheet-root">
      <button
        type="button"
        className="jz-sheet-backdrop"
        aria-label={closeLabel}
        tabIndex={-1}
        style={{ opacity: backdropOpacity }}
        onClick={onClose}
      />
      <div
        className={`jz-sheet-panel${dragging ? ' is-dragging' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        style={{
          height: `${sheetSnap.full * 100}vh`,
          transform: `translateY(${currentOffset}px)`,
        }}
      >
        <div
          className="jz-sheet-handle-area"
          onPointerDown={draggable ? onPointerDown : undefined}
          onPointerMove={draggable ? onPointerMove : undefined}
          onPointerUp={draggable ? onPointerUp : undefined}
          onPointerCancel={draggable ? onPointerUp : undefined}
        >
          <div className="jz-sheet-handle" aria-hidden="true" />
          {title ? <div className="jz-sheet-title">{title}</div> : null}
          <button type="button" className="jz-sheet-close" aria-label={closeLabel} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="jz-sheet-body">{children}</div>
        {footer ? <div className="jz-sheet-footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
