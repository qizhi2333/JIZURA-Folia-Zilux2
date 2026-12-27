/**
 * src/features/Transport.tsx —— 播放控制条
 * ---------------------------------------------------------------------------
 * 播放 / 暂停（≥48px）、进度条（拖拽 seek）、当前时间 / 总时长、
 * 循环档位（全曲 / 当前行 / 当前镜头 / 关）、静音与音量。
 * 时间显示经 'time' 事件节流更新（渲染循环每帧 emit，本组件按需 setState）。
 */

import { useEffect, useRef, useState } from 'react';
import { getApp, getEngine } from '../engine/engineStore';
import { audioPlayer } from '../engine/audioPlayer';
import { useEngineSelector, useEngineEvent } from '../engine/useEngine';
import { useI18n } from '../i18n';

const LOOP_CYCLE: Array<'all' | 'line' | 'cut' | false> = ['all', 'line', 'cut', false];

export function Transport() {
  const { t } = useI18n();
  const playing = useEngineSelector((s) => s.playing);
  const loop = useEngineSelector((s) => s.loop);
  const duration = useEngineSelector((s) => s.plan?.duration ?? 0);
  const hasAudio = useEngineSelector((s) => !!s.audio);
  const [now, setNow] = useState(0);
  const [vol, setVol] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const scrubbing = useRef(false);

  /* 时间显示：节流更新（>40ms 变化才 setState） */
  const lastRef = useRef(0);
  useEngineEvent('time', ({ t: tt }) => {
    if (scrubbing.current) return;
    if (Math.abs(tt - lastRef.current) < 0.04) return;
    lastRef.current = tt;
    setNow(tt);
  });
  useEngineEvent('seek', ({ t: tt }) => {
    lastRef.current = tt;
    setNow(tt);
  });

  useEffect(() => {
    audioPlayer.setVol(vol, muted);
  }, [vol, muted]);

  const toggle = (): void => {
    getApp()?.actions.toggle();
  };

  const cycleLoop = (): void => {
    getApp()?.actions.cycleLoop();
  };

  const loopLabel = (): string => {
    if (loop === 'line') return t('transport.loopLine');
    if (loop === 'cut') return t('transport.loopCut');
    if (loop === false) return t('transport.loopOff');
    return t('transport.loopAll');
  };

  const fmt = (s: number): string => {
    const J = getEngine();
    return J ? J.fmtTime(s) : s.toFixed(1);
  };

  const max = Math.max(0.001, duration);

  return (
    <div className="jz-transport">
      <div className="jz-transport__row">
        <button
          type="button"
          className="jz-transport__play"
          aria-label={playing ? t('transport.pause') : t('transport.play')}
          aria-pressed={playing}
          onClick={toggle}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <span className="jz-transport__time">{fmt(now)}</span>
        <input
          className="jz-transport__scrub"
          type="range"
          min={0}
          max={max}
          step={0.01}
          value={Math.min(now, max)}
          aria-label={t('transport.scrub')}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            setNow(v);
            getApp()?.actions.seek(v);
          }}
          onPointerDown={() => {
            scrubbing.current = true;
          }}
          onPointerUp={() => {
            scrubbing.current = false;
          }}
          onPointerCancel={() => {
            scrubbing.current = false;
          }}
        />
        <span className="jz-transport__time jz-transport__time--dim">{fmt(duration)}</span>
      </div>
      <div className="jz-transport__row jz-transport__row--tools">
        <button
          type="button"
          className="jz-chip"
          aria-pressed={loop !== false}
          data-mode={loop || 'off'}
          onClick={cycleLoop}
        >
          ↻ {loopLabel()}
        </button>
        <button
          type="button"
          className="jz-chip"
          aria-label={t('transport.mute')}
          aria-pressed={muted}
          onClick={() => setMuted((m) => !m)}
        >
          {muted || vol === 0 ? '🔇' : '🔊'}
        </button>
        <input
          className="jz-transport__vol"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={vol}
          aria-label={t('transport.volume')}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            setVol(v);
            if (v > 0) setMuted(false);
          }}
        />
        {!hasAudio ? <span className="jz-badge">{t('preview.noAudio')}</span> : null}
      </div>
    </div>
  );
}

export default Transport;
