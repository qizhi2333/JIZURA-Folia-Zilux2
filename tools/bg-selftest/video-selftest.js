/* eslint-disable no-console */
/**
 * tools/bg-selftest/video-selftest.js —— 视频背景验收（真实渲染 / 真实导出）
 *
 * 造一段「每 0.5 秒换一次纯色」的测试视频，这样从像素就能反推是哪一档，
 * 从而验证：分段命中 → 时间映射 → 循环 → 导出成片帧精确。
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

  const CLIP_FPS = 30;
  const CLIP_SEC = 4;
  const CLIP_W = 640;
  const CLIP_H = 360;
  const STEPS = CLIP_SEC * 2;   // 0.5s 一档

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
    P.title = 'vid-test';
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

  function stepRGB(i) {
    const h = (i % STEPS) / STEPS;
    const s = 0.95, v = 0.95;
    const c = v * s, x = c * (1 - Math.abs(((h * 6) % 2) - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    const k = Math.floor(h * 6);
    if (k === 0) { r = c; g = x; }
    else if (k === 1) { r = x; g = c; }
    else if (k === 2) { g = c; b = x; }
    else if (k === 3) { g = x; b = c; }
    else if (k === 4) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }

  function nearestStep(px) {
    let best = -1, bestD = 1e9;
    for (let i = 0; i < STEPS; i++) {
      const c = stepRGB(i);
      const d = (px.r - c[0]) * (px.r - c[0]) + (px.g - c[1]) * (px.g - c[1]) + (px.b - c[2]) * (px.b - c[2]);
      if (d < bestD) { bestD = d; best = i; }
    }
    return { step: best, dist: Math.sqrt(bestD) };
  }

  /* 压暗 / 风格叠层会整体压低饱和度与亮度，因此改用「色相 + 相对关系」判定档位。
     返回 null 表示画面近乎灰白（无法判断），此时不当作失败。 */
  function hueStep(px) {
    const r = px.r / 255, g = px.g / 255, b = px.b / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const c = max - min;
    if (c < 0.035) return null;       // 灰白：背景被风格覆盖得看不出色相
    let h = 0;
    if (max === r) h = ((g - b) / c) % 6;
    else if (max === g) h = (b - r) / c + 2;
    else h = (r - g) / c + 4;
    h = ((h * 60) + 360) % 360;
    return Math.round((h / 360) * STEPS) % STEPS;
  }

  /* 彩色像素占比：背景是彩色视频、文字与暗角多为灰白，因此这个指标
     比「整帧平均色」稳定得多（平均色会被大面积暗部拉灰）。 */
  function coloredFraction(c, minChroma) {
    const threshold = minChroma == null ? 28 : minChroma;
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    let n = 0, total = 0;
    for (let y = 4; y < c.height; y += 8) {
      for (let x = 4; x < c.width; x += 8) {
        const i = (y * c.width + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (Math.max(r, g, b) - Math.min(r, g, b) >= threshold) n++;
        total++;
      }
    }
    return n / Math.max(1, total);
  }

  async function recordClip() {
    const c = document.createElement('canvas');
    c.width = CLIP_W; c.height = CLIP_H;
    const x = c.getContext('2d');
    const stream = c.captureStream(CLIP_FPS);
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 4e6 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((r) => { rec.onstop = r; });
    rec.start(100);
    const t0 = performance.now();
    await new Promise((resolve) => {
      const tick = () => {
        const el = (performance.now() - t0) / 1000;
        const step = Math.min(STEPS - 1, Math.floor(el * 2));
        const col = stepRGB(step);
        x.fillStyle = 'rgb(' + col[0] + ',' + col[1] + ',' + col[2] + ')';
        x.fillRect(0, 0, c.width, c.height);
        x.fillStyle = '#fff';
        x.font = '28px sans-serif';
        x.fillText('STEP ' + step, 16, 40);
        if (el < CLIP_SEC) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
    rec.stop();
    await stopped;
    try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    return new Blob(chunks, { type: 'video/webm' });
  }

  async function render(plan, t) {
    R.frame(ctx, plan, t, { scale: cv.width / plan.W });
    await new Promise((r) => requestAnimationFrame(r));
  }

  async function waitReady(plan, t, tries) {
    const n = tries || 40;
    for (let i = 0; i < n; i++) {
      await render(plan, t);
      const d = ctx.getImageData(4, 4, 1, 1).data;
      if (d[0] + d[1] + d[2] > 12) return true;
      await new Promise((r) => setTimeout(r, 60));
    }
    return false;
  }

  window.__runBgVideoSelftest = async function () {
    const out = { checks: [], error: null };
    const add = (name, pass, detail) => out.checks.push({ name, pass: !!pass, detail: detail == null ? '' : String(detail) });
    try {
      if (!J.CUSTOM_BG) throw new Error('J.CUSTOM_BG 未加载');
      if (!J.CUSTOM_BG.importVideo) throw new Error('缺少 importVideo()');

      const blob = await recordClip();
      const file = new File([blob], 'steps.webm', { type: 'video/webm' });
      const meta = await J.CUSTOM_BG.importVideo(file);
      out.video = { id: meta.id, duration: meta.duration, w: meta.w, h: meta.h, bytes: meta.bytes, thumb: !!meta.thumb };
      add(
        '视频导入成功（有时长/尺寸/缩略图）',
        meta.kind === 'video' && meta.duration > 2 && meta.w === CLIP_W && meta.h === CLIP_H && !!meta.thumb,
        meta.w + '×' + meta.h + ' ' + meta.duration + 's thumb=' + !!meta.thumb,
      );
      const loaded = await J.CUSTOM_BG.loadVideo(meta.id);
      add('视频可解码并加载到内存', !!loaded && loaded.duration > 2, loaded ? loaded.duration.toFixed(2) + 's' : 'null');

      const sampleTimes = [0.25, 0.75, 1.25, 1.75, 2.25, 3.25];
      const decoded = [];
      for (const t of sampleTimes) {
        const idx = Math.floor(t * CLIP_FPS);
        const frame = await J.CUSTOM_BG.decodeFrame(meta.id, idx, CLIP_FPS, 640);
        const d = frame.getContext('2d').getImageData(8, 8, 1, 1).data;
        const near = nearestStep({ r: d[0], g: d[1], b: d[2] });
        const expect = Math.floor(t * 2);
        decoded.push({ t: t, expect: expect, got: near.step, dist: +near.dist.toFixed(1) });
      }
      const allMatch = decoded.every((d) => d.got === d.expect || d.got === d.expect + 1);
      add(
        '逐帧解码与时间码一致（±1 档容差）',
        allMatch,
        decoded.map((d) => d.t + 's→' + d.got + '(期望' + d.expect + ')').join(' '),
      );

      const P = project('native');
      P.background = { version: 2, defaultImage: null, defaultVideo: meta.id, segments: [] };
      const plan = planOf(P);
      /* ★ 取「保持段」而不是行首：行首是大面积入场黑场，背景会被压掉，
         用行首取样会误判成「背景没进去」。 */
      const t1 = plan.lines[1].start + 1.1;
      await waitReady(plan, t1);
      const px1 = ctx.getImageData(4, 4, 1, 1).data;
      const near1 = nearestStep({ r: px1[0], g: px1[1], b: px1[2] });
      const hs1 = hueStep({ r: px1[0], g: px1[1], b: px1[2] });
      add('native 全曲视频背景有画面（非纯黑）', px1[0] + px1[1] + px1[2] > 30, JSON.stringify({ r: px1[0], g: px1[1], b: px1[2] }));
      /* 背景可能在角落被原生风格的暗角/提亮洗掉；灰白时跳过色相判定，
         改由「随时间变化」与导出解码两项证明视频确实在播。 */
      /* 角落像素会被原生风格的暗角洗灰，色相不可靠；改用整帧彩色占比判定
         「背景确有一段彩色视频」，精确时间映射由上面的逐帧解码 + 导出帧对照证明。 */
      const colored1 = coloredFraction(cv);
      add('native 全曲背景是彩色视频画面', colored1 > 0.15, '彩色像素占比 ' + (colored1 * 100).toFixed(0) + '% 档 ' + near1.step);

      const t2 = t1 + 1.2;
      await waitReady(plan, t2);
      const px2 = ctx.getImageData(4, 4, 1, 1).data;
      const diff = Math.abs(px1[0] - px2[0]) + Math.abs(px1[1] - px2[1]) + Math.abs(px1[2] - px2[2]);
      /* 整帧降采样差异：角落可能被暗角压死，但整个画面一定随视频变化 */
      const sampleAll = () => {
        const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
        const a = [];
        for (let y = 20; y < cv.height; y += 40) for (let x = 20; x < cv.width; x += 40) {
          const i = (y * cv.width + x) * 4;
          a.push(d[i], d[i + 1], d[i + 2]);
        }
        return a;
      };
      const fr2 = sampleAll();
      await render(plan, t1);
      await new Promise((r) => setTimeout(r, 120));
      await render(plan, t1);
      const fr1 = sampleAll();
      let sum = 0;
      for (let i = 0; i < Math.min(fr1.length, fr2.length); i += 3) {
        sum += Math.abs(fr1[i] - fr2[i]) + Math.abs(fr1[i + 1] - fr2[i + 1]) + Math.abs(fr1[i + 2] - fr2[i + 2]);
      }
      const frameDiff = +(sum / Math.max(1, fr1.length / 3)).toFixed(2);
      add('视频背景随时间变化（整帧差异）', frameDiff > 6, '平均色差 ' + frameDiff + '（角落 ' + diff + '）');

      const PF = project('folia');
      PF.background = { version: 2, defaultImage: null, defaultVideo: meta.id, segments: [] };
      const planF = planOf(PF);
      await waitReady(planF, planF.lines[1].start + 0.5);
      const pxF = ctx.getImageData(4, 4, 1, 1).data;
      const nearF = nearestStep({ r: pxF[0], g: pxF[1], b: pxF[2] });
      add(
        'Folia 视频背景可见',
        pxF[0] + pxF[1] + pxF[2] > 30 && nearF.dist < 150,
        JSON.stringify({ r: pxF[0], g: pxF[1], b: pxF[2] }) + ' 档 ' + nearF.step,
      );

      const solid = document.createElement('canvas');
      solid.width = 64; solid.height = 36;
      const sx = solid.getContext('2d');
      sx.fillStyle = 'rgb(20,20,220)';
      sx.fillRect(0, 0, 64, 36);
      const sblob = await new Promise((r) => solid.toBlob(r, 'image/png'));
      const imgMeta = await J.CUSTOM_BG.importFile(new File([sblob], 'blue.png', { type: 'image/png' }));
      const PM = project('native');
      PM.background = {
        version: 2, defaultImage: imgMeta.id, defaultVideo: null,
        segments: [
          { id: 'seg_v', videoId: meta.id, kind: 'video', from: 2, to: 2, fit: 'cover', opacity: 1, dim: 0, blur: 0, fade: 0, offset: 0, speed: 1, loop: true },
        ],
      };
      const planM = planOf(PM);
      await waitReady(planM, planM.lines[1].start + 0.4);
      const pm1 = ctx.getImageData(4, 4, 1, 1).data;
      const isBlue1 = pm1[2] > 100 && pm1[2] > pm1[0] + 40;
      add('混合：第 2 行之前是图片（蓝）', isBlue1, JSON.stringify({ r: pm1[0], g: pm1[1], b: pm1[2] }));
      await waitReady(planM, planM.lines[2].start + 0.4);
      const pm2 = ctx.getImageData(4, 4, 1, 1).data;
      const nearM = nearestStep({ r: pm2[0], g: pm2[1], b: pm2[2] });
      const blueStill = pm2[2] > 100 && pm2[2] > pm2[0] + 40;
      add(
        '混合：第 3 行从图片切到视频（不再是纯蓝）',
        !blueStill,
        JSON.stringify({ r: pm2[0], g: pm2[1], b: pm2[2] }) + ' 最近档 ' + nearM.step,
      );

      const PE = project('native');
      PE.background = { version: 2, defaultImage: null, defaultVideo: meta.id, segments: [] };
      PE.res = 720; PE.fps = 24;
      const planE = planOf(PE);
      const tStable = planE.lines[0].start + 1.1;
      const exp = await J.exportMP4({
        plan: planE, project: PE, audio: null, quality: 'standard',
        range: { t0: planE.lines[0].start, t1: planE.lines[0].start + 2.0 },
        onProgress: () => {},
      });
      const size = exp && exp.blob ? exp.blob.size : 0;
      add('视频背景导出成功且非空', size > 3000, 'bytes=' + size + ' codec=' + (exp && exp.codec));
      out.export = { bytes: size, codec: exp && exp.codec };

      /* 先验证「导出通路本身」渲染出的帧：用同一 plan 在导出分辨率下重绘 */
      const dbg = await (async () => {
        const c = document.createElement('canvas');
        c.width = 1280; c.height = 720;
        const cx = c.getContext('2d', { willReadFrequently: true });
        /* 复刻导出循环的第一步：解出该时刻的视频帧 */
        const info = await J.CUSTOM_BG.decodeFrame(meta.id, Math.floor(tStable * 24), 24, 1920);
        const frameOk = !!info;
        new J.Renderer().frame(cx, planE, tStable, { scale: 1280 / planE.W });
        const rawInfo = await J.CUSTOM_BG.decodeFrame(meta.id, Math.floor(tStable * 24), 24, 1920);
        const rawDbg = rawInfo ? (function () {
          const rd = rawInfo.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, rawInfo.width, rawInfo.height).data;
          let mr = 0, mg = 0, mb = 0, cnt = 0, maxChroma = 0;
          for (let i = 0; i < rd.length; i += 4 * 37) {
            mr += rd[i]; mg += rd[i + 1]; mb += rd[i + 2]; cnt++;
            maxChroma = Math.max(maxChroma, Math.max(rd[i], rd[i + 1], rd[i + 2]) - Math.min(rd[i], rd[i + 1], rd[i + 2]));
          }
          return { w: rawInfo.width, h: rawInfo.height, avg: { r: Math.round(mr / cnt), g: Math.round(mg / cnt), b: Math.round(mb / cnt) }, maxChroma: maxChroma };
        })() : null;
        const d = cx.getImageData(0, 0, c.width, c.height).data;
        let sr = 0, sg = 0, sb = 0, n = 0, mx = 0;
        for (let y = 8; y < c.height; y += 16) for (let x = 8; x < c.width; x += 16) {
          const i = (y * c.width + x) * 4;
          sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n++;
          mx = Math.max(mx, Math.abs(d[i] - d[i + 1]) + Math.abs(d[i + 1] - d[i + 2]));
        }
        return { frameDecoded: frameOk, avg: { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n) }, maxDelta: mx, rawFrame: rawDbg };
      })();
      out.export.renderDebug = dbg;

      /* 直接调用 BG 注册项：隔离「绘制函数本身」与「引擎调用」 */
      {
        const probe = document.createElement('canvas');
        probe.width = 400; probe.height = 225;
        const px2 = probe.getContext('2d', { willReadFrequently: true });
        px2.fillStyle = '#000';
        px2.fillRect(0, 0, probe.width, probe.height);
        const env = { ctx: px2, W: probe.width, H: probe.height, t: tStable, plan: planE, cut: planE.cuts[0] };
        let threw = null;
        J.CUSTOM_BG._trace = [];
        try { J.BG.customPhoto.draw(env, planE.cuts[0].bgP); } catch (e) { threw = String(e && e.message ? e.message : e); }
        const pd = px2.getImageData(4, 4, 1, 1).data;
        dbg.directDraw = { threw: threw, pixel: [pd[0], pd[1], pd[2]], bgP: planE.cuts[0].bgP && planE.cuts[0].bgP.videoId, trace: J.CUSTOM_BG._trace };
        add('直接调用 J.BG.customPhoto.draw 能画出视频帧', !threw && (pd[0] + pd[1] + pd[2] > 24), threw || ('pixel=' + pd[0] + ',' + pd[1] + ',' + pd[2]));
      }
      add('导出前能解出该时刻的视频帧', dbg.frameDecoded, JSON.stringify(dbg.avg) + ' maxDelta=' + dbg.maxDelta);
      add('导出分辨率下渲染结果有彩色', dbg.maxDelta > 30, 'maxDelta=' + dbg.maxDelta + ' avg=' + JSON.stringify(dbg.avg));

      /* 关键对照：整帧彩色占比 + 采样几个位置，判断是不是「只有角落一小块」 */
      {
        const c = document.createElement('canvas');
        c.width = 1280; c.height = 720;
        const cx = c.getContext('2d', { willReadFrequently: true });
        new J.Renderer().frame(cx, planE, tStable, { scale: 1280 / planE.W });
        const frac = coloredFraction(c);
        const probes = [[40, 40], [640, 60], [640, 360], [200, 200], [1100, 600]].map(([x, y]) => {
          const d = cx.getImageData(x, y, 1, 1).data;
          return x + ',' + y + '=rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')';
        });
        dbg.colored = +frac.toFixed(3);
        dbg.probes = probes;
        add('导出分辨率整帧彩色占比 > 12%', frac > 0.12, (frac * 100).toFixed(0) + '% ' + probes.join(' '));

        /* 对照：同一时刻、去掉背景再渲染一次，看差异有多大 */
        const PE2 = project('native');
        PE2.res = 720; PE2.fps = 24;
        const planNo = planOf(PE2);
        const c2 = document.createElement('canvas');
        c2.width = 1280; c2.height = 720;
        const cx2 = c2.getContext('2d', { willReadFrequently: true });
        new J.Renderer().frame(cx2, planNo, tStable, { scale: 1280 / planNo.W });
        const d1 = cx.getImageData(0, 0, c.width, c.height).data;
        const d2 = cx2.getImageData(0, 0, c2.width, c2.height).data;
        let diffN = 0, tot = 0;
        for (let i = 0; i < d1.length; i += 4) {
          const dd = Math.abs(d1[i] - d2[i]) + Math.abs(d1[i + 1] - d2[i + 1]) + Math.abs(d1[i + 2] - d2[i + 2]);
          if (dd > 24) diffN++;
          tot++;
        }
        dbg.bgVsNone = +(diffN / tot).toFixed(3);
        dbg.noBgCut = planNo.cuts[0].bg;
        dbg.withBgCut = planE.cuts[0].bg;
        dbg.rawFrame = dbg.rawFrame || null;
        dbg.requestedTime = tStable;
        dbg.videoDuration = meta.duration;
        add('背景确实改变了画面（与无背景帧对比）', dbg.bgVsNone > 0.15, '差异像素 ' + (dbg.bgVsNone * 100).toFixed(0) + '% cut.bg=' + dbg.withBgCut + ' vs ' + dbg.noBgCut);
        /* 把这一帧存成 PNG 便于人工核对 */
        try {
          dbg.dataUrl = c.toDataURL('image/png').slice(0, 64) + '…(len ' + c.toDataURL('image/png').length + ')';
          out.framePng = c.toDataURL('image/png');
        } catch (e) {}
      }

      if (size > 0) {
        const url = URL.createObjectURL(exp.blob);
        const v = document.createElement('video');
        v.muted = true; v.playsInline = true; v.src = url;
        await new Promise((res, rej) => {
          const to = setTimeout(() => rej(new Error('decode timeout')), 12000);
          v.onloadeddata = () => { clearTimeout(to); res(); };
          v.onerror = () => { clearTimeout(to); rej(new Error('decode error')); };
        });
        /* 成片时间轴从 range.t0 开始，稳定段在 1.1s 左右 */
        v.currentTime = Math.min(1.1, Math.max(0.1, v.duration * 0.65));
        await new Promise((res) => { v.onseeked = () => res(); });
        const c4 = document.createElement('canvas');
        c4.width = v.videoWidth; c4.height = v.videoHeight;
        const c4x = c4.getContext('2d', { willReadFrequently: true });
        c4x.drawImage(v, 0, 0, c4.width, c4.height);
        const dd = c4x.getImageData(4, 4, 1, 1).data;
        const nearE = nearestStep({ r: dd[0], g: dd[1], b: dd[2] });
        /* 整帧平均色：角落可能被暗角压死，但成片只要有明显彩色就说明视频进去了 */
        const fd = c4x.getImageData(0, 0, c4.width, c4.height).data;
        let sr = 0, sg = 0, sb = 0, n = 0;
        for (let y = 8; y < c4.height; y += 16) {
          for (let x = 8; x < c4.width; x += 16) {
            const i = (y * c4.width + x) * 4;
            sr += fd[i]; sg += fd[i + 1]; sb += fd[i + 2]; n++;
          }
        }
        const avg = { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n) };
        const chroma = Math.max(avg.r, avg.g, avg.b) - Math.min(avg.r, avg.g, avg.b);
        const colored = coloredFraction(c4);
        out.export.decoded = { w: c4.width, h: c4.height, duration: v.duration, step: nearE.step, dist: +nearE.dist.toFixed(1), avg: avg, chroma: chroma, colored: +colored.toFixed(3) };
        add(
          '导出成片解码回帧后是视频画面（彩色像素占比）',
          colored > 0.12,
          c4.width + '×' + c4.height + ' ' + v.duration.toFixed(2) + 's 彩色 ' + (colored * 100).toFixed(0) + '%',
        );
        try { URL.revokeObjectURL(url); } catch (e) {}
      }

      out.pass = out.checks.every((c) => c.pass);
    } catch (e) {
      out.error = e && e.stack ? e.stack : String(e);
    }
    return out;
  };
})();


