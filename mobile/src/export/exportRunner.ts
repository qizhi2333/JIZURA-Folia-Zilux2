/**
 * src/export/exportRunner.ts —— 导出编排 + 降级链
 * ---------------------------------------------------------------------------
 * 设计要点（对标结论，MOBILE-UI-BENCHMARK §3 问题 4）：
 *   - 真实进度：由引擎 onProgress 的真实比例换算「已编码 X / Y 帧」+ 预估剩余，**禁止假进度条**；
 *     >10s 帧数无变化 → 标记 stalled（UI 提示可能卡住）。
 *   - 可取消：经 AbortController 透传到 J.exportMP4 / J.exportPNGZip。
 *   - 失败三选：由 UI 依据返回的 { ok:false, error, kind } 提供「重试 / 降分辨率重试 / 改 PNG 序列」。
 *   - 分辨率策略 applyResPolicy：≥1440 强制流式写盘（降低峰值内存），**不裁剪分辨率**（P0-17b）。
 *   - 屏幕常亮：host.keepAwake()（导出防息屏）。
 *   - 保存三级：nativeSave.saveFileSmart（相册 → SAF → 分享 → 下载）。
 *
 * 引擎能力全部复用：J.exportMP4 / J.exportPNGZip / J.exportSpan / J.planForAE / J.saveFile。
 */

import { getApp, getEngine, getHost } from '../engine/engineStore';
import { probeExportCapability, type ExportCapability } from './capability';
import { pickAndWrite, saveFileSmart, type SaveOutcome } from './nativeSave';
import { exportWithMediaRecorder } from './recorderExport';

export type ExportKind = 'mp4' | 'mp4file' | 'png' | 'pnga' | 'pngl' | 'ae';

export interface ExportProgressState {
  phase: 'prepare' | 'encode' | 'save' | 'done';
  /** 已编码帧（由引擎真实进度比例换算） */
  frame: number;
  totalFrames: number;
  /** 0..1 */
  ratio: number;
  /** 引擎给出的原始文案（可能为日文，UI 作为次要信息展示） */
  engineMsg: string;
  /** 预估剩余秒（未知为 null） */
  etaSec: number | null;
  /** 是否疑似卡住（>10s 无变化） */
  stalled: boolean;
}

export interface RunExportOptions {
  kind: ExportKind;
  onProgress?: (state: ExportProgressState) => void;
  /** 降低分辨率重试（不裁剪，仅本次导出用 1080 上限） */
  lowerRes?: boolean;
}

export interface ExportOutcome {
  ok: boolean;
  kind: ExportKind;
  name?: string;
  bytes?: number;
  codec?: string;
  audio?: string | null;
  place?: SaveOutcome['place'];
  path?: string;
  /** 真实落点（相册路径 / SAF 用户所选路径），用于结果抽屉如实展示 */
  displayPath?: string;
  /** 失败原因（面向用户） */
  error?: string;
  /**
   * **用户主动取消**（点了「取消导出」按钮）。
   * ★ 只有真实用户取消才为 true —— 非用户主动的中止一律走 error 通道，
   *   绝不允许「静默消失」（这正是用户报告「界面闪一瞬就没了」的成因）。
   */
  cancelled?: boolean;
  /** 原始异常诊断（name / message / stack / 是否被 abort）—— 失败上报与根因定位用 */
  rawError?: ExportRawError;
  /** 是否另存了 WAV 音频 */
  audioWav?: boolean;
  /** 产物（流式写盘时为 undefined；供结果抽屉「分享」复用） */
  blob?: Blob;
  /** 是否走 MediaRecorder 实时录制通路（耗时 ≈ 视频时长） */
  realtime?: boolean;
  /** MediaRecorder 通路产物的容器后缀（'mp4' | 'webm'） */
  ext?: string;
  /** 是否本应包含音频（含音乐开关为开）——用于「本次未录到音频」提示 */
  audioWanted?: boolean;
}

/** 原始异常诊断（不被 UI 文案稀释，用于上报与根因定位）。 */
export interface ExportRawError {
  /** 异常的 name（AbortError / NotSupportedError / Error …） */
  name: string;
  /** 异常的 message */
  message: string;
  /** 异常堆栈（若有） */
  stack?: string;
  /** 捕获时 AbortSignal 是否已 aborted */
  aborted: boolean;
  /** 该次中止是否由用户点「取消导出」发起 */
  userCancelled: boolean;
}

