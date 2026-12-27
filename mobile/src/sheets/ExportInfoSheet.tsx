/**
 * src/sheets/ExportInfoSheet.tsx —— 导出说明抽屉
 * ---------------------------------------------------------------------------
 * 说明不承诺后台（WebView 后台会被挂起）、锁导航、屏幕常亮、真实帧进度、
 * 失败三选降级链、1440p/4K 强制流式。
 */

import { BottomSheet } from '../components/BottomSheet';
import type { SheetViewProps } from '../components/SheetHost';
import { useI18n } from '../i18n';

export function ExportInfoSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  return (
    <BottomSheet open={open} onClose={onClose} title={t('sheet.exportInfo')} snap="half">
      <ul className="jz-helps">
        <li>{t('export.keepScreenOn')}</li>
        <li>{t('export.lockedNav')}</li>
        <li>{t('export.risk1440')}</li>
        <li>{t('export.streamForced')}</li>
        <li>{t('export.realtimeNote')}</li>
        <li>{t('export.stall')}</li>
        <li>{t('cap.alternatives')}</li>
      </ul>
    </BottomSheet>
  );
}

export default ExportInfoSheet;
