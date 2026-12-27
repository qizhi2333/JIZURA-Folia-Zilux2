/**
 * src/features/AspectChips.tsx —— 画幅速切 chips（预览区下方）
 * ---------------------------------------------------------------------------
 * 与 CapCut 主编辑底部工具栏一致：7 画幅即时切换，预览区即时变形。
 * 对与当前设备方向不匹配的**横画幅**（16:9 / 21:9 / 4:3）在竖屏下给「建议横屏观看」角标。
 * 画幅与分辨率解耦（分辨率在导出 tab 单独设置）。
 */

import { getApp } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

const ASPECTS = ['16:9', '9:16', '1:1', '4:5', '21:9', '4:3', '3:4'] as const;

function isPortrait(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia) return window.matchMedia('(orientation: portrait)').matches;
  return window.innerHeight >= window.innerWidth;
}

export function AspectChips() {
  const { t } = useI18n();
  const aspect = useEngineSelector((s) => s.project?.aspect ?? '16:9');
  const portrait = isPortrait();

  return (
    <div className="jz-aspect" role="radiogroup" aria-label={t('preview.aspectChips')}>
      {ASPECTS.map((a) => {
        const landscape = /^(16:9|21:9|4:3)$/.test(a);
        const suggest = portrait && landscape;
        return (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={aspect === a}
            className={`jz-aspect__chip${aspect === a ? ' is-on' : ''}`}
            onClick={() => getApp()?.actions.setAspect(a)}
          >
            <span>{a}</span>
            {suggest ? <span className="jz-aspect__flag">{t('preview.suggestLandscape')}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export default AspectChips;
