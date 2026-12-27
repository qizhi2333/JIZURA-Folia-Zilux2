/* Folia mode: cadenza — 心象（测量式排版 / 快推 / 碎片与包络） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('cadenza', {
  name: '心象',
  order: 63,
  desc: '测量线与碎片构成的抽象排版，机位随包络快速推拉，粒子随节拍炸开。',
  palettes: ['nocturne', 'paper', 'mono', 'ocean', 'crimson', 'jade'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.95, label: '运镜强度' },
    fragments: { type: 'number', min: 6, max: 20, def: 12, label: '碎片数' },
    measure: { type: 'number', min: 0, max: 1, def: 0.65, label: '测量线' },
    pulse: { type: 'number', min: 0, max: 1, def: 0.6, label: '节拍脉冲' },
    dof: { type: 'number', min: 0, max: 1, def: 0.4, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.95);
    const C = F.cine(env, {
      kit: ['quick-push', 'roll', 'whip-pan', 'orbit', 'dolly-out', 'truck-l'],
      intensity: k, roll: 0.9, dof: P(env, 'dof', 0.4), textDepth: 0.55, focusTrack: 0.8, punch: 0.9,
    });
    env.cam = C;

    /* 底：暗场 + 网格 */
    F.camLayer(ctx, env, C, 0.16, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const g = 10;
      for (let i = 1; i < g; i++) {
        F.line(c, [[W * i / g, 0], [W * i / g, H]], F.rgba(pal.sub, 0.07), 1, 1);
        F.line(c, [[0, H * i / g], [W, H * i / g]], F.rgba(pal.sub, 0.07), 1, 1);
      }
      c.save();
      c.globalAlpha = 0.08 + 0.04 * env.beat.punch;
      c.fillStyle = pal.accent;
      c.fillRect(-W * 0.2, H * 0.5 - 1, W * 1.4, 2);
      c.restore();
    });

    /* 测量线层：细线十字准星 + 坐标读数（depth 0.45） */
    F.camLayer(ctx, env, C, 0.45, (c) => {
      const m = P(env, 'measure', 0.65);
      if (m <= 0.02) return;
      const cx = W * 0.5, cy = H * 0.47;
      const R = Math.min(W, H) * 0.3 * (0.8 + 0.2 * Math.sin(t * 0.8));
      F.circle(c, cx, cy, R, null, 0.26 * m, pal.sub, Math.max(1, H * 0.0015));
      F.circle(c, cx, cy, R * 0.62, null, 0.2 * m, pal.sub, 1);
      F.line(c, [[cx - R * 1.3, cy], [cx + R * 1.3, cy]], F.rgba(pal.sub, 0.3 * m), 1, 1);
      F.line(c, [[cx, cy - R * 1.3], [cx, cy + R * 1.3]], F.rgba(pal.sub, 0.3 * m), 1, 1);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * F.TAU + Math.PI / 4;
        F.line(c, [[cx + Math.cos(a) * R * 0.92, cy + Math.sin(a) * R * 0.92], [cx + Math.cos(a) * R * 1.08, cy + Math.sin(a) * R * 1.08]],
          F.rgba(pal.accent, 0.5 * m), Math.max(2, H * 0.0035), 1);
      }
      F.text(c, F.timecode(t, env.fps || 24), W * 0.82, H * 0.82, {
        size: H * 0.022, font: F.fontCSS('mono', H * 0.022), color: pal.sub, align: 'left', baseline: 'middle', alpha: 0.6 * m,
      });
    });

    /* 碎片层：三角/短线按种子分布并随时间旋转（depth 0.7） */
    F.camLayer(ctx, env, C, 0.7, (c) => {
      const n = Math.round(P(env, 'fragments', 12));
      const rng = F.rng(F.hash(env.seed | 0, 33, 7, 2));
      const pulse = 1 + 0.18 * (P(env, 'pulse', 0.6)) * env.beat.punch;
      for (let i = 0; i < n; i++) {
        const bx = rng.range(0.08, 0.92) * W;
        const by = rng.range(0.12, 0.88) * H;
        const len = H * rng.range(0.02, 0.09);
        const ang = rng.range(0, F.TAU) + t * rng.range(-0.9, 0.9);
        const x = bx + Math.sin(t * 0.7 + i) * W * 0.012;
        const y = by + Math.cos(t * 0.5 + i * 1.3) * H * 0.012;
        const ex = x + Math.cos(ang) * len * pulse, ey = y + Math.sin(ang) * len * pulse;
        F.line(c, [[x, y], [ex, ey]], i % 3 === 0 ? F.rgba(pal.accent, 0.5) : F.rgba(pal.sub, 0.4),
          Math.max(1, H * 0.0025), 1);
        if (i % 4 === 0) {
          F.circle(c, x, y, Math.max(2, H * 0.004), F.rgba(pal.fg, 0.45), null);
        }
      }
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_black', size: H * 0.1, track: 0.05,
      maxW: 0.72, cy: 0.47, depth: 0.58,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.15, glow: 0.9,
      decor: (c, u, perf, box) => {
        if (box.active) {
          F.rect(c, -box.w * 0.5 - 8, -box.size * 0.68, box.w + 16, Math.max(1.5, box.size * 0.016), pal.accent, 0.85);
          F.rect(c, -box.w * 0.5 - 8, box.size * 0.66, box.w + 16, Math.max(1.5, box.size * 0.016), pal.accent, 0.85);
        }
      },
    });

    F.filmFinish(ctx, env, C, { vignette: 0.5, grain: 0.42, scan: 0.04, flash: 0.05 });
    F.hud(ctx, env, C, { bars: 0.055, alpha: 0.62 });
  },
});
})();
