/**
 * src/features/QuickGrid.tsx —— 预览 tab 的「方案历史 + 当前方案 + 2×2 快捷重抽」
 * ---------------------------------------------------------------------------
 * - 方案历史 ◀ ▶（控制器 histPrev / histNext，快照 histIndex/histLen）
 * - 当前方案摘要（风格 × 氛围 + 配色 swatch）
 * - 2×2 快捷网格：只换 风格 / 氛围 / 配色 / 编排（rerollPart / randomPalette）
 */

import { getApp, getEngine } from '../engine/engineStore';
import { useActions, useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

export function QuickGrid() {
  const { t } = useI18n();
  const actions = useActions();
  const project = useEngineSelector((s) => s.project);
  const histIndex = useEngineSelector((s) => s.histIndex);
  const histLen = useEngineSelector((s) => s.histLen);

  const J = getEngine();
  const styleName = project && J?.STYLES?.[project.style] ? J.STYLES[project.style].name : '';
  const moodName = project?.mood && J?.MOODS?.[project.mood] ? J.MOODS[project.mood].name : t('common.custom');
  const colors = project?.colors || {};
  const scheme = project && J?.STYLES?.[project.style] ? J.STYLES[project.style].schemes[0] : null;
  const swatches: string[] = scheme
    ? [colors.enabled && colors.bg ? colors.bg : scheme.bg, colors.accentOn && colors.accent ? colors.accent : scheme.accent, scheme.ghostA, scheme.ghostB]
    : [];

  // Folia / Zilux2 独立模式下，底部快捷区展示对应引擎的随机重抽（而非不生效的原生换风格按钮）
  if (project?.mode === 'folia' || project?.mode === 'zilux2') {
    const isF = project.mode === 'folia';
    const modeLabel = isF
      ? ((J?.FOLIA?.MODES?.[project.foliaMode] || {}).name || project.foliaMode || 'Folia')
      : ((J?.ZILUX2?.MODES?.[project.zilux2Mode] || {}).name || project.zilux2Mode || 'Zilux2');
    const doRandom = (): void => {
      const a = getApp();
      if (isF) a?.actions.foliaRandom?.();
      else a?.actions.zilux2Random?.();
    };
    return (
      <div className="jz-quick" data-engine-mode={project.mode}>
        <div className="jz-quick__now">
          <span className="jz-quick__nowlabel">{isF ? 'Folia 动画' : 'Zilux2 歌词动画'}</span>
          <span className="jz-quick__nowval"><b>{modeLabel}</b></span>
        </div>
        <div className="jz-quick__grid">
          <button type="button" className="jz-quick__cell" onClick={doRandom}>
            {isF ? '✦ Folia 随机' : '🎨 Zilux2 随机'}
          </button>
          <button type="button" className="jz-quick__cell" onClick={() => getApp()?.actions.setRenderMode?.('native')}>
            切回原生动画
          </button>
        </div>
      </div>
    );
  }

  const canPrev = histIndex > 0;
  const canNext = histLen > 0 && histIndex < histLen - 1;

  const items: Array<{ key: string; label: string; onClick: () => void }> = [
    { key: 'style', label: t('preview.swapStyle'), onClick: () => actions?.rerollPart?.('style') },
    { key: 'mood', label: t('preview.swapMood'), onClick: () => actions?.rerollPart?.('mood') },
    { key: 'palette', label: t('preview.swapPalette'), onClick: () => actions?.randomPalette?.() },
    { key: 'cut', label: t('preview.swapCut'), onClick: () => actions?.rerollPart?.('cut') },
  ];

  return (
    <div className="jz-quick">
      <div className="jz-quick__hist">
        <button type="button" className="jz-chip" disabled={!canPrev} onClick={() => actions?.histPrev?.()}>
          ◀ {t('preview.history')}
        </button>
        <span className="jz-quick__pos">
          {histLen > 1 ? t('preview.historyPos', { i: histIndex + 1, n: histLen }) : ''}
        </span>
        <button type="button" className="jz-chip" disabled={!canNext} onClick={() => actions?.histNext?.()}>
          {t('preview.history')} ▶
        </button>
      </div>

      <div className="jz-quick__now">
        <span className="jz-quick__nowlabel">{t('preview.currentLook')}</span>
        <span className="jz-quick__nowval">
          <b>{styleName}</b> × {moodName}
        </span>
        <span className="jz-quick__swatch" aria-hidden="true">
          {swatches.map((c, i) => (
            <i key={i} style={{ background: c }} />
          ))}
        </span>
      </div>

      <div className="jz-quick__grid">
        {items.map((it) => (
          <button key={it.key} type="button" className="jz-quick__cell" onClick={it.onClick}>
            {it.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default QuickGrid;
