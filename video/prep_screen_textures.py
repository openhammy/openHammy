# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "pillow>=10.1"]
# ///
"""Prepare dynamic emissive screen textures for the Blender laptop and handlebar phone scenes."""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from spec import BRAND_BLUE, WHITE, repo_root
from typography import load_semibold

TYPED_SENTENCE = "Plan the week on any screen."


def ease_in_out_cubic(t: float) -> float:
    t = float(np.clip(t, 0.0, 1.0))
    return 4.0 * t * t * t if t < 0.5 else 1.0 - ((-2.0 * t + 2.0) ** 3) / 2.0


def build_laptop_plan_textures(screens_dir: Path, out_dir: Path) -> None:
    """Write laptop_plan_0289.png .. laptop_plan_0377.png (1440x900)."""
    base = Image.open(screens_dir / "wide-plan-dark.jpg").convert("RGBA")
    w, h = base.size  # 1440 x 900
    font = load_semibold(44)

    # Box positioned over the right detail area so sidebar + week strip stay readable beside it.
    box_w, box_h = 820, 112
    bx0 = (w - box_w) // 2 + 90
    by0 = h - 220
    bx1, by1 = bx0 + box_w, by0 + box_h

    # Precompute static dark glass box + glowing white border + brand-blue halo
    box_overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.rounded_rectangle((bx0 - 4, by0 - 4, bx1 + 4, by1 + 4), radius=20, outline=(*BRAND_BLUE, 190), width=8)
    glow = glow.filter(ImageFilter.GaussianBlur(radius=14))
    box_overlay.alpha_composite(glow)

    bd = ImageDraw.Draw(box_overlay)
    bd.rounded_rectangle((bx0, by0, bx1, by1), radius=16, fill=(10, 13, 20, 236), outline=(*WHITE, 250), width=3)

    out_dir.mkdir(parents=True, exist_ok=True)
    cache: dict[tuple[int, bool], Image.Image] = {}
    for frame in range(289, 378):
        # 28 characters typed 1 char/frame from f289 (1 char) to f316 (28 chars); f317 settles full line.
        n_chars = min(len(TYPED_SENTENCE), max(1, frame - 288))
        show_cursor = frame <= 350 and ((frame // 6) % 2 == 0 or frame <= 317)
        key = (n_chars, show_cursor)
        if key not in cache:
            im = base.copy()
            im.alpha_composite(box_overlay)
            d = ImageDraw.Draw(im)
            sub = TYPED_SENTENCE[:n_chars]
            tx = bx0 + 34
            ty = by0 + 30
            d.text((tx, ty), sub, font=font, fill=(*WHITE, 255))
            if show_cursor:
                tw = int(round(font.getlength(sub)))
                cx = tx + tw + 6
                d.rounded_rectangle((cx, ty + 4, cx + 4, ty + 50), radius=2, fill=(*BRAND_BLUE, 255))
            cache[key] = im.convert("RGB")
        cache[key].save(out_dir / f"laptop_plan_{frame:04d}.png", compress_level=1)


def build_phone_textures(screens_dir: Path, out_dir: Path) -> None:
    """Write phone_screen_0345.png .. phone_screen_0394.png (590x1278)."""
    plan = Image.open(screens_dir / "phone-plan-dark.jpg").convert("RGB")
    ride = Image.open(screens_dir / "phone-ride-dark.jpg").convert("RGB")
    w, h = plan.size  # 590 x 1278
    out_dir.mkdir(parents=True, exist_ok=True)

    for frame in range(345, 395):
        if frame < 365:
            im = plan
        elif frame <= 371:
            t = ease_in_out_cubic((frame - 364) / 7.0)
            shift = int(round(t * w))
            im = Image.new("RGB", (w, h), (0, 0, 0))
            im.paste(plan, (-shift, 0))
            im.paste(ride, (w - shift, 0))
        else:
            im = ride
        im.save(out_dir / f"phone_screen_{frame:04d}.png", compress_level=1)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("out_dir", type=Path, help="Folder for dynamic screen texture sequences")
    args = p.parse_args()
    screens_dir = repo_root() / "docs" / "assets" / "screens"
    build_laptop_plan_textures(screens_dir, args.out_dir / "laptop_plan")
    build_phone_textures(screens_dir, args.out_dir / "phone_screen")


if __name__ == "__main__":
    main()
