# JIZURA 1.3.5 — PC 语音识别升级：Whisper large-v3 + 人声分离

日期：2026-12-03

## 范围

- 仅 PC（安装版 / 便携版）。安卓保持 1.3.4 不变。
- 包体策略 B：模型全部内置，离线开箱即用。

## 识别链路变化

| | 1.3.4 及之前 | 1.3.5 |
|---|---|---|
| 模型 | SenseVoice int8（239 MB） | Whisper large-v3 int8（1.7 GB） |
| 切分 | RMS 能量门限 | Silero VAD v5（在干声上切句） |
| 预处理 | 无 | Demucs htdemucs 人声分离（可关） |
| 输出 | 原文 | 中文/粤语自动转简体（OpenCC） |

Whisper 自带段级时间戳导出不可用（int8 模型无 cross-attention 输出），因此采用
VAD 切句 + 逐句识别的方式获得时间轴。

## 新增

- 语音识别面板新增「人声分离」复选框，默认开启；纯人声素材可关闭。
- `asrStatus` 返回 `separate` / `vad` / `models` 字段。
- 识别进度分阶段显示：人声分离 → 检测人声片段 → Whisper 识别。

## 组件

| 文件 | 大小 | 说明 |
|---|---:|---|
| `whisper/large-v3-encoder.int8.onnx` | 731 MB | sherpa-onnx 官方导出 |
| `whisper/large-v3-decoder.int8.onnx` | 962 MB | 同上 |
| `separate/htdemucs.onnx` | 289 MB | Demucs v4，CC-BY-NC-4.0 |
| `vad/silero_vad_v5.onnx` | 2.2 MB | Silero VAD v5 |
| `jizura-asr.exe` | 66 MB | PyInstaller，含 onnxruntime + opencc |

## 验证

打包目录内真实组件（`dist/win-unpacked/resources/asr/`）端到端：

```
[00:03.14]大家好
[00:04.23]欢迎来到今天的直播,我们一起来唱歌吧。
```

（关人声分离，纯人声样本 8.8 s，耗时 22 s）

开启人声分离时同一样本耗时 26 s；因该样本本身无伴奏，分离引入轻微失真，
「直播」被识别为「聚播」。带伴奏歌曲请保持开启。

## 产物

| 产物 | 大小 |
|---|---:|
| `JIZURA-Setup-1.3.5.exe` | 1,525 MB |
| `JIZURA-portable-1.3.5.exe` | 1,525 MB |

## 未执行

- 真实带伴奏中文歌曲识别：未执行（手头无样本）。
- PC GUI 点按识别：未执行。
- GPU 加速：未做（CPU 推理，i7-12700KF 约 3× 实时）。

## 许可提示

`htdemucs.onnx` 权重为 CC-BY-NC-4.0（非商用）。若用于商业发布需替换为商用许可的分离模型。
