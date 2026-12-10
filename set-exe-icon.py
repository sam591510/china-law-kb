"""给已生成的 exe 写入天平图标（RT_ICON / RT_GROUP_ICON）。
用法：python set-exe-icon.py <exe路径> <ico路径>
纯 ctypes 调用 Win32 UpdateResourceW，增量更新资源表，不影响 SEA blob 与 PE 头。
"""
import ctypes
import struct
import sys
from ctypes import wintypes

RT_ICON = 3
RT_GROUP_ICON = 14
LANG_NEUTRAL = 0x0409

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
k32.BeginUpdateResourceW.argtypes = [wintypes.LPCWSTR, wintypes.BOOL]
k32.BeginUpdateResourceW.restype = wintypes.HANDLE
k32.UpdateResourceW.argtypes = [wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p,
                                wintypes.WORD, ctypes.c_void_p, wintypes.DWORD]
k32.UpdateResourceW.restype = wintypes.BOOL
k32.EndUpdateResourceW.argtypes = [wintypes.HANDLE, wintypes.BOOL]
k32.EndUpdateResourceW.restype = wintypes.BOOL


def parse_ico(data):
    reserved, typ, count = struct.unpack_from("<HHH", data, 0)
    if reserved != 0 or typ != 1 or count < 1:
        raise ValueError("not a valid .ico file")
    out = []
    for i in range(count):
        off = 6 + i * 16
        bw, bh, bcc, br, planes, bitcount, size, img_off = struct.unpack_from("<BBBBHHII", data, off)
        img = data[img_off:img_off + size]
        if len(img) != size:
            raise ValueError("truncated icon image %d" % (i + 1))
        out.append((bw, bh, bcc, br, planes, bitcount, size, img))
    return out


def main():
    exe, ico = sys.argv[1], sys.argv[2]
    with open(ico, "rb") as f:
        data = f.read()
    entries = parse_ico(data)

    h = k32.BeginUpdateResourceW(exe, False)
    if not h:
        raise ctypes.WinError(ctypes.get_last_error())

    try:
        for i, (bw, bh, bcc, br, planes, bitcount, size, img) in enumerate(entries):
            buf = ctypes.create_string_buffer(img)
            ok = k32.UpdateResourceW(h, ctypes.c_void_p(RT_ICON), ctypes.c_void_p(i + 1),
                                     LANG_NEUTRAL, ctypes.cast(buf, ctypes.c_void_p), size)
            if not ok:
                raise ctypes.WinError(ctypes.get_last_error())

        grp = struct.pack("<HHH", 0, 1, len(entries))
        for i, (bw, bh, bcc, br, planes, bitcount, size, img) in enumerate(entries):
            grp += struct.pack("<BBBBHHIH", bw, bh, bcc, br, planes, bitcount, size, i + 1)
        gbuf = ctypes.create_string_buffer(grp)
        ok = k32.UpdateResourceW(h, ctypes.c_void_p(RT_GROUP_ICON), ctypes.c_void_p(1),
                                 LANG_NEUTRAL, ctypes.cast(gbuf, ctypes.c_void_p), len(grp))
        if not ok:
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        if not k32.EndUpdateResourceW(h, False):
            raise ctypes.WinError(ctypes.get_last_error())

    print("ICON_OK entries=%d size=%d" % (len(entries), len(data)))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("ICON_FAIL " + str(e))
        sys.exit(2)
