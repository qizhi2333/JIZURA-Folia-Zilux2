/**
 * src/features/PreviewCanvas.tsx —— 预览画布（吸顶）+ 全屏层 + 画幅适配
 * ---------------------------------------------------------------------------
 * 职责：
 *   1. 用 J.Renderer.frame 逐帧绘制预览（时钟由本组件提供，时间推进交给控制器 advance）
 *   2. 按画幅等比 contain 适配（横画幅宽度撑满；竖画幅由容器限高收口）
 *   3. 全屏观看（系统全屏优先，失败回退伪全屏）+ 自动/锁定旋转
 *   4. 「留出中央」虚线（仅预览，导出不含）+ 「建议横屏观看」角标
 *
 * ★ 渲染循环直接读 getApp().state（每帧不进 React），避免 60fps 触发重渲染。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { emitEvent, getApp } from '../engine/engineStore';
import { audioPlayer } from '../engine/audioPlayer';
import { capPlugin } from '../export/capability';
import { useCanvasViewport, useFullscreen } from '../engine/viewport';
import { useEngineEvent, useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';
import { FoliaOrigFrame } from './FoliaOrigFrame';

export interface PreviewCanvasProps {
  /** 当前画幅（如 '16:9'） */
  aspect: string;
  /** 是否绘制「留出中央」虚线（默认 true） */
  centerGuide?: boolean;
  /**
   * 本组件当前是否可见（「预览」tab 是否在前台）。
   * 不可见时容器尺寸为 0，适配逻辑会跳过测量以免把画布写坏 —— 见 viewport.ts 的说明。
   */
  active?: boolean;
}

/** 是否竖屏设备方向。 */
function isPortraitOrientation(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia) return window.matchMedia('(orientation: portrait)').matches;
  return window.innerHeight >= window.innerWidth;
}

/** 预览专有：中央留白虚线（导出不含）。 */
function drawCenterGuide(ctx: CanvasRenderingContext2D, k: number, plan: any): void {
  const z = plan.zones;
  if (!z || !z[0]) return;
  const r =
    z[0].side === 'left'
      ? [z[0].w, 0, plan.W - z[0].w - z[1].w, plan.H]
      : [0, z[0].h, plan.W, plan.H - z[0].h - z[1].h];
  ctx.save();
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.setLineDash([14, 10]);
  ctx.lineWidth = (2 / k) * 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.strokeRect(r[0] + 4, r[1] + 4, r[2] - 8, r[3] - 8);
  ctx.setLineDash([]);
  ctx.restore();
}

