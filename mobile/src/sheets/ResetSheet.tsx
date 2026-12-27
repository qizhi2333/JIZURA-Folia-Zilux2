/**
 * src/sheets/ResetSheet.tsx —— 初始化确认抽屉
 * ---------------------------------------------------------------------------
 * 破坏性操作二次确认（不可撤销）。确认后调用控制器 resetAll()。
 */

import { BottomSheet } from '../components/BottomSheet';
import type { SheetViewProps } from '../components/SheetHost';
import { getApp } from '../engine/engineStore';
import { useI18n } from '../i18n';

export function ResetSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('reset.title')}
      snap="half"
      footer={
        <div className="jz-sheet-actions">
          <button type="button" className="jz-chip" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="jz-btn-primary"
            onClick={() => {
              getApp()?.actions.resetAll?.();
              onClose();
            }}
          >
            {t('reset.confirm')}
          </button>
        </div>
      }
    >
      <p className="jz-hint">{t('reset.text')}</p>
    </BottomSheet>
  );
}

export default ResetSheet;
