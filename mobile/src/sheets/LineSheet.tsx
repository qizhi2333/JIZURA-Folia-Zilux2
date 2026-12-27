/**
 * src/sheets/LineSheet.tsx —— 行详情上下文抽屉（对标 InShot/VN 的上下文工具条）
 * ---------------------------------------------------------------------------
 * 选中某行（时间轴手柄 / 行列表）后打开，只显示与**这一行**相关的参数：
 *   开始时间（步进 + 取当前播放位置）/ 布局 / 镜头数 / 每个镜头的开始时间与手法 /
 *   锁定 / 重抽 / 上一行·下一行 / 设为导出范围。
 */

import { useMemo } from 'react';
import { BottomSheet } from '../components/BottomSheet';
import { Segmented } from '../components/Segmented';
import { SliderRow } from '../components/SliderRow';
import { Stepper } from '../components/Stepper';
import { SwitchRow } from '../components/SwitchRow';
import { useSheet, type SheetViewProps } from '../components/SheetHost';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

/** 与 core/app.js 的 CHIP_GROUPS 一致。 */
const CHIP_GROUPS: Array<[string, string]> = [
  ['layout', 'group.layout'],
  ['enter', 'group.enter'],
  ['hold', 'group.hold'],
  ['exit', 'group.exit'],
  ['decor', 'group.decor'],
  ['treat', 'group.treat'],
  ['bg', 'group.bg'],
  ['cam', 'group.cam'],
  ['trans', 'group.trans'],
];

export interface LineSheetProps extends SheetViewProps {
  index: number;
}

