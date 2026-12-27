/* ============================================================
   Folia 文字运动 + 电影摄像机内核（JIZURA Canvas2D 版）
   ------------------------------------------------------------
   两个层次都按「绝对时间求值」写成纯函数，随意 seek 同一 t 结果一致：

   1) 文字单位运动（原有接口，保持兼容）
      F.perform / F.MOTION_LAYOUTS / F.motion / F.motion.*
      每行切成词/字单位，各自 waiting → active → passed 生命周期。

   2) 统一电影摄像机（本次重写的核心）
      F.cine(env, cfg)        解析当前镜头的机位（关键帧 + 缓动 + PV 路径）
      F.camTransform(...)     按景深 depth 做 2.5D 视差 / 推拉 / 摇移 / 滚转
      F.camLayer(...)         在摄像机空间里画一层（可带景深模糊）
      F.sing(env, cam, opts)  歌词层：随摄像机运动 + 逐单位表演 + 逐字点亮
      F.filmGrain / F.filmFinish / F.hud  镜头式后处理与取景 HUD

   镜头设计参考 folia-major 0.8.4 Sonnet 的思路（独立实现，未复制源码）：
      · 每个镜头是确定性的关键帧机位（shot path），不是正弦摆动
      · PV 式进度曲线：ExpoOut 快速入镜 → 中段近匀速推进 → 末段柔和收束
      · 手持呼吸（分层不可通约正弦）在揭示完成后渐入
      · 镜头切换处用缩放冲击 / 柔化模拟转场，焦点随语义单位平滑跟踪

   加载顺序：mp4-muxer → engine → folia → folia/motion → folia/background → folia/modes/* → host → app
   ============================================================ */