let currentAbort: AbortController | null = null;
let wakeSentinel: { release(): Promise<void> } | null = null;
/**
 * 本次导出是否由**用户点「取消导出」**发起中止。
 * ★ 必须在 runExport 开头复位；catch 里据此区分「用户取消」与「意外中止」。
 */
let userCancelled = false;

/** 取消当前导出（UI「取消」按钮）。 */
export function cancelExport(): void {
  if (currentAbort) {
    // 先置位再 abort：catch 里据此判定「用户主动取消」，避免把意外中止误报成取消。
    userCancelled = true;
    try {
      currentAbort.abort();
    } catch {
      /* 忽略 */
    }
  }
}

/** 是否有导出进行中。 */
export function isExportRunning(): boolean {
  return !!currentAbort;
}

const isAbort = (err: unknown): boolean =>
  !!err && ((err as Error).name === 'AbortError' || (err as { code?: string }).code === 'ABORT_ERR');

/** 把任意抛出物规整成可上报的原始诊断。 */
function toRawError(err: unknown, aborted: boolean, byUser: boolean): ExportRawError {
  if (err instanceof Error) {
    return {
      name: err.name || 'Error',
      message: err.message || '',
      stack: err.stack,
      aborted,
      userCancelled: byUser,
    };
  }
  return { name: typeof err, message: String(err), aborted, userCancelled: byUser };
}

/** 由控制器统一解析文件名（含范围后缀 / 键色后缀）。 */
function resolveBaseName(): string {
  const q = getApp()?.queries;
  try {
    return q && typeof q.baseName === 'function' ? String(q.baseName()) : 'jizura';
  } catch {
    return 'jizura';
  }
}

function rangeSuffix(): string {
  const q = getApp()?.queries;
  try {
    return q && typeof q.rangeSuffix === 'function' ? String(q.rangeSuffix() || '') : '';
  } catch {
    return '';
  }
}

/**
 * 执行一次导出。
 * 调用方负责：导出期间锁导航、显示进度浮层、提供取消与三选重试。
 */
