/**
 * src/engine/audioPlayer.ts —— 预览用 WebAudio 播放器
 * ---------------------------------------------------------------------------
 * 与桌面壳 legacy-ui.js 的 AP 等价：在沙箱页面（blob media 可能被拦截）里也能出声。
 * ★ 只用于**预览**；导出的音量/音轨由引擎 J.exportMP4 决定，二者互不影响。
 *
 * 平台无关性：仅在壳（L3）使用，core/ 不引用本文件。
 */

interface AudioContextCtor {
  new (): AudioContext;
}

function audioCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** 单例播放器（预览音频只有一路）。 */
export class AudioPlayer {
  private ctx: AudioContext | null = null;
  private src: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private startAt = 0;
  private base = 0;
  private rate = 1;
  /** 排程起点还没到（ctx.currentTime < startAt）时为真：time() 返回基准值，不返回负数 */
  private scheduled = false;
  /** play() 已请求但尚未真正排程（等 resume）：此时 time() 必须停在基准值 */
  private armed = false;
  /** 输出延迟（秒）：currentTime 是渲染时钟，耳朵听到的是它之后 */
  private latency = 0;
  /** 预览音量 0..1（默认 0.8） */
  vol = 0.8;
  muted = false;

  /**
   * 输出延迟（秒）。
   * AudioContext.currentTime 走的是渲染线程时间轴；声音真正到达扬声器/耳机还要再加上
   * 硬件缓冲。蓝牙耳机常见 150–300ms，这就是「歌词一直跑在声音前面」的来源。
   * 优先 outputLatency（Chromium 支持），退回 baseLatency。
   */
  private readLatency(ctx: AudioContext): number {
    const c = ctx as AudioContext & { outputLatency?: number; baseLatency?: number };
    const out = typeof c.outputLatency === 'number' && isFinite(c.outputLatency) ? c.outputLatency : 0;
    const base = typeof c.baseLatency === 'number' && isFinite(c.baseLatency) ? c.baseLatency : 0;
    return Math.max(0, Math.min(0.5, out > 0 ? out : base));
  }

  private ensureCtx(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = audioCtor();
    if (!Ctor) return null;
    this.ctx = new Ctor();
    return this.ctx;
  }

  /** 从 offset 秒开始播放 buffer（rate 为播放倍速）。 */
  play(buffer: AudioBuffer, offset: number, rate = 1): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    /* ★ resume() 是异步的：旧实现在它完成前就打 startAt 戳，
       首次播放 / 后台恢复 / WebView 被系统挂起后，会固定偏 100–500ms。
       这里改成「等上下文真的 running 之后再排程」，并且排到 50ms 之后，
       让 ctx.currentTime 追上来，避免首帧被吃掉。 */
    const begin = (): void => {
      const off = Math.max(0, Math.min(offset, Math.max(0, buffer.duration - 0.01)));
      this.base = off;
      this.stop();
      if (!this.gain) {
        this.gain = ctx.createGain();
        this.gain.connect(ctx.destination);
        this.applyVol();
      }
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.connect(this.gain);
      this.rate = rate > 0 ? rate : 1;
      s.playbackRate.value = this.rate;
      const at = ctx.currentTime + 0.05;
      s.start(at, off);
      this.src = s;
      this.startAt = at;
      this.scheduled = true;
      this.armed = true;
      this.latency = this.readLatency(ctx);
    };
    /* 先记下目标位置：resume 期间 time() 应停在这里，而不是用 startAt=0 算出垃圾值 */
    this.base = Math.max(0, Math.min(offset, Math.max(0, buffer.duration - 0.01)));
    this.armed = false;
    if (ctx.state === 'running') { begin(); return; }
    const p = ctx.resume();
    if (p && typeof p.then === 'function') p.then(begin, begin);
    else begin();
  }

  /** 停止播放（幂等）。 */
  stop(): void {
    this.armed = false;
    if (!this.src) return;
    try {
      this.src.stop();
    } catch {
      /* 已停止：忽略 */
    }
    try {
      this.src.disconnect();
    } catch {
      /* 忽略 */
    }
    this.src = null;
  }

  /** 当前播放到的时间（秒）。未播放时返回基准值。 */
  time(): number {
    if (!this.ctx) return this.base;
    if (!this.armed) return this.base;
    const now = this.ctx.currentTime;
    if (this.scheduled && now < this.startAt) return this.base;
    this.scheduled = false;
    return this.base + (now - this.startAt) * this.rate - this.latency;
  }

  /** 设置音量 / 静音（null 表示不改该项）。 */
  setVol(v: number | null, muted?: boolean): void {
    if (v != null) this.vol = Math.max(0, Math.min(1, v));
    if (muted != null) this.muted = !!muted;
    this.applyVol();
  }

  private applyVol(): void {
    if (!this.gain || !this.ctx) return;
    const v = this.muted ? 0 : this.vol * this.vol;
    try {
      this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.015);
    } catch {
      this.gain.gain.value = v;
    }
  }

  /** 释放底层 AudioContext（页面卸载时调用）。 */
  dispose(): void {
    this.stop();
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        /* 忽略 */
      }
      this.ctx = null;
      this.gain = null;
    }
  }
}

/** 全局单例。 */
export const audioPlayer = new AudioPlayer();