(() => {
'use strict';

const F = window.J.FOLIA;
if (!F) throw new Error('folia/motion.js 必须在 folia.js 之后加载');

const clamp = F.clamp;
const lerp = F.lerp;
const E = F.E;
const TAU = F.TAU;
const DEG = F.DEG;

/* ---------------------------------------------------------------------------
 * 缓动 / 贝塞尔
 * ------------------------------------------------------------------------- */
const easeOutBack = (x, s) => {
  const c = (s == null ? 1.35 : s) + 1;
  const v = clamp(x) - 1;
  return 1 + c * v * v * v + (s == null ? 1.35 : s) * v * v;
};
const easeOutQuint = (x) => 1 - Math.pow(1 - clamp(x), 5);
const easeInOutQuint = (x) => {
  const v = clamp(x);
  return v < 0.5 ? 16 * v * v * v * v * v : 1 - Math.pow(-2 * v + 2, 5) / 2;
};
const easeOutExpo = (x) => {
  const v = clamp(x);
  return v >= 1 ? 1 : 1 - Math.pow(2, -10 * v);
};
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };

/** CSS 式 cubic-bezier 求解（与 Sonnet 的 resolveCubicBezier 同思路，独立实现） */
F.cubicBezier = (x1, y1, x2, y2, value) => {
  const target = clamp(value);
  if (target <= 0 || target >= 1) return target;
  const coord = (p1, p2, t) => {
    const inv = 1 - t;
    return 3 * inv * inv * t * p1 + 3 * inv * t * t * p2 + t * t * t;
  };
  let lo = 0, hi = 1, param = target;
  for (let i = 0; i < 12; i++) {
    const x = coord(x1, x2, param);
    if (x < target) lo = param; else hi = param;
    param = (lo + hi) / 2;
  }
  return coord(y1, y2, param);
};
const easeFilmic = (v) => F.cubicBezier(0.65, 0, 0.35, 1, v);
const easeSnapIn = (v) => F.cubicBezier(0.22, 1, 0.36, 1, v);

/* ---------------------------------------------------------------------------
 * 单位在时刻 t 的表演状态（兼容旧接口）
 * ------------------------------------------------------------------------- */
F.perform = (env, unit, o) => {
  o = o || {};
  const t = env.t;
  const lead = o.lead == null ? 0.30 : o.lead;
  const pop = o.pop == null ? 0.34 : o.pop;
  const drift = o.drift == null ? 1 : o.drift;
  const stagger = o.stagger == null ? 1 : o.stagger;
  const intensity = o.intensity == null ? 1 : o.intensity;
  const energy = env.energy || 0.5;
  const beat = env.beatAmt || 0;
  const idx = unit.index | 0;

  const status = t > unit.end ? 'passed' : (t < unit.start - lead ? 'waiting' : 'active');

  const enterDur = 0.30;
  const enterRaw = clamp((t - (unit.start - lead)) / enterDur);
  const enter = easeOutQuint(enterRaw);

  const outDur = o.outDur == null ? 0.55 : o.outDur;
  const lineEnd = env.timing ? env.timing.end : unit.end;
  const outRaw = clamp((t - (lineEnd - outDur)) / outDur);
  const exit = easeInOutQuint(outRaw);

  const up = F.unitProgress(t, unit);
  const popK = t < unit.start ? 0 : (t > unit.end ? 1 : up);
  const popCurve = popK < 0.32
    ? easeOutBack(popK / 0.32, 1.2)
    : 1 - easeInOutQuint((popK - 0.32) / 0.68) * 0.85;
  const popScale = 1 + pop * popCurve * intensity;

  const passedT = t > unit.end ? clamp((t - unit.end) / 3.2) : 0;
  const passedE = easeOutQuint(passedT);
  const driftDir = (F.srnd(env.seed, idx, 41) >= 0 ? 1 : -1);
  const driftX = passedE * driftDir * 26 * drift;
  const driftY = -passedE * 22 * drift;
  const driftRot = passedE * (6 + F.srnd(env.seed, idx, 43) * 10) * drift;

  const waitE = 1 - enter;
  const waitDirX = (idx % 2 === 0 ? -1 : 1);
  const waitX = waitE * waitDirX * 46;
  const waitY = waitE * 26;
  const waitRot = waitE * 16 * (idx % 2 === 0 ? -1 : 1);

  let dx = 0, dy = 0, rot = 0, alpha = 1, blur = 0, scale = 1;

  if (status === 'waiting') {
    dx = waitX;
    dy = waitY;
    rot = waitRot;
    scale = 0.62 + enter * 0.38;
    alpha = enter * 0.9;
    blur = (1 - enter) * 12;
  } else if (status === 'active') {
    dx = 0;
    dy = -popScale * 3 * intensity + Math.sin(t * 2.1 + idx * 0.7) * 2.2 * energy;
    rot = (1 - enter) * waitRot * 0.5;
    scale = popScale;
    alpha = 0.92 + enter * 0.08;
    blur = (1 - enter) * 6;
  } else {
    dx = driftX;
    dy = driftY;
    rot = driftRot;
    scale = 1 - passedE * 0.04;
    alpha = 0.86 * (1 - exit * 0.92);
    blur = passedE * 2.2 + exit * 14;
  }

  const reveal = status === 'waiting'
    ? 0
    : (status === 'passed' ? 1 : clamp((t - unit.start) / Math.max(0.12, unit.dur * 0.8)));

  const inv = F.unitEnvelope(t, unit);
  const glow = (0.18 + inv * 1.05) * intensity + beat * 0.12;

  const colorMix = status === 'active'
    ? 0.35 + 0.45 * Math.sin(Math.PI * clamp(up)) * intensity
    : (status === 'passed' ? 0.10 : 0);

  return {
    status, dx, dy, rot, scale, alpha, blur,
    glow: Math.max(0, glow),
    colorMix, reveal,
    pop: popCurve,
    passed: passedE,
    enter,
    charStagger: stagger,
  };
};

/* ---------------------------------------------------------------------------
 * 旧版布局注册表（F.motion 兼容保留）
 * ------------------------------------------------------------------------- */
const LAYOUTS = {
  center(env, o) {
    const { W, H } = env;
    const units = env.units;
    const n = Math.max(1, units.length);
    const maxW = W * (o.widthRatio || 0.74);
    const boxH = H * (o.heightRatio || 0.62);
    const rowH = Math.min(boxH / n, H * 0.16);
    const y0 = H * 0.5 - (n - 1) * rowH * 0.5;
    return units.map((u, i) => ({
      x: W * 0.5,
      y: y0 + i * rowH,
      rot: 0,
      align: 'center',
      maxW,
      rowH,
    }));
  },
  stagger(env, o) {
    const out = LAYOUTS.center(env, o);
    const W = env.W;
    return out.map((p, i) => Object.assign({}, p, {
      x: p.x + (i % 2 === 0 ? -1 : 1) * W * (o.spread || 0.10),
      rot: (i % 2 === 0 ? -1 : 1) * (1.2 + (i % 3) * 0.8),
    }));
  },
  scatter(env, o) {
    const { W, H, seed } = env;
    const n = Math.max(1, env.units.length);
    return env.units.map((u, i) => {
      const k = n > 1 ? i / (n - 1) : 0.5;
      const gx = 0.16 + F.rnd(seed, i, 11, 1) * 0.68;
      const gy = 0.22 + k * 0.52 + (F.rnd(seed, i, 12, 2) - 0.5) * 0.12;
      return {
        x: W * gx,
        y: H * gy,
        rot: (F.rnd(seed, i, 13, 3) - 0.5) * 10,
        align: 'center',
        maxW: W * (o.widthRatio || 0.34),
      };
    });
  },
  column(env, o) {
    const { W, H } = env;
    const n = Math.max(1, env.units.length);
    const half = Math.ceil(n / 2);
    return env.units.map((u, i) => {
      const left = i < half;
      const row = left ? i : i - half;
      const rows = left ? half : n - half;
      const rowH = Math.min(H * 0.52 / Math.max(1, rows), H * 0.18);
      return {
        x: W * (left ? 0.28 : 0.72),
        y: H * 0.5 + (row - (rows - 1) / 2) * rowH,
        rot: left ? -1.5 : 1.5,
        align: 'center',
        maxW: W * (o.widthRatio || 0.34),
      };
    });
  },
  stairs(env, o) {
    const { W, H } = env;
    const n = Math.max(1, env.units.length);
    const stepX = W * 0.40 / Math.max(1, n - 1 || 1);
    const stepY = H * 0.30 / Math.max(1, n - 1 || 1);
    return env.units.map((u, i) => ({
      x: W * 0.30 + i * stepX,
      y: H * 0.36 + i * stepY,
      rot: 0,
      align: 'left',
      maxW: W * (o.widthRatio || 0.5),
    }));
  },
  vertical(env, o) {
    const { W, H } = env;
    const n = Math.max(1, env.units.length);
    const colH = H * 0.62;
    return env.units.map((u, i) => ({
      x: W * (o.colX || 0.5),
      y: H * 0.5 - colH * 0.5 + (n > 1 ? colH * (i / (n - 1)) : colH * 0.5),
      rot: 0,
      align: 'center',
      maxW: W * (o.widthRatio || 0.34),
    }));
  },
};
F.MOTION_LAYOUTS = LAYOUTS;

/* 旧版 F.motion 保留（新渲染器默认不走它，仅兼容旧调用方） */
F.motion = (env, opts) => {
  opts = opts || {};
  const ctx = env.ctx;
  const pal = env.pal;
  const units = env.units || [];
  if (!units.length) return null;
  const layoutName = opts.layout || 'center';
  const layoutFn = LAYOUTS[layoutName] || LAYOUTS.center;
  const anchors = layoutFn(env, opts.layoutOpt || {});
  const fontKey = opts.fontKey || 'gothic_black';
  const track = opts.track == null ? 0.04 : opts.track;
  const baseSize = opts.size || env.H * 0.10;
  const color = opts.color || pal.fg;
  const activeColor = opts.activeColor || pal.accent;
  const glowColor = opts.glowColor || pal.accent;
  const lineAlpha = opts.alpha == null ? 1 : opts.alpha;
  const boxes = [];
  let size = baseSize;
  if (opts.fit !== false) {
    const maxW = Math.min.apply(null, anchors.map((a) => a.maxW || env.W * 0.8));
    ctx.save();
    for (const u of units) {
      for (let s = baseSize; s > 8; s -= baseSize * 0.04) {
        const w = F.measure(ctx, String(u.text), F.fontCSS(fontKey, s), track);
        if (w <= maxW) { size = Math.min(size, s); break; }
        if (s < baseSize * 0.06) { size = Math.min(size, 8); break; }
      }
    }
    ctx.restore();
  }
  size = Math.max(10, size);
  const font = F.fontCSS(fontKey, size);
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const a = anchors[i] || anchors[anchors.length - 1];
    const perf = F.perform(env, u, opts);
    const alpha = perf.alpha * lineAlpha;
    if (alpha <= 0.004) continue;
    if (typeof opts.decorate === 'function') {
      try { opts.decorate(ctx, a, perf, u, env); } catch (e) { /* decor failure is non-fatal */ }
    }
    const drawX = a.x + perf.dx;
    const drawY = a.y + perf.dy;
    const textW = F.measure(ctx, String(u.text), font, track);
    const originX = a.align === 'left' ? drawX : drawX - textW / 2;
    ctx.save();
    ctx.translate(drawX, drawY);
    ctx.rotate((a.rot + perf.rot) * DEG);
    ctx.scale(perf.scale, perf.scale);
    ctx.translate(-drawX, -drawY);
    if (typeof opts.drawUnit === 'function') {
      opts.drawUnit(ctx, u, perf, { x: drawX, y: drawY, w: textW, size, originX, alpha }, env);
    } else {
      const col = F.mix(color, activeColor, perf.colorMix);
      F.text(ctx, String(u.text), a.align === 'left' ? originX : drawX, drawY, {
        size, font, color: col, track,
        align: a.align === 'left' ? 'left' : 'center',
        baseline: 'middle',
        alpha,
        glow: perf.glow * (opts.glowScale == null ? 1 : opts.glowScale),
        glowColor,
        glowSize: opts.glowSize == null ? 0.34 : opts.glowSize,
        blur: 0,
      });
    }
    ctx.restore();
    boxes.push({ unit: u, perf, x: drawX, y: drawY, w: textW });
  }
  if (!boxes.length) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x - b.w / 2); x1 = Math.max(x1, b.x + b.w / 2);
    y0 = Math.min(y0, b.y - size / 2); y1 = Math.max(y1, b.y + size / 2);
  }
  return { x0, x1, y0, y1, size, boxes };
};

