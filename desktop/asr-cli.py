"""JIZURA 本地语音识别 CLI（Whisper / SenseVoice via sherpa-onnx + Demucs 人声分离）。

两种模式：
1) 单次模式（兼容旧调用）：
     jizura-asr.exe --engine whisper  --audio vocals.wav --language zh --model-dir <whisper dir> --out out.json
     jizura-asr.exe --engine separate --audio song.wav  --language zh --model-dir <whisper dir> --separate-model <demucs.onnx> --out out.json
     jizura-asr.exe --engine sensevoice --audio seg.wav --language yue --model-dir <sensevoice dir> --out out.json

2) 常驻 worker（桌面主进程用）：
     jizura-asr.exe --serve
   stdin 每行一个 JSON 请求，stdout 每行一个 JSON 事件（协议独占 fd1，C 层日志走 stderr）。

   请求：
     {"id":"1","type":"load","engine":"whisper|sensevoice","modelDir":"...","language":"zh",
      "threads":4,"vad":"...","separateModel":"..."}             # 预加载，只加载一次
     {"id":"2","type":"transcribe","audio":"...","engine":"whisper|sensevoice|separate",
      "modelDir":"...","language":"zh","threads":4,"separateModel":"...","vad":"...",
      "separatedOut":"..."}                                      # 识别一次
     {"id":"3","type":"cancel"}                                   # 协作式取消当前识别
     {"id":"4","type":"ping"} / {"type":"shutdown"}
     EOF 或 shutdown → 干净退出

   事件（每行 JSON）：
     {"type":"ready","pid":...}
     {"type":"loaded","id":"...","engine":"...","loadMs":123.4}
     {"type":"progress","id":"...","stage":"decode|separate|vad|asr|finalize|done","percent":42,"detail":"..."}
     {"type":"result","id":"...","ok":true,"language":"zh","model":"...","duration":5.1,
      "segments":[{"start":..,"end":..,"text":"..","words":[{start,end,text}]?}],
      "srt":"...","vtt":"...","lrc":"...","log":[...],"engine":"whisper|demucs+whisper|sensevoice",
      "separated":true|false,"timings":{"loadMs":..,"decodeMs":..,"vadMs":..,"asrMs":..}}
     {"type":"error","id":"...","ok":false,"error":"...","cancelled":true|false}

完全离线；音频只在本进程内读取，不发起任何网络请求。
"""
import argparse
import io
import json
import os
import sys
import time
import wave

import numpy as np
import sherpa_onnx

LANG_MAP = {"zh": "zh", "yue": "zh", "en": "en", "ja": "ja", "auto": ""}
SAMPLE_RATE = 16000

_CC = None


def to_simplified(text):
    """Whisper 对中文常输出繁体；统一转简体（opencc 纯 Python，缺失时原样返回）。"""
    global _CC
    if not text:
        return text
    try:
        if _CC is None:
            from opencc import OpenCC
            _CC = OpenCC("t2s")
        return _CC.convert(text)
    except Exception:
        return text


def _emit(stage, frac, msg, req_id=None, sink=None):
    """进度：单次模式走 stderr（每行 JSON）；worker 模式走协议 stdout。"""
    if sink is not None:
        ev = {"type": "progress", "id": req_id, "stage": stage,
              "percent": int(round(max(0.0, min(1.0, float(frac))) * 100)),
              "frac": round(float(frac), 4), "detail": msg, "msg": msg}
        sink(ev)
        return
    try:
        sys.stderr.write(json.dumps({"progress": stage, "frac": round(float(frac), 4), "msg": msg}, ensure_ascii=True) + "\n")
        sys.stderr.flush()
    except Exception:
        pass


def _log(msg, sink=None):
    """worker 模式把日志作为 log 事件带给主进程；stdout 绝不被随机打印污染。"""
    if sink is not None:
        try:
            sink({"type": "log", "msg": str(msg)})
        except Exception:
            pass


class Cancelled(Exception):
    pass


class CancelFlag:
    """跨线程取消标志：worker 读线程收到 cancel 请求时置位，识别主循环在安全点检查。"""

    def __init__(self):
        self._flag = False
        try:
            import threading
            self._ev = threading.Event()
        except Exception:
            self._ev = None

    def set(self):
        self._flag = True
        if self._ev is not None:
            self._ev.set()

    def is_set(self):
        return self._flag or (self._ev is not None and self._ev.is_set())

    def clear(self):
        self._flag = False
        if self._ev is not None:
            self._ev.clear()

    def check(self):
        if self.is_set():
            raise Cancelled("已取消")


def read_wav(path):
    with wave.open(path, "rb") as f:
        if f.getnchannels() != 1 or f.getframerate() != 16000 or f.getsampwidth() != 2:
            raise ValueError("需要 16 kHz / mono / 16-bit WAV")
        data = f.readframes(f.getnframes())
    return np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0


def read_wav_stereo(path):
    """读 44.1 kHz 立体声（或单声道）float32（Demucs 输入）。"""
    with wave.open(path, "rb") as f:
        ch, sr, sw = f.getnchannels(), f.getframerate(), f.getsampwidth()
        if sr != 44100 or sw != 2:
            raise ValueError("需要 44.1 kHz / 16-bit WAV")
        data = f.readframes(f.getnframes())
    a = np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0
    if ch == 1:
        a = np.stack([a, a], axis=0)
    else:
        a = a.reshape(-1, ch).T[:2]
    return a  # (2, N)


def write_wav_mono16(path, samples):
    """把 16 kHz float32 单声道写成 16-bit WAV（可选缓存人声分离产物）。"""
    pcm = np.clip(samples * 32767.0, -32768.0, 32767.0).astype(np.int16)
    with wave.open(path, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SAMPLE_RATE)
        f.writeframes(pcm.tobytes())


