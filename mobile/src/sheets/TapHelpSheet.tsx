/**
 * src/sheets/TapHelpSheet.tsx —— 打轴说明抽屉
 * ---------------------------------------------------------------------------
 * 说明 TAP 打轴的用法与安全网（撤销 / 倒回 / 上一行 / 自动粗打轴 / 屏幕常亮）。
 */

import { BottomSheet } from '../components/BottomSheet';
import type { SheetViewProps } from '../components/SheetHost';
import { useI18n } from '../i18n';

export function TapHelpSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  return (
    <BottomSheet open={open} onClose={onClose} title={t('sheet.tapHelp')} snap="half">
      <ul className="jz-helps">
        <li>{t('tap.hint')}</li>
        <li>{t('tap.auto')}</li>
        <li>{t('tap.undo')}</li>
        <li>{t('tap.back5')}</li>
        <li>{t('tap.prevLine')}</li>
        <li>{t('tap.keepAwake')}</li>
      </ul>
    </BottomSheet>
  );
}

export default TapHelpSheet;