F.motion.perCharLift = (env, unit, size, o) => {
  o = o || {};
  const t = env.t;
  const chars = F.graphemes(String(unit.text));
  const n = Math.max(1, chars.length);
  const span = Math.max(0.12, unit.end - unit.start);
  return chars.map((ch, i) => {
    const cs = unit.start + span * (i / n) * 0.9;
    const k = clamp((t - cs) / Math.max(0.08, span * 0.5));
    const e = easeOutBack(k, 1.4);
    const boost = o.amp == null ? 0.35 : o.amp;
    return {
      ch,
      dy: (1 - e) * size * boost,
      scale: 0.85 + e * 0.15,
      alpha: k,
      rot: (1 - e) * (i % 2 === 0 ? -8 : 8),
    };
  });
};

F.motion.beatPulse = (env, amp) => {
  const beat = env.beat;
  const k = Math.max(0, 1 - (beat.since || 0) / Math.max(0.12, (beat.len || 0.5) * 0.7));
  return 1 + Math.pow(k, 2.2) * (amp == null ? 0.06 : amp);
};

F.motion.typewriter = (env, unit, cps) => {
  const speed = cps == null ? 18 : cps;
  return clamp((env.t - unit.start) * speed);
};

/* ===========================================================================
 * 统一电影摄像机
 * =========================================================================== */

const SHOT_LABEL = {
  'dolly-in': 'DOLLY IN',
  'dolly-out': 'DOLLY OUT',
  'truck-r': 'TRUCK →',
  'truck-l': 'TRUCK ←',
  'crane-up': 'CRANE UP',
  'crane-down': 'CRANE DOWN',
  'pan-r': 'PAN →',
  'pan-l': 'PAN ←',
  'push-pull': 'PUSH / PULL',
  'roll': 'DUTCH ROLL',
  'orbit': 'ORBIT',
  'handheld': 'HANDHELD',
  'tilt-up': 'TILT UP',
  'quick-push': 'SNAP PUSH',
  'whip-pan': 'WHIP PAN',
  'quiet': 'DRIFT',
};
F.SHOT_LABEL = SHOT_LABEL;

/* PV 式镜头进度：ExpoOut 入镜 → 匀速中段 → 柔和收束（与 Sonnet 0.8.4 同思想） */
function pvProgress(u) {
  u = clamp(u);
  if (u < 0.18) return easeOutExpo(u / 0.18) * 0.22;
  if (u < 0.78) return 0.22 + ((u - 0.18) / 0.6) * 0.56;
  const s = (u - 0.78) / 0.22;
  return 0.78 + (1 - (1 - s) * (1 - s)) * 0.22;
}

