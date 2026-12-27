/* Folia mode: still — 静帧（低占用 / 极慢呼吸 / 极简构图） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('still', {
  name: '静帧',
  order: 120,
  desc: '极简静态排版、低占用、无背景动效，只有极慢推镜与轻微呼吸。',
  palettes: null,
  params: {
    camera: { type: 'number', min: 0, max: 0.8, def: 0.3, label: '运镜强度' },
    breath: { type: 'number', min: 0, max: 1, def: 0.4, label: '呼吸' },
    glow: { type: 'number', min: 0, max: 1, def: 0.35, label: '光晕' },
    grain: { type: 'number', min: 0, max: 1, def: 0.15, label: '颗粒' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.3);
    const C = F.cine(env, {
      kit: ['quiet', 'dolly-in'],
      intensity: k, dof: 0.15, textDepth: 0.5, focusTrack: 0, breath: P(env, 'breath', 0.4),
    });
    env.cam = C;

    F.camLayer(ctx, env, C, 0.16, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.5, H * 0.48, W * 0.36, pal.accent, 0.05 + 0.02 * Math.sin(t * 0.4));
      const m = Math.min(W, H) * 0.06;
      c.save();
      c.globalAlpha = 0.18;
      c.strokeStyle = pal.sub;
      c.lineWidth = 1;
      c.strokeRect(m, m, W - m * 2, H - m * 2);
      c.restore();
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'mincho_black', size: H * 0.095, track: 0.1,
      maxW: 0.7, cy: 0.5, depth: 0.5,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.06, glow: P(env, 'glow', 0.35), halo: false, perChar: false,
    });

    F.filmFinish(ctx, env, C, { vignette: 0.35, grain: P(env, 'grain', 0.15) });
  },
});
})();
