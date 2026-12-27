/**
 * src/features/foliaOrigSettings.ts —— 原版 Folia 可调项（手机端，与桌面端 folia-orig-settings.js 同语义）
 * ---------------------------------------------------------------------------
 * 把原版 ObsBrowserSourceApp 消费的 config 字段做成可持久化设置（localStorage：
 * jz.foliaOrig.settings.v1），在 FoliaOrigFrame 推 config 之前 apply 进去。
 *
 * 字段来源：原版 0.7.23 构建产物（core/folia-orig/assets/bootstrap-*.js 的 Pje / nv）
 * 与桌面端 desktop/renderer/folia-orig-settings.js 的 DEFAULTS / apply() 一一对应：
 *   · 歌词动画不透明度 / 字号 / 静态模式 / 日间亮色
 *   · 底部字幕（显示开关 = 透明度归 0；透明度 / 缩放 / 内容模式 / 光晕 / 未唱模糊 …）
 *   · 顶部和声字幕
 *   · 背景类型 common / latent（隐现动态着色器）/ monet / nomand / sora + 各自参数
 * 本文件不碰 DOM（除 localStorage），apply 是纯函数。
 */

export type OrigSettingValue = number | boolean | string;

export interface OrigSettingsState {
  /* 歌词动画 / 全局 */
  visualizerOpacity: number;
  lyricsFontScale: number;
  staticMode: boolean;
  isDaylight: boolean;
  /* 底部字幕 */
  showBottomSubtitle: boolean;
  subtitleOverlayOpacity: number;
  subtitleFontScale: number;
  subtitleContentMode: string;
  showSubtitleTranslation: boolean;
  hideTranslationSubtitle: boolean;
  subtitleOverlayBackground: boolean;
  subtitleUpcomingLyricsBlur: boolean;
  /* 和声字幕 */
  showHarmonySubtitle: boolean;
  harmonySubtitleBackground: boolean;
  /* 背景 */
  backgroundMode: string;
  transparentBackground: boolean;
  commonOpacity: number;
  useCoverColorBg: boolean;
  disableGeometricBackground: boolean;
  disableVignette: boolean;
  soraBlank: boolean;
  /* 隐现（latent 动态着色器） */
  latentDisplayMode: string;
  latentColorSource: string;
  latentDynamicOnlyInPlayer: boolean;
  latentEnhancedBeatResponse: boolean;
  latentDitheringSpeed: number;
  latentDitheringAudioSpeed: number;
  latentDitheringSize: number;
  latentDitheringOpacity: number;
  latentMeshSpeed: number;
  latentMeshAudioSpeed: number;
  latentMeshDistortion: number;
  latentMeshSwirl: number;
  latentOverlayEnabled: boolean;
  latentOverlayOpacity: number;
}

export const ORIG_SETTINGS_KEY = 'jz.foliaOrig.settings.v1';

/** 默认值 = 原版默认 + 桌面端「OBS 嵌入层」的取舍（latent 动态背景默认即动态）。 */
export const ORIG_SETTINGS_DEFAULTS: OrigSettingsState = {
  visualizerOpacity: 1,
  lyricsFontScale: 1,
  staticMode: false,
  isDaylight: false,

  showBottomSubtitle: true,
  subtitleOverlayOpacity: 1,
  subtitleFontScale: 1,
  subtitleContentMode: 'translation',
  showSubtitleTranslation: true,
  hideTranslationSubtitle: false,
  subtitleOverlayBackground: true,
  subtitleUpcomingLyricsBlur: true,

  showHarmonySubtitle: true,
  harmonySubtitleBackground: true,

  backgroundMode: 'latent',
  transparentBackground: false,
  commonOpacity: 0.75,
  useCoverColorBg: false,
  disableGeometricBackground: false,
  disableVignette: false,
  soraBlank: false,

  latentDisplayMode: 'both',
  latentColorSource: 'cover-theme',
  latentDynamicOnlyInPlayer: false,
  latentEnhancedBeatResponse: true,
  latentDitheringSpeed: 0.1,
  latentDitheringAudioSpeed: 1.2,
  latentDitheringSize: 2.5,
  latentDitheringOpacity: 0.55,
  latentMeshSpeed: 0.3,
  latentMeshAudioSpeed: 2,
  latentMeshDistortion: 0.8,
  latentMeshSwirl: 0.1,
  latentOverlayEnabled: true,
  latentOverlayOpacity: 0.35,
};