def fmt_srt(t):
    ms = max(0, round(t * 1000))
    return f"{ms//3600000:02d}:{ms//60000%60:02d}:{ms//1000%60:02d},{ms%1000:03d}"


def fmt_vtt(t):
    ms = max(0, round(t * 1000))
    return f"{ms//3600000:02d}:{ms//60000%60:02d}:{ms//1000%60:02d}.{ms%1000:03d}"


def fmt_lrc(t):
    ms = max(0, round(t * 1000))
    return f"[{ms//60000:02d}:{ms//1000%60:02d}.{ms%1000//10:02d}]"


def build_payload(segments, duration, model, lang, log=None, engine=None, separated=None, timings=None):
    out = {
        "ok": True,
        "language": lang,
        "model": model,
        "duration": round(duration, 3),
        "segments": segments,
        "srt": "\n".join(
            f"{i+1}\n{fmt_srt(s['start'])} --> {fmt_srt(s['end'])}\n{s['text']}"
            for i, s in enumerate(segments)
        ) + ("\n" if segments else ""),
        "vtt": "WEBVTT\n\n" + "\n\n".join(
            f"{fmt_vtt(s['start'])} --> {fmt_vtt(s['end'])}\n{s['text']}"
            for s in segments
        ) + ("\n" if segments else ""),
        "lrc": "\n".join(fmt_lrc(s["start"]) + s["text"] for s in segments) + ("\n" if segments else ""),
    }
    if engine:
        out["engine"] = engine
    if log:
        out["log"] = log
    if separated is not None:
        out["separated"] = separated
    if timings:
        out["timings"] = timings
    return out


# ---------------------------------------------------------------------------
# Demucs 人声分离（htdemucs.onnx，固定 343980 样本块，stems: drums/bass/other/vocals）
# ---------------------------------------------------------------------------
DEMUCS_SR = 44100
DEMUCS_CHUNK = 343980          # 7.8 s，模型导出时固定
DEMUCS_OVERLAP = 44100         # 1 s 交叉淡化
VOCAL_STEM = 3


def separate_vocals(stereo, sess, progress=None, cancel=None):
    hop = DEMUCS_CHUNK - DEMUCS_OVERLAP
    total = stereo.shape[1]
    if total <= DEMUCS_CHUNK:
        if cancel is not None:
            cancel.check()
        pad = np.zeros((2, DEMUCS_CHUNK - total), dtype=np.float32)
        x = np.concatenate([stereo, pad], axis=1)[None]
        y = sess.run(None, {"input": x})[0][0]
        return y[VOCAL_STEM][:, :total].copy()
    out = np.zeros((2, total), dtype=np.float32)
    weight = np.zeros(total, dtype=np.float32)
    fade = np.linspace(0.0, 1.0, DEMUCS_OVERLAP, dtype=np.float32)
    pos = 0
    n_chunks = int(np.ceil(max(1, total - DEMUCS_OVERLAP) / hop)) + 1
    ci = 0
    while pos < total:
        if cancel is not None:
            cancel.check()
        seg = stereo[:, pos:pos + DEMUCS_CHUNK]
        if seg.shape[1] < DEMUCS_CHUNK:
            seg = np.concatenate([seg, np.zeros((2, DEMUCS_CHUNK - seg.shape[1]), dtype=np.float32)], axis=1)
        y = sess.run(None, {"input": seg[None]})[0][0][VOCAL_STEM]
        w = np.ones(DEMUCS_CHUNK, dtype=np.float32)
        if pos > 0:
            w[:DEMUCS_OVERLAP] = fade
        if pos + DEMUCS_CHUNK < total:
            w[-DEMUCS_OVERLAP:] = fade[::-1]
        end = min(total, pos + DEMUCS_CHUNK)
        out[:, pos:end] += y[:, :end - pos] * w[:end - pos]
        weight[pos:end] += w[:end - pos]
        ci += 1
        if progress:
            progress(min(1.0, ci / n_chunks))
        if pos + DEMUCS_CHUNK >= total:
            break
        pos += hop
    out /= np.maximum(weight, 1e-6)[None]
    return out


# ---------------------------------------------------------------------------
# Silero VAD 切句：返回真实语音窗 [(start, end)] 秒（不丢分页缓冲、支持取消）
# ---------------------------------------------------------------------------
def _vad_config(model_path, threshold=0.5, min_silence=0.4, min_speech=0.3, max_speech=12.0):
    cfg = sherpa_onnx.VadModelConfig()
    cfg.silero_vad.model = model_path
    cfg.silero_vad.threshold = threshold
    cfg.silero_vad.min_silence_duration = min_silence
    cfg.silero_vad.min_speech_duration = min_speech
    cfg.silero_vad.max_speech_duration = max_speech
    cfg.sample_rate = SAMPLE_RATE
    cfg.num_threads = 1
    return cfg


def _collect_vad(vad, out):
    while not vad.empty():
        seg = vad.front
        start = seg.start / float(SAMPLE_RATE)
        dur = len(seg.samples) / float(SAMPLE_RATE)
        out.append((start, start + dur))
        vad.pop()


