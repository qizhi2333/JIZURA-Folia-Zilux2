/** Engine patch 010: honor manual cutTime / __lineDur when extending visEnd. */
import { applyReplaceList } from '../patch-utils.mjs';

const EDITS = [
    {
      find: "      return;\n    }\n    const n = [...ln.text.replace(/\\s+/g, '')].length;\n    const visEnd = Math.min(e, s + Math.max(3.6, n * 0.5 + 1.2));\n    const D = visEnd - s;\n    const validSnap = arr => Array.isArray(arr) && arr.length && arr.every(c => c && typeof c.utext === 'string' && ln.text.includes(c.utext.trim()) && J.LAYOUTS[c.layout]);\n    const snapCuts = ov.lock && validSnap(ov.lockedCuts) ? ov.lockedCuts : (!ov.lock && validSnap(ov.keptCuts) ? ov.keptCuts : null);",
      replace: "      return;\n    }\n    const n = [...ln.text.replace(/\\s+/g, '')].length;\n    let visEnd = Math.min(e, s + Math.max(3.6, n * 0.5 + 1.2));\n    // 手动指定镜头切点时间（cutTime）或行时长时，显示范围按手动范围扩展，避免镜头被 3.6s 上限挤回弹\n    if (ov.cutTime && typeof ov.cutTime === 'object' && Object.keys(ov.cutTime).some(k => ov.cutTime[k] != null && isFinite(+ov.cutTime[k]))) {\n      let maxCt = 0;\n      for (const ck in ov.cutTime) if (ov.cutTime[ck] != null && isFinite(+ov.cutTime[ck])) maxCt = Math.max(maxCt, +ov.cutTime[ck] + 0.44);\n      visEnd = Math.max(visEnd, s + maxCt);\n    }\n    if (ov.__lineDur != null && isFinite(+ov.__lineDur)) visEnd = Math.max(visEnd, s + Math.min(120, Math.max(0.4, +ov.__lineDur)));\n    const D = visEnd - s;\n    const validSnap = arr => Array.isArray(arr) && arr.length && arr.every(c => c && typeof c.utext === 'string' && ln.text.includes(c.utext.trim()) && J.LAYOUTS[c.layout]);\n    const snapCuts = ov.lock && validSnap(ov.lockedCuts) ? ov.lockedCuts : (!ov.lock && validSnap(ov.keptCuts) ? ov.keptCuts : null);",
    },
];

export default {
  id: '010-vis-end-cut-time',
  description: 'Extend visEnd for explicit cutTime or line duration overrides',
  apply(src) {
    return applyReplaceList(src, EDITS, '010-vis-end-cut-time');
  },
};
