/**
 * src/features/FoliaOrigFrame.tsx —— Folia 模式预览：原版 Folia 同源 iframe
 * ---------------------------------------------------------------------------
 * 与桌面端 desktop/folia-orig-renderer.js 同一套做法，差别只在传输层：
 *   桌面：主进程 127.0.0.1 托管 core/folia-orig + /obs/events（SSE）
 *   手机：同源 iframe 加载 /folia-orig/index.html?obs=1；public/folia-orig-shim/obs-shim.js
 *         定义 EventSource 替身，父页面每 100ms 用 postMessage 推 config / clock / audio
 *
 * 本组件只负责：
 *   1. 把 iframe 精确铺在同一画幅盒子里（画布仍在流内负责撑出宽高，iframe 绝对定位盖上去）
 *   2. 监听 iframe 的 hello / load → 立刻补发最近一次状态（避免先发后连的黑屏）
 *   3. 10Hz 定时：读 getApp().state（不进 React 状态），有变化才推 config
 *
 * 歌词 / 主题 / 能量怎么来的见 foliaOrigBridge.ts（纯函数，可单测）。
 */

import { useEffect, useRef, type RefObject } from 'react';
import { getApp, getEngine } from '../engine/engineStore';
import {
  buildAudio,
  buildClock,
  buildConfig,
  clockSignature,
  configSignature,
  jizuraTheme,
  linesFromPlan,
  linesFromRawLyrics,
  type AudioBufLike,
} from './foliaOrigBridge';
import { applyOrigSettings, origSettingsSignature, subscribeOrigSettings } from './foliaOrigSettings';

/** iframe 内原版页面的地址（obs=1 → 原版 bootstrap 挂 ObsBrowserSourceApp） */
export const FOLIA_ORIG_FRAME_URL = '/folia-orig/index.html?obs=1';

export interface FoliaOrigFrameProps {
  /** 原生预览画布：它在流内被 useCanvasViewport 按画幅适配，iframe 以它为盒子 */
  anchorRef: RefObject<HTMLCanvasElement | null>;
  /** 画布外层（position:relative 的定位参照） */
  containerRef: RefObject<HTMLDivElement | null>;
  /** 预览 tab 是否在前台（不在前台时不做尺寸同步，但仍保持推流让状态不过期） */
  active?: boolean;
}

