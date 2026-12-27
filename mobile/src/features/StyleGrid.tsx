/**
 * src/features/StyleGrid.tsx —— 风格 / 氛围预设卡片 + 收藏 + 深度分段
 * ---------------------------------------------------------------------------
 * 对标结论（MOBILE-UI-BENCHMARK §3 问题 3）：预设卡片优先（带实时缩略图）
 * + 🎲 整组随机 + 长按收藏 + 简易/详细深度分段（默认简易下也显示卡片预览）。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';
import { PresetGrid, type PresetItem } from './PresetGrid';

const FAV_KEY = 'jizura.mobile.favorites.v1';

interface FavMap {
  style: string[];
  mood: string[];
}

function loadFav(): FavMap {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    if (raw) {
      const o = JSON.parse(raw) as FavMap;
      return { style: Array.isArray(o.style) ? o.style : [], mood: Array.isArray(o.mood) ? o.mood : [] };
    }
  } catch {
    /* 忽略 */
  }
  return { style: [], mood: [] };
}

function saveFav(f: FavMap): void {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(f));
  } catch {
    /* 忽略 */
  }
}

export interface StyleGridProps {
  onOpenSheet: (name: string, props?: Record<string, unknown>) => void;
}

export function StyleGrid({ onOpenSheet }: StyleGridProps) {
  const { t } = useI18n();
  const depth = useEngineSelector((s) => s.depth);
  const style = useEngineSelector((s) => s.project?.style ?? null);
  const mood = useEngineSelector((s) => s.project?.mood ?? null);
  const project = useEngineSelector((s) => s.project);
  const [fav, setFav] = useState<FavMap>(() => loadFav());
  const [favOnly, setFavOnly] = useState(false);

  useEffect(() => {
    saveFav(fav);
  }, [fav]);

  const toggleFav = useCallback((group: keyof FavMap, key: string) => {
    setFav((prev) => {
      const set = new Set(prev[group]);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      return { ...prev, [group]: Array.from(set) };
    });
  }, []);

  const J = getEngine();

  /* ---- 风格卡片 ---- */
  const styleItems = useMemo<PresetItem[]>(() => {
    if (!J) return [];
    const order: string[] = J.STYLE_ORDER || [];
    return order.map((k) => {
      const st = J.STYLES[k];
      return {
        key: k,
        label: st.name,
        sub: st.desc ? String(st.desc).slice(0, 14) : '',
        off: !J.randomOk(project, 'style', k),
        paint: (ctx, w, h) => {
          const sc = st.schemes[0];
          ctx.fillStyle = sc.bg;
          ctx.fillRect(0, 0, w, h);
          st.schemes.slice(1, 4).forEach((s2: any, i: number) => {
            ctx.fillStyle = s2.bg;
            ctx.fillRect(w - 14 * (i + 1), 0, 14, 10);
          });
          const f = st.fonts.display[0];
          ctx.font = J.fontCSS(f, 40);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = sc.ghostB;
          ctx.fillText('字面', w / 2 - 3, h / 2 - 1);
          ctx.fillStyle = sc.ghostA;
          ctx.fillText('字面', w / 2 + 3, h / 2 + 2);
          ctx.fillStyle = sc.fg;
          ctx.fillText('字面', w / 2, h / 2);
          ctx.fillStyle = sc.accent;
          ctx.fillRect(12, h - 12, 30, 4);
        },
      };
    });
  }, [J, project]);

  /* ---- 氛围卡片 ---- */
  const moodItems = useMemo<PresetItem[]>(() => {
    if (!J) return [];
    const scheme = project && J.STYLES[project.style] ? J.STYLES[project.style].schemes[0] : null;
    return Object.keys(J.MOODS).map((k) => {
      const m = J.MOODS[k];
      return {
        key: k,
        label: m.name,
        paint: (ctx, w, h) => {
          ctx.fillStyle = scheme ? scheme.bg : '#131316';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = scheme ? scheme.fg : '#ece7e1';
          ctx.font = J.fontCSS('gothic_black', 26);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(m.name, w / 2, h / 2);
          if (scheme) {
            ctx.fillStyle = scheme.accent;
            ctx.fillRect(12, h - 12, 30, 4);
          }
        },
      };
    });
  }, [J, project]);

  const pickStyle = (k: string): void => {
    const app = getApp();
    if (!app) return;
    app.actions.remember?.();
    app.state.project.style = k;
    app.state.project.colors.enabled = false;
    app.actions.replan();
    app.actions.commit?.();
  };

  const pickMood = (k: string): void => {
    const app = getApp();
    if (!app) return;
    app.state.project.mood = k;
    app.actions.replan();
    app.actions.commit?.();
  };

  const styleFavSet = useMemo(() => new Set(fav.style), [fav.style]);
  const moodFavSet = useMemo(() => new Set(fav.mood), [fav.mood]);

  const shownStyles = favOnly ? styleItems.filter((i) => styleFavSet.has(i.key)) : styleItems;
  const shownMoods = favOnly ? moodItems.filter((i) => moodFavSet.has(i.key)) : moodItems;

  const favToggle = (
    <div className="jz-seg" role="radiogroup" aria-label={t('style.myFavorites')}>
      <button type="button" role="radio" aria-checked={!favOnly} className="jz-seg__item" onClick={() => setFavOnly(false)}>
        {t('style.presetGrid')}
      </button>
      <button type="button" role="radio" aria-checked={favOnly} className="jz-seg__item" onClick={() => setFavOnly(true)}>
        {t('style.myFavorites')}
      </button>
    </div>
  );

  return (
    <div className="jz-stylegrid">
      {/* 深度分段（简易 / 详细）—— 默认简易下仍显示卡片预览 */}
      <div className="jz-seg jz-seg--full" role="radiogroup" aria-label={t('style.depth')}>
        <button type="button" role="radio" aria-checked={depth === 'easy'} className="jz-seg__item" onClick={() => getApp()?.actions.setDepth('easy')}>
          {t('style.easy')}
        </button>
        <button type="button" role="radio" aria-checked={depth === 'pro'} className="jz-seg__item" onClick={() => getApp()?.actions.setDepth('pro')}>
          {t('style.pro')}
        </button>
      </div>

      <PresetGrid
        title={t('preset.style')}
        items={shownStyles}
        value={style}
        onPick={pickStyle}
        onRandom={() => getApp()?.actions.rerollPart?.('style')}
        onLongPress={(k) => toggleFav('style', k)}
        favorites={styleFavSet}
        extraHeader={favToggle}
      />

      <PresetGrid
        title={t('preset.mood')}
        items={shownMoods}
        value={mood}
        onPick={pickMood}
        onRandom={() => getApp()?.actions.rerollPart?.('mood')}
        onLongPress={(k) => toggleFav('mood', k)}
        favorites={moodFavSet}
      />

      {/* 低频项下沉：入口带状态摘要（JVDS 第 5 条） */}
      <div className="jz-list">
        <button type="button" className="jz-list-item" onClick={() => onOpenSheet('color')}>
          <span className="jz-list-item__grow">{t('style.colorSummary', { v: paletteSummary(project, J) })}</span>
          <span aria-hidden="true" style={{ color: 'var(--faint)' }}>
            ›
          </span>
        </button>
        <button type="button" className="jz-list-item" onClick={() => onOpenSheet('font')}>
          <span className="jz-list-item__grow">{t('style.fontSummary', { v: fontSummary(project, J) })}</span>
          <span aria-hidden="true" style={{ color: 'var(--faint)' }}>
            ›
          </span>
        </button>
        <button type="button" className="jz-list-item" onClick={() => onOpenSheet('advanced')}>
          <span className="jz-list-item__grow">{t('style.advanced')}</span>
          <span aria-hidden="true" style={{ color: 'var(--faint)' }}>
            ›
          </span>
        </button>
      </div>
    </div>
  );
}

/** 配色入口状态摘要。 */
function paletteSummary(project: any, J: any): string {
  const c = project?.colors || {};
  if (!c.enabled && !c.accentOn) return '风格默认';
  const parts: string[] = [];
  if (c.enabled) parts.push('自定义');
  if (c.accentOn) parts.push('强调');
  void J;
  return parts.join('+') || '风格默认';
}

/** 字体入口状态摘要。 */
function fontSummary(project: any, J: any): string {
  const f = project?.fonts || {};
  const role = f.display ? J?.FONTS?.[f.display]?.label : null;
  return role || '风格默认';
}

export default StyleGrid;
