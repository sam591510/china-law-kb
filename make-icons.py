"""重新生成 app/icon.ico 的 7 帧 PNG 图标（按尺寸矢量重绘，非位图缩放）。

背景
----
旧 icon.ico 的 16/24/32/48/64 帧是把 512px 母版直接缩小得到的：母版上约 8px
宽的白色线条缩到 48px 只剩 0.75px，被双线性/盒式采样平均成灰粉色渐变，
桌面、任务栏、资源管理器恰好只用这些小尺寸帧，因此观感「很糊」。
而 256px 帧与 icon-512.png 是清晰的 —— 问题不在缺大尺寸，而在小尺寸帧质量。

做法
----
以母版的几何为准，对每个目标尺寸用归一化坐标重绘同一图形：
  * 线宽按尺寸自适应：lw = max(1.25, 0.016 * size) 像素，保证小尺寸仍有
    完整 1px 以上的实白线，大尺寸保持母版比例；
  * 4x 超采样后做盒式降采样（覆盖率抗锯齿），边缘平滑且无重影；
  * 白色底 + 深红圆角方块 + 白色内边框 + 白色天平，配色与母版完全一致。

用法：python make-icons.py [输出目录]，默认写 app/icon.ico；
      加 --png 可同时导出各帧 PNG 便于目检。
零第三方依赖（标准库 struct / zlib / math）。
"""
import math
import os
import struct
import sys
import zlib

ROOT = os.path.dirname(os.path.abspath(__file__))
SIZES = (16, 24, 32, 48, 64, 128, 256)
SS = 4  # 超采样倍数

RED = (139, 47, 47)     # 母版主色（512 图中出现 198456 次）
WHITE = (255, 255, 255)

# 归一化几何（以 512 母版像素 / 512 得到）
BOX_B = 0.494           # 圆角方块半尺寸（边界 3..509）
BOX_R = 0.1953          # 圆角半径 100/512
FRAME_A, FRAME_B = 0.0732, 0.926   # 内白边框 37.5..474
RING_C, RING_R = (0.5, 0.215), 0.0488
BEAM_Y, BEAM_A, BEAM_B = 0.374, 0.221, 0.779
POST_HALF, POST_A, POST_B = 0.0107, 0.264, 0.777
BALL_A, BALL_B = 0.2305, 0.7695
PAN_TOP, PAN_A, PAN_B, PAN_BOT = 0.586, 0.1445, 0.3203, 0.637
PAN_C, PAN_HALF = 0.2324, 0.0879
PEND_A, PEND_B = 0.2344, 0.567
BASE_N_A, BASE_N_B, BASE_N_T = 0.377, 0.621, 0.721
BASE_W_A, BASE_W_B, BASE_W_B = 0.330, 0.668, 0.777
BASE_SPLIT = 0.746


def _seg(px, py, ax, ay, bx, by):
    """点到线段距离。"""
    dx, dy = bx - ax, by - ay
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = 0.0 if t < 0 else (1.0 if t > 1 else t)
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _is_white(u, v, lw, lw_frame, lw_post, rw_ball, detail):
    """(u,v) 归一化坐标是否落在白色线条上。"""
    h = lw * 0.5
    # 内边框矩形环（16px 帧省略，避免与圆角边缘挤在一起）
    if detail >= 1:
        d = min(u - FRAME_A, FRAME_B - u, v - FRAME_A, FRAME_B - v)
        if -lw_frame * 0.5 <= d <= lw_frame * 0.5:
            return True
    # 顶部圆环
    dr = math.hypot(u - RING_C[0], v - RING_C[1])
    if abs(dr - (RING_R - h)) <= h:
        return True
    # 立柱
    if abs(u - 0.5) <= lw_post * 0.5 and POST_A <= v <= POST_B:
        return True
    # 横梁
    if BEAM_A <= u <= BEAM_B and abs(v - BEAM_Y) <= h:
        return True
    # 端点圆点
    if (math.hypot(u - BALL_A, v - BEAM_Y) <= rw_ball or
            math.hypot(u - BALL_B, v - BEAM_Y) <= rw_ball):
        return True
    # 左右秤盘（右盘为左盘镜像）
    for mirror in (False, True):
        uu = 1.0 - u if mirror else u
        if _seg(uu, v, BALL_A, BEAM_Y, PAN_A, PAN_TOP) <= h:
            return True
        if _seg(uu, v, BALL_A, BEAM_Y, PAN_B, PAN_TOP) <= h:
            return True
        # 盘中央吊线（<=24px 帧省略）
        if detail >= 2 and abs(uu - PEND_A) <= h and BEAM_Y <= v <= PEND_B:
            return True
        # 碗形弧线（抛物线）
        if PAN_A <= uu <= PAN_B:
            t = (uu - PAN_C) / PAN_HALF
            vy = PAN_TOP + (PAN_BOT - PAN_TOP) * (1.0 - t * t)
            if abs(v - vy) <= h:
                return True
    # 底座（窄台阶 + 宽底座）
    if BASE_N_A <= u <= BASE_N_B and BASE_N_T <= v <= BASE_SPLIT:
        return True
    if BASE_W_A <= u <= BASE_W_B and BASE_SPLIT <= v <= BASE_W_B:
        return True
    return False


