/**
 * src/sheets/AdvancedSheet.tsx —— 高级抽屉
 * ---------------------------------------------------------------------------
 * 按用途命名的「高级」内容：主题、和风/新增/文字排版/动态文字/恐怖 开关、
 * 统一感、文字排列。（特效滑块与抽帧/闪光在风格 tab 的 FxSliders 内。）
 */

import { BottomSheet } from '../components/BottomSheet';
import { Segmented } from '../components/Segmented';
import { SwitchRow } from '../components/SwitchRow';
import type { SheetViewProps } from '../components/SheetHost';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

export function AdvancedSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  const project = useEngineSelector((s) => s.project);
  const J = getEngine();
  if (!J || !project) return null;

  const setFlag = (key: string, on: boolean): void => {
    const app = getApp();
    if (!app) return;
    app.actions.remember?.();
    app.state.project[key] = on;
    app.actions.replan();
    app.actions.commit?.();
    app.actions.flushSave?.();
  };

  const themeId = J.THEMES[project.themeId] ? project.themeId : '';

  return (
    <BottomSheet open={open} onClose={onClose} title={t('sheet.advanced')} snap="full">
      <h3 className="jz-sec-title">{t('preview.currentLook')}</h3>
      <Segmented<string>
        value={themeId}
        options={[{ value: '', label: t('common.none') }, ...(J.THEME_ORDER as string[]).map((k) => ({ value: k, label: J.THEMES[k].name }))]}
        onChange={(v) => getApp()?.actions.setTheme(v)}
        ariaLabel={t('preview.currentLook')}
      />

      <h3 className="jz-sec-title">{t('style.advanced')}</h3>
      <SwitchRow label={t('style.unified')} checked={project.unify === true} onChange={(on) => setFlag('unify', on)} />
      <SwitchRow label={t('style.textArrange')} checked={project.typeset === true} onChange={(on) => setFlag('typeset', on)} />
      <SwitchRow label="和风特效" checked={project.wa !== false} onChange={(on) => setFlag('wa', on)} />
      <SwitchRow label="新增特效" checked={project.extra === true} onChange={(on) => setFlag('extra', on)} />
      {(J.SET_ORDER as string[]).map((set) => (
        <SwitchRow key={set} label={set} checked={J.setOn(project, set)} onChange={(on) => setFlag(set, on)} />
      ))}
    </BottomSheet>
  );
}

export default AdvancedSheet;
