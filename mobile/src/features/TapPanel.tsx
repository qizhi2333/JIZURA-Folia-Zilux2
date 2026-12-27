/**
 * src/features/TapPanel.tsx —— TAP 打轴面板
 * ---------------------------------------------------------------------------
 * 对标结论（MOBILE-UI-BENCHMARK §3 问题 2）：
 *   - TAP 按钮高 ≥96px、宽满屏、**整屏可点**（按下即计时，减少拖拍）
 *   - 震动：每次 10–20ms 短震；撤销双短震（2×10ms，间隔 ~60ms）；禁止 >50ms
 *   - 节拍可视化：显示 BPM 与脉冲（与震动同步）
 *   - 救错三件套：撤销一次 / 倒回 5s / 回到上一行
 *   - 自动粗打轴（复用引擎节拍分析）+ 屏幕常亮
 *   - 速度（1× / 0.75× / 0.5×）与倒数，记忆在控制器
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getApp, getEngine, getHost } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';

/** 短震（10–20ms；禁止 >50ms）。 */
function buzz(ms: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms);
  } catch {
    /* 不支持：忽略 */
  }
}

export interface TapPanelProps {
  /** 结束打轴后回调（用于关闭宿主视图等） */
  onExit?: () => void;
}

export function TapPanel({ onExit }: TapPanelProps) {
  const { t } = useI18n();
  const tap = useEngineSelector((s) => s.tap);
  const plan = useEngineSelector((s) => s.plan);
  const audio = useEngineSelector((s) => s.audio);
  const [pulse, setPulse] = useState(0);
  const wake = useRef<{ release(): Promise<void> } | null>(null);
  const [rate, setRate] = useState(1);
  const [count, setCount] = useState(false);

  const bpm = audio?.bpm || plan?.bpm || 0;

  /* 打轴会话中保持屏幕常亮 */
  useEffect(() => {
    let cancelled = false;
    if (tap) {
      const host = getHost();
      if (host && typeof host.keepAwake === 'function') {
        void host.keepAwake().then((w) => {
          if (cancelled) void w?.release();
          else wake.current = w;
        });
      }
    }
    return () => {
      cancelled = true;
      if (wake.current) {
        void wake.current.release();
        wake.current = null;
      }
    };
  }, [!!tap]);

  const hit = useCallback(() => {
    const app = getApp();
    if (!app || !app.state.tap) return;
    buzz(12);
    setPulse((p) => p + 1);
    app.actions.tapHit?.();
  }, []);

  const undo = useCallback(() => {
    buzz([12, 60, 12]);
    getApp()?.actions.tapUndo?.();
  }, []);

  const back5 = useCallback(() => {
    const app = getApp();
    if (!app) return;
    app.actions.seek(Math.max(0, app.state.t - 5));
  }, []);

  const prevLine = useCallback(() => {
    const app = getApp();
    if (!app || !app.state.tap) return;
    const i = Math.max(0, (app.state.tap.i | 0) - 1);
    app.actions.tapStop?.();
    app.actions.tapStart?.(i);
  }, []);

  const stop = useCallback(() => {
    getApp()?.actions.tapStop?.();
    onExit?.();
  }, [onExit]);

  /** 自动粗打轴：按 BPM 节拍把各行均匀铺到拍点上（复用引擎节拍分析）。 */
  const autoRough = useCallback(() => {
    const app = getApp();
    const J = getEngine();
    if (!app || !J || !plan) return;
    const T = app.state.project.timing;
    const b = (audio?.bpm || T.bpm || 0) as number;
    if (!(b > 0)) {
      app.view.onToast('请先载入音乐或设置 BPM');
      return;
    }
    const beats: number[] = J.beatGrid(b, T.beatOffset || 0, plan.duration);
    const lines = plan.lines as Array<{ index: number }>;
    if (!beats.length || !lines.length) return;
    app.actions.pushEdit?.();
    if (!app.state.project.timing.lineTimes) app.state.project.timing.lineTimes = {};
    const M = beats.length;
    const N = lines.length;
    for (let i = 0; i < N; i++) {
      const bi = Math.min(M - 1, Math.round((i * (M - 1)) / Math.max(1, N - 1)));
      app.state.project.timing.lineTimes[lines[i].index] = +beats[bi].toFixed(3);
    }
    app.actions.replan();
    app.view.onToast(t('tap.autoDone'));
  }, [plan, audio, t]);

  /* ---------------- 未开始：起始页 ---------------- */
  if (!tap) {
    return (
      <div className="jz-tap jz-tap--start">
        <p className="jz-hint">{t('tap.hint')}</p>
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('tap.rate')}</span>
          </span>
          <div className="jz-seg" role="radiogroup" aria-label={t('tap.rate')}>
            {[1, 0.75, 0.5].map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={rate === r}
                className="jz-seg__item"
                onClick={() => {
                  setRate(r);
                  getApp()?.actions.setTapRate?.(r);
                }}
              >
                {r}×
              </button>
            ))}
          </div>
        </div>
        <div className="jz-row">
          <span className="jz-row__label">
            <span>{t('tap.countdown')}</span>
          </span>
          <div className="jz-seg" role="radiogroup" aria-label={t('tap.countdown')}>
            {(
              [
                [true, t('common.on')],
                [false, t('common.off')],
              ] as const
            ).map(([v, label]) => (
              <button
                key={String(v)}
                type="button"
                role="radio"
                aria-checked={count === v}
                className="jz-seg__item"
                onClick={() => {
                  setCount(v);
                  getApp()?.actions.setTapCount?.(v);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <button type="button" className="jz-btn-primary jz-tap__start" onClick={() => getApp()?.actions.tapStart?.(0)}>
          {t('tap.start')}
        </button>
        <button type="button" className="jz-chip" onClick={autoRough}>
          ⚡ {t('tap.auto')}
        </button>
      </div>
    );
  }

  /* ---------------- 打轴中：整屏可点 ---------------- */
  const lines = plan?.lines ?? [];
  const cur = lines[tap.i];
  const counting = !!tap.counting;
  const cd = (tap as { countdown?: number }).countdown;

  return (
    <div
      className="jz-tap jz-tap--live"
      onPointerDown={(e) => {
        // 整屏可点：除控件外的任意位置都算一次 TAP
        if ((e.target as HTMLElement).closest('.jz-tap__controls')) return;
        if (counting) return;
        hit();
      }}
    >
      <div className="jz-tap__head">
        <span className="jz-tap__line">{cur ? `${tap.i + 1}. ${cur.interlude ? '〔间奏〕' : cur.text}` : '—'}</span>
        <button
          type="button"
          className="jz-icon-btn jz-tap__controls"
          aria-label={t('tap.stop')}
          onClick={(e) => {
            e.stopPropagation();
            stop();
          }}
        >
          ✕
        </button>
      </div>

      <div className="jz-tap__meta">
        {bpm > 0 ? <span className="jz-badge">{t('tap.bpm', { n: Math.round(bpm) })}</span> : null}
        <span className="jz-badge">{t('tap.count', { n: (tap.done || []).length })}</span>
        <span className="jz-tap__pulse" key={pulse} aria-hidden="true" />
      </div>

      {cd != null ? <div className="jz-tap__countdown">{cd}</div> : null}

      <button type="button" className="jz-tap__btn" aria-label={t('tap.hit')} onPointerDown={(e) => { e.stopPropagation(); if (!counting) hit(); }}>
        {t('tap.hit')}
      </button>
      <p className="jz-tap__hint">{t('tap.hint')}</p>

      <div className="jz-tap__controls jz-tap__actions">
        <button type="button" className="jz-chip" disabled={!(tap.done || []).length} onClick={undo}>
          ↶ {t('tap.undo')}
        </button>
        <button type="button" className="jz-chip" onClick={back5}>
          ⤺ {t('tap.back5')}
        </button>
        <button type="button" className="jz-chip" disabled={tap.i <= 0} onClick={prevLine}>
          ⇤ {t('tap.prevLine')}
        </button>
        <button type="button" className="jz-chip" onClick={() => { getApp()?.actions.tapCut?.(); }}>
          ⇥ 下一镜头
        </button>
        <button type="button" className="jz-chip jz-chip--danger" onClick={stop}>
          {t('tap.stop')}
        </button>
      </div>
      <p className="jz-hint jz-tap__wake">{t('tap.keepAwake')}</p>
    </div>
  );
}

export default TapPanel;
