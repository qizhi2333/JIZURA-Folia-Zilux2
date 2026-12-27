/**
 * src/sheets/FontSheet.tsx —— 字体抽屉
 * ---------------------------------------------------------------------------
 * 字体用途（标题 / 衬线体 / 小字）分别选字体；可导入字体文件或指定本机字体名。
 * 用户字体经引擎 J.loadFontFile / J.addUserFont 注册，随项目 userFonts 持久化。
 */

import { useRef, useState } from 'react';
import { BottomSheet } from '../components/BottomSheet';
import { Segmented } from '../components/Segmented';
import type { SheetViewProps } from '../components/SheetHost';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

type Role = 'display' | 'serif' | 'body';

export function FontSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  const project = useEngineSelector((s) => s.project);
  const [role, setRole] = useState<Role>('display');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [localName, setLocalName] = useState('');
  const J = getEngine();

  if (!J || !project) return null;
  const fonts = J.FONTS as Record<string, { label: string; user?: boolean }>;
  const current = project.fonts?.[role];

  const pick = (key: string): void => {
    const app = getApp();
    if (!app) return;
    if (key) app.state.project.fonts[role] = key;
    else delete app.state.project.fonts[role];
    app.actions.replan();
    app.actions.flushSave?.();
  };

  const importFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      const uf = await J.loadFontFile(file);
      const app = getApp();
      if (!app) return;
      app.state.project.userFonts = (app.state.project.userFonts || []).filter((x: any) => x.key !== uf.key).concat([uf]);
      app.state.project.fonts[role] = uf.key;
      app.actions.replan();
      app.actions.flushSave?.();
    } catch {
      getApp()?.view.onToast('无法载入字体');
    }
  };

  const addLocal = (): void => {
    const name = localName.trim();
    if (!name) return;
    // ★ 与原版 btnAddFont 对齐（index.html:37956-37957）：key 前缀 'local_'、weight 正则含「太」
    const key = 'local_' + name.replace(/\s+/g, '_');
    const weight = /bold|太|black|heavy|w[6-9]|[6-9]00/i.test(name) ? 700 : 400;
    J.addUserFont(key, name + '（本机）', name, weight);
    const app = getApp();
    if (!app) return;
    app.state.project.userFonts = (app.state.project.userFonts || []).filter((u: any) => u.key !== key).concat([{ key, label: name + '（本机）', family: name, weight }]);
    app.state.project.fonts[role] = key;
    setLocalName('');
    app.actions.replan();
    app.actions.flushSave?.();
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={t('sheet.font')} snap="full">
      <Segmented<Role>
        value={role}
        options={[
          { value: 'display', label: t('font.display') },
          { value: 'serif', label: t('font.serif') },
          { value: 'body', label: t('font.body') },
        ]}
        onChange={setRole}
        ariaLabel={t('style.fontRoles')}
      />

      <div className="jz-list">
        <button type="button" className="jz-list-item" aria-current={!current ? 'true' : undefined} onClick={() => pick('')}>
          <span className="jz-list-item__grow">{t('font.default')}</span>
          {!current ? <span aria-hidden="true" style={{ color: 'var(--amber)' }}>✓</span> : null}
        </button>
        {Object.entries(fonts).map(([key, def]) => (
          <button key={key} type="button" className="jz-list-item" aria-current={current === key ? 'true' : undefined} onClick={() => pick(key)}>
            <span className="jz-list-item__grow" style={{ fontFamily: J.faceOf ? (J.faceOf(key) as { family?: string }).family : undefined }}>
              {def.label}
            </span>
            {def.user ? <span className="jz-badge">{t('font.file')}</span> : null}
            {current === key ? <span aria-hidden="true" style={{ color: 'var(--amber)' }}>✓</span> : null}
          </button>
        ))}
      </div>

      <div className="jz-sheet-actions">
        <button type="button" className="jz-chip" onClick={() => fileRef.current?.click()}>
          {t('font.addFile')}
        </button>
      </div>
      <div className="jz-row">
        <input className="jz-field" type="text" value={localName} placeholder={t('font.localName')} aria-label={t('font.localName')} onChange={(e) => setLocalName(e.target.value)} style={{ flex: 1, minHeight: 44 }} />
        <button type="button" className="jz-chip" onClick={addLocal}>
          ＋
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2,font/*"
        hidden
        onChange={(e) => {
          void importFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </BottomSheet>
  );
}

export default FontSheet;
