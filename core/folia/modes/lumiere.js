/* Folia mode: lumiere — 绘光（体积光 + 手持缓推 + 浮尘） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('lumiere', {
  name: '绘光',
  order: 30,
  desc: '体积光束、舞台烟雾与浮尘，摄像机缓慢推近并随节拍呼吸。',
  palettes: ['nocturne', 'ocean', 'crimson', 'violet', 'ember', 'mint', 'jade'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.85, label: '运镜强度' },
    beams: { type: 'number', min: 3, max: 8, def: 5, label: '光束数' },
    haze: { type: 'number', min: 0, max: 1, def: 0.6, label: '烟雾' },
    dof: { type: 'number', min: 0, max: 1, def: 0.45, label: '景深' },
    bloom: { type: 'number', min: 0, max: 1, def: 0.55, label: '光晕' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.85);
    const C = F.cine(env, {
      kit: ['dolly-in', 'crane-down', 'push-pull', 'quiet', 'pan-r', 'handheld'],
      intensity: k, dof: P(env, 'dof', 0.45), textDepth: 0.5, focusTrack: 0.7, breath: 1.3,
    });
    env.cam = C;

    /* 背景烟雾：多层径向色斑 */
    F.camLayer(ctx, env, C, 0.2, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.3 + Math.sin(t * 0.13) * W * 0.05, H * 0.35, W * 0.55, pal.ghostA, 0.16 * (0.7 + env.energy * 0.6));
      F.glow(c, W * 0.72 + Math.cos(t * 0.11) * W * 0.05, H * 0.6, W * 0.5, pal.ghostB, 0.12 * (0.7 + env.energy * 0.6));
      F.rect(c, -W * 0.2, H * 0.74, W * 1.4, H * 0.5, pal.ink, 0.65);
    });

    /* 体积光束：从顶部斜射，带轻微摆动 */
    F.camLayer(ctx, env, C, 0.48, (c) => {
      const n = Math.round(P(env, 'beams', 5));
      const haze = P(env, 'haze', 0.6);
      for (let i = 0; i < n; i++) {
        const bx = W * (0.1 + 0.8 * i / Math.max(1, n - 1));
        const ang = 62 + Math.sin(t * 0.4 + i * 1.3) * 7;
        const col = i % 2 ? pal.accent : pal.accent2;
        F.beam(c, bx, -H * 0.12, H * 1.35, W * 0.085, ang, col,
          (0.14 + haze * 0.16 + 0.05 * env.beat.punch) * (0.6 + P(env, 'bloom', 0.55) * 0.6));
      }
    });

    /* 浮尘：前景大颗粒（景深模糊），慢速上升 */
    F.camLayer(ctx, env, C, 0.86, (c) => {
      F.particles(c, W, H, t, 70, F.hash(env.seed | 0, 71, 3, 1), pal.accent, { up: true, alpha: 0.42, scale: 1.15 });
      if (!F.fast) {
        for (let i = 0; i < 10; i++) {
          const x = F.rnd(env.seed | 0, i, 91, 3) * W;
          const y = ((F.rnd(env.seed | 0, i, 92, 4) * H - t * H * 0.035 * (0.5 + F.rnd(env.seed | 0, i, 93, 5))) % H + H) % H;
          F.circle(c, x + Math.sin(t * 0.5 + i) * 24, y, H * (0.01 + 0.012 * F.rnd(env.seed | 0, i, 94, 6)),
            F.rgba(pal.fg, 0.07), null);
        }
      }
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'mincho_black', size: H * 0.1, track: 0.06,
      maxW: 0.76, cy: 0.5, depth: 0.52,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.12, glow: 0.95, intensity: 0.75 + 0.35 * k,
    });

    F.filmFinish(ctx, env, C, {
      vignette: 0.62, grain: 0.4, topEdge: 0.18,
      flash: 0.06 * P(env, 'bloom', 0.55),
    });
    F.hud(ctx, env, C, { bars: 0.07, alpha: 0.62 });
  },
});
})();
