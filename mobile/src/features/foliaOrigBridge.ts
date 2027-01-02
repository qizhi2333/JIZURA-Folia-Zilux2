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
  offset?: number;
  buffer?: {
    sampleRate: number;
    numberOfChannels?: number;
    length?: number;
    getChannelData: (channel: number) => Float32Array | number[];
  } | null;
}

/* ---------------------------------------------------------------------------
 * 音频帧纯计算（与 desktop/renderer/folia-orig-renderer.js 保持完全一致）
 * 原版 Folia 量纲说明：
 *   - ObsBrowserSourceApp 收到 audio 事件后执行 new Uint8Array(nextAudio.spectrum)，
 *     若传 0..1 小数会被截断成 0/1，全部低于原版 noiseFloor（16~28），频谱恒为 0；
 *   - 原版原生链路里 audioPower / bands 同样来自 AnalyserNode.getByteFrequencyData
 *     （0..255），消费方按 value / 255 或 [10, 200] 映射。
 * 因此这里 spectrum（64 段整数）、audioPower、bands 一律按 0..255 量纲输出。
 * ------------------------------------------------------------------------- */
const FOLIA_FFT_N = 2048;
const FOLIA_F_MIN = 30;
const FOLIA_F_MAX = 16000;
const FOLIA_DB_MIN = -80;
const FOLIA_DB_MAX = -12;
/* 低于 30 的能量不送原版（原版 noiseFloor 为 16~28，避免无效底噪触发视觉响应） */
const FOLIA_MIN_VISIBLE = 30;

