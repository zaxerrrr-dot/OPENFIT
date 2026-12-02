#!/usr/bin/env python3
"""OpenFIT: ikona aplikacji iOS 1024x1024 (AppIcon) z ikony PWA 512 px (RGB/RGBA, 8 bit,
bez przeplotu) – powiększenie 2x (dwuliniowe), bez kanału alfa (iOS wymaga ikony nieprzezroczystej).
Bez bibliotek (tylko zlib), żeby działało na Linuksie i na Macu.
  python3 scripts/ios/ikona-1024.py frontend/public/habcore-icon-maskable-512.png \
      frontend/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
"""
import struct, sys, zlib

def read_png(path):
    d = open(path, 'rb').read()
    assert d[:8] == b'\x89PNG\r\n\x1a\n', 'to nie PNG'
    pos, idat, w = 8, b'', None
    while pos < len(d):
        n, typ = struct.unpack('>I4s', d[pos:pos + 8]); body = d[pos + 8:pos + 8 + n]; pos += 12 + n
        if typ == b'IHDR':
            w, h, depth, ctype, _, _, inter = struct.unpack('>IIBBBBB', body)
            assert depth == 8 and ctype in (2, 6) and inter == 0, 'obsługuję tylko RGB/RGBA 8 bit bez przeplotu'
            bpp = 3 if ctype == 2 else 4
        elif typ == b'IDAT': idat += body
        elif typ == b'IEND': break
    raw = zlib.decompress(idat); stride = w * bpp; rows = []; prev = bytearray(stride); i = 0
    for _ in range(h):
        f = raw[i]; line = bytearray(raw[i + 1:i + 1 + stride]); i += 1 + stride
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0; b = prev[x]; c = prev[x - bpp] if x >= bpp else 0
            if f == 1: line[x] = (line[x] + a) & 255
            elif f == 2: line[x] = (line[x] + b) & 255
            elif f == 3: line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c; pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(line); prev = line
    # RGB, alfa nałożona na tło (#0c0e12, tło aplikacji)
    bg = (0x0c, 0x0e, 0x12); px = []
    for r in rows:
        out = []
        for x in range(w):
            p = r[x * bpp:(x + 1) * bpp]
            if bpp == 4:
                al = p[3] / 255; p = [round(p[k] * al + bg[k] * (1 - al)) for k in range(3)]
            out.append(tuple(p[:3]))
        px.append(out)
    return w, h, px

def scale2(w, h, px):
    W, H = w * 2, h * 2; out = []
    for Y in range(H):
        sy = max(0.0, min(h - 1.0, (Y + 0.5) / 2 - 0.5)); y0 = int(sy); y1 = min(h - 1, y0 + 1); fy = sy - y0
        row = []
        for X in range(W):
            sx = max(0.0, min(w - 1.0, (X + 0.5) / 2 - 0.5)); x0 = int(sx); x1 = min(w - 1, x0 + 1); fx = sx - x0
            row.append(tuple(round(px[y0][x0][k] * (1 - fx) * (1 - fy) + px[y0][x1][k] * fx * (1 - fy) +
                                   px[y1][x0][k] * (1 - fx) * fy + px[y1][x1][k] * fx * fy) for k in range(3)))
        out.append(row)
    return W, H, out

def write_png(path, w, h, px):
    raw = b''.join(b'\x00' + bytes(v for p in row for v in p) for row in px)
    chunk = lambda t, b: struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) +
                           chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))

if __name__ == '__main__':
    w, h, px = read_png(sys.argv[1])
    if (w, h) != (1024, 1024): w, h, px = scale2(w, h, px)
    assert (w, h) == (1024, 1024), f'wyszło {w}x{h}, potrzebne 1024x1024 (podaj ikonę 512 lub 1024 px)'
    write_png(sys.argv[2], w, h, px)
    print(f'ikona {w}x{h} -> {sys.argv[2]}')
