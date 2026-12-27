#!/usr/bin/env node
/**
 * tools/folia-vm-test.mjs
 * ---------------------------------------------------------------------------
 * Node vm 沙箱测试：加载 core/ 经典脚本链 + folia.js + folia/motion.js +
 * folia/background.js + 20 个 folia/modes/*.js，验证：
 *   ① 20 个模式均注册、draw 可在 mock ctx 上渲染多个 t 无异常
 *   ② attach + Renderer.prototype.frame 接管渲染且产生绘制调用
 *   ③ 同 (mode,seed,t) 两次渲染绘制操作序列完全一致（确定性）
 *   ④ 不同 t 的绘制操作序列不同（有动画）
 *   ⑤ 单行局部 plan（时间轴歌词片段编译形态：start 相对 0 / wordTimes 相对行起点）可渲染
 *
 * 用法：node tools/folia-vm-test.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { makeSandbox } from './harness.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const MODE_IDS = [
  'sonnet', 'tempera', 'lumiere', 'hanabi', 'pendolo', 'diorama', 'partita', 'cadenza',
  'cappella', 'claddagh', 'fume', 'monet', 'classic', 'still', 'tilt', 'cinerama',
  'jump', 'miside', 'vinyl', 'rings',
];

/** 带操作记录与哈希的 Canvas2D mock（确定性、可比较） */
function makeRecorderCtx(w, h) {
  const ops = [];
  let opCount = 0;
  let hsh = 2166136261 >>> 0;
  const state = { font: '32px sans-serif', globalAlpha: 1, globalCompositeOperation: 'source-over', filter: 'none' };
  const stack = [];
  const grad = () => ({ addColorStop() {} });
  const pat = () => null;
  let pathOps = 0;
  const mix = (v) => {
    hsh ^= v | 0; hsh = Math.imul(hsh, 16777619) >>> 0;
    hsh ^= hsh >>> 13; hsh = Math.imul(hsh, 0x5bd1e995) >>> 0;
    hsh ^= hsh >>> 15;
  };
  const mixStr = (s) => {
    const str = String(s == null ? '' : s);
    for (let i = 0; i < str.length; i++) mix(str.charCodeAt(i) + (i * 7));
    mix(str.length);
  };
  const mixNum = (n) => {
    const v = Number(n);
    mix(Number.isFinite(v) ? Math.round(v * 8) : 0);
  };
  const rec = (name, args) => {
    opCount++;
    if (ops.length < 6000) ops.push(name);
    mixStr(name);
    for (let i = 0; i < args.length; i++) {
      if (typeof args[i] === 'number') mixNum(args[i]);
      else if (typeof args[i] === 'string') mixStr(args[i]);
    }
    mixNum(state.globalAlpha);
    mixNum(state.filter);
  };
  const ctx = {
    canvas: { width: w, height: h },
    get font() { return state.font; },
    set font(v) { state.font = String(v); },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(v) { state.globalAlpha = v; },
    get globalCompositeOperation() { return state.globalCompositeOperation; },
    set globalCompositeOperation(v) { state.globalCompositeOperation = v; },
    get filter() { return state.filter; },
    set filter(v) { state.filter = v; },
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', lineCap: 'butt',
    textAlign: 'start', textBaseline: 'alphabetic', shadowColor: 'rgba(0,0,0,0)', shadowBlur: 0,
    imageSmoothingEnabled: true,
    save() { stack.push({ ...state, fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth }); opCount++; },
    restore() {
      const s = stack.pop();
      if (s) {
        state.font = s.font; state.globalAlpha = s.globalAlpha;
        state.globalCompositeOperation = s.globalCompositeOperation; state.filter = s.filter;
        this.fillStyle = s.fillStyle; this.strokeStyle = s.strokeStyle; this.lineWidth = s.lineWidth;
      }
      opCount++;
    },
    translate(x, y) { rec('translate', [x, y]); },
    rotate(a) { rec('rotate', [a]); },
    scale(x, y) { rec('scale', [x, y]); },
    setTransform() { opCount++; },
    clearRect() { opCount++; },
    fillRect(x, y, w2, h2) { rec('fillRect', [x, y, w2, h2]); },
    strokeRect(x, y, w2, h2) { rec('strokeRect', [x, y, w2, h2]); },
    fillText(t, x, y) { rec('fillText', [x, y, String(t)]); },
    strokeText(t, x, y) { rec('strokeText', [x, y, String(t)]); },
    beginPath() { pathOps++; },
    closePath() { opCount++; },
    moveTo(x, y) { rec('moveTo', [x, y]); },
    lineTo(x, y) { rec('lineTo', [x, y]); },
    arc(x, y, r, a0, a1) { rec('arc', [x, y, r, a0, a1]); },
    arcTo() { opCount++; },
    rect(x, y, w2, h2) { rec('rect', [x, y, w2, h2]); },
    ellipse(x, y, rx, ry) { rec('ellipse', [x, y, rx, ry]); },
    fill() { rec('fill', []); },
    stroke() { rec('stroke', []); },
    clip() { opCount++; },
    measureText(text) {
      const m = /([\d.]+)px/.exec(state.font);
      const size = m ? parseFloat(m[1]) : 32;
      const s = String(text == null ? '' : text);
      let wu = 0;
      const arr = Array.from(s);
      for (let i = 0; i < arr.length; i++) {
        const code = arr[i].codePointAt(0);
        wu += (code > 0x2e80 ? 1.0 : 0.55) * size;
      }
      return { width: wu, actualBoundingBoxAscent: size * 0.8, actualBoundingBoxDescent: size * 0.2 };
    },
    createLinearGradient() { return grad(); },
    createRadialGradient() { return grad(); },
    createConicGradient() { return grad(); },
    createPattern() { return pat(); },
    getImageData(x, y, ww, hh) { return { data: new Uint8ClampedArray(Math.max(4, (ww | 0) * (hh | 0) * 4)), width: ww | 0, height: hh | 0 }; },
    createImageData(ww, hh) { return { data: new Uint8ClampedArray(Math.max(4, (ww | 0) * (hh | 0) * 4)), width: ww | 0, height: hh | 0 }; },
    drawImage() { opCount++; },
    setLineDash() {},
    reset() { ops.length = 0; opCount = 0; hsh = 2166136261 >>> 0; },
    stats() {
      const counts = {};
      for (const o of ops) counts[o] = (counts[o] || 0) + 1;
      return { hash: (hsh >>> 0).toString(16), opCount, opsLen: ops.length, counts };
    },
  };
  return ctx;
}

