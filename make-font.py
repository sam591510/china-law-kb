# -*- coding: utf-8 -*-
"""生成应用内嵌的思源宋体 WOFF2 子集。

思源宋体（Adobe Source Han Serif SC）与 Google Noto Serif SC 为同一项目的
同源字形；Windows 随系统提供的 NotoSerifSC-VF.ttf 是可变字体（wght 200-900）。
直接内嵌原字体约 25 MB，本脚本按字符集裁剪后压成约 7.8 MB 的 WOFF2，
覆盖 CJK 基本区全部 20992 字，保证未来自动同步入库的新法条文不缺字。

用法：
    python make-font.py [源字体路径]
    python -m pip install fonttools brotli      # 首次运行需要

输出：app/SourceHanSerifSC.woff2；若 app/OFL-SourceHanSerif.txt 缺失则自动下载。
字体以 SIL OFL 1.1 授权，分发时必须随附许可证文本（已内嵌进 app/）。
"""
import glob
import os
import sys
import urllib.request

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, "app")
DEFAULT_SRC = r"C:\Windows\Fonts\NotoSerifSC-VF.ttf"
OFL_URL = "https://raw.githubusercontent.com/adobe-fonts/source-han-serif/release/LICENSE.txt"
BINARY_EXT = (".png", ".ico", ".woff", ".woff2", ".ttf", ".otf", ".ttc")
SYMBOLS = (
    "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
    "　、。，；：？！“”‘’（）《》〈〉【】〔〕§¶○●×÷±－＋＝％‰°′″…—～·￥€£¢ \t\n\r"
)


def char_set():
    chars = set(SYMBOLS)
    for p in glob.glob(os.path.join(APP, "*")):
        if not os.path.isfile(p) or p.lower().endswith(BINARY_EXT):
            continue
        with open(p, encoding="utf-8", errors="ignore") as f:
            chars.update(f.read())
    # CJK 基本区全收录：法律文本含生僻字，且服务端每 3 分钟自动同步新法
    chars.update(chr(u) for u in range(0x4E00, 0xA000))
    return chars


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC
    if not os.path.isfile(src):
        sys.exit("找不到源字体：" + src + "\n请传入思源宋体 / Noto Serif SC 的 TTF 路径。")
    ofl = os.path.join(APP, "OFL-SourceHanSerif.txt")
    if not os.path.isfile(ofl):
        print("[ofl] 下载 SIL OFL 1.1 许可证…")
        try:
            data = urllib.request.urlopen(OFL_URL, timeout=60).read()
            with open(ofl, "wb") as f:
                f.write(data)
        except Exception as e:
            sys.exit("[ofl] 下载失败，请手动放置许可证：" + OFL_URL + " (" + str(e) + ")")

    chars = char_set()
    print("[font] 源字体：%s（%.1f MiB）" % (src, os.path.getsize(src) / 1048576))
    print("[font] 目标字符：%d 个（含 CJK 基本区 20992 字）" % len(chars))
    opts = subset.Options()
    opts.flavor = "woff2"
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]          # 保留版权 / 许可证 name 记录，符合 OFL 要求
    opts.name_legacy = True
    opts.notdef_glyph = True
    opts.notdef_outline = True
    opts.recalc_bounds = True       # 保留 fvar / gvar / HVAR 等可变字体表
    font = subset.load_font(src, opts)
    s = subset.Subsetter(options=opts)
    s.populate(text="".join(chars))
    s.subset(font)
    out = os.path.join(APP, "SourceHanSerifSC.woff2")
    subset.save_font(font, out, opts)

    g = TTFont(out)
    cmap = g.getBestCmap()
    axes = [(a.axisTag, a.minValue, a.maxValue) for a in g["fvar"].axes]
    print("[font] 产物：%s（%.2f MiB）" % (out, os.path.getsize(out) / 1048576))
    print("[font] 字形 %d / cmap %d / CJK %d / 可变轴 %s" % (
        len(g.getGlyphOrder()), len(cmap),
        sum(1 for u in cmap if 0x4E00 <= u <= 0x9FFF), axes))
    print("[font] 完成后重跑 node build-exe.js 与 node build-mac.js 更新分发包。")


if __name__ == "__main__":
    main()
