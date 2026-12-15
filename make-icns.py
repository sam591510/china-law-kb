# -*- coding: utf-8 -*-
"""从 app/icon-*.png 生成 macOS .icns 图标（无需 macOS / iconutil）。

icns 容器格式：magic 'icns' + 4 字节大端总长度 + 若干条目；
条目 = 4 字节类型 + 4 字节大端长度(含 8 字节头) + 数据。
macOS 10.7+ 允许 icp*/ic07..ic14 条目直接内嵌 PNG 数据。

用法：python make-icns.py [输出路径]   默认 app/app.icns
"""
import os
import struct
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, "app")
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(APP, "app.icns")

# (icns 类型, 对应的 PNG 尺寸)。@2x 条目复用高一档 PNG，保证 Retina 下清晰。
ENTRIES = [
    ("icp4", 16),    # 16x16
    ("icp5", 32),    # 32x32
    ("icp6", 64),    # 64x64
    ("ic07", 128),   # 128x128
    ("ic08", 256),   # 256x256
    ("ic09", 512),   # 512x512
    ("ic11", 32),    # 16x16 @2x
    ("ic12", 64),    # 32x32 @2x
    ("ic13", 256),   # 128x128 @2x
    ("ic14", 512),   # 256x256 @2x
]


def main():
    body = b""
    for kind, size in ENTRIES:
        p = os.path.join(APP, "icon-%d.png" % size)
        with open(p, "rb") as f:
            png = f.read()
        if not png.startswith(b"\x89PNG\r\n\x1a\n"):
            raise RuntimeError("不是 PNG: " + p)
        # 校验 PNG 的 IHDR 尺寸，避免条目类型与实际尺寸不符
        w, h = struct.unpack(">II", png[16:24])
        if w != h:
            raise RuntimeError("非正方形图标: %s (%dx%d)" % (p, w, h))
        body += kind.encode("ascii") + struct.pack(">I", 8 + len(png)) + png
    data = b"icns" + struct.pack(">I", 8 + len(body)) + body
    with open(OUT, "wb") as f:
        f.write(data)
    print("已生成 %s：%d 个条目，%d 字节" % (OUT, len(ENTRIES), len(data)))
    for kind, size in ENTRIES:
        p = os.path.join(APP, "icon-%d.png" % size)
        print("  %s <- icon-%d.png (%d bytes)" % (kind, size, os.path.getsize(p)))


if __name__ == "__main__":
    main()