export function FoliaOrigFrame({ anchorRef, containerRef, active = true }: FoliaOrigFrameProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);

  useEffect(() => {
    const frame = frameRef.current;
    const anchor = anchorRef.current;
    const box = containerRef.current;

    /* ---------- 1. 尺寸同步：iframe 永远贴住画布的 CSS 盒子 ---------- */
    const syncRect = (): void => {
      const f = frameRef.current;
      const a = anchorRef.current;
      if (!f || !a) return;
      const w = a.offsetWidth;
      const h = a.offsetHeight;
      if (w < 2 || h < 2) return; // 容器尚不可见：保持上次尺寸
      f.style.left = a.offsetLeft + 'px';
      f.style.top = a.offsetTop + 'px';
      f.style.width = w + 'px';
      f.style.height = h + 'px';
    };
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && anchor) {
      ro = new ResizeObserver(syncRect);
      ro.observe(anchor);
    }
    syncRect();

    /* ---------- 2. 推流状态（只在组件生命周期内） ---------- */
    let lastConfigSig = '';
    let lastClockSig = '';
    let nudgePending = 0;
    let disposed = false;

    const post = (kind: string, data: unknown): void => {
      const f = frameRef.current;
      const cw = f && f.contentWindow;
      if (!cw) return;
      try {
        cw.postMessage({ type: 'folia-sse', kind, data: JSON.stringify(data) }, window.location.origin);
      } catch {
        /* 跨源 / 已卸载：忽略 */
      }
    };

    const readState = () => {
      const app = getApp();
      if (!app || !app.state) return null;
      return app.state as unknown as {
        project: any;
        plan: any;
        t: number;
        playing: boolean;
        audio: AudioBufLike | null;
        timeline?: { duration?: number } | null;
      };
    };

    const sendConfig = (force: boolean): void => {
      const s = readState();
      if (!s || !s.project) return;
      const p = s.project;
      const engine = getEngine();
      let lines = linesFromPlan(s.plan);
      if (!lines.length) lines = linesFromRawLyrics(p.lyrics);
      const theme = jizuraTheme(p, engine);
      const cfg = buildConfig({ lines, modeId: p.foliaMode, project: p, theme, paused: !s.playing });
      /* 原版 Folia 可调项（歌词不透明度 / 字幕透明度 / 背景元素动画 …）合并进 config */
      applyOrigSettings(cfg);
      const sig = configSignature(cfg, lines) + '|' + origSettingsSignature();
      if (!force && sig === lastConfigSig) return;
      lastConfigSig = sig;
      post('config', cfg);
      /* 原版在 paused 时只靠 currentTime 变化触发 renderOnce；新 config 到达后补两次微移，
         否则画布会停在上一版歌词 / 上一次模式。 */
      nudgePending = 2;
    };

    const sendClock = (): void => {
      const s = readState();
      if (!s) return;
      const t = Number(s.t) || 0;
      const dur = Number((s.plan && s.plan.duration) || (s.timeline && s.timeline.duration) || 0) || 10;
      const sig = clockSignature(t, !!s.playing);
      if (sig === lastClockSig && nudgePending <= 0) return;
      const clock = buildClock(t, dur, !!s.playing);
      if (nudgePending > 0) {
        /* 微移时间迫使原版 renderOnce 重绘：极小且递增，肉眼无感 */
        clock.currentTime = t + (nudgePending === 2 ? 0.0011 : 0.0023);
        nudgePending--;
      }
      lastClockSig = sig;
      post('clock', clock);
    };

    const sendAudio = (): void => {
      const s = readState();
      if (!s) return;
      post('audio', buildAudio(Number(s.t) || 0, s.audio, !!s.playing));
    };

    const pushAll = (force: boolean): void => {
      if (disposed) return;
      sendConfig(force);
      sendClock();
      sendAudio();
    };

    /* ---------- 3. iframe → 父页面：hello（垫片就绪）/ load ---------- */
    const onMessage = (ev: MessageEvent): void => {
      /* 只收同源 + 来自本组件的 iframe */
      if (ev.origin !== window.location.origin) return;
      const f = frameRef.current;
      if (!f || ev.source !== f.contentWindow) return;
      const d = ev.data as { type?: string } | null;
      if (!d || d.type !== 'folia-sse-hello') return;
      readyRef.current = true;
      lastConfigSig = '';
      nudgePending = 2;
      pushAll(true);
    };
    window.addEventListener('message', onMessage);

    const onFrameLoad = (): void => {
      /* 兜底：垫片 hello 已发过也重发一次（幂等：签名相同会跳过 config，clock 由 nudge 触发） */
      if (!readyRef.current) {
        readyRef.current = true;
        lastConfigSig = '';
        nudgePending = 2;
      }
      pushAll(true);
    };
    if (frame) frame.addEventListener('load', onFrameLoad);

    /* ---------- 4. 10Hz 主循环（与桌面端 renderer 一致） ---------- */
    const timer = window.setInterval(() => {
      if (!readyRef.current && !probeReady()) return;
      pushAll(false);
    }, 100);

    /* 首次进入：如果 iframe 已经就绪（早于监听的情况），立刻补发一次 */
    if (probeReady()) window.setTimeout(() => { if (!disposed) pushAll(true); }, 30);

    /* 原版 Folia 可调项变化 → 清签名，下一个 100ms 节拍以新设置重推 config */
    const unsubSettings = subscribeOrigSettings(() => {
      lastConfigSig = '';
      nudgePending = 2;
      pushAll(false);
    });

    /** 就绪探测（关键兜底）：同源、本地、命中缓存时 iframe 的 hello / load 可能早于本 effect
     *  注册监听，只靠事件会永远收不到、画面停在 "Waiting for Folia playback"（白屏）。
     *  这里主动看垫片是否已挂上且文档已过 loading；10Hz 循环里也会反复探测。 */
    function probeReady(): boolean {
      if (readyRef.current) return true;
      const f = frameRef.current;
      try {
        const w = f && (f.contentWindow as (Window & { __JZ_FOLIA_OBS_SHIM__?: boolean; __jzFoliaSources?: unknown[] }) | null);
        const d = f && f.contentDocument;
        /* 判据是「原版已经 new 了 EventSource」（= 监听器马上挂好），不是文档就绪：
           文档就绪得早，此时推的 config 没有监听者会丢光。 */
        const sources = w && Array.isArray(w.__jzFoliaSources) ? w.__jzFoliaSources.length : 0;
        if (w && w.__JZ_FOLIA_OBS_SHIM__ && sources > 0 && d && d.readyState !== 'loading') {
          readyRef.current = true;
          lastConfigSig = '';
          nudgePending = 2;
          return true;
        }
      } catch {
        /* 访问被拒（同源不该发生）：等事件 */
      }
      return false;
    }

    return () => {
      disposed = true;
      window.clearInterval(timer);
      unsubSettings();
      window.removeEventListener('message', onMessage);
      if (frame) frame.removeEventListener('load', onFrameLoad);
      if (ro) ro.disconnect();
      readyRef.current = false;
    };
    /* anchorRef / containerRef 是稳定 ref；active 变化只需重新对齐一次尺寸（下方 effect） */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* tab 回到前台 / 全屏切换：容器从 0 尺寸恢复 → 重新对齐 iframe（ResizeObserver 通常已覆盖，
     这里在 active 变化后再补一次，防止 WebView 下 RO 因 display:none 不触发） */
  useEffect(() => {
    if (!active) return;
    const a = anchorRef.current;
    const f = frameRef.current;
    if (!a || !f) return;
    const id = window.setTimeout(() => {
      const w = a.offsetWidth;
      const h = a.offsetHeight;
      if (w < 2 || h < 2) return;
      f.style.left = a.offsetLeft + 'px';
      f.style.top = a.offsetTop + 'px';
      f.style.width = w + 'px';
      f.style.height = h + 'px';
    }, 60);
    return () => window.clearTimeout(id);
  }, [active, anchorRef, containerRef]);

  return (
    <iframe
      ref={frameRef}
      className="jz-preview__folia"
      /* 缓存破坏参数：if (html/js 有更新时只变这个串即可，不影响站内其它缓存) */
      src={FOLIA_ORIG_FRAME_URL + '&v=2.1.0'}
      title="Folia 原版动画（Folia 0.7.23）"
      allow="autoplay; fullscreen"
    />
  );
}

export default FoliaOrigFrame;