const foliaFftRev = new Uint32Array(FOLIA_FFT_N);
const foliaFftCos = new Float64Array(FOLIA_FFT_N / 2);
const foliaFftSin = new Float64Array(FOLIA_FFT_N / 2);
const foliaWin = new Float64Array(FOLIA_FFT_N);
let foliaSumW2 = 0;
const foliaScratchRe = new Float64Array(FOLIA_FFT_N);
const foliaScratchIm = new Float64Array(FOLIA_FFT_N);
for (let i = 0; i < FOLIA_FFT_N; i++) {
  let x = i;
  let r = 0;
  for (let b = 0; b < 11; b++) {
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  foliaFftRev[i] = r;
}
for (let k = 0; k < FOLIA_FFT_N / 2; k++) {
  const ang = (-2 * Math.PI * k) / FOLIA_FFT_N;
  foliaFftCos[k] = Math.cos(ang);
  foliaFftSin[k] = Math.sin(ang);
}
for (let w = 0; w < FOLIA_FFT_N; w++) {
  const v = 0.5 - 0.5 * Math.cos((2 * Math.PI * w) / (FOLIA_FFT_N - 1));
  foliaWin[w] = v;
  foliaSumW2 += v * v;
}

/* 五个能量分组，对齐原版 20-150 / 150-400 / 400-1200 / 1200-3500 / 3500-16000 Hz */
const foliaGroupRanges: Array<[number, number]> = ((): Array<[number, number]> => {
  const edges = [0, 150, 400, 1200, 3500, FOLIA_F_MAX + 1];
  const ranges: Array<[number, number]> = [];
  for (let g = 0; g < 5; g++) {
    let s = -1;
    let e = -1;
    for (let i = 0; i < 64; i++) {
      const f = FOLIA_F_MIN * Math.pow(FOLIA_F_MAX / FOLIA_F_MIN, i / 63);
      if (f >= edges[g] && f < edges[g + 1]) {
        if (s < 0) s = i;
        e = i;
      }
    }
    if (s < 0) {
      s = g * 13;
      e = Math.min(63, s + 12);
    }
    ranges.push([s, e]);
  }
  return ranges;
})();

function foliaClamp01(v: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1 ? 1 : n;
}

function foliaToByteLevel(level255: number): number {
  const v = Math.round(level255);
  if (v < FOLIA_MIN_VISIBLE) return 0;
  return v > 255 ? 255 : v;
}

interface FoliaBands {
  bass: number;
  lowMid: number;
  mid: number;
  vocal: number;
  treble: number;
}

function foliaBandsFromSpec(spec: number[]): FoliaBands {
  const out: FoliaBands = { bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 };
  const keys: Array<keyof FoliaBands> = ['bass', 'lowMid', 'mid', 'vocal', 'treble'];
  for (let g = 0; g < 5; g++) {
    const r = foliaGroupRanges[g];
    let sum = 0;
    let n = 0;
    for (let i = r[0]; i <= r[1]; i++) {
      sum += spec[i] || 0;
      n++;
    }
    out[keys[g]] = n ? Math.round(sum / n) : 0;
  }
  return out;
}

interface FoliaPcmChannels {
  channels: Array<Float32Array | number[]>;
  sampleRate: number;
  length: number;
}

/* 声道数据缓存：同一个 AudioBuffer 的 getChannelData 只取一次引用 */
let foliaPcmCache: { buffer: NonNullable<AudioBufLike['buffer']>; value: FoliaPcmChannels } | null = null;

function foliaGetChannels(buffer: NonNullable<AudioBufLike['buffer']>): FoliaPcmChannels | null {
  if (foliaPcmCache && foliaPcmCache.buffer === buffer) return foliaPcmCache.value;
  let nCh = Math.floor(Number(buffer.numberOfChannels) || 1);
  nCh = Math.max(1, Math.min(8, nCh));
  const chans: Array<Float32Array | number[]> = [];
  let len = Number(buffer.length) || 0;
  for (let c = 0; c < nCh; c++) {
    try {
      const data = buffer.getChannelData(c);
      if (!data || typeof data.length !== 'number') continue;
      chans.push(data);
      if (!len || data.length < len) len = data.length;
    } catch {
      break;
    }
  }
  if (!chans.length) return null;
  const value: FoliaPcmChannels = {
    channels: chans,
    sampleRate: Number(buffer.sampleRate) || 48000,
    length: len,
  };
  foliaPcmCache = { buffer, value };
  return value;
}

function foliaComputePcmSpectrum(pcm: FoliaPcmChannels, bufferTime: number): { rawLevels: number[]; rms: number } {
  const sr = pcm.sampleRate > 0 ? pcm.sampleRate : 48000;
  const n = FOLIA_FFT_N;
  const half = n / 2;
  const chans = pcm.channels;
  const nCh = chans.length;
  const len = pcm.length;
  const center = Math.round((Number(bufferTime) || 0) * sr);
  const start = center - half;
  const re = foliaScratchRe;
  const im = foliaScratchIm;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const idx = start + i;
    let acc = 0;
    if (idx >= 0 && idx < len) {
      for (let c = 0; c < nCh; c++) acc += Number(chans[c][idx]) || 0;
      acc /= nCh;
    }
    sumSq += acc * acc;
    re[i] = acc * foliaWin[i];
    im[i] = 0;
  }
  const rms = Math.sqrt(sumSq / n);
  if (rms < 0.0008 || len <= 0) return { rawLevels: new Array<number>(64).fill(0), rms: 0 };

  /* 原地基-2 FFT（蝶形因子查表） */
  for (let a = 0; a < n; a++) {
    const j = foliaFftRev[a];
    if (j > a) {
      const tr0 = re[a];
      re[a] = re[j];
      re[j] = tr0;
      const ti0 = im[a];
      im[a] = im[j];
      im[j] = ti0;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const halfSize = size >> 1;
    const step = n / size;
    for (let base = 0; base < n; base += size) {
      let tw = 0;
      for (let m = 0; m < halfSize; m++, tw += step) {
        const p = base + m;
        const q = p + halfSize;
        const wr = foliaFftCos[tw];
        const wi = foliaFftSin[tw];
        const xr = re[q];
        const xi = im[q];
        const tr = xr * wr - xi * wi;
        const ti = xr * wi + xi * wr;
        re[q] = re[p] - tr;
        im[q] = im[p] - ti;
        re[p] += tr;
        im[p] += ti;
      }
    }
  }

  const normScale = 4 / (foliaSumW2 * foliaSumW2);
  const binHz = sr / n;
  const nyquist = sr * 0.5;
  const rawLevels: number[] = new Array<number>(64);
  for (let b = 0; b < 64; b++) {
    const f = FOLIA_F_MIN * Math.pow(FOLIA_F_MAX / FOLIA_F_MIN, b / 63);
    let k0 = Math.max(1, Math.round((f / Math.pow(2, 0.28)) / binHz));
    let k1 = Math.max(k0, Math.round((f * Math.pow(2, 0.28)) / binHz));
    if (k0 > half) k0 = half;
    if (k1 > half) k1 = half;
    let ps = 0;
    for (let k = k0; k <= k1; k++) ps += re[k] * re[k] + im[k] * im[k];
    const meanSq = ps / Math.max(1, k1 - k0 + 1);
    const amp = Math.sqrt(meanSq * normScale);
    /* 奈奎斯特以上的频段直接给 0（例如低采样率 buffer 不会虚增 15kHz 能量） */
    if (f > nyquist) {
      rawLevels[b] = 0;
      continue;
    }
    const db = 20 * Math.log10(amp > 1e-7 ? amp : 1e-7);
    const level = ((db - FOLIA_DB_MIN) / (FOLIA_DB_MAX - FOLIA_DB_MIN)) * 255;
    rawLevels[b] = Math.max(0, Math.min(255, level));
  }
  return { rawLevels, rms };
}

/* 纯函数缓存：同一 AudioBuffer + 30fps 时间桶 + 播放态下重复调用直接复用 PCM 计算结果 */
let foliaFrameCache: {
  buffer: AudioBufLike['buffer'] | null;
  energy: AudioBufLike['energy'] | null;
  key: string;
  value: { rawLevels: number[]; p: number };
} | null = null;

/**
 * 从 JIZURA 的音频分析结果推原版要的 audioPower / bands / spectrum[64]。
 * 全部字段均为 0..255 量纲（原版 new Uint8Array(spectrum) 后 noiseFloor 为 16~28，
 * 0..1 小数会被截断导致频谱全 0；audioPower / bands 原版同样按 0..255 消费）。
 * 有 buffer 时读取真实 PCM 做多频段能量计算；无 buffer 但有 energy 时按 energy 给
 * 随频段轻微衰减的形状；未载入音频且无 energy 时返回全 0（静音不造假跳动）；
 * 暂停时按同一时刻 PCM 给出 0.35 倍低幅静态值，不随时间假跳。
 */
export function buildAudio(t: number, audio: AudioBufLike | null, playing: boolean, now?: number): Record<string, unknown> {
  const au = audio || null;
  const tt = Number.isFinite(t) && t > 0 ? t : 0;
  const sentAtMs = now == null ? Date.now() : now;
  const isPaused = playing === false;
  const energy = au ? au.energy : undefined;
  const rate = au ? Number(au.energyRate) || 0 : 0;
  const hasEnergy = !!(energy && typeof energy.length === 'number' && energy.length > 0 && rate > 0);
  let p = 0;
  if (hasEnergy) {
    const eIdx = Math.max(0, Math.min((energy as ArrayLike<number>).length - 1, Math.floor(tt * rate)));
    p = foliaClamp01(Number((energy as ArrayLike<number>)[eIdx]) || 0);
  }
  const buffer = au && au.buffer ? au.buffer : null;
  const canPcm = !!(buffer && typeof buffer.getChannelData === 'function' && Number(buffer.sampleRate) > 0);

  /* 未载入音频（无 buffer 且无有效 energy）时输出全 0，绝不造假正弦 */
  if (!canPcm && !hasEnergy) {
    return {
      audioPower: 0,
      bands: { bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 },
      spectrum: new Array<number>(64).fill(0),
      sentAtMs,
    };
  }

  const offsetVal = au && au.offset ? Number(au.offset) || 0 : 0;
  const cacheKey = `${Math.round(tt * 30)}|${offsetVal}|${isPaused ? 1 : 0}|${hasEnergy ? p.toFixed(4) : 'rms'}`;
  let rawLevels: number[] | null = null;
  let cachedP = p;
  if (
    foliaFrameCache &&
    foliaFrameCache.key === cacheKey &&
    foliaFrameCache.buffer === (canPcm ? buffer : null) &&
    foliaFrameCache.energy === (hasEnergy ? energy : null)
  ) {
    rawLevels = foliaFrameCache.value.rawLevels;
    cachedP = foliaFrameCache.value.p;
  } else {
    if (canPcm && buffer) {
      const pcm = foliaGetChannels(buffer);
      if (pcm) {
        const pcmRes = foliaComputePcmSpectrum(pcm, tt - offsetVal);
        rawLevels = pcmRes.rawLevels;
        /* 有 energy 时用 energy 索引出的整体能量 p，否则用 PCM RMS 估计 */
        if (!hasEnergy) cachedP = foliaClamp01(pcmRes.rms * 1.8);
      }
    }
    if (!rawLevels) {
      /* 无可用 PCM（例如越界/空 buffer）但有 energy：按 energy 给随频段轻微衰减的频谱形状 */
      rawLevels = new Array<number>(64);
      for (let s = 0; s < 64; s++) {
        rawLevels[s] = cachedP * (0.92 - 0.28 * (s / 63)) * 255;
      }
    }
    foliaFrameCache = {
      buffer: canPcm ? buffer : null,
      energy: hasEnergy ? energy : null,
      key: cacheKey,
      value: { rawLevels, p: cachedP },
    };
  }

  const spec = new Array<number>(64);
  for (let i = 0; i < 64; i++) {
    const lv = rawLevels[i] * (isPaused ? 0.35 : 1);
    spec[i] = foliaToByteLevel(lv);
  }
  const bands = foliaBandsFromSpec(spec);
  const audioPower = Math.round(foliaClamp01(cachedP * (isPaused ? 0.35 : 1)) * 255);
  return {
    audioPower,
    bands,
    spectrum: spec,
    sentAtMs,
  };
}

/** 给单测 / 调试用：零频谱常量 */
export const EMPTY_SPECTRUM: readonly number[] = new Array<number>(64).fill(0);
