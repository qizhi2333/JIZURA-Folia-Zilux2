/**
 * src/features/foliaOrigBridge.ts —— 手机端驱动原版 Folia 的「数据翻译层」
 * ---------------------------------------------------------------------------
 * 与桌面端 desktop/renderer/folia-orig-renderer.js 同源：把 JIZURA 的项目 / 歌词 /
 * 主题 / 时间 / 音频能量，翻译成原版 Folia「OBS 浏览器源」接受的三类消息：
 *
 *     config  整份播放配置：歌词行(逐词时间) + 主题 + 模式 + 调色板 + 种子 + 暂停态
 *     clock   时间轴：currentTime / duration / PLAYING|PAUSED
 *     audio   能量：audioPower + bands + 64 段 spectrum（原版会 new Uint8Array(spectrum)）
 *
 * 桌面端走本地 SSE（127.0.0.1 + EventSource）；手机端没有 Node 服务，改成同源 iframe
 * + postMessage（见 features/FoliaOrigFrame.tsx 与 public/folia-orig-shim/obs-shim.js）。
 * 本文件是纯函数，不碰 DOM，不依赖 React，方便被 tsc 与单测直接验证。
 */

/* ---------------------------------------------------------------------------
 * 原版 0.7.23 构建里的 15 个内建模式 + 旧版 20 模式别名
 * ------------------------------------------------------------------------- */
export const FOLIA_ORIG_MODES: string[] = [
  'sonnet', 'tempera', 'lumiere', 'hanabi', 'pendolo', 'diorama', 'partita', 'cadenza',
  'cappella', 'claddagh', 'fume', 'monet', 'classic', 'still', 'tilt',
];

/** 旧版自研模式 id → 最接近的原版内建模式 */
export const FOLIA_MODE_ALIAS: Record<string, string> = {
  cinerama: 'sonnet',
  jump: 'tilt',
  miside: 'classic',
  vinyl: 'monet',
  rings: 'pendolo',
};

/** 任意（旧 / 新 / 空）模式 id → 原版一定认识的内建模式 id */
export function resolveOrigMode(id: string | null | undefined): string {
  if (!id) return 'sonnet';
  if (FOLIA_ORIG_MODES.indexOf(id) >= 0) return id;
  const alias = FOLIA_MODE_ALIAS[id];
  if (alias) return alias;
  return 'sonnet';
}

/* ---------------------------------------------------------------------------
 * 类型（只声明用到的字段，避免把 core 的 any 带进类型系统）
 * ------------------------------------------------------------------------- */
export interface OrigWord {
  text: string;
  startTime: number;
  endTime: number;
}
export interface OrigLine {
  id: string;
  words: OrigWord[];
  startTime: number;
  endTime: number;
  fullText: string;
  translation?: string;
  isChorus: boolean;
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** 把一行歌词切成「原版逐词」：CJK 按字，拉丁按空格分词；时间有 wordTimes 用真的，否则均分 */
function buildWords(text: string, start: number, end: number, wordTimes: Array<{ t?: number; d?: number }> | null, chunksIn: string[] | null): OrigWord[] {
  let chunks: string[];
  if (CJK.test(text)) chunks = Array.from(text.replace(/\s+/g, ''));
  else if (chunksIn && chunksIn.length) chunks = chunksIn.slice();
  else chunks = text.split(/\s+/).filter(Boolean);
  if (!chunks.length) chunks = [text];
  const span = Math.max(0.3, end - start);
  const n = chunks.length;
  const out: OrigWord[] = [];
  for (let k = 0; k < n; k++) {
    let ws: number;
    let we: number;
    if (wordTimes && wordTimes.length) {
      const w0 = wordTimes[Math.min(k, wordTimes.length - 1)];
      const w1 = wordTimes[Math.min(k + 1, wordTimes.length - 1)];
      ws = start + Math.max(0, Number(w0 && w0.t) || 0);
      we = Math.min(end, start + Math.max(0, Number(w1 && w1.t) || span));
      if (we <= ws) we = ws + span / n;
    } else {
      ws = start + (span * k) / n;
      we = start + (span * (k + 1)) / n;
    }
    out.push({ text: String(chunks[k] || ''), startTime: ws, endTime: we });
  }
  return out;
}

/** plan.lines（JIZURA 布局后的歌词行）→ 原版 Line[]。跳过间奏行（text 为空）与纯空白行 */
export function linesFromPlan(plan: unknown): OrigLine[] {
  const maybe = plan ? (plan as { lines?: any[] }).lines : null;
  const arr: any[] = Array.isArray(maybe) ? maybe : [];
  const out: OrigLine[] = [];
  for (let i = 0; i < arr.length; i++) {
    const ln = arr[i];
    if (!ln || ln.interlude) continue;
    const text = String(ln.text || '').trim();
    if (!text) continue;
    const start = Number(ln.start) || 0;
    /* end 是「下一行开始」；有 visEnd 用 visEnd（演唱结束），否则 end */
    const rawEnd = Number(ln.visEnd) || Number(ln.end) || start + Math.max(1.5, text.length * 0.18);
    const end = Math.max(start + 0.3, rawEnd);
    const wt = Array.isArray(ln.wordTimes) ? ln.wordTimes : null;
    const chunks = Array.isArray(ln.chunks) ? (ln.chunks as string[]) : null;
    out.push({
      id: 'line-' + i,
      words: buildWords(text, start, end, wt, chunks),
      startTime: start,
      endTime: end,
      fullText: text,
      ...(ln.note ? { translation: String(ln.note) } : {}),
      isChorus: false,
    });
  }
  return out;
}

/** 没有 plan.lines 时（例如歌词刚改、尚未重排）从 project.lyrics 文本粗略构造，保证画面有字 */
export function linesFromRawLyrics(lyrics: unknown): OrigLine[] {
  const raw = String(lyrics || '')
    .split('\n')
    .map((x) => x.replace(/^\[[^\]]+\]/, '').trim())
    .filter(Boolean);
  const out: OrigLine[] = [];
  let t = 0.5;
  for (let i = 0; i < raw.length; i++) {
    const txt = raw[i];
    const dur = Math.max(1.6, txt.length * 0.16);
    out.push({
      id: 'raw-' + i,
      words: buildWords(txt, t, t + dur, null, null),
      startTime: t,
      endTime: t + dur,
      fullText: txt,
      isChorus: false,
    });
    t += dur + 0.2;
  }
  return out;
}

