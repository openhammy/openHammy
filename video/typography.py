# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "pillow>=10.1"]
# ///
"""Inter SemiBold display typography, optical centring and soft accent bloom."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter, ImageFont

from spec import HEIGHT, WHITE, WIDTH

import shutil

DEFAULT_BLENDER_FONT_CANDIDATES = (
    "/Applications/Blender.app/Contents/Resources/5.2/datafiles/fonts/Inter.woff2",
)

# Size 197 with -3.5 px display tracking gives 144 px capitals (13.33% of 1080)
# while keeping every single-line card under 78% of 1920 px width.
CARD_FONT_SIZE = 197
CARD_TRACKING = -3.5
WORDMARK_FONT_SIZE = 123
WORDMARK_TRACKING = -2.2


def resolve_inter_path() -> Path:
    override = os.environ.get("OPENHAMMY_FONT_PATH")
    if override:
        p = Path(override)
        if p.is_file():
            return p
        raise FileNotFoundError(f"OPENHAMMY_FONT_PATH does not exist: {p}")
    blender_bin = os.environ.get("REAV_BLENDER") or os.environ.get("BLENDER_BIN") or shutil.which("blender")
    if blender_bin:
        bp = Path(blender_bin).resolve()
        for res in (bp.parent.parent / "Resources", bp.parent / "datafiles"):
            if res.is_dir():
                matches = sorted(res.glob("**/fonts/Inter.woff2"))
                if matches:
                    return matches[-1]
    for cand in DEFAULT_BLENDER_FONT_CANDIDATES:
        p = Path(cand)
        if p.is_file():
            return p
    raise FileNotFoundError(
        "Inter.woff2 not found; set OPENHAMMY_FONT_PATH or REAV_BLENDER"
    )


@lru_cache(maxsize=32)
def load_semibold(size: int) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(str(resolve_inter_path()), size)
    font.set_variation_by_name("SemiBold")
    return font


def cap_metrics(size: int) -> tuple[int, int]:
    """Return (top_y, cap_height) from 'H' so lines centre optically on capitals."""
    font = load_semibold(size)
    bbox = font.getbbox("H")
    return bbox[1], bbox[3] - bbox[1]


def glyph_advances(text: str, size: int, tracking: float = 0.0) -> list[float]:
    """Kerning-aware cumulative x offsets for each character in text."""
    font = load_semibold(size)
    offsets: list[float] = []
    x = 0.0
    for i, ch in enumerate(text):
        offsets.append(x)
        if i + 1 < len(text):
            pair_w = font.getlength(text[i : i + 2])
            next_w = font.getlength(text[i + 1])
            x += (pair_w - next_w) + tracking
    return offsets


def measure_tracked(text: str, size: int, tracking: float = 0.0) -> tuple[float, int, int]:
    """Return (visual_width, cap_top, cap_height) for tracked text."""
    if not text:
        top, cap_h = cap_metrics(size)
        return 0.0, top, cap_h
    font = load_semibold(size)
    offsets = glyph_advances(text, size, tracking)
    first_left = font.getbbox(text[0])[0] if text[0].strip() else 0
    last_right = font.getbbox(text[-1])[2] if text[-1].strip() else font.getlength(text[-1])
    width = offsets[-1] + last_right - first_left
    top, cap_h = cap_metrics(size)
    return float(width), top, cap_h


def render_tracked_line(
    text: str,
    size: int = CARD_FONT_SIZE,
    tracking: float = CARD_TRACKING,
    char_colours: list[tuple[int, int, int]] | None = None,
    char_y_offsets: list[float] | None = None,
    char_alphas: list[float] | None = None,
    default_colour: tuple[int, int, int] = WHITE,
    glow_colour: tuple[int, int, int] | None = None,
    glow_radius: float = 18.0,
    glow_strength: float = 0.50,
    glow_chars: set[int] | None = None,
    cx: float = WIDTH / 2,
    cy: float = HEIGHT / 2,
) -> Image.Image:
    """Render one tracked line onto a transparent 1920x1080 RGBA layer, optically centred at (cx, cy)."""
    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    if not text:
        return layer
    font = load_semibold(size)
    offsets = glyph_advances(text, size, tracking)
    vis_w, cap_top, cap_h = measure_tracked(text, size, tracking)
    first_left = font.getbbox(text[0])[0] if text[0].strip() else 0
    start_x = cx - vis_w / 2.0 - first_left
    base_y = cy - (cap_top + cap_h / 2.0)

    glow_mask_layer = Image.new("L", (WIDTH, HEIGHT), 0) if glow_colour is not None else None

    for idx, ch in enumerate(text):
        if not ch.strip():
            continue
        alpha = 1.0 if char_alphas is None else float(np.clip(char_alphas[idx], 0.0, 1.0))
        if alpha <= 0.001:
            continue
        col = default_colour if char_colours is None else char_colours[idx]
        dy = 0.0 if char_y_offsets is None else char_y_offsets[idx]
        gx = start_x + offsets[idx]
        gy = base_y + dy

        # Subpixel-positioned glyph stamp via oversampled small patch for smooth motion.
        bbox = font.getbbox(ch)
        pad = 8
        pw = max(4, (bbox[2] - bbox[0]) + pad * 2)
        ph = max(4, (bbox[3] - bbox[1]) + pad * 2)
        ix = int(np.floor(gx + bbox[0])) - pad
        iy = int(np.floor(gy + bbox[1])) - pad
        fx = (gx + bbox[0] - pad) - ix
        fy = (gy + bbox[1] - pad) - iy

        mask = Image.new("L", (pw * 2, ph * 2), 0)
        font2 = load_semibold(size * 2)
        from PIL import ImageDraw

        d = ImageDraw.Draw(mask)
        d.text(
            ((pad + fx) * 2 - bbox[0] * 2, (pad + fy) * 2 - bbox[1] * 2),
            ch,
            fill=int(round(255 * alpha)),
            font=font2,
        )
        mask_1x = mask.resize((pw, ph), Image.Resampling.BILINEAR)

        colored = Image.new("RGBA", (pw, ph), (*col, 255))
        colored.putalpha(mask_1x)
        layer.alpha_composite(colored, dest=(ix, iy))

        if glow_mask_layer is not None and (glow_chars is None or idx in glow_chars):
            glow_mask_layer.paste(
                mask_1x,
                (ix, iy),
                mask_1x,
            )

    if glow_mask_layer is not None and glow_colour is not None and glow_strength > 0:
        blurred = glow_mask_layer.filter(ImageFilter.GaussianBlur(radius=glow_radius))
        arr = (np.asarray(blurred, dtype=np.float32) * glow_strength).clip(0, 255).astype(np.uint8)
        glow_rgba = np.zeros((HEIGHT, WIDTH, 4), dtype=np.uint8)
        glow_rgba[..., 0] = glow_colour[0]
        glow_rgba[..., 1] = glow_colour[1]
        glow_rgba[..., 2] = glow_colour[2]
        glow_rgba[..., 3] = arr
        under = Image.fromarray(glow_rgba, mode="RGBA")
        under.alpha_composite(layer)
        return under

    return layer


def composite_on_black(*layers: Image.Image) -> Image.Image:
    """Additive-aware screen bloom + alpha composite over pure #000000 RGB."""
    canvas = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 255))
    for layer in layers:
        if layer is not None:
            canvas.alpha_composite(layer)
    return canvas.convert("RGB")
