import type { ReactNode } from 'react';
import Slider from '@mui/material/Slider';

export interface SliderRowProps {
  label: ReactNode;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** 数值展示格式 */
  format?: (value: number) => string;
  disabled?: boolean;
}

/** 三段式滑块行：标签左 / 滑块中 / 数值右（沿原 `.slider` 语言）。 */
export function SliderRow({
  label,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  format,
  disabled = false,
}: SliderRowProps) {
  return (
    <div className="jz-slider-row">
      <span className="jz-slider-row__label">{label}</span>
      <Slider
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={typeof label === 'string' ? label : undefined}
        onChange={(_event, next) => onChange(next as number)}
      />
      <output className="jz-slider-row__out">{format ? format(value) : String(value)}</output>
    </div>
  );
}