/* ---------------------------------------------------------------------------
 * 主题：从项目当前风格 / Folia 调色板推出原版 Theme
 * ------------------------------------------------------------------------- */
export interface OrigTheme {
  name: string;
  backgroundColor: string;
  primaryColor: string;
  accentColor: string;
  secondaryColor: string;
  fontStyle: string;
  animationIntensity: string;
}

const FALLBACK_SCHEME = { bg: '#0b0b10', fg: '#f5eeea', sub: '#8a8a90', accent: '#f5a50c', accent2: '#4fd1c5' };

export function jizuraTheme(project: any, engine: any): OrigTheme {
  const p = project || {};
  const j = engine || null;
  let scheme = FALLBACK_SCHEME;
  let name = 'JIZURA';
  const st = j && j.STYLES ? j.STYLES[p.style] : null;
  if (st && st.schemes && st.schemes[0]) {
    const sc = st.schemes[0];
    scheme = {
      bg: sc.bg || scheme.bg,
      fg: sc.fg || scheme.fg,
      sub: sc.sub || scheme.sub,
      accent: sc.accent || scheme.accent,
      accent2: sc.accent2 || scheme.accent2,
    };
    name = st.name || name;
  }
  if (p.mode === 'folia' && j && j.FOLIA && j.FOLIA.PALETTES) {
    const pal = j.FOLIA.PALETTES[p.foliaPalette];
    if (pal) {
      scheme = { bg: pal.bg, fg: pal.fg, sub: pal.sub, accent: pal.accent, accent2: pal.accent2 };
      name = pal.name || name;
    }
  }
  return {
    name,
    backgroundColor: scheme.bg || FALLBACK_SCHEME.bg,
    primaryColor: scheme.fg || FALLBACK_SCHEME.fg,
    accentColor: scheme.accent || FALLBACK_SCHEME.accent,
    secondaryColor: scheme.sub || FALLBACK_SCHEME.sub,
    fontStyle: 'sans',
    animationIntensity: 'normal',
  };
}

/* ---------------------------------------------------------------------------
 * 整份 config（与原版 ObsBrowserSourceApp 消费的字段一一对应）
 * ------------------------------------------------------------------------- */
export function buildConfig(opts: {
  lines: OrigLine[];
  modeId: string | null | undefined;
  project: any;
  theme: OrigTheme;
  paused: boolean;
  now?: number;
}): Record<string, unknown> {
  const p = opts.project || {};
  const mode = resolveOrigMode(opts.modeId);
  return {
    activePlaybackContext: 'main',
    stageSource: null,
    hasTrack: opts.lines.length > 0,
    song: { id: 'jizura', name: String(p.title || '') },
    songArtist: String(p.artist || ''),
    songAlbum: '',
    coverUrl: null,
    lyrics: { lines: opts.lines },
    theme: opts.theme,
    subtitleTheme: opts.theme,
    isDaylight: false,
    visualizerMode: mode,
    visualizerTunings: {},
    background: { transparent: false, common: { opacity: 1, useCoverColorBg: false, disableGeometricBackground: false, disableVignette: false } },
    lyricsFontScale: 1,
    subtitleFontScale: 1,
    visualizerOpacity: 1,
    subtitleOverlayOpacity: 1,
    staticMode: false,
    hideTranslationSubtitle: false,
    showSubtitleTranslation: true,
    subtitleContentMode: 'translation',
    showHarmonySubtitle: true,
    harmonySubtitleBackground: true,
    seed: String(p.foliaSeed || p.seed || 1),
    paused: !!opts.paused,
    updatedAt: opts.now == null ? Date.now() : opts.now,
  };
}