/* 单个镜头的确定性机位关键帧（x/y 为画面宽高比例，roll 为度） */
function shotPath(kind, u, r) {
  const e = pvProgress(u);
  const lin = clamp(u);
  const sx = r() < 0.5 ? -1 : 1;
  const sy = r() < 0.5 ? -1 : 1;
  const jz = 1 + (r() - 0.5) * 0.05;
  const out = { zoom: 1.12, x: 0, y: 0, yaw: 0, pitch: 0, roll: 0, focus: 0.5 };
  switch (kind) {
    case 'dolly-in':
      out.zoom = 1.10 + 0.26 * e;
      out.x = -sx * 0.03 + sx * 0.06 * e;
      out.y = 0.018 * (1 - e) - 0.012 * e;
      out.yaw = sx * 0.28 * Math.sin(Math.PI * e);
      out.pitch = -0.14 * (1 - e) + 0.05 * e;
      out.roll = sx * 1.6 * (1 - e);
      out.focus = 0.32 + 0.36 * e;
      break;
    case 'dolly-out':
      out.zoom = 1.34 - 0.24 * e;
      out.x = sx * 0.04 * (1 - e);
      out.y = -0.016 * e;
      out.yaw = -sx * 0.3 * e;
      out.pitch = 0.11 * e;
      out.roll = -sx * 1.4 * e;
      out.focus = 0.65 - 0.3 * e;
      break;
    case 'truck-r':
    case 'truck-l': {
      const dir = kind === 'truck-r' ? 1 : -1;
      out.zoom = 1.26 + 0.05 * e;
      out.x = lerp(-0.065, 0.065, e) * dir;
      out.y = 0.008 * Math.sin(Math.PI * e) * sy;
      out.yaw = lerp(-0.75, 0.75, e) * dir;
      out.pitch = 0.05;
      out.roll = dir * 0.9 * Math.sin(Math.PI * e);
      out.focus = 0.45 + 0.12 * e;
      break;
    }
    case 'crane-up':
    case 'crane-down': {
      const dir = kind === 'crane-up' ? 1 : -1;
      out.zoom = 1.24 + 0.07 * e;
      out.x = 0.016 * Math.sin(Math.PI * e) * sx;
      out.y = lerp(0.065, -0.065, e) * dir;
      out.yaw = sx * 0.22;
      out.pitch = lerp(0.55, -0.55, e) * dir;
      out.roll = -sx * 1.1 * e;
      out.focus = 0.5 + 0.14 * (e - 0.5);
      break;
    }
    case 'pan-l':
    case 'pan-r': {
      const dir = kind === 'pan-r' ? 1 : -1;
      out.zoom = 1.28 + 0.05 * e;
      out.yaw = lerp(-1.1, 1.1, e) * dir;
      out.x = lerp(0.03, -0.03, e) * dir;
      out.y = 0.012 * (e - 0.5) * sy;
      out.pitch = 0.08;
      out.roll = -dir * 0.8 * Math.sin(Math.PI * e);
      out.focus = 0.5 + 0.1 * e;
      break;
    }
    case 'push-pull': {
      const k1 = clamp(u / 0.55);
      const k2 = clamp((u - 0.55) / 0.45);
      const z1 = 1.10 + 0.24 * easeFilmic(k1);
      out.zoom = k1 < 1 ? z1 : lerp(1.34, 1.16, easeFilmic(k2));
      out.x = sx * 0.026 * Math.sin(Math.PI * u);
      out.y = -0.016 * Math.sin(Math.PI * u);
      out.pitch = 0.08 * Math.sin(Math.PI * u);
      out.roll = sx * 1.2 * Math.sin(Math.PI * u * 1.5) * (1 - u * 0.4);
      out.focus = 0.28 + 0.44 * Math.sin(Math.PI * clamp(u * 1.05));
      break;
    }
    case 'roll':
      out.zoom = 1.28 + 0.06 * e;
      out.roll = lerp(-5.5, 4.0, e) * sx;
      out.x = sx * 0.03 * (e * 2 - 1);
      out.y = 0.016 * (e * 2 - 1) * sy;
      out.yaw = sx * 0.45 * Math.sin(Math.PI * e);
      out.pitch = 0.12 * (e - 0.5);
      out.focus = 0.5;
      break;
    case 'orbit': {
      const ph = (e - 0.5) * 2.0;
      out.zoom = 1.26 + 0.08 * Math.cos(e * Math.PI * 1.1);
      out.x = 0.06 * Math.sin(ph) * sx;
      out.yaw = 0.85 * Math.sin(ph) * sx;
      out.y = 0.018 * Math.sin(ph * 1.5);
      out.roll = sx * 2.2 * Math.sin(e * Math.PI);
      out.pitch = 0.18 * Math.sin(e * Math.PI);
      out.focus = 0.5 + 0.14 * Math.sin(e * Math.PI);
      break;
    }
    case 'handheld':
      out.zoom = 1.18 + 0.10 * e;
      out.x = sx * 0.032 * Math.sin(e * 2.6 + 0.4) + 0.012 * Math.sin(e * 9.1);
      out.y = 0.022 * Math.cos(e * 2.1) + 0.01 * Math.sin(e * 7.7);
      out.yaw = 0.48 * Math.sin(e * 1.8) * sx;
      out.pitch = 0.28 * Math.cos(e * 1.4);
      out.roll = 1.6 * Math.sin(e * 1.2) * sx + 0.6 * Math.sin(e * 5.3);
      out.focus = 0.5 + 0.2 * Math.sin(e * Math.PI);
      break;
    case 'tilt-up':
      out.zoom = 1.26 + 0.07 * e;
      out.pitch = lerp(0.65, -0.4, e);
      out.y = lerp(0.065, -0.045, e);
      out.x = sx * 0.02 * e;
      out.roll = -sx * 2.0 * e;
      out.yaw = sx * 0.18 * e;
      out.focus = 0.5;
      break;
    case 'quick-push': {
      const ee = easeOutExpo(clamp(lin / 0.5));
      out.zoom = 1.05 + 0.32 * ee + 0.03 * e;
      out.roll = sx * 2.4 * (1 - ee);
      out.x = sx * 0.028 * (1 - ee);
      out.y = -0.016 * (1 - ee);
      out.yaw = sx * 0.32 * (1 - ee);
      out.focus = 0.42 + 0.12 * ee;
      break;
    }
    case 'whip-pan': {
      const ee = easeOutExpo(clamp(lin / 0.35));
      out.zoom = 1.26 + 0.06 * e;
      out.yaw = sx * 1.9 * (1 - ee);
      out.x = -sx * 0.09 * (1 - ee);
      out.roll = -sx * 3.2 * (1 - ee);
      out.y = 0.012 * Math.sin(Math.PI * e);
      out.focus = 0.5;
      break;
    }
    case 'quiet':
    default:
      out.zoom = 1.08 + 0.12 * e;
      out.x = sx * 0.018 * (e - 0.5);
      out.y = -0.012 * e;
      out.yaw = 0.16 * (e - 0.5) * sx;
      out.pitch = 0.08 * (e - 0.5);
      out.roll = sx * 0.6 * Math.sin(e * Math.PI);
      out.focus = 0.5;
      break;
  }
  out.zoom *= jz;
  return out;
}

/* 当前时刻的镜头区间与索引 */
function resolveShotWindow(env, lines, idx) {
  if (!lines.length || idx < 0) {
    const first = lines.length ? lines[0].start : 0;
    return { idx: -1, start: first - 8, end: first };
  }
  /* 多行镜头组：像 Folia Sonnet 一样，一个镜头跨 1–4 行，机位在整组里连续运动，
     不再每一行重新起一个镜头（否则运镜每句归零，观感像 PPT 翻页）。分组由 seed 决定且确定性。 */
  const seed = (env && env.seed) | 0;
  const starts = [];
  let i = 0, shotNo = 0;
  while (i < lines.length) {
    const ln = lines[i];
    const st = ln.start;
    let len = 1 + (F.hash(seed, shotNo * 977 + 31, 47, 5) % 3); // 1..3 lines
    /* 段落/能量变化处切镜：长句或高能量行后减小长度 */
    let j = i;
    let endAbs = ln.vocalEnd != null ? ln.vocalEnd : (ln.end != null ? ln.end : (ln.visEnd != null ? ln.visEnd : ln.start + 3));
    for (let k = 1; k < len && i + k < lines.length; k++) {
      const nxt = lines[i + k];
      const gap = nxt.start - endAbs;
      if (gap > 1.25) break;
      j = i + k;
      endAbs = Math.max(endAbs, nxt.vocalEnd != null ? nxt.vocalEnd : (nxt.end != null ? nxt.end : (nxt.visEnd != null ? nxt.visEnd : nxt.start + 3)));
    }
    const nextStart = j + 1 < lines.length ? lines[j + 1].start : null;
    const segEnd = nextStart != null ? nextStart : Math.max(endAbs, lines[j].start + 1.2) + 1.6;
    starts.push({ from: i, to: j, start: st, end: segEnd, idx: shotNo });
    i = j + 1; shotNo++;
  }
  for (let k = 0; k < starts.length; k++) {
    const g = starts[k];
    if (idx >= g.from && idx <= g.to) return { idx: g.idx, start: g.start, end: g.end, len: g.to - g.from + 1 };
  }
  const last = starts[starts.length - 1];
  return last ? { idx: last.idx, start: last.start, end: last.end } : { idx: 0, start: lines[idx].start, end: lines[idx].start + 3 };
}

