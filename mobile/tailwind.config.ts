import type { Config } from 'tailwindcss';
import { fontBrand, fontMono, fontUI, radius } from './src/theme/tokens';

/**
 * Tailwind 只负责**布局与令牌**；交互语义控件（Switch/Slider/Portal）交给 MUI。
 * 颜色令牌全部指向 `src/theme/tokens.ts` 注入的 CSS 变量（`var(--ink)` …），
 * 因此深 / 浅主题切换时无需重建 Tailwind 产物，也不会漂移。
 *
 * 关闭 preflight：避免 Tailwind 的基础重置与 MUI/自绘控件相互打架，
 * 基础重置由 `src/styles/mobile.css` 显式提供。
 */
const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        ink: 'var(--ink)',
        panel: 'var(--panel)',
        raised: 'var(--raised)',
        raised2: 'var(--raised2)',
        line: 'var(--line)',
        line2: 'var(--line2)',
        text: 'var(--text)',
        muted: 'var(--muted)',
        faint: 'var(--faint)',
        amber: 'var(--amber)',
        cyan: 'var(--cyan)',
        rose: 'var(--rose)',
        danger: 'var(--danger)',
        'accent-soft': 'var(--accent-soft)',
        'accent-ink': 'var(--accent-ink)',
        'accent-wash': 'var(--accent-wash)',
        'accent-wash2': 'var(--accent-wash2)',
        'danger-wash': 'var(--danger-wash)',
        ok: 'var(--ok)',
        warn: 'var(--warn)',
      },
      fontFamily: {
        ui: fontUI,
        mono: fontMono,
        brand: fontBrand,
      },
      borderRadius: {
        DEFAULT: radius.r,
        sm: radius.sm,
        lg: radius.lg,
        pill: radius.pill,
      },
      boxShadow: {
        jz1: 'var(--shadow-1)',
        jz2: 'var(--shadow-2)',
        jz3: 'var(--shadow-3)',
      },
    },
  },
  plugins: [],
};

export default config;
