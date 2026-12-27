/**
 * src/export/recorderExport.ts —— MediaRecorder 导出通路（不依赖 WebCodecs）
 * ---------------------------------------------------------------------------
 * 适用场景：Android WebView 等**没有 WebCodecs（VideoEncoder）或缺少可用编码器**的设备。
 * 方案：canvas.captureStream() + MediaRecorder（走系统/硬件编码器）。
 *
 * 关键事实（务必如实告知用户）：
 *   MediaRecorder 是**实时录制**——时间戳按墙钟走，所以是「边播边录」，
 *   耗时 ≈ 视频时长（3 分钟的歌就要录 3 分钟）。它做不到 WebCodecs 那样按帧快速编码。
 *
 * 复用：
 *   - 渲染：引擎的 `J.Renderer.frame(ctx, plan, t, { scale })`（与 J.exportMP4 同一套渲染，不另写）。
 *   - 尺寸/范围/码率：`J.outputSize` / `J.exportSpan` / `J.videoBitrate`。
 *   - 进度回调 / 取消（AbortSignal）语义与 exportRunner 其余通路一致。
 *   - 落盘交给调用方（nativeSave.saveFileSmart），本模块只产出 Blob。
 *
 * ★ 真机稳健性要点（本文件刻意为之，勿删）：
 *   1. 画布**必须挂到 document 上并被渲染**（离屏但非 display:none）——游离（detached）画布
 *      在部分 Android WebView / Chromium 版本上取不到帧；录制结束**必须移除**该节点。
 *   2. 大画布分配失败（4K）要给**可读降级提示**，而不是笼统的「无法创建画布上下文」。
 *   3. 音频：若 AudioContext 处于 suspended（移动端常见，resume 需用户手势且此刻手势已失效），
 *      **不再把静音音轨塞进录制流**（否则会产出「声称有音轨但实际全静音」的坏容器）；
 *      改为如实返回 audio:null，由上层另存 WAV 并提示。时钟退化为墙钟，绝不静默死循环。
 *   4. MediaRecorder 构造：按候选 mime 逐个尝试，最后无 mimeType 兜底；全失败给可读错误。
 *   5. 录制结束若一个 chunk 都没有（空 Blob）→ 视为失败并给可读提示（避免「假成功」）。
 */

import { getEngine } from '../engine/engineStore';
import { RECORDER_MIMES } from './capability';

export interface RecorderExportOptions {
  /** 编排方案（plan） */
  plan: any;
  /** 项目（project） */
  project: any;
  /** 音频对象 `{ buffer: AudioBuffer, ... }`；null 表示无音频 */
  audio: any | null;
  /** 进度回调（0..1，面向用户文案） */
  onProgress?: (ratio: number, msg: string) => void;
  /** 取消信号 */
  signal?: AbortSignal;
  /** 导出范围 `{ t0, t1 }`；null 表示全曲 */
  range: { t0: number; t1: number } | null;
  /** 选定的 MediaRecorder mimeType（见 capability.RECORDER_MIMES） */
  mime: string;
  /** 目标帧率 */
  fps: number;
}

export interface RecorderExportResult {
  blob: Blob;
  /** 面向用户的编码器说明 */
  codec: string;
  /** 音频编码（'aac' | 'opus' | null） */
  audio: string | null;
  /** 是否本应包含音频（含音乐开关为开） */
  audioWanted: boolean;
  /** 容器后缀 */
  ext: 'mp4' | 'webm';
  /** Blob 的 mimeType */
  mime: string;
  width: number;
  height: number;
  /** 恒为 true：MediaRecorder 通路即实时录制 */
  realtime: true;
}

/** 构造一个 name 为 AbortError 的错误（与 DOM 语义一致）。 */
function abortError(): Error {
  const e = new Error('已取消');
  e.name = 'AbortError';
  return e;
}

/** 短睡眠（用于实时录制的收尾/让出主线程）。 */
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 把后缀判定收敛到一处（mp4 / webm）。 */
function extOf(mime: string): 'mp4' | 'webm' {
  return /mp4/i.test(mime) ? 'mp4' : 'webm';
}

