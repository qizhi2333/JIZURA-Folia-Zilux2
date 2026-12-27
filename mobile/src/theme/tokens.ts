/**
 * src/theme/tokens.ts
 * ---------------------------------------------------------------------------
 * 设计令牌（单一事实来源）—— 与桌面端 `desktop/renderer/theme.css` 同源。
 * 供四处共用：
 *   1. MUI 主题（src/theme/muiTheme.ts）—— 按当前主题取 palette
 *   2. Tailwind（tailwind.config.ts）
 *   3. 运行时 CSS 变量（src/styles/mobile.css 的 :root 与之保持同值）
 *   4. 画布绘制（src/features/timeline.ts 等读不到 CSS 变量，取这里的常量）
 *
 * 配色原则（与桌面端一致）：中性石色 + **唯一**柔和紫强调色；
 * 语义色只保留 danger / ok / warn；不用刺眼的纯饱和冷暖色。
 *
 * ⚠️ 修改颜色时请同时同步 `desktop/renderer/theme.css` 与 `src/styles/mobile.css` 的 :root 块。
 */

export type ThemeMode = 'dark' | 'light';

/** 单套主题的全部颜色令牌。 */
export interface Palette {
  /* 表面 */
  ink: string;
  panel: string;
  raised: string;
  raised2: string;
  line: string;
  line2: string;
  /* 文字 */
  text: string;
  muted: string;
  faint: string;
  /* 强调（唯一色相） */
  amber: string;
  accentSoft: string;
  accentInk: string;
  accentWash: string;
  accentWash2: string;
  /* 兼容旧键名：全部指向强调色系，避免出现第二种色相 */
  cyan: string;
  rose: string;
  /* 语义 */
  danger: string;
  dangerWash: string;
  ok: string;
  warn: string;
  /* 阴影 */
  shadow1: string;
  shadow2: string;
  shadow3: string;
  /* 遮罩 */
  scrim: string;
}

const DARK: Palette = {
  ink: '#17171a',
  panel: '#1e1e22',
  raised: '#26262b',
  raised2: '#313138',
  line: 'rgba(255,255,255,.07)',
  line2: 'rgba(255,255,255,.13)',

  text: '#e8e6e2',
  muted: '#a09d97',
  faint: '#6f6c67',

  amber: '#8b7bf0',
  accentSoft: '#a99dff',
  accentInk: '#17131f',
  accentWash: 'rgba(139,123,240,.14)',
  accentWash2: 'rgba(139,123,240,.26)',
  cyan: '#a99dff',
  rose: '#a99dff',

  danger: '#e0646b',
  dangerWash: 'rgba(224,100,107,.16)',
  ok: '#63b39a',
  warn: '#d9a85b',

  shadow1: '0 1px 2px rgba(0,0,0,.28)',
  shadow2: '0 8px 24px rgba(0,0,0,.34)',
  shadow3: '0 20px 56px rgba(0,0,0,.5)',
  scrim: 'rgba(8,8,10,.58)',
};

const LIGHT: Palette = {
  ink: '#f3f2f0',
  panel: '#ffffff',
  raised: '#f1efec',
  raised2: '#e7e4e0',
  line: 'rgba(24,21,18,.08)',
  line2: 'rgba(24,21,18,.15)',

  text: '#23211f',
  muted: '#6c6862',
  faint: '#9a958d',

  amber: '#6557dd',
  accentSoft: '#7d70e6',
  accentInk: '#ffffff',
  accentWash: 'rgba(101,87,221,.10)',
  accentWash2: 'rgba(101,87,221,.20)',
  cyan: '#7d70e6',
  rose: '#7d70e6',

  danger: '#cf3f48',
  dangerWash: 'rgba(207,63,72,.10)',
  ok: '#2f8f74',
  warn: '#a9772a',

  shadow1: '0 1px 2px rgba(24,21,18,.06)',
  shadow2: '0 8px 24px rgba(24,21,18,.10)',
  shadow3: '0 20px 56px rgba(24,21,18,.18)',
  scrim: 'rgba(24,21,18,.32)',
};

/** 两套主题（与桌面端 theme.css 的 html[data-theme] 一一对应）。 */
export const PALETTES: Record<ThemeMode, Palette> = { dark: DARK, light: LIGHT };