def _detect_vad_page(samples, cfg, cancel=None, progress=None, lead_seconds=0.5):
    """在一页样本上跑 Silero VAD，返回相对该页开头的 [(start, end)] 秒。"""
    vad = sherpa_onnx.VoiceActivityDetector(cfg, buffer_size_in_seconds=120)
    window = int(cfg.silero_vad.window_size) or 512
    x = np.asarray(samples, dtype=np.float32)
    n = len(x)
    if n == 0:
        return []
    lead = np.zeros(int(round(lead_seconds * SAMPLE_RATE)), dtype=np.float32)
    tail = np.zeros(int(0.3 * SAMPLE_RATE), dtype=np.float32)
    y = np.concatenate([lead, x, tail])
    # 对齐到 window 整数倍，避免逐次丢尾。
    rem = len(y) % window
    if rem:
        y = np.concatenate([y, np.zeros(window - rem, dtype=np.float32)])
    out = []
    i = 0
    m = len(y)
    while i + window <= m:
        if cancel is not None and (i // window) % 500 == 0:
            cancel.check()
        vad.accept_waveform(y[i:i + window].tolist())
        _collect_vad(vad, out)
        i += window
        if progress and (i % (window * 200) == 0):
            progress(min(1.0, i / max(1, m)))
    vad.flush()
    _collect_vad(vad, out)
    dur = n / float(SAMPLE_RATE)
    res = []
    for a, b in out:
        a = max(0.0, a - lead_seconds)
        b = min(dur, b - lead_seconds)
        if b - a > 0.02:
            res.append((a, b))
    return res


def vad_segments(samples, model_path, progress=None, cancel=None, threshold=0.5,
                 min_silence=0.4, min_speech=0.3, max_speech=12.0):
    """整段样本 → 真实语音窗 [(start, end)] 秒。超长音频按 100 s 分页并保留上下文。"""
    cfg = _vad_config(model_path, threshold, min_silence, min_speech, max_speech)
    x = np.asarray(samples, dtype=np.float32)
    n = len(x)
    if n == 0:
        return []
    page = int(100 * SAMPLE_RATE)
    if n <= page:
        return [(round(a, 3), round(b, 3)) for a, b in _detect_vad_page(x, cfg, cancel=cancel, progress=progress)]
    out = []
    pos = 0
    # 页间 2 s 重叠，避免把跨页的句子切断；边界附近的重复段由外部 merge 合并。
    overlap = 2 * SAMPLE_RATE
    while pos < n:
        end = min(n, pos + page)
        part = x[pos:end]
        for a, b in _detect_vad_page(part, cfg, cancel=cancel):
            ga, gb = (pos / float(SAMPLE_RATE)) + a, (pos / float(SAMPLE_RATE)) + b
            ga = max(0.0, ga)
            gb = min(n / float(SAMPLE_RATE), gb)
            if gb - ga > 0.02:
                out.append((ga, gb))
        if progress:
            progress(min(1.0, end / float(n)))
        if end >= n:
            break
        pos = end - overlap
    # 去重/合并重叠部分。
    out.sort()
    merged = []
    for a, b in out:
        if merged and a <= merged[-1][1] + 0.05:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    return [(round(a, 3), round(b, 3)) for a, b in merged]


def energy_segments(samples, cancel=None):
    """Silero 不可用时的兜底：20 ms 帧 RMS + 自适应阈值 + 静音合并。

    返回 [(start, end)] 秒。与 desktop/asr-segment.js 的算法一致但独立实现，
    便于在没有 JS 侧预处理时也能给出可信语音窗边界。
    """
    frame = 320  # 20 ms @ 16k
    x = np.asarray(samples, dtype=np.float32)
    n_frames = len(x) // frame
    if n_frames <= 0:
        return []
    frames = x[:n_frames * frame].reshape(n_frames, frame)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    med = float(np.percentile(rms, 50))
    p90 = float(np.percentile(rms, 90))
    threshold = max(0.012, med + (p90 - med) * 0.12)
    active = rms >= threshold
    raw = []
    start = None
    low_run = 0
    for i, on in enumerate(active):
        if on:
            if start is None:
                start = i
            low_run = 0
        elif start is not None:
            low_run += 1
            if low_run >= 17:  # 0.34 s
                raw.append((start, i - low_run))
                start = None
                low_run = 0
    if start is not None:
        raw.append((start, n_frames - 1))
    dur = len(x) / float(SAMPLE_RATE)
    out = []
    for a, b in raw:
        s = max(0.0, a * 0.02 - 0.16)
        e = min(dur, (b + 1) * 0.02 + 0.16)
        if e - s >= 0.3:
            out.append((round(s, 3), round(e, 3)))
    return out


# ---------------------------------------------------------------------------
# 长窗低能量点再切 / 短窗合并（纯函数，便于单元测试）
# ---------------------------------------------------------------------------
def frame_energy_db(samples, frame_ms=20):
    """返回每帧 RMS 的 dBFS（float 数组）及帧长（秒）。"""
    frame = int(SAMPLE_RATE * frame_ms / 1000)
    x = np.asarray(samples, dtype=np.float32)
    n = len(x) // frame
    if n <= 0:
        return np.zeros(0, dtype=np.float32), frame_ms / 1000.0
    fr = x[:n * frame].reshape(n, frame)
    rms = np.sqrt(np.mean(fr * fr, axis=1) + 1e-12)
    return 20.0 * np.log10(np.maximum(rms, 1e-6)), frame_ms / 1000.0


def cut_long_windows(windows, samples, max_win=12.0, min_len=0.6, search_ratio=0.35):
    """把超过 max_win 的语音窗在窗内最低能量点（停顿）处切开。

    只在 [start + max_win*(1-search_ratio), start + max_win] 内找最低能量帧；
    找不到明显低谷就按 max_win 硬切。不做字数比例分配。
    """
    db, step = frame_energy_db(samples)
    dur = len(samples) / float(SAMPLE_RATE)
    out = []
    for a, b in windows:
        a = max(0.0, float(a))
        b = min(dur, float(b))
        while b - a > max_win + 1e-6:
            lo_t = a + max_win * (1.0 - search_ratio)
            hi_t = min(b, a + max_win)
            i0 = max(0, int(lo_t / step))
            i1 = min(len(db), int(hi_t / step))
            cut_t = hi_t
            if i1 > i0:
                seg = db[i0:i1]
                k = int(np.argmin(seg))
                ref_i0 = max(0, int(a / step))
                ref_i1 = max(ref_i0 + 1, min(len(db), int(b / step)))
                ref = float(np.percentile(db[ref_i0:ref_i1], 55)) if ref_i1 > ref_i0 else 0.0
                if float(seg[k]) <= ref + 1.0:
                    cut_t = (i0 + k) * step + step * 0.5
            cut_t = max(a + min_len, min(cut_t, b - 0.05))
            if cut_t >= b - 0.05:
                cut_t = min(b, a + max_win)
            out.append((round(a, 3), round(cut_t, 3)))
            a = cut_t
        if b - a > 0.02:
            out.append((round(a, 3), round(b, 3)))
    return out


def merge_short_windows(windows, min_len=1.0, max_gap=0.8, max_merged=12.0):
    """合并过短且距离近的相邻语音窗（保留上下文余量）。"""
    if not windows:
        return []
    ws = sorted((float(a), float(b)) for a, b in windows)
    out = []
    cur_a, cur_b = ws[0]
    for a, b in ws[1:]:
        cur_dur = cur_b - cur_a
        next_dur = b - a
        gap = a - cur_b
        short = (cur_dur < min_len) or (next_dur < min_len)
        if short and gap <= max_gap and (b - cur_a) <= max_merged:
            cur_b = max(cur_b, b)
        else:
            out.append((round(cur_a, 3), round(cur_b, 3)))
            cur_a, cur_b = a, b
    out.append((round(cur_a, 3), round(cur_b, 3)))
    return out


def plan_windows(samples, vad_model="", max_win=12.0, min_silence=0.4, cancel=None,
                 energy_fallback=True, progress=None):
    """得到用于逐窗识别的真实语音窗：VAD > 能量分段 > 整段兜底。

    返回 (windows, source)：source 为 "silero" / "energy" / "whole" / "empty"。
    """
    raw = []
    source = "whole"
    dur = len(samples) / float(SAMPLE_RATE)
    if dur <= 0:
        return [], "empty"
    if vad_model and os.path.exists(vad_model):
        try:
            raw = vad_segments(samples, vad_model, progress=progress, cancel=cancel,
                               max_speech=max_win, min_silence=min_silence)
            source = "silero"
        except Cancelled:
            raise
        except Exception:
            raw = []
    if not raw and energy_fallback:
        raw = energy_segments(samples, cancel=cancel)
        source = "energy"
    if not raw:
        return [(0.0, round(dur, 3))], "whole"
    if source == "silero":
        # 给每窗加 0.1 s 上下文余量（不越过文件边界），再合并短窗、低能量点切长窗。
        padded = [(max(0.0, a - 0.1), min(dur, b + 0.1)) for a, b in raw]
        merged = merge_short_windows(padded, min_len=1.0, max_gap=0.7, max_merged=max_win)
        return cut_long_windows(merged, samples, max_win=max_win, min_len=0.6), "silero"
    return cut_long_windows(raw, samples, max_win=max_win, min_len=0.6), source


# ---------------------------------------------------------------------------
# 词级时间：从 sherpa_onnx 结果取模型自带 token timestamps，聚合成 words
# ---------------------------------------------------------------------------
def _result_tokens(res):
    """sherpa 的 token 是原始 UTF-8 字节；某些导出会截断多字节字符，读取失败一律当无词时间。"""
    try:
        toks = getattr(res, "tokens", None) or []
        return [str(t) for t in toks]
    except Exception:
        return []


def _result_timestamps(res):
    try:
        ts = getattr(res, "timestamps", None)
    except Exception:
        return []
    if ts is None:
        return []
    try:
        return [float(t) for t in ts]
    except Exception:
        return []


def _result_text(res):
    try:
        return str(getattr(res, "text", "") or "").strip()
    except Exception:
        return ""


def _safe_words(res, duration, offset, model_end=None):
    """仅在模型确实给出与 tokens 等长的 timestamps 时聚合 words；任何读取异常都静默放弃。"""
    try:
        ts = _result_timestamps(res)
        if not ts:
            return None
        toks = _result_tokens(res)
        if not toks or len(toks) != len(ts):
            return None
        words = group_tokens_to_words(toks, ts, duration, offset=offset, model_end=model_end)
        return words or None
    except Exception:
        return None


_CJK_RANGES = (
    (0x3040, 0x30FF),   # 日文假名
    (0x3400, 0x4DBF),
    (0x4E00, 0x9FFF),   # 汉字
    (0xAC00, 0xD7AF),   # 韩文
    (0xF900, 0xFAFF),
)


def _is_cjk(ch):
    if not ch:
        return False
    o = ord(ch[0])
    return any(a <= o <= b for a, b in _CJK_RANGES)


def group_tokens_to_words(tokens, timestamps, duration, offset=0.0, model_end=None):
    """把 token 级时间聚合成词级 [{start,end,text}]（秒，绝对时间）。

    规则：
    - 中文/日文/韩文：CJK 逐字成词，连续数字/拉丁合并，标点归到前一词。
    - 英文等带空格 token（' word'）：以词首空格为边界；BPE 子词片段与标点并入当前词。
    - 结束时间 = 下一个 token 的起点；最后一个 token 用 model_end/duration 封顶。
    - token 与 timestamp 数量不匹配、为空或全空 → 返回 []（不伪造词级时间）。
    """
    if not tokens or not timestamps or len(tokens) != len(timestamps):
        return []
    end_cap = float(model_end if model_end is not None else duration)
    words = []
    cur = None
    for i, (tok, ts) in enumerate(zip(tokens, timestamps)):
        nxt = timestamps[i + 1] if i + 1 < len(timestamps) else None
        start = offset + float(ts)
        end = offset + float(nxt) if nxt is not None else offset + end_cap
        if end < start:
            end = start
        raw = tok
        if not raw or raw.isspace():
            if cur is not None:
                cur["_open"] = True
            continue
        piece = raw.strip()
        if not piece:
            continue
        lead_space = raw[:1].isspace()
        punct_only = all((not c.isalnum()) and (not _is_cjk(c)) for c in piece)
        new_word = cur is None
        if cur is not None:
            prev = cur["text"]
            prev_last = prev[-1] if prev else ""
            # 跳过句尾标点看前一个实义字符，避免 "到，我" 被并成一个词。
            core = prev
            while core and (not core[-1].isalnum()) and (not _is_cjk(core[-1])):
                core = core[:-1]
            prev_core_last = core[-1] if core else prev_last
            if cur.get("_open"):
                new_word = True
            elif punct_only:
                new_word = False
            elif lead_space:
                new_word = True
            elif _is_cjk(piece[0]) and _is_cjk(prev_core_last):
                new_word = True
            elif _is_cjk(piece[0]) and not _is_cjk(prev_core_last):
                new_word = False      # "9点" 合并
            elif not _is_cjk(piece[0]) and _is_cjk(prev_core_last):
                new_word = False      # 中文后接数字/拉丁并入当前词，避免碎片
            else:
                new_word = False      # 拉丁 BPE 子词合并
        if new_word:
            if cur is not None:
                words.append({"start": round(cur["start"], 3), "end": round(cur["end"], 3), "text": cur["text"]})
            cur = {"start": start, "end": end, "text": piece, "_open": False}
        else:
            sep = " " if (lead_space and not punct_only) else ""
            cur["text"] += sep + piece
            cur["end"] = end
            if not punct_only:
                cur["_open"] = False
    if cur is not None:
        words.append({"start": round(cur["start"], 3), "end": round(cur["end"], 3), "text": cur["text"]})
    cleaned = []
    for w in words:
        t = w["text"].strip()
        if not t:
            continue
        if w["end"] < w["start"]:
            w["end"] = w["start"]
        cleaned.append({"start": max(0.0, round(w["start"], 3)), "end": round(w["end"], 3), "text": t})
    return cleaned


# ---------------------------------------------------------------------------
# 模型缓存（常驻 worker 只加载一次）
# ---------------------------------------------------------------------------
class ModelCache:
    """按 (kind, model_dir, threads) 缓存已加载的模型对象。"""

    def __init__(self):
        self._items = {}
        self.load_count = 0

    def key(self, kind, model_dir, threads, extra=""):
        return (kind, os.path.normcase(os.path.abspath(model_dir)), int(threads), extra)

    def get(self, kind, model_dir, threads, extra=""):
        return self._items.get(self.key(kind, model_dir, threads, extra))

    def put(self, kind, model_dir, threads, extra, obj):
        self._items[self.key(kind, model_dir, threads, extra)] = obj
        self.load_count += 1

    def clear(self):
        self._items.clear()


def _resolve_whisper(model_dir):
    enc = os.path.join(model_dir, "large-v3-encoder.int8.onnx")
    dec = os.path.join(model_dir, "large-v3-decoder.int8.onnx")
    tokens = os.path.join(model_dir, "large-v3-tokens.txt")
    for p in (enc, dec, tokens):
        if not os.path.exists(p):
            raise FileNotFoundError("Whisper 模型不完整：" + model_dir)
    return enc, dec, tokens


def load_whisper_recognizer(model_dir, threads, language):
    enc, dec, tokens = _resolve_whisper(model_dir)
    # 这些 int8 导出没有 cross-attention 输出；开启 token timestamps 只会刷警告且 timestamps 为空。
    return sherpa_onnx.OfflineRecognizer.from_whisper(
        encoder=enc, decoder=dec, tokens=tokens,
        num_threads=max(1, min(16, int(threads))),
        decoding_method="greedy_search", provider="cpu",
        language=LANG_MAP.get(language, ""),
    )


def load_sensevoice_recognizer(model_dir, threads):
    model = os.path.join(model_dir, "model.int8.onnx")
    tokens = os.path.join(model_dir, "tokens.txt")
    if not os.path.exists(model) or not os.path.exists(tokens):
        raise FileNotFoundError("SenseVoice 模型不完整：" + model_dir)
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=model, tokens=tokens, use_itn=True,
        num_threads=max(1, min(16, int(threads))), debug=False,
    )


