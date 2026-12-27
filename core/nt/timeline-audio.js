/* ============================================================================
 * core/nt/timeline-audio.js — 时间轴音频合成（纯运算部分可跑 Node；AudioBuffer 生成在浏览器）
 * ----------------------------------------------------------------------------
 * 职责：
 *   1) 按音频片段把源 AudioBuffer 拼成一条时间线主缓冲：片段裁切（sourceStart/时长）、
 *      放置位置（start）、增益（gain）、线性淡入淡出（fadeIn/fadeOut）。
 *   2) 输出 peaks 数组给时间轴波形绘制用（按时间线而非源）。
 *   3) 不修改传入的 AudioBuffer；返回新建的 AudioBuffer（sampleRate 与源一致）。
 * 说明：
 *   · 同一轨道内片段不重叠时输出逐样本 ∑ 片段（重叠则线性相加，不做限幅）。
 *   · 片段超出源音频长度时按实际可用样本截断（不循环、不推断）。
 *   · 为了保持不同片段间的采样连续性，全部运算在同一采样率（取第一个源的 sampleRate）进行。
 * ========================================================================== */
(function (global) {
  'use strict';
  var NT = global.NT;
  if (!NT) throw new Error('timeline-audio.js 需要先加载 core/nt/timeline-model.js');

  /** 计算每个片段的合成时间线（秒）：{clip, t0, t1, src0, src1}，t1 不超过 doc.duration 与源可用长度 */
  function planAudioEdits(doc, sources) {
    // sources: { audioId: { duration } } 或 Map；audioId 缺省为 'main'
    var out = [];
    NT.audioClipsOf(doc).forEach(function (c) {
      var id = c.audioId || 'main';
      var src = sources && (sources[id] || sources.get && sources.get(id)) || null;
      var srcDur = src && isFinite(src.duration) ? src.duration : null;
      var t0 = Math.max(0, c.start);
      var t1 = c.end;
      var s0 = Math.max(0, c.sourceStart || 0);
      var want = t1 - t0;
      if (srcDur != null) {
        if (s0 >= srcDur) return; // 片段完全超出源：无声
        t1 = Math.min(t1, t0 + (srcDur - s0));
      }
      var tr = NT.track ? NT.track(doc, c.trackId) : null;
      var gain = (c.muted || (tr && tr.muted)) ? 0 : (c.gain == null ? 1 : c.gain);
      if (t1 - t0 < 1e-4 || gain === 0) return;
      out.push({ clip: c, audioId: id, t0: t0, t1: t1, src0: s0, src1: s0 + (t1 - t0), dur: t1 - t0, gain: gain, fadeIn: Math.min(c.fadeIn || 0, t1 - t0), fadeOut: Math.min(c.fadeOut || 0, t1 - t0) });
    });
    return out;
  }

  /**
   * 纯运算：把各源（Float32Array 每声道数组 [{data:[Float32Array...], sampleRate, duration}]）
   * 合成为时间线音频。返回 { channels:[Float32Array...], sampleRate, length, mix: edits }。
   * sources: { audioId: { sampleRate, numberOfChannels, length, getChannel(i)->Float32Array } }
   * opts: { duration?, sampleRate? }
   */
  function mixTimeline(doc, sources, opts) {
    opts = opts || {};
    var edits = planAudioEdits(doc, sources);
    var srcDur = {};
    Object.keys(sources || {}).forEach(function (k) {
      var s = sources[k];
      srcDur[k] = { duration: s && s.length != null && s.sampleRate ? s.length / s.sampleRate : (s && s.duration) || 0 };
    });
    edits = planAudioEdits(doc, srcDur);
    var sr = opts.sampleRate || 0;
    if (!sr) { for (var k in sources) { if (sources[k] && sources[k].sampleRate) { sr = sources[k].sampleRate; break; } } }
    if (!sr) sr = 48000;
    var maxCh = 1;
    edits.forEach(function (e) { var s = sources[e.audioId]; if (s && s.numberOfChannels > maxCh) maxCh = s.numberOfChannels; });
    maxCh = Math.min(2, maxCh);
    var T = NT.num(opts.duration, NT.num(doc && doc.duration, 0));
    edits.forEach(function (e) { if (e.t1 > T) T = e.t1; });
    var length = Math.max(1, Math.ceil(T * sr));
    var channels = [];
    for (var c = 0; c < maxCh; c++) channels.push(new Float32Array(length));
    edits.forEach(function (e) {
      var s = sources[e.audioId]; if (!s || !s.getChannel) return;
      var srcSr = s.sampleRate || sr;
      var ratio = srcSr / sr;
      var i0 = Math.max(0, Math.floor(e.t0 * sr));
      var i1 = Math.min(length, Math.ceil(e.t1 * sr));
      var fadeInS = Math.max(0, e.fadeIn), fadeOutS = Math.max(0, e.fadeOut);
      var srcChannels = [];
      for (var ch = 0; ch < maxCh; ch++) srcChannels.push(s.getChannel(Math.min(ch, s.numberOfChannels - 1)));
      for (var i = i0; i < i1; i++) {
        var tt = i / sr;                    // 时间线秒
        var st = e.src0 + (tt - e.t0);      // 源内秒
        var sp = st * srcSr;
        var a = Math.floor(sp), b = Math.min(a + 1, s.length - 1);
        if (a < 0 || a >= s.length) continue;
        var frac = sp - a;
        var env = e.gain;
        var local = tt - e.t0;
        if (fadeInS > 0 && local < fadeInS) env *= local / fadeInS;
        var rem = e.t1 - tt;
        if (fadeOutS > 0 && rem < fadeOutS) env *= rem / fadeOutS;
        for (var c2 = 0; c2 < maxCh; c2++) {
          var d = srcChannels[c2];
          var v = d[a] * (1 - frac) + (b >= 0 ? d[b] * frac : 0);
          channels[c2][i] += v * env;
        }
      }
    });
    return { channels: channels, sampleRate: sr, length: length, mix: edits };
  }

  /** 浏览器：由混好的 channels 建 AudioBuffer（供预览播放/导出） */
  function toAudioBuffer(ctx, mixed) {
    var buf = ctx.createBuffer(mixed.channels.length, mixed.length, mixed.sampleRate);
    for (var c = 0; c < mixed.channels.length; c++) buf.copyToChannel(mixed.channels[c], c);
    return buf;
  }

  /** 浏览器：把 AudioBuffer 包装成 mixTimeline 需要的只读源视图 */
  function sourceFromAudioBuffer(buf) {
    return {
      sampleRate: buf.sampleRate, numberOfChannels: buf.numberOfChannels, length: buf.length, duration: buf.duration,
      getChannel: function (c) { return buf.getChannelData(c); }
    };
  }

  /** 为时间轴绘制波形：返回每条音频轨的 peaks（0..1，长度 n）与 beats（若源有） */
  function waveformPeaks(mixed, n) {
    n = Math.max(8, n | 0);
    var chans = mixed.channels || [];
    var len = mixed.length || 0;
    var out = new Array(n).fill(0);
    if (!chans.length || !len) return out;
    var step = Math.max(1, Math.floor(len / n));
    for (var i = 0; i < n; i++) {
      var a = i * step, b = Math.min(len, a + step);
      var mx = 0;
      for (var c = 0; c < chans.length; c++) {
        var d = chans[c];
        for (var k = a; k < b; k += Math.max(1, Math.floor(step / 24))) { var v = Math.abs(d[k]); if (v > mx) mx = v; }
      }
      out[i] = Math.min(1, mx);
    }
    return out;
  }

  /** Node 测试用：把 WAV 的 PCM 转成 channels，或直接生成正弦测试源 */
  NT.audio = {
    planAudioEdits: planAudioEdits, mixTimeline: mixTimeline, toAudioBuffer: toAudioBuffer,
    sourceFromAudioBuffer: sourceFromAudioBuffer, waveformPeaks: waveformPeaks
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = NT.audio;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