def render(size, ss=SS):
    """返回 size*size 的 RGB bytes。"""
    w = h = size * ss
    detail = 0 if size <= 16 else (1 if size <= 24 else 2)
    lw = (1.25 if size <= 16 else max(1.6, 0.016 * size)) / size   # 归一化主线条宽
    lw_frame = max(1.2, 0.0098 * size) / size
    lw_post = max(1.6, 0.0215 * size) / size
    rw_ball = max(1.6, 0.014 * size) / size
    hi = ss * ss
    acc = [0] * (size * size * 3)
    for Y in range(h):
        v = (Y + 0.5) / h
        qy = abs(v - 0.5) - (BOX_B - BOX_R)
        base = Y // ss
        for X in range(w):
            u = (X + 0.5) / w
            qx = abs(u - 0.5) - (BOX_B - BOX_R)
            mx = qx if qx > 0 else 0.0
            my = qy if qy > 0 else 0.0
            dbox = math.hypot(mx, my) + min(max(qx, qy), 0.0) - BOX_R
            r, g, b = WHITE if dbox >= 0 else (RED if not _is_white(u, v, lw, lw_frame, lw_post, rw_ball, detail) else WHITE)
            k = (base * size + X // ss) * 3
            acc[k] += r
            acc[k + 1] += g
            acc[k + 2] += b
    # 收窄抗锯齿过渡带：覆盖率 <0.2 视为红，>0.8 视为白，中间线性。
    # 小尺寸下线条更实、边缘更陡，避免 4x 盒式降采样带来的「发虚」观感。
    out = bytearray(len(acc))
    for i in range(0, len(acc), 3):
        c = (acc[i] / hi - RED[0]) / (WHITE[0] - RED[0])
        c = 0.0 if c <= 0.2 else (1.0 if c >= 0.8 else (c - 0.2) / 0.6)
        out[i] = int(RED[0] + c * (WHITE[0] - RED[0]) + 0.5)
        out[i + 1] = int(RED[1] + c * (WHITE[1] - RED[1]) + 0.5)
        out[i + 2] = int(RED[2] + c * (WHITE[2] - RED[2]) + 0.5)
    return bytes(out)


def png_chunk(typ, payload):
    return (struct.pack('>I', len(payload)) + typ + payload +
            struct.pack('>I', zlib.crc32(typ + payload) & 0xffffffff))


def encode_png(rgb, w, h):
    raw = bytearray()
    for y in range(h):
        raw.append(0)  # filter None
        raw += rgb[y * w * 3:(y + 1) * w * 3]
    return (b'\x89PNG\r\n\x1a\n' +
            png_chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) +
            png_chunk(b'IDAT', zlib.compress(bytes(raw), 9)) +
            png_chunk(b'IEND', b''))


def build_ico(frames):
    n = len(frames)
    header = struct.pack('<HHH', 0, 1, n)
    entries = b''
    payload = b''
    off = 6 + 16 * n
    for (size, blob) in frames:
        bw = 0 if size >= 256 else size
        entries += struct.pack('<BBBBHHII', bw, bw, 0, 0, 1, 32, len(blob), off)
        payload += blob
        off += len(blob)
    return header + entries + payload


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    outdir = args[0] if args else os.path.join(ROOT, 'app')
    frames = []
    for size in SIZES:
        blob = encode_png(render(size), size, size)
        frames.append((size, blob))
        print('  %3dx%-3d %5d bytes' % (size, size, len(blob)))
        if '--png' in sys.argv:
            open(os.path.join(outdir, '_icon_%d.png' % size), 'wb').write(blob)
    ico = build_ico(frames)
    p = os.path.join(outdir, 'icon.ico')
    open(p, 'wb').write(ico)
    print('OK -> %s (%d bytes, %d frames)' % (p, len(ico), len(frames)))


if __name__ == '__main__':
    main()
