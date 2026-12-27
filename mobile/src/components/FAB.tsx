import type { ReactNode } from 'react';

export interface FABProps {
  onClick: () => void;
  /** 无障碍标签 */
  label: string;
  /** 图标 / 文案（默认 ✦） */
  children?: ReactNode;
}

/** 悬浮操作按钮：56px 圆形，悬浮于 tab 栏上方（主操作命中区 ≥48）。 */
export function FAB({ onClick, label, children = '✦' }: FABProps) {
  return (
    <button type="button" className="jz-fab" aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}
