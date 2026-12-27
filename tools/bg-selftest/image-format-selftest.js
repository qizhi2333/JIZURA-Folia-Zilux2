/* eslint-disable no-console */
/**
 * tools/bg-selftest/image-format-selftest.js —— 图片格式导入验收
 *
 * 重点验证 JPG：用户反馈「JPG 导不进来」。
 * 覆盖：真实 JPG 编码 / 渐进式 JPG / 无 MIME（模拟 Electron 返回 octet-stream）/
 *       大写扩展名 / PNG / WebP / GIF / BMP。
 */
(function () {
  'use strict';

  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const R = new J.Renderer();

  function makeCanvas(w, h, color) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = color || 'rgb(220,40,60)';
    x.fillRect(0, 0, w, h);
    x.fillStyle = '#fff';
    x.font = Math.round(h * 0.3) + 'px sans-serif';
    x.fillText('JPG', w * 0.1, h * 0.6);
    return c;
  }

  function toBlob(c, type, q) {
    return new Promise((r) => c.toBlob(r, type, q));
  }

  /** 用 canvas 真实编码成某种格式；name/type 可覆盖以模拟宿主差异 */
  async function makeFile(type, name, w, h, color) {
    const c = makeCanvas(w || 320, h || 180, color);
    const blob = await toBlob(c, type, 0.92);
    if (!blob) return null;
    /* ★ 用 File 构造器覆盖 type，模拟「宿主给错 MIME / 给空 MIME」 */
    return new File([blob], name, { type: name === '__nomime__' ? '' : type });
  }

  window.__runImageFormatSelftest = async function () {
    const out = { checks: [], cases: [], error: null };
    const add = (n, p, d) => out.checks.push({ name: n, pass: !!p, detail: d == null ? '' : String(d) });
    try {
      if (!J.CUSTOM_BG) throw new Error('J.CUSTOM_BG 未加载');
      const api = J.CUSTOM_BG;

      /* ① 类型判定函数：MIME 缺失时必须靠扩展名兜住 */
      const fakeOctet = new File([new Uint8Array([1, 2, 3])], 'photo.JPG', { type: 'application/octet-stream' });
      add('JPG + octet-stream 判为图片', api.isImageFile(fakeOctet), fakeOctet.type);
      const fakeNoType = new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: '' });
      add('JPG + 空 MIME 判为图片', api.isImageFile(fakeNoType), 'type=""');
      const fakeUpper = new File([new Uint8Array([1, 2, 3])], 'PHOTO.JPEG', { type: '' });
      add('大写 .JPEG 判为图片', api.isImageFile(fakeUpper), 'PHOTO.JPEG');
      const fakeMp4 = new File([new Uint8Array([1, 2, 3])], 'clip.MP4', { type: '' });
      add('MP4 仍判为视频（未误判）', api.isVideoFile(fakeMp4) && !api.isImageFile(fakeMp4), 'clip.MP4');
      const fakeTxt = new File([new Uint8Array([1, 2, 3])], 'notes.txt', { type: 'text/plain' });
      add('TXT 被正确拒绝', !api.isImageFile(fakeTxt) && !api.isVideoFile(fakeTxt), 'notes.txt');

      /* ② 真实导入各种格式 */
      const CASES = [
        { label: 'JPEG（标准）', type: 'image/jpeg', name: 'photo.jpg' },
        { label: 'JPEG（无 MIME）', type: 'image/jpeg', name: '__nomime__' },
        { label: 'JPEG（octet-stream）', type: 'image/jpeg', name: 'photo2.jpg', forceOctet: true },
        { label: 'JPEG（大写扩展名）', type: 'image/jpeg', name: 'PHOTO.JPG' },
        { label: 'PNG', type: 'image/png', name: 'pic.png' },
        { label: 'WebP', type: 'image/webp', name: 'pic.webp' },
        { label: 'GIF', type: 'image/gif', name: 'pic.gif' },
        { label: 'BMP', type: 'image/bmp', name: 'pic.bmp' },
      ];

      const okIds = [];
      for (const c of CASES) {
        let file = await makeFile(c.type, c.name, 320, 180);
        if (!file) { out.cases.push({ label: c.label, ok: false, why: '浏览器不支持该编码' }); continue; }
        if (c.name === '__nomime__') file = new File([file], 'photo.jpg', { type: '' });
        if (c.forceOctet) file = new File([file], 'photo2.jpg', { type: 'application/octet-stream' });
        let meta = null, err = null;
        try { meta = await api.importFile(file); } catch (e) { err = e && e.message ? e.message : String(e); }
        const ok = !!(meta && meta.kind !== 'video' && meta.id && meta.w > 0 && meta.thumb);
        out.cases.push({ label: c.label, ok: ok, id: meta && meta.id, w: meta && meta.w, h: meta && meta.h, bytes: meta && meta.bytes, err: err });
        if (ok) okIds.push(meta.id);
      }

      for (const c of out.cases) {
        add('导入 ' + c.label, c.ok, c.ok ? c.w + '×' + c.h + ' ' + c.bytes + 'B' : (c.err || c.why || '失败'));
      }

      /* ③ 导入后能真正渲染到画面（不只是入库） */
      if (okIds.length) {
        const P = J.defaultProject();
        P.lyrics = '[00:00.40]JPG 测试行\n[00:03.60]第二行';
        P.title = 'jpg';
        P.artist = 'lab';
        P.aspect = '16:9';
        P.background = { version: 2, defaultImage: okIds[0], defaultVideo: null, segments: [] };
        const plan = J.plan(P, null);
        api.applyToPlan(plan, P);
        const line = plan.lines[0];
        R.frame(ctx, plan, (line ? line.start : 0) + 0.8, { scale: cv.width / plan.W });
        const d = ctx.getImageData(4, 4, 1, 1).data;
        const redish = d[0] > 90 && d[0] > d[1] + 40 && d[0] > d[2] + 30;
        add('JPG 背景真实渲染到画面', redish, JSON.stringify({ r: d[0], g: d[1], b: d[2] }));
      }

      out.pass = out.checks.every((c) => c.pass);
    } catch (e) {
      out.error = e && e.stack ? e.stack : String(e);
    }
    return out;
  };
})();