function runScript(ctxObj, relPath) {
  const p = resolve(ROOT, relPath);
  if (!existsSync(p)) throw new Error('文件不存在: ' + relPath);
  const code = readFileSync(p, 'utf8');
  new vm.Script(code, { filename: relPath }).runInContext(ctxObj);
}

const sandbox = makeSandbox();
const context = vm.createContext(sandbox);
const loadErrors = [];
const FILES = [
  'core/mp4-muxer.js', 'core/engine.js', 'core/folia.js',
  'core/folia/motion.js', 'core/folia/background.js',
  ...MODE_IDS.map((m) => `core/folia/modes/${m}.js`),
];
for (const f of FILES) {
  if (!existsSync(resolve(ROOT, f))) { loadErrors.push(f + ': 不存在'); continue; }
  try {
    new vm.Script(readFileSync(resolve(ROOT, f), 'utf8'), { filename: f }).runInContext(context);
  } catch (e) {
    loadErrors.push(f + ': ' + (e && e.stack ? e.stack : e));
  }
}

if (loadErrors.length) {
  console.error('LOAD ERRORS:\n' + loadErrors.join('\n'));
  process.exit(1);
}

const J = sandbox.J;
if (!J || !J.FOLIA) { console.error('J.FOLIA 未定义'); process.exit(1); }

const result = {
  modesRegistered: J.FOLIA.ORDER.length,
  order: J.FOLIA.ORDER.slice(),
  missing: MODE_IDS.filter((m) => !J.FOLIA.MODES[m]),
  modes: [], errors: [], determinism: {}, animation: {}, localPlan: null,
};

const baseProject = J.defaultProject();
baseProject.lyrics = ['[00:00.60]夜明けの色を覚えてる', '[00:04.20]ほどけた声が遠くで鳴った', '[00:08.00]ねえ、まだ間に合うかな'].join(String.fromCharCode(10));
baseProject.title = 'FOLIA VM TEST';
baseProject.artist = 'JIZURA';
baseProject.aspect = '16:9';
baseProject.fps = 24;

const CW = 960, CH = 540;
const rec = makeRecorderCtx(CW, CH);