export function PreviewCanvas({ aspect, centerGuide = true, active = true }: PreviewCanvasProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const slowRef = useRef(false);
  const t0Ref = useRef(0);
  const [portrait, setPortrait] = useState<boolean>(() => isPortraitOrientation());
  const [rot, setRot] = useState<'auto' | 'landscape' | 'portrait'>('auto');
  const fs = useFullscreen(stageRef);

  /* 画幅 contain 适配（容器尺寸/画幅变化自动重排；不可见时跳过测量） */
  useCanvasViewport(
    containerRef,
    canvasRef,
    aspect,
    {
      insetX: 8,
      // 等价桌面端 `Math.min(S.plan.W, cssW*dpr)`：缓冲区不必超过成片所需像素
      maxBufferWidth: () => {
        const st = getApp()?.state as { plan?: { W?: number } } | undefined;
        return st?.plan?.W ?? 0;
      },
      // ★ 适配会改 canvas.width/height，这会**清空画布并重置变换**；
      //   必须请求重绘，否则切回预览后画布是空白的（表现为「预览窗口消失」）。
      onFit: () => {
        const app = getApp();
        if (app) app.state.need = true;
      },
    },
    active,
  );

  /* ★ Folia 模式：预览画面由原版 Folia 同源 iframe 渲染（FoliaOrigFrame），
     原生 canvas 继续在流内撑出画幅宽高（iframe 绝对定位盖在它上面并跟随它的 CSS 盒子）。
     切回原生时 iframe 卸载，canvas 恢复可见。 */
  const isFolia = useEngineSelector((s) => s.project?.mode === 'folia');

  /* 设备方向变化 → 更新「建议横屏」角标 */
  useEffect(() => {
    const on = (): void => setPortrait(isPortraitOrientation());
    window.addEventListener('orientationchange', on);
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('orientationchange', on);
      window.removeEventListener('resize', on);
    };
  }, []);

  /* ★ 播放/暂停状态订阅：据此**真正驱动音频播放器**。
     ---------------------------------------------------------------------------
     历史缺陷（Bug 1）：这段逻辑原是一个只在挂载时调用一次的局部函数 onPlaying()，
     之后即死代码 —— 「播放↔暂停」状态切换从未接线，于是：
       · 点播放不会启动音频（只有拖动进度条 / 换曲的 seek·audio 事件才会启动）；
       · 点暂停永远不会 audioPlayer.stop()。
     用户现象：「开始播放后哪怕暂停音乐也不会停止」。
     改为订阅 playing 快照：播放→启动音频，暂停→停止音频。
     ★ 依赖数组**只放 playing**：避免每次重渲染都重启音频（否则会听到断续 / 重头播）。
     与下方 seek / audio 两个事件处理不冲突：那两者处理「播放中跳转 / 换曲」，
     本 effect 只处理「播放↔暂停」这一状态切换。 */
  const playing = useEngineSelector((s) => s.playing);
  useEffect(() => {
    const app = getApp();
    if (!app) return;
    const s = app.state;
    const rate = s.tap && s.tap.rate > 0 ? s.tap.rate : 1;
    if (playing) {
      if (s.audio && s.audio.buffer) audioPlayer.play(s.audio.buffer, s.t, rate);
      else t0Ref.current = performance.now() - (s.t * 1000) / rate;   // 无音频时用墙钟
    } else {
      audioPlayer.stop();   // ★ 暂停必须停
    }
  }, [playing]);

  /* 卸载时停音频 */
  useEffect(() => () => audioPlayer.stop(), []);

  /* 不连续跳转（seek）→ 重定位音频 */
  useEngineEvent('seek', ({ t: tt }) => {
    const app = getApp();
    if (!app) return;
    const s = app.state;
    const rate = s.tap && s.tap.rate > 0 ? s.tap.rate : 1;
    if (s.playing) {
      if (s.audio && s.audio.buffer) audioPlayer.play(s.audio.buffer, tt, rate);
      else t0Ref.current = performance.now() - (tt * 1000) / rate;
    }
  });

  /* 音频换曲 → 若在播放则重定位 */
  useEngineEvent('audio', () => {
    const app = getApp();
    if (!app) return;
    const s = app.state;
    if (s.playing && s.audio && s.audio.buffer) audioPlayer.play(s.audio.buffer, s.t, s.tap?.rate > 0 ? s.tap.rate : 1);
  });

  /* 渲染循环 */
  useEffect(() => {
    let raf = 0;
    const loop = (now: number): void => {
      raf = requestAnimationFrame(loop);
      const app = getApp();
      const canvas = canvasRef.current;
      if (!app || !canvas) return;
      const s = app.state;
      if (s.exporting) return;
      if (s.playing) {
        const rate = s.tap && s.tap.rate > 0 ? s.tap.rate : 1;
        const tt = Math.max(0, s.audio ? audioPlayer.time() : ((now - t0Ref.current) / 1000) * rate);
        app.actions.advance(tt);
      }
      if (s.need && s.plan) {
        s.need = false;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const begin = performance.now();
        // 控制器 init 时已创建 state.renderer；此处只做防御性兜底
        const renderer = s.renderer as { frame: (ctx: CanvasRenderingContext2D, plan: unknown, t: number, opts: unknown) => void } | null;
        if (!renderer) return;
        try {
          renderer.frame(ctx, s.plan, s.t, {
            scale: canvas.width / s.plan.W,
            fast: s.playing && slowRef.current,
          });
          if (s.plan.centerFree && centerGuide) drawCenterGuide(ctx, canvas.width / s.plan.W, s.plan);
        } catch (err) {
          // eslint-disable-next-line no-console
          console.error('[preview] 绘制失败', err);
        }
        const dt = performance.now() - begin;
        slowRef.current = s.playing ? (dt > 30 ? true : dt < 14 ? false : slowRef.current) : false;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [centerGuide]);

  /* 旋转控制：优先 Capacitor 原生方向锁（Android），其次 PWA 回退；两者皆失败**不再静默**
     ---------------------------------------------------------------------------
     历史缺陷（Bug 2）：原先只用 screen.orientation.lock()（PWA 专用 API，要求文档处于
     全屏且浏览器支持），**在 Android WebView 里不可用**；而 catch 把失败静默吞掉，
     用户点「横 / 竖」毫无反应（以为按钮坏了）。现象：「全屏预览后无法翻转横竖屏」。
     修法：改用 @capacitor/screen-orientation（原生），保留 Web 回退；
     两条路都失败时用 toast 明确告知用户手动旋转设备。 */
  const applyRotate = useCallback(
    async (mode: 'auto' | 'landscape' | 'portrait'): Promise<void> => {
      setRot(mode);
      const so = (screen as unknown as { orientation?: { lock?: (o: string) => Promise<void>; unlock?: () => void } })
        .orientation;
      let ok = false;

      // ① 原生路径：Capacitor 插件（Android 上的 @capacitor/screen-orientation）
      const native = capPlugin('ScreenOrientation') as {
        lock?: (o: { orientation: string }) => Promise<void>;
        unlock?: () => Promise<void>;
      } | null;
      if (native) {
        try {
          if (mode === 'auto') {
            if (typeof native.unlock === 'function') {
              await native.unlock();
              ok = true;
            }
          } else if (typeof native.lock === 'function') {
            await native.lock({ orientation: mode });
            ok = true;
          }
        } catch {
          ok = false;
        }
      }

      // ② Web 回退：PWA 专用 API（桌面 Chrome 全屏下可能可用；Android WebView 不可用）
      if (!ok) {
        try {
          if (mode === 'auto') {
            if (typeof so?.unlock === 'function') {
              so.unlock();
              ok = true;
            }
          } else if (typeof so?.lock === 'function') {
            await so.lock(mode);
            ok = true;
          }
        } catch {
          ok = false;
        }
      }

      // ③ 两条路都失败：**不再静默**（否则用户会以为按钮坏了）
      if (!ok) emitEvent('toast', { msg: t('preview.rotateUnsupported') });
    },
    [t],
  );

  /* 退出全屏时恢复自动旋转 */
  useEffect(() => {
    if (!fs.active && rot !== 'auto') void applyRotate('auto');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fs.active]);

  const suggestLandscape = !portrait && /^(16:9|21:9|4:3)$/.test(aspect) ? false : portrait && /^(16:9|21:9|4:3)$/.test(aspect);

  return (
    <div ref={stageRef} className={`jz-preview${fs.active ? ' is-fs' : ''}`}>
      <div className="jz-preview__topbar">
        {suggestLandscape ? <span className="jz-preview__badge">{t('preview.suggestLandscape')}</span> : <span />}
        <button
          type="button"
          className="jz-icon-btn"
          aria-label={fs.active ? t('preview.exitFullscreen') : t('preview.fullscreen')}
          aria-pressed={fs.active}
          onClick={() => void fs.toggle()}
        >
          {fs.active ? '⤡' : '⛶'}
        </button>
      </div>

      <div ref={containerRef} className="jz-preview__stage">
        <canvas
          ref={canvasRef}
          className="jz-preview__canvas"
          aria-label={t('tab.preview')}
          style={isFolia ? { visibility: 'hidden' } : undefined}
        />
        {/* 常驻挂载（不随 tab 隐藏卸载）：切走再切回不重载原版应用，状态不断 */}
        {isFolia ? <FoliaOrigFrame anchorRef={canvasRef} containerRef={containerRef} active={active} /> : null}
      </div>

      {fs.active ? (
        <div className="jz-preview__fsbar">
          <div className="jz-seg" role="radiogroup" aria-label={t('preview.rotateAuto')}>
            {(
              [
                ['auto', t('preview.rotateAuto')],
                ['landscape', '横'],
                ['portrait', '竖'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={rot === k}
                className="jz-seg__item"
                onClick={() => void applyRotate(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="jz-btn-primary" onClick={() => void fs.exit()}>
            {t('preview.exitFullscreen')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default PreviewCanvas;
