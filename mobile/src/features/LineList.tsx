/**
 * src/features/LineList.tsx —— 行列表（分页 20 行）
 * ---------------------------------------------------------------------------
 * 「逐行编辑」的第二条路径（第一条是常驻时间轴 + 行详情抽屉）：
 *   - 点行文字 → seek 到该行起点
 *   - ✎ 就地改该行歌词（保留 LRC 前缀）
 *   - ◎ 从该行开始 TAP 打轴
 *   - 🎲 重抽该行 / 🔒 锁定该行 / ⊏⊐ 设为导出范围
 *   - 点行主体 → 打开行详情上下文抽屉（时间步进 / 布局 / 镜头 / 手法）
 */

import { useMemo, useRef, useState } from 'react';
import { askConfirm } from '../components/ConfirmDialog';
import { getApp } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

const PAGE = 20;
const LRC_PREFIX = /^\s*(?:\[\d+:\d+(?:[.:]\d+)?\])*/;

export interface LineListProps {
  onSelectLine: (index: number) => void;
  onStartTap: (index: number) => void;
}

export function LineList({ onSelectLine, onStartTap }: LineListProps) {
  const { t } = useI18n();
  const plan = useEngineSelector((s) => s.plan);
  const project = useEngineSelector((s) => s.project);
  const rangeLines = useEngineSelector((s) => {
    const r = s.project?.exportRange;
    const n = s.plan?.lines?.length ?? 0;
    if (!r || !n || !(r.from >= 0)) return null;
    return { from: r.from, to: r.to };
  }, (a, b) => (a?.from === b?.from && a?.to === b?.to) || (!a && !b));
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const lines = plan?.lines ?? [];
  const total = lines.length;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const pageLines = useMemo(() => lines.slice(page * PAGE, page * PAGE + PAGE), [lines, page]);
  const lineTimes = project?.timing?.lineTimes ?? {};
  /* 稳定行键：时间按 LRC 时间戳/行文本存（core/edit-ext.js），不再按行号 */
  const stableKeys: string[] = (plan as any)?.stableKeys ?? [];
  const isManualTime = (i: number): boolean => lineTimes[i] != null || (!!stableKeys[i] && lineTimes[stableKeys[i]] != null);

  const inRange = (i: number): boolean => !!rangeLines && i >= rangeLines.from && i <= rangeLines.to;

  const commitEdit = (src: number, text: string): void => {
    const app = getApp();
    setEditing(null);
    if (!app || src == null) return;
    const rows = String(app.state.project.lyrics || '').replace(/\r/g, '').split('\n');
    const row = rows[src] || '';
    const pre = (row.match(LRC_PREFIX) || [''])[0];
    const body = row.slice(pre.length).trim();
    const v = text.trim();
    if (!v || v === body) return;
    app.actions.setLyricRow?.(src, v);
  };

  /** 删除某一行歌词（破坏性操作 → 二次确认；先 pushEdit 保证可撤销）。
   *  ★ 用应用内确认框，不用 window.confirm（后者在 Android WebView 下不可靠）。 */
  const deleteLine = async (src: number): Promise<void> => {
    const app = getApp();
    if (!app || src == null) return;
    const rows = String(app.state.project.lyrics || '').replace(/\r/g, '').split('\n');
    const row = rows[src];
    if (row == null) return;
    const body = row.replace(LRC_PREFIX, '').trim();
    const go = await askConfirm({
      message: `要删除第 ${src + 1} 行${body ? `「${body}」` : ''}吗？（可用“撤销”恢复）`,
      okLabel: '删除',
      danger: true,
    });
    if (!go) return;
    const actions = app.actions as Record<string, (...args: any[]) => any>;
    if (typeof actions.deleteLyricRow === 'function') {
      actions.deleteLyricRow(src);
    } else {
      app.actions.pushEdit?.();
      rows.splice(src, 1);
      app.actions.setLyricText?.(rows.join('\n'));
    }
  };

  return (
    <div className="jz-lines">
      <ol className="jz-lines__ol">
        {pageLines.map((ln: any) => {
          const manual = isManualTime(ln.index);
          const label = ln.interlude ? `〔间奏${ln.secs ? ' ' + ln.secs + ' 秒' : ''}〕` : ln.text;
          return (
            <li key={ln.index} className={`jz-ln${ln.interlude ? ' is-inter' : ''}${inRange(ln.index) ? ' in-range' : ''}`}>
              <button type="button" className="jz-ln__no" onClick={() => getApp()?.actions.seek(ln.start + 0.001)} aria-label={t('lyrics.lineNo', { n: ln.index + 1 })}>
                {String(ln.index + 1).padStart(2, '0')}
              </button>
              <span className="jz-ln__time" style={manual ? { color: 'var(--cyan)' } : undefined} title={manual ? t('lyrics.lineTime') : t('common.auto')}>
                {ln.start.toFixed(2)}
              </span>
              {editing === ln.index && ln.src != null ? (
                <input
                  ref={inputRef}
                  className="jz-ln__edit"
                  defaultValue={label}
                  autoFocus
                  onBlur={(e) => commitEdit(ln.src, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitEdit(ln.src, (e.target as HTMLInputElement).value);
                    if (e.key === 'Escape') setEditing(null);
                  }}
                />
              ) : (
                <button type="button" className="jz-ln__txt" onClick={() => onSelectLine(ln.index)} title={label}>
                  {label}
                </button>
              )}
              <span className="jz-ln__tools">
                {ln.src != null ? (
                  <button type="button" className="jz-icon-btn jz-icon-btn--sm" aria-label={t('line.title', { n: ln.index + 1 })} onClick={() => setEditing(ln.index)}>
                    ✎
                  </button>
                ) : null}
                <button type="button" className="jz-icon-btn jz-icon-btn--sm" aria-label={t('tap.start')} onClick={() => onStartTap(ln.index)}>
                  ◎
                </button>
                <button
                  type="button"
                  className="jz-icon-btn jz-icon-btn--sm"
                  aria-pressed={inRange(ln.index)}
                  aria-label={t('export.range')}
                  onClick={(e) => getApp()?.actions.setExportRange?.(ln.index, (e as unknown as MouseEvent).shiftKey)}
                >
                  ⊏⊐
                </button>
                {!ln.interlude ? (
                  <button type="button" className="jz-icon-btn jz-icon-btn--sm" aria-label={t('line.dice')} onClick={() => getApp()?.actions.diceLine?.(ln.index)}>
                    🎲
                  </button>
                ) : null}
                {!ln.interlude ? (
                  <button
                    type="button"
                    className="jz-icon-btn jz-icon-btn--sm"
                    aria-pressed={!!(project?.overrides?.[ln.index] || {}).lock}
                    aria-label={t('line.lock')}
                    onClick={() => getApp()?.actions.toggleLineLock?.(ln.index)}
                  >
                    {(project?.overrides?.[ln.index] || {}).lock ? '🔒' : '🔓'}
                  </button>
                ) : null}
                {ln.src != null ? (
                  <button
                    type="button"
                    className="jz-icon-btn jz-icon-btn--sm jz-icon-btn--danger"
                    aria-label={t('line.delete')}
                    title={t('line.delete')}
                    onClick={() => void deleteLine(ln.src)}
                  >
                    🗑
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>

      {pages > 1 ? (
        <div className="jz-lines__pager">
          <button type="button" className="jz-chip jz-chip--sm" disabled={page <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
            ‹
          </button>
          <span className="jz-badge">
            {page + 1} / {pages} · {t('lyrics.linesInfo', { n: total })}
          </span>
          <button type="button" className="jz-chip jz-chip--sm" disabled={page >= pages - 1} onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}>
            ›
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default LineList;
