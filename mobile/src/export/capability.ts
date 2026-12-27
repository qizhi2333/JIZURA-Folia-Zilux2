/**
 * src/export/capability.ts —— 导出能力探测
 * ---------------------------------------------------------------------------
 * 复用引擎已内建的 `J.pickVideoCodec()` 协商（**不另写一套编码器探测**）。
 * 不可用时给出**可读原因**，供 UI 置灰「导出 MP4」并列出三条替代路径。
 *
 * ★ 两条导出通路（`path` 字段，UI 按它决定用哪条、以及是否置灰）：
 *   1. 'webcodecs'     —— 首选。WebCodecs（VideoEncoder/AudioEncoder）+ mp4-muxer。
 *                         快（按帧编码，非实时），桌面端恒走这条。
 *   2. 'mediarecorder' —— 兜底。canvas.captureStream() + MediaRecorder（硬件编码器，
 *                         Android WebView 普遍支持）。**实时录制**：边播边录，耗时 ≈ 视频时长。
 *   3. 'none'          —— 两条都不可用。
 */

import { getEngine, getHost } from '../engine/engineStore';

export interface VideoCodecInfo {
  codec: string;
  label: string;
  mux: string;
  cfg: unknown;
}

/** 导出通路。 */
export type ExportPath = 'webcodecs' | 'mediarecorder' | 'none';

export interface ExportCapability {
  /** 是否可导出视频（webcodecs 或 mediarecorder 任一可用即为 true） */
  ok: boolean;
  /** 选定的导出通路 */
  path: ExportPath;
  /** 不可用原因（面向用户，可直出；仅 path==='none' 时非空） */
  reason: string;
  /** 协商出的编码器（仅 WebCodecs 通路） */
  codec: VideoCodecInfo | null;
  /** MediaRecorder 通路选定的 mimeType（仅 path==='mediarecorder' 时非空） */
  recorderMime: string | null;
  /** MediaRecorder 通路的容器后缀（'mp4' | 'webm' | ''） */
  recorderExt: string;
  /** MediaRecorder 通路是否为「实时录制」（耗时 ≈ 时长） */
  realtime: boolean;
  /** 输出尺寸 */
  size: [number, number];
  fps: number;
  /** 是否可流式写盘（大文件直写，降低内存峰值） */
  canStream: boolean;
  /** 是否支持系统分享面板 */
  canShare: boolean;
  /** 是否可保存到相册（Capacitor JizuraSaver → MediaStore） */
  canMovies: boolean;
  /** 是否强制流式（分辨率 ≥1440） */
  forceStream: boolean;
  /** 是否有失败风险（分辨率 ≥1440） */
  risky: boolean;
  /**
   * WebCodecs 诊断（只读，供 UI 说明「为什么走了实时录制」）。
   * 区分两种情况，处理方式完全不同：
   *   - hasApi=false ：window.VideoEncoder 根本不存在（老 WebView），只能 MediaRecorder
   *   - hasApi=true 但 codecPicked=false ：API 在，但所有候选编码器都不支持
   *     （部分 WebView 声称支持却全部拒绝）→ 换分辨率或降 profile 可能就能启用 WebCodecs
   */
  webCodecsDiag?: { hasApi: boolean; codecPicked: boolean };
}

