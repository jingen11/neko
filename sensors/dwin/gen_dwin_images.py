"""Generate the pixel clock's pictures for the DWIN display (DGUS project), all crisp pixel art at whole-number scales.

    python gen_dwin_images.py --font PixelMplus12-Regular.ttf --out OUT [--screensaver DIR]

Writes:
  OUT/iconlib52/0.bmp .. 95.bmp   the icon library (ICL generator, in number order -> 52.ICL)
       0-9  digits 0-9, PixelMplus x24 (144 x 288), for the four Artistic Variables of the big time
       10, 11  '-' and '.' (an Artistic Variable's icon set must be 0123456789-.)
       12, 13  午前, 午後 stacked (x12, 144 x 288)
       14-20  the weekday columns, Sunday to Saturday: X曜日 stacked (x8) with the day's element below (96 x 400)
       21-23  晴れ, 雨, 曇り weather icons (96 x 96; no longer on the page, kept so the numbers stay put)
       24-95  the cat: 8 moods x 9 frames from the virtual pet's GIFs (web/public/pet), x4 (256 x 256)
  OUT/0.bmp                       page 0's background: 月 日 of the date column, 時 分 of the big time
  OUT/screensaver/1.jpg .. 10.jpg (with --screensaver DIR: DIR's pictures in name order, cropped 4:1 and snapped to a
                                  480 x 120 grid, then x4 to 1920 x 480)

The weekday and weather icons come from icon-sheet.png (a 3 x 4 sheet: moon fire water / tree gold earth /
sun sunny rain / cloudy), cut and snapped to a 24 x 24 grid, x4.
PixelMplus12 (M+ FONT LICENSE): https://github.com/itouhiro/PixelMplus
"""
import argparse
import os

from PIL import Image, ImageDraw, ImageFont, ImageSequence

HERE = os.path.dirname(os.path.abspath(__file__))
PET = os.path.join(HERE, "..", "..", "web", "public", "pet")
CAT_MOODS = ["idle", "sleep", "sad", "sick", "happy", "sleepy", "yawn", "eat"]  # dwin.h CAT_* order


def glyph(font, ch, k):
    """One PixelMplus12 character drawn at its native 12 px (baseline at row 11) and enlarged k times."""
    w = 6 if ord(ch) < 128 else 12
    im = Image.new("1", (w, 12), 0)
    d = ImageDraw.Draw(im)
    d.fontmode = "1"
    d.text((0, 11), ch, font=font, fill=1, anchor="ls")
    return im.resize((w * k, 12 * k), Image.NEAREST).convert("RGB")


