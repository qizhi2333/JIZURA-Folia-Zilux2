/**
 * src/sheets/CutPickSheet.tsx —— 选择镜头手法抽屉
 * ---------------------------------------------------------------------------
 * 只显示所选**这一组**手法（布局 / 入场 / 保持 / 退场 / 装饰 / 文字处理 / 背景 / 运镜 / 转场）。
 * 点选即应用到「该行第 k 个镜头」；「自动」清除该组指定。
 */

import { BottomSheet } from '../components/BottomSheet';
import type { SheetViewProps } from '../components/SheetHost';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

const GROUP_LABELS: Record<string, string> = {
  layout: 'group.layout',
  enter: 'group.enter',
  hold: 'group.hold',
  exit: 'group.exit',
  decor: 'group.decor',
  treat: 'group.treat',
  bg: 'group.bg',
  cam: 'group.cam',
  trans: 'group.trans',
};

export interface CutPickSheetProps extends SheetViewProps {
  line: number;
  k: number;
  group: string;
}

export function CutPickSheet({ open, onClose, line, k, group }: CutPickSheetProps) {
  const { t } = useI18n();
  const plan = useEngineSelector((s) => s.plan);
  const project = useEngineSelector((s) => s.project);
  const J = getEngine();

  const cuts = (plan?.cuts || []).filter((c: any) => c.line === line && J?.LAYOUTS?.[c.layout] && !J.LAYOUTS[c.layout].special);
  const cut = cuts[k];
  const forced = project?.overrides?.[line]?.cutTech?.[k]?.[group];
  const current = forced || (cut ? getApp()?.queries.cutGroupVal?.(cut, group) : '');

  const items: string[] = J ? (J.order(group) || []).filter((key: string) => J.registry(group)[key] && !J.registry(group)[key].special) : [];
  const allowNone = group === 'decor' || group === 'trans';

  const apply = (key: string): void => {
    getApp()?.actions.setCutTech?.(line, k, group, key);
    getApp()?.actions.replan?.();
    onClose();
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={`${t(GROUP_LABELS[group] as never) || group} · #${cut ? String(cut.index + 1).padStart(2, '0') : ''}`} snap="full">
      <div className="jz-chips">
        <button type="button" className={`jz-chip${!forced ? ' is-on' : ''}`} onClick={() => apply('')}>
          {t('cutPick.auto')}
        </button>
        {allowNone ? (
          <button type="button" className={`jz-chip${current === 'none' ? ' is-on' : ''}`} onClick={() => apply('none')}>
            {t('common.none')}
          </button>
        ) : null}
      </div>
      <div className="jz-chipgrid">
        {items.map((key) => (
          <button key={key} type="button" className={`jz-chipgrid__cell${current === key ? ' is-on' : ''}`} onClick={() => apply(key)}>
            {J.registry(group)[key].name}
          </button>
        ))}
      </div>
      <p className="jz-hint">{t('cutPick.hint')}</p>
    </BottomSheet>
  );
}

export default CutPickSheet;
