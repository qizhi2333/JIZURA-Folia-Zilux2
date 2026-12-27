/* Folia mode: vinyl — 黑胶（旋转唱盘 / 唱臂 / 旁排歌词 / 慢推） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('vinyl', {
  name: '黑胶',
  order: 115,
  desc: '旋转黑胶 · 唱臂摆动 · 唱片旁逐词排布歌词，机位缓慢推近。',
  palettes: ['paper', 'nocturne', 'crimson', 'dusk', 'ember', 'jade'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.85, label: '运镜强度' },
    rpm: { type: 'number', min: 0.3, max: 1.4, def: 0.55, label: '转速' },
    arm: { type: 'number', min: 0.2, max: 1.4, def: 0.75, label: '唱臂' },
    sleeve: { type: 'number', min: 0, max: 1, def: 0.6, label: '封套' },
    dof: { type: 'number', min: 0, max: 1, def: 0.4, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.85);
    const C = F.cine(env, {
      kit: ['dolly-in', 'truck-r', 'orbit', 'push-pull', 'pan-l', 'quiet'],
      intensity: k, roll: 0.6, dof: P(env, 'dof', 0.4), textDepth: 0.55, focusTrack: 0.8,
    });
    env.cam = C;

    /* 桌面/封套背景（depth 0.14） */
    F.camLayer(ctx, env, C, 0.14, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const sleeve = P(env, 'sleeve', 0.6);
      if (sleeve > 0.02) {
        const sx = W * 0.5, sy = H * 0.3, sz = H * 0.72;
        c.save();
        c.globalAlpha = 0.28 + 0.2 * sleeve;
        c.fillStyle = pal.dim;
        c.fillRect(sx - sz * 0.76, sy - sz * 0.44, sz * 0.76, sz * 0.76);
        c.strokeStyle = pal.sub;
        c.lineWidth = 1.5;
        c.strokeRect(sx - sz * 0.76, sy - sz * 0.44, sz * 0.76, sz * 0.76);
        c.restore();
      }
      F.glow(c, W * 0.35, H * 0.42, W * 0.38, pal.ghostA, 0.14);
    });

    /* 黑胶唱片（depth 0.46）：圆盘 + 纹路 + 旋转高光 */
    F.camLayer(ctx, env, C, 0.46, (c) => {
      const cx = W * 0.36, cy = H * 0.54, R = H * 0.34;
      const rot = t * P(env, 'rpm', 0.55) * 1.6;
      F.circle(c, cx, cy, R, pal.ink, 0.96, pal.sub, Math.max(1.5, R * 0.008));
      const grooves = F.fast ? 8 : 14;
      for (let i = 1; i <= grooves; i++) {
        const rr = R * (0.28 + (i / grooves) * 0.68);
        F.circle(c, cx, cy, rr, null, 0.16 + 0.06 * (i % 2), pal.sub, 1);
      }
      F.circle(c, cx, cy, R * 0.26, pal.accent, 0.9, pal.fg, 1);
      F.circle(c, cx, cy, R * 0.032, pal.bg, 1, null);
      /* 旋转高光扇形 */
      c.save();
      c.translate(cx, cy);
      c.rotate(rot);
      c.globalAlpha = 0.14;
      c.fillStyle = pal.fg;
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, R * 0.96, -0.32, 0.32);
      c.closePath();
      c.fill();
      c.rotate(-2.7);
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, R * 0.96, -0.22, 0.22);
      c.closePath();
      c.fill();
      c.restore();
    });

    /* 唱臂（depth 0.68）：从右上角支点指向唱片 */
    F.camLayer(ctx, env, C, 0.68, (c) => {
      const px = W * 0.8, py = H * 0.16;
      const ang = (118 + Math.sin(t * 0.5) * 2 + 6 * Math.sin(t * P(env, 'arm', 0.75) * 0.8)) * F.DEG;
      const len = H * 0.52;
      const ex = px + Math.cos(ang) * len, ey = py + Math.sin(ang) * len;
      F.circle(c, px, py, H * 0.036, pal.sub, 0.9, pal.fg, 1.5);
      F.line(c, [[px, py], [ex, ey]], pal.fg, Math.max(3, H * 0.012), 0.9);
      /* 唱头 */
      c.save();
      c.translate(ex, ey);
      c.rotate(ang + Math.PI * 0.5);
      F.rrect(c, -H * 0.022, -H * 0.01, H * 0.044, H * 0.036, H * 0.006, pal.fg, 0.95, pal.sub, 1);
      c.restore();
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'mincho_black', size: H * 0.082, track: 0.05,
      maxW: 0.44, cx: 0.7, cy: 0.54, depth: 0.56,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.12, glow: 0.8,
    });

    F.filmFinish(ctx, env, C, { vignette: 0.56, grain: 0.4 });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.62 });
  },
});
})();
