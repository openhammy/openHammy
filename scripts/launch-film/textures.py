"""Per-frame screen pictures for the Blender laptop and phone (frames 260 to 400)."""
import sys
from PIL import Image, ImageDraw
from common import *
from common import screen_img
from scenes import ease_io

SENTENCE = "Plan the week on any screen."


def laptop_tex(f):
    if f < 289:
        return screen_img("wide-ride").copy()
    im = screen_img("wide-plan").copy().convert("RGBA")
    n = min(len(SENTENCE), max(0, f - 289 + 1))
    ov = Image.new("RGBA", im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    bx0, by0, bx1, by1 = 170, 330, 1270, 530
    d.rounded_rectangle([bx0, by0, bx1, by1], 22, fill=(9, 9, 12, 238), outline=(255, 255, 255, 255), width=4)
    fnt = font(66)
    txt = SENTENCE[:n]
    d.text((bx0 + 50, 430), txt, font=fnt, fill=(255, 255, 255, 255), anchor="lm")
    if (f // 6) % 2 == 0 or n < len(SENTENCE):
        cx = bx0 + 50 + fnt.getlength(txt) + 6
        d.rectangle([cx, 395, cx + 6, 465], fill=(255, 255, 255, 255))
    return Image.alpha_composite(im, ov).convert("RGB")


def phone_tex(f):
    a, b = screen_img("phone-plan"), screen_img("phone-ride")
    e = ease_io(prog(f, 366, 378))
    if e <= 0:
        return a.copy()
    if e >= 1:
        return b.copy()
    w = a.width
    out = Image.new("RGB", a.size)
    off = int(w * e)
    out.paste(a, (-off, 0))
    out.paste(b, (w - off, 0))
    return out


if __name__ == "__main__":
    d = OUT / "tex"
    d.mkdir(exist_ok=True)
    for f in range(260, 401):
        laptop_tex(f).save(d / f"lap{f:04d}.png")
        phone_tex(f).save(d / f"ph{f:04d}.png")