def load_demucs(model_path, cache=None):
    if cache is not None:
        hit = cache.get("demucs", os.path.dirname(model_path), 0, os.path.basename(model_path))
        if hit is not None:
            return hit
    import onnxruntime as ort
    sess = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    if cache is not None:
        cache.put("demucs", os.path.dirname(model_path), 0, os.path.basename(model_path), sess)
    return sess


# ---------------------------------------------------------------------------
# Whisper
# ---------------------------------------------------------------------------
def transcribe_whisper(args, samples, cancel=None, req_id=None, sink=None, cache=None):
    # Whisper 的 language 在构造时固化到 recognizer，缓存键必须带语言。
    rec = cache.get("whisper", args.model_dir, args.threads, args.language) if cache is not None else None
    if rec is None:
        rec = load_whisper_recognizer(args.model_dir, args.threads, args.language)
        if cache is not None:
            cache.put("whisper", args.model_dir, args.threads, args.language, rec)
    if cancel is not None:
        cancel.check()
    duration = len(samples) / float(SAMPLE_RATE)
    ranges = None
    if args.vad and os.path.exists(args.vad):
        if req_id:
            _emit("vad", 0.15, "检测人声片段", req_id=req_id, sink=sink)
        try:
            ranges = vad_segments(
                samples, args.vad,
                progress=(lambda f: _emit("vad", 0.15 + 0.1 * f, "检测人声片段", req_id=req_id, sink=sink) if req_id else None),
                cancel=cancel, max_speech=30.0)
        except Cancelled:
            raise
        except Exception:
            ranges = None
    if not ranges:
        ranges = [(0.0, duration)]
    segments = []
    for i, (start, end) in enumerate(ranges):
        if cancel is not None:
            cancel.check()
        a = int(start * SAMPLE_RATE)
        b = min(len(samples), int(end * SAMPLE_RATE))
        try:
            stream = rec.create_stream()
            stream.accept_waveform(SAMPLE_RATE, samples[a:b])
            rec.decode_stream(stream)
            res = stream.result
            text = _result_text(res)
        except Cancelled:
            raise
        except Exception as e:
            # 个别 VAD 窗口在 sherpa 解码时异常（例如截断的窗口或非 UTF-8 token）：
            # 回退为整段音频再试一次；整段也失败才跳过，绝不让 worker 挂起或崩溃。
            _log(f"Whisper 窗口 {start:.2f}-{end:.2f}s 解码异常：{e}", sink=sink)
            if len(ranges) > 1 and not (start == 0.0 and abs(end - duration) < 0.01):
                segments = []
                try:
                    stream = rec.create_stream()
                    stream.accept_waveform(SAMPLE_RATE, samples)
                    rec.decode_stream(stream)
                    res = stream.result
                    text = _result_text(res)
                    if text:
                        if args.language in ("zh", "yue", "auto"):
                            text = to_simplified(text)
                        seg = {"start": 0.0, "end": round(duration, 3), "text": text}
                        words = _safe_words(res, duration, 0.0)
                        if words:
                            seg["words"] = words
                        segments.append(seg)
                    if req_id:
                        _emit("asr", 0.95, "识别 1/1（回退整段）", req_id=req_id, sink=sink)
                    break
                except Exception as e2:
                    _log(f"Whisper 整段回退也失败：{e2}", sink=sink)
                    continue
            continue
        if text:
            if args.language in ("zh", "yue", "auto"):
                text = to_simplified(text)
            seg = {"start": round(start, 3), "end": round(b / float(SAMPLE_RATE), 3), "text": text}
            words = _safe_words(res, b / float(SAMPLE_RATE) - start, start)
            if words:
                seg["words"] = words
            segments.append(seg)
        if req_id:
            _emit("asr", 0.25 + 0.65 * (i + 1) / max(1, len(ranges)),
                  f"识别 {i + 1}/{len(ranges)}", req_id=req_id, sink=sink)
    return segments, duration