/**
 * 解析当前电影机位。
 * cfg: {
 *   key, kit[], intensity, zoom, roll, lens, breath, shake, punch,
 *   dof, textDepth, step, focusTrack, travel
 * }
 */
F.cine = (env, cfg) => {
  cfg = cfg || {};
  const mode = env.mode || 'film';
  const seed = ((env.seed | 0) ^ F.hash(mode.length * 31 + 7, (cfg.key || mode).length * 17, 5, 9)) | 0;
  const tRaw = env.t;
  const step = cfg.step || 0;
  const t = step > 0 ? Math.floor(tRaw / step) * step : tRaw;
  const lines = env.lines || [];
  const idx = env.lineIndex;
  const win = resolveShotWindow(env, lines, idx);
  const span = Math.max(0.2, win.end - win.start);
  const uRaw = (t - win.start) / span;
  const u = clamp(uRaw);
  const kit = (cfg.kit && cfg.kit.length) ? cfg.kit : ['dolly-in', 'truck-r', 'push-pull', 'crane-up'];
  const kindAt = (i) => {
    if (!kit.length) return 'quiet';
    const k0 = F.hash(seed, i * 131 + 7, 17, 3) % kit.length;
    const kp = F.hash(seed, (i - 1) * 131 + 7, 17, 3) % kit.length;
    let pick = kit[(k0 === kp && kit.length > 1) ? (k0 + 1) % kit.length : k0];
    /* quiet 只作小概率留白（约 8%），避免整首歌都停在静镜上 */
    if (pick === 'quiet' && kit.length > 1 && (F.hash(seed, i * 977 + 13, 31, 9) % 100) >= 8) {
      pick = kit[(k0 + 1 + (F.hash(seed, i * 733 + 5, 19, 2) % Math.max(1, kit.length - 1))) % kit.length];
    }
    return pick;
  };
  const kind = win.idx < 0 ? 'dolly-in' : kindAt(win.idx);
  const rr = F.rng(F.hash(seed, win.idx * 977 + 41, 23, 5) | 0);
  const p = shotPath(kind, u, rr);
  const intensity = cfg.intensity == null ? 1 : cfg.intensity;
  const kzoom = cfg.zoom == null ? 1 : cfg.zoom;
  let zoom = (1 + (p.zoom - 1) * intensity) * kzoom;
  let x = p.x * intensity;
  let y = p.y * intensity;
  let yaw = p.yaw * intensity;
  let pitch = p.pitch * intensity;
  let rollDeg = p.roll * intensity * (cfg.roll == null ? 1 : cfg.roll);
  let focus = p.focus;

  /* 语义跟踪：把画面中心轻微推向当前活动词（近似 Sonnet 的机位对焦） */
  if (cfg.focusTrack && env.timing && env.timing.units && env.timing.units.length > 1) {
    const au = env.activeUnitIndex >= 0 ? env.activeUnitIndex : 0;
    const frac = au / Math.max(1, env.timing.units.length - 1) - 0.5;
    const track = cfg.focusTrack === true ? 1 : cfg.focusTrack;
    x += frac * 0.075 * track;
    yaw += frac * 0.65 * track;
    focus = clamp(0.3 + 0.4 * (au / Math.max(1, env.timing.units.length - 1)));
  }
  if (cfg.travel) x += cfg.travel;

  const beat = env.beat || { since: 9, len: 0.5, punch: 0, downbeat: false };
  const punch = clamp(beat.punch || 0, 0, 1);
  const beatK = cfg.punch == null ? 1 : cfg.punch;
  const energy = env.energy == null ? 0.5 : env.energy;

  /* 手持呼吸：揭示后渐入 */
  const breathW = smooth(clamp((t - win.start - 0.15) / 0.9)) * (cfg.breath == null ? 1 : cfg.breath);
  const ph = ((seed % 1000) / 1000) * TAU;
  const tau = t * TAU;
  const bx = (Math.sin(tau * 0.13 + ph) * 0.65 + Math.sin(tau * 0.31 + ph * 1.7) * 0.35) * 0.0045;
  const by = (Math.cos(tau * 0.11 + ph * 2.3) * 0.65 + Math.sin(tau * 0.29 + ph * 0.9) * 0.35) * 0.0045;
  const bz = Math.sin(tau * 0.09 + ph * 1.3) * 0.0018;
  const br = Math.sin(tau * 0.07 + ph * 2.9) * 0.18;
  x += bx * breathW;
  y += by * breathW;
  zoom += bz * breathW * zoom;
  rollDeg += br * breathW;

  /* 拍点 punch：轻微推近 + 手持震颤（高频确定性抖动） */
  zoom += punch * 0.036 * beatK * intensity;
  const shakeAmt = (cfg.shake == null ? 1 : cfg.shake) * Math.pow(punch, 2) * 0.0035 * intensity * (0.6 + energy * 0.6);
  x += Math.sin(tRaw * 123.456) * Math.cos(tRaw * 789.123) * shakeAmt;
  y += Math.cos(tRaw * 345.678) * Math.sin(tRaw * 901.234) * shakeAmt;
  rollDeg += Math.sin(tRaw * 567.89) * shakeAmt * 30;

  /* 镜头边界：入镜瞬间的轻微推近冲击 */
  const sinceCut = t - win.start;
  const cutKick = sinceCut >= 0 ? Math.exp(-sinceCut * 9) : 0;
  zoom += cutKick * 0.03 * (cfg.cut == null ? 1 : cfg.cut) * intensity;

  focus = clamp(focus, 0, 1);
  return {
    t: tRaw, tq: t,
    x, y, zoom, yaw, pitch,
    rollDeg, roll: rollDeg * DEG,
    focus,
    punch, breath: breathW, intensity,
    lens: cfg.lens == null ? 1 : cfg.lens,
    dof: cfg.dof == null ? 0.5 : cfg.dof,
    kind,
    shotIndex: win.idx,
    shotU: u, shotRaw: uRaw,
    shotStart: win.start, shotEnd: win.end,
    label: (win.idx < 0 ? 'PRE' : 'SQ' + String(win.idx + 1).padStart(2, '0')) + ' · ' + (SHOT_LABEL[kind] || String(kind).toUpperCase()),
    textDepth: cfg.textDepth == null ? 0.55 : cfg.textDepth,
    depth: cfg.textDepth == null ? 0.55 : cfg.textDepth,
    cutKick,
  };
};