/** 画布专用色（Canvas 读不到 CSS 变量时的取值来源）。 */
export interface CanvasColors {
  bg: string;
  bgAlt: string;
  panel: string;
  grid: string;
  tick: string;
  text: string;
  textStrong: string;
  accent: string;
  accentSoft: string;
  dim: string;
  wave: string;
}

export const CANVAS: Record<ThemeMode, CanvasColors> = {
  dark: {
    bg: '#151518', bgAlt: '#1c1c20', panel: '#242429', grid: '#2e2e35',
    tick: '#4a4a55', text: '#8b8882', textStrong: '#b8b5ae',
    accent: '#8b7bf0', accentSoft: '#a99dff',
    dim: 'rgba(255,255,255,.10)', wave: 'rgba(190,225,240,.45)',
  },
  light: {
    bg: '#f6f5f3', bgAlt: '#ffffff', panel: '#f1efec', grid: '#e7e4e0',
    tick: '#c9c4bc', text: '#7d7871', textStrong: '#4b4742',
    accent: '#6557dd', accentSoft: '#7d70e6',
    dim: 'rgba(24,21,18,.10)', wave: 'rgba(70,110,140,.40)',
  },
};

/* ------------------------------------------------------------------ 圆角 */
export const radius = {
  /** 控件（按钮 / 输入 / 卡片内小件） */
  r: '10px',
  sm: '8px',
  /** 卡片 / 面板 / 抽屉 */
  lg: '16px',
  pill: '999px',
} as const;

/* ------------------------------------------------------------------ 字体 */
export const fonts = {
  ui: '"Inter", "Noto Sans SC", "Microsoft YaHei UI", "Segoe UI Variable Text", system-ui, sans-serif',
  mono: '"JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace',
  brand: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif',
} as const;

/* ------------------------------------------------------------------ 当前主题 */
const KEY = 'jizura.theme';
const listeners = new Set<() => void>();

function stored(): ThemeMode | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

function systemPrefers(): ThemeMode {
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

let current: ThemeMode = stored() ?? systemPrefers();

/** 当前主题。 */
export function getTheme(): ThemeMode {
  return current;
}

/** 当前主题的调色板。 */
export function palette(): Palette {
  return PALETTES[current];
}

/** 当前主题的画布色。 */
export function canvasColors(): CanvasColors {
  return CANVAS[current];
}

/** 订阅主题变化（useSyncExternalStore 用）。 */
export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function apply(mode: ThemeMode, persist: boolean): void {
  current = mode;
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', mode);
    const p = PALETTES[mode];
    const root = document.documentElement.style;
    root.setProperty('--ink', p.ink);
    root.setProperty('--panel', p.panel);
    root.setProperty('--raised', p.raised);
    root.setProperty('--raised2', p.raised2);
    root.setProperty('--line', p.line);
    root.setProperty('--line2', p.line2);
    root.setProperty('--text', p.text);
    root.setProperty('--muted', p.muted);
    root.setProperty('--faint', p.faint);
    root.setProperty('--amber', p.amber);
    root.setProperty('--cyan', p.cyan);
    root.setProperty('--rose', p.rose);
    root.setProperty('--danger', p.danger);
    root.setProperty('--accent-soft', p.accentSoft);
    root.setProperty('--accent-ink', p.accentInk);
    root.setProperty('--accent-wash', p.accentWash);
    root.setProperty('--accent-wash2', p.accentWash2);
    root.setProperty('--danger-wash', p.dangerWash);
    root.setProperty('--ok', p.ok);
    root.setProperty('--warn', p.warn);
    root.setProperty('--shadow-1', p.shadow1);
    root.setProperty('--shadow-2', p.shadow2);
    root.setProperty('--shadow-3', p.shadow3);
    root.setProperty('--scrim', p.scrim);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', p.ink);
  }
  if (persist) {
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      /* 隐私模式下可能抛错，忽略 */
    }
  }
  listeners.forEach((l) => l());
}

/** 设定主题（persist=false 用于跟随系统）。 */
export function setTheme(mode: ThemeMode, persist = true): void {
  if (mode !== 'light' && mode !== 'dark') return;
  apply(mode, persist);
}

