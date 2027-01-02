/** Engine patch 020: allow globalThis.__JIZURA_EXPORT_FRAME_HOOK__ to render export frames. */
import { applyReplaceList } from '../patch-utils.mjs';

const EDITS = [
    {
      find: "      if (signal && signal.aborted) { closeEnc(); throw new Error('已取消'); }\n      if (err) throw err;\n      if (venc.state === 'closed') throw new Error('编码器已停止');\n      R.frame(ctx, plan, span.t0 + i / fps, { scale, fadeEnd: span.t0 + span.dur });\n      const vf = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });\n      try { venc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); } finally { vf.close(); }\n      let spins = 0;",
      replace: "      if (signal && signal.aborted) { closeEnc(); throw new Error('已取消'); }\n      if (err) throw err;\n      if (venc.state === 'closed') throw new Error('编码器已停止');\n      const _hook = globalThis.__JIZURA_EXPORT_FRAME_HOOK__;\n      if (_hook) { await _hook(ctx, w, h, span.t0 + i / fps, { scale, fadeEnd: span.t0 + span.dur, transparent: false }); }\n      else R.frame(ctx, plan, span.t0 + i / fps, { scale, fadeEnd: span.t0 + span.dur });\n      const vf = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });\n      try { venc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); } finally { vf.close(); }\n      let spins = 0;",
    },
    {
      find: "    if (signal && signal.aborted) throw new Error('已取消');\n    const name = `jizura_${String(i).padStart(5, '0')}.png`;\n    for (const layer of layers ? ['back', 'front'] : [null]) {\n      R.frame(ctx, plan, span.t0 + i / fps, { scale, transparent: transparent || !!layers, layer, fadeEnd: span.t0 + span.dur });\n      const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));\n      zip.add((layer ? layer + '/' : '') + name, new Uint8Array(await blob.arrayBuffer()));\n    }",
      replace: "    if (signal && signal.aborted) throw new Error('已取消');\n    const name = `jizura_${String(i).padStart(5, '0')}.png`;\n    for (const layer of layers ? ['back', 'front'] : [null]) {\n      const _hookP = globalThis.__JIZURA_EXPORT_FRAME_HOOK__;\n    if (_hookP) { await _hookP(ctx, canvas.width || w, canvas.height || h, span.t0 + i / fps, { scale, transparent: transparent || !!layers, layer, fadeEnd: span.t0 + span.dur }); }\n    else R.frame(ctx, plan, span.t0 + i / fps, { scale, transparent: transparent || !!layers, layer, fadeEnd: span.t0 + span.dur });\n      const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));\n      zip.add((layer ? layer + '/' : '') + name, new Uint8Array(await blob.arrayBuffer()));\n    }",
    },
];

export default {
  id: '020-export-frame-hook',
  description: 'Route MP4 and PNG export frame drawing through an optional async hook',
  apply(src) {
    return applyReplaceList(src, EDITS, '020-export-frame-hook');
  },
};