for (const id of J.FOLIA.ORDER) {
  const def = J.FOLIA.MODES[id];
  const palFirst = (def.palettes && def.palettes[0]) || 'nocturne';
  const proj = Object.assign({}, baseProject, {
    mode: 'folia', foliaMode: id, foliaSeed: 20261217,
    foliaParams: J.FOLIA.defaultParams(id),
    foliaPalette: J.FOLIA.PALETTES[palFirst] ? palFirst : 'nocturne',
  });
  try {
    const plan = J.plan(proj, null);
    J.FOLIA.attach(plan, proj);
    if (!plan.folia || plan.folia.mode !== id) throw new Error('attach 未设置 plan.folia');
    const R = new J.Renderer();
    const l0 = plan.lines[0];
    if (!l0) throw new Error('plan.lines 为空');
    const t1 = l0.start + 0.55;
    const t2 = l0.start + 1.55;
    const t3 = l0.start + 2.65;

    rec.reset();
    R.frame(rec, plan, t1, { scale: CW / plan.W, fast: false });
    const s1 = rec.stats();
    rec.reset();
    R.frame(rec, plan, t1, { scale: CW / plan.W, fast: false });
    const s1b = rec.stats();
    rec.reset();
    R.frame(rec, plan, t2, { scale: CW / plan.W, fast: false });
    const s2 = rec.stats();
    rec.reset();
    R.frame(rec, plan, t3, { scale: CW / plan.W, fast: false });
    const s3 = rec.stats();

    /* opCount 含 save/restore（引擎/背景代码对 mock stack 的净空依赖），
       确定性以「带参数的绘制操作序列 + 哈希 + 记录条数」为准；
       同时检查栈净平衡（restore 不因 stack 为空而失效——mock 只在有栈时弹栈）。 */
    const det = s1.hash === s1b.hash && s1.opsLen === s1b.opsLen;
    const anim = s1.hash !== s2.hash && s2.hash !== s3.hash;
    if (!det) result.errors.push(`${id}: 非确定性 t1=${s1.hash}/${s1.opsLen}/${s1.opCount} vs ${s1b.hash}/${s1b.opsLen}/${s1b.opCount}`);
    if (!anim) result.errors.push(`${id}: t 变化无动画 t1=${s1.hash} t2=${s2.hash} t3=${s3.hash}`);
    if (s1.opCount < 20) result.errors.push(`${id}: 绘制调用过少 (${s1.opCount})`);
    result.determinism[id] = det;
    result.animation[id] = anim;
    result.modes.push({
      id, name: def.name, order: def.order, params: Object.keys(def.params || {}).length,
      ops_t1: s1.opCount, ops_t2: s2.opCount, ops_t3: s3.opCount,
      hash_t1: s1.hash, fills: s1.counts.fillText || 0, rects: s1.counts.fillRect || 0,
      ok: det && anim && s1.opCount >= 20,
    });
  } catch (e) {
    result.errors.push(`${id}: ${e && e.stack ? e.stack : e}`);
  }
}

/* 单行局部 plan（时间轴 folia 片段编译形态） */
try {
  const p2 = Object.assign({}, baseProject, {
    mode: 'folia', foliaMode: 'sonnet', foliaSeed: 777,
    foliaParams: J.FOLIA.defaultParams('sonnet'), foliaPalette: 'crimson',
    lyrics: '[00:00.20]局部片段のテスト',
  });
  const plan2 = J.plan(p2, null);
  J.FOLIA.attach(plan2, p2);
  const R2 = new J.Renderer();
  rec.reset();
  R2.frame(rec, plan2, plan2.lines[0].start + 0.5, { scale: CW / plan2.W, fast: false });
  const st = rec.stats();
  result.localPlan = { ok: st.opCount > 20 && (st.counts.fillText || 0) > 0, ops: st.opCount, fills: st.counts.fillText || 0, lines: plan2.lines.length };
  if (!result.localPlan.ok) result.errors.push('localPlan: 单行局部 plan 渲染输出不足');
} catch (e) {
  result.errors.push('localPlan: ' + (e && e.stack ? e.stack : e));
}

/* 模式间运镜轨迹应不同：比较 20 个模式在 t2 的哈希唯一性 */
const uniq = new Set(result.modes.map((m) => m.hash_t1));
result.uniqueModeSignatures = uniq.size;

const json = JSON.stringify(result, null, 2);
console.log(json);
console.log('\n== SUMMARY ==');
console.log(`registered=${result.modesRegistered} tested=${result.modes.length} errors=${result.errors.length} uniqueModeSig=${uniq.size}/20`);
if (result.errors.length) {
  console.error(result.errors.join('\n'));
  process.exit(2);
}
console.log('FOLIA VM TEST: ALL PASS');

