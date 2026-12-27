/**
 * src/sheets/ColorSheet.tsx —— 颜色抽屉
 * ---------------------------------------------------------------------------
 * 启用自定义颜色（背景 / 文字 / 辅助）与强调·错位色（强调 / 错位A / 错位B）。
 * 随机配色复用控制器 randomPalette()。入口状态摘要在风格 tab 显示。
 */

import { BottomSheet } from '../components/BottomSheet';
import type { SheetViewProps } from '../components/SheetHost';
import { SwitchRow } from '../components/SwitchRow';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

const BASE: Array<[string, string]> = [
  ['bg', 'color.bg'],
  ['fg', 'color.fg'],
  ['sub', 'color.sub'],
];
const ACCENT: Array<[string, string]> = [
  ['accent', 'color.accent'],
  ['ghostA', 'color.ghostA'],
  ['ghostB', 'color.ghostB'],
];

function toColorInput(v: unknown, fallback: string): string {
  const J = getEngine();
  const h = String(v || '');
  if (/^#[0-9a-f]{6}$/i.test(h)) return h.toLowerCase();
  if (J && typeof J.hex === 'function' && typeof J.toHex === 'function') {
    try {
      const [r, g, b] = J.hex(h || fallback);
      return String(J.toHex(r, g, b)).toLowerCase();
    } catch {
      /* 忽略 */
    }
  }
  return '#000000';
}

export function ColorSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  const project = useEngineSelector((s) => s.project);
  const J = getEngine();

  const colors = project?.colors || {};
  const scheme = project && J?.STYLES?.[project.style] ? J.STYLES[project.style].schemes[0] : null;

  const setColor = (flag: 'enabled' | 'accentOn', key: string, value: string): void => {
    const app = getApp();
    if (!app) return;
    // ★ 与原版一致（index.html:37222-37226）：颜色值输入**不** remember/commit，只置值 + 自动开 flag + replanSoon(60)。
    //   （原版用 input 事件连续触发，避免拖拽取色时灌爆方案历史。）
    const c = app.state.project.colors;
    c[key] = value.toUpperCase();
    if (!c[flag]) c[flag] = true;
    app.actions.replanSoon?.(60);
  };

  const toggle = (flag: 'enabled' | 'accentOn', keys: Array<[string, string]>): void => {
    const app = getApp();
    if (!app) return;
    app.actions.remember?.();
    const c = app.state.project.colors;
    c[flag] = !c[flag];
    if (c[flag] && scheme) for (const [k] of keys) if (!c[k]) c[k] = scheme[k];
    app.actions.replan();
    app.actions.commit?.();
  };

  const row = (flag: 'enabled' | 'accentOn', keys: Array<[string, string]>) => (
    <div className="jz-colors__row">
      {keys.map(([k, labelKey]) => {
        const v = (colors[flag] && colors[k]) || colors[k] || (scheme ? scheme[k] : '#000000');
        return (
          <label key={k} className="jz-colors__cell">
            <span>{t(labelKey as never)}</span>
            <input type="color" value={toColorInput(v, scheme ? scheme.bg : '#000000')} onChange={(e) => setColor(flag, k, e.target.value)} />
          </label>
        );
      })}
    </div>
  );

  return (
    <BottomSheet open={open} onClose={onClose} title={t('sheet.color')} snap="half">
      <SwitchRow label={t('color.enable')} checked={!!colors.enabled} onChange={() => toggle('enabled', BASE)} />
      {row('enabled', BASE)}
      <SwitchRow label={t('color.accentOn')} checked={!!colors.accentOn} onChange={() => toggle('accentOn', ACCENT)} />
      {row('accentOn', ACCENT)}
      <div className="jz-sheet-actions">
        <button type="button" className="jz-chip" onClick={() => getApp()?.actions.randomPalette?.()}>
          🎲 {t('color.randomPalette')}
        </button>
      </div>
    </BottomSheet>
  );
}

export default ColorSheet;