export function LineSheet({ open, onClose, index }: LineSheetProps) {
  const { t } = useI18n();
  const sheet = useSheet();
  const plan = useEngineSelector((s) => s.plan);
  const project = useEngineSelector((s) => s.project);
  const J = getEngine();

  const line = plan?.lines?.[index];
  const ov = project?.overrides?.[index] || {};
  const manual = project?.timing?.lineTimes?.[index] != null;
  /* 单行显示时长：稳定键映射（timing.lineDurations），NaN = 恢复自动 */
  const parsed = J && project ? J.parseLyrics(project.lyrics) : null;
  const manualDur: number | null =
    parsed && J?.EDIT_EXT ? (J.EDIT_EXT.readMap(project?.timing?.lineDurations || {}, parsed, index) as number | null) : null;
  const autoDur = line ? Math.max(0, (line.visEnd ?? line.end ?? 0) - (line.start ?? 0)) : 0;
  const durValue = manualDur ?? autoDur;
  const durSupported = !!J?.EDIT_EXT && typeof getApp()?.actions.setLineDuration === 'function';

  const cuts = useMemo<Array<{ index: number; start: number; decor?: Array<{ id: string }> }>>(() => {
    if (!plan || !J) return [];
    return ((plan.cuts || []) as any[]).filter((c) => c.line === index && J.LAYOUTS[c.layout] && !J.LAYOUTS[c.layout].special);
  }, [plan, J, index]);

  if (!line) {
    return (
      <BottomSheet open={open} onClose={onClose} title={t('sheet.line')} snap="half">
        <p className="jz-hint">—</p>
      </BottomSheet>
    );
  }

  const total = plan.lines.length;

  const layoutOptions = [{ value: '', label: t('common.auto') }, ...((J?.LAYOUT_ORDER || []) as string[]).map((k) => ({ value: k, label: J.LAYOUTS[k].name }))];
  const cutOptions = [{ value: 0, label: t('common.auto') }, ...[1, 2, 3, 4, 5, 6].map((n) => ({ value: n, label: String(n) }))];

  const setTime = (v: number): void => getApp()?.actions.setLineTime?.(index, v);

  return (
    <BottomSheet open={open} onClose={onClose} title={t('line.title', { n: index + 1 })} snap="full">
      <p className="jz-hint">{line.interlude ? `〔间奏〕` : line.text}</p>

      {/* 开始时间 */}
      <div className="jz-row">
        <span className="jz-row__label">
          <span>{t('line.time')}</span>
          <small>{manual ? t('common.custom') : t('common.auto')}</small>
        </span>
        <Stepper value={line.start} min={0} max={plan.duration} step={0.01} precision={2} ariaLabel={t('line.time')} onChange={setTime} />
        <button type="button" className="jz-chip jz-chip--sm" onClick={() => setTime(Math.max(0, getApp()?.state.t ?? 0))}>
          {t('lyrics.takeCurrent')}
        </button>
      </div>

      {/* 显示时长（慢歌长句：把本行的显示终点拉长 / 缩短） */}
      {durSupported && !line.interlude ? (
        <>
          <SliderRow
            label={t('line.duration')}
            value={durValue}
            min={0.4}
            max={Math.max(durValue, plan.duration - line.start, 30)}
            step={0.05}
            format={(v) => `${v.toFixed(2)}s${manualDur == null ? ` · ${t('common.auto')}` : ''}`}
            onChange={(v) => getApp()?.actions.setLineDuration?.(index, v)}
          />
          {manualDur != null ? (
            <div className="jz-row">
              <span className="jz-row__label">
                <span>{t('common.custom')}</span>
                <small>{t('line.durationAuto', { v: autoDur.toFixed(2) + 's' })}</small>
              </span>
              <button type="button" className="jz-chip" onClick={() => getApp()?.actions.setLineDuration?.(index, NaN)}>
                {t('line.durationReset')}
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {/* 布局 */}
      <div className="jz-row">
        <span className="jz-row__label">
          <span>{t('line.layout')}</span>
        </span>
        <Segmented<string>
          value={ov.layout || ''}
          options={layoutOptions}
          onChange={(v) => getApp()?.actions.setLineLayout?.(index, v)}
          ariaLabel={t('line.layout')}
        />
      </div>

      {/* 镜头数 */}
      {!line.interlude ? (
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('line.cuts')}</span>
          </span>
          <Segmented<number>
            value={ov.cuts || 0}
            options={cutOptions}
            onChange={(v) => getApp()?.actions.setLineCuts?.(index, v)}
            ariaLabel={t('line.cuts')}
          />
        </div>
      ) : null}

      {/* 每个镜头：开始时间 + 手法 chips */}
      {cuts.map((c, k) => (
        <div key={c.index} className="jz-cutbox">
          <div className="jz-cutbox__head">
            <span className="jz-badge">#{String(c.index + 1).padStart(2, '0')}</span>
            {k > 0 ? (
              <label className="jz-cutbox__time">
                <span>{t('line.cutStart')}</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={c.start.toFixed(2)}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (isFinite(v)) getApp()?.actions.setCutTime?.(index, k, v);
                  }}
                />
              </label>
            ) : null}
            {/* 重抽此镜头（等价原 button.cut-roll → rerollCurrentCut，作用于播放头所在镜头） */}
            <button
              type="button"
              className="jz-icon-btn jz-icon-btn--sm"
              aria-label={t('line.rerollCut')}
              title={t('line.rerollCut')}
              onClick={() => {
                const a = getApp();
                if (!a) return;
                a.actions.seek?.(c.start + 0.02);
                a.actions.rerollCurrentCut?.();
              }}
            >
              🎲
            </button>
          </div>
          <div className="jz-chips">
            {CHIP_GROUPS.map(([g, labelKey]) => {
              const val = getApp()?.queries.cutGroupVal?.(c, g) || '';
              const name = g === 'decor' ? (c.decor?.[0] ? J.DECOR[c.decor[0].id]?.name ?? '' : t('common.none')) : getApp()?.queries.groupName?.(g, val) || t('common.none');
              return (
                <button key={g} type="button" className="jz-chip jz-chip--sm" onClick={() => sheet.open('cutPick', { line: index, k, group: g })}>
                  <b>{t(labelKey as never)}</b>
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      <SwitchRow label={t('line.lock')} checked={!!ov.lock} onChange={() => getApp()?.actions.toggleLineLock?.(index)} />

      <div className="jz-sheet-actions">
        <button type="button" className="jz-chip" disabled={index <= 0} onClick={() => sheet.open('line', { index: index - 1 })}>
          ⇤ {t('line.prev')}
        </button>
        <button type="button" className="jz-chip" onClick={() => getApp()?.actions.diceLine?.(index)}>
          🎲 {t('line.dice')}
        </button>
        <button type="button" className="jz-chip" disabled={index >= total - 1} onClick={() => sheet.open('line', { index: index + 1 })}>
          {t('line.next')} ⇥
        </button>
      </div>
    </BottomSheet>
  );
}

export default LineSheet;
