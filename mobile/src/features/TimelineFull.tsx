/**
 * src/features/TimelineFull.tsx —— 全屏时间轴（可选第二形态）
 * ---------------------------------------------------------------------------
 * 对标结论：全屏精修面板**降为可选第二形态**（横屏 / 长曲精修），
 * 默认精修走「常驻单行时间轴 + pinch 缩放」。
 *
 * 本形态：更大的时间轴画布（更易点中手柄）+ 行列表（分页 20 行）
 *   · 点行 → 打开行详情上下文抽屉（与常驻时间轴一致）
 *   · ▲▼ 微调该行起点 ±0.1s（长曲精修；真正的行重排请编辑歌词文本，那才是数据源）
 */

import { useMemo, useState } from 'react';
import { getApp } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';
import { TimelineCanvas } from './TimelineCanvas';

export interface TimelineFullProps {
  onClose: () => void;
  onSelectLine: (index: number) => void;
}

const PAGE = 20;

export function TimelineFull({ onClose, onSelectLine }: TimelineFullProps) {
  const { t } = useI18n();
  const lines = useEngineSelector((s) => s.plan?.lines ?? null);
  const [page, setPage] = useState(0);

  const list = useMemo<Array<{ index: number; text: string; start: number; interlude?: boolean }>>(() => {
    if (!lines) return [];
    return (lines as Array<{ index: number; text: string; start: number; interlude?: boolean }>).slice(page * PAGE, page * PAGE + PAGE);
  }, [lines, page]);

  const total = lines ? lines.length : 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  const nudge = (index: number, delta: number): void => {
    const app = getApp();
    const plan = app?.state.plan;
    if (!app || !plan) return;
    const ln = plan.lines[index];
    if (!ln) return;
    app.actions.setLineTime(index, Math.max(0, ln.start + delta));
  };

  return (
    <div className="jz-tlfull" role="dialog" aria-modal="true" aria-label={t('timeline.full')}>
      <div className="jz-tlfull__head">
        <strong>{t('timeline.full')}</strong>
        <button type="button" className="jz-icon-btn" aria-label={t('app.close')} onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="jz-tlfull__canvas">
        <TimelineCanvas height={180} onSelectLine={onSelectLine} />
      </div>

      <div className="jz-tlfull__listhead">
        <span>{t('lyrics.lineList')}</span>
        <span className="jz-badge">{t('lyrics.linesInfo', { n: total })}</span>
      </div>

      <div className="jz-tlfull__list">
        {list.map((ln) => (
          <div key={ln.index} className="jz-tlfull__row">
            <span className="jz-tlfull__no">{String(ln.index + 1).padStart(2, '0')}</span>
            <button type="button" className="jz-tlfull__txt" onClick={() => onSelectLine(ln.index)}>
              {ln.interlude ? t('timeline.whole') : ln.text}
            </button>
            <button type="button" title="开始时间提前 0.1 秒" className="jz-icon-btn jz-icon-btn--sm" aria-label={`第 ${ln.index + 1} 行提前 0.1 秒`} onClick={() => nudge(ln.index, -0.1)}>
              −
            </button>
            <button type="button" title="开始时间推后 0.1 秒" className="jz-icon-btn jz-icon-btn--sm" aria-label={`第 ${ln.index + 1} 行推后 0.1 秒`} onClick={() => nudge(ln.index, 0.1)}>
              ＋
            </button>
          </div>
        ))}
      </div>

      {pages > 1 ? (
        <div className="jz-tlfull__pager">
          <button type="button" className="jz-chip jz-chip--sm" disabled={page <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
            ‹
          </button>
          <span className="jz-badge">
            {page + 1} / {pages}
          </span>
          <button type="button" className="jz-chip jz-chip--sm" disabled={page >= pages - 1} onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}>
            ›
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default TimelineFull;
