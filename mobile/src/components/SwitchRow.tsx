import type { ReactNode } from 'react';
import Switch from '@mui/material/Switch';

export interface SwitchRowProps {
  label: ReactNode;
  /** 次要说明（小字，--muted） */
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

/**
 * 整行可点开关（MUI Switch，非 checkbox）。行高 ≥48（PRD §5.3.7）。
 * 整行即按钮：Switch 仅作视觉呈现（pointer-events: none），避免与行点击重复触发。
 */
export function SwitchRow({ label, hint, checked, onChange, disabled = false }: SwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={typeof label === 'string' ? label : undefined}
      disabled={disabled}
      className="jz-row jz-row--btn"
      onClick={() => onChange(!checked)}
    >
      <span className="jz-row__label">
        <span>{label}</span>
        {hint ? <small>{hint}</small> : null}
      </span>
      <span style={{ pointerEvents: 'none', display: 'inline-flex' }}>
        <Switch checked={checked} tabIndex={-1} disabled={disabled} />
      </span>
    </button>
  );
}
