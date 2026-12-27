/* Folia mode: rings — 年轮（逐词点亮 / 节拍年轮扩散 / 环绕机位） */
(() => {
'use strict';
const F = window.J.FOLIA;
const clamp = F.clamp;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('rings', {
  name: '年轮',
  order: 125,
  desc: '逐词点亮 · 每个词按节拍扩散年轮 · 纯音乐也有生长感，机位环绕归中。',
  palettes: ['nocturne', 'ocean', 'jade', 'violet', 'neon', 'mint'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.9, label: '运镜强度' },
    rings: { type: 'number', min: 2, max: 6, def: 4, label: '年轮数' },
    grow: { type: 'number', min: 0.3, max: 1.4, def: 0.8, label: '生长速度' },
    pulse: { type: 'number', min: 0, max: 1, def: 0.6, label: '节拍脉冲' },
    dof: { type: 'number', min: 0, max: 1, def: 0.4, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.9);
    const C = F.cine(env, {
      kit: ['orbit', 'dolly-in', 'roll', 'pan-r', 'push-pull', 'crane-up'],
      intensity: k, roll: 0.6, dof: P(env, 'dof', 0.4), textDepth: 0.56, focusTrack: 0.8, punch: 0.9,
    });
    env.cam = C;

    /* 背景 + 光晕（depth 0.14） */
    F.camLayer(ctx, env, C, 0.14, (c) => {
      const g = c.createRadialGradient(W * 0.5, H * 0.48, H * 0.05, W * 0.5, H * 0.5, W * 0.72);
      g.addColorStop(0, pal.dim);
      g.addColorStop(1, pal.bg);
      c.fillStyle = g;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.5, H * 0.48, W * 0.42, pal.accent, 0.12 + 0.05 * env.energy);
    });

    /* 年轮层（depth 0.44）：固定年轮 + 向外扩散的节拍年轮 */
    F.camLayer(ctx, env, C, 0.44, (c) => {
      const cx = W * 0.5, cy = H * 0.48;
      const n = Math.round(P(env, 'rings', 4));
      const grow = P(env, 'grow', 0.8);
      const pulse = P(env, 'pulse', 0.6);
      for (let i = 0; i < n; i++) {
        const R = H * (0.09 + i * 0.052);
        const wob = Math.sin(t * 0.35 + i * 0.8) * Math.max(1, H * 0.004);
        F.circle(c, cx, cy, R + wob, null, 0.12 + 0.08 * (1 - i / n), pal.sub, Math.max(1, H * 0.0016));
      }
      const B = env.beat || { since: 0, len: 0.5, punch: 0 };
      const cyc = clamp((B.since || 0) / Math.max(0.25, (B.len || 0.5) * 2));
      const R2 = H * (0.16 + cyc * 0.44 * grow);
      F.circle(c, cx, cy, R2, null, (1 - cyc) * 0.5 * pulse, pal.accent, Math.max(1.5, H * (0.0025 + 0.003 * (1 - cyc))));
      const R3 = H * (0.16 + ((cyc + 0.5) % 1) * 0.44 * grow);
      F.circle(c, cx, cy, R3, null, (1 - ((cyc + 0.5) % 1)) * 0.3 * pulse, pal.accent2, Math.max(1, H * 0.002));
    });

    /* 前景：粒子浮尘（depth 0.86） */
    F.camLayer(ctx, env, C, 0.86, (c) => {
      F.particles(c, W, H, t, 34, F.hash(env.seed | 0, 41, 7, 3), pal.accent, { up: true, alpha: 0.3, scale: 0.75 });
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'mincho_black', size: H * 0.098, track: 0.06,
      maxW: 0.72, cy: 0.48, depth: 0.58,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.14, glow: 0.95, haloAlpha: 0.26,
      decor: (c, u, perf, box) => {
        if (box.active) {
          const R = box.size * (0.8 + 0.1 * env.beatAmt);
          F.circle(c, 0, 0, R, null, 0.28, pal.accent, Math.max(1, box.size * 0.02));
        }
      },
    });

    F.filmFinish(ctx, env, C, { vignette: 0.54, grain: 0.34, flash: 0.06 });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.62 });
  },
});
})();
