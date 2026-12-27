import zipfile, os, time, io

src = r'jizura-folia\.build-tools\asr'
out_dir = r'dist\模型'
os.makedirs(out_dir, exist_ok=True)
out_zip = os.path.join(out_dir, 'JIZURA-ASR-Models-2.2GB.zip')
tmp_zip = out_zip + '.tmp'

readme = '''JIZURA 本地音频识别 — 独立模型包
=====================================

本压缩包含全部离线识别模型与运行组件（约 2.2 GB）：
  sensevoice/   SenseVoice 中文/粤语/多语识别模型（约 230 MB）
  whisper/      Whisper large-v3 int8 高精度模型（约 1.7 GB）
  separate/     Demucs 人声分离模型（约 290 MB，消除伴奏干扰）
  vad/          Silero VAD 语音活动检测模型（约 2 MB）
  jizura-asr.exe、ffmpeg.exe  本地识别运行组件

【默认存放位置（最推荐，免配置）】
  %APPDATA%\\JIZURA\\asr-models
  即 %APPDATA%\\JIZURA\\asr-models
  解压完成后目录结构应为：
    %APPDATA%\\JIZURA\\asr-models\\sensevoice\\model.int8.onnx
    %APPDATA%\\JIZURA\\asr-models\\whisper\\large-v3-encoder.int8.onnx
  （注意：直接把本 zip 里的文件夹内容解压进去，不要再多套一层文件夹；程序也会自动识别嵌套一层的 asr-models 子目录。）

【三种安装方法任选其一】
  方法 1（最省事）：打开 JIZURA →「语音识别」→ 点击「📦 安装独立模型包 (.zip)…」，选中本压缩包，软件自动解压到默认位置。
  方法 2（手动免配置）：解压本 zip 的所有内容到上面的默认存放位置 %APPDATA%\\JIZURA\\asr-models。
  方法 3（放到 D/E 盘省 C 盘空间）：把本 zip 解压到任意位置（自定义目录即可），在软件「语音识别」面板点「📁 指定模型文件夹…」选中该目录即可，软件会记住此位置。

提示：
  - 本模型包是独立文件，安装一次即可；后续软件热更新不会重复下载模型。
  - 模型仅在你的电脑上离线运行，音频不会上传到任何服务器。
'''

t0 = time.time()
with zipfile.ZipFile(tmp_zip, 'w', compression=zipfile.ZIP_STORED, allowZip64=True) as zf:
    zf.writestr('模型安装说明.txt', readme)
    count = 0
    for root, dirs, files in os.walk(src):
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, src).replace('\\', '/')
            zf.write(full, rel)
            count += 1
os.replace(tmp_zip, out_zip)
print(f'MODEL_ZIP_DONE files={count} bytes={os.path.getsize(out_zip)} sec={time.time()-t0:.1f}')
