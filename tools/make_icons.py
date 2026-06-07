#!/usr/bin/env python3
"""Genera los iconos PNG de Marchito sin dependencias externas (solo zlib/struct).
Dibuja un brote que se marchita: tallo curvo + hoja caída, sobre disco dorado."""
import zlib, struct, os, math

OUT = os.path.join(os.path.dirname(__file__), "..", "icons")
os.makedirs(OUT, exist_ok=True)

def png(path, size, draw):
    px = bytearray()
    for y in range(size):
        px.append(0)  # filtro none
        for x in range(size):
            r, g, b, a = draw(x, y, size)
            px += bytes((r, g, b, a))
    def chunk(typ, data):
        c = typ + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xffffffff)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    out = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + \
          chunk(b"IDAT", zlib.compress(bytes(px), 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(out)

def draw(x, y, s):
    cx, cy = s / 2, s / 2
    nx, ny = (x - cx) / (s / 2), (y - cy) / (s / 2)
    d = math.hypot(nx, ny)
    # fondo transparente fuera del disco
    if d > 0.96:
        return (0, 0, 0, 0)
    # disco dorado con leve degradado
    bg = (0xD6, 0xC4, 0x78)
    col = [int(c * (1 - 0.18 * d)) for c in bg]
    a = 255
    # tallo: curva vertical ligeramente inclinada
    fx = (x - cx) / s
    fy = (y - cy) / s
    stem_x = 0.02 + 0.12 * (fy)  # se inclina al caer
    if fy > -0.30 and abs(fx - stem_x) < 0.035:
        col = [0x4f, 0x5a, 0x2a]
    # hoja marchita caída (a la derecha, apuntando abajo)
    lx, ly = fx - 0.16, fy - 0.04
    leaf = (lx * 0.8 + ly * 0.6)**2 / 0.02 + (lx * -0.6 + ly * 0.8)**2 / 0.006
    if leaf < 1 and fy > -0.18:
        col = [0x6b, 0x5a, 0x22]  # verde-marrón marchito
    # brote/cabeza arriba, también caído
    hx, hy = fx + 0.02, fy + 0.26
    if (hx * hx) / 0.010 + (hy * hy) / 0.018 < 1:
        col = [0x8a, 0x7a, 0x3c]
    return (col[0], col[1], col[2], a)

for sz in (16, 48, 128):
    png(os.path.join(OUT, f"icon{sz}.png"), sz, draw)
    print("ok", sz)
