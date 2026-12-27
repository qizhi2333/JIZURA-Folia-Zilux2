/* Folia mode: monet — 莫奈（印象派色斑 / 画框 / 慢推 + 深景深） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('monet', {
  name: '莫奈',
  order: 90,
  desc: '印象派色斑、画框与歌词栏扫字，机位缓慢推近并环绕光斑。',
  palettes: ['sakura', 'paper', 'dusk', 'ocean', 'violet', 'nocturne'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.85, label: '运镜强度' },
    dabs: { type: 'number', min: 10, max: 30, def: 18, label: '色斑数' },
    bloom: { type: 'number', min: 0, max: 1, def: 0.6, label: '光晕' },
    frame: { type: 'number', min: 0, max: 1, def: 0.6, label: '画框' },
    dof: { type: 'number', min: 0, max: 1, def: 0.55, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.85);
    const C = F.cine(env, {
      kit: ['dolly-in', 'orbit', 'pan-r', 'push-pull', 'crane-down', 'quiet'],
      intensity: k, dof: P(env, 'dof', 0.55), textDepth: 0.55, focusTrack: 0.6, breath: 1.3,
    });
    env.cam = C;

    /* 画布底色（depth 0.12） */
    F.camLayer(ctx, env, C, 0.12, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const g = c.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, F.rgba(pal.accent2, 0.14));
      g.addColorStop(0.5, F.rgba(pal.bg, 0));
      g.addColorStop(1, F.rgba(pal.accent, 0.12));
      c.fillStyle = g;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
    });

    /* 色斑（depth 0.42）：椭圆笔触 + 径向柔光，按种子分布并缓慢漂移 */
    F.camLayer(ctx, env, C, 0.42, (c) => {
      const n = Math.round(P(env, 'dabs', 18));
      const bloom = P(env, 'bloom', 0.6);
      for (let i = 0; i < n; i++) {
        const bx = F.rnd(env.seed | 0, i, 11, 1) * W;
        const by = F.rnd(env.seed | 0, i, 12, 2) * H;
        const x = bx + Math.sin(t * (0.15 + 0.2 * F.rnd(env.seed | 0, i, 13, 3)) + i) * W * 0.04;
        const y = by + Math.cos(t * (0.12 + 0.18 * F.rnd(env.seed | 0, i, 14, 4)) + i * 1.4) * H * 0.03;
        const r = H * (0.03 + 0.08 * F.rnd(env.seed | 0, i, 15, 5));
        const col = i % 3 === 0 ? pal.accent : (i % 3 === 1 ? pal.accent2 : pal.ghostA);
        const a = (0.18 + 0.25 * F.rnd(env.seed | 0, i, 16, 6)) * (0.7 + bloom * 0.5);
        c.save();
        c.translate(x, y);
        c.rotate((F.rnd(env.seed | 0, i, 17, 7) - 0.5) * 1.6 + t * 0.05 * (i % 2 ? 1 : -1));
        c.globalAlpha = a;
        c.fillStyle = col;
        c.beginPath();
        c.ellipse(0, 0, r * 1.5, r * 0.7, 0, 0, F.TAU);
        c.fill();
        c.restore();
        if (i % 3 === 0 && !F.fast) F.glow(c, x, y, r * 2.2, col, 0.16 * bloom);
      }
    });

    /* 前景：画框（depth 0.85），四边浅色框条 */
    F.camLayer(ctx, env, C, 0.85, (c) => {
      const f = P(env, 'frame', 0.6);
      if (f <= 0.02) return;
      const m = Math.min(W, H) * 0.045;
      const lw = Math.max(2, Math.min(W, H) * 0.012);
      c.save();
      c.globalAlpha = 0.55 * f;
      c.strokeStyle = pal.fg;
      c.lineWidth = lw;
      c.strokeRect(m, m, W - m * 2, H - m * 2);
      c.restore();
      F.rect(c, m + lw, m + lw, W - (m + lw) * 2, Math.max(1, H * 0.0015), pal.accent, 0.4 * f);
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'mincho_black', size: H * 0.094, track: 0.08,
      maxW: 0.66, cy: 0.5, depth: 0.56,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.1, glow: 0.85, haloAlpha: 0.26,
      decor: (c, u, perf, box) => {
        if (box.active) {
          F.rect(c, -box.w * 0.5 - 18, box.size * 0.7, box.w + 36, Math.max(2, box.size * 0.03), pal.accent, 0.55);
        }
      },
    });

    F.filmFinish(ctx, env, C, { vignette: 0.42, grain: 0.32, flash: 0.05 });
    F.hud(ctx, env, C, { bars: 0.05, alpha: 0.55 });
  },
});
})();
