/* Folia mode: partita — 云阶（阶梯字幕 / 掌机摇移 / 逐词错峰） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('partita', {
  name: '云阶',
  order: 61,
  desc: '逐词点亮的阶梯字幕，机位沿阶梯缓缓上摇，像缓慢书写的手写 PV。',
  palettes: ['nocturne', 'ocean', 'violet', 'dusk', 'jade', 'paper', 'mono'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.85, label: '运镜强度' },
    steps: { type: 'number', min: 0.03, max: 0.12, def: 0.07, label: '阶梯高度' },
    stagger: { type: 'number', min: 0, max: 1, def: 0.7, label: '错峰' },
    glow: { type: 'number', min: 0, max: 1, def: 0.55, label: '光晕' },
    dof: { type: 'number', min: 0, max: 1, def: 0.35, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.85);
    const C = F.cine(env, {
      kit: ['crane-up', 'truck-r', 'tilt-up', 'dolly-in', 'pan-l', 'push-pull'],
      intensity: k, dof: P(env, 'dof', 0.35), textDepth: 0.58, focusTrack: 0.8,
    });
    env.cam = C;

    /* 背景：阶梯云线（depth 0.24） */
    F.camLayer(ctx, env, C, 0.24, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const n = 9;
      for (let i = 0; i < n; i++) {
        const y = H * (0.12 + i / n * 0.86);
        c.beginPath();
        c.moveTo(-W * 0.2, y);
        for (let s = 0; s <= 24; s++) {
          const x = -W * 0.2 + (s / 24) * W * 1.4;
          c.lineTo(x, y + Math.sin(s * 0.5 + i * 0.7 + t * 0.3) * H * 0.012);
        }
        c.strokeStyle = F.rgba(pal.sub, 0.16 + 0.05 * (i % 2));
        c.lineWidth = Math.max(1, H * 0.0012);
        c.stroke();
      }
      F.glow(c, W * 0.78, H * 0.22, W * 0.32, pal.ghostA, 0.16);
      F.glow(c, W * 0.2, H * 0.7, W * 0.28, pal.ghostB, 0.1);
    });

    /* 阶梯过道块（depth 0.42，随摄像机产生深度位移） */
    F.camLayer(ctx, env, C, 0.42, (c) => {
      const n = 6;
      for (let i = 0; i < n; i++) {
        const x = W * (0.1 + i * 0.15), y = H * (0.62 + i * 0.04);
        F.rrect(c, x, y, W * 0.14, H * 0.04, H * 0.01, F.rgba(pal.dim, 0.5), 0.65, pal.sub, 1);
        F.rect(c, x + W * 0.02, y + H * 0.018, W * (0.02 + 0.05 * ((i + Math.floor(t)) % 2 ? 0.6 : 1)), H * 0.004, pal.accent, 0.5);
      }
    });

    /* 前景大阶梯线（depth 0.8） */
    F.camLayer(ctx, env, C, 0.8, (c) => {
      const y = H * 0.5;
      c.beginPath();
      for (let i = 0; i < 9; i++) {
        const stepX = W * 0.15;
        const sx = W * 0.02 + i * stepX;
        const sy = y - i * H * P(env, 'steps', 0.07) * 0.4;
        c.lineTo(sx, sy);
        c.lineTo(sx, sy + H * 0.01);
      }
      c.strokeStyle = F.rgba(pal.accent, 0.22);
      c.lineWidth = Math.max(1, H * 0.002);
      c.stroke();
    });

    F.sing(env, C, {
      layout: 'steps', fontKey: 'mincho_black', size: H * 0.096, track: 0.04,
      maxW: 0.76, cy: 0.42, depth: 0.58,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.12, glow: 0.55 + P(env, 'glow', 0.55) * 0.6, intensity: 0.6 + P(env, 'stagger', 0.7) * 0.6,
      decor: (c, u, perf, box) => {
        if (box.active) {
          const x0 = -box.w * 0.5 - 14, x1 = box.w * 0.5 + 14;
          F.line(c, [[x0, box.size * 0.72], [x1, box.size * 0.72]], F.rgba(pal.accent, 0.8), Math.max(1.5, box.size * 0.022), 1);
          F.circle(c, x0 - box.size * 0.12, box.size * 0.72, Math.max(2, box.size * 0.055), pal.accent, 0.9, null);
        }
      },
    });

    F.filmFinish(ctx, env, C, { vignette: 0.52, grain: 0.34, flash: 0.05 });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.65 });
  },
});
})();
