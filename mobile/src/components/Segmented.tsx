import type { ReactNode } from 'react';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string | number> {
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (value: T) => void;
  /** 无障碍分组标签 */
  ariaLabel?: string;
  /** 撑满宽度（等分） */
  fullWidth?: boolean;
  className?: string;
}

/**
 * 分段控件 —— **所有枚举设置的唯一形态**（PRD §5.3.7，禁用原生 `<select>`）。
 * 视觉：--line2 描边 + --raised2 选中底 + --amber 下缘 2px（见 mobile.css .jz-seg）。
 * 命中区：每项 ≥44px。
 */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  fullWidth = false,
  className,
}: SegmentedProps<T>) {
  return (
    <div
      className={`jz-seg${fullWidth ? ' jz-seg--full' : ''}${className ? ` ${className}` : ''}`}
      role="radiogroup"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const checked = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={opt.disabled}
            className="jz-seg__item"
            onClick={() => {
              if (!checked && !opt.disabled) onChange(opt.value);
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
