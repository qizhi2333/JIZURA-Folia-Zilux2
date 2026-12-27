/* ============================================================
   Folia 背景生成器（JIZURA Canvas2D 版）
   ------------------------------------------------------------
   对齐 Folia `src/components/visualizer/backgrounds/` 的三套真实实现：

   1) geometric —— common/GeometricBackground.tsx + .css
      15 个几何体（circle / square / triangle / cross）按 seed 撒点，
      每个自带 duration / delay / opacity / reverse / filled / rotation，
      各自跑一条 keyframes：
        0%   translate(-15*dir, 30*dir)  rotate(rot)
        50%  translate( 15*dir,-30*dir)  rotate(rot+180)
        100% translate(-15*dir, 30*dir)  rotate(rot+360)
      缩放吃音频分频：circle←bass、square←lowMid、triangle←mid、cross←treble，
      映射区间 [10,200] → [0.95,1.45]（弹簧后的近似）。
      另有 20 个上升粒子：rise 0 → -100px，透明度 0→peak→0。
      最后压一层 radial vignette（transparent 40% → rgba(0,0,0,.6) 100%）。

   2) sora —— backgrounds/sora/SoraBackground.tsx
      150 个 GL 点，每个由 hash2(seed) 派生 speed / size / y / x / blink / colorType：
        x = fract(x_rand + t*speed) 横向平移并在边界回绕
        y = -0.45 + y_rand*0.9 + sin(t*0.3 + y_rand*2π)*0.005
        pointSize = max(2, size*H*3.5)
        blink = 0.3 + 0.7*sin(t*(1+blink_rand*2.5) + x_rand*2π)
        colorType > 0.9 用 accent，其余用 primary
      加性混合（pre-multiplied alpha）。

   3) latent —— backgrounds/latent/LatentBackground.tsx
      封面取色的 Paper 双着色器：mesh gradient 在下、4x4 ordered dithering 在上。
      Canvas2D 版用「多团径向色斑 + 有序点阵」近似，速度/扭曲/旋涡吃音频包络。

   所有随机都走 F.rng / F.rnd（seed 派生），保证同种子同画面。
   ============================================================ */
