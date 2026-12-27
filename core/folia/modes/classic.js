/* Folia mode: classic — 经典（简洁居中 / 克制推近 / 逐词发光） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('classic', {
  name: '经典',
  order: 110,
  desc: '逐词发光、简洁居中、克制的光晕与缓慢推镜。',
  palettes: null,
  params: {
    camera: { type: 'number', min: 0.2, max: 1.2, def: 0.6, label: '运镜强度' },
    zoom: { type: 'number', min: 0.85, max: 1.2, def: 1.0, label: '焦距' },
    glow: { type: 'number', min: 0, max: 1, def: 0.6, label: '光晕' },
    dof: { type: 'number', min: 0, max: 1, def: 0.25, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.6);
    const C = F.cine(env, {
      kit: ['dolly-in', 'quiet', 'push-pull', 'truck-l', 'dolly-out'],
      intensity: k, zoom: P(env, 'zoom', 1.0), dof: P(env, 'dof', 0.25),
      textDepth: 0.58, focusTrack: 0.6, breath: 0.8,
    });
    env.cam = C;

    /* 背景：深色渐变 + 极轻光晕（depth 0.16） */
    F.camLayer(ctx, env, C, 0.16, (c) => {
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, pal.bg);
      g.addColorStop(0.5, pal.dim);
      g.addColorStop(1, pal.ink);
      c.fillStyle = g;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.5, H * 0.5, W * 0.42, pal.accent, 0.08 + 0.04 * env.energy);
    });

    /* 中景：极细水平线 + 小节刻度（depth 0.45） */
    F.camLayer(ctx, env, C, 0.45, (c) => {
      const y = H * 0.5;
      F.line(c, [[W * 0.14, y], [W * 0.86, y]], F.rgba(pal.sub, 0.14), Math.max(1, H * 0.0012), 1);
      for (let i = 0; i < 12; i++) {
        const x = W * (0.14 + i / 11 * 0.72);
        const len = H * (i % 4 === 0 ? 0.012 : 0.006);
        F.line(c, [[x, y - len], [x, y + len]], F.rgba(pal.sub, 0.25), 1, 1);
      }
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_black', size: H * 0.115, track: 0.05,
      maxW: 0.74, cy: 0.5, depth: 0.58,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.1, glow: P(env, 'glow', 0.6), haloAlpha: 0.16,
    });

    F.filmFinish(ctx, env, C, { vignette: 0.42, grain: 0.2 });
    F.hud(ctx, env, C, { bars: 0.05, alpha: 0.45, corners: false, label: false, timecode: false });
  },
});
})();
