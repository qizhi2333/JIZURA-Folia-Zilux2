/* eslint-disable no-console */
/**
 * tools/bg-selftest/selftest.js —— 自定义背景真实渲染验收（浏览器侧）
 */
(function () {
  'use strict';

  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const R = new J.Renderer();

  const LYRICS = [
    '[00:00.40]夜が明けるまで',
    '[00:03.60]この声が届くなら',
    '[00:07.00]まだ名前のない光を',
    '[00:10.40]君と数えていた',
  ].join('\n');

  function makeAudio(duration) {
    const sr = 8000;
    const len = Math.round(duration * sr);
    return {
      name: 'bg.wav', duration, sampleRate: sr, bpm: 120,
      beats: Array.from({ length: Math.floor(duration * 2) }, (_, i) => +(i * 0.5).toFixed(3)),
      peaks: new Float32Array(256).fill(0.3),
      buffer: { duration, sampleRate: sr, numberOfChannels: 1, length: len, getChannelData: () => new Float32Array(len) },
    };
  }

  function project(mode) {
    const P = J.defaultProject();
    P.lyrics = LYRICS;
    P.title = 'bg-test';
    P.artist = 'lab';
    P.aspect = '16:9';
    P.mode = mode || 'native';
    P.timing = Object.assign({}, P.timing, { offset: 0.4, lyricOffset: 0, snap: false });
    P.seed = 20261026;
    if (mode === 'folia') { P.foliaMode = 'diorama'; P.foliaSeed = 20261026; }
    return P;
  }

  function planOf(P) {
    const plan = J.plan(P, makeAudio(16));
    if (P.mode === 'folia' && J.FOLIA) J.FOLIA.attach(plan, P);
    if (J.CUSTOM_BG) J.CUSTOM_BG.applyToPlan(plan, P);
    return plan;
  }

  function hashCanvas(c) {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (let i = 0; i < d.length; i += 4) {
      h1 ^= d[i] + (d[i + 1] << 8) + (d[i + 2] << 16) + (d[i + 3] << 24);
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= d[i + 3] + (d[i + 2] << 8) + (d[i + 1] << 16) + (d[i] << 24);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).toUpperCase();
  }

  function pixel(x, y) {
    const d = ctx.getImageData(x, y, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] };
  }

  function near(px, rgb, tol) {
    return Math.abs(px.r - rgb[0]) <= tol && Math.abs(px.g - rgb[1]) <= tol && Math.abs(px.b - rgb[2]) <= tol;
  }

  /* 默认分段带 0.18 压暗（产品默认值），且 native 背景上还有风格自己的
     提亮/纸纹叠加，所以判「通道占优」而不是精确 RGB。 */
  function dominant(px, ch) {
    const other = ch === 'r' ? Math.max(px.g, px.b) : Math.max(px.r, px.g);
    return px[ch] > 70 && px[ch] - other > 40;
  }

  async function solidFile(rgb, name) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 36;
    const x = c.getContext('2d');
    x.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    x.fillRect(0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    return new File([blob], name, { type: 'image/png' });
  }

  async function render(plan, t) {
    R.frame(ctx, plan, t, { scale: cv.width / plan.W });
    await new Promise((r) => requestAnimationFrame(r));
  }

  window.__runBgSelftest = async function () {
    const out = { checks: [], images: [], error: null };
    const add = (name, pass, detail) => out.checks.push({ name, pass: !!pass, detail: detail == null ? '' : String(detail) });
    try {
      if (!J.CUSTOM_BG) throw new Error('J.CUSTOM_BG 未加载');

      /* ① 旧工程 / 空背景：native 与 Folia 帧哈希必须一致 */
      const P0 = project('native');
      const plan0 = planOf(P0);
      await render(plan0, 1.0);
      const hOld = hashCanvas(cv);
      P0.background = { version: 1, defaultImage: null, segments: [] };
      const plan0b = planOf(P0);
      await render(plan0b, 1.0);
      const hEmpty = hashCanvas(cv);
      add('旧工程与空背景 native 像素一致', hOld === hEmpty, `${hOld} vs ${hEmpty}`);

      const PF0 = project('folia');
      const planF0 = planOf(PF0);
      await render(planF0, 1.0);
      const fOld = hashCanvas(cv);
      PF0.background = { version: 1, defaultImage: null, segments: [] };
      const planF0b = planOf(PF0);
      await render(planF0b, 1.0);
      const fEmpty = hashCanvas(cv);
      add('旧工程与空背景 Folia 像素一致', fOld === fEmpty, `${fOld} vs ${fEmpty}`);

      /* ② 导入两张纯色图（红 / 蓝） */
      const red = await J.CUSTOM_BG.importFile(await solidFile([255, 0, 0], 'red.png'));
      const blue = await J.CUSTOM_BG.importFile(await solidFile([0, 0, 255], 'blue.png'));
      out.images = [red.id, blue.id];
      await J.CUSTOM_BG.load(red.id);
      await J.CUSTOM_BG.load(blue.id);
      add('图片导入后已解码', J.CUSTOM_BG.isReady(red.id) && J.CUSTOM_BG.isReady(blue.id), `${red.bytes}B / ${blue.bytes}B`);

      /* ③ 默认背景覆盖：第 0 行应看到红色 */
      P0.background = { version: 1, defaultImage: red.id, segments: [] };
      const planRed = planOf(P0);
      const line0 = planRed.lines[0];
      await render(planRed, line0.start + 0.6);
      const pRed = pixel(4, 4);
      add('native 默认背景显示（左上角红色占优）', dominant(pRed, 'r'), JSON.stringify(pRed));

      /* ④ 分段：第 0~1 行红、第 2 行蓝 */
      P0.background = {
        version: 1,
        defaultImage: red.id,
        segments: [
          { id: 'seg_blue', imageId: blue.id, from: 2, to: 2, fit: 'cover', opacity: 1, dim: 0, blur: 0, fade: 0.1 },
        ],
      };
      const planSeg = planOf(P0);
      await render(planSeg, planSeg.lines[1].start + 0.5);
      const pSegRed = pixel(4, 4);
      await render(planSeg, planSeg.lines[2].start + 0.5);
      const pSegBlue = pixel(4, 4);
      add('native 分段红线内红色占优', dominant(pSegRed, 'r'), JSON.stringify(pSegRed));
      add('native 分段切到蓝线蓝色占优', dominant(pSegBlue, 'b'), JSON.stringify(pSegBlue));

      /* ⑤ Folia：默认背景可见，且模式底色没有盖掉图 */
      PF0.background = { version: 1, defaultImage: red.id, segments: [] };
      const planFRed = planOf(PF0);
      await render(planFRed, 1.0);
      const pFRed = pixel(4, 4);
      add('Folia 背景可见（左上角偏红）', pFRed.r > 90 && pFRed.r > pFRed.b + 40, JSON.stringify(pFRed));
      const pFCenter = pixel(cv.width >> 1, cv.height >> 1);
      add('Folia 中央仍能绘制内容（非纯背景色）', pFCenter.r + pFCenter.g + pFCenter.b > 10, JSON.stringify(pFCenter));

      /* ⑤b 20 个 Folia 模式逐一：左上角应仍是背景图（红占优），
         且画面里必须有非纯背景的内容（文字/结构/光效），不能变空白。 */
      out.modes = [];
      for (const id of J.FOLIA.ORDER) {
        if (!J.FOLIA.MODES[id]) continue;
        const PM = project('folia');
        PM.foliaMode = id;
        PM.foliaSeed = 20261026;
        PM.background = { version: 1, defaultImage: red.id, segments: [] };
        const pm = planOf(PM);
        const tl = pm.lines[1] || pm.lines[0];
        await render(pm, (tl ? tl.start : 0) + 0.9);
        const withBgHash = hashCanvas(cv);
        const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
        let redN = 0, samples = 0, sum = 0, sum2 = 0;
        for (let y = 8; y < cv.height; y += 16) {
          for (let x = 8; x < cv.width; x += 16) {
            const i = (y * cv.width + x) * 4;
            const r = d[i], g = d[i + 1], b = d[i + 2];
            if (r > 70 && r - Math.max(g, b) > 38) redN++;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            sum += lum; sum2 += lum * lum; samples++;
          }
        }
        const redFrac = redN / Math.max(1, samples);
        const mean = sum / Math.max(1, samples);
        const sd = Math.sqrt(Math.max(0, sum2 / Math.max(1, samples) - mean * mean));
        /* 与「同模式无背景」比较：背景图必须真的改变画面 */
        const PM2 = project('folia');
        PM2.foliaMode = id;
        PM2.foliaSeed = 20261026;
        const pm2 = planOf(PM2);
        await render(pm2, (tl ? tl.start : 0) + 0.9);
        const noBgHash = hashCanvas(cv);
        const changed = withBgHash !== noBgHash;
        const ok = redFrac > 0.15 && sd > 2 && changed;
        out.modes.push({ id, redFrac: +redFrac.toFixed(3), sd: +sd.toFixed(2), changed, ok });
        add(
          'Folia 模式 ' + id + ' 背景可见且有内容',
          ok,
          `red=${(redFrac * 100).toFixed(0)}% sd=${sd.toFixed(1)} changed=${changed}`,
        );
      }

      /* ⑥ 导出前预加载包装 */
      const pref = await J.CUSTOM_BG.prefetchProject(P0);
      add('导出前预加载可解析全部背景图', pref.length >= 2, `loaded=${pref.length}`);

      /* ⑦ 性能增量：native 120 帧，有无背景各一轮 */
      const bench = async (plan, frames) => {
        const times = [];
        for (let i = 0; i < 6; i++) R.frame(ctx, plan, 0.6 + i * 0.1, { scale: cv.width / plan.W });
        await new Promise((r) => requestAnimationFrame(r));
        for (let i = 0; i < frames; i++) {
          const t = 0.6 + (i / Math.max(1, frames - 1)) * 10;
          const a = performance.now();
          R.frame(ctx, plan, t, { scale: cv.width / plan.W });
          times.push(performance.now() - a);
          if (i % 15 === 14) await new Promise((r) => requestAnimationFrame(r));
        }
        const s = times.slice().sort((a, b) => a - b);
        return { avg: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2), p95: +s[Math.floor(s.length * 0.95)].toFixed(2) };
      };
      const PPerf = project('native');
      const planNoBg = planOf(PPerf);
      const noBg = await bench(planNoBg, 120);
      PPerf.background = { version: 1, defaultImage: red.id, segments: [] };
      const planBg = planOf(PPerf);
      const withBg = await bench(planBg, 120);
      out.perf = { nativeNoBg: noBg, nativeWithBg: withBg };
      add('native 背景单帧增量 < 2ms', withBg.p95 - noBg.p95 < 2, `p95 ${noBg.p95} → ${withBg.p95}`);

      const PFPerf = project('folia');
      const fNo = await bench(planOf(PFPerf), 90);
      PFPerf.background = { version: 1, defaultImage: red.id, segments: [] };
      const fWith = await bench(planOf(PFPerf), 90);
      out.perf.foliaNoBg = fNo; out.perf.foliaWithBg = fWith;
      add('Folia 背景单帧增量 < 3ms', fWith.p95 - fNo.p95 < 3, `p95 ${fNo.p95} → ${fWith.p95}`);

      /* ⑧ 真实导出：1.2 秒短片段，确认导出通路里背景图也生效。
         导出后取回第一帧（同 Renderer.frame），验证颜色仍由背景图主导。 */
      try {
        const PE = project('folia');
        PE.foliaMode = 'sonnet';
        PE.background = { version: 1, defaultImage: blue.id, segments: [] };
        PE.res = 720;
        PE.fps = 24;
        const planE = planOf(PE);
        const exp = await J.exportMP4({
          plan: planE, project: PE, audio: null, quality: 'standard',
          range: { t0: planE.lines[0].start, t1: planE.lines[0].start + 1.25 },
          onProgress: () => {},
        });
        const size = exp && exp.blob ? exp.blob.size : 0;
        const ex = exp && exp.blob ? new J.Renderer() : null;
        let blueOk = false;
        let dbg = null;
        if (ex && exp.blob) {
          /* 用同一 plan 在导出分辨率重绘首帧，检查预加载后的图还在 */
          const c2 = document.createElement('canvas');
          c2.width = 1280; c2.height = 720;
          const c2x = c2.getContext('2d', { willReadFrequently: true });
          ex.frame(c2x, planE, planE.lines[0].start + 0.4, { scale: 1280 / planE.W });
          const dd = c2x.getImageData(4, 4, 1, 1).data;
          /* 全画面蓝占比（排除 sonnet 的上下黑边影响） */
          const full = c2x.getImageData(0, 0, c2.width, c2.height).data;
          let blueN = 0, total = 0;
          for (let y = 8; y < c2.height; y += 16) {
            for (let x = 8; x < c2.width; x += 16) {
              const i = (y * c2.width + x) * 4;
              const r = full[i], g = full[i + 1], b = full[i + 2];
              if (b > 70 && b - Math.max(r, g) > 38) blueN++;
              total++;
            }
          }
          const blueFrac = blueN / Math.max(1, total);
          blueOk = blueFrac > 0.3;
          /* 若失败，检查「plan 是否仍带背景 / 图片是否仍解码 / 重新建 plan 后是否正常」 */
          const planAgain = planOf(PE);
          const c3 = document.createElement('canvas');
          c3.width = 1280; c3.height = 720;
          const c3x = c3.getContext('2d', { willReadFrequently: true });
          ex.frame(c3x, planAgain, planAgain.lines[0].start + 0.4, { scale: 1280 / planAgain.W });
          const dd2 = c3x.getImageData(4, 4, 1, 1).data;
          dbg = {
            pixelAfterExport: Array.from(dd),
            blueFrac: +blueFrac.toFixed(3),
            pixelFreshPlan: Array.from(dd2),
            planW: planE.W, planH: planE.H,
            cutBg: planE.cuts[0] && planE.cuts[0].bg,
            bgP: planE.cuts[0] && planE.cuts[0].bgP,
            foliageBg: planE.background,
            imageReady: J.CUSTOM_BG.isReady(blue.id),
            freshBgP: planAgain.cuts[0] && planAgain.cuts[0].bgP,
          };
        }
        add('真实 MP4 导出成功且输出非空', size > 2000, `bytes=${size} codec=${exp && exp.codec}`);
        add('导出使用的 plan 背景图仍生效（蓝占优）', blueOk, 'checked at export resolution');
        /* ⑨ 把导出的 MP4 解码回一帧，直接验证成片像素（不是重绘） */
        let decoded = null;
        if (exp && exp.blob && exp.blob.size) {
          const url = URL.createObjectURL(exp.blob);
          const v = document.createElement('video');
          v.muted = true;
          v.playsInline = true;
          v.src = url;
          await new Promise((res, rej) => {
            const to = setTimeout(() => rej(new Error('video metadata timeout')), 8000);
            v.onloadeddata = () => { clearTimeout(to); res(); };
            v.onerror = () => { clearTimeout(to); rej(new Error('video decode error')); };
          });
          v.currentTime = Math.min(0.35, Math.max(0, (v.duration || 1) * 0.3));
          await new Promise((res) => { v.onseeked = () => res(); });
          const c4 = document.createElement('canvas');
          c4.width = v.videoWidth; c4.height = v.videoHeight;
          const c4x = c4.getContext('2d', { willReadFrequently: true });
          c4x.drawImage(v, 0, 0, c4.width, c4.height);
          const fd = c4x.getImageData(0, 0, c4.width, c4.height).data;
          let bn = 0, tot = 0;
          for (let y = 4; y < c4.height; y += 12) {
            for (let x = 4; x < c4.width; x += 12) {
              const i = (y * c4.width + x) * 4;
              if (fd[i + 2] > 60 && fd[i + 2] - Math.max(fd[i], fd[i + 1]) > 32) bn++;
              tot++;
            }
          }
          decoded = { w: c4.width, h: c4.height, duration: v.duration, blueFrac: +(bn / Math.max(1, tot)).toFixed(3) };
          try { URL.revokeObjectURL(url); } catch (e) {}
        }
        add(
          '导出的 MP4 解码回帧后背景仍可见（蓝占优）',
          !!(decoded && decoded.blueFrac > 0.25),
          decoded ? `${decoded.w}×${decoded.h} ${decoded.duration.toFixed(2)}s blue=${(decoded.blueFrac * 100).toFixed(0)}%` : 'decode failed',
        );
        out.export = { bytes: size, codec: exp && exp.codec, audio: exp && exp.audio, debug: dbg, decoded };
      } catch (e) {
        add('真实 MP4 导出成功且输出非空', false, e && e.message ? e.message : String(e));
      }
      out.pass = out.checks.every((c) => c.pass);
    } catch (e) {
      out.error = e && e.stack ? e.stack : String(e);
    }
    return out;
  };
})();