/* 兼容：makeEnv 里可预先挂 env.cam（若模式传递 camera 配置） */
F.cameraFor = (env) => {
  const def = F.MODES && F.MODES[env.mode];
  if (!def || !def.camera) return null;
  const cfg = Object.assign({}, def.camera, def.cameraFn ? def.cameraFn(env) : null);
  return F.cine(env, cfg);
};

/* 把 ctx 变换到某个景深层（2.5D 视差） */
F.camTransform = (ctx, env, C, depth) => {
  const W = env.W, H = env.H;
  const d = depth == null ? 0.5 : depth;
  const lens = C.lens;
  const par = 0.35 + 0.95 * d;
  const sc = 1 + (C.zoom - 1) * (0.55 + 0.7 * d);
  const tx = C.x * W * par + C.yaw * W * 0.13 * d * lens;
  const ty = C.y * H * par + C.pitch * H * 0.085 * d * lens;
  const rot = C.roll * (0.35 + 0.75 * d);
  ctx.translate(W / 2, H / 2);
  if (rot) ctx.rotate(rot);
  ctx.scale(sc, sc);
  ctx.translate(-W / 2 - tx, -H / 2 - ty);
};

/* 景深模糊量（像素） */
F.camBlur = (C, depth) => {
  if (!C || !C.dof) return 0;
  const d = depth == null ? 0.5 : depth;
  return clamp(Math.abs(d - C.focus) * C.dof * 9, 0, 6.5);
};

/**
 * 在摄像机空间里绘制一层。
 * opts: { blur: 强制模糊px | false 关闭, noDof: true 关闭自动景深 }
 */
F.camLayer = (ctx, env, C, depth, fn, opts) => {
  opts = opts || {};
  ctx.save();
  F.camTransform(ctx, env, C, depth);
  let blurPx = 0;
  if (opts.blur != null) blurPx = opts.blur;
  else if (!opts.noDof && !F.fast) blurPx = F.camBlur(C, depth);
  if (blurPx > 1.2 && ctx.filter !== undefined) {
    ctx.filter = 'blur(' + Math.min(8, blurPx).toFixed(2) + 'px)';
  }
  try { fn(ctx, depth); } finally { ctx.restore(); }
};

/* ---------------------------------------------------------------------------
 * 歌词层（随摄像机运动 + 逐单位性能 + 逐字点亮）
 * ------------------------------------------------------------------------- */