def sheet_icons(path):
    """The 10 icons of icon-sheet.png, each cropped around its centre, snapped to 24 x 24 and enlarged to 96 x 96."""
    names = [["moon", "fire", "water"], ["tree", "gold", "earth"], ["sun", "sunny", "rain"], ["cloudy", None, None]]
    src = Image.open(path).convert("RGB")
    W, H = src.size
    px = src.load()
    cell = W / 3
    boxes = {}
    for y in range(0, H, 2):
        for x in range(0, W, 2):
            if max(px[x, y]) >= 40:
                n = names[min(3, int(y // cell))][min(2, int(x // cell))]
                if not n:
                    continue
                b = boxes.get(n, [x, y, x, y])
                boxes[n] = [min(b[0], x), min(b[1], y), max(b[2], x), max(b[3], y)]
    S = round(300 * W / 1254)  # the same crop relative to the art's size, so every icon keeps its drawn size
    out = {}
    for n, (x0, y0, x1, y1) in boxes.items():
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        small = src.crop((int(cx - S / 2), int(cy - S / 2), int(cx + S / 2), int(cy + S / 2))).resize((24, 24), Image.BOX)
        q = small.quantize(colors=10, method=Image.Quantize.MEDIANCUT).convert("RGB")
        qp = q.load()
        for y in range(24):
            for x in range(24):
                if max(qp[x, y]) < 45:
                    qp[x, y] = (0, 0, 0)  # pure black, so the icon sits cleanly on the black page
        out[n] = q.resize((96, 96), Image.NEAREST)
    return out


def icon_library(font, sheet, out):
    os.makedirs(out, exist_ok=True)
    lib = {}
    for i, ch in enumerate("0123456789-."):
        lib[i] = glyph(font, ch, 24)
    for idx, (a, b) in ((12, "午前"), (13, "午後")):
        im = Image.new("RGB", (144, 288))
        im.paste(glyph(font, a, 12), (0, 0))
        im.paste(glyph(font, b, 12), (0, 144))
        lib[idx] = im
    icons = sheet_icons(sheet)
    for n, (k, icon) in enumerate([("日", "sun"), ("月", "moon"), ("火", "fire"), ("水", "water"), ("木", "tree"), ("金", "gold"), ("土", "earth")]):
        im = Image.new("RGB", (96, 400))
        for j, ch in enumerate((k, "曜", "日")):
            im.paste(glyph(font, ch, 8), (0, j * 96))
        im.paste(icons[icon], (0, 304))
        lib[14 + n] = im
    for idx, n in ((21, "sunny"), (22, "rain"), (23, "cloudy")):
        lib[idx] = icons[n]
    for m, name in enumerate(CAT_MOODS):
        frames = [f.convert("RGBA") for f in ImageSequence.Iterator(Image.open(os.path.join(PET, f"{name}.gif")))]
        assert len(frames) == 9 and frames[0].size == (64, 64), name
        for i, fr in enumerate(frames):
            bg = Image.new("RGBA", (64, 64), (0, 0, 0, 255))
            bg.alpha_composite(fr)
            lib[24 + m * 9 + i] = bg.convert("RGB").resize((256, 256), Image.NEAREST)
    for i, im in lib.items():
        im.save(os.path.join(out, f"{i}.bmp"))
    return len(lib)


def background(font, path):
    """Page 0: 月 and 日 under the date column's numbers, 時 and 分 on the big digits' baseline."""
    top = 96  # the big digits' top
    kanji_top = top + 11 * 24 - 11 * 12  # x12 kanji sharing the x24 digits' baseline
    bg = Image.new("RGB", (1920, 480))
    bg.paste(glyph(font, "月", 8), (40, 144))
    bg.paste(glyph(font, "日", 8), (40, 336))
    bg.paste(glyph(font, "時", 12), (738, kanji_top))
    bg.paste(glyph(font, "分", 12), (1170, kanji_top))
    bg.save(path)


def screensaver(src_dir, out):
    """Pictures in name order -> 1.jpg .. N.jpg: the middle 4:1 band, snapped to 480 x 120, x4 to 1920 x 480."""
    os.makedirs(out, exist_ok=True)
    files = sorted(f for f in os.listdir(src_dir) if f.lower().endswith((".png", ".jpg", ".jpeg")))
    for n, f in enumerate(files, 1):
        im = Image.open(os.path.join(src_dir, f)).convert("RGB")
        W, H = im.size
        h = W // 4
        top = (H - h) // 2
        band = im.crop((0, top, W, top + h))
        band.resize((480, 120), Image.BOX).resize((1920, 480), Image.NEAREST).save(os.path.join(out, f"{n}.jpg"), quality=95)
    return len(files)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--font", required=True, help="PixelMplus12-Regular.ttf")
    ap.add_argument("--sheet", default=os.path.join(HERE, "icon-sheet.png"))
    ap.add_argument("--out", required=True)
    ap.add_argument("--screensaver", help="folder of the screensaver pictures, in the order they should show")
    a = ap.parse_args()
    font = ImageFont.truetype(a.font, 12)
    print("icon library:", icon_library(font, a.sheet, os.path.join(a.out, "iconlib52")), "images")
    background(font, os.path.join(a.out, "0.bmp"))
    print("page 0 background: 0.bmp")
    if a.screensaver:
        print("screensaver:", screensaver(a.screensaver, os.path.join(a.out, "screensaver")), "pictures")
