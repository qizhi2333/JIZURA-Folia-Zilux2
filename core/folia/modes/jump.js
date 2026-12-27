/* Folia mode: jump — 跳一跳（方块小人逐拍跳跃 / 低机位跟拍） */
(() => {
'use strict';
const F = window.J.FOLIA;
const clamp = F.clamp;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('jump', {
  name: '跳一跳',
  order: 75,
  desc: '方块小人逐拍跳跃、平台逐段出现、气泡歌词卡随之弹出。',
  palettes: ['sakura', 'mint', 'ocean', 'dusk', 'paper', 'jade'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.9, label: '运镜强度' },
    blocks: { type: 'number', min: 4, max: 9, def: 6, label: '平台数' },
    jump: { type: 'number', min: 0.3, max: 1.4, def: 0.8, label: '跳跃幅度' },
    candy: { type: 'number', min: 0, max: 1, def: 0.6, label: '糖果色' },
    dof: { type: 'number', min: 0, max: 1, def: 0.3, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.9);
    const C = F.cine(env, {
      kit: ['truck-r', 'truck-l', 'pan-r', 'push-pull', 'crane-down', 'quick-push'],
      intensity: k, roll: 0.5, dof: P(env, 'dof', 0.3), textDepth: 0.52, focusTrack: 0.8, punch: 0.9,
    });
    env.cam = C;

    /* 天空与云（depth 0.16） */
    F.camLayer(ctx, env, C, 0.16, (c) => {
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, pal.bg);
      g.addColorStop(0.7, pal.dim);
      g.addColorStop(1, pal.ink);
      c.fillStyle = g;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      for (let i = 0; i < 4; i++) {
        const cx = ((0.15 + i * 0.27) * W + t * W * 0.01) % (W * 1.2);
        const cy = H * (0.16 + (i % 2) * 0.12);
        F.circle(c, cx, cy, H * 0.06, F.rgba(pal.fg, 0.08), null);
        F.circle(c, cx + H * 0.07, cy + H * 0.01, H * 0.045, F.rgba(pal.fg, 0.07), null);
      }
    });

    /* 平台（depth 0.45）：方块地基随拍移动 */
    F.camLayer(ctx, env, C, 0.45, (c) => {
      const n = Math.round(P(env, 'blocks', 6));
      const rng = F.rng(F.hash(env.seed | 0, 21, 7, 1));
      const candy = P(env, 'candy', 0.6);
      for (let i = 0; i < n; i++) {
        const bw = W * rng.range(0.07, 0.13);
        const bh = H * rng.range(0.06, 0.12);
        const bx = W * (0.02 + i * 0.16) - ((t * W * 0.025) % (W * 0.16));
        const by = H * (0.68 + (i % 3) * 0.04);
        F.rrect(c, bx, by, bw, bh, bh * 0.14, pal.ink, 0.9, pal.sub, 1);
        F.rect(c, bx, by, bw, Math.max(2, bh * 0.12), i % 2 ? pal.accent : pal.accent2, 0.7 + 0.3 * candy);
      }
    });

    /* 主角：方块小人（depth 0.68），随节拍抛物线跳跃 */
    F.camLayer(ctx, env, C, 0.68, (c) => {
      const B = env.beat || { since: 0, len: 0.5, punch: 0 };
      const jump = P(env, 'jump', 0.8);
      const ph = clamp((B.since || 0) / Math.max(0.25, (B.len || 0.5) * 1.3));
      const hop = Math.sin(Math.PI * ph) * H * 0.11 * jump;
      const px = W * (0.36 + 0.04 * Math.sin(t * 0.5));
      const py = H * 0.6 - hop;
      const s = H * 0.05;
      F.rrect(c, px - s * 0.6, py - s * 0.4, s * 1.2, s * 1.1, s * 0.16, pal.accent, 0.95, pal.fg, 1);
      F.circle(c, px, py - s * 0.8, s * 0.42, pal.fg, 0.95, null);
      F.circle(c, px + s * 0.16, py - s * 0.85, Math.max(1.5, s * 0.06), pal.bg, 1, null);
      /* 阴影随高度缩小 */
      const shr = clamp(1 - hop / (H * 0.16));
      F.circle(c, px, H * 0.715, s * 0.6 * shr, F.rgba(pal.bg, 0.35), null);
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_black', size: H * 0.092, track: 0.04,
      maxW: 0.7, cy: 0.34, depth: 0.56,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.14, glow: 0.8,
      decor: (c, u, perf, box) => {
        if (box.active) {
          F.rrect(c, -box.w * 0.5 - 18, -box.size * 0.72, box.w + 36, box.size * 1.36, box.size * 0.34, null, 1, pal.accent, Math.max(1.5, box.size * 0.025));
        }
      },
    });

    F.filmFinish(ctx, env, C, { vignette: 0.4, grain: 0.26, topEdge: 0.12 });
    F.hud(ctx, env, C, { bars: 0.055, alpha: 0.58 });
  },
});
})();
