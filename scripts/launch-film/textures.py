"""Per-frame screen pictures for the Blender laptop and phone (timeline.DEVICE_FIRST to DEVICE_LAST).

The laptop shows the ride screen, then the Plan week, whose coming workouts land one by one. The
phone shows the same week, then swipes to its ride screen.
"""
from PIL import Image

import timeline as T
from common import OUT, SCREENS, ease_out, prog

# The "Coming up" rows of wide-plan-dark.jpg and the dot under each row's day, in screenshot pixels.
ROWS = [((232, 553, 584, 617), (357, 209)), ((232, 618, 584, 682), (408, 209)),
        ((232, 683, 584, 747), (508, 209)), ((232, 748, 584, 812), (558, 209))]


def shot(name):
    return Image.open(SCREENS / f"{name}-dark.jpg").convert("RGB")


RIDE, PLAN, PH_PLAN, PH_RIDE = shot("wide-ride"), shot("wide-plan"), shot("phone-plan"), shot("phone-ride")


def plan_empty():
    """The Plan screen before its coming workouts are planned: rows and day dots painted out."""
    im = PLAN.copy()
    page = im.getpixel((240, 545))
    for (x0, y0, x1, y1), (dx, dy) in ROWS:
        im.paste(page, (x0, y0, x1, y1 + 1))
        im.paste(page, (dx - 5, dy - 5, dx + 6, dy + 6))
    return im


EMPTY = plan_empty()


def laptop_tex(f):
    if f < T.CUT_PLAN:
        return RIDE
    im = EMPTY.copy()
    for ((x0, y0, x1, y1), (dx, dy)), start in zip(ROWS, T.PLAN_ROWS):
        e = ease_out(prog(f, start, start + 6))
        if e <= 0:
            continue
        rise = round((1 - e) * 14)
        row = Image.blend(EMPTY.crop((x0, y0, x1, y1 + 1)), PLAN.crop((x0, y0, x1, y1 + 1)), e)
        im.paste(row, (x0, y0 + rise))
        dot = (dx - 5, dy - 5, dx + 6, dy + 6)
        im.paste(Image.blend(EMPTY.crop(dot), PLAN.crop(dot), e), dot[:2])
    return im


def phone_tex(f):
    e = ease_out(prog(f, *T.SWIPE))
    if e <= 0:
        return PH_PLAN
    if e >= 1:
        return PH_RIDE
    out = Image.new("RGB", PH_PLAN.size)
    off = round(PH_PLAN.width * e)
    out.paste(PH_PLAN, (-off, 0))
    out.paste(PH_RIDE, (PH_PLAN.width - off, 0))
    return out


if __name__ == "__main__":
    d = OUT / "tex"
    d.mkdir(parents=True, exist_ok=True)
    for f in range(T.DEVICE_FIRST, T.DEVICE_LAST + 1):
        laptop_tex(f).save(d / f"lap{f:04d}.png")
        phone_tex(f).save(d / f"ph{f:04d}.png")