/** 是否运行在 Capacitor 原生容器内。 */
export function isCapacitor(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

/** 取 Capacitor 插件（不存在返回 null）。 */
export function capPlugin(name: string): any {
  const cap = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  return (cap && cap.Plugins && (cap.Plugins as Record<string, unknown>)[name]) || null;
}

/**
 * 是否可保存到「相册」（MediaStore，由原生插件 JizuraSaver 提供）。
 * ★ 必须**真探测方法存在**：旧实现只判 `capPlugin('Camera')` 对象存在即返回 true，
 *   而 `@capacitor/camera` 6.x 根本没有 `saveToGallery` 方法（它只是 `getPhoto` 的布尔参数），
 *   于是「能力探测说可以、调用必失败」，最终落到谎报成功的兜底 ——
 *   用户看到「保存成功」却哪儿都找不到文件。
 */
export function canSaveToMovies(): boolean {
  const saver = capPlugin('JizuraSaver');
  return isCapacitor() && !!saver && typeof saver.saveToMovies === 'function';
}

/** 是否可「另存到其他位置」（SAF ACTION_CREATE_DOCUMENT，由 JizuraSaver 提供）。 */
export function canPickAndSave(): boolean {
  const saver = capPlugin('JizuraSaver');
  return isCapacitor() && !!saver && typeof saver.pickAndSave === 'function';
}

/**
 * MediaRecorder 的 mimeType 候选（**按可用性择优**）。
 * mp4 最好（与产品承诺一致）；只能拿到 webm 时，文件名与提示都要如实标明。
 */
export const RECORDER_MIMES: readonly string[] = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

/** MediaRecorder 是否可用。 */
export function hasMediaRecorder(): boolean {
  if (typeof window === 'undefined') return false;
  const MR = (window as unknown as { MediaRecorder?: { isTypeSupported?: unknown } }).MediaRecorder;
  return !!MR && typeof MR.isTypeSupported === 'function';
}

/** 画布是否可取流（canvas.captureStream）。 */
export function canCaptureCanvas(): boolean {
  if (typeof document === 'undefined' || typeof HTMLCanvasElement === 'undefined') return false;
  return typeof (HTMLCanvasElement.prototype as unknown as { captureStream?: unknown }).captureStream === 'function';
}

/** 从候选里挑第一个可用的 mimeType（都不支持返回 null）。 */
export function pickRecorderMime(): string | null {
  if (!hasMediaRecorder()) return null;
  const MR = (window as unknown as { MediaRecorder: { isTypeSupported(t: string): boolean } }).MediaRecorder;
  for (const t of RECORDER_MIMES) {
    try {
      if (MR.isTypeSupported(t)) return t;
    } catch {
      /* 某些实现对个别串会抛：忽略，试下一个 */
    }
  }
  return null;
}

/** 单个候选 mime 的探测结果。 */
export interface RecorderMimeProbe {
  mime: string;
  supported: boolean;
}

/**
 * ★ 只读诊断：逐个列出 `RECORDER_MIMES` 候选的 `isTypeSupported` 结果。
 *
 * 用途（**不参与任何导出决策**）：Android WebView 的经典坑是 `isTypeSupported()`
 * 返回 true 但 `new MediaRecorder()` 构造时抛错（「撒谎」）。导出失败时把这张表
 * 摆给用户，就能一眼定位「设备声称支持、实际构造失败」的具体格式。
 */
export function probeRecorderMimes(): RecorderMimeProbe[] {
  if (!hasMediaRecorder()) return [];
  const MR = (window as unknown as { MediaRecorder: { isTypeSupported(t: string): boolean } }).MediaRecorder;
  return RECORDER_MIMES.map((mime) => {
    let supported = false;
    try {
      supported = !!MR.isTypeSupported(mime);
    } catch {
      supported = false;
    }
    return { mime, supported };
  });
}

/** 目标码率（引擎 helper，缺失时回退 12Mbps）。 */
function bitrateFor(project: unknown): number {
  const J = getEngine();
  try {
    if (J && typeof J.videoBitrate === 'function') {
      const [w, h] = J.outputSize(project) as [number, number];
      const fps = Math.max(1, Number((project as { fps?: number })?.fps) || 30);
      return J.videoBitrate(w, h, fps, (project as { quality?: string })?.quality || 'high');
    }
  } catch {
    /* 忽略 */
  }
  return 12e6;
}

/** 探测导出能力（异步，含 WebCodecs 编码器协商 + MediaRecorder 兜底探测）。 */
export async function probeExportCapability(project: any): Promise<ExportCapability> {
  const J = getEngine();
  const host = getHost();

  let size: [number, number] = [1920, 1080];
  try {
    if (J && typeof J.outputSize === 'function') size = J.outputSize(project) as [number, number];
  } catch {
    /* 忽略 */
  }
  const fps = Math.max(1, Number(project?.fps) || 30);
  /* ★ 分辨率等级看**短边**，不是长边。
     旧实现用 Math.max(size[0], size[1]) → 1920×1080 的 tall=1920 ≥1440，
     被误判成「高分辨率」而强制走流式写盘；而流式要调 showSaveFilePicker，
     该 API 在 Android WebView 里「存在但不可用」（调用即抛 AbortError），
     导致导出在开始编码前就崩掉（用户看到：进度浮层闪一下、无导出）。
     「1440p」指的是 2560×1440 这类，其短边才是 1440。 */
  const shortSide = Math.min(size[0], size[1]);

  const canStream =
    !!host &&
    typeof host.pickSaveTarget === 'function' &&
    (typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function' ||
      isCapacitor());
  const canShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function';
  const canMovies = canSaveToMovies();

  const hasWebCodecs = typeof (window as unknown as { VideoEncoder?: unknown }).VideoEncoder !== 'undefined';
  let codec: VideoCodecInfo | null = null;
  let reason = '';

  if (!hasWebCodecs) {
    reason = 'cap.noWebCodecs';
  } else if (!J || typeof J.pickVideoCodec !== 'function') {
    reason = 'cap.noCodec';
  } else {
    try {
      codec = (await J.pickVideoCodec(size[0], size[1], fps, bitrateFor(project))) as VideoCodecInfo | null;
    } catch {
      codec = null;
    }
    if (!codec) reason = 'cap.noCodec';
  }

  /* ---- 选定通路：WebCodecs 优先，MediaRecorder 兜底 ---- */
  let path: ExportPath = 'none';
  let recorderMime: string | null = null;
  let recorderExt = '';
  let realtime = false;
  if (codec) {
    path = 'webcodecs';
  } else if (canCaptureCanvas()) {
    const mime = pickRecorderMime();
    if (mime) {
      path = 'mediarecorder';
      recorderMime = mime;
      recorderExt = /mp4/i.test(mime) ? 'mp4' : 'webm';
      realtime = true;
    }
  }
  if (path === 'none' && !reason) reason = 'cap.noCodec';

  return {
    ok: path !== 'none',
    path,
    reason,
    codec,
    recorderMime,
    recorderExt,
    realtime,
    size,
    fps,
    canStream,
    canShare,
    canMovies,
    forceStream: shortSide >= 1440,
    risky: shortSide >= 1440,
    webCodecsDiag: { hasApi: hasWebCodecs, codecPicked: !!codec },
  };
}
