/* 轻量能量分段：把长音频切成“有声音的时间窗”，用于逐句识别。
 *
 * 输入是 16 kHz、单声道、s16le 的 PCM WAV（由 ffmpeg 生成）。
 * 不依赖 VAD 模型：按 20ms 帧计算 RMS，先用低阈值排除静音，再用
 * 滞后阈值把相邻有声音帧合并；最后按最大时长强制切开并丢弃过短片段。
 */
'use strict';

const fs = require('node:fs');

const SAMPLE_RATE = 16000;
const FRAME_MS = 20;
const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000;

function readWavPcm(file) {
  const b = fs.readFileSync(file);
  if (b.length < 12 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('不是 WAV 文件：' + file);
  }
  let pos = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      fmt = {
        format: b.readUInt16LE(body),
        channels: b.readUInt16LE(body + 2),
        sampleRate: b.readUInt32LE(body + 4),
        bits: b.readUInt16LE(body + 14)
      };
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, b.length - body);
      break;
    }
    pos = body + size + (size & 1);
  }
  if (!fmt || dataOffset < 0) throw new Error('WAV 缺少 fmt/data 块：' + file);
  if (fmt.format !== 1 || fmt.channels !== 1 || fmt.sampleRate !== SAMPLE_RATE || fmt.bits !== 16) {
    throw new Error(`WAV 必须为 mono/16k/s16le，实际 ${fmt.format}/${fmt.channels}/${fmt.sampleRate}/${fmt.bits}`);
  }
  const pcm = b.subarray(dataOffset, dataOffset + dataSize);
  return { pcm, duration: pcm.length / 2 / SAMPLE_RATE };
}

function frameRms(pcm) {
  const count = Math.floor(pcm.length / 2 / FRAME_SAMPLES);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    const base = i * FRAME_SAMPLES * 2;
    for (let j = 0; j < FRAME_SAMPLES; j++) {
      const v = pcm.readInt16LE(base + j * 2) / 32768;
      sum += v * v;
    }
    out[i] = Math.sqrt(sum / FRAME_SAMPLES);
  }
  return out;
}

/**
 * 返回 [{start,end}]，时间单位为秒。
 * 静音阈值采用自适应：取 RMS 中位数与 90 分位之间的低端，避免整首歌
 * 一直有伴奏时把前奏也当成歌声。
 */
function detectSpeechSegments(pcm, opts) {
  const o = Object.assign({
    minSpeech: 0.8,
    maxSpeech: 12,
    mergeGap: 0.34,
    pad: 0.16,
    minRms: 0.012
  }, opts || {});

  const rms = frameRms(pcm);
  if (!rms.length) return [];
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length * 0.5)] || 0;
  const p90 = sorted[Math.floor(sorted.length * 0.9)] || median;
  const threshold = Math.max(o.minRms, median + (p90 - median) * 0.12);
  const raw = [];
  let active = false;
  let startFrame = 0;
  let lastVoice = 0;

  for (let i = 0; i < rms.length; i++) {
    const voiced = rms[i] >= threshold;
    if (voiced) {
      if (!active) { active = true; startFrame = i; }
      lastVoice = i;
    } else if (active && (i - lastVoice) * FRAME_MS / 1000 >= o.mergeGap) {
      raw.push([startFrame, lastVoice]);
      active = false;
    }
  }
  if (active) raw.push([startFrame, lastVoice]);

  const out = [];
  for (const [a, b] of raw) {
    const start = Math.max(0, a * FRAME_MS / 1000 - o.pad);
    const end = Math.min(rms.length * FRAME_MS / 1000, (b + 1) * FRAME_MS / 1000 + o.pad);
    if (end - start < o.minSpeech) continue;
    if (end - start <= o.maxSpeech) { out.push({ start, end }); continue; }
    /* 超长片段强制按 maxSpeech 切开；相邻切点的静音会在识别后被过滤。 */
    for (let t = start; t < end; t += o.maxSpeech) {
      out.push({ start: t, end: Math.min(end, t + o.maxSpeech) });
    }
  }
  return out;
}

module.exports = { readWavPcm, detectSpeechSegments, SAMPLE_RATE };
