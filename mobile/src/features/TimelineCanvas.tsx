/**
 * src/features/TimelineCanvas.tsx —— 时间轴交互 + 绘制（Strip / Full 共用）
 * ---------------------------------------------------------------------------
 * 把「pinch 缩放 / 手柄拖动 / 单击选中 / 吸附开关 / 缩放按钮」集中在这里，
 * 由 `TimelineStrip`（底部常驻单行，64–72px）与 `TimelineFull`（可选第二形态）
 * 共用，避免两处重复实现（对标结论见 MOBILE-UI-BENCHMARK §3 问题 1）。
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { getApp, getEngine } from '../engine/engineStore';
import { useEngineSelector } from '../engine/useEngine';
import { useI18n } from '../i18n';
import { canvasColors } from '../theme/tokens';
import { clampZoom, drawTimeline, lineHandleAt, timeAtX, timelineView, zoomAt } from './timeline';

export interface TimelineCanvasProps {
  /** 选中某行 → 打开行详情上下文抽屉 */
  onSelectLine: (index: number) => void;
  /** 画布 CSS 高度（px）。默认 68（常驻单行）；全屏形态传更大值 */
  height?: number;
  /** 顶部工具条（缩放 / 适配 / 全屏 / 吸附）。默认 true */
  toolbar?: boolean;
  /** 点「全屏」按钮（缺省则不显示该按钮） */
  onOpenFull?: () => void;
  /** 附加类名 */
  className?: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * 时间轴绘制缓冲区宽度上限（px）。
 * 时间轴只是一条 68–180px 高的窄带，但平板横屏 clientWidth 可到 1200+ CSS px，
 * 再乘 dpr=2 就是 2400+ 缓冲区像素 —— 纯浪费，每帧都在填一条超宽缓冲。
 * 与 `engine/viewport.ts` 的 `applyCanvasFit(maxBufferWidth)` 同一思路收口。
 */
const MAX_BUFFER_WIDTH = 1280;

/** 内容指纹：两个独立统计量（累加和 / 异或）同时碰撞才算漏，实际不可能。 */
interface Fingerprint {
  s: number;
  x: number;
}

/**
 * plan 内容指纹。
 * 拖动行手柄走 `applyDrag` → `P.timing.lineTimes[i] = tt` + `actions.replan()`，
 * 这两个都是**原地改写**：`s.plan` 引用不变、`s.project` 引用不变、`s.t` 变化可能 < 1e-4、
 * `z/off` 不变 → 旧的脏判定全都不命中，表现为「手柄拖不动 / 时间轴不刷新」。
 * 因此必须直接比内容，而不是比引用。
 */
function planFingerprint(plan: any): Fingerprint {
  const lines: any[] = (plan && plan.lines) || [];
  const cuts = plan && plan.cuts ? plan.cuts.length : 0;
  const beats = plan && plan.beats ? plan.beats.length : 0;
  // 各字段用不同乘子编码，避免互相抵消（如 +1 行同时另一行 -1 秒）
  let s = lines.length * 104729 + cuts * 31 + beats * 7 + Math.round((plan?.duration ?? 0) * 1000) * 13;
  let x = s | 0;
  for (const ln of lines) {
    // start 取到毫秒（applyDrag 里 clamp 后 toFixed(3)，即 1ms 精度），index 用大质数拉开量级
    const v = Math.round((ln?.start ?? 0) * 1000) + (ln?.index ?? 0) * 1000003;
    s += v;
    x ^= v + 0x9e3779b9;
  }
  return { s: s | 0, x: x | 0 };
}

/**
 * `project.timing.lineTimes` 指纹。
 * `drawTimeline` 用它给手柄上色（`manual ? '#6fb7c8' : tokens.faint`），
 * 所以它是绘制输入；但它挂在 `s.project` 下面、原地改写，引用比较抓不到。
 */
