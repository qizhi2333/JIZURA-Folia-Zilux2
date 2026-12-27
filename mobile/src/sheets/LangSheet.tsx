/**
 * src/sheets/LangSheet.tsx —— 语言抽屉
 * ---------------------------------------------------------------------------
 * 7 项入口；本次仅简体中文可用，其余置灰「语言包待补」。
 * 歌词语言（project.lang）另在歌词 tab 处理，二者不同：此处是**界面语言**。
 */

import { BottomSheet } from '../components/BottomSheet';
import type { SheetViewProps } from '../components/SheetHost';
import { LANG_LIST, useI18n } from '../i18n';

export function LangSheet({ open, onClose }: SheetViewProps) {
  const { t, lang, setLang } = useI18n();
  return (
    <BottomSheet open={open} onClose={onClose} title={t('lang.title')} snap="half">
      <div className="jz-list">
        {LANG_LIST.map((item) => (
          <button
            key={item.code}
            type="button"
            className="jz-list-item"
            disabled={!item.available}
            aria-current={item.code === lang ? 'true' : undefined}
            onClick={() => {
              setLang(item.code);
              onClose();
            }}
          >
            <span className="jz-list-item__grow">{item.label}</span>
            {!item.available ? (
              <span className="jz-badge">{t('lang.pending')}</span>
            ) : item.code === lang ? (
              <span aria-hidden="true" style={{ color: 'var(--amber)' }}>
                ✓
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </BottomSheet>
  );
}

export default LangSheet;
