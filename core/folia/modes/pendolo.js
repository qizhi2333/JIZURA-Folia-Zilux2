/* Folia mode: pendolo — 时计（摇摄对摆轮 / 齿轮 / 每拍冲击波） */
(() => {
'use strict';
const F = window.J.FOLIA;
const clamp = F.clamp;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('pendolo', {
  name: '时计',
  order: 100,
  desc: '机械齿轮、表盘刻度与摆轮，镜头随节拍摇移并释放冲击波。',
  palettes: ['ember', 'nocturne', 'jade', 'dusk', 'mono'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.85, label: '运镜强度' },
    gears: { type: 'number', min: 2, max: 6, def: 4, label: '齿轮数' },
    speed: { type: 'number', min: 0.3, max: 1.4, def: 0.7, label: '转速' },
    shock: { type: 'number', min: 0, max: 1, def: 0.6, label: '冲击波' },
    dof: { type: 'number', min: 0, max: 1, def: 0.45, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.85);
    const C = F.cine(env, {
      kit: ['pan-l', 'pan-r', 'truck-l', 'truck-r', 'roll', 'push-pull', 'orbit'],
      intensity: k, roll: 0.7, dof: P(env, 'dof', 0.45), textDepth: 0.6, focusTrack: 0.8, punch: 0.9,
    });
    env.cam = C;

    /* 背景：表盘刻度盘（中景 depth 0.35） */
    F.camLayer(ctx, env, C, 0.14, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.5, H * 0.5, W * 0.55, pal.ghostA, 0.12 + 0.05 * env.energy);
    });
    F.camLayer(ctx, env, C, 0.38, (c) => {
      const cx = W * 0.5, cy = H * 0.5, R = Math.min(W, H) * 0.42;
      F.circle(c, cx, cy, R, null, 0.5, pal.sub, Math.max(1.5, H * 0.0025));
      F.circle(c, cx, cy, R * 0.72, null, 0.28, pal.sub, Math.max(1, H * 0.0016));
      const ticks = F.fast ? 24 : 60;
      for (let i = 0; i < ticks; i++) {
        const a = (i / ticks) * F.TAU - Math.PI / 2;
        const major = i % 5 === 0;
        const r0 = R * (major ? 0.86 : 0.92);
        F.line(c, [[cx + Math.cos(a) * r0, cy + Math.sin(a) * r0], [cx + Math.cos(a) * R, cy + Math.sin(a) * R]],
          major ? pal.fg : pal.sub, Math.max(1, H * (major ? 0.004 : 0.0018)), major ? 0.7 : 0.35);
      }
      const sweep = t * P(env, 'speed', 0.7) * 0.9;
      F.line(c, [[cx, cy], [cx + Math.cos(sweep) * R * 0.8, cy + Math.sin(sweep) * R * 0.8]], pal.accent, Math.max(2, H * 0.004), 0.75);
      F.line(c, [[cx, cy], [cx + Math.cos(sweep * 0.17) * R * 0.55, cy + Math.sin(sweep * 0.17) * R * 0.55]], pal.fg, Math.max(2, H * 0.005), 0.8);
      F.circle(c, cx, cy, R * 0.045, pal.accent, 0.85, null);
    });

    /* 中景：齿轮组 */
    F.camLayer(ctx, env, C, 0.55, (c) => {
      const n = Math.round(P(env, 'gears', 4));
      const rng = F.rng(F.hash(env.seed | 0, 61, 7, 1));
      for (let i = 0; i < n; i++) {
        const cx = rng.range(0.12, 0.88) * W;
        const cy = rng.range(0.18, 0.82) * H;
        const R = H * rng.range(0.08, 0.19);
        const dir = i % 2 ? -1 : 1;
        const rot = t * P(env, 'speed', 0.7) * 26 * dir + rng.range(0, 360);
        const teeth = 12 + (i % 3) * 5;
        F.circle(c, cx, cy, R, F.rgba(pal.ink, 0.5), 0.6, pal.sub, Math.max(1, R * 0.035));
        F.circle(c, cx, cy, R * 0.34, null, 0.55, pal.sub, Math.max(1, R * 0.03));
        for (let k2 = 0; k2 < teeth; k2++) {
          const a0 = rot * F.DEG + (k2 / teeth) * F.TAU;
          const a1 = a0 + (F.TAU / teeth) * 0.42;
          F.line(c, [[cx + Math.cos(a0) * R, cy + Math.sin(a0) * R], [cx + Math.cos(a0) * R * 1.1, cy + Math.sin(a0) * R * 1.1]], pal.sub, Math.max(2, R * 0.085), 0.55);
          void a1;
        }
      }
    });

    /* 前景：节拍冲击波圆环（depth 0.85，景深虚化） */
    F.camLayer(ctx, env, C, 0.85, (c) => {
      const shock = P(env, 'shock', 0.6);
      if (shock > 0.02) {
        const B = env.beat || { since: 9, len: 0.5, punch: 0 };
        const cyc = (B.since != null ? B.since : 0) / Math.max(0.25, (B.len || 0.5) * 2);
        const e = clamp(cyc);
        const R = Math.min(W, H) * (0.16 + e * 0.55);
        F.circle(c, W * 0.5, H * 0.5, R, null, (1 - e) * 0.5 * shock, pal.accent, Math.max(2, H * (0.003 + 0.004 * (1 - e))));
      }
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_black', size: H * 0.1, track: 0.04,
      maxW: 0.72, cy: 0.5, depth: 0.62,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.14, glowSize: 0.26,
      decor: (c, u, perf, box) => {
        if (box.active) {
          F.circle(c, 0, 0, box.size * 0.78, null, 0.35, pal.accent, Math.max(1, box.size * 0.018));
        }
      },
    });

    F.filmFinish(ctx, env, C, { vignette: 0.56, grain: 0.36, scan: 0.025, flash: 0.04 });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.62 });
  },
});
})();