export async function runExport(opts: RunExportOptions): Promise<ExportOutcome> {
  const { kind } = opts;
  const app = getApp();
  const J = getEngine();
  if (!app || !J) return { ok: false, kind, error: '引擎未就绪' };
  if (currentAbort) return { ok: false, kind, error: '已有导出进行中' };

  const state = app.state;
  const plan = state.plan;
  const project = state.project;
  if (!plan) return { ok: false, kind, error: '没有可导出的方案' };

  const emit = (patch: Partial<ExportProgressState>): void => {
    opts.onProgress?.({
      phase: 'prepare',
      frame: 0,
      totalFrames: 0,
      ratio: 0,
      engineMsg: '',
      etaSec: null,
      stalled: false,
      ...patch,
    });
  };

  // ---- 分辨率策略：≥1440 强制流式；lowerRes 重试时本次用 1080 上限（不永久改项目）----
  const res = Number(project.res) || 1080;
  const proj = opts.lowerRes ? Object.assign({}, project, { res: Math.min(1080, res) }) : project;
  const cap: ExportCapability = await probeExportCapability(proj);
  const streaming =
    (kind === 'mp4file' || cap.forceStream) && cap.canStream && (kind === 'mp4' || kind === 'mp4file');

  // ---- 开始导出（控制器状态：snapshot.exporting = true → UI 锁导航）----
  userCancelled = false; // ★ 每次导出复位：取消判定只认本次用户操作
  const ac = app.actions.beginExport?.() as AbortController | null;
  currentAbort = ac || new AbortController();
  const signal = currentAbort.signal;

  // 屏幕常亮
  const host = getHost();
  try {
    if (host && typeof host.keepAwake === 'function') wakeSentinel = await host.keepAwake();
  } catch {
    wakeSentinel = null;
  }

  const range = (() => {
    try {
      return app.queries.exportRange?.() ?? null;
    } catch {
      return null;
    }
  })();

  let totalFrames = 1;
  try {
    const span = J.exportSpan(plan, range);
    totalFrames = Math.max(1, Math.round(span.dur * (plan.fps || proj.fps || 30)));
  } catch {
    /* 忽略 */
  }

  // 卡住检测：>10s 帧数无变化
  let lastFrame = 0;
  let lastChangeAt = Date.now();
  let stalled = false;
  const stallTimer = setInterval(() => {
    if (Date.now() - lastChangeAt > 10000) stalled = true;
  }, 1000);

  const startedAt = Date.now();
  let finished = false;

  const onProgress = (p: number, m: string): void => {
    const ratio = Math.max(0, Math.min(1, p));
    const frame = Math.round(ratio * totalFrames);
    if (frame !== lastFrame) {
      lastFrame = frame;
      lastChangeAt = Date.now();
      stalled = false;
    }
    const elapsed = (Date.now() - startedAt) / 1000;
    const etaSec = ratio > 0.02 && ratio < 1 ? Math.max(0, (elapsed / ratio) * (1 - ratio)) : null;
    emit({ phase: 'encode', ratio, frame, totalFrames, engineMsg: m || '', etaSec, stalled });
  };

  emit({ phase: 'prepare', totalFrames, engineMsg: '准备中…' });

  try {
    // 字体就绪 + 缺失字体检查（与桌面端一致）
    try {
      if (app.actions.ensureFontsForExport) await app.actions.ensureFontsForExport();
    } catch {
      /* 字体载入失败不致命，交给引擎处理 */
    }
    if (app.actions.missingFonts) {
      const lost: string[] = app.actions.missingFonts() || [];
      if (lost.length) {
        throw new Error(`导入的字体（${[...new Set(lost)].join('、')}）不在此设备中，已停止导出。请重新导入该字体，或改选其他字体`);
      }
    }

    /* ---------------- AE JSON ---------------- */
    if (kind === 'ae') {
      const json = J.planForAE(plan, proj, range);
      const blob = new Blob([JSON.stringify(json, null, 1)], { type: 'application/json' });
      const name = resolveBaseName() + rangeSuffix() + '_ae.json';
      emit({ phase: 'save', engineMsg: '保存中…' });
      const place = await saveFileSmart(blob, name, 'application/json');
      finished = true;
      return { ok: true, kind, name, bytes: blob.size, place: place.place, path: place.path, displayPath: place.displayPath, blob };
    }

    /* ---------------- PNG 序列（含透明 / 分层）---------------- */
    if (kind === 'png' || kind === 'pnga' || kind === 'pngl') {
      const blob: Blob = await J.exportPNGZip({
        plan,
        project: proj,
        transparent: kind === 'pnga',
        layers: kind === 'pngl',
        onProgress,
        signal,
        range,
      });
      const suffix = kind === 'pnga' ? '_alpha' : kind === 'pngl' ? '_layers' : '';
      const name = resolveBaseName() + rangeSuffix() + suffix + '_png.zip';
      emit({ phase: 'save', engineMsg: '保存中…' });
      const place = await saveFileSmart(blob, name, 'application/zip');
      finished = true;
      return { ok: true, kind, name, bytes: blob.size, place: place.place, path: place.path, displayPath: place.displayPath, blob };
    }

    /* ---------------- MP4 ---------------- */
    if (cap.path === 'none') {
      throw new Error('此设备既没有 WebCodecs 也没有 MediaRecorder，无法导出视频。可改用「导出 PNG 序列」。');
    }

    /* --- 通路 2：MediaRecorder 实时录制（无 WebCodecs 时的兜底）--- */
    if (cap.path === 'mediarecorder') {
      const mime = cap.recorderMime || 'video/webm';
      const r = await exportWithMediaRecorder({
        plan,
        project: proj,
        audio: project.includeAudio !== false ? state.audio : null,
        onProgress,
        signal,
        range,
        mime,
        fps: plan.fps || proj.fps || 30,
      });
      const name = resolveBaseName() + rangeSuffix() + '.' + r.ext;
      emit({ phase: 'save', engineMsg: '保存中…' });
      const place: SaveOutcome = await saveFileSmart(r.blob, name, r.mime);
      finished = true;
      emit({ phase: 'done', ratio: 1, frame: totalFrames, totalFrames, engineMsg: '' });
      return {
        ok: true,
        kind,
        name,
        bytes: r.blob.size,
        codec: r.codec,
        audio: r.audio ?? null,
        place: place.place,
        path: place.path,
        displayPath: place.displayPath,
        blob: r.blob,
        realtime: true,
        ext: r.ext,
        audioWanted: r.audioWanted,
      };
    }

    /* --- 通路 1：WebCodecs（首选，按帧快速编码）--- */
    // 流式：先取写盘目标（用户手势后立即打开，避免 await 链丢失用户激活）
    let fileWritable: unknown = null;
    let streamTargetName = '';
    if (streaming) {
      try {
        const target = await host!.pickSaveTarget(resolveBaseName() + rangeSuffix() + '.mp4', 'video/mp4');
        if (target) {
          fileWritable = await target.createWritable();
          streamTargetName = target.name;
        }
      } catch (err) {
        /* ★ 只有**用户主动取消**才中止整个导出。
           旧实现 `if (isAbort(err)) throw err;` 会把宿主保存接口不可用时的
           合成 AbortError（见 core/host.js pickSaveTarget）也当成用户取消 →
           导出在开始编码前就崩（真机实测：进度浮层闪一下、无导出）。
           其余情况一律回退到 BlockStore（多占内存，但不失败）。 */
        if (userCancelled) throw err;
        fileWritable = null;
      }
    }

    const r = await J.exportMP4({
      plan,
      project: proj,
      audio: project.includeAudio !== false ? state.audio : null,
      quality: project.quality || 'high',
      onProgress,
      signal,
      range,
      file: fileWritable || undefined,
    });

    const name = resolveBaseName() + rangeSuffix() + '.mp4';
    let place: SaveOutcome = { place: 'declined', name };
    let bytes = 0;
    if (r.blob) {
      bytes = r.blob.size;
      emit({ phase: 'save', engineMsg: '保存中…' });
      place = await saveFileSmart(r.blob, name, 'video/mp4');
    } else if (streamTargetName) {
      place = { place: 'saf', name, path: streamTargetName, displayPath: streamTargetName };
    }

    // 音频降级：Opus 或无法编码 → 另存 WAV（复用引擎 J.audioWav）
    let audioWav = false;
    const wantAudio = project.includeAudio !== false;
    if (wantAudio && r.audioWanted && r.audio !== 'aac' && state.audio?.buffer) {
      try {
        const span = J.exportSpan(plan, range);
        const wav = J.audioWav(state.audio.buffer, span.dur, span.t0);
        await saveFileSmart(wav, resolveBaseName() + rangeSuffix() + '_audio.wav', 'audio/wav', {
          allowShare: false,
        });
        audioWav = true;
      } catch {
        /* 忽略 */
      }
    }

    finished = true;
    emit({ phase: 'done', ratio: 1, frame: totalFrames, totalFrames, engineMsg: '' });
    return {
      ok: true,
      kind,
      name,
      bytes,
      codec: r.codec,
      audio: r.audio ?? null,
      place: place.place,
      path: place.path,
      displayPath: place.displayPath,
      audioWav,
      blob: r.blob,
    };
  } catch (err) {
    /* ★ 取消 vs 失败：只看「是否用户点了取消」，不看异常名字。
       旧实现仅凭 err.name==='AbortError' 判定 → 任何**非用户发起**的中止
       （WebView 回收、宿主中止、引擎内部 abort 等）都会被误判成「用户取消」，
       于是 runExport 返回 {cancelled:true}，上层静默 return —— 用户看到的就是
       「进度浮层闪一下就没了、没有导出、也没有任何错误」。 */
    const raw = toRawError(err, signal.aborted, userCancelled);
    if (signal.aborted || isAbort(err)) {
      if (userCancelled) {
        return { ok: false, kind, cancelled: true, error: '已取消', rawError: raw };
      }
      // 非用户主动的中止：显式报错（附原始诊断），绝不静默。
      return {
        ok: false,
        kind,
        error: `导出被意外中止（并非你点了「取消」）：${raw.name}: ${raw.message}`,
        rawError: raw,
      };
    }
    return { ok: false, kind, error: raw.message || '导出失败', rawError: raw };
  } finally {
    clearInterval(stallTimer);
    try {
      if (wakeSentinel) await wakeSentinel.release();
    } catch {
      /* 忽略 */
    }
    wakeSentinel = null;
    try {
      app.actions.endExport?.();
    } catch {
      /* 忽略 */
    }
    currentAbort = null;
    userCancelled = false;
    void finished;
  }
}
