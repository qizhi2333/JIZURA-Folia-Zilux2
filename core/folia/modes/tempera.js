/* Folia mode: tempera — 拼贴（剖面式横移 + 色块视差 + 网点） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('tempera', {
  name: '拼贴',
  order: 20,
  desc: '网点、撕纸色块与反色文字块构成的拼贴，横移镜头逐层错位。',
  palettes: ['paper', 'sakura', 'crimson', 'ember', 'mono', 'mint', 'dusk'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.85, label: '运镜强度' },
    blocks: { type: 'number', min: 3, max: 9, def: 6, label: '色块数' },
    halftone: { type: 'number', min: 0, max: 1, def: 0.55, label: '网点' },
    tilt: { type: 'number', min: 0, max: 1, def: 0.5, label: '倾斜' },
    invert: { type: 'bool', def: false, chance: 0.35, label: '反色块' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.85);
    const C = F.cine(env, {
      kit: ['truck-r', 'truck-l', 'roll', 'pan-r', 'quick-push', 'quiet'],
      intensity: k, roll: P(env, 'tilt', 0.5) * 1.2, dof: 0.35, textDepth: 0.6, focusTrack: 0.6,
    });
    env.cam = C;

    /* 纸面底色层 */
    F.camLayer(ctx, env, C, 0.15, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const g = c.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, F.rgba(pal.dim, 0.55));
      g.addColorStop(1, F.rgba(pal.bg, 0));
      c.fillStyle = g;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
    });

    /* 色块拼贴：按种子固定位置，靠摄像机视差错动 */
    F.camLayer(ctx, env, C, 0.42, (c) => {
      const rng = F.rng(F.hash(env.seed | 0, 53, 5, 2));
      const n = Math.round(P(env, 'blocks', 6));
      for (let i = 0; i < n; i++) {
        const bw = W * rng.range(0.11, 0.32);
        const bh = H * rng.range(0.07, 0.22);
        const bx = rng.range(-0.05, 0.85) * W;
        const by = rng.range(0.08, 0.78) * H;
        const rot = rng.range(-8, 8) * 0.01;
        const col = i % 3 === 0 ? pal.accent : (i % 3 === 1 ? pal.accent2 : pal.ink);
        c.save();
        c.translate(bx + bw / 2, by + bh / 2 + Math.sin(t * 0.6 + i) * H * 0.004);
        c.rotate(rot);
        c.globalAlpha = 0.78;
        c.fillStyle = col;
        c.fillRect(-bw / 2, -bh / 2, bw, bh);
        c.restore();
        if (i % 2 === 0) {
          F.rect(c, bx + bw * 0.1, by + bh * 0.7, bw * 0.5, Math.max(1.5, H * 0.006), pal.fg, 0.35);
        }
      }
      if (P(env, 'halftone', 0.55) > 0.05 && !F.fast) {
        F.halftone(c, W, H, 18, pal.accent, 0.25 * P(env, 'halftone', 0.55), env.seed | 0);
      }
    });

    /* 反色文字带：一条随镜头横移的横幅 */
    F.camLayer(ctx, env, C, 0.68, (c) => {
      const bh = H * 0.19;
      const by = H * 0.47 - bh / 2;
      if (env.params.invert) {
        F.rect(c, -W * 0.1, by, W * 1.2, bh, pal.fg, 0.92);
      } else {
        F.rect(c, -W * 0.1, by, W * 1.2, bh, pal.ink, 0.55);
      }
      F.rect(c, -W * 0.1, by, W * 1.2, Math.max(1, H * 0.002), pal.accent, 0.8);
    });

    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_black', size: H * 0.1, track: 0.02,
      maxW: 0.76, cy: 0.47, depth: 0.7,
      color: env.params.invert ? pal.bg : pal.fg,
      activeColor: env.params.invert ? pal.accent : pal.accent,
      glowColor: pal.accent, activeScale: 1.16, haloTone: 0,
      decor: (c, u, perf, box) => {
        if (box.active) {
          F.rect(c, -box.w * 0.5 - 10, box.size * 0.56, box.w + 20, Math.max(2, box.size * 0.05), pal.accent, 0.9);
        }
      },
    });

    F.filmFinish(ctx, env, C, { vignette: 0.4, grain: 0.35, scan: 0.045 });
    F.hud(ctx, env, C, { bars: 0.055, alpha: 0.6, inset: 0.035 });
  },
});
})();
