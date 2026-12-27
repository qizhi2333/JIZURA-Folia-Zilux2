/* Folia mode: cinerama — 巨幕（LED 巨幕 / 跑马灯 / 快速横摇） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('cinerama', {
  name: '巨幕',
  order: 35,
  desc: 'LED 巨幕 · 逐词大字报 · 斜切丝带 · 底部跑马灯，镜头快速横摇扫过大屏。',
  palettes: ['nocturne', 'crimson', 'ocean', 'ember', 'neon', 'mono', 'violet', 'jade'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.95, label: '运镜强度' },
    ticker: { type: 'number', min: 0, max: 1, def: 0.6, label: '跑马灯' },
    ribbons: { type: 'number', min: 0, max: 1, def: 0.5, label: '斜切丝带' },
    led: { type: 'number', min: 0, max: 1, def: 0.5, label: 'LED 点阵' },
    dof: { type: 'number', min: 0, max: 1, def: 0.35, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.95);
    const C = F.cine(env, {
      kit: ['whip-pan', 'truck-l', 'truck-r', 'quick-push', 'pan-r', 'orbit'],
      intensity: k, roll: 0.8, dof: P(env, 'dof', 0.35), textDepth: 0.58, focusTrack: 0.8, punch: 0.9,
    });
    env.cam = C;

    /* LED 幕墙背景（depth 0.18） */
    F.camLayer(ctx, env, C, 0.18, (c) => {
      c.fillStyle = pal.ink;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const led = P(env, 'led', 0.5);
      if (led > 0.02) {
        const step = F.fast ? Math.max(14, H * 0.04) : Math.max(7, H * 0.018);
        c.save();
        c.globalAlpha = 0.14 * led;
        c.fillStyle = pal.accent2;
        for (let x = 0; x < W + step; x += step) c.fillRect(x, 0, 1, H);
        for (let y = 0; y < H + step; y += step) c.fillRect(0, y, W, 1);
        c.restore();
      }
      F.glow(c, W * 0.2, H * 0.3, W * 0.4, pal.ghostA, 0.16);
      F.glow(c, W * 0.82, H * 0.68, W * 0.38, pal.ghostB, 0.12);
    });

    /* 斜切丝带（depth 0.42） */
    F.camLayer(ctx, env, C, 0.42, (c) => {
      const rib = P(env, 'ribbons', 0.5);
      if (rib <= 0.02) return;
      for (let i = 0; i < 5; i++) {
        const y = H * (0.12 + i * 0.18) + Math.sin(t * 0.6 + i * 1.2) * H * 0.012;
        const off = Math.sin(t * 0.35 + i * 0.9) * W * 0.04;
        const col = i % 2 ? pal.accent : pal.accent2;
        c.save();
        c.globalAlpha = 0.20 * rib;
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(-W * 0.1 + off, y);
        c.lineTo(W * 1.1 + off, y - H * 0.05);
        c.lineTo(W * 1.1 + off, y - H * 0.018);
        c.lineTo(-W * 0.1 + off, y + H * 0.032);
        c.closePath();
        c.fill();
        c.restore();
      }
    });

    /* 前景大字报横条 & 跑马灯（depth 0.72 / 0.86） */
    F.camLayer(ctx, env, C, 0.72, (c) => {
      F.rect(c, -W * 0.1, H * 0.455, W * 1.2, H * 0.15, pal.bg, 0.55);
      F.rect(c, -W * 0.1, H * 0.455, W * 1.2, Math.max(2, H * 0.004), pal.accent, 0.8);
      F.rect(c, -W * 0.1, H * 0.605, W * 1.2, Math.max(2, H * 0.004), pal.accent, 0.8);
    });
    F.camLayer(ctx, env, C, 0.86, (c) => {
      const tk = P(env, 'ticker', 0.6);
      if (tk <= 0.02) return;
      const tau = 'FOLIA  \u00B7  JIZURA  \u00B7  CINEMA  \u00B7  ';
      const fs = H * 0.03;
      const font = F.fontCSS('mono', fs);
      const tw = F.measure(c, tau, font, 0.1);
      const y = H * 0.88;
      F.rect(c, 0, y - fs * 0.7, W, fs * 1.4, pal.bg, 0.65);
      const scroll = (t * W * 0.12) % Math.max(40, tw);
      for (let x = -scroll; x < W + tw; x += Math.max(40, tw)) {
        F.text(c, tau, x, y, {
          size: fs, font, color: pal.accent, align: 'left', baseline: 'middle',
          track: 0.1, alpha: 0.7 * tk,
        });
      }
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_black', size: H * 0.125, track: 0.015,
      maxW: 0.78, cy: 0.53, depth: 0.6,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.15, glow: 1.0, glowSize: 0.24, haloAlpha: 0.24,
    });

    F.filmFinish(ctx, env, C, { vignette: 0.46, grain: 0.34, scan: 0.05, flash: 0.08 });
    F.hud(ctx, env, C, { bars: 0.055, alpha: 0.62 });
  },
});
})();