F.sing = (env, C, o) => {
  o = o || {};
  const ctx = env.ctx, W = env.W, H = env.H, pal = env.pal;
  const units = env.units || [];
  const timing = env.timing;
  if (!units.length || !timing) return null;
  const layout = o.layout || 'row';
  const fontKey = o.fontKey || 'mincho_black';
  const track = o.track == null ? 0.04 : o.track;
  const maxW = (o.maxW == null ? 0.78 : o.maxW) * W;
  const maxH = (o.maxH == null ? 0.62 : o.maxH) * H;
  const cx = (o.cx == null ? 0.5 : o.cx) * W;
  const cy = (o.cy == null ? 0.48 : o.cy) * H;
  const gapK = o.gap == null ? 0.34 : o.gap;
  const n = units.length;
  let size = o.size || H * 0.105;
  const t = env.t;
  const perChar = o.perChar !== false && !F.fast;
  const lead = o.lead == null ? 0.30 : o.lead;
  const pop = o.pop == null ? 0.34 : o.pop;
  const drift = o.drift == null ? 1 : o.drift;
  const intensity = o.intensity == null ? 1 : o.intensity;
  const baseColor = o.color || pal.fg;
  const activeColor = o.activeColor || pal.accent;
  const glowColor = o.glowColor || pal.accent;
  const textDepth = o.depth == null ? (C ? C.textDepth : 0.55) : o.depth;

  /* 计算锚点 */
  const anchors = [];
  const widths = new Array(n).fill(0);
  ctx.save();
  if (layout === 'row' || layout === 'steps') {
    const gapPx = () => size * gapK;
    for (let guard = 0; guard < 14; guard++) {
      const font = F.fontCSS(fontKey, size);
      let total = 0;
      for (let i = 0; i < n; i++) {
        widths[i] = F.measure(ctx, String(units[i].text), font, track);
        total += widths[i];
      }
      total += gapPx() * (n - 1);
      if (layout === 'steps') total += Math.min(W * 0.055, (W * 0.5) / Math.max(1, n)) * (n - 1);
      if (total <= maxW || size <= 12) break;
      size *= 0.93;
    }
    const font = F.fontCSS(fontKey, size);
    let total = 0;
    for (let i = 0; i < n; i++) {
      widths[i] = F.measure(ctx, String(units[i].text), font, track);
      total += widths[i];
    }
    total += size * gapK * (n - 1);
    if (layout === 'row') {
      let cursor = cx - total / 2;
      for (let i = 0; i < n; i++) {
        anchors.push({ x: cursor + widths[i] / 2, y: cy, rot: 0 });
        cursor += widths[i] + size * gapK;
      }
    } else {
      const stepX = Math.min(W * 0.055, (W * 0.5) / Math.max(1, n));
      const stepY = Math.min(H * 0.085, (maxH * 0.75) / Math.max(1, n));
      const spanX = stepX * (n - 1) + total;
      const spanY = stepY * (n - 1);
      let cursor = cx - spanX / 2;
      for (let i = 0; i < n; i++) {
        anchors.push({
          x: cursor + widths[i] / 2,
          y: cy - spanY / 2 + i * stepY,
          rot: 0,
        });
        cursor += widths[i] + size * gapK + stepX;
      }
    }
  } else if (layout === 'column') {
    let widest = 0;
    for (let i = 0; i < n; i++) {
      widths[i] = F.measure(ctx, String(units[i].text), F.fontCSS(fontKey, size), track);
      widest = Math.max(widest, widths[i]);
    }
    if (widest > maxW) {
      const k = maxW / widest;
      size *= k;
      for (let i = 0; i < n; i++) widths[i] *= k;
    }
    let rh = size * 1.42;
    if (rh * n > maxH) {
      const k2 = maxH / (rh * n);
      size *= k2; rh *= k2;
    }
    const y0 = cy - (rh * (n - 1)) / 2;
    for (let i = 0; i < n; i++) anchors.push({ x: cx, y: y0 + i * rh, rot: 0 });
  } else if (layout === 'ring') {
    const R = Math.min(W, H) * (o.radius == null ? 0.29 : o.radius);
    const spin = o.spin || 0;
    for (let i = 0; i < n; i++) {
      const ang = -90 + (n > 1 ? (i / n) * 360 : 0) + spin;
      const rad = ang * DEG;
      anchors.push({
        x: cx + Math.cos(rad) * R,
        y: cy + Math.sin(rad) * R,
        rot: ang + 90,
      });
      widths[i] = F.measure(ctx, String(units[i].text), F.fontCSS(fontKey, size), track);
    }
  } else if (layout === 'free' && typeof o.anchor === 'function') {
    for (let i = 0; i < n; i++) {
      const a = o.anchor(units[i], i, n, env, C) || { x: cx, y: cy, rot: 0 };
      anchors.push(a);
      widths[i] = F.measure(ctx, String(units[i].text), F.fontCSS(a.fontKey || fontKey, a.size || size), track);
    }
  } else {
    const rh = size * 1.35;
    for (let i = 0; i < n; i++) {
      anchors.push({ x: cx, y: cy + (i - (n - 1) / 2) * rh, rot: 0 });
      widths[i] = F.measure(ctx, String(units[i].text), F.fontCSS(fontKey, size), track);
    }
  }
  ctx.restore();

  const lineAlpha = o.alpha == null ? 1 : o.alpha;
  const boxes = [];
  F.camLayer(ctx, env, C, textDepth, () => {
    for (let i = 0; i < n; i++) {
      const u = units[i];
      const a = anchors[i];
      if (!a) continue;
      const usz = a.size || size;
      const perf = F.perform(env, u, { lead, pop, drift, intensity, outDur: o.outDur });
      let dx = perf.dx, dy = perf.dy, rot = perf.rot, scale = perf.scale;
      if (typeof o.offset === 'function') {
        const ex = o.offset(u, perf, env, C) || {};
        dx += ex.dx || 0; dy += ex.dy || 0; rot += ex.rot || 0; scale *= ex.scale == null ? 1 : ex.scale;
      }
      const alpha = perf.alpha * lineAlpha;
      if (alpha <= 0.004) continue;
      const fk = a.fontKey || fontKey;
      const font = F.fontCSS(fk, usz);
      const w = widths[i];
      const act = perf.status === 'active';
      const passed = perf.status === 'passed';
      ctx.save();
      ctx.translate(a.x + dx, a.y + dy);
      if (a.rot) ctx.rotate(a.rot * DEG);
      ctx.rotate(rot * DEG);
      const sc = scale * (act ? (o.activeScale == null ? 1.09 : o.activeScale) + 0.02 * (env.beatAmt || 0) : 1);
      ctx.scale(sc, sc);

      /* 活动词柔光 halo（缓存径向渐变，避免每帧 shadowBlur） */
      if (act && o.halo !== false) {
        F.glow(ctx, 0, 0, Math.max(30, w * (o.glowRadius == null ? 0.85 : o.glowRadius)), glowColor,
          (o.haloAlpha == null ? 0.20 : o.haloAlpha) + 0.10 * (env.beatAmt || 0));
      }

      const col = F.mix(baseColor, activeColor, perf.colorMix);
      const chars = perChar ? F.unitChars(u) : null;
      F.text(ctx, String(u.text), 0, 0, {
        size: usz,
        font,
        color: col,
        track,
        align: 'center',
        baseline: 'middle',
        alpha,
        glow: act ? Math.min(1.35, perf.glow * (o.glow == null ? 0.85 : o.glow)) : (o.idleGlow == null ? 0 : o.idleGlow),
        glowColor,
        glowSize: o.glowSize == null ? 0.3 : o.glowSize,
        charFn: perChar ? (ci) => {
          const c0 = chars && chars[ci] ? chars[ci] : null;
          const cs = c0 ? c0.start : u.start;
          const ce = c0 ? c0.end : u.end;
          const span = Math.max(0.05, ce - cs);
          const k = clamp((t - cs) / Math.max(0.05, span * 1.5));
          const e = E.outCubic(k);
          return {
            alpha: 0.14 + 0.86 * e,
            dy: (1 - e) * usz * 0.18,
            scale: 0.88 + 0.12 * e,
            rot: (1 - e) * ((ci % 2 ? 1 : -1) * 5),
            color: F.mix(col, activeColor, act ? e * 0.14 : (passed ? 0.06 : 0)),
          };
        } : undefined,
      });

      if (typeof o.decor === 'function') {
        ctx.save();
        o.decor(ctx, u, perf, { x: 0, y: 0, w, h: usz, size: usz, font, active: act, passed, alpha }, env, C);
        ctx.restore();
      }
      ctx.restore();
      boxes.push({
        unit: u, perf, x: a.x + dx, y: a.y + dy, w, h: usz, active: act, passed,
        x0: a.x + dx - w / 2, x1: a.x + dx + w / 2, y0: a.y + dy - usz / 2, y1: a.y + dy + usz / 2,
      });
    }
  }, { blur: false });
  return { boxes, size, width: maxW };
};

/* ---------------------------------------------------------------------------
 * 镜头式后处理：胶片颗粒 / 暗角 / 闪白 / 黑边 / 扫描线
 * ------------------------------------------------------------------------- */
const _grain = new Map();
function grainTile(seed) {
  const key = (seed | 0) & 31;
  let cv = _grain.get(key);
  if (cv) return cv;
  try {
    cv = document.createElement('canvas');
    cv.width = 128; cv.height = 128;
    const g = cv.getContext('2d');
    const rng = F.rng(F.hash(key, 73, 11, 3));
    for (let i = 0; i < 720; i++) {
      const x = (rng() * 128) | 0;
      const y = (rng() * 128) | 0;
      const a = 0.15 + rng() * 0.5;
      g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,' + a.toFixed(2) + ')' : 'rgba(0,0,0,' + a.toFixed(2) + ')';
      g.fillRect(x, y, 1, 1);
    }
  } catch (e) { cv = null; }
  _grain.set(key, cv);
  return cv;
}

