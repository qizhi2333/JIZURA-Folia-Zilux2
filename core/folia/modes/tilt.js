/* Folia mode: tilt — 倾斜（3D 倾斜卡片 / 视差层 / 随节拍轻推） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('tilt', {
  name: '倾斜',
  order: 130,
  desc: '伪 3D 倾斜卡片、视差层、卡片阴影与高光，镜头随节拍轻推。',
  palettes: null,
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.9, label: '运镜强度' },
    tilt: { type: 'number', min: 0, max: 1, def: 0.55, label: '倾斜' },
    cards: { type: 'number', min: 2, max: 5, def: 3, label: '卡片数' },
    dof: { type: 'number', min: 0, max: 1, def: 0.4, label: '景深' },
    punch: { type: 'number', min: 0, max: 1, def: 0.6, label: '节拍轻推' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.9);
    const C = F.cine(env, {
      kit: ['roll', 'dolly-in', 'truck-r', 'push-pull', 'orbit', 'dolly-out'],
      intensity: k, roll: 1.1 * P(env, 'tilt', 0.55), dof: P(env, 'dof', 0.4),
      textDepth: 0.6, focusTrack: 0.7, punch: P(env, 'punch', 0.6),
    });
    env.cam = C;

    /* 背景（depth 0.14） */
    F.camLayer(ctx, env, C, 0.14, (c) => {
      const g = c.createRadialGradient(W * 0.5, H * 0.42, H * 0.06, W * 0.5, H * 0.5, W * 0.74);
      g.addColorStop(0, pal.dim);
      g.addColorStop(1, pal.bg);
      c.fillStyle = g;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      F.glow(c, W * 0.28, H * 0.26, W * 0.3, pal.ghostA, 0.14);
      F.glow(c, W * 0.78, H * 0.74, W * 0.28, pal.ghostB, 0.1);
    });

    /* 倾斜卡片组（每个 card 是一个深度层的透视矩形） */
    const cards = Math.round(P(env, 'cards', 3));
    const tilt = P(env, 'tilt', 0.55);
    for (let i = cards - 1; i >= 0; i--) {
      const d = 0.34 + (i / Math.max(1, cards)) * 0.36;
      F.camLayer(ctx, env, C, d, (c) => {
        const cw = W * 0.42, ch = H * 0.36;
        const ox = W * (0.5 + (i - (cards - 1) / 2) * 0.06);
        const oy = H * (0.49 + (i - (cards - 1) / 2) * 0.03);
        const ang = (i - (cards - 1) / 2) * 6 * tilt + Math.sin(t * 0.5 + i) * 2 * tilt;
        c.save();
        c.translate(ox, oy);
        c.rotate(ang * F.DEG);
        /* 卡片阴影 */
        c.save();
        c.globalAlpha = 0.35;
        c.fillStyle = '#000';
        c.fillRect(-cw / 2 + 14, -ch / 2 + 18, cw, ch);
        c.restore();
        /* 卡片主体 */
        c.fillStyle = i === Math.floor(cards / 2) ? pal.dim : pal.ink;
        c.globalAlpha = 0.92;
        c.fillRect(-cw / 2, -ch / 2, cw, ch);
        c.globalAlpha = 0.22;
        c.strokeStyle = pal.fg;
        c.lineWidth = Math.max(1, H * 0.0018);
        c.strokeRect(-cw / 2, -ch / 2, cw, ch);
        /* 高光条 */
        const g = c.createLinearGradient(-cw / 2, -ch / 2, cw / 2, ch / 2);
        g.addColorStop(0, F.rgba(pal.fg, 0.14));
        g.addColorStop(0.35, F.rgba(pal.fg, 0));
        g.addColorStop(1, F.rgba(pal.accent, 0.08));
        c.fillStyle = g;
        c.fillRect(-cw / 2, -ch / 2, cw, ch);
        c.restore();
      });
    }

    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_black', size: H * 0.1, track: 0.04,
      maxW: 0.7, cy: 0.49, depth: 0.62,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.14, glow: 0.85,
    });

    F.filmFinish(ctx, env, C, { vignette: 0.5, grain: 0.34, flash: 0.04 });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.6 });
  },
});
})();
