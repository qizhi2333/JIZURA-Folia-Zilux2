/* Folia mode: hanabi — 花火（仰摇 + 烟花爆发 + 逐字点亮） */
(() => {
'use strict';
const F = window.J.FOLIA;
const clamp = F.clamp;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('hanabi', {
  name: '花火',
  order: 26,
  desc: '夜空之下烟花随节拍绽放，机位仰摇跟随升空与爆裂。',
  palettes: ['nocturne', 'crimson', 'neon', 'violet', 'ember'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.9, label: '运镜强度' },
    bursts: { type: 'number', min: 1, max: 4, def: 2, label: '烟花数' },
    bloom: { type: 'number', min: 0, max: 1, def: 0.6, label: '光晕' },
    starDensity: { type: 'number', min: 0, max: 1, def: 0.6, label: '星点' },
    shake: { type: 'number', min: 0, max: 1, def: 0.5, label: '震动' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.9);
    const C = F.cine(env, {
      kit: ['tilt-up', 'crane-down', 'dolly-in', 'orbit', 'crane-up', 'quick-push'],
      intensity: k, dof: 0.4, textDepth: 0.55, focusTrack: 0.6,
      shake: P(env, 'shake', 0.5), punch: 0.8,
    });
    env.cam = C;

    /* 远景：夜空格栅 + 星点（景深虚化） */
    F.camLayer(ctx, env, C, 0.18, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const sd = P(env, 'starDensity', 0.6);
      const count = Math.round(50 + 90 * sd);
      for (let i = 0; i < count; i++) {
        const x = F.rnd(env.seed | 0, i, 21, 1) * W;
        const y = F.rnd(env.seed | 0, i, 22, 2) * H * 0.7;
        const tw = 0.35 + 0.65 * Math.sin(t * (0.7 + F.rnd(env.seed | 0, i, 23, 3) * 1.8) + i);
        F.circle(c, x, y, 1 + 1.6 * F.rnd(env.seed | 0, i, 24, 4), F.rgba(pal.fg, 0.2 + 0.35 * Math.max(0, tw)), null);
      }
      F.rect(c, -W * 0.2, H * 0.68, W * 1.4, H * 0.6, pal.ink, 0.82);
      F.rect(c, -W * 0.2, H * 0.68, W * 1.4, Math.max(1.5, H * 0.003), pal.sub, 0.2);
    });

    /* 中景：烟花（每组按拍点爆发 + 余烬下落） */
    F.camLayer(ctx, env, C, 0.5, (c) => {
      const n = Math.round(P(env, 'bursts', 2));
      for (let b = 0; b < n; b++) {
        const rng = F.rng(F.hash(env.seed | 0, 41 + b * 17, 9, 1));
        const cx = W * rng.range(0.2, 0.8);
        const cy = H * rng.range(0.16, 0.48);
        const col = b % 2 ? pal.accent2 : pal.accent;
        const period = 1.35 + rng.range(0, 0.5);
        const ph = ((t + b * 0.37) % period) / period;
        if (ph < 0.05) continue;
        const life = clamp((ph - 0.05) / 0.78);
        const e = 1 - Math.pow(1 - life, 2);
        const R = Math.min(W, H) * rng.range(0.08, 0.17) * e;
        const a = (1 - life) * (0.75 + 0.25 * P(env, 'bloom', 0.6));
        F.glow(c, cx, cy, R * 1.7, col, a * 0.35);
        const rays = F.fast ? 16 : 30;
        for (let i = 0; i < rays; i++) {
          const ang = (i / rays) * F.TAU + rng.range(-0.04, 0.04);
          const rr = R * (0.72 + rng.range(0, 0.36));
          const px = cx + Math.cos(ang) * rr;
          const py = cy + Math.sin(ang) * rr + life * life * H * 0.05;
          F.line(c, [[cx + Math.cos(ang) * rr * 0.55, cy + Math.sin(ang) * rr * 0.55 + life * life * H * 0.03],
            [px, py]], F.rgba(col, a * 0.55), Math.max(1, H * 0.0018), 1);
          F.circle(c, px, py, Math.max(1.2, H * 0.0028 * (1 - life * 0.4)), F.rgba(pal.fg, a), null);
        }
      }
    });

    /* 前景：热气/水汽颗粒 */
    F.camLayer(ctx, env, C, 0.88, (c) => {
      F.particles(c, W, H, t, F.fast ? 14 : 36, F.hash(env.seed | 0, 71, 3, 5), pal.accent, { up: true, alpha: 0.3, scale: 0.9 });
    });

    F.sing(env, C, {
      layout: 'steps', fontKey: 'gothic_black', size: H * 0.105, track: 0.03,
      maxW: 0.72, cy: 0.42, depth: 0.58,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.14, glowSize: 0.34,
    });

    F.filmFinish(ctx, env, C, {
      vignette: 0.6, grain: 0.42, flash: 0.14 * P(env, 'bloom', 0.6), flashColor: pal.accent,
    });
    F.hud(ctx, env, C, { bars: 0.065, alpha: 0.65 });
  },
});
})();
