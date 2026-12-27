/**
 * src/features/PresetGrid.tsx —— 预设卡片网格（T04 新增，对标剪映"剪同款"/InShot 实时缩略图）
 * ---------------------------------------------------------------------------
 * 替代「分段控件 + 文字长列表」作为风格/氛围/配色的第一入口：
 *   - 2 列卡片：卡宽 ≥160px、卡高 ≥100px（含缩略图槽位）
 *   - 选中态：2px `--amber` 描边
 *   - 缩略图：canvas 实时绘制（调用方给 paint 函数）
 *   - 长按 → 收藏（onLongPress 钩子）
 *   - 分组标题右侧 🎲 整组随机
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface PresetItem {
  key: string;
  label: string;
  /** 次要说明（小字） */
  sub?: string;
  /** 缩略图绘制（canvas 尺寸已按 dpr 设好） */
  paint?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  /** 是否在自动随机时不会被选用（灰显） */
  off?: boolean;
}

export interface PresetGridProps {
  title: string;
  items: PresetItem[];
  value: string | null;
  onPick: (key: string) => void;
  /** 🎲 整组随机 */
  onRandom?: () => void;
  /** 长按收藏钩子 */
  onLongPress?: (key: string) => void;
  /** 已收藏集合（用于显示 ★） */
  favorites?: ReadonlySet<string>;
  /** 分组标题右侧附加节点（如「我的收藏」分段） */
  extraHeader?: ReactNode;
}

/** 单张预设卡（canvas 缩略图 + 长按收藏）。 */
function PresetCard({
  item,
  active,
  favorited,
  onPick,
  onLongPress,
}: {
  item: PresetItem;
  active: boolean;
  favorited: boolean;
  onPick: () => void;
  onLongPress?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timer = useRef<number | null>(null);
  const longFired = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !item.paint) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = 160;
    const h = 90;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    try {
      item.paint(ctx, w, h);
    } catch {
      ctx.fillStyle = '#131316';
      ctx.fillRect(0, 0, w, h);
    }
  }, [item]);

  const clearTimer = (): void => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };

  return (
    <button
      type="button"
      className={`jz-preset${active ? ' is-on' : ''}${item.off ? ' is-off' : ''}`}
      aria-pressed={active}
      title={item.label + (item.sub ? ` · ${item.sub}` : '')}
      onPointerDown={() => {
        longFired.current = false;
        if (onLongPress) {
          clearTimer();
          timer.current = window.setTimeout(() => {
            longFired.current = true;
            onLongPress();
          }, 480);
        }
      }}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
      onClick={() => {
        clearTimer();
        if (longFired.current) return; // 长按已触发：不再当作点选
        onPick();
      }}
    >
      <span className="jz-preset__thumb">
        <canvas ref={canvasRef} width={160} height={90} aria-hidden="true" />
        {favorited ? <span className="jz-preset__star" aria-hidden="true">★</span> : null}
      </span>
      <span className="jz-preset__label">
        <b>{item.label}</b>
        {item.sub ? <small>{item.sub}</small> : null}
      </span>
    </button>
  );
}

export function PresetGrid({ title, items, value, onPick, onRandom, onLongPress, favorites, extraHeader }: PresetGridProps) {
  return (
    <section className="jz-presetgrid">
      <div className="jz-presetgrid__head">
        <span className="jz-presetgrid__title">{title}</span>
        {extraHeader}
        {onRandom ? (
          <button type="button" className="jz-chip jz-chip--sm" aria-label={`${title} 整组随机`} onClick={onRandom}>
            🎲
          </button>
        ) : null}
      </div>
      <div className="jz-presetgrid__grid">
        {items.map((it) => (
          <PresetCard
            key={it.key}
            item={it}
            active={value === it.key}
            favorited={!!favorites && favorites.has(it.key)}
            onPick={() => onPick(it.key)}
            onLongPress={onLongPress ? () => onLongPress(it.key) : undefined}
          />
        ))}
      </div>
    </section>
  );
}

export default PresetGrid;
