"""Generate the pixel clock's DWIN T5L font files from PixelMplus12 at whole-number scales (crisp pixel art).

    python gen_dwin_fonts.py 0_pixelmplus_ascii.HZK 23_pixelmplus48_gb2312.BIN 15_pixelmplus60_mini.BIN

(PixelMplus12-Regular.ttf in the current folder; M+ FONT LICENSE, https://github.com/itouhiro/PixelMplus)

- ASCII library -> slot 0. The T5L only uses an ASCII font in slot 0 ("ASCII字库即为T5L专用0号字库", DWIN's font tool);
  one in another slot is ignored and the built-in font shows instead. Same layout as DWIN's own: widths 4..64 px,
  height 2x width, 128 characters per size, 1 bit per pixel, rows top to bottom, MSB = leftmost pixel, ceil(w/8)
  bytes per row. A GB2312 text widget draws its ASCII bytes from it at X dots / 2 wide.
- GB2312 library, 48 x 48 -> slot 23 (9 slots): the 94 x 94 grid from A1A1, rows F8-FE left out (empty in GB2312).
  Japanese characters GB2312 lacks go into the slot of a simplified Chinese one (REPLACE): 曇 in 昙's EABC.
- Mini library, 60 x 60 -> slot 15: only the weather row's characters, at codes A1A1.. (MINI, dwin.h MINI_*).
Each glyph is drawn once at the font's native 12 px (baseline at row 11) and enlarged with nearest-neighbour, so sizes
that are whole multiples of 6 x 12 / 12 x 12 are exact.
"""
import math, sys
from PIL import Image, ImageDraw, ImageFont

TTF = "PixelMplus12-Regular.ttf"
font = ImageFont.truetype(TTF, 12)

def native(ch, width):
    img = Image.new("1", (width, 12), 0)
    d = ImageDraw.Draw(img); d.fontmode = "1"
    d.text((0, 11), ch, font=font, fill=1, anchor="ls")
    return img

NOTDEF_HALF = native("\U0010FFFD", 6).tobytes(); NOTDEF_FULL = native("\U0010FFFD", 12).tobytes()

def pack(img):
    w, h = img.size; bpr = math.ceil(w / 8); out = bytearray(bpr * h); px = img.load()
    for y in range(h):
        for x in range(w):
            if px[x, y]: out[y * bpr + x // 8] |= 0x80 >> (x % 8)
    return bytes(out)

def ascii_lib():
    glyphs = {}
    for c in range(128):
        ch = chr(c)
        if 0x21 <= c <= 0x7E:
            g = native(ch, 6)
            glyphs[c] = None if g.tobytes() == NOTDEF_HALF else g
        else:
            glyphs[c] = None   # control characters and space: blank
    out = bytearray()
    for w in range(4, 65):
        h = 2 * w; blank = bytes(math.ceil(w / 8) * h)
        for c in range(128):
            g = glyphs[c]
            out += pack(g.resize((w, h), Image.NEAREST)) if g else blank
    return bytes(out)

# Japanese characters GB2312 lacks, drawn into the slot of a simplified Chinese one a Japanese clock never needs.
# The firmware sends the slot's code (dwin.h).
REPLACE = {(0xEA, 0xBC): "曇"}   # slot of 昙 (simplified 曇): for 曇り

def gb2312_lib(n):
    out = bytearray(); blank = bytes(n * n // 8); have = 0
    for hi in range(0xA1, 0xA1 + 94):
        for lo in range(0xA1, 0xA1 + 94):
            if (hi, lo) in REPLACE: ch = REPLACE[(hi, lo)]
            else:
                try: ch = bytes([hi, lo]).decode("gb2312")
                except UnicodeDecodeError: out += blank; continue
            g = native(ch, 12)
            if g.tobytes() == NOTDEF_FULL or not g.getbbox(): out += blank; continue
            out += pack(g.resize((n, n), Image.NEAREST)); have += 1
    return bytes(out), have

# Mini GB2312-layout font: only the characters the clock's weather row uses, at 60 x 60 (x5), in codes
# A1A1.. that only this clock sends (dwin.h MINI_*). Font1 of those text widgets; Font0 stays the ASCII library (30 x 60).
MINI = "月日℃晴れ雨曇り"   # A1A1 月, A1A2 日, A1A3 ℃, A1A4 晴, A1A5 れ, A1A6 雨, A1A7 曇, A1A8 り

def mini_lib(chars, n):
    return b"".join(pack(native(ch, 12).resize((n, n), Image.NEAREST)) for ch in chars)

if len(sys.argv) > 3:
    m = mini_lib(MINI, 60); open(sys.argv[3], "wb").write(m)
    print(f"mini 60x60: {len(m)} bytes, {len(MINI)} characters")

a = ascii_lib(); open(sys.argv[1], "wb").write(a)
g, have = gb2312_lib(48)
cut = (0xF7 - 0xA1 + 1) * 94 * 48 * 48 // 8   # rows F8-FE are empty in GB2312: leave them out (9 slots, not 10)
assert not any(g[cut:]); g = g[:cut]; open(sys.argv[2], "wb").write(g)
print(f"ASCII library: {len(a)} bytes ({math.ceil(len(a)/262144)} slots)")
print(f"GB2312 48x48: {len(g)} bytes ({math.ceil(len(g)/262144)} slots), {have} characters drawn")
