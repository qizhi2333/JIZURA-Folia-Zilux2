export interface StepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  /** 步长（默认 1） */
  step?: number;
  /** 小数位数（默认 0） */
  precision?: number;
  /** 数值展示格式（默认按 precision 定长） */
  format?: (value: number) => string;
  disabled?: boolean;
  /** 无障碍标签 */
  ariaLabel?: string;
}

/** 数值步进器：− / 值 / ＋，命中区各 44px，数值用等宽字体。 */
export function Stepper({
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  precision = 0,
  format,
  disabled = false,
  ariaLabel,
}: StepperProps) {
  const round = (v: number): number => {
    const p = Math.pow(10, precision);
    return Math.round(v * p) / p;
  };
  const clamp = (v: number): number => Math.min(max, Math.max(min, v));

  const bump = (delta: number): void => {
    if (disabled) return;
    const next = clamp(round(value + delta));
    if (next !== value) onChange(next);
  };

  const text = format ? format(value) : value.toFixed(precision);

  return (
    <div className="jz-stepper" role="group" aria-label={ariaLabel}>
      <button
        type="button"
        className="jz-stepper__btn"
        aria-label={`${ariaLabel ?? ''} 减少`}
        disabled={disabled || value <= min}
        onClick={() => bump(-step)}
      >
        −
      </button>
      <output className="jz-stepper__val" aria-live="polite">
        {text}
      </output>
      <button
        type="button"
        className="jz-stepper__btn"
        aria-label={`${ariaLabel ?? ''} 增加`}
        disabled={disabled || value >= max}
        onClick={() => bump(step)}
      >
        ＋
      </button>
    </div>
  );
}