F.filmGrain = (ctx, W, H, amount, seed, t) => {
  if (F.fast || amount <= 0.01) return;
  const tile = grainTile(seed);
  if (!tile) return;
  ctx.save();
  ctx.globalAlpha = Math.min(0.5, 0.16 * amount);
  ctx.globalCompositeOperation = 'overlay';
  try {
    const pat = ctx.createPattern(tile, 'repeat');
    if (pat) {
      const frame = Math.floor((t || 0) * 24);
      const ox = (F.rnd(seed | 0, frame, 5, 1) * 128) | 0;
      const oy = (F.rnd(seed | 0, frame, 6, 2) * 128) | 0;
      if (pat.setTransform && typeof DOMMatrix !== 'undefined') {
        try { pat.setTransform(new DOMMatrix().translate(-ox, -oy)); } catch (e2) { /* ignore */ }
      }
      ctx.translate(-ox % 128, -oy % 128);
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W + 128, H + 128);
    }
  } catch (e) { /* pattern unavailable in mock env */ }
  ctx.restore();
};

F.filmScan = (ctx, W, H, alpha, color) => {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color || '#000';
  const gap = 4;
  for (let y = 0; y < H; y += gap) ctx.fillRect(0, y, W, 1);
  ctx.restore();
};

/**
 * 整帧镜头收尾。opts: { vignette, grain, seed, letterbox, scan, flash, flashColor, topEdge }
 */
F.filmFinish = (ctx, env, C, o) => {
  o = o || {};
  const W = env.W, H = env.H, pal = env.pal;
  const beat = env.beat || { punch: 0 };
  const punch = clamp(beat.punch || 0, 0, 1);
  if (o.flash) {
    ctx.save();
    ctx.globalAlpha = o.flash * punch;
    ctx.fillStyle = o.flashColor || pal.accent;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  const bar = (o.letterbox == null ? 0 : o.letterbox) * H;
  if (bar > 0.5) {
    ctx.save();
    ctx.fillStyle = o.barColor || '#000';
    ctx.fillRect(0, 0, W, bar + (o.barPulse ? o.barPulse * punch * H * 0.01 : 0));
    ctx.fillRect(0, H - bar, W, bar);
    ctx.restore();
  }
  if (o.scan) F.filmScan(ctx, W, H, o.scan, o.scanColor || '#000');
  if (o.vignette) {
    F.vignette(ctx, W, H, o.vignette, o.vignetteColor || '#000000');
  }
  if (o.grain) F.filmGrain(ctx, W, H, o.grain, (env.seed | 0) + (o.seed || 0), env.t);
  if (o.topEdge) {
    const g = ctx.createLinearGradient(0, 0, 0, H * o.topEdge);
    g.addColorStop(0, 'rgba(0,0,0,0.35)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H * o.topEdge); ctx.restore();
  }
};

/* 时间码 HH:MM:SS:FF */
F.timecode = (t, fps) => {
  const f = fps || 24;
  t = Math.max(0, t || 0);
  const hh = Math.floor(t / 3600);
  const mm = Math.floor((t % 3600) / 60);
  const ss = Math.floor(t % 60);
  const ff = Math.floor((t % 1) * f);
  return [hh, mm, ss, ff].map((v) => String(v).padStart(2, '0')).join(':');
};

/**
 * 取景 HUD：四角框线 + 镜头编号 + 时间码 + 当前镜头进度。
 */
F.hud = (ctx, env, C, o) => {
  o = o || {};
  const W = env.W, H = env.H, pal = env.pal;
  const a = o.alpha == null ? 0.75 : o.alpha;
  const bars = (o.bars == null ? 0.075 : o.bars) * H;
  const inset = Math.min(W, H) * (o.inset == null ? 0.04 : o.inset);
  const yTop = bars + inset * 0.55;
  const yBot = H - bars - inset * 0.55;
  const col = o.color || pal.sub;
  const acc = o.accent || pal.accent;
  const fsize = Math.max(10, H * 0.017);
  const font = F.fontCSS('mono', fsize);
  const m = ctx;
  m.save();
  if (o.corners !== false) {
    const arm = Math.min(W, H) * 0.026;
    const lw = Math.max(1, H * 0.0016);
    const cc = F.rgba(col, a * 0.75);
    F.line(m, [[inset, yTop + arm], [inset, yTop], [inset + arm, yTop]], cc, lw, 1);
    F.line(m, [[W - inset - arm, yTop], [W - inset, yTop], [W - inset, yTop + arm]], cc, lw, 1);
    F.line(m, [[inset, yBot - arm], [inset, yBot], [inset + arm, yBot]], cc, lw, 1);
    F.line(m, [[W - inset - arm, yBot], [W - inset, yBot], [W - inset, yBot - arm]], cc, lw, 1);
  }
  if (o.label !== false && C) {
    F.text(m, C.label, inset + 8, yTop + fsize * 0.9, {
      size: fsize, font, color: col, align: 'left', baseline: 'middle',
      track: 0.16, alpha: a * 0.85,
    });
    F.text(m, '\u25CF REC', inset + 8, yBot - fsize * 0.8, {
      size: fsize * 0.9, font, color: acc, align: 'left', baseline: 'middle',
      track: 0.16, alpha: a * (0.45 + 0.55 * clamp((env.beat && env.beat.punch) || 0)),
    });
  }
  if (o.timecode !== false) {
    F.text(m, F.timecode(env.t, env.fps || 24), W - inset - 8, yTop + fsize * 0.9, {
      size: fsize, font, color: col, align: 'right', baseline: 'middle',
      track: 0.14, alpha: a * 0.85,
    });
  }
  if (o.progress !== false && C) {
    const pw = Math.min(W * 0.24, 320);
    const px = W - inset - 8 - pw;
    const py = yBot - fsize * 0.65;
    F.rect(m, px, py, pw, Math.max(1, fsize * 0.08), col, a * 0.24);
    const u = clamp(C.shotU == null ? 0 : C.shotU);
    F.rect(m, px, py, pw * u, Math.max(1, fsize * 0.08), acc, a * 0.9);
    const sh = C.shotIndex < 0 ? '00' : String(C.shotIndex + 1).padStart(2, '0');
    F.text(m, sh, px - 8, py + fsize * 0.04, {
      size: fsize * 0.85, font, color: col, align: 'right', baseline: 'middle',
      track: 0.12, alpha: a * 0.75,
    });
  }
  m.restore();
};

F.motion.SHOT_LABEL = SHOT_LABEL;

})();
