import type { ReactNode } from 'react';

/** 顶栏（窄顶栏 48px + 安全区）：字面 / 「歌名 — 艺人」/ ⋯ */
export interface AppBarProps {
  /** 歌名（空 → 用 untitledLabel 占位） */
  title: string;
  /** 艺人（空 → 用 unknownArtistLabel 占位） */
  artist: string;
  untitledLabel: string;
  unknownArtistLabel: string;
  /** 点击中央文本 → 打开歌名/艺人抽屉 */
  onOpenMeta: () => void;
  /** 点击 ⋯ → 打开菜单抽屉 */
  onOpenMenu: () => void;
  menuLabel: string;
  /** 品牌字面（默认「字面」） */
  brand?: ReactNode;
}

export function AppBar({
  title,
  artist,
  untitledLabel,
  unknownArtistLabel,
  onOpenMeta,
  onOpenMenu,
  menuLabel,
  brand = '字面',
}: AppBarProps) {
  const hasTitle = title.trim().length > 0;
  const hasArtist = artist.trim().length > 0;
  const display = `${hasTitle ? title : untitledLabel} — ${hasArtist ? artist : unknownArtistLabel}`;

  return (
    <header className="jz-appbar">
      <span className="jz-appbar__brand" aria-hidden="true">
        {brand}
      </span>
      <button
        type="button"
        className="jz-appbar__title"
        onClick={onOpenMeta}
        title={display}
        aria-label={display}
      >
        <b>{hasTitle ? title : untitledLabel}</b>
        <span aria-hidden="true">—</span>
        <span>{hasArtist ? artist : unknownArtistLabel}</span>
      </button>
      <button
        type="button"
        className="jz-icon-btn"
        aria-label={menuLabel}
        onClick={onOpenMenu}
      >
        ⋯
      </button>
    </header>
  );
}