/** config 的签名（变了才重发；与原版 X8 哈希的字段集保持一致，含歌词全文与起止） */
export function configSignature(cfg: Record<string, unknown>, lines: OrigLine[]): string {
  let linesSig = '';
  for (let i = 0; i < lines.length && i < 400; i++) {
    linesSig += lines[i].id + ':' + lines[i].startTime.toFixed(2) + ':' + lines[i].endTime.toFixed(2) + ':' + lines[i].fullText + '|';
  }
  const theme = (cfg.theme || {}) as OrigTheme;
  return JSON.stringify([
    cfg.visualizerMode, cfg.seed, lines.length, theme.backgroundColor, theme.primaryColor, theme.accentColor, theme.secondaryColor,
    linesSig, cfg.song, cfg.songArtist, cfg.paused, cfg.background, cfg.visualizerOpacity,
  ]);
}

/* ---------------------------------------------------------------------------
 * clock：时间轴
 * ------------------------------------------------------------------------- */
export function buildClock(t: number, duration: number, playing: boolean, now?: number): Record<string, unknown> {
  const cur = Number.isFinite(t) && t > 0 ? t : 0;
  return {
    currentTime: cur,
    duration: Number.isFinite(duration) && duration > 0 ? duration : Math.max(10, cur),
    playerState: playing ? 'PLAYING' : 'PAUSED',
    sentAtMs: now == null ? Date.now() : now,
    playbackRate: 1,
  };
}

/** clock 签名：按 30fps 量化时间 + 播放状态；相同签名不重发 */
export function clockSignature(t: number, playing: boolean): string {
  return Math.round(Math.max(0, Number(t) || 0) * 30) + '|' + (playing ? 1 : 0);
}

/* ---------------------------------------------------------------------------
 * audio：能量 + 64 段频谱
 * ------------------------------------------------------------------------- */
export interface AudioBufLike {
  energy?: Float32Array | number[];
  energyRate?: number;
  duration?: number;
  beats?: number[];
  bpm?: number;
}

const ZERO_SPEC = new Array<number>(64).fill(0);

/**
 * 从 JIZURA 的音频分析结果推原版要的 audioPower / bands / spectrum[64]。
 * 没载入音频时退化为一条很轻的随时间的呼吸曲线（对齐桌面端 renderer 的做法），
 * 保证原版背景 / 频谱仍有活气，而不是全 0 静止。
 */
export function buildAudio(t: number, audio: AudioBufLike | null, playing: boolean, now?: number): Record<string, unknown> {
  const tt = Math.max(0, Number(t) || 0);
  const hasEnergy = !!(audio && audio.energy && audio.energy.length && audio.energyRate && audio.energyRate > 0);
  let level: number;
  if (hasEnergy) {
    const idx = Math.min(audio!.energy!.length - 1, Math.max(0, Math.floor(tt * (audio!.energyRate as number))));
    const e = Number(audio!.energy![idx]) || 0;
    level = Math.max(0, Math.min(1, e));
  } else {
    level = 0.5 + 0.4 * Math.sin(tt * 3.1);
  }
  /* 原版会 new Uint8Array(t.spectrum)：必须给 64 个数字（0..1） */
  const spec = new Array<number>(64);
  for (let i = 0; i < 64; i++) {
    const k = i / 63;
    const env = 0.35 + 0.65 * Math.cos(k * Math.PI * 0.9);
    const wobble = 0.75 + 0.25 * Math.sin(tt * 2.3 + i * 0.7);
    spec[i] = Math.max(0, Math.min(1, level * env * wobble));
  }
  const p = Math.max(0, Math.min(1, level));
  return {
    audioPower: p,
    bands: { bass: p, lowMid: p * 0.9, mid: p * 0.8, vocal: p, treble: p * 0.7 },
    spectrum: spec,
    sentAtMs: now == null ? Date.now() : now,
  };
}

/** 给单测 / 调试用：零频谱常量 */
export const EMPTY_SPECTRUM: readonly number[] = ZERO_SPEC;