function lineTimesFingerprint(project: any): Fingerprint {
  const LT = project && project.timing && project.timing.lineTimes;
  if (!LT || typeof LT !== 'object') return { s: -1, x: -1 };
  const keys = Object.keys(LT);
  let s = keys.length * 15485863;
  let x = s | 0;
  for (const k of keys) {
    const v = Math.round((LT[k] ?? 0) * 1000) + (Number(k) || 0) * 1000003;
    s += v;
    x ^= v + 0x85ebca6b;
  }
  return { s: s | 0, x: x | 0 };
}

export function TimelineCanvas({ onSelectLine, height = 68, toolbar = true, onOpenFull, className }: TimelineCanvasProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [z, setZ] = useState(1);
  const [off, setOff] = useState(0);
  const [noSnap, setNoSnap] = useState(false);
  const [hoverLine, setHoverLine] = useState(-1);
  const [dragLine, setDragLine] = useState(-1);

  const duration = useEngineSelector((s) => s.plan?.duration ?? 0);

  const zRef = useRef(z);
  zRef.current = z;
  const offRef = useRef(off);
  offRef.current = off;
  const noSnapRef = useRef(noSnap);
  noSnapRef.current = noSnap;
  const durationRef = useRef(duration);
  durationRef.current = duration;

  // 脏标记：静止时（未播放且无变化）跳过全量重绘
  const dirtyRef = useRef(true);
  // fp：上次绘制时 plan 的内容指纹；lt：上次绘制时 project.timing.lineTimes 的内容指纹。
  // 拖动行手柄会原地改写这两处而**不换引用**，只比 `s.plan !== ld.plan` 抓不到（见 planFingerprint 注释）。
  const lastDrawnRef = useRef({ t: -1, z: -1, off: -1, w: -1, h: -1, hover: -1, drag: -1, fp: null as Fingerprint | null, lt: null as Fingerprint | null, plan: null as unknown, project: null as unknown, loop: null as unknown, audio: null as unknown });

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; z: number; off: number; anchor: number } | null>(null);
  const drag = useRef<{ line: number; moved: number; startX: number } | null>(null);
  const scrubbing = useRef(false);

  /* 静态层缓存：波形 / 镜头块 / 行手柄这些只在换歌、改时间、换布局时变化。
     播放中每帧只需要重画播放头 —— 原来每帧全量重绘（含 w/2 次波形 fillRect）
     是手机时间轴卡顿的主因。 */
  const staticRef = useRef<{ canvas: HTMLCanvasElement | null; key: string }>({ canvas: null, key: '' });

  // 依赖变化 → 立刻写脏，确保下一帧必重绘（须注册在绘制循环之前）
  useEffect(() => {
    dirtyRef.current = true;
  }, [z, off, hoverLine, dragLine]);

  /* ---- 绘制循环 ---- */
  useEffect(() => {
    let raf = 0;
    const loop = (): void => {
      raf = requestAnimationFrame(loop);
      const app = getApp();
      const canvas = canvasRef.current;
      if (!app || !canvas) return;
      const s = app.state;
      if (s.exporting || !s.plan) return;

      // 脏判定：静止时（未播放）无变化则直接跳过绘制；播放中一定重绘
      const ld = lastDrawnRef.current;
      // 内容指纹：拖动行手柄原地改 plan.lines[i].start + project.timing.lineTimes[i]，
      // s.plan / s.project 引用都不变，s.t 变化可能 < 1e-4，z/off 也不变 ——
      // 必须直接比内容，否则会漏画（用户反馈的「平板显示不更新」）。
      const fp = planFingerprint(s.plan);
      const lt = lineTimesFingerprint(s.project);
      const need =
        s.playing ||
        dirtyRef.current ||
        Math.abs(s.t - ld.t) >= 1e-4 ||
        zRef.current !== ld.z ||
        offRef.current !== ld.off ||
        hoverLine !== ld.hover ||
        dragLine !== ld.drag ||
        canvas.width !== ld.w ||
        canvas.height !== ld.h ||
        ld.fp === null || ld.fp.s !== fp.s || ld.fp.x !== fp.x ||
        ld.lt === null || ld.lt.s !== lt.s || ld.lt.x !== lt.x ||
        s.plan !== ld.plan ||
        s.project !== ld.project ||
        s.loop !== ld.loop ||
        s.audio !== ld.audio;
      // 脏标志只在绘制成功后清除（见本函数末尾），未画成则下一帧继续重试
      if (!need) return;

      /* 播放中只有时间在变：用静态层 + 只画播放头 */
      const stillKey = s.playing && !dirtyRef.current &&
        ld.fp !== null && (ld.fp.s === fp.s && ld.fp.x === fp.x) &&
        ld.lt !== null && (ld.lt.s === lt.s && ld.lt.x === lt.x) &&
        s.plan === ld.plan && s.project === ld.project && s.audio === ld.audio && s.loop === ld.loop &&
        zRef.current === ld.z && offRef.current === ld.off &&
        hoverLine === ld.hover && dragLine === ld.drag &&
        canvas.width === ld.w && canvas.height === ld.h;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(10, canvas.clientWidth);
      const cssH = Math.max(10, canvas.clientHeight);
      // 宽度收口：平板横屏 clientWidth 可到 1200+ CSS px，×dpr=2 → 2400+ 缓冲区像素，
      // 而时间轴只是一条窄带，多出来的横向像素纯属浪费（每帧都在填）。同 viewport.ts 的 maxBufferWidth。
      const w = Math.max(1, Math.min(Math.round(cssW * dpr), MAX_BUFFER_WIDTH));
      const h = Math.max(1, Math.round(cssH * dpr));
      // 缓冲区宽度被截断后不再是 cssW*dpr。drawTimeline 把 width 当 CSS 宽做横向映射、
      // 又用 dpr 把 CSS 尺寸换算成缓冲区像素，所以必须传「等效 dpr」= bufferW / cssW 才自洽。
      const effDpr = w / cssW;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const J = getEngine();
      const q = app.queries;

      if (stillKey) {
        const range = q.exportRange ? q.exportRange() : null;
        const loop = q.activeLoopRange ? q.activeLoopRange() : null;
        const key = `${canvas.width}x${canvas.height}|${zRef.current}|${offRef.current}|${hoverLine}|${dragLine}|${fp.s}|${fp.x}|${lt.s}|${lt.x}|${s.loop}|${range ? range.t0 + ',' + range.t1 : ''}|${loop ? loop.start + ',' + loop.end : ''}`;
        if (staticRef.current.key !== key || !staticRef.current.canvas) {
          const offscreen = staticRef.current.canvas ?? document.createElement('canvas');
          if (offscreen.width !== canvas.width || offscreen.height !== canvas.height) {
            offscreen.width = canvas.width;
            offscreen.height = canvas.height;
          }
          const octx = offscreen.getContext('2d');
          if (octx) {
            drawTimeline({
              ctx: octx,
              width: w,
              height: h,
              dpr: effDpr,
              plan: s.plan,
              project: s.project,
              t: -1,                       // 静态层不画播放头
              z: zRef.current,
              off: offRef.current,
              audio: s.audio,
              exportRange: range,
              loopRange: loop,
              hoverLine,
              dragLine,
              layoutOrder: (J && J.LAYOUT_ORDER) || [],
            });
          }
          staticRef.current = { canvas: offscreen, key };
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const staticCanvas = staticRef.current.canvas;
        if (staticCanvas) ctx.drawImage(staticCanvas, 0, 0);
        /* 只画播放头：位置与 drawTimeline 同构 */
        const view = timelineView(durationRef.current, zRef.current, offRef.current);
        const px = (s.t - view.off) / view.vd * w;
        ctx.fillStyle = canvasColors().accent;
        ctx.fillRect(Math.round(px) - effDpr, 0, 2 * effDpr, h);
        lastDrawnRef.current = { t: s.t, z: zRef.current, off: offRef.current, w: canvas.width, h: canvas.height, hover: hoverLine, drag: dragLine, fp, lt, plan: s.plan, project: s.project, loop: s.loop, audio: s.audio };
        return;
      }

      drawTimeline({
        ctx,
        width: w,
        height: h,
        dpr: effDpr,
        plan: s.plan,
        project: s.project,
        t: s.t,
        z: zRef.current,
        off: offRef.current,
        audio: s.audio,
        exportRange: q.exportRange ? q.exportRange() : null,
        loopRange: q.activeLoopRange ? q.activeLoopRange() : null,
        hoverLine,
        dragLine,
        layoutOrder: (J && J.LAYOUT_ORDER) || [],
      });

      // 已成功绘制 → 记录基线并清脏
      dirtyRef.current = false;
      lastDrawnRef.current = { t: s.t, z: zRef.current, off: offRef.current, w: canvas.width, h: canvas.height, hover: hoverLine, drag: dragLine, fp, lt, plan: s.plan, project: s.project, loop: s.loop, audio: s.audio };
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [hoverLine, dragLine]);

  const metrics = useCallback(() => {
    const canvas = canvasRef.current;
    const cssW = canvas ? Math.max(10, canvas.clientWidth) : 100;
    const cssH = canvas ? Math.max(10, canvas.clientHeight) : height;
    const view = timelineView(durationRef.current, zRef.current, offRef.current);
    return { cssW, cssH, view };
  }, [height]);

  const localPos = (e: ReactPointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const applyDrag = useCallback((line: number, tTime: number): void => {
    const app = getApp();
    if (!app) return;
    const P = app.state.project;
    const plan = app.state.plan;
    if (!P || !plan) return;
    const L = plan.lines as Array<{ start: number; index: number }>;
    let tt = tTime;
    if (!noSnapRef.current && plan.beats && plan.beats.length) {
      let bt: number | null = null;
      let bd = 0.12;
      for (const b of plan.beats) {
        const d = Math.abs(b - tt);
        if (d < bd) {
          bd = d;
          bt = b;
        }
        if (b > tt + 0.2) break;
      }
      if (bt != null) tt = bt;
    }
    const lo = line > 0 ? L[line - 1].start + 0.2 : 0;
    const hi = line < L.length - 1 ? L[line + 1].start - 0.2 : plan.duration - 0.2;
    tt = +clamp(tt, lo, Math.max(lo, hi)).toFixed(3);
    if (!P.timing.lineTimes) P.timing.lineTimes = {};
    /* 稳定行键（core/edit-ext.js）：时间按 LRC 时间戳/行文本存，插入新行后旧行时间自动跟随 */
    const EX = (getEngine() as any)?.EDIT_EXT;
    const J = getEngine() as any;
    const parsed = EX && J?.parseLyrics ? J.parseLyrics(P.lyrics) : null;
    if (EX && parsed) {
      for (const ln of L) {
        if (EX.readMap(P.timing.lineTimes, parsed, ln.index) == null) EX.writeMap(P.timing.lineTimes, parsed, ln.index, +ln.start.toFixed(3));
      }
      EX.writeMap(P.timing.lineTimes, parsed, line, tt);
    } else {
      for (const ln of L) {
        if (P.timing.lineTimes[ln.index] == null) P.timing.lineTimes[ln.index] = +ln.start.toFixed(3);
      }
      P.timing.lineTimes[line] = tt;
    }
    app.actions.replan();
    app.actions.seek(tt + 0.001);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* 忽略 */
    }
    const pos = localPos(e);
    pointers.current.set(e.pointerId, pos);
    const { cssW, view } = metrics();

    if (pointers.current.size >= 2) {
      const pts = Array.from(pointers.current.values());
      const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      pinch.current = { dist, z: zRef.current, off: offRef.current, anchor: timeAtX(midX, cssW, view.vd, view.off) };
      drag.current = null;
      scrubbing.current = false;
      return;
    }

    const app = getApp();
    if (app && (app.state.tap || app.state.exporting)) return;
    const hit = lineHandleAt(pos.x, pos.y, cssW, canvas.clientHeight, app?.state.plan ?? null, view.vd, view.off);
    if (hit >= 0) {
      app?.actions.pause();
      drag.current = { line: hit, moved: 0, startX: pos.x };
      setDragLine(hit);
    } else {
      scrubbing.current = true;
      app?.actions.seek(timeAtX(pos.x, cssW, view.vd, view.off));
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const pos = localPos(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, pos);
    const { cssW, view } = metrics();

    if (pointers.current.size >= 2 && pinch.current) {
      const pts = Array.from(pointers.current.values());
      const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const next = zoomAt(durationRef.current, pinch.current.z, pinch.current.off, dist / pinch.current.dist, pinch.current.anchor);
      setZ(clampZoom(next.z));
      setOff(next.off);
      return;
    }
    if (drag.current) {
      drag.current.moved += Math.abs(pos.x - drag.current.startX);
      drag.current.startX = pos.x;
      applyDrag(drag.current.line, timeAtX(pos.x, cssW, view.vd, view.off));
      return;
    }
    if (scrubbing.current) {
      getApp()?.actions.seek(timeAtX(pos.x, cssW, view.vd, view.off));
      return;
    }
    const app = getApp();
    const hv = lineHandleAt(pos.x, pos.y, cssW, canvasRef.current?.clientHeight ?? height, app?.state.plan ?? null, view.vd, view.off);
    if (hv !== hoverLine) setHoverLine(hv);
  };

  const endPointer = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (drag.current) {
      const wasDrag = drag.current.moved >= 4;
      const line = drag.current.line;
      drag.current = null;
      setDragLine(-1);
      if (wasDrag) getApp()?.actions.flushSave?.();
      else onSelectLine(line);
    }
    scrubbing.current = false;
  };

  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>): void => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    const { view } = metrics();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dx = (e.shiftKey ? e.deltaY : e.deltaX) / canvas.clientWidth;
      setOff((o) => timelineView(durationRef.current, zRef.current, o + dx * view.vd).off);
    } else {
      const anchor = timeAtX(e.clientX - r.left, canvas.clientWidth, view.vd, view.off);
      const next = zoomAt(durationRef.current, zRef.current, offRef.current, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), anchor);
      setZ(clampZoom(next.z));
      setOff(next.off);
    }
  };

  const zoomBtn = (factor: number): void => {
    const anchor = getApp()?.state.t ?? 0;
    const next = zoomAt(durationRef.current, zRef.current, offRef.current, factor, anchor);
    setZ(clampZoom(next.z));
    setOff(next.off);
  };

  return (
    <div className={`jz-tl${className ? ` ${className}` : ''}`}>
      {toolbar ? (
        <div className="jz-tl__bar">
          <span className="jz-tl__title">{t('timeline.title')}</span>
          <span className="jz-tl__hint">{t('timeline.hint')}</span>
          <button type="button" className="jz-icon-btn jz-icon-btn--sm" aria-label={t('timeline.zoomOut')} onClick={() => zoomBtn(1 / 1.6)}>
            −
          </button>
          <button type="button" className="jz-icon-btn jz-icon-btn--sm" aria-label={t('timeline.zoomIn')} onClick={() => zoomBtn(1.6)}>
            ＋
          </button>
          <button
            type="button"
            className="jz-chip jz-chip--sm"
            aria-label={t('timeline.whole')}
            onClick={() => {
              setZ(1);
              setOff(0);
            }}
          >
            {t('timeline.zoomLevel', { z: z.toFixed(2) })}
          </button>
          {onOpenFull ? (
            <button type="button" className="jz-icon-btn jz-icon-btn--sm" aria-label={t('timeline.full')} onClick={onOpenFull}>
              ⛶
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="jz-tl__canvas-wrap" style={{ height }}>
        <canvas
          ref={canvasRef}
          className="jz-tl__canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onPointerLeave={() => setHoverLine(-1)}
          onWheel={onWheel}
        />
      </div>

      <div className="jz-tl__bar jz-tl__bar--foot">
        <span className="jz-tl__hint">{t('timeline.snap')}</span>
        <button
          type="button"
          role="switch"
          aria-checked={noSnap}
          aria-label={t('timeline.noSnap')}
          className="jz-chip jz-chip--sm"
          onClick={() => setNoSnap((v) => !v)}
        >
          {noSnap ? t('timeline.noSnap') : t('timeline.snap')}
        </button>
      </div>
    </div>
  );
}

export default TimelineCanvas;

