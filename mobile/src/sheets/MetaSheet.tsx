/**
 * src/sheets/MetaSheet.tsx —— 歌名 / 艺人抽屉（半档）
 * ---------------------------------------------------------------------------
 * 显示在标题卡 / HUD 中。输入即时写入控制器（setTitle / setArtist）。
 */

import { useEffect, useState } from 'react';
import { BottomSheet } from '../components/BottomSheet';
import type { SheetViewProps } from '../components/SheetHost';
import { getApp } from '../engine/engineStore';
import { useEngineEvent } from '../engine/useEngine';
import { useI18n } from '../i18n';

export function MetaSheet({ open, onClose }: SheetViewProps) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');

  useEffect(() => {
    if (!open) return;
    const p = getApp()?.state.project;
    setTitle(String(p?.title ?? ''));
    setArtist(String(p?.artist ?? ''));
  }, [open]);

  /* 项目被整体替换（载入/初始化）时回写 */
  useEngineEvent('project', ({ project }) => {
    const p = project as { title?: string; artist?: string };
    setTitle(String(p?.title ?? ''));
    setArtist(String(p?.artist ?? ''));
  });

  return (
    <BottomSheet open={open} onClose={onClose} title={t('meta.title')} snap="half">
      <label className="jz-field">
        <span>{t('meta.songTitle')}</span>
        <input
          type="text"
          value={title}
          placeholder={t('app.untitled')}
          onChange={(e) => {
            setTitle(e.target.value);
            getApp()?.actions.setTitle?.(e.target.value);
          }}
        />
      </label>
      <label className="jz-field">
        <span>{t('meta.artist')}</span>
        <input
          type="text"
          value={artist}
          placeholder={t('app.unknownArtist')}
          onChange={(e) => {
            setArtist(e.target.value);
            getApp()?.actions.setArtist?.(e.target.value);
          }}
        />
      </label>
      <p className="jz-hint">{t('meta.hint')}</p>
    </BottomSheet>
  );
}

export default MetaSheet;