/** 切换深 / 浅。 */
export function toggleTheme(): void {
  setTheme(current === 'dark' ? 'light' : 'dark', true);
}

/** 启动时调用一次：把主题写到 <html data-theme> 并注入全部 CSS 变量。 */
export function initTheme(): void {
  apply(current, false);
  try {
    const mq = window.matchMedia?.('(prefers-color-scheme: light)');
    // 仅在用户未手动选过时跟随系统
    mq?.addEventListener?.('change', (e) => {
      if (!stored()) apply(e.matches ? 'light' : 'dark', false);
    });
  } catch {
    /* 老 WebView 无 addEventListener，忽略 */
  }
}

/* ------------------------------------------------------------------ 向后兼容 */
/**
 * 旧 API：`tokens.xxx` 恒返回**当前主题**的值（实现为 getter，非快照）。
 * 画布绘制代码读不到 CSS 变量，必须走这里；新代码请用 `palette()`。
 */
export const tokens = {
  get ink() { return palette().ink; },
  get panel() { return palette().panel; },
  get raised() { return palette().raised; },
  get raised2() { return palette().raised2; },
  get line() { return palette().line; },
  get line2() { return palette().line2; },
  get text() { return palette().text; },
  get muted() { return palette().muted; },
  get faint() { return palette().faint; },
  get amber() { return palette().amber; },
  get cyan() { return palette().cyan; },
  get rose() { return palette().rose; },
  get danger() { return palette().danger; },
  get accentSoft() { return palette().accentSoft; },
  get accentInk() { return palette().accentInk; },
  get accentWash() { return palette().accentWash; },
  get accentWash2() { return palette().accentWash2; },
  get dangerWash() { return palette().dangerWash; },
  get ok() { return palette().ok; },
  get warn() { return palette().warn; },
  get scrim() { return palette().scrim; },
  get shadow1() { return palette().shadow1; },
  get shadow2() { return palette().shadow2; },
  get shadow3() { return palette().shadow3; },
};

/** 旧代码里 `tokens.mono` / `tokens.r` 等与主题无关的键，单独导出避免与 Palette 混淆。 */
export const staticTokens = {
  ui: fonts.ui,
  mono: fonts.mono,
  brand: fonts.brand,
  r: radius.r,
} as const;

export type TokenKey = keyof Palette;

/** 字体栈的数组形式（Tailwind fontFamily 需要数组）。 */
export const fontUI: string[] = [
  'Inter',
  'Noto Sans SC',
  'Microsoft YaHei UI',
  'Segoe UI Variable Text',
  'system-ui',
  'sans-serif',
];
export const fontMono: string[] = ['JetBrains Mono', 'Cascadia Mono', 'Consolas', 'ui-monospace', 'monospace'];
export const fontBrand: string[] = ['Noto Serif SC', 'Source Han Serif SC', 'Songti SC', 'SimSun', 'serif'];

/** `--ink` … 形式 → 值。用于运行时注入 CSS 变量（可选）。 */
export const cssVars: Record<string, string> = {
  '--ink': DARK.ink,
  '--panel': DARK.panel,
  '--raised': DARK.raised,
  '--raised2': DARK.raised2,
  '--line': DARK.line,
  '--line2': DARK.line2,
  '--text': DARK.text,
  '--muted': DARK.muted,
  '--faint': DARK.faint,
  '--amber': DARK.amber,
  '--cyan': DARK.cyan,
  '--rose': DARK.rose,
  '--danger': DARK.danger,
  '--ui': fonts.ui,
  '--mono': fonts.mono,
  '--brand': fonts.brand,
  '--r': radius.r,
};

/** 取 CSS 变量引用：`cssVar('amber')` → `'var(--amber)'`。 */
export function cssVar(name: TokenKey): string {
  return `var(--${name})`;
}

/** 触控目标尺寸规范（PRD §5.3.7，单位 px）。 */
export const touch = {
  /** 主操作（播放 / TAP / 一键随机 / 导出） */
  primary: 48,
  /** 一般按钮与 tab */
  normal: 44,
  /** 列表内次要操作 */
  list: 40,
  /** 相邻目标最小间距 */
  gap: 8,
} as const;

/** 底部抽屉两档高度（占视口比例）。 */
export const sheetSnap = { half: 0.5, full: 0.9 } as const;
