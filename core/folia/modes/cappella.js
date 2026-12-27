/* Folia mode: cappella — 群唱（对话气泡 / 横移扫过群聊 / 逐词浮现） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('cappella', {
  name: '群唱',
  order: 65,
  desc: '聊天气泡与头像占位构成的多人对话歌词，镜头横移扫过气泡群。',
  palettes: ['mint', 'ocean', 'sakura', 'neon', 'dusk', 'nocturne', 'paper'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.85, label: '运镜强度' },
    bubbles: { type: 'number', min: 4, max: 10, def: 7, label: '气泡数' },
    avatars: { type: 'number', min: 0, max: 1, def: 0.7, label: '头像占位' },
    drift: { type: 'number', min: 0, max: 1, def: 0.6, label: '漂浮' },
    dof: { type: 'number', min: 0, max: 1, def: 0.3, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.85);
    const C = F.cine(env, {
      kit: ['truck-r', 'truck-l', 'pan-r', 'push-pull', 'crane-down', 'quiet'],
      intensity: k, dof: P(env, 'dof', 0.3), textDepth: 0.58, focusTrack: 0.8,
    });
    env.cam = C;

    /* 背景：聊天壁纸（depth 0.16） */
    F.camLayer(ctx, env, C, 0.16, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const rng = F.rng(F.hash(env.seed | 0, 17, 3, 1));
      for (let i = 0; i < 22; i++) {
        const x = rng.range(0, 1.2) * W;
        const y = rng.range(0, 1.2) * H;
        const r = H * rng.range(0.008, 0.03);
        F.circle(c, x, y, r, F.rgba(i % 3 === 0 ? pal.accent : pal.sub, 0.09), null);
      }
      F.glow(c, W * 0.2, H * 0.22, W * 0.34, pal.ghostA, 0.14);
      F.glow(c, W * 0.85, H * 0.7, W * 0.32, pal.ghostB, 0.1);
    });

    /* 气泡群（depth 0.48）：左右交替的圆角气泡 + 小尾巴，随镜头产生视差 */
    F.camLayer(ctx, env, C, 0.48, (c) => {
      const n = Math.round(P(env, 'bubbles', 7));
      const rng = F.rng(F.hash(env.seed | 0, 29, 5, 2));
      const drift = P(env, 'drift', 0.6);
      for (let i = 0; i < n; i++) {
        const left = i % 2 === 0;
        const bw = W * rng.range(0.12, 0.28);
        const bh = H * rng.range(0.05, 0.11);
        const bx = (left ? rng.range(0.04, 0.34) : rng.range(0.56, 0.9)) * W;
        const by = H * (0.12 + (i / Math.max(1, n)) * 0.74) + Math.sin(t * 0.7 + i * 1.1) * H * 0.012 * drift;
        const isAccent = i % 3 === 0;
        const fill = isAccent ? pal.accent : pal.dim;
        const al = isAccent ? 0.75 : 0.85;
        F.rrect(c, bx, by, bw, bh, bh * 0.42, fill, al, F.rgba(pal.fg, 0.12), 1);
        /* 小尾巴 */
        c.save();
        c.globalAlpha = al;
        c.fillStyle = fill;
        c.beginPath();
        if (left) {
          c.moveTo(bx + bw * 0.1, by + bh * 0.85);
          c.lineTo(bx - bh * 0.18, by + bh * 1.1);
          c.lineTo(bx + bw * 0.24, by + bh);
        } else {
          c.moveTo(bx + bw * 0.9, by + bh * 0.85);
          c.lineTo(bx + bw + bh * 0.18, by + bh * 0.95);
          c.lineTo(bx + bw * 0.76, by + bh);
        }
        c.closePath(); c.fill();
        c.restore();
        /* 气泡内两条占位文本线 */
        F.rect(c, bx + bw * 0.12, by + bh * 0.34, bw * rng.range(0.42, 0.68), bh * 0.12,
          isAccent ? pal.bg : pal.sub, 0.5);
        F.rect(c, bx + bw * 0.12, by + bh * 0.58, bw * rng.range(0.26, 0.52), bh * 0.09,
          isAccent ? pal.bg : pal.sub, 0.32);
      }
    });

    /* 头像占位（depth 0.7）：气泡旁的小圆 + 首字母刻度 */
    F.camLayer(ctx, env, C, 0.7, (c) => {
      if (P(env, 'avatars', 0.7) <= 0.05) return;
      const n = Math.round(P(env, 'bubbles', 7));
      const rng = F.rng(F.hash(env.seed | 0, 43, 7, 3));
      for (let i = 0; i < n; i++) {
        const left = i % 2 === 0;
        const r = H * 0.026;
        const ax = left ? W * rng.range(0.035, 0.05) : W * rng.range(0.95, 0.965);
        const ay = H * (0.145 + (i / Math.max(1, n)) * 0.74);
        F.circle(c, ax, ay, r, F.rgba(i % 2 ? pal.accent2 : pal.accent, 0.5), 0.8, pal.fg, 1);
        F.rect(c, ax - r * 0.35, ay - r * 0.3, r * 0.7, r * 0.45, pal.bg, 0.55);
      }
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_med', size: H * 0.09, track: 0.03,
      maxW: 0.68, cy: 0.5, depth: 0.6,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.12, glow: 0.75,
    });

    F.filmFinish(ctx, env, C, { vignette: 0.45, grain: 0.32, topEdge: 0.16 });
    F.hud(ctx, env, C, { bars: 0.055, alpha: 0.6 });
  },
});
})();
