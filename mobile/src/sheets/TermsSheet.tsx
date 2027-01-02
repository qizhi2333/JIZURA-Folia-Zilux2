/**
 * src/sheets/TermsSheet.tsx —— 使用条款 / 关于（权利与许可 + 署名与致谢）
 * ---------------------------------------------------------------------------
 * 静态说明（对标桌面 termsDlg）。
 */

import { BottomSheet } from '../components/BottomSheet';
import type { SheetViewProps } from '../components/SheetHost';
import { useI18n } from '../i18n';
import { AppUpdaterPanel, useAppDisplayVersion } from '../features/AppUpdater';

export function TermsSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  const versionName = useAppDisplayVersion();
  return (
    <BottomSheet open={open} onClose={onClose} title={t('terms.title')} snap="half">
      <div className="jz-sec">
        <p className="jz-hint">{t('terms.body')}</p>
      </div>

      <h3 className="jz-sec-title">{t('terms.creditTitle')}</h3>
      <div className="jz-sec">
        <p className="jz-hint">
          <strong>{t('terms.creditBy')}</strong>
        </p>
        <p className="jz-hint">{t('terms.creditContacts')}</p>
        <p className="jz-hint">{t('terms.creditGroup')}</p>
        <p className="jz-hint">{t('terms.creditThanks')}</p>
        <p className="jz-hint">
          <a href="https://github.com/852wa/JIZURA" target="_blank" rel="noopener noreferrer">
            {t('terms.creditLink')}
          </a>
        </p>
        <p className="jz-hint" style={{ marginTop: 8 }}>
          <strong>{t('terms.foliaTitle')}</strong>
        </p>
        <p className="jz-hint">{t('terms.foliaThanks')}</p>
        <p className="jz-hint">
          <a href="https://github.com/chthollyphile/folia-major" target="_blank" rel="noopener noreferrer">
            {t('terms.foliaLink')}
          </a>
        </p>
        <p className="jz-hint" style={{ marginTop: 8 }}>
          <strong>{t('terms.zilux2Title')}</strong>
        </p>
        <p className="jz-hint">{t('terms.zilux2Thanks')}</p>
        <p className="jz-hint">
          <a href="https://github.com/KaFuuChino2006/Zilux2" target="_blank" rel="noopener noreferrer">
            {t('terms.zilux2Link')}
          </a>
        </p>
        <p className="jz-hint" style={{ marginTop: 8 }}>{t('terms.thanksAll')}</p>
        <p className="jz-hint" style={{ marginTop: 8, opacity: 0.7 }}>
          {t('terms.version', { version: versionName })}
        </p>
        <AppUpdaterPanel />
      </div>
    </BottomSheet>
  );
}

export default TermsSheet;