/** 每个字段的可调范围与类型（normalize / apply 共用；UI 也读它） */
export interface NumSpec { kind: 'range'; min: number; max: number; step: number; def: number }
export interface CheckSpec { kind: 'check'; def: boolean }
export interface SelectSpec { kind: 'select'; options: string[]; def: string }
export type FieldSpec = NumSpec | CheckSpec | SelectSpec;

export const ORIG_SETTINGS_SPEC: Record<keyof OrigSettingsState, FieldSpec> = {
  visualizerOpacity: { kind: 'range', min: 0.2, max: 1, step: 0.05, def: 1 },
  lyricsFontScale: { kind: 'range', min: 0.85, max: 1.4, step: 0.05, def: 1 },
  staticMode: { kind: 'check', def: false },
  isDaylight: { kind: 'check', def: false },
  showBottomSubtitle: { kind: 'check', def: true },
  subtitleOverlayOpacity: { kind: 'range', min: 0.2, max: 1, step: 0.05, def: 1 },
  subtitleFontScale: { kind: 'range', min: 0.85, max: 1.4, step: 0.05, def: 1 },
  subtitleContentMode: { kind: 'select', options: ['translation', 'romanization', 'both', 'none'], def: 'translation' },
  showSubtitleTranslation: { kind: 'check', def: true },
  hideTranslationSubtitle: { kind: 'check', def: false },
  subtitleOverlayBackground: { kind: 'check', def: true },
  subtitleUpcomingLyricsBlur: { kind: 'check', def: true },
  showHarmonySubtitle: { kind: 'check', def: true },
  harmonySubtitleBackground: { kind: 'check', def: true },
  backgroundMode: { kind: 'select', options: ['common', 'latent', 'monet', 'nomand', 'sora'], def: 'latent' },
  transparentBackground: { kind: 'check', def: false },
  commonOpacity: { kind: 'range', min: 0, max: 1, step: 0.05, def: 0.75 },
  useCoverColorBg: { kind: 'check', def: false },
  disableGeometricBackground: { kind: 'check', def: false },
  disableVignette: { kind: 'check', def: false },
  soraBlank: { kind: 'check', def: false },
  latentDisplayMode: { kind: 'select', options: ['both', 'dithering', 'mesh'], def: 'both' },
  latentColorSource: { kind: 'select', options: ['cover-theme', 'cover-only'], def: 'cover-theme' },
  latentDynamicOnlyInPlayer: { kind: 'check', def: false },
  latentEnhancedBeatResponse: { kind: 'check', def: true },
  latentDitheringSpeed: { kind: 'range', min: 0, max: 2, step: 0.05, def: 0.1 },
  latentDitheringAudioSpeed: { kind: 'range', min: 0, max: 2, step: 0.05, def: 1.2 },
  latentDitheringSize: { kind: 'range', min: 0.5, max: 8, step: 0.1, def: 2.5 },
  latentDitheringOpacity: { kind: 'range', min: 0, max: 1, step: 0.05, def: 0.55 },
  latentMeshSpeed: { kind: 'range', min: 0, max: 2, step: 0.05, def: 0.3 },
  latentMeshAudioSpeed: { kind: 'range', min: 0, max: 2, step: 0.05, def: 2 },
  latentMeshDistortion: { kind: 'range', min: 0, max: 2, step: 0.05, def: 0.8 },
  latentMeshSwirl: { kind: 'range', min: 0, max: 1, step: 0.05, def: 0.1 },
  latentOverlayEnabled: { kind: 'check', def: true },
  latentOverlayOpacity: { kind: 'range', min: 0, max: 1, step: 0.05, def: 0.35 },
};