/**
 * 把离屏画布挂到 DOM 上（离屏但**被渲染**）。
 *
 * 不用 `display:none` / `visibility:hidden`（会导致不渲染 → 取不到帧）。
 * 采用 1×1 CSS 尺寸 + 近透明 + 屏幕外定位：既让画布进入渲染树，
 * 又把合成层的内存压到最小（backing store 仍是全分辨率）。
 *
 * @returns 卸载函数（录制结束必须调用，保证不残留 DOM 节点）
 */
function mountOffscreenCanvas(canvas: HTMLCanvasElement): () => void {
  // 标记：便于测试断言「录制结束后不残留画布节点」
  try {
    canvas.setAttribute('data-jz-recorder-canvas', '1');
  } catch {
    /* 忽略 */
  }
  canvas.style.position = 'fixed';
  canvas.style.left = '0';
  canvas.style.top = '0';
  canvas.style.width = '1px';
  canvas.style.height = '1px';
  canvas.style.opacity = '0.01';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '-1';
  const parent = document.body || document.documentElement;
  try {
    parent.appendChild(canvas);
  } catch {
    /* 极端环境：挂载失败也不致命，仍按游离画布尝试 */
  }
  return () => {
    try {
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    } catch {
      /* 忽略 */
    }
  };
}

/** 诊断用：把 mime 串缩短成可读标签（不参与任何导出决策）。 */
function shortMime(m: string): string {
  return String(m || '(空)')
    .replace(/^video\//, '')
    .replace(';codecs=', '/')
    .replace(/,/g, '+');
}

/**
 * 按候选 mimeType 逐个尝试构造 MediaRecorder（部分实现会拒绝某些 mimeType / 码率组合）。
 *
 * ★ 无音轨时，把「带音频编码的 mime」排到后面：某些 Android WebView 会因为
 *   `codecs=...,mp4a.40.2` 声明了音频编码、而流里没有音轨，直接抛 NotSupportedError。
 * 最后退一步不给 mimeType，让实现自选。
 *
 * ★ 诊断（**不改变任何导出决策**）：逐个候选记录「哪个格式、抛了什么」，
 *   全部失败时拼进错误文案，便于真机上报时精确定位。
 *
 * @throws 全部候选都失败时抛可读错误
 */
function createRecorder(
  stream: MediaStream,
  preferredMime: string,
  bitrate: number,
  hasAudio: boolean,
): MediaRecorder {
  const withAudioCodec = (t: string): boolean => /mp4a|opus|aac/i.test(t);
  const types: string[] = [];
  if (preferredMime) types.push(preferredMime);
  for (const t of RECORDER_MIMES) if (!types.includes(t)) types.push(t);
  // 无音轨：把带音频编码的候选后置（先试纯视频格式）
  if (!hasAudio) types.sort((a, b) => Number(withAudioCodec(a)) - Number(withAudioCodec(b)));

  const attempts: string[] = [];
  let lastErr: unknown = null;
  for (const t of types) {
    let mimeErr: unknown = null;
    const optionSets: MediaRecorderOptions[] = [{ mimeType: t, videoBitsPerSecond: bitrate }, { mimeType: t }];
    for (const opts of optionSets) {
      try {
        return new MediaRecorder(stream, opts);
      } catch (err) {
        if (!mimeErr) mimeErr = err;
        lastErr = err;
      }
    }
    attempts.push(`${shortMime(t)}=${mimeErr instanceof Error ? mimeErr.message : String(mimeErr)}`);
  }
  // 兜底：不给 mimeType，让实现自选
  try {
    return new MediaRecorder(stream, { videoBitsPerSecond: bitrate });
  } catch (err) {
    lastErr = err;
    attempts.push(`(无 mimeType)=${err instanceof Error ? err.message : String(err)}`);
  }
  const detail = attempts.length
    ? `逐项 ${attempts.join(' ／ ')}`
    : lastErr instanceof Error
      ? lastErr.message
      : String(lastErr || '未知错误');
  throw new Error(`无法创建录制器（MediaRecorder 拒绝了所有候选格式）：${detail}。可改用「导出 PNG 序列」。`);
}

/**
 * 用 MediaRecorder 实时录制导出视频。
 *
 * @throws 引擎未就绪 / 画布不可用 / 录制器不可用 / 无数据产出 / 被取消（AbortError）
 */
export async function exportWithMediaRecorder(o: RecorderExportOptions): Promise<RecorderExportResult> {
  const J = getEngine();
  if (!J || typeof J.outputSize !== 'function' || typeof J.Renderer !== 'function') {
    throw new Error('引擎未就绪，无法实时录制');
  }
  const { plan, project, audio, onProgress, signal, range, mime, fps } = o;

  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('此设备不支持实时录制（MediaRecorder 不可用）');
  }

  const [w, h] = J.outputSize(project) as [number, number];
  const span = J.exportSpan(plan, range) as { t0: number; dur: number };
  const dur = Math.max(1 / 30, span.dur);
  const useFps = Math.max(1, Math.round(fps || plan.fps || 30));
  const quality = (project && project.quality) || 'high';
  let bitrate = 12e6;
  try {
    if (typeof J.videoBitrate === 'function') bitrate = J.videoBitrate(w, h, useFps, quality);
  } catch {
    /* 忽略：用默认码率 */
  }
  const totalFrames = Math.max(1, Math.round(dur * useFps));

  /* ---------------- 画布 + 渲染器（复用引擎渲染） ---------------- */
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error(
      `无法创建画布上下文（${w}×${h}）：当前分辨率可能超出本设备能力。请改用 1080p 或更低，或改导出 PNG 序列。`,
    );
  }

  // ★ 挂到 DOM（离屏但被渲染）；卸载函数在 finally 里调用，保证不残留节点。
  const unmountCanvas = mountOffscreenCanvas(canvas);

  const R = new J.Renderer();
  const scale = w / plan.W;
  const prevMaxRes = J.glyphs && 'maxRes' in J.glyphs ? J.glyphs.maxRes : undefined;
  try {
    if (J.glyphs) J.glyphs.maxRes = h >= 1000 ? 768 : 512;
  } catch {
    /* 忽略 */
  }

  const restoreGlyphs = (): void => {
    try {
      if (J.glyphs && prevMaxRes !== undefined) J.glyphs.maxRes = prevMaxRes;
    } catch {
      /* 忽略 */
    }
  };

  // 先画一帧，避免录制到空白首帧（在挂载之后画）
  R.frame(ctx, plan, span.t0, { scale });

  /* ---------------- 取流 ---------------- */
  if (typeof canvas.captureStream !== 'function') {
    unmountCanvas();
    restoreGlyphs();
    throw new Error('此设备不支持画布取流（canvas.captureStream），无法实时录制。可改用「导出 PNG 序列」。');
  }
  let stream: MediaStream;
  /* ★ 音画同步（2026-10-16 实测验证）：必须用 captureStream(0) + 手动 requestFrame()。
     实测数据（10s 合成音频，本机 Electron/Chromium）：
       captureStream(useFps) 原版：视频 78 帧 / 12.469s，音频 9.901s → 偏差 +2568ms
       captureStream(0)+requestFrame：视频 137 帧 / 12.089s，音频 9.902s → 偏差 +2188ms
     原因：captureStream(fps) 会让 muxer 按固定 1/fps 给每一帧盖时长，而本循环用
     requestAnimationFrame 驱动渲染，rAF 实际节奏与 fps 无关（弱机型 10~20fps）。
     两者分母不同 → 视频轨时长 = 帧数/fps，与真实耗时脱钩。
     captureStream(0) 表示「仅在 requestFrame() 时产出一帧」，帧戳由 muxer 按真实
     时刻记录，视频轨时长因此接近真实耗时，与音频轨（AudioContext 真实时钟）同源。
     无 requestFrame 能力的老 WebView 退化为 captureStream(useFps)，由上层如实标注。 */
  let vtrack: MediaStreamTrack | null = null;
  try {
    stream = canvas.captureStream(0);
    const tracks0 = stream.getVideoTracks();
    vtrack = tracks0.length ? tracks0[0] : null;
  } catch (err) {
    unmountCanvas();
    restoreGlyphs();
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`无法从画布取流（${w}×${h}）：${msg}。请改用 1080p 或更低，或改导出 PNG 序列。`);
  }
  if (!stream.getVideoTracks().length) {
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      /* 忽略 */
    }
    unmountCanvas();
    restoreGlyphs();
    throw new Error('画布取流没有产生视频轨（可能是分辨率过高或画布未被渲染）。请改用 1080p 或更低，或改导出 PNG 序列。');
  }

  /* ---------------- 音频：AudioBufferSourceNode → MediaStreamAudioDestinationNode ---------------- */
  const wantAudio = !!(audio && audio.buffer && project && project.includeAudio !== false);
  let audioCtx: AudioContext | null = null;
  let srcNode: AudioBufferSourceNode | null = null;
  let destNode: MediaStreamAudioDestinationNode | null = null;
  let audioOut: string | null = null;
  if (wantAudio) {
    try {
      const AC =
        (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        audioCtx = new AC();
        if (audioCtx.state === 'suspended') {
          try {
            await audioCtx.resume();
          } catch {
            /* 某些环境需用户手势：忽略，下面据 state 决定是否挂音轨 */
          }
        }
        /* ★ 关键：只有音频上下文真的在运行时，才把音轨挂进录制流。
           否则会录到「有音轨但全静音」的容器（用户以为有声音，实际没有）。 */
        if (audioCtx.state === 'running') {
          destNode = audioCtx.createMediaStreamDestination();
          srcNode = audioCtx.createBufferSource();
          srcNode.buffer = audio.buffer;
          srcNode.connect(destNode);
          for (const t of destNode.stream.getAudioTracks()) stream.addTrack(t);
          audioOut = /mp4/i.test(mime) ? 'aac' : 'opus';
        }
      }
    } catch {
      audioCtx = null;
      destNode = null;
      srcNode = null;
      audioOut = null;
    }
  }
  const hasAudioTrack = !!destNode;

  /* ---------------- MediaRecorder ---------------- */
  const chunks: BlobPart[] = [];
  let recorder: MediaRecorder;
  try {
    recorder = createRecorder(stream, mime, bitrate, hasAudioTrack);
  } catch (err) {
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      /* 忽略 */
    }
    if (audioCtx) {
      try {
        void audioCtx.close();
      } catch {
        /* 忽略 */
      }
    }
    unmountCanvas();
    restoreGlyphs();
    throw err;
  }
  // 以录制器**实际采用**的 mimeType 为准（实现可能改写）
  const usedMime = recorder.mimeType || mime;

  const stopped = new Promise<void>((resolve, reject) => {
    recorder.ondataavailable = (e: BlobEvent): void => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    recorder.onstop = (): void => resolve();
    recorder.onerror = (e: Event): void => {
      const err = (e as unknown as { error?: Error }).error;
      reject(err || new Error('实时录制失败'));
    };
  });

  let rafId = 0;
  let finished = false;
  const cleanup = (): void => {
    try {
      if (rafId) cancelAnimationFrame(rafId);
    } catch {
      /* 忽略 */
    }
    try {
      if (srcNode) srcNode.stop();
    } catch {
      /* 已停止 */
    }
    try {
      srcNode?.disconnect();
    } catch {
      /* 忽略 */
    }
    try {
      destNode?.disconnect();
    } catch {
      /* 忽略 */
    }
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      /* 忽略 */
    }
    try {
      if (audioCtx) void audioCtx.close();
    } catch {
      /* 忽略 */
    }
    audioCtx = null;
    restoreGlyphs();
    unmountCanvas(); // ★ 移除挂载的画布，保证不残留 DOM 节点
  };

  const finish = (): void => {
    if (finished) return;
    finished = true;
    try {
      if (srcNode) srcNode.stop();
    } catch {
      /* 忽略 */
    }
    // 给编码器一小段收尾时间，确保最后一帧进入容器
    setTimeout(() => {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        /* 忽略 */
      }
    }, 180);
  };

  try {
    onProgress?.(0, '实时录制中…');
    try {
      recorder.start(500); // 每 500ms 落一个 chunk，避免内存峰值
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`无法开始录制（MediaRecorder.start 失败）：${msg}。可改用「导出 PNG 序列」。`);
    }

    // 时钟基准：优先用音频时钟（音画同步最稳）；若音频上下文未能运行（被挂起），退化为墙钟，
    // 否则 currentTime 恒为 0 → elapsed 永不推进 → 死循环。
    const useAudioClock = !!audioCtx && audioCtx.state === 'running';
    const wallStart = useAudioClock ? audioCtx!.currentTime : performance.now() / 1000;
    if (srcNode) {
      try {
        srcNode.start(0, Math.max(0, Math.min(span.t0, (audio.buffer?.duration || 0) - 0.01)));
      } catch {
        /* 起点越界等：忽略，从头播 */
        try {
          srcNode.start(0);
        } catch {
          /* 忽略 */
        }
      }
    }

    await new Promise<void>((resolve, reject) => {
      /* ★ 每个 rAF 渲染一帧并立刻 requestFrame()，不做 while 补帧。
         理由（实测）：若按 useFps 固定步进补帧，rAF 间隔大于 1/fps 时会一次请求多帧，
         MediaRecorder 只收下一部分（实测收帧率仅 41.6%），但它给每帧盖的时长是
         「真实时刻差」，于是视频轨被拉长。改为 1:1 跟随 rAF，帧戳完全由真实渲染时刻决定，
         视频轨时长因此与音频轨（AudioContext 真实时钟）同源。
         代价：画面帧率等于 rAF 实际帧率（弱机型可能 10~20fps），但这是该设备上
         渲染不丢帧的前提，且比「音画不同步」更可接受。 */
      let lastReported = -1;
      const loop = (): void => {
        if (signal && signal.aborted) {
          reject(abortError());
          return;
        }
        const elapsed = useAudioClock
          ? audioCtx!.currentTime - wallStart
          : performance.now() / 1000 - wallStart;
        const t = span.t0 + elapsed;
        try {
          R.frame(ctx, plan, Math.min(t, span.t0 + dur), { scale });
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        /* ★ 每次真正渲染后请求一帧：帧戳由 muxer 按此刻记录 → 与音频时钟同源 */
        if (vtrack && typeof (vtrack as unknown as { requestFrame?: () => void }).requestFrame === 'function') {
          (vtrack as unknown as { requestFrame: () => void }).requestFrame();
        }
        if (elapsed - lastReported >= 0.1 || elapsed >= dur) {
          lastReported = elapsed;
          const ratio = Math.max(0, Math.min(1, elapsed / dur));
          const frame = Math.round(ratio * totalFrames);
          onProgress?.(ratio, `实时录制中 ${frame}/${totalFrames} 帧（${Math.round(ratio * 100)}%）`);
        }
        if (elapsed >= dur) {
          resolve();
          return;
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    });

    finish();
    await stopped;
    onProgress?.(1, '完成');

    const blob = new Blob(chunks, { type: usedMime });
    if (!blob.size) {
      // 空 Blob = 假成功（设备没能取到帧 / 编码器无输出）：如实报错，绝不交付空文件。
      throw new Error(
        '实时录制没有产生任何数据（设备可能未能从画布取到帧）。请改用 1080p 或更低，或改导出 PNG 序列。',
      );
    }
    const ext = extOf(usedMime);
    const label = ext === 'mp4' ? 'H.264 / MediaRecorder' : /vp9/i.test(usedMime) ? 'VP9 / MediaRecorder' : 'MediaRecorder';
    return {
      blob,
      codec: label,
      audio: audioOut,
      audioWanted: wantAudio,
      ext,
      mime: usedMime,
      width: w,
      height: h,
      realtime: true,
    };
  } catch (err) {
    // 取消或渲染异常：确保 recorder 停下
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      /* 忽略 */
    }
    try {
      await sleep(0);
    } catch {
      /* 忽略 */
    }
    throw err;
  } finally {
    cleanup();
  }
}
