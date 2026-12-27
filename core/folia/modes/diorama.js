/* Folia mode: diorama — 镜台（多层 3D 视差 / 景深 / 水面倒影） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('diorama', {
  name: '镜台',
  order: 120,
  desc: '伪 3D 层叠景片、粒子景深与水镜涟漪，镜头缓慢环绕推近。',
  palettes: ['ocean', 'violet', 'nocturne', 'jade', 'dusk'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 1.0, label: '运镜强度' },
    layers: { type: 'number', min: 3, max: 7, def: 5, label: '景片层数' },
    dof: { type: 'number', min: 0, max: 1, def: 0.65, label: '景深' },
    ripple: { type: 'number', min: 0, max: 1, def: 0.6, label: '水镜' },
    bloom: { type: 'number', min: 0, max: 1, def: 0.5, label: '光晕' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 1.0);
    const C = F.cine(env, {
      kit: ['orbit', 'dolly-in', 'crane-up', 'truck-r', 'push-pull', 'crane-down', 'roll'],
      intensity: k, dof: P(env, 'dof', 0.65), textDepth: 0.55, focusTrack: 0.7, breath: 1.2,
    });
    env.cam = C;

    /* 远空（depth 0.12） */
    F.camLayer(ctx, env, C, 0.12, (c) => {
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, pal.bg);
      g.addColorStop(0.55, pal.dim);
      g.addColorStop(1, pal.ink);
      c.fillStyle = g;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.5, H * 0.3, W * 0.5, pal.ghostA, 0.18);
      F.glow(c, W * 0.25, H * 0.4, W * 0.35, pal.ghostB, 0.1);
    });

    /* 层叠景片：每层一个独立 depth，山形/矩形剪影，形成 2.5D 视差 */
    const layers = Math.round(P(env, 'layers', 5));
    for (let li = 0; li < layers; li++) {
      const d = 0.28 + (li / Math.max(1, layers - 1)) * 0.55;
      F.camLayer(ctx, env, C, d, (c) => {
        const rng = F.rng(F.hash(env.seed | 0, 71, li + 1, 3));
        const baseY = H * (0.45 + li * 0.085);
        const col = li % 2 ? pal.ink : F.mix(pal.ink, pal.accent2, 0.12);
        c.beginPath();
        c.moveTo(-W * 0.3, H * 1.3);
        c.lineTo(-W * 0.3, baseY + H * 0.05);
        const seg = 7;
        for (let s = 0; s <= seg; s++) {
          const x = -W * 0.3 + (s / seg) * W * 1.6;
          const h = H * (0.04 + rng() * 0.11) * (1 + li * 0.12);
          c.lineTo(x, baseY - h + Math.sin(t * 0.25 + li * 0.9 + s) * H * 0.006);
        }
        c.lineTo(W * 1.3, H * 1.3);
        c.closePath();
        c.globalAlpha = 0.5 + li * 0.07;
        c.fillStyle = col;
        c.fill();
        c.globalAlpha = 0.18;
        c.strokeStyle = pal.sub;
        c.lineWidth = Math.max(1, H * 0.0014);
        c.stroke();
      });
    }

    /* 前景：漂浮粒子 + 水镜反光（depth 0.9） */
    F.camLayer(ctx, env, C, 0.9, (c) => {
      F.particles(c, W, H, t, 46, F.hash(env.seed | 0, 91, 5, 2), pal.accent, { up: true, alpha: 0.35, scale: 0.8 });
      const rip = P(env, 'ripple', 0.6);
      if (rip > 0.02) {
        for (let i = 0; i < 4; i++) {
          const ph = ((t * 0.35 + i * 0.25) % 1 + 1) % 1;
          const rx = W * (0.5 + Math.sin(t * 0.2 + i) * 0.18);
          const ry = H * 0.86;
          F.circle(c, rx, ry, W * (0.04 + ph * 0.2), null, (1 - ph) * 0.3 * rip, pal.accent2, Math.max(1, H * 0.0018));
        }
      }
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'mincho_black', size: H * 0.098, track: 0.06,
      maxW: 0.74, cy: 0.47, depth: 0.56,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.13, glow: 0.9, haloAlpha: 0.3,
    });

    F.filmFinish(ctx, env, C, {
      vignette: 0.58, grain: 0.32, flash: 0.07 * P(env, 'bloom', 0.5), topEdge: 0.2,
    });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.6 });
  },
});
})();
