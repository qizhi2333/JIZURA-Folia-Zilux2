/* Folia mode: fume — 浮名（文字烟雾 / 竖向升腾 / 慢速上摇） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('fume', {
  name: '浮名',
  order: 88,
  desc: '文字烟雾化、段落式版心，字句向上飘散，机位缓慢上升并低频呼吸。',
  palettes: ['nocturne', 'ember', 'dusk', 'ocean', 'paper', 'mono'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.85, label: '运镜强度' },
    smoke: { type: 'number', min: 0, max: 1, def: 0.6, label: '烟雾量' },
    rise: { type: 'number', min: 0, max: 1, def: 0.5, label: '升腾' },
    drift: { type: 'number', min: 0, max: 1, def: 0.5, label: '漂散' },
    dof: { type: 'number', min: 0, max: 1, def: 0.45, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.85);
    const C = F.cine(env, {
      kit: ['crane-up', 'dolly-in', 'tilt-up', 'quiet', 'pan-l', 'push-pull'],
      intensity: k, dof: P(env, 'dof', 0.45), textDepth: 0.52, focusTrack: 0.7, breath: 1.4,
    });
    env.cam = C;

    /* 背景纸面（depth 0.15） */
    F.camLayer(ctx, env, C, 0.15, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.5, H * 0.4 + Math.sin(t * 0.2) * H * 0.04, W * 0.5, pal.ghostA, 0.12);
      F.glow(c, W * 0.75, H * 0.72, W * 0.36, pal.ghostB, 0.08);
    });

    /* 烟雾团（depth 0.38）：多层慢速上升的大径向色斑 */
    F.camLayer(ctx, env, C, 0.38, (c) => {
      const smoke = P(env, 'smoke', 0.6);
      if (smoke <= 0.02) return;
      const n = F.fast ? 6 : 12;
      const rise = P(env, 'rise', 0.5);
      for (let i = 0; i < n; i++) {
        const bx = F.rnd(env.seed | 0, i, 19, 1) * W;
        const sp = 0.02 + 0.03 * F.rnd(env.seed | 0, i, 20, 2);
        const y = ((F.rnd(env.seed | 0, i, 21, 3) * H - t * H * sp * (0.4 + rise)) % H + H) % H;
        const x = bx + Math.sin(t * 0.35 + i * 1.7) * W * 0.05;
        const r = H * (0.1 + 0.09 * F.rnd(env.seed | 0, i, 22, 4));
        F.glow(c, x, y, r, i % 2 ? pal.accent : pal.accent2, 0.10 * smoke);
      }
      /* 竖向烟雾流线 */
      c.save();
      c.globalAlpha = 0.12 * smoke;
      c.strokeStyle = pal.sub;
      c.lineWidth = Math.max(1, H * 0.0012);
      for (let i = 0; i < 7; i++) {
        const sx = W * (0.1 + i * 0.13);
        c.beginPath();
        for (let s = 0; s <= 16; s++) {
          const y = H * 1.1 - (s / 16) * H * 1.2;
          const x = sx + Math.sin(y * 0.01 + t * 0.4 + i) * W * 0.02;
          if (s === 0) c.moveTo(x, y); else c.lineTo(x, y);
        }
        c.stroke();
      }
      c.restore();
    });

    /* 段落式 article 版心框（depth 0.55）：细线分栏 */
    F.camLayer(ctx, env, C, 0.55, (c) => {
      const m = W * 0.12;
      F.line(c, [[m, H * 0.18], [m, H * 0.82]], F.rgba(pal.sub, 0.22), 1, 1);
      F.line(c, [[W - m, H * 0.18], [W - m, H * 0.82]], F.rgba(pal.sub, 0.22), 1, 1);
      F.rect(c, m, H * 0.18, W - m * 2, Math.max(1, H * 0.0015), pal.sub, 0.24);
      F.rect(c, m, H * 0.82, W - m * 2, Math.max(1, H * 0.0015), pal.sub, 0.24);
    });

    /* 前景：浮尘/灰烬（depth 0.88） */
    F.camLayer(ctx, env, C, 0.88, (c) => {
      F.particles(c, W, H, t, 50, F.hash(env.seed | 0, 57, 3, 5), pal.accent, { up: true, alpha: 0.3, scale: 0.8 });
    });

    F.sing(env, C, {
      layout: 'column', fontKey: 'mincho_black', size: H * 0.082, track: 0.08,
      maxW: 0.64, cy: 0.5, depth: 0.54,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.12, glow: 0.8, drift: 0.6 + P(env, 'drift', 0.5),
      offset: (u, perf, ev, cam) => ({
        dy: -perf.passed * H * 0.06 * P(env, 'rise', 0.5),
        dx: Math.sin(ev.t * 0.6 + (u.index || 0)) * W * 0.004,
      }),
    });

    F.filmFinish(ctx, env, C, { vignette: 0.56, grain: 0.38, topEdge: 0.24 });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.58 });
  },
});
})();
