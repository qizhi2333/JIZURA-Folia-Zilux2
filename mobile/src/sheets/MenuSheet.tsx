/**
 * src/sheets/MenuSheet.tsx —— ⋯ 菜单抽屉
 * ---------------------------------------------------------------------------
 * 打开/保存项目、导出 AE、初始化、使用说明、语言、使用条款、关于。
 * 低频项下沉抽屉（渐进式披露）；语言 / 初始化 / 条款为二级抽屉（最多 1 层嵌套）。
 */

import { useRef, useSyncExternalStore } from 'react';
import { BottomSheet } from '../components/BottomSheet';
import { useSheet, type SheetViewProps } from '../components/SheetHost';
import { emitEvent, getApp } from '../engine/engineStore';
import { useI18n } from '../i18n';
import { getTheme, subscribeTheme, toggleTheme } from '../theme/tokens';

export function MenuSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  const sheet = useSheet();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getTheme);

  const openProject = (): void => fileRef.current?.click();

  const onProjectFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      // 与上游 v0.14.2 对齐：拦截 AE JSON 等不是项目文件的 JSON，避免误清当前歌词
      if (!json || typeof json !== 'object' || Array.isArray(json) || (!('lyrics' in json) && !('timeline' in json))) {
        emitEvent('toast', { msg: '这不是 JIZURA 项目文件（缺少歌词数据），未改动当前歌词' });
        return;
      }
      getApp()?.actions.loadProject?.(json);
      await getApp()?.actions.restoreFonts?.();
      emitEvent('toast', { msg: t('menu.openProject') });
      onClose();
    } catch {
      emitEvent('toast', { msg: '无法打开项目' });
    }
  };

  const rows: Array<{ label: string; onClick: () => void }> = [
    { label: t('menu.openProject'), onClick: openProject },
    { label: t('menu.saveProject'), onClick: () => void getApp()?.actions.saveProject?.() },
    { label: t('menu.exportAe'), onClick: () => void getApp()?.actions.saveAePlan?.() },
    { label: t('menu.theme'), onClick: toggleTheme },
    { label: t('menu.reset'), onClick: () => sheet.open('reset') },
    { label: t('menu.help'), onClick: () => sheet.open('tapHelp') },
    { label: t('menu.language'), onClick: () => sheet.open('lang') },
    { label: t('menu.about'), onClick: () => sheet.open('terms') },
  ];

  return (
    <BottomSheet open={open} onClose={onClose} title={t('menu.title')} snap="half">
      <div className="jz-list">
        {rows.map((row) => (
          <button key={row.label} type="button" className="jz-list-item" onClick={row.onClick}>
            <span className="jz-list-item__grow">{row.label}</span>
            {row.label === t('menu.theme') ? (
              <span className="jz-badge" aria-hidden="true">
                {theme === 'dark' ? t('menu.themeDark') : t('menu.themeLight')}
              </span>
            ) : (
              <span aria-hidden="true" style={{ color: 'var(--faint)' }}>
                ›
              </span>
            )}
          </button>
        ))}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          void onProjectFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </BottomSheet>
  );
}

export default MenuSheet;
