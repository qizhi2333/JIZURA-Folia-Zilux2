import type { ReactNode } from 'react';
import { FAB } from './FAB';

/** 四域：预览 / 编辑（预览）、歌词、风格、导出 */
export type TabKey = 'preview' | 'lyrics' | 'style' | 'export';

export interface TabBarProps {
  value: TabKey;
  onChange: (key: TabKey) => void;
  /** 各 tab 文案（由壳注入 i18n 结果，组件本身保持语言无关） */
  labels: Record<TabKey, string>;
  /** 中央 FAB 点击（一键生成）。省略则不渲染 FAB。 */
  onOmakase?: () => void;
  /** FAB 无障碍标签 */
  omakaseLabel?: string;
}

/* ---- 内联 SVG 图标（24px；避免引入 @mui/icons-material，控制 bundle） ---- */
function IconPreview(): ReactNode {
  return (
    <svg className="jz-tab__icon" viewBox="0 0 24 24" aria-hidden="true" fill="none">
      <path d="M8 5.5v13l11-6.5-11-6.5Z" fill="currentColor" />
    </svg>
  );
}
function IconLyrics(): ReactNode {
  return (
    <svg className="jz-tab__icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M4 7h16M4 12h16M4 17h10" />
    </svg>
  );
}
function IconStyle(): ReactNode {
  return (
    <svg className="jz-tab__icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3.5l1.9 4.6 4.6 1.9-4.6 1.9L12 16.5l-1.9-4.6L5.5 10l4.6-1.9L12 3.5Z" />
      <path d="M18.5 16l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8.8-1.9Z" />
    </svg>
  );
}
function IconExport(): ReactNode {
  return (
    <svg className="jz-tab__icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 15V4M8 8l4-4 4 4" />
      <path d="M4.5 15.5v2.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2.5" />
    </svg>
  );
}

const TAB_DEFS: Array<{ key: TabKey; icon: ReactNode }> = [
  { key: 'preview', icon: <IconPreview /> },
  { key: 'lyrics', icon: <IconLyrics /> },
  { key: 'style', icon: <IconStyle /> },
  { key: 'export', icon: <IconExport /> },
];

/** 底部标签栏（56px + 安全区）+ 中央 FAB。 */
export function TabBar({ value, onChange, labels, onOmakase, omakaseLabel }: TabBarProps) {
  return (
    <nav className="jz-tabbar" aria-label="主导航">
      <div className="jz-tabbar__inner" role="tablist">
        {TAB_DEFS.map((def) => (
          <button
            key={def.key}
            type="button"
            role="tab"
            aria-selected={value === def.key}
            className="jz-tab"
            onClick={() => onChange(def.key)}
          >
            {def.icon}
            <span>{labels[def.key]}</span>
          </button>
        ))}
      </div>
      {onOmakase ? (
        <FAB onClick={onOmakase} label={omakaseLabel ?? labels.preview}>
          ✦
        </FAB>
      ) : null}
    </nav>
  );
}