# ---------------------------------------------------------------------------
# SenseVoice：真实语音窗逐窗识别，时间用窗口边界 + 模型自带 token 时间
# ---------------------------------------------------------------------------
def transcribe_sensevoice(args, samples, cancel=None, req_id=None, sink=None, cache=None):
    rec = cache.get("sensevoice", args.model_dir, args.threads) if cache is not None else None
    if rec is None:
        rec = load_sensevoice_recognizer(args.model_dir, args.threads)
        if cache is not None:
            cache.put("sensevoice", args.model_dir, args.threads, "", rec)
    if cancel is not None:
        cancel.check()
    duration = len(samples) / float(SAMPLE_RATE)
    if req_id:
        _emit("vad", 0.08, "检测人声窗", req_id=req_id, sink=sink)
    windows, source = plan_windows(
        samples, vad_model=(args.vad if args.vad and os.path.exists(args.vad) else ""),
        max_win=12.0, min_silence=0.4, cancel=cancel, energy_fallback=True,
        progress=(lambda f: _emit("vad", 0.08 + 0.12 * f, "检测人声窗", req_id=req_id, sink=sink) if req_id else None),
    )
    if req_id:
        _log(f"SenseVoice: {source} 得到 {len(windows)} 个语音窗", sink=sink)
    if not windows:
        raise RuntimeError("识别结果为空")
    segments = []
    total = len(windows)
    for i, (a, b) in enumerate(windows):
        if cancel is not None:
            cancel.check()
        ia = max(0, int(round(a * SAMPLE_RATE)))
        ib = min(len(samples), int(round(b * SAMPLE_RATE)))
        win = samples[ia:ib]
        if len(win) < 320:
            continue
        stream = rec.create_stream()
        try:
            stream.accept_waveform(SAMPLE_RATE, win)
            rec.decode_stream(stream)
            res = stream.result
            text = _result_text(res)
        except Cancelled:
            raise
        except Exception as e:
            # 单个窗解码失败（如 sherpa token 字节截断）不拖垮整个任务，记录并跳过该窗。
            _log(f"SenseVoice 窗口 {a:.2f}-{b:.2f}s 解码异常：{e}", sink=sink)
            if req_id:
                _emit("asr", 0.2 + 0.72 * (i + 1) / max(1, total),
                      f"分段识别 {i + 1}/{total}（跳过异常窗）", req_id=req_id, sink=sink)
            continue
        if text:
            seg = {"start": round(a, 3), "end": round(b, 3), "text": text}
            words = _safe_words(res, b - a, a, model_end=(b - a))
            if words:
                for w in words:
                    w["start"] = max(seg["start"], min(seg["end"], w["start"]))
                    w["end"] = max(w["start"], min(seg["end"], w["end"]))
                seg["words"] = words
            segments.append(seg)
        if req_id:
            _emit("asr", 0.2 + 0.72 * (i + 1) / max(1, total),
                  f"分段识别 {i + 1}/{total}" + (f" · {a:.2f}–{b:.2f}s" if text else ""),
                  req_id=req_id, sink=sink)
    return segments, duration, source, len(windows)


