/* Folia mode: sonnet — 商籁（电影分镜 / 推拉摇移 / 景深层次） */
(() => {
'use strict';
const F = window.J.FOLIA;
const clamp = F.clamp, lerp = F.lerp;

const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('sonnet', {
  name: '商籁',
  order: 10,
  desc: '电影分镜、字幕条、机位推拉与景深层次，歌词随镜头运动。',
  palettes: ['nocturne', 'crimson', 'ocean', 'ember', 'mono', 'dusk', 'violet'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.9, label: '运镜强度' },
    zoom: { type: 'number', min: 0.8, max: 1.3, def: 1.0, label: '焦距' },
    roll: { type: 'number', min: 0, max: 1.5, def: 0.8, label: '滚转' },
    dof: { type: 'number', min: 0, max: 1, def: 0.5, label: '景深' },
    grain: { type: 'number', min: 0, max: 1, def: 0.4, label: '颗粒' },
    bars: { type: 'number', min: 0.03, max: 0.12, def: 0.075, label: '遮幅' },
    hud: { type: 'bool', def: true, chance: 0.7, label: '取景 HUD' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.9);
    const bars = P(env, 'bars', 0.075);
    const C = F.cine(env, {
      kit: ['dolly-in', 'truck-r', 'push-pull', 'crane-up', 'pan-l', 'quiet', 'dolly-out', 'quick-push'],
      intensity: k, zoom: P(env, 'zoom', 1.0), roll: P(env, 'roll', 0.8),
      dof: P(env, 'dof', 0.5), textDepth: 0.55, focusTrack: 0.8,
    });
    env.cam = C;

    /* 远景：天际线与光晕（depth 0.22，慢速视差） */
    F.camLayer(ctx, env, C, 0.22, (c) => {
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, F.rgba(pal.dim, 0.9));
      g.addColorStop(0.52, F.rgba(pal.bg, 1));
      g.addColorStop(1, F.rgba(pal.ink, 1));
      c.fillStyle = g;
      c.fillRect(-W * 0.15, -H * 0.15, W * 1.3, H * 1.3);
      F.glow(c, W * 0.26, H * 0.28, W * 0.46, pal.ghostA, 0.16 + 0.05 * env.energy);
      F.glow(c, W * 0.78, H * 0.34, W * 0.4, pal.ghostB, 0.12 + 0.04 * env.energy);
      const hz = H * 0.63;
      F.rect(c, -W * 0.15, hz, W * 1.3, H * 0.8, pal.ink, 0.72);
      F.rect(c, -W * 0.15, hz - H * 0.003, W * 1.3, Math.max(1, H * 0.003), pal.sub, 0.25);
    });

    /* 中景：城市剪影（depth 0.46） */
    F.camLayer(ctx, env, C, 0.46, (c) => {
      const rng = F.rng(F.hash(env.seed | 0, 31, 7, 1));
      const hz = H * 0.635;
      for (let i = 0; i < 20; i++) {
        const bw = W * rng.range(0.025, 0.085);
        const bh = H * rng.range(0.04, 0.20);
        const bx = rng.range(-0.08, 1.06) * W;
        F.rect(c, bx, hz - bh, bw, bh, pal.bg, 0.9);
        if (rng.chance(0.65)) {
          F.rect(c, bx + bw * rng.range(0.15, 0.6), hz - bh + bh * rng.range(0.1, 0.5),
            Math.max(1.5, bw * 0.09), Math.max(1.5, bh * 0.03), pal.accent, 0.25 + 0.2 * rng.range(0, 1));
        }
      }
    });

    /* 近景：镜头内几何框与滑动线（depth 0.82，带景深虚化） */
    F.camLayer(ctx, env, C, 0.82, (c) => {
      const m = Math.min(W, H) * 0.06;
      F.rect(c, m, H * bars + m * 0.4, W - m * 2, Math.max(1, H * 0.0014), pal.fg, 0.16);
      F.rect(c, m, H - H * bars - m * 0.4, W - m * 2, Math.max(1, H * 0.0014), pal.fg, 0.16);
      const gh = H * 0.22;
      const gy = H * 0.48 - gh / 2 + Math.sin(t * 0.7) * H * 0.008;
      c.save();
      c.globalAlpha = 0.25;
      for (let i = 0; i < 9; i++) {
        F.rect(c, W * 0.08 + (i / 8) * W * 0.84, gy, Math.max(1, W * 0.0014), gh, pal.sub, 0.28);
      }
      c.restore();
      F.rect(c, W * 0.08, gy, W * 0.84, gh, pal.accent, 0.035 * (1 + env.beat.punch));
    });

    /* 歌词：独立景深层 + 逐单位表演 */
    const yShift = (env.lineIndex >= 0 && env.lineIndex % 2 ? 0.03 : -0.03);
    F.sing(env, C, {
      layout: 'row', fontKey: 'mincho_black', size: H * 0.095, track: 0.05,
      maxW: 0.78, cy: 0.47 + yShift, depth: 0.56,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.13, intensity: 0.7 + 0.4 * k,
      decor: (c, u, perf, box) => {
        if (!box.active) return;
        const x0 = -box.w * 0.5 - box.size * 0.22, x1 = box.w * 0.5 + box.size * 0.22;
        const y0 = -box.size * 0.62, y1 = box.size * 0.62;
        const arm = box.size * 0.13;
        const cc = F.rgba(pal.accent, 0.7 + 0.25 * env.beatAmt);
        F.line(c, [[x0, y0 + arm], [x0, y0], [x0 + arm, y0]], cc, Math.max(1.2, box.size * 0.014), 1);
        F.line(c, [[x1 - arm, y1], [x1, y1], [x1, y1 - arm]], cc, Math.max(1.2, box.size * 0.014), 1);
      },
    });

    /* 镜头后处理 + HUD */
    F.filmFinish(ctx, env, C, {
      letterbox: bars, grain: P(env, 'grain', 0.4), vignette: 0.55, flash: 0.1, topEdge: 0.25,
    });
    if (env.params.hud !== false) {
      F.hud(ctx, env, C, { bars, alpha: 0.75, color: pal.sub, accent: pal.accent });
    }
  },
});
})();