function num(v: unknown, min: number, max: number, def: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

/** 把任意输入整理成合法的设置对象（缺省补默认、越界夹回、非法选项回落默认） */
export function normalizeOrigSettings(raw: unknown): OrigSettingsState {
  const out = { ...ORIG_SETTINGS_DEFAULTS } as unknown as Record<string, OrigSettingValue>;
  if (!raw || typeof raw !== 'object') return out as unknown as OrigSettingsState;
  const src = raw as Record<string, unknown>;
  for (const k of Object.keys(ORIG_SETTINGS_SPEC) as Array<keyof OrigSettingsState>) {
    if (!(k in src)) continue;
    const spec = ORIG_SETTINGS_SPEC[k];
    const v = src[k];
    if (spec.kind === 'check') out[k] = !!v;
    else if (spec.kind === 'select') { if (spec.options.indexOf(String(v)) >= 0) out[k] = String(v); }
    else out[k] = num(v, spec.min, spec.max, spec.def);
  }
  return out as unknown as OrigSettingsState;
}

let state: OrigSettingsState = ORIG_SETTINGS_DEFAULTS;
let loaded = false;
const subs = new Set<() => void>();

function persist(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ORIG_SETTINGS_KEY, JSON.stringify(state));
  } catch {
    /* 隐私模式 / 配额：仅内存生效 */
  }
}

/** 首次使用时从 localStorage 读入（幂等） */
export function loadOrigSettings(): OrigSettingsState {
  if (loaded) return state;
  loaded = true;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ORIG_SETTINGS_KEY) : null;
    state = normalizeOrigSettings(raw ? JSON.parse(raw) : null);
  } catch {
    state = { ...ORIG_SETTINGS_DEFAULTS };
  }
  return state;
}

export function getOrigSettings(): OrigSettingsState {
  return loaded ? state : loadOrigSettings();
}