def resample_linear(x, sr_from, sr_to):
    if sr_from == sr_to:
        return x.astype(np.float32)
    n_out = int(round(len(x) * sr_to / sr_from))
    if n_out <= 0:
        return np.zeros(0, dtype=np.float32)
    pos = np.linspace(0, len(x) - 1, n_out, dtype=np.float32)
    i0 = np.floor(pos).astype(np.int64)
    i1 = np.minimum(i0 + 1, len(x) - 1)
    frac = pos - i0
    return (x[i0] * (1 - frac) + x[i1] * frac).astype(np.float32)


# ---------------------------------------------------------------------------
# 统一请求执行（单次 CLI 与 --serve 共用）
# ---------------------------------------------------------------------------
def run_request(req, cache=None, cancel=None, req_id=None, sink=None):
    """执行一次识别请求，返回结果 dict。

    req 字段：engine、audio、language、threads、separate_model、vad、model_dir、separated_out。
    """
    engine = req.get("engine") or "sensevoice"
    audio = req["audio"]
    language = req.get("language") or "auto"
    threads = max(1, min(16, int(req.get("threads") or 4)))
    model_dir = req["model_dir"]
    vad_model = req.get("vad") or ""
    separate_model = req.get("separate_model") or ""
    cancel = cancel or CancelFlag()
    timings = {}

    def prog(stage, frac, detail):
        if req_id:
            _emit(stage, frac, detail, req_id=req_id, sink=sink)

    t0 = time.time()
    separated = False
    if engine == "separate":
        if not separate_model:
            raise ValueError("separate 引擎需要 --separate-model")
        stereo = read_wav_stereo(audio)
        prog("separate", 0.02, "加载人声分离模型")
        sess = load_demucs(separate_model, cache=cache)
        timings["loadMs"] = round((time.time() - t0) * 1000, 1)
        prog("separate", 0.05, "人声分离")
        t_sep = time.time()
        vocals = separate_vocals(stereo, sess,
                                 progress=lambda f: prog("separate", 0.05 + 0.55 * f, "人声分离"),
                                 cancel=cancel)
        mono44 = vocals.mean(axis=0)
        samples = resample_linear(mono44, DEMUCS_SR, SAMPLE_RATE)
        out_wav = req.get("separated_out")
        if out_wav:
            write_wav_mono16(out_wav, samples)
        timings["separateMs"] = round((time.time() - t_sep) * 1000, 1)
        separated = True
    else:
        samples = read_wav(audio)

    duration = len(samples) / float(SAMPLE_RATE)
    t1 = time.time()
    if engine == "sensevoice":
        prog("asr", 0.2, "加载 SenseVoice 模型")
        segments, duration, source, nwin = transcribe_sensevoice(
            argparse.Namespace(model_dir=model_dir, language=language, threads=threads,
                               vad=vad_model, audio=audio),
            samples, cancel=cancel, req_id=req_id, sink=sink, cache=cache)
        timings["asrMs"] = round((time.time() - t1) * 1000, 1)
        timings["vadSource"] = source
        timings["windows"] = nwin
        if not segments:
            raise RuntimeError("识别结果为空")
        payload = build_payload(segments, duration, "sensevoice-int8", language,
                                log=[f"SenseVoice: {source} windows={nwin}"], engine="sensevoice",
                                separated=False, timings=timings)
    else:
        prog("asr", 0.15, "加载 Whisper 模型")
        segments, duration = transcribe_whisper(
            argparse.Namespace(model_dir=model_dir, language=language, threads=threads, vad=vad_model),
            samples, cancel=cancel, req_id=req_id, sink=sink, cache=cache)
        timings["asrMs"] = round((time.time() - t1) * 1000, 1)
        if not segments:
            raise RuntimeError("识别结果为空")
        eng = "demucs+whisper" if engine == "separate" else "whisper"
        payload = build_payload(segments, duration, "whisper-large-v3-int8", language,
                                log=[f"Whisper: {len(segments)} segments"], engine=eng,
                                separated=separated, timings=timings)
    prog("finalize", 0.95, "整理字幕")
    prog("done", 1.0, "完成")
    return payload