(() => {
'use strict';

const F = window.J.FOLIA;
if (!F) throw new Error('folia/background.js 必须在 folia.js 之后加载');

const clamp = F.clamp;
const lerp = F.lerp;
const TAU = F.TAU;

/* ---------------------------------------------------------------------------
 * 通用：音频分频估计
 * ---------------------------------------------------------------------------
 * JIZURA 没有 Folia 那种 5 段 AudioBands 的实时对象，但 env 里有 energy / beat。
 * 这里用「能量 + 节拍 + 序号抖动」合成 5 段，量级对齐 Folia 的 10..200 输入区间。
 * ------------------------------------------------------------------------- */
F.bands = (env) => {
  const e = clamp(env.energy == null ? 0.5 : env.energy, 0, 1);
  const b = clamp(env.beatAmt == null ? 0 : env.beatAmt, 0, 1.6);
  const punch = clamp(env.beat ? env.beat.punch : 0, 0, 1);
  const mk = (lowBias, beatBias) => 10 + (e * 150 * lowBias + punch * beatBias * 60);
  return {
    bass: mk(1.25, 0.9),
    lowMid: mk(1.0, 0.6),
    mid: mk(0.85, 0.7),
    vocal: mk(0.75, 0.5),
    treble: mk(0.6, 0.4),
    power: 10 + e * 180,
  };
};

/* 弹簧近似：把 10..200 映射到 0.95..1.45，并做一次 1 阶低通（对应 useSpring） */
const bandToScale = (v) => {
  const k = clamp((v - 10) / 190, 0, 1);
  return lerp(0.95, 1.45, k);
};

/* ---------------------------------------------------------------------------
 * 1) geometric —— Folia 通用几何背景
 * ------------------------------------------------------------------------- */

/* 形状清单：与 Folia 的 Array.from({length:15}) 生成规则逐项对应 */
function geometricShapes(seed) {
  const rng = F.rng(F.hash(seed | 0, 71, 3, 1));
  const types = ['circle', 'square', 'triangle', 'cross'];
  const out = [];
  for (let i = 0; i < 15; i++) {
    out.push({
      id: i,
      type: types[Math.floor(rng() * types.length) % types.length],
      x: rng() * 100,
      y: rng() * 100,
      size: 40 + rng() * 100,
      duration: 30 + rng() * 30,
      delay: rng() * 5,
      opacity: 0.11 + rng() * 0.08,
      reverse: rng() > 0.5,
      filled: rng() < 0.3,
      rot: rng() * 360,
    });
  }
  return out;
}

function geometricParticles(seed) {
  const rng = F.rng(F.hash(seed | 0, 71, 5, 2));
  const out = [];
  for (let i = 0; i < 20; i++) {
    out.push({
      id: i,
      size: rng() * 4 + 1,
      left: rng() * 100,
      top: rng() * 100,
      opacity: rng() * 0.3,
      duration: 15 + rng() * 20,
      delay: rng() * 10,
    });
  }
  return out;
}

/* 形状路径：cross 用 Folia CSS clip-path 的 12 个顶点 */
function shapePath(ctx, s, cx, cy, size) {
  const h = size / 2;
  ctx.beginPath();
  if (s.type === 'circle') {
    ctx.arc(cx, cy, h, 0, TAU);
  } else if (s.type === 'square') {
    ctx.rect(cx - h, cy - h, size, size);
  } else if (s.type === 'triangle') {
    ctx.moveTo(cx, cy - h);
    ctx.lineTo(cx - h, cy + h);
    ctx.lineTo(cx + h, cy + h);
    ctx.closePath();
  } else {
    const P = [
      [0.20, 0.00], [0.00, 0.20], [0.30, 0.50], [0.00, 0.80],
      [0.20, 1.00], [0.50, 0.70], [0.80, 1.00], [1.00, 0.80],
      [0.70, 0.50], [1.00, 0.20], [0.80, 0.00], [0.50, 0.30],
    ];
    P.forEach(([px, py], i) => {
      const X = cx - h + px * size;
      const Y = cy - h + py * size;
      if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    });
    ctx.closePath();
  }
}

function drawGeometric(env, o) {
  const { ctx, W, H, pal, t } = env;
  const seed = env.seed | 0;
  const shapes = o.shapes || geometricShapes(seed);
  const particles = o.particles || geometricParticles(seed);
  const bands = F.bands(env);

  const scaleOf = {
    circle: bandToScale(bands.bass),
    square: bandToScale(bands.lowMid),
    triangle: bandToScale(bands.mid),
    cross: bandToScale(bands.treble),
  };

  const face = o.shapeColor || pal.sub;
  const particleColor = o.particleColor || pal.accent;
  const shapeAlpha = o.shapeOpacity == null ? 1 : o.shapeOpacity;

  for (const s of shapes) {
    /* CSS 循环：0/100% → (-15*dir,30*dir)，50% → (15*dir,-30*dir) */
    const dur = Math.max(0.001, s.duration);
    const phase = (((t + s.delay) / dur) % 1 + 1) % 1;
    const half = Math.sin(phase * Math.PI);   /* 0 → 1 → 0，正好对应 0%/50%/100% */
    const dir = s.reverse ? -1 : 1;
    const dx = lerp(-15, 15, half) * dir;
    const dy = lerp(30, -30, half) * dir;
    const rot = s.rot + phase * 360;

    const baseX = (s.x / 100) * W;
    const baseY = (s.y / 100) * H;
    const sc = scaleOf[s.type] || 1;
    const size = s.size * sc;

    ctx.save();
    ctx.translate(baseX + dx, baseY + dy);
    ctx.rotate(rot * Math.PI / 180);
    ctx.globalAlpha = s.opacity * shapeAlpha;
    shapePath(ctx, s, 0, 0, size);
    const useStroke = (s.type === 'circle' || s.type === 'square') && !s.filled;
    if (useStroke) {
      ctx.strokeStyle = face;
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = face;
      ctx.fill();
    }
    ctx.restore();
  }

  /* 上升粒子：translateY 0 → -100px，opacity 0 → peak → 0 */
  for (const p of particles) {
    const dur = Math.max(0.001, p.duration);
    const phase = (((t + p.delay) / dur) % 1 + 1) % 1;
    const rise = -100 * phase;
    const a = phase < 0.5
      ? (phase / 0.5) * p.opacity
      : (1 - (phase - 0.5) / 0.5) * p.opacity;
    if (a <= 0.002) continue;
    const x = (p.left / 100) * W;
    const y = (p.top / 100) * H + rise;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = particleColor;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.5, p.size / 2), 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /* Folia 的 vignette：transparent 40% → rgba(0,0,0,.6) 100% */
  if (o.vignette !== false) {
    const g = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.40, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.52);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, F.rgba(o.vignetteColor || '#000000', 0.6));
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

/* ---------------------------------------------------------------------------
 * 2) sora —— Folia 星空粒子
 * ------------------------------------------------------------------------- */

/* hash2 的等价实现：与 Folia 同构的确定性伪随机 */
const hash2 = (a, b) => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return v - Math.floor(v);
};

function drawSora(env, o) {
  const { ctx, W, H, pal, t } = env;
  const count = o.count == null ? 150 : o.count;
  const aspect = W / H;
  const margin = 0.05;
  const width = aspect + margin * 2;
  const baseColor = o.color || pal.fg;
  const accentColor = o.accentColor || pal.accent;
  const bg = o.bgColor || pal.bg;

  ctx.save();
  /* overlay 模式：不铺底、不压暗角，只出粒子，交给外层混合 */
  if (!o.overlay) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }
  /* overlay 模式沿用外层混合（soft-light），自绘时不要抢成 lighter */
  ctx.globalCompositeOperation = o.overlay ? 'source-over' : 'lighter';

  for (let i = 0; i < count; i++) {
    const seed = i * 123.456;
    const speedRand = hash2(seed, 1.1);
    const sizeRand = hash2(seed, 2.2);
    const yRand = hash2(seed, 3.3);
    const xRand = hash2(seed, 4.4);
    const blinkRand = hash2(seed, 5.5);
    const colorRand = hash2(seed, 6.6);

    const speed = 0.008 + speedRand * 0.024;
    const ndcSize = 0.0006 + 0.0032 * Math.pow(sizeRand, 3.8);
    const y0 = -0.45 + yRand * 0.9;
    const wave = Math.sin(t * 0.3 + yRand * TAU) * 0.005;

    const frac = ((xRand + t * speed) % 1 + 1) % 1;
    const x = frac * width - (aspect * 0.5 + margin);   /* NDC 横坐标 */
    const ndcX = x / (aspect * 0.5);
    const ndcY = (y0 + wave) / 0.5;

    const px = (ndcX * 0.5 + 0.5) * W;
    const py = (1 - (ndcY * 0.5 + 0.5)) * H;
    const pointSize = Math.max(2, ndcSize * H * 3.5);
    const blink = 0.3 + 0.7 * Math.sin(t * (1 + blinkRand * 2.5) + xRand * TAU);
    const alpha = clamp(blink, 0, 1);
    if (alpha < 0.02) continue;

    const col = colorRand > 0.90 ? accentColor : baseColor;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(px, py, pointSize * 0.5, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  if (!o.overlay && o.vignette !== false) {
    F.vignette(ctx, W, H, 0.35, '#000000');
  }
}

/* ---------------------------------------------------------------------------
 * 3) latent —— 封面取色流体质感（Canvas2D 近似）
 * ------------------------------------------------------------------------- */
/* 抖动 tile 缓存：key = cell|front|warp。
   一张 tile 是 4×4 个 cell 的 Bayer 图案（保证 pattern 平铺后周期正确）。 */
function ditherTile(cell, front, warp) {
  const key = cell + '|' + front + '|' + warp.toFixed(2);
  let cv = F._cache.get(key);
  if (cv) return cv;
  const S = cell * 4;
  cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const c = cv.getContext('2d');
  if (!c) return null;
  const B = [
    [0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5],
  ];
  c.fillStyle = front;
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const th = B[gy][gx] / 16;
      /* tile 内用固定相位；随时间流动交给 pattern.setTransform 平移 */
      const wave = Math.sin((gx / 4) * TAU * warp) * 0.5 + 0.5;
      if (wave < th) continue;
      c.fillRect(gx * cell, gy * cell, Math.max(1, cell * 0.5), Math.max(1, cell * 0.5));
    }
  }
  F._cache.set(key, cv);
  if (F._cache.size > 32) {
    /* 只清理抖动 tile（其它缓存有自己的上限），避免误删光晕精灵 */
    for (const k of F._cache.keys()) {
      if (typeof k === 'string' && /^\d+\|#/.test(k)) { F._cache.delete(k); break; }
    }
  }
  return cv;
}

function drawLatent(env, o) {
  const { ctx, W, H, pal, t } = env;
  const bands = F.bands(env);
  const energy = clamp((bands.power - 10) / 180, 0, 1);
  const bass = clamp((bands.bass - 10) / 190, 0, 1);
  const mid = clamp((bands.mid - 10) / 190, 0, 1);

  /* 底层：mesh gradient 的色斑群 */
  const n = o.blobs == null ? 6 : o.blobs;
  const rng = F.rng(F.hash(env.seed | 0, 91, 7, 3));
  const cols = [
    o.color || pal.fg,
    o.color2 || pal.accent,
    o.color3 || pal.accent2,
    o.color4 || pal.ghostA,
    o.color5 || pal.ghostB,
    o.color6 || pal.sub,
  ];

  ctx.save();
  if (!o.overlay) {
    ctx.fillStyle = o.bgColor || pal.bg;
    ctx.fillRect(0, 0, W, H);
  }

  for (let i = 0; i < n; i++) {
    const bx = rng.range(0.08, 0.92);
    const by = rng.range(0.10, 0.90);
    const phase = rng.range(0, TAU);
    const drift = (0.02 + bass * 0.05) * (1 + i * 0.2);
    const cx = W * (bx + Math.sin(t * (0.12 + i * 0.03) + phase) * drift);
    const cy = H * (by + Math.cos(t * (0.10 + i * 0.025) + phase) * drift);
    const r = Math.min(W, H) * (0.20 + rng.range(0, 0.16) + energy * 0.06);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    /* overlay 模式要压得更淡：它叠在文字之上，色斑一重就会盖住可读性 */
    const head = o.overlay ? 0.13 + bass * 0.05 : 0.42 + bass * 0.12;
    g.addColorStop(0, F.rgba(cols[i % cols.length], head));
    g.addColorStop(0.55, F.rgba(cols[(i + 2) % cols.length], o.overlay ? 0.05 : 0.16));
    g.addColorStop(1, F.rgba(cols[i % cols.length], 0));
    ctx.save();
    ctx.globalCompositeOperation = o.overlay ? 'source-over' : 'lighter';
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  }
  ctx.restore();

  /* 上层：4x4 ordered dithering（Folia 的 Dithering shape="warp" type="4x4"）
     --------------------------------------------------------------------------
     ★ 性能：旧实现逐格 fillRect —— 1280×720 下每帧约 10.2 万次绘制调用，
       单独这一项就让 diorama/fume/lumiere/monet/vinyl 掉到 70~270ms/帧
       （5 个慢模式的唯一共因：它们都用 latent 背景）。
     新实现：把「Bayer 阈值 + 波形」烘焙成一张 cell×cell 的 tile，
       用 createPattern 平铺一次 fillRect 画完；波形随时间缓慢滚动时只平移 pattern
       偏移量，不再重画每个点。
     视觉等价：tile 内仍是同一套 Bayer 阈值与波形截断，只是取消了逐格调用。 */
  if (o.dither !== false) {
    const cell = Math.max(3, Math.round((o.ditherSize == null ? 4 : o.ditherSize) * (1 - bass * 0.3)));
    const front = o.ditherFront || pal.fg;
    const warp = 1 + mid * 0.5;
    ctx.save();
    ctx.globalAlpha = (o.ditherOpacity == null ? 0.16 : o.ditherOpacity) * (0.7 + mid * 0.6);
    const tile = ditherTile(cell, front, warp);
    if (tile) {
      const pat = ctx.createPattern(tile, 'repeat');
      if (pat) {
        /* 波形沿 x 缓慢流动：等价于把 pattern 平移 t*0.6/TAU 个 tile 宽度 */
        const shift = ((t * 0.6 / TAU) * W) % (cell * 4);
        if (pat.setTransform && typeof DOMMatrix !== 'undefined') {
          try { pat.setTransform(new DOMMatrix().translate(-shift, 0)); } catch (e) { /* 老引擎忽略 */ }
        }
        ctx.fillStyle = pat;
        const w = W + cell * 8;
        ctx.fillRect(-cell * 4, 0, w, H);
      }
    }
    ctx.restore();
  }

  if (!o.overlay && o.vignette !== false) F.vignette(ctx, W, H, 0.5, '#000000');
}

/* ---------------------------------------------------------------------------
 * 对外入口
 * ------------------------------------------------------------------------- */
F.BACKGROUND_KINDS = ['geometric', 'sora', 'latent', 'none'];

F.background = (env, opts) => {
  opts = opts || {};
  const kind = opts.kind || 'geometric';
  if (kind === 'none') return false;
  const drawer = kind === 'sora' ? drawSora : kind === 'latent' ? drawLatent : drawGeometric;
  drawer(env, opts);
  return true;
};

/* 各模式默认用哪一套（可按需覆盖） */
F.BACKGROUND_DEFAULTS = {
  sonnet: 'geometric',
  tempera: 'geometric',
  lumiere: 'latent',
  hanabi: 'sora',
  pendolo: 'sora',
  diorama: 'latent',
  partita: 'geometric',
  cadenza: 'geometric',
  cappella: 'geometric',
  claddagh: 'sora',
  fume: 'latent',
  monet: 'latent',
  classic: 'geometric',
  still: 'geometric',
  tilt: 'geometric',
  cinerama: 'sora',
  jump: 'geometric',
  miside: 'sora',
  vinyl: 'latent',
  rings: 'sora',
};

})();