export function subscribeOrigSettings(fn: () => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

function commit(next: OrigSettingsState): void {
  state = next;
  persist();
  for (const fn of Array.from(subs)) { try { fn(); } catch { /* 忽略单个订阅者异常 */ } }
}

export function setOrigSetting<K extends keyof OrigSettingsState>(key: K, value: OrigSettingsState[K]): void {
  const cur = getOrigSettings();
  if (cur[key] === value) return;
  commit({ ...cur, [key]: value });
}

export function resetOrigSettings(): void {
  commit({ ...ORIG_SETTINGS_DEFAULTS });
}

/** 与默认不同的项数（0 = 全默认；UI 用来显示「已改 N 项」） */
export function origSettingsDirtyCount(s: OrigSettingsState = getOrigSettings()): number {
  let n = 0;
  for (const k of Object.keys(ORIG_SETTINGS_DEFAULTS) as Array<keyof OrigSettingsState>) {
    if (s[k] !== ORIG_SETTINGS_DEFAULTS[k]) n++;
  }
  return n;
}

/**
 * 把设置合并进 FoliaOrigFrame 构造的 cfg（原地修改并返回）。
 * 字段名严格对应原版 ObsBrowserSourceApp(Pje) 消费的 config —— 与桌面端 apply() 完全一致。
 */
export function applyOrigSettings<T extends Record<string, unknown>>(cfg: T, s: OrigSettingsState = getOrigSettings()): T {
  const c = cfg as Record<string, any>;
  /* 歌词动画 / 全局 */
  c.visualizerOpacity = num(s.visualizerOpacity, 0.2, 1, 1);
  c.lyricsFontScale = num(s.lyricsFontScale, 0.85, 1.4, 1);
  c.staticMode = !!s.staticMode;
  c.isDaylight = !!s.isDaylight;
  /* 底部字幕覆盖层（VisualizerSubtitleOverlay） */
  c.subtitleFontScale = num(s.subtitleFontScale, 0.85, 1.4, 1);
  c.subtitleContentMode = s.subtitleContentMode;
  c.showSubtitleTranslation = !!s.showSubtitleTranslation;
  c.hideTranslationSubtitle = !!s.hideTranslationSubtitle;
  c.subtitleOverlayBackground = !!s.subtitleOverlayBackground;
  c.subtitleUpcomingLyricsBlur = !!s.subtitleUpcomingLyricsBlur;
  /* 底部字幕开关：原版 OBS 的 showText 写死 true，所以用透明度 0 隐藏 */
  c.subtitleOverlayOpacity = s.showBottomSubtitle ? num(s.subtitleOverlayOpacity, 0.2, 1, 1) : 0;
  /* 顶部和声字幕 */
  c.showHarmonySubtitle = !!s.showHarmonySubtitle;
  c.harmonySubtitleBackground = !!s.harmonySubtitleBackground;
  /* 背景（background 条目：common / latent / sora …） */
  const bg: Record<string, any> = c.background && typeof c.background === 'object' ? c.background : {};
  bg.mode = s.backgroundMode;
  bg.transparent = !!s.transparentBackground;
  bg.common = {
    opacity: num(s.commonOpacity, 0, 1, 0.75),
    useCoverColorBg: !!s.useCoverColorBg,
    disableGeometricBackground: !!s.disableGeometricBackground,
    disableVignette: !!s.disableVignette,
  };
  if (s.backgroundMode === 'latent') {
    bg.latent = {
      tuning: {
        displayMode: s.latentDisplayMode,
        colorSource: s.latentColorSource,
        dynamicOnlyInPlayer: !!s.latentDynamicOnlyInPlayer,
        enhancedBeatResponse: !!s.latentEnhancedBeatResponse,
        ditheringSpeed: num(s.latentDitheringSpeed, 0, 2, 0.1),
        ditheringAudioSpeed: num(s.latentDitheringAudioSpeed, 0, 2, 1.2),
        ditheringSize: num(s.latentDitheringSize, 0.5, 8, 2.5),
        ditheringOpacity: num(s.latentDitheringOpacity, 0, 1, 0.55),
        meshSpeed: num(s.latentMeshSpeed, 0, 2, 0.3),
        meshAudioSpeed: num(s.latentMeshAudioSpeed, 0, 2, 2),
        meshDistortion: num(s.latentMeshDistortion, 0, 2, 0.8),
        meshSwirl: num(s.latentMeshSwirl, 0, 1, 0.1),
        overlayEnabled: !!s.latentOverlayEnabled,
        overlayOpacity: num(s.latentOverlayOpacity, 0, 1, 0.35),
      },
    };
  } else if (bg.latent) {
    delete bg.latent;
  }
  if (s.backgroundMode === 'sora') bg.sora = { tuning: { blank: !!s.soraBlank } };
  else if (bg.sora) delete bg.sora;
  c.background = bg;
  return cfg;
}

/** 影响 config 签名的设置子集（变化即要重推 config） */
export function origSettingsSignature(s: OrigSettingsState = getOrigSettings()): string {
  return JSON.stringify([
    s.visualizerOpacity, s.lyricsFontScale, s.staticMode, s.isDaylight, s.showBottomSubtitle, s.subtitleOverlayOpacity,
    s.subtitleFontScale, s.subtitleContentMode, s.showSubtitleTranslation, s.hideTranslationSubtitle, s.subtitleOverlayBackground,
    s.subtitleUpcomingLyricsBlur, s.showHarmonySubtitle, s.harmonySubtitleBackground, s.backgroundMode, s.transparentBackground,
    s.commonOpacity, s.useCoverColorBg, s.disableGeometricBackground, s.disableVignette, s.soraBlank, s.latentDisplayMode,
    s.latentColorSource, s.latentDynamicOnlyInPlayer, s.latentEnhancedBeatResponse, s.latentDitheringSpeed, s.latentDitheringAudioSpeed,
    s.latentDitheringSize, s.latentDitheringOpacity, s.latentMeshSpeed, s.latentMeshAudioSpeed, s.latentMeshDistortion,
    s.latentMeshSwirl, s.latentOverlayEnabled, s.latentOverlayOpacity,
  ]);
}