# ---------------------------------------------------------------------------
# 单次模式（兼容旧参数）
# ---------------------------------------------------------------------------
def write_out(args, payload):
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print(json.dumps({"ok": True, "out": args.out, "segments": len(payload.get("segments", []))}, ensure_ascii=False))


def main_single(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--language", default="auto")
    ap.add_argument("--model-dir", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--engine", default="sensevoice", choices=["sensevoice", "whisper", "separate"])
    ap.add_argument("--separate-model", default="", help="htdemucs.onnx 路径")
    ap.add_argument("--vad", default="", help="silero_vad.onnx 路径；给了就按句切分再识别")
    args = ap.parse_args(argv)
    req = {
        "engine": args.engine, "audio": args.audio, "language": args.language,
        "model_dir": args.model_dir, "threads": args.threads,
        "separate_model": args.separate_model, "vad": args.vad,
    }
    cache = ModelCache()
    payload = run_request(req, cache=cache, cancel=CancelFlag(), req_id=None, sink=None)
    write_out(args, payload)


# ---------------------------------------------------------------------------
# 常驻 worker：JSON-lines 协议
# ---------------------------------------------------------------------------
class Protocol:
    """独占协议输出：保护 fd1 不被 sherpa C 层日志/print 污染。"""

    def __init__(self):
        self._out = None
        self._lock = None
        try:
            import threading
            self._lock = threading.Lock()
        except Exception:
            self._lock = None

    def open(self):
        # 把协议通道复制到私有 fd，再把 fd1 重定向到 stderr，所有原生打印都进 stderr。
        try:
            sys.stdout.flush()
        except Exception:
            pass
        try:
            fd = os.dup(1)
            self._out = os.fdopen(fd, "w", encoding="utf-8", buffering=1, newline="\n")
            try:
                os.dup2(2, 1)
            except Exception:
                pass
            sys.stdout = sys.stderr
        except Exception:
            self._out = sys.stdout

    def send(self, obj):
        if self._out is None:
            return
        try:
            line = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
        except Exception:
            line = json.dumps({"type": "error", "ok": False, "error": "JSON 编码失败"})
        if self._lock is not None:
            with self._lock:
                self._out.write(line + "\n")
                self._out.flush()
        else:
            self._out.write(line + "\n")
            self._out.flush()


def serve():
    """常驻 worker 主循环。

    - 主线程同步执行识别请求（保证任意时刻只有一个推理在跑）。
    - 读线程解析 stdin 行：识别进行中收到 cancel 只置取消标志；其余请求排队。
    - EOF / shutdown 时干净退出（executor 线程为 daemon，不阻塞退出）。
    """
    import threading
    import queue

    # 协议固定 UTF-8，不受 Windows 控制台/管道默认代码页（GBK 等）影响：
    # PyInstaller 打包或 C locale 下 sys.stdin 可能是 cp936，会让含中文的路径参数乱码。
    try:
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        try:
            sys.stdin = io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8", errors="replace")
        except Exception:
            pass
    proto = Protocol()
    proto.open()
    cache = ModelCache()
    tasks = queue.Queue()
    cancel = CancelFlag()
    state = {"busy": False, "closed": False}
    state_lock = threading.Lock()

    def reader():
        try:
            for line in sys.stdin:
                line = line.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except Exception as e:
                    proto.send({"type": "error", "id": None, "ok": False, "error": "请求不是合法 JSON: " + str(e)})
                    continue
                if not isinstance(msg, dict):
                    proto.send({"type": "error", "id": None, "ok": False, "error": "请求必须是 JSON 对象"})
                    continue
                mtype = msg.get("type") or ("transcribe" if "audio" in msg else "")
                if mtype == "cancel":
                    with state_lock:
                        busy = state["busy"]
                    if busy:
                        cancel.set()
                    else:
                        proto.send({"type": "cancelled", "id": msg.get("id"), "ok": True})
                    continue
                if mtype in ("ping", "load", "transcribe", "shutdown"):
                    tasks.put(msg)
                    if mtype == "shutdown":
                        break
                else:
                    proto.send({"type": "error", "id": msg.get("id"), "ok": False, "error": "未知请求类型: " + str(mtype)})
        except Exception:
            pass
        finally:
            with state_lock:
                state["closed"] = True
            cancel.set()
            tasks.put({"__ctrl": "eof"})

    rt = threading.Thread(target=reader, name="jizura-asr-stdin", daemon=True)
    rt.start()
    proto.send({"type": "ready", "pid": os.getpid(), "protocol": 1})

    while True:
        task = tasks.get()
        if "__ctrl" in task:
            break
        mtype = task.get("type") or ("transcribe" if "audio" in task else "")
        rid = task.get("id")
        if mtype == "shutdown":
            proto.send({"type": "bye", "id": rid, "ok": True})
            break
        if mtype == "ping":
            proto.send({"type": "pong", "id": rid, "ok": True, "pid": os.getpid(), "models": cache.load_count})
            continue
        cancel.clear()
        with state_lock:
            state["busy"] = True
        try:
            if mtype == "load":
                t0 = time.time()
                engine = task.get("engine") or "whisper"
                model_dir = task.get("modelDir") or task.get("model_dir")
                threads = max(1, min(16, int(task.get("threads") or 4)))
                if not model_dir or not os.path.isdir(model_dir):
                    raise FileNotFoundError("模型目录不存在：" + str(model_dir))
                if engine in ("whisper", "separate"):
                    lang = task.get("language") or "auto"
                    rec = cache.get("whisper", model_dir, threads, lang)
                    if rec is None:
                        rec = load_whisper_recognizer(model_dir, threads, lang)
                        cache.put("whisper", model_dir, threads, lang, rec)
                    sm = task.get("separateModel") or task.get("separate_model") or ""
                    if engine == "separate" and sm and os.path.exists(sm):
                        load_demucs(sm, cache=cache)
                    used = "whisper"
                elif engine == "sensevoice":
                    rec = cache.get("sensevoice", model_dir, threads)
                    if rec is None:
                        rec = load_sensevoice_recognizer(model_dir, threads)
                        cache.put("sensevoice", model_dir, threads, "", rec)
                    used = "sensevoice"
                else:
                    raise ValueError("未知引擎：" + str(engine))
                ms = round((time.time() - t0) * 1000, 1)
                proto.send({"type": "loaded", "id": rid, "ok": True, "engine": used, "loadMs": ms})
            elif mtype == "transcribe":
                req = {
                    "engine": task.get("engine") or "sensevoice",
                    "audio": task.get("audio"),
                    "language": task.get("language") or "auto",
                    "threads": task.get("threads") or 4,
                    "model_dir": task.get("modelDir") or task.get("model_dir"),
                    "separate_model": task.get("separateModel") or task.get("separate_model") or "",
                    "vad": task.get("vad") or "",
                    "separated_out": task.get("separatedOut") or task.get("separated_out") or "",
                }
                if not req["audio"] or not os.path.exists(req["audio"]):
                    raise FileNotFoundError("音频文件不存在：" + str(req["audio"]))
                if not req["model_dir"] or not os.path.isdir(req["model_dir"]):
                    raise FileNotFoundError("模型目录不存在：" + str(req["model_dir"]))
                payload = run_request(req, cache=cache, cancel=cancel, req_id=rid, sink=proto.send)
                payload.update({"type": "result", "id": rid, "ok": True})
                proto.send(payload)
            else:
                raise ValueError("未知请求类型：" + str(mtype))
        except Cancelled:
            proto.send({"type": "error", "id": rid, "ok": False, "error": "已取消", "cancelled": True})
        except Exception as e:
            proto.send({"type": "error", "id": rid, "ok": False, "error": str(e), "cancelled": False})
        finally:
            with state_lock:
                state["busy"] = False
            cancel.clear()
    return 0


def main():
    argv = sys.argv[1:]
    if "--serve" in argv:
        sys.exit(serve())
    main_single(argv)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        sys.exit(2)
