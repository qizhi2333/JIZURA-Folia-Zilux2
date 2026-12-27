import { useMemo, useSyncExternalStore } from 'react';
import { createTheme, type Theme } from '@mui/material/styles';
import { PALETTES, fontUI, getTheme, subscribeTheme, type ThemeMode } from './tokens';

/**
 * MUI 主题 —— 与 `src/theme/tokens.ts` 的深 / 浅两套调色板对齐。
 *
 * 分工：Tailwind 管布局与令牌，MUI 管交互语义控件（Switch / Slider / Portal）。
 * 仅覆写用到的组件，保持 bundle 精简。
 *
 * `mode` 决定 MUI 内部用哪套派生色（涟漪、hover 叠加、disabled 透明度等），
 * 因此主题切换必须重建 theme，而不是只换 primary.main。
 */
export function buildMuiTheme(mode: ThemeMode): Theme {
  const p = PALETTES[mode];
  return createTheme({
    palette: {
      mode,
      primary: { main: p.amber, contrastText: p.accentInk },
      secondary: { main: p.accentSoft },
      error: { main: p.danger },
      warning: { main: p.warn },
      info: { main: p.accentSoft },
      success: { main: p.ok },
      background: { default: p.ink, paper: p.panel },
      text: { primary: p.text, secondary: p.muted, disabled: p.faint },
      divider: p.line2,
    },
    shape: { borderRadius: 10 },
    typography: {
      fontFamily: fontUI.join(','),
      fontSize: 13,
      button: { textTransform: 'none', fontWeight: 600 },
    },
    transitions: {
      // 尊重 prefers-reduced-motion：全局规则在 mobile.css 里已置零 transition
      create: (props) => `all 0.2s ease ${props}`,
    },
    components: {
      MuiSwitch: {
        styleOverrides: {
          root: {
            // 命中区撑到 ≥44，视觉仍为默认尺寸
            padding: 9,
          },
          thumb: { boxShadow: 'none' },
          track: {
            backgroundColor: p.raised2,
            opacity: 1,
          },
        },
      },
      MuiSlider: {
        styleOverrides: {
          root: {
            color: p.amber,
            height: 4,
            padding: '14px 0',
          },
          thumb: {
            width: 18,
            height: 18,
            boxShadow: 'none',
            '&:hover, &.Mui-focusVisible': { boxShadow: `0 0 0 6px ${p.accentWash2}` },
          },
          rail: { backgroundColor: p.raised2, opacity: 1 },
        },
      },
      MuiTouchRipple: {
        styleOverrides: { root: { display: 'none' } },
      },
    },
  });
}

/** 主题变化时自动重建的 MUI theme（供 <ThemeProvider> 使用）。 */
export function useJizuraTheme(): Theme {
  const mode = useSyncExternalStore(subscribeTheme, getTheme, getTheme);
  return useMemo(() => buildMuiTheme(mode), [mode]);
}

export type JizuraMuiTheme = Theme;
