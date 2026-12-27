#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""重打 dist/JiZURA/JiZURA.zip —— 固定内容 4 个文件，ZIP_DEFLATED, compresslevel=1。"""
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DELIV = os.path.join(ROOT, "dist", "JiZURA")
ZIP = os.path.join(DELIV, "JiZURA.zip")
FILES = [
    "JIZURA-Setup-0.10.1.exe",
    "JIZURA-portable-0.10.1.exe",
    "JIZURA-android-0.10.1.apk",
    "说明.txt",
]

if os.path.exists(ZIP):
    os.remove(ZIP)

with zipfile.ZipFile(ZIP, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as z:
    for name in FILES:
        src = os.path.join(DELIV, name)
        if not os.path.exists(src):
            raise SystemExit("✗ 缺少文件：%s" % src)
        z.write(src, arcname=name)
        print("  + %-32s %d bytes" % (name, os.path.getsize(src)))

print("\n✓ 已写出 %s（%d bytes）" % (ZIP, os.path.getsize(ZIP)))
with zipfile.ZipFile(ZIP) as z:
    print("  包内文件：")
    for info in z.infolist():
        print("    %-32s %10d bytes (compress_type=%d)" % (info.filename, info.file_size, info.compress_type))
