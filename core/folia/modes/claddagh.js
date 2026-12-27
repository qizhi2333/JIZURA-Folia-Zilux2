/* Folia mode: claddagh — 环誓（环形歌词 / 轨道盘旋 / 金属光泽） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('claddagh', {
  name: '环誓',
  order: 86,
  desc: '环形歌词、时间线刻度与金属光泽，机位缓慢盘旋收束，逐字沿环点亮。',
  palettes: ['nocturne', 'crimson', 'ocean', 'violet', 'jade', 'mono'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.9, label: '运镜强度' },
    radius: { type: 'number', min: 0.2, max: 0.38, def: 0.29, label: '环半径' },
    spin: { type: 'number', min: 0, max: 1, def: 0.5, label: '环转速' },
    ring: { type: 'number', min: 0, max: 1, def: 0.6, label: '环线' },
    dof: { type: 'number', min: 0, max: 1, def: 0.35, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.9);
    const C = F.cine(env, {
      kit: ['orbit', 'roll', 'dolly-in', 'truck-l', 'push-pull', 'pan-r'],
      intensity: k, roll: 0.7, dof: P(env, 'dof', 0.35), textDepth: 0.56, focusTrack: 0.7,
    });
    env.cam = C;

    /* 远景：暗场 + 大光晕 */
    F.camLayer(ctx, env, C, 0.14, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.5, H * 0.5, W * 0.55, pal.ghostA, 0.16 + 0.04 * env.energy);
      F.glow(c, W * 0.22, H * 0.24, W * 0.34, pal.ghostB, 0.1);
    });

    /* 中景：轨道圆环与刻度（depth 0.4） */
    F.camLayer(ctx, env, C, 0.4, (c) => {
      const cx = W * 0.5, cy = H * 0.48, R = Math.min(W, H) * P(env, 'radius', 0.29);
      const ring = P(env, 'ring', 0.6);
      if (ring > 0.02) {
        F.circle(c, cx, cy, R * 1.2, null, 0.32 * ring, pal.sub, Math.max(1, H * 0.0018));
        F.circle(c, cx, cy, R * 0.8, null, 0.22 * ring, pal.sub, 1);
        const ticks = 36;
        for (let i = 0; i < ticks; i++) {
          const a = (i / ticks) * F.TAU + t * 0.05;
          const major = i % 6 === 0;
          const r0 = R * (major ? 1.05 : 1.1);
          const r1 = R * 1.18;
          F.line(c, [[cx + Math.cos(a) * r0, cy + Math.sin(a) * r0], [cx + Math.cos(a) * r1, cy + Math.sin(a) * r1]],
            major ? pal.fg : pal.sub, Math.max(1, H * (major ? 0.003 : 0.0014)), major ? 0.55 : 0.3);
        }
      }
      /* 金属扫光弧 */
      const sweep = (t * 0.5) % F.TAU;
      F.arc(c, cx, cy, R * 1.2, (sweep * 180 / Math.PI) - 40, (sweep * 180 / Math.PI) + 40, pal.fg, Math.max(2, H * 0.008), 0.8);
    });

    /* 前景：粒子浮尘（depth 0.85） */
    F.camLayer(ctx, env, C, 0.85, (c) => {
      F.particles(c, W, H, t, 36, F.hash(env.seed | 0, 73, 5, 2), pal.accent, { up: false, alpha: 0.32, scale: 0.75 });
    });

    F.sing(env, C, {
      layout: 'ring', fontKey: 'mincho_black', size: H * 0.062, track: 0.04,
      radius: P(env, 'radius', 0.29), spin: t * 16 * P(env, 'spin', 0.5), cx: 0.5, cy: 0.48,
      depth: 0.58, color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.18, perChar: true, glow: 1.0,
    });

    F.filmFinish(ctx, env, C, { vignette: 0.58, grain: 0.36, flash: 0.06 });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.62 });
  },
});
})();
