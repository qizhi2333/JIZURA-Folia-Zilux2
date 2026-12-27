/* Folia mode: miside — 立体掉落（灰阶立体挤出 / 打字机逐字 / 俯冲后回弹） */
(() => {
'use strict';
const F = window.J.FOLIA;
const P = (env, k, d) => {
  const v = env.params && env.params[k];
  return typeof v === 'number' && isFinite(v) ? v : d;
};

F.register('miside', {
  name: '立体掉落',
  order: 105,
  desc: '打字机逐字浮现 · 灰阶立体挤出 · 逐单位坠地回弹，机位俯冲拉回。',
  palettes: ['mono', 'paper', 'nocturne', 'crimson', 'dusk'],
  params: {
    camera: { type: 'number', min: 0.4, max: 1.4, def: 0.95, label: '运镜强度' },
    depth: { type: 'number', min: 0.2, max: 1.4, def: 0.8, label: '立体挤出' },
    drop: { type: 'number', min: 0.2, max: 1.4, def: 0.8, label: '坠落幅度' },
    grid: { type: 'number', min: 0, max: 1, def: 0.6, label: '灰阶网格' },
    dof: { type: 'number', min: 0, max: 1, def: 0.35, label: '景深' },
  },
  draw(env) {
    const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal, t = env.t;
    const k = P(env, 'camera', 0.95);
    const C = F.cine(env, {
      kit: ['crane-down', 'quick-push', 'dolly-in', 'roll', 'tilt-up', 'pan-l'],
      intensity: k, roll: 0.7, dof: P(env, 'dof', 0.35), textDepth: 0.6, focusTrack: 0.8, punch: 0.8,
    });
    env.cam = C;

    /* 灰阶空间背景（depth 0.15）：透视网格地面 */
    F.camLayer(ctx, env, C, 0.15, (c) => {
      c.fillStyle = pal.bg;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, pal.bg);
      g.addColorStop(0.6, pal.dim);
      g.addColorStop(1, pal.ink);
      c.fillStyle = g;
      c.fillRect(-W * 0.2, -H * 0.2, W * 1.4, H * 1.4);
      const grid = P(env, 'grid', 0.6);
      if (grid > 0.02) {
        const hz = H * 0.64;
        c.save();
        c.globalAlpha = 0.3 * grid;
        c.strokeStyle = pal.sub;
        c.lineWidth = 1;
        for (let i = -8; i <= 8; i++) {
          c.beginPath();
          c.moveTo(W * 0.5 + i * W * 0.035, hz);
          c.lineTo(W * 0.5 + i * W * 0.22, H * 1.2);
          c.stroke();
        }
        const scroll = (t * 0.6) % 1;
        for (let i = 0; i < 8; i++) {
          const kk = ((i + scroll) / 8);
          const y = hz + Math.pow(kk, 2) * (H * 1.2 - hz);
          c.beginPath();
          c.moveTo(0, y); c.lineTo(W, y); c.stroke();
        }
        c.restore();
      }
    });

    /* 中景：悬浮立体块（灰阶方块，随镜头视差移动） */
    F.camLayer(ctx, env, C, 0.44, (c) => {
      const rng = F.rng(F.hash(env.seed | 0, 37, 3, 2));
      for (let i = 0; i < 7; i++) {
        const bx = rng.range(0.08, 0.9) * W;
        const by = rng.range(0.14, 0.7) * H + Math.sin(t * 0.8 + i) * H * 0.012;
        const sz = H * rng.range(0.025, 0.06);
        c.save();
        c.translate(bx, by);
        c.rotate((rng.range(-30, 30) + t * 12) * F.DEG);
        c.globalAlpha = 0.22;
        c.fillStyle = pal.sub;
        c.fillRect(-sz / 2, -sz / 2, sz, sz);
        c.restore();
      }
    });

    /* 立体挤出文字层 */
    const depthK = P(env, 'depth', 0.8);
    const dropK = P(env, 'drop', 0.8);
    F.sing(env, C, {
      layout: 'row', fontKey: 'gothic_black', size: H * 0.105, track: 0.03,
      maxW: 0.76, cy: 0.5, depth: 0.62,
      color: pal.fg, activeColor: pal.accent, glowColor: pal.accent,
      activeScale: 1.13, glow: 0.7,
      offset: (u, perf, ev) => {
        const fall = perf.status === 'waiting' ? (1 - perf.enter) : 0;
        return { dy: -fall * H * 0.18 * dropK + (perf.status === 'active' ? Math.sin(ev.t * 9 + (u.index || 0)) * H * 0.004 * dropK : 0) };
      },
      decor: (c, u, perf, box) => {
        const n = F.fast ? 2 : 5;
        if (box.active) {
          for (let d = n; d >= 1; d--) {
            F.text(c, String(u.text), d * box.size * 0.02 * depthK, d * box.size * 0.025 * depthK, {
              size: box.size, font: box.font, color: d % 2 ? pal.ink : pal.sub, track: 0.03,
              align: 'center', baseline: 'middle', alpha: 0.28 + (n - d) * 0.08,
            });
          }
        }
      },
    });

    F.filmFinish(ctx, env, C, { vignette: 0.58, grain: 0.48, scan: 0.045, flash: 0.03 });
    F.hud(ctx, env, C, { bars: 0.06, alpha: 0.65 });
  },
});
})();
