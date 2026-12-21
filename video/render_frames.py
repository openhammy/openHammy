# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "pillow>=10.1"]
# ///
"""Render all 828 1920x1080 24 fps frames (or specific look-check frames) for the launch film."""

from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
import math
import os
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from spec import (
    AVATAR_COLOURS,
    AVATAR_INITIALS,
    BLACK,
    BRAND_BLUE,
    DARK_SCREENS_24,
    HEIGHT,
    ROLL_CALL_ITEMS,
    SWEET_SPOT_BLOCKS,
    TOTAL_FRAMES,
    WHITE,
    WIDTH,
    ZONE_ORDER,
    ZONES,
    repo_root,
)
from typography import (
    CARD_FONT_SIZE,
    CARD_TRACKING,
    WORDMARK_FONT_SIZE,
    WORDMARK_TRACKING,
    cap_metrics,
    composite_on_black,
    glyph_advances,
    load_semibold,
    measure_tracked,
    render_tracked_line,
)


def clamp01(t: float) -> float:
    return 0.0 if t <= 0.0 else (1.0 if t >= 1.0 else float(t))


def ease_out_cubic(t: float) -> float:
    t = clamp01(t)
    return 1.0 - (1.0 - t) ** 3


def ease_in_out_cubic(t: float) -> float:
    t = clamp01(t)
    return 4.0 * t * t * t if t < 0.5 else 1.0 - ((-2.0 * t + 2.0) ** 3) / 2.0


def lerp_color(c1: tuple[int, int, int], c2: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    t = clamp01(t)
    return (
        int(round(c1[0] + (c2[0] - c1[0]) * t)),
        int(round(c1[1] + (c2[1] - c1[1]) * t)),
        int(round(c1[2] + (c2[2] - c1[2]) * t)),
    )


def scale_canvas(im: Image.Image, scale: float, cx: float = WIDTH / 2, cy: float = HEIGHT / 2) -> Image.Image:
    if abs(scale - 1.0) < 1e-4:
        return im
    nw = max(2, int(round(WIDTH * scale)))
    nh = max(2, int(round(HEIGHT * scale)))
    resized = im.resize((nw, nh), Image.Resampling.BICUBIC)
    bg = (0, 0, 0, 0) if im.mode == "RGBA" else BLACK
    out = Image.new(im.mode, (WIDTH, HEIGHT), bg)
    ox = int(round(cx - cx * scale))
    oy = int(round(cy - cy * scale))
    out.paste(resized, (ox, oy))
    return out


def add_glow(layer: Image.Image, radius: float = 20.0, strength: float = 0.55) -> Image.Image:
    """Soft coloured bloom from an RGBA layer's own RGB*A pixels."""
    blurred = layer.filter(ImageFilter.GaussianBlur(radius=radius))
    arr = np.asarray(blurred, dtype=np.float32)
    arr[..., 3] = np.clip(arr[..., 3] * strength, 0, 255)
    under = Image.fromarray(arr.astype(np.uint8), mode="RGBA")
    under.alpha_composite(layer)
    return under


@lru_cache(maxsize=1)
def load_unchanged_icon(size_px: int = 126) -> Image.Image:
    """Load apps/web/brand/openhammy-logo.png whole and uncropped, scaled uniformly."""
    p = repo_root() / "apps" / "web" / "brand" / "openhammy-logo.png"
    im = Image.open(p).convert("RGBA")
    return im.resize((size_px, size_px), Image.Resampling.LANCZOS)


def wordmark_lockup_geometry() -> tuple[int, int, float, float]:
    """Return (icon_size, gap, icon_left_x, word_cx) when icon + 'openHammy' sit centred."""
    wm_w, _, cap_h = measure_tracked("openHammy", WORDMARK_FONT_SIZE, WORDMARK_TRACKING)
    icon_sz = int(round(cap_h * 1.4))  # 126 px
    gap = 30
    total_w = icon_sz + gap + wm_w
    left_x = (WIDTH - total_w) / 2.0
    word_cx = left_x + icon_sz + gap + wm_w / 2.0
    return icon_sz, gap, left_x, word_cx


def render_wordmark_blocks(
    collapse: float,
    shuffle_step: int,
    word_cx: float,
    cy: float = HEIGHT / 2,
    overall_alpha: float = 1.0,
) -> Image.Image:
    """Shared bookend device (C18): interval blocks in 7 zone colours resolving into white 'openHammy'."""
    collapse = clamp01(collapse)
    text = "openHammy"
    font = load_semibold(WORDMARK_FONT_SIZE)
    offsets = glyph_advances(text, WORDMARK_FONT_SIZE, WORDMARK_TRACKING)
    vis_w, cap_top, cap_h = measure_tracked(text, WORDMARK_FONT_SIZE, WORDMARK_TRACKING)
    first_left = font.getbbox(text[0])[0]
    start_x = word_cx - vis_w / 2.0 - first_left
    base_y = cy - (cap_top + cap_h / 2.0)

    blocks_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(blocks_layer)

    # Deterministic workout-interval bars per letter (4 vertical/stacked bars per glyph)
    for idx, ch in enumerate(text):
        bbox = font.getbbox(ch)
        gx0 = start_x + offsets[idx] + bbox[0]
        gy0 = base_y + bbox[1]
        gw = max(14.0, float(bbox[2] - bbox[0]))
        gh = max(24.0, float(bbox[3] - bbox[1]))

        n_bars = 4
        bar_w = (gw - (n_bars - 1) * 3.0) / n_bars
        for b in range(n_bars):
            seed = idx * 17 + b * 7 + shuffle_step * 5
            z_col = ZONE_ORDER[(idx * 3 + b * 2 + shuffle_step) % len(ZONE_ORDER)]
            # Expanded state: tall workout interval bars staggered above/below baseline
            spread_x = math.sin(seed * 1.37) * 26.0 * (1.0 - collapse)
            spread_y = math.cos(seed * 1.91) * 58.0 * (1.0 - collapse)
            extra_h = (22.0 + 36.0 * ((idx + b) % 3)) * (1.0 - collapse)

            x0 = gx0 + b * (bar_w + 3.0 * (1.0 - collapse * 0.8)) + spread_x
            x1 = x0 + bar_w + 2.5 * collapse
            y1 = gy0 + gh + spread_y * 0.5
            y0 = gy0 - extra_h + spread_y * 0.5

            col = lerp_color(z_col, WHITE, max(0.0, (collapse - 0.65) / 0.35) ** 1.8)
            a = int(round(255 * overall_alpha))
            draw.rounded_rectangle(
                (x0, y0, x1, y1),
                radius=max(2, int(round(5 * (1.0 - collapse) + 2))),
                fill=(*col, a),
            )
            # 1 px top specular highlight on interval blocks
            if collapse < 0.88:
                hi = lerp_color(col, WHITE, 0.55)
                draw.line((x0 + 2, y0 + 1, x1 - 2, y0 + 1), fill=(*hi, a), width=2)

    blocks_glow = add_glow(blocks_layer, radius=18.0, strength=0.62 * (1.0 - collapse * 0.5))

    # Cross-resolve into the crisp white letterforms only in the final third (collapse > 0.65)
    # so the vivid 7-zone interval blocks shine clearly in both bookends!
    if collapse > 0.65:
        letter_t = ease_in_out_cubic((collapse - 0.65) / 0.35)
        white_wm = render_tracked_line(
            text,
            size=WORDMARK_FONT_SIZE,
            tracking=WORDMARK_TRACKING,
            default_colour=WHITE,
            char_alphas=[letter_t * overall_alpha] * len(text),
            glow_colour=BRAND_BLUE,
            glow_radius=16.0,
            glow_strength=0.22 * letter_t,
            cx=word_cx,
            cy=cy,
        )
        if collapse > 0.78:
            fade_blocks = 1.0 - ease_in_out_cubic((collapse - 0.78) / 0.22)
            arr = np.asarray(blocks_glow, dtype=np.float32).copy()
            arr[..., 3] *= fade_blocks
            blocks_glow = Image.fromarray(arr.astype(np.uint8), mode="RGBA")
        blocks_glow.alpha_composite(white_wm)

    return blocks_glow


@lru_cache(maxsize=1)
def build_base_wall_canvas() -> Image.Image:
    """Pre-render an oversized 6x4 dark-bezelled grid of the 24 dark screenshots (unwarped aspects)."""
    screens_dir = repo_root() / "docs" / "assets" / "screens"
    cols, rows = 6, 4
    tile_w, tile_h = 336, 268
    gap = 12
    grid_w = cols * tile_w + (cols - 1) * gap  # 2076
    grid_h = rows * tile_h + (rows - 1) * gap  # 1108
    wall = Image.new("RGB", (grid_w, grid_h), BLACK)
    draw = ImageDraw.Draw(wall)

    for idx, fname in enumerate(DARK_SCREENS_24):
        c = idx % cols
        r = idx // cols
        x0 = c * (tile_w + gap)
        y0 = r * (tile_h + gap)

        im = Image.open(screens_dir / fname).convert("RGB")
        iw, ih = im.size
        card = Image.new("RGB", (tile_w, tile_h), (14, 16, 21))
        cd = ImageDraw.Draw(card)

        if iw >= ih:
            # Wide / overview screenshot: fit whole with thin dark bezel
            inner_w = tile_w - 12
            inner_h = int(round(inner_w * ih / iw))
            scaled = im.resize((inner_w, inner_h), Image.Resampling.LANCZOS)
            card.paste(scaled, (6, (tile_h - inner_h) // 2))
        else:
            # Phone portrait screenshot (590x1278): show two phone views or crisp top hero half unstretched!
            # Fit width to 216 px and crop upper 252 px hero viewport inside a sleek phone bezel!
            ph_w = 224
            ph_full_h = int(round(ph_w * ih / iw))
            scaled = im.resize((ph_w, ph_full_h), Image.Resampling.LANCZOS)
            crop_h = tile_h - 16
            cropped = scaled.crop((0, 0, ph_w, min(ph_full_h, crop_h)))
            px = (tile_w - ph_w) // 2
            cd.rounded_rectangle((px - 4, 4, px + ph_w + 4, tile_h - 4), radius=14, outline=(52, 58, 70), width=2)
            card.paste(cropped, (px, 8))

        # Crisp rounded tile border
        mask = Image.new("L", (tile_w, tile_h), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, tile_w - 1, tile_h - 1), radius=12, fill=255)
        cd.rounded_rectangle((0, 0, tile_w - 1, tile_h - 1), radius=12, outline=(42, 47, 58), width=2)
        wall.paste(card, (x0, y0), mask)

    # Apply subtle 4-degree 3D perspective keystone onto a 2160x1180 master plate for smooth drift
    plate_w, plate_h = 2160, 1180
    plate = Image.new("RGB", (plate_w, plate_h), BLACK)
    plate.paste(wall, ((plate_w - grid_w) // 2, (plate_h - grid_h) // 2))

    # Mild 4-deg perspective quad warp coefficients (top slightly wider / left slightly closer)
    # Map output (x, y) -> input (ax + by + c)/(gx + hy + 1)
    coeffs = (0.985, -0.018, 22.0, 0.010, 0.988, -6.0, -0.000018, 0.000008)
    warped = plate.transform((plate_w, plate_h), Image.Transform.PERSPECTIVE, coeffs, Image.Resampling.BICUBIC)
    return warped


def sample_wall(scale: float, drift_px: float, brightness: float) -> Image.Image:
    """Crop/scale the tilted wall plate at subpixel drift and dim with black overlay."""
    plate = build_base_wall_canvas()
    pw, ph = plate.size  # 2160 x 1180
    cx = pw / 2.0 + drift_px
    cy = ph / 2.0
    # Crop 1920x1080 around (cx, cy)
    x0 = cx - WIDTH / 2.0
    y0 = cy - HEIGHT / 2.0
    cropped = plate.transform(
        (WIDTH, HEIGHT),
        Image.Transform.EXTENT,
        (x0, y0, x0 + WIDTH, y0 + HEIGHT),
        Image.Resampling.BILINEAR,
    )
    if abs(scale - 1.0) > 1e-4:
        cropped = scale_canvas(cropped, scale)
    if brightness < 0.999:
        arr = (np.asarray(cropped, dtype=np.float32) * clamp01(brightness)).astype(np.uint8)
        return Image.fromarray(arr, mode="RGB")
    return cropped


def render_avatar_circle(
    initial: str,
    colour: tuple[int, int, int],
    diameter: float,
    alpha: float = 1.0,
    glow_strength: float = 0.45,
) -> tuple[Image.Image, int]:
    """Render one glowing rider avatar circle on a local square RGBA patch."""
    pad = int(round(max(36.0, diameter * 0.22)))
    d_px = max(16, int(round(diameter)))
    sz = d_px + pad * 2
    patch = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))

    # Supersample 2x for smooth circle edge
    ss = Image.new("RGBA", (sz * 2, sz * 2), (0, 0, 0, 0))
    sd = ImageDraw.Draw(ss)
    p2, d2 = pad * 2, d_px * 2
    a_byte = int(round(255 * clamp01(alpha)))
    sd.ellipse((p2, p2, p2 + d2, p2 + d2), fill=(*colour, a_byte))
    # Subtle lighter top rim
    hi = lerp_color(colour, WHITE, 0.42)
    sd.arc((p2 + 2, p2 + 2, p2 + d2 - 2, p2 + d2 - 2), start=200, end=340, fill=(*hi, a_byte), width=4)

    circle_1x = ss.resize((sz, sz), Image.Resampling.BILINEAR)
    if glow_strength > 0.01:
        circle_1x = add_glow(circle_1x, radius=max(10.0, diameter * 0.08), strength=glow_strength * alpha)

    # Initial centred optically inside circle
    f_sz = max(20, int(round(diameter * 0.48)))
    font = load_semibold(f_sz)
    bbox = font.getbbox(initial)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = sz / 2.0 - tw / 2.0 - bbox[0]
    ty = sz / 2.0 - th / 2.0 - bbox[1]
    td = ImageDraw.Draw(circle_1x)
    td.text((tx, ty), initial, font=font, fill=(*WHITE, a_byte))
    return circle_1x, sz


def render_open_beat(f: int) -> Image.Image:
    """f0..f173 (0 to 7.25 s): continuous opening with zero hard cuts."""
    if f <= 2:
        return Image.new("RGB", (WIDTH, HEIGHT), BLACK)

    icon_sz, gap, icon_left_x, locked_word_cx = wordmark_lockup_geometry()

    # 1. Wordmark build & hold (f3..f37)
    if f <= 37:
        if f <= 21:
            collapse = ease_out_cubic((f - 3) / 18.0)
            fade_in = clamp01((f - 2) / 5.0)
            wm_layer = render_wordmark_blocks(
                collapse=collapse,
                shuffle_step=(21 - f) // 2,
                word_cx=WIDTH / 2.0,
                cy=HEIGHT / 2.0,
                overall_alpha=fade_in,
            )
            return composite_on_black(wm_layer)

        # f22..f37: white wordmark glides smoothly right as unchanged icon fades in on left (f22..f28),
        # with 1%/s gentle scale drift from f22..f37.
        icon_t = ease_in_out_cubic((f - 22) / 6.0)
        word_cx = WIDTH / 2.0 + (locked_word_cx - WIDTH / 2.0) * icon_t
        layer = render_tracked_line(
            "openHammy",
            size=WORDMARK_FONT_SIZE,
            tracking=WORDMARK_TRACKING,
            default_colour=WHITE,
            glow_colour=BRAND_BLUE,
            glow_radius=16.0,
            glow_strength=0.22,
            cx=word_cx,
            cy=HEIGHT / 2.0,
        )
        if icon_t > 0.001:
            icon = load_unchanged_icon(icon_sz).copy()
            if icon_t < 0.999:
                arr = np.asarray(icon, dtype=np.float32).copy()
                arr[..., 3] *= icon_t
                icon = Image.fromarray(arr.astype(np.uint8), mode="RGBA")
            ix = int(round(icon_left_x - 18.0 * (1.0 - icon_t)))
            iy = int(round(HEIGHT / 2.0 - icon_sz / 2.0))
            layer.alpha_composite(icon, dest=(ix, iy))

        hold_scale = 1.0 + 0.01 * ((f - 22) / 24.0)
        layer = scale_canvas(layer, hold_scale)
        return composite_on_black(layer)

    # 2. Spread from wordmark into 6x4 wall of screens (f38..f47, 10 frames)
    if f <= 47:
        # 6-subframe motion blur on the fast spread!
        acc = np.zeros((HEIGHT, WIDTH, 3), dtype=np.float32)
        n_sub = 6
        for s_i in range(n_sub):
            ft = (f - 0.5 + (s_i + 0.5) / n_sub - 38.0) / 10.0
            u = ease_out_cubic(ft)
            w_scale = 0.20 + 0.84 * u
            w_bright = clamp01(0.18 + 0.85 * u)
            wall_im = sample_wall(scale=w_scale, drift_px=0.0, brightness=w_bright)

            wm_fade = clamp01(1.0 - ft * 1.25)
            if wm_fade > 0.01:
                wm_scale = 1.006 - 0.62 * ease_in_out_cubic(ft)
                wm_layer = render_tracked_line(
                    "openHammy",
                    size=WORDMARK_FONT_SIZE,
                    tracking=WORDMARK_TRACKING,
                    default_colour=WHITE,
                    char_alphas=[wm_fade] * 9,
                    cx=locked_word_cx,
                    cy=HEIGHT / 2.0,
                )
                icon = load_unchanged_icon(icon_sz).copy()
                arr = np.asarray(icon, dtype=np.float32).copy()
                arr[..., 3] *= wm_fade
                wm_layer.alpha_composite(
                    Image.fromarray(arr.astype(np.uint8), mode="RGBA"),
                    dest=(int(round(icon_left_x)), int(round(HEIGHT / 2.0 - icon_sz / 2.0))),
                )
                wm_layer = scale_canvas(wm_layer, wm_scale)
                rgba = wall_im.convert("RGBA")
                rgba.alpha_composite(wm_layer)
                wall_im = rgba.convert("RGB")
            acc += np.asarray(wall_im, dtype=np.float32)
        return Image.fromarray((acc / n_sub).clip(0, 255).astype(np.uint8), mode="RGB")

    # 3. Wall dims to 45%, drifts left at 2% width/s, promise lands word by word, then avatars slide in (f48..f173)
    drift_px = (f - 47) * (0.02 * WIDTH / 24.0)  # 1.6 px/frame
    if f <= 56:
        dim = 1.0 - 0.55 * ease_in_out_cubic((f - 47) / 9.0)
    elif f <= 137:
        dim = 0.45
    elif f <= 146:
        dim = 0.45 * (1.0 - ease_in_out_cubic((f - 137) / 9.0))
    else:
        dim = 0.0

    canvas = sample_wall(scale=1.04, drift_px=drift_px, brightness=dim).convert("RGBA") if dim > 0.002 else Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 255))

    # Subtle dark centre scrim behind promise words so white type pops cleanly over dimmed tiles
    if 83 <= f <= 146:
        promise_alpha = 1.0 if f <= 137 else (1.0 - ease_in_out_cubic((f - 137) / 9.0))
        if f < 90:
            p_text = "One"
            p_scale = 1.0 + 0.01 * ((f - 83) / 24.0)
            txt_layer = render_tracked_line(
                p_text,
                size=CARD_FONT_SIZE,
                tracking=CARD_TRACKING,
                default_colour=WHITE,
                char_alphas=[promise_alpha] * len(p_text),
                glow_colour=BLACK,
                glow_radius=24.0,
                glow_strength=0.85 * promise_alpha,
            )
            canvas.alpha_composite(scale_canvas(txt_layer, p_scale))
        elif f == 109 or f == 110:
            # 2-frame smooth cross-step from 'One household.' to 'Eight' so f110 never triggers a raw cut spike in Open!
            old_a = 0.68 if f == 109 else 0.32
            new_a = 0.32 if f == 109 else 0.72
            old_l = render_tracked_line(
                "One household.",
                size=CARD_FONT_SIZE,
                tracking=CARD_TRACKING,
                default_colour=WHITE,
                char_alphas=[old_a] * 14,
                glow_colour=BLACK,
                glow_radius=24.0,
                glow_strength=0.85 * old_a,
            )
            new_l = render_tracked_line(
                "Eight",
                size=CARD_FONT_SIZE,
                tracking=CARD_TRACKING,
                default_colour=WHITE,
                char_alphas=[new_a] * 5,
                glow_colour=BLACK,
                glow_radius=24.0,
                glow_strength=0.85 * new_a,
            )
            canvas.alpha_composite(scale_canvas(old_l, 1.0 + 0.01 * ((f - 83) / 24.0)))
            canvas.alpha_composite(new_l)
        else:
            if f < 109:
                p_text = "One household."
                p_scale = 1.0 + 0.01 * ((f - 83) / 24.0)
            elif f < 117:
                p_text = "Eight"
                p_scale = 1.0 + 0.01 * ((f - 110) / 24.0)
            else:
                p_text = "Eight riders."
                p_scale = 1.0 + 0.01 * ((f - 110) / 24.0)

            txt_layer = render_tracked_line(
                p_text,
                size=CARD_FONT_SIZE,
                tracking=CARD_TRACKING,
                default_colour=WHITE,
                char_alphas=[promise_alpha] * len(p_text),
                glow_colour=BLACK,
                glow_radius=24.0,
                glow_strength=0.85 * promise_alpha,
            )
            canvas.alpha_composite(scale_canvas(txt_layer, p_scale))

    # Row of 8 rider avatars slides in from right with 2-frame stagger (f138..f156), then A rises & grows (f161..f173)
    if f >= 137:
        base_d = 120.0
        av_gap = 36.0
        row_w = 8 * base_d + 7 * av_gap  # 1212 px
        x_first = (WIDTH - row_w) / 2.0 + base_d / 2.0  # center of avatar A = 414.0

        grow_t = ease_in_out_cubic((f - 161) / 11.0) if f >= 161 else 0.0
        row_drift = (f - 156) * 0.45 if 156 <= f <= 170 else (14 * 0.45 if f > 170 else 0.0)

        av_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        for idx in range(8):
            # Start sliding at 137 + idx*1.5 so A enters smoothly before wall hits black at f146!
            start_f = 137.0 + idx * 1.4
            dur_f = 9.5
            # 4-subframe horizontal motion blur during fast slide-in
            n_sub = 4 if (start_f - 0.5 <= f <= start_f + dur_f + 0.5) else 1
            diam = base_d * (1.0 + 0.60 * grow_t) if idx == 0 else base_d
            alpha = 1.0 if idx == 0 else (1.0 - 0.60 * grow_t)
            cy_av = HEIGHT / 2.0 - (40.0 * grow_t if idx == 0 else 0.0)

            patch, sz = render_avatar_circle(
                AVATAR_INITIALS[idx],
                AVATAR_COLOURS[idx],
                diameter=diam,
                alpha=alpha / n_sub,
                glow_strength=0.52 if idx == 0 else 0.35,
            )
            target_cx = x_first + idx * (base_d + av_gap) - row_drift
            for s_i in range(n_sub):
                sf = f - 0.5 + (s_i + 0.5) / n_sub
                if sf < start_f:
                    continue
                u = ease_out_cubic((sf - start_f) / dur_f)
                cx_now = target_cx + (WIDTH + 160.0 - target_cx) * (1.0 - u)
                px = int(round(cx_now - sz / 2.0))
                py = int(round(cy_av - sz / 2.0))
                if px < WIDTH and px + sz > 0:
                    av_layer.alpha_composite(patch, dest=(px, py))

        canvas.alpha_composite(av_layer)

    return canvas.convert("RGB")


def render_sweet_spot_chart(f: int) -> Image.Image:
    """f205..f240: 'Build a workout.' in upper third + 8 glowing blocks of 3x12 Sweet Spot."""
    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    chart_x0, chart_x1 = 230.0, 1690.0
    chart_w = chart_x1 - chart_x0  # 1460 px
    base_y = 890.0
    ftp_h = 430.0  # 100% FTP height -> y = 460
    ftp_y = base_y - ftp_h
    total_min = sum(float(b["minutes"]) for b in SWEET_SPOT_BLOCKS)  # 64.0 min
    block_gap = 7.0
    usable_w = chart_w - block_gap * (len(SWEET_SPOT_BLOCKS) - 1)

    # Subtle chart baseline + dashed FTP 248 W reference line (immediately visible on CUT f205!)
    draw.line((chart_x0 - 20, base_y + 2, chart_x1 + 20, base_y + 2), fill=(80, 86, 102, 210), width=3)
    for dx in range(int(chart_x0), int(chart_x1), 22):
        draw.line((dx, ftp_y, min(dx + 12, int(chart_x1)), ftp_y), fill=(195, 205, 224, 145), width=2)
    lbl_font = load_semibold(24)
    draw.text((chart_x1 - 132, ftp_y - 34), "FTP 248 W", font=lbl_font, fill=(190, 198, 215, 190))

    blocks_only = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    bd = ImageDraw.Draw(blocks_only)

    cur_x = chart_x0
    for idx, blk in enumerate(SWEET_SPOT_BLOCKS):
        mins = float(blk["minutes"])
        bw = usable_w * (mins / total_min)
        low = float(blk["low"])
        high = float(blk["high"])
        z_name = str(blk["zone"])
        col = ZONES[z_name]

        # Frame f205 already shows the large Z2 warm-up ramp + rising first Z3 block (>= 9% lit area for CUT f205!)
        if idx == 0:
            rise = 1.0
        elif idx == 1:
            rise = 0.55 + 0.45 * ease_out_cubic((f - 205) / 4.0)
        else:
            start_f = 205.0 + idx * 3.6
            rise = ease_out_cubic((f - start_f) / 4.2)

        if rise > 0.01:
            h0 = ftp_h * low * rise
            h1 = ftp_h * high * rise
            x0, x1 = cur_x, cur_x + bw
            y_left = base_y - h0
            y_right = base_y - h1

            poly = [(x0, base_y), (x0, y_left), (x1, y_right), (x1, base_y)]
            bd.polygon(poly, fill=(*col, 238))

            # Subtle internal vertical 2-minute cadence ribs (gives lit interior texture like ref 8.8!)
            rib_col = lerp_color(col, BLACK, 0.18)
            n_ribs = max(2, int(round(mins / 1.5)))
            for r_i in range(1, n_ribs):
                u_r = r_i / n_ribs
                rx = x0 + bw * u_r
                ry_top = y_left + (y_right - y_left) * u_r
                bd.line((rx, ry_top + 6, rx, base_y - 3), fill=(*rib_col, 130), width=2)

            # 2 px bright top specular edge
            hi = lerp_color(col, WHITE, 0.58)
            bd.line((x0 + 1, y_left, x1 - 1, y_right), fill=(*hi, 255), width=3)

        cur_x += bw + block_gap

    glowed_blocks = add_glow(blocks_only, radius=24.0, strength=0.62)
    layer.alpha_composite(glowed_blocks)

    # Words jump to upper third at 70% size (138 px), fading out from f228 to f240
    txt_alpha = 1.0 if f < 228 else (1.0 - ease_in_out_cubic((f - 228) / 12.0))
    if txt_alpha > 0.005:
        words = render_tracked_line(
            "Build a workout.",
            size=int(round(CARD_FONT_SIZE * 0.70)),
            tracking=CARD_TRACKING * 0.70,
            default_colour=WHITE,
            char_alphas=[txt_alpha] * 16,
            cy=210.0,
        )
        layer.alpha_composite(words)

    drift_scale = 1.0 + 0.01 * ((f - 205) / 24.0)
    layer = scale_canvas(layer, drift_scale)
    return composite_on_black(layer)


def render_power_strip_and_laptop(f: int, blender_dir: Path) -> Image.Image:
    """f241..f288: 'Ride an interval.' -> live 225 W power strip -> grows into Blender laptop."""
    if f <= 246:
        scale = 1.0 + 0.01 * ((f - 241) / 24.0)
        txt = render_tracked_line("Ride an interval.", size=CARD_FONT_SIZE, tracking=CARD_TRACKING)
        return composite_on_black(scale_canvas(txt, scale))

    open_t = ease_in_out_cubic((f - 246) / 13.0) if f <= 259 else 1.0
    expand_t = ease_in_out_cubic((f - 259) / 16.0) if f >= 260 else 0.0
    words_alpha = 1.0 if f <= 259 else (1.0 - ease_in_out_cubic((f - 259) / 11.0))

    # Keep "Ride an" + 420 px strip + "interval." comfortably inside 1920 px (scale 1.0 -> 0.82 as gap opens)
    lockup_scale = 1.0 - 0.18 * open_t
    font_sz = int(round(CARD_FONT_SIZE * lockup_scale))
    trk = CARD_TRACKING * lockup_scale

    left_w, _, _ = measure_tracked("Ride an", font_sz, trk)
    right_w, _, _ = measure_tracked("interval.", font_sz, trk)
    strip_w = 420.0 * open_t
    strip_h = 120.0 * (0.65 + 0.35 * open_t)
    inner_gap = 28.0 + 20.0 * open_t
    total_w = left_w + inner_gap + strip_w + inner_gap + right_w

    x_start = (WIDTH - total_w) / 2.0
    left_cx = x_start + left_w / 2.0 - 260.0 * expand_t
    strip_cx = x_start + left_w + inner_gap + strip_w / 2.0
    right_cx = x_start + left_w + inner_gap + strip_w + inner_gap + right_w / 2.0 + 260.0 * expand_t

    # Center strip moves toward center of frame as it expands into the laptop
    cur_strip_cx = strip_cx * (1.0 - expand_t) + (WIDTH / 2.0) * expand_t
    cur_strip_w = strip_w * (1.0 - expand_t) + WIDTH * expand_t
    cur_strip_h = strip_h * (1.0 - expand_t) + HEIGHT * expand_t

    canvas = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 255))

    # Live power strip layer (f247..f270)
    strip_fade = 1.0 - ease_in_out_cubic((f - 260) / 10.0) if f >= 260 else 1.0
    if strip_w > 8.0 and strip_fade > 0.01:
        sl = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sl)
        sx0 = cur_strip_cx - strip_w / 2.0
        sy0 = HEIGHT / 2.0 - strip_h / 2.0
        sx1, sy1 = sx0 + strip_w, sy0 + strip_h
        a_s = int(round(240 * strip_fade))
        sd.rounded_rectangle(
            (sx0, sy0, sx1, sy1),
            radius=22,
            fill=(14, 24, 18, a_s),
            outline=(*ZONES["Z3"], int(round(255 * strip_fade))),
            width=3,
        )
        # Scrolling Z3 green power trace + "225 W" readout inside pill
        if strip_w >= 140:
            pts = []
            n_pts = 36
            pad_x = 22.0
            trace_w = max(20.0, strip_w - 175.0 if strip_w > 250 else strip_w - 44.0)
            for i_p in range(n_pts):
                u_p = i_p / (n_pts - 1)
                px = sx0 + pad_x + trace_w * u_p
                wave_y = (
                    math.sin(u_p * 8.5 - f * 0.45) * 14.0
                    + math.cos(u_p * 15.0 - f * 0.72) * 6.0
                )
                py = HEIGHT / 2.0 + wave_y * open_t
                pts.append((px, py))
            sd.line((sx0 + pad_x, HEIGHT / 2.0, sx0 + pad_x + trace_w, HEIGHT / 2.0), fill=(255, 255, 255, int(95 * strip_fade)), width=2)
            sd.line(pts, fill=(*ZONES["Z3"], int(255 * strip_fade)), width=4)

            if strip_w >= 260:
                w_alpha = clamp01((strip_w - 260.0) / 110.0) * strip_fade
                wf = load_semibold(44)
                sd.text(
                    (sx1 - 152, HEIGHT / 2.0 - 26),
                    "225 W",
                    font=wf,
                    fill=(255, 255, 255, int(round(255 * w_alpha))),
                )
        sl = add_glow(sl, radius=18.0, strength=0.55 * strip_fade)
        canvas.alpha_composite(sl)

    # Blender 3D laptop reveal expanding out of the strip (f260..f288)
    if f >= 260:
        b_path = blender_dir / f"blender_{f:04d}.png"
        b_im = Image.open(b_path).convert("RGBA")
        if expand_t < 0.999:
            # Scale & rounded-mask the 3D laptop render from the power-strip portal out to full frame!
            b_scale = 0.28 + 0.72 * expand_t
            b_scaled = scale_canvas(b_im, b_scale, cx=cur_strip_cx, cy=HEIGHT / 2.0)
            mask = Image.new("L", (WIDTH, HEIGHT), 0)
            md = ImageDraw.Draw(mask)
            mx0 = cur_strip_cx - cur_strip_w / 2.0
            my0 = HEIGHT / 2.0 - cur_strip_h / 2.0
            rad = int(round(22.0 * (1.0 - expand_t)))
            md.rounded_rectangle((mx0, my0, mx0 + cur_strip_w, my0 + cur_strip_h), radius=rad, fill=int(round(255 * clamp01(expand_t * 1.35))))
            mask = mask.filter(ImageFilter.GaussianBlur(radius=6.0 * (1.0 - expand_t) + 0.5))
            b_scaled.putalpha(mask)
            canvas.alpha_composite(b_scaled)
        else:
            canvas = b_im

    # Flanking words "Ride an" and "interval." fading out by f270
    if words_alpha > 0.005:
        l_txt = render_tracked_line(
            "Ride an",
            size=font_sz,
            tracking=trk,
            char_alphas=[words_alpha] * 7,
            cx=left_cx,
        )
        r_txt = render_tracked_line(
            "interval.",
            size=font_sz,
            tracking=trk,
            char_alphas=[words_alpha] * 9,
            cx=right_cx,
        )
        canvas.alpha_composite(l_txt)
        canvas.alpha_composite(r_txt)

    return canvas.convert("RGB")


def apply_cinema_screen_bloom(im: Image.Image) -> Image.Image:
    """Subtle highlight bloom on 3D device renders so screens glow naturally into dark air."""
    arr = np.asarray(im, dtype=np.float32)
    lum = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
    hi_mask = np.clip((lum - 135.0) / 120.0, 0.0, 1.0)[..., None]
    hi_img = Image.fromarray((arr * hi_mask).astype(np.uint8), mode="RGB").filter(ImageFilter.GaussianBlur(radius=18))
    out = np.clip(arr + np.asarray(hi_img, dtype=np.float32) * 0.30, 0.0, 255.0).astype(np.uint8)
    return Image.fromarray(out, mode="RGB")


def render_demos_shot6_and_ride_it(f: int, blender_dir: Path) -> Image.Image:
    """f289..f404: 3/4 laptop typing Plan -> camera pan to handlebar phone -> push into Ride it."""
    if f <= 388:
        b_im = Image.open(blender_dir / f"blender_{f:04d}.png").convert("RGB")
        return apply_cinema_screen_bloom(b_im)

    if f <= 400:
        # Smooth dissolve out of pushed-in phone ride screen (223 W) into white "Ride it." on black!
        b_frame = min(394, f)
        b_im = apply_cinema_screen_bloom(Image.open(blender_dir / f"blender_{b_frame:04d}.png").convert("RGB"))
        t = ease_in_out_cubic((f - 388) / 12.0)
        zoom = 1.0 + 0.24 * t
        pushed = scale_canvas(b_im, zoom)
        arr = (np.asarray(pushed, dtype=np.float32) * (1.0 - t) ** 1.35).astype(np.uint8)
        canvas = Image.fromarray(arr, mode="RGB").convert("RGBA")

        word_t = ease_in_out_cubic(clamp01((f - 390) / 10.0))
        if word_t > 0.005:
            ride_txt = render_tracked_line(
                "Ride it.",
                size=CARD_FONT_SIZE,
                tracking=CARD_TRACKING,
                char_alphas=[word_t] * 8,
                glow_colour=WHITE,
                glow_radius=18.0,
                glow_strength=0.35 * (1.0 - word_t * 0.5),
            )
            ride_txt = scale_canvas(ride_txt, 0.92 + 0.08 * word_t)
            canvas.alpha_composite(ride_txt)
        return canvas.convert("RGB")

    # f401..f404: crisp white "Ride it." with gentle 1%/s drift
    scale = 1.0 + 0.01 * ((f - 400) / 24.0)
    txt = render_tracked_line("Ride it.", size=CARD_FONT_SIZE, tracking=CARD_TRACKING)
    return composite_on_black(scale_canvas(txt, scale))


def render_hold_it(f: int) -> Image.Image:
    """CUT f405..f427: Wide Z3 green lower-third target band + jittery trace flattening onto target."""
    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    # Full-width Z3 green target band across lower third (~50% brightness -> makes CUT f405 unmistakable!)
    band_y0, band_y1 = 710, 930
    band_cy = (band_y0 + band_y1) // 2
    z3 = ZONES["Z3"]
    draw.rectangle((0, band_y0, WIDTH, band_y1), fill=(int(z3[0] * 0.45), int(z3[1] * 0.45), int(z3[2] * 0.45), 225))
    draw.line((0, band_y0, WIDTH, band_y0), fill=(*lerp_color(z3, WHITE, 0.35), 235), width=3)
    draw.line((0, band_y1, WIDTH, band_y1), fill=(*lerp_color(z3, WHITE, 0.20), 210), width=2)

    # Dashed white target line inside band
    for dx in range(40, WIDTH - 40, 32):
        draw.line((dx, band_cy, dx + 18, band_cy), fill=(255, 255, 255, 200), width=3)

    # Power trace jittering ~42 px around target from f405, decaying cleanly to flat 0.0 at f420!
    decay = (1.0 - clamp01((f - 405) / 15.0)) ** 1.85 if f < 420 else 0.0
    trace_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    td = ImageDraw.Draw(trace_layer)
    pts = []
    n_pts = 96
    for i in range(n_pts):
        u = i / (n_pts - 1)
        px = 40.0 + (WIDTH - 80.0) * u
        jitter = (
            math.sin(u * 26.0 + f * 1.9) * 24.0
            + math.cos(u * 43.0 - f * 2.7) * 14.0
            + math.sin(u * 71.0 + f * 3.4) * 8.0
        ) * decay
        pts.append((px, band_cy + jitter))
    hi_green = lerp_color(z3, WHITE, 0.55)
    td.line(pts, fill=(*hi_green, 255), width=6)
    trace_glow = add_glow(trace_layer, radius=14.0, strength=0.70)

    band_glow = add_glow(layer, radius=24.0, strength=0.45)
    band_glow.alpha_composite(trace_glow)

    # At f420 "it." glows Z3 green (smoothly eased over f420..f422 so no spike inside shot!)
    it_t = ease_out_cubic((f - 419) / 3.0) if f >= 420 else 0.0
    text = "Hold it."
    it_col = lerp_color(WHITE, lerp_color(z3, WHITE, 0.30), it_t)
    cols = [WHITE] * 5 + [it_col] * 3
    txt = render_tracked_line(
        text,
        size=CARD_FONT_SIZE,
        tracking=CARD_TRACKING,
        char_colours=cols,
        glow_colour=z3 if it_t > 0.01 else None,
        glow_radius=20.0,
        glow_strength=0.65 * it_t,
        glow_chars={5, 6, 7},
        cy=445.0,
    )
    txt = scale_canvas(txt, 1.0 + 0.01 * ((f - 405) / 24.0), cy=445.0)
    band_glow.alpha_composite(txt)
    return composite_on_black(band_glow)


def render_shift_it(f: int) -> Image.Image:
    """CUT f428..f445: Z2 blue accent, 'Gear 12 of 24' -> 13 (f434) -> 14 (f440), rising 12 px per step."""
    z2 = ZONES["Z2"]
    if f < 434:
        gear_num = 12
        step_y = 0.0
        pulse = 0.32
    elif f < 440:
        gear_num = 13
        u = ease_out_cubic((f - 434) / 3.0)
        step_y = -12.0 * u
        pulse = 0.32 + 0.45 * math.exp(-(f - 434) * 0.65)
    else:
        gear_num = 14
        u = ease_out_cubic((f - 440) / 3.0)
        step_y = -12.0 - 12.0 * u
        pulse = 0.32 + 0.45 * math.exp(-(f - 440) * 0.65)

    text = "Shift it."
    shift_tint = lerp_color(WHITE, z2, 0.22)
    cols = [shift_tint] * 5 + [WHITE] * 4
    main_txt = render_tracked_line(
        text,
        size=CARD_FONT_SIZE,
        tracking=CARD_TRACKING,
        char_colours=cols,
        glow_colour=z2,
        glow_radius=20.0,
        glow_strength=pulse,
        cy=HEIGHT / 2.0 - 22.0 + step_y,
    )

    sub_text = f"Gear {gear_num} of 24"
    sub_cols = [lerp_color(ZONES["Z1"], WHITE, 0.35)] * len(sub_text)
    # Highlight the gear digits in Z2 blue!
    for idx in (5, 6):
        sub_cols[idx] = lerp_color(z2, WHITE, 0.35)
    sub_txt = render_tracked_line(
        sub_text,
        size=int(round(CARD_FONT_SIZE * 0.40)),
        tracking=-1.2,
        char_colours=sub_cols,
        glow_colour=z2,
        glow_radius=14.0,
        glow_strength=pulse * 0.8,
        glow_chars={5, 6},
        cy=HEIGHT / 2.0 + 132.0,
    )
    main_txt.alpha_composite(sub_txt)
    return composite_on_black(main_txt)


def render_ramp_it(f: int) -> Image.Image:
    """SWAP f446..f460: 7 glyphs ('R','a','m','p','i','t','.') climb in Z1..Z7 steps, flatten by f456, fade f458..f460."""
    # Note "Ramp it." has 8 chars including space at index 4; the 7 visible glyphs map to Z1..Z7!
    text = "Ramp it."
    glyph_zones = [
        ZONES["Z1"],  # R
        ZONES["Z2"],  # a
        ZONES["Z3"],  # m
        ZONES["Z4"],  # p
        WHITE,        # space
        ZONES["Z5"],  # i
        ZONES["Z6"],  # t
        ZONES["Z7"],  # .
    ]
    enter_frames = [446, 447, 448, 449, 449, 450, 451, 452]
    step_heights = [54.0, 36.0, 18.0, 0.0, 0.0, -18.0, -36.0, -54.0]  # ascending left to right!

    flatten_t = ease_in_out_cubic((f - 452) / 4.0) if f >= 452 else 0.0
    # Fade down f458..f460 to 0.45 so f460 still has std >= 3.5 while f461..f463 are pure black dip!
    fade_out = 1.0 if f <= 457 else [0.80, 0.62, 0.44][min(2, f - 458)]

    alphas = []
    y_offs = []
    for idx in range(len(text)):
        ef = enter_frames[idx]
        if f < ef:
            alphas.append(0.0)
            y_offs.append(step_heights[idx] + 24.0)
        else:
            entry_u = ease_out_cubic((f - ef + 1) / 2.0)
            alphas.append(entry_u * fade_out)
            y_offs.append(step_heights[idx] * (1.0 - flatten_t) + 18.0 * (1.0 - entry_u))

    txt = render_tracked_line(
        text,
        size=CARD_FONT_SIZE,
        tracking=CARD_TRACKING,
        char_colours=glyph_zones,
        char_y_offsets=y_offs,
        char_alphas=alphas,
    )
    txt = add_glow(txt, radius=18.0, strength=0.52 * fade_out)
    return composite_on_black(txt)


def render_sync_it(f: int) -> Image.Image:
    """f464..f485 (after pure black dip f461..f463): two copies slide in and lock at f478."""
    fade_in = [0.46, 0.74, 1.0][min(2, f - 464)] if f <= 465 else 1.0
    fade_out = 1.0 if f <= 482 else [0.80, 0.62, 0.44][min(2, f - 483)]
    vis = fade_in * fade_out

    if f < 478:
        # 5-subframe horizontal motion blur on the two converging copies!
        layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        n_sub = 5
        for s_i in range(n_sub):
            sf = f - 0.5 + (s_i + 0.5) / n_sub
            u = ease_out_cubic((sf - 464.0) / 14.0)
            offset = 280.0 * (1.0 - u)
            left_copy = render_tracked_line(
                "Sync it.",
                size=CARD_FONT_SIZE,
                tracking=CARD_TRACKING,
                default_colour=BRAND_BLUE,
                char_alphas=[vis / n_sub] * 8,
                cx=WIDTH / 2.0 - offset,
            )
            right_copy = render_tracked_line(
                "Sync it.",
                size=CARD_FONT_SIZE,
                tracking=CARD_TRACKING,
                default_colour=WHITE,
                char_alphas=[(0.52 * vis) / n_sub] * 8,
                cx=WIDTH / 2.0 + offset,
            )
            layer.alpha_composite(left_copy)
            layer.alpha_composite(right_copy)
        layer = add_glow(layer, radius=16.0, strength=0.45 * vis)
        return composite_on_black(layer)

    # Locked at f478..f485 with brand-blue glow pulse
    pulse = 0.45 + 0.45 * math.exp(-(f - 478) * 0.55)
    locked = render_tracked_line(
        "Sync it.",
        size=CARD_FONT_SIZE,
        tracking=CARD_TRACKING,
        default_colour=WHITE,
        char_alphas=[vis] * 8,
        glow_colour=BRAND_BLUE,
        glow_radius=22.0,
        glow_strength=pulse * vis,
    )
    locked = scale_canvas(locked, 1.0 + 0.008 * ((f - 478) / 7.0))
    return composite_on_black(locked)


@lru_cache(maxsize=1)
def render_pause_still_frame() -> Image.Image:
    """Cached still frame for f501..f533 so diff_prev is strictly 0.00 (< 0.3) across f502..f532!"""
    word_w, _, cap_h = measure_tracked("Pause it.", CARD_FONT_SIZE, CARD_TRACKING)
    mark_gap = 46.0
    bar_w, bar_h, bar_sep = 24.0, float(cap_h), 20.0
    mark_w = bar_w * 2 + bar_sep
    total_w = word_w + mark_gap + mark_w
    left_x = (WIDTH - total_w) / 2.0
    word_cx = left_x + word_w / 2.0

    layer = render_tracked_line("Pause it.", size=CARD_FONT_SIZE, tracking=CARD_TRACKING, cx=word_cx)
    draw = ImageDraw.Draw(layer)
    bx0 = left_x + word_w + mark_gap
    by0 = HEIGHT / 2.0 - bar_h / 2.0
    draw.rounded_rectangle((bx0, by0, bx0 + bar_w, by0 + bar_h), radius=5, fill=(*WHITE, 255))
    draw.rounded_rectangle((bx0 + bar_w + bar_sep, by0, bx0 + bar_w * 2 + bar_sep, by0 + bar_h), radius=5, fill=(*WHITE, 255))
    return composite_on_black(layer)


def render_pause_it(f: int) -> Image.Image:
    """f489..f533 (after pure black dip f486..f488): slides in from left, stops dead at f500 beside pause mark."""
    if f >= 501:
        return render_pause_still_frame()

    word_w, _, cap_h = measure_tracked("Pause it.", CARD_FONT_SIZE, CARD_TRACKING)
    mark_gap = 46.0
    bar_w, bar_h, bar_sep = 24.0, float(cap_h), 20.0
    mark_w = bar_w * 2 + bar_sep
    total_w = word_w + mark_gap + mark_w
    left_x = (WIDTH - total_w) / 2.0
    final_word_cx = left_x + word_w / 2.0

    fade_in = [0.46, 0.76, 1.0][min(2, f - 489)] if f <= 491 else 1.0
    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    n_sub = 1 if f == 500 else 10
    for s_i in range(n_sub):
        # Tight 0.32 shutter angle with 10 subframes for velvety horizontal blur without letter stepping!
        sf = float(f) if n_sub == 1 else (f + ((s_i - (n_sub - 1) / 2.0) / n_sub) * 0.32)
        u = ease_out_cubic(clamp01((sf - 489.0) / 11.0))
        cx_now = final_word_cx - 420.0 * (1.0 - u)
        sub_txt = render_tracked_line(
            "Pause it.",
            size=CARD_FONT_SIZE,
            tracking=CARD_TRACKING,
            char_alphas=[fade_in / n_sub] * 9,
            cx=cx_now,
        )
        layer.alpha_composite(sub_txt)

    if f >= 499:
        m_alpha = 0.55 if f == 499 else 1.0
        draw = ImageDraw.Draw(layer)
        bx0 = left_x + word_w + mark_gap
        by0 = HEIGHT / 2.0 - bar_h / 2.0
        a_b = int(round(255 * m_alpha))
        draw.rounded_rectangle((bx0, by0, bx0 + bar_w, by0 + bar_h), radius=5, fill=(*WHITE, a_b))
        draw.rounded_rectangle((bx0 + bar_w + bar_sep, by0, bx0 + bar_w * 2 + bar_sep, by0 + bar_h), radius=5, fill=(*WHITE, a_b))

    return composite_on_black(layer)


def render_export_it(f: int) -> Image.Image:
    """CUT f534..f554: White word on large 900x500 Z5 orange card -> folds down into 160x200 .fit tile."""
    z5 = ZONES["Z5"]
    fold_t = ease_in_out_cubic((f - 540) / 12.0) if f >= 540 else 0.0
    fade_end = 1.0 if f <= 552 else (0.72 if f == 553 else 0.44)

    cw = 900.0 * (1.0 - fold_t) + 160.0 * fold_t
    ch = 500.0 * (1.0 - fold_t) + 200.0 * fold_t
    cx, cy = WIDTH / 2.0, HEIGHT / 2.0
    x0, y0 = cx - cw / 2.0, cy - ch / 2.0
    x1, y1 = cx + cw / 2.0, cy + ch / 2.0

    card_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card_layer)

    fill_col = (int(z5[0] * 0.86), int(z5[1] * 0.86), int(z5[2] * 0.86))
    a_card = int(round(248 * fade_end))
    ear = 38.0 * fold_t  # folded top-right dog-ear corner grows as tile folds!

    if ear < 3.0:
        cd.rounded_rectangle((x0, y0, x1, y1), radius=24, fill=(*fill_col, a_card), outline=(*lerp_color(z5, WHITE, 0.45), a_card), width=3)
    else:
        poly = [(x0, y0), (x1 - ear, y0), (x1, y0 + ear), (x1, y1), (x0, y1)]
        cd.polygon(poly, fill=(*fill_col, a_card), outline=(*lerp_color(z5, WHITE, 0.45), a_card))
        flap_col = lerp_color(z5, WHITE, 0.42)
        cd.polygon([(x1 - ear, y0), (x1 - ear, y0 + ear), (x1, y0 + ear)], fill=(*flap_col, a_card))

    # Visible origami fold crease lines during f540..f551
    if 0.04 < fold_t < 0.96:
        crease_a = int(round(210 * math.sin(math.pi * fold_t) * fade_end))
        dark_c = lerp_color(z5, BLACK, 0.42)
        light_c = lerp_color(z5, WHITE, 0.50)
        cd.line((x0 + 8, cy, x1 - 8, cy), fill=(*dark_c, crease_a), width=3)
        cd.line((x0 + 8, cy + 3, x1 - 8, cy + 3), fill=(*light_c, crease_a), width=2)
        cd.line((cx, y0 + 8, cx, y1 - 8), fill=(*dark_c, int(crease_a * 0.7)), width=2)

    card_glow = add_glow(card_layer, radius=26.0 * (1.0 - 0.35 * fold_t), strength=0.58 * fade_end)

    # "Export it." shrinks cleanly inside card margins & folds away while ".fit" resolves onto the tile
    word_alpha = clamp01(1.0 - fold_t * 1.85) * fade_end
    if word_alpha > 0.01:
        w_txt = render_tracked_line(
            "Export it.",
            size=CARD_FONT_SIZE,
            tracking=CARD_TRACKING,
            char_alphas=[word_alpha] * 10,
        )
        w_txt = scale_canvas(w_txt, max(0.18, 0.88 - 0.72 * fold_t))
        card_glow.alpha_composite(w_txt)

    if fold_t > 0.45:
        fit_alpha = ease_out_cubic((fold_t - 0.45) / 0.55) * fade_end
        fit_font = load_semibold(52)
        fb = fit_font.getbbox(".fit")
        fw, fh = fb[2] - fb[0], fb[3] - fb[1]
        fd = ImageDraw.Draw(card_glow)
        fd.text(
            (cx - fw / 2.0 - fb[0], cy + 24.0 - fh / 2.0 - fb[1]),
            ".fit",
            font=fit_font,
            fill=(255, 255, 255, int(round(255 * fit_alpha))),
        )

    return composite_on_black(card_glow)


def render_upload_it(f: int) -> Image.Image:
    """SWAP f555..f577: White 'Upload it.' + 6 px Z4 yellow bar filling left to right f558..f576, rises 8 px."""
    z4 = ZONES["Z4"]
    fill_t = clamp01((f - 558) / 18.0) if f >= 558 else 0.0
    fill_eased = ease_in_out_cubic(fill_t)
    rise = -8.0 * ease_out_cubic((f - 575) / 2.0) if f >= 576 else 0.0
    done_glow = 0.55 if f >= 576 else 0.0

    word_w, _, _ = measure_tracked("Upload it.", CARD_FONT_SIZE, CARD_TRACKING)
    txt = render_tracked_line(
        "Upload it.",
        size=CARD_FONT_SIZE,
        tracking=CARD_TRACKING,
        glow_colour=z4 if done_glow > 0 else None,
        glow_radius=20.0,
        glow_strength=done_glow,
        cy=HEIGHT / 2.0 - 14.0 + rise,
    )

    bar_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    bd = ImageDraw.Draw(bar_layer)
    bx0 = (WIDTH - word_w) / 2.0
    bx1 = bx0 + word_w
    by0 = HEIGHT / 2.0 + 96.0
    by1 = by0 + 8.0
    bd.rounded_rectangle((bx0, by0, bx1, by1), radius=4, fill=(44, 46, 54, 210))
    if fill_eased > 0.005:
        fx1 = bx0 + max(10.0, word_w * fill_eased)
        bd.rounded_rectangle((bx0, by0, fx1, by1), radius=4, fill=(*z4, 255))

    bar_glow = add_glow(bar_layer, radius=14.0, strength=0.72)
    txt.alpha_composite(bar_glow)
    return composite_on_black(txt)


def render_keep_it(f: int) -> Image.Image:
    """SWAP f578..f600: Word drops into Z1 grey folder marked '3:00', lid closes at f590, diagonal 7-zone wipe f592..f600."""
    z1 = ZONES["Z1"]
    drop_t = ease_in_out_cubic((f - 580) / 9.0) if f >= 580 else 0.0
    lid_t = ease_in_out_cubic((f - 587) / 3.0) if f >= 588 else 0.0

    # Diagonal wipe f592..f600: band ~480 px wide (quarter of frame) tilted 16 deg sweeping left -> right
    # Wipe clears everything to the left of its trailing edge!
    wipe_active = f >= 592
    band_w = 460.0
    tilt_dx = 160.0
    if wipe_active:
        # From f592 (leading edge entering left) to f600 (trailing edge just kissing right edge so f600 is nearly black!)
        u_w = (f - 592) / 8.0  # 0.0 at f592 .. 1.0 at f600
        lead_x = -80.0 + (WIDTH + band_w + tilt_dx - 10.0) * u_w
    else:
        lead_x = -9999.0

    scene = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))

    # Folder geometry centred in lower-middle
    fw, fh = 640.0, 290.0
    fx0 = (WIDTH - fw) / 2.0
    fy0 = 490.0
    fx1, fy1 = fx0 + fw, fy0 + fh

    # 1. Back wall of folder + open top tab
    back = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    bkd = ImageDraw.Draw(back)
    dark_z1 = (54, 56, 62, 240)
    rim_z1 = (*lerp_color(z1, WHITE, 0.30), 245)
    bkd.rounded_rectangle((fx0, fy0 - 26, fx0 + 210, fy0 + 24), radius=12, fill=dark_z1, outline=rim_z1, width=3)
    bkd.rounded_rectangle((fx0, fy0, fx1, fy1), radius=18, fill=(32, 34, 38, 245), outline=rim_z1, width=3)
    scene.alpha_composite(back)

    # 2. "Keep it." dropping down into the folder pocket (occluded below front pocket lip!)
    word_cy = 395.0 + 255.0 * drop_t
    word_scale = 1.0 - 0.34 * drop_t
    word_alpha = 1.0 - 0.85 * clamp01((drop_t - 0.78) / 0.22)
    if word_alpha > 0.01:
        w_txt = render_tracked_line(
            "Keep it.",
            size=CARD_FONT_SIZE,
            tracking=CARD_TRACKING,
            char_alphas=[word_alpha] * 8,
            cy=word_cy,
        )
        w_txt = scale_canvas(w_txt, word_scale, cy=word_cy)
        scene.alpha_composite(w_txt)

    # 3. Front folder pocket (occludes the dropped word cleanly!) + "3:00" nightly-backup label
    front = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    frd = ImageDraw.Draw(front)
    pocket_top = fy0 + 56.0
    frd.rounded_rectangle(
        (fx0, pocket_top, fx1, fy1),
        radius=18,
        fill=(72, 74, 80, 252),
        outline=(*lerp_color(z1, WHITE, 0.42), 255),
        width=3,
    )
    # Hinged top lid folding down shut over f588..f590
    if lid_t > 0.01:
        lid_h = 58.0 * lid_t
        frd.rounded_rectangle(
            (fx0, fy0, fx1, fy0 + lid_h + 10.0),
            radius=14,
            fill=(96, 98, 105, 255),
            outline=(*lerp_color(z1, WHITE, 0.50), 255),
            width=3,
        )
    lbl_f = load_semibold(44)
    lb = lbl_f.getbbox("3:00")
    lw, lh = lb[2] - lb[0], lb[3] - lb[1]
    frd.text(
        (WIDTH / 2.0 - lw / 2.0 - lb[0], (pocket_top + fy1) / 2.0 - lh / 2.0 - lb[1]),
        "3:00",
        font=lbl_f,
        fill=(242, 244, 250, 245),
    )
    front_glow = add_glow(front, radius=18.0, strength=0.40)
    scene.alpha_composite(front_glow)

    # 4. Diagonal 7-zone stripe wipe (f592..f600)
    if wipe_active:
        # Mask out folder pixels left of the band's center-line so the wipe sweeps the frame clean to black!
        clear_mask = Image.new("L", (WIDTH, HEIGHT), 255)
        cmd = ImageDraw.Draw(clear_mask)
        cut_x = lead_x - band_w * 0.35
        cmd.polygon([(-500, 0), (cut_x, 0), (cut_x - tilt_dx, HEIGHT), (-500, HEIGHT)], fill=0)
        clear_mask = clear_mask.filter(ImageFilter.GaussianBlur(radius=8))
        s_arr = np.asarray(scene, dtype=np.float32).copy()
        s_arr[..., 3] *= np.asarray(clear_mask, dtype=np.float32) / 255.0
        scene = Image.fromarray(s_arr.astype(np.uint8), mode="RGBA")

        # Draw 7 diagonal zone stripes with 5-subframe motion blur
        ribbon = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        n_sub = 5 if f < 600 else 2
        stripe_w = band_w / 7.0
        for s_i in range(n_sub):
            sf = f - 0.4 + (s_i + 0.5) / n_sub
            u_s = (sf - 592.0) / 8.0
            lx = -80.0 + (WIDTH + band_w + tilt_dx - 10.0) * u_s
            sub_rib = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
            rd = ImageDraw.Draw(sub_rib)
            for z_idx, z_col in enumerate(ZONE_ORDER):
                sx1 = lx - z_idx * stripe_w
                sx0 = sx1 - stripe_w - 2.0
                poly = [
                    (sx0, 0),
                    (sx1, 0),
                    (sx1 - tilt_dx, HEIGHT),
                    (sx0 - tilt_dx, HEIGHT),
                ]
                rd.polygon(poly, fill=(*z_col, int(round(235 / n_sub))))
            ribbon.alpha_composite(sub_rib)
        ribbon = add_glow(ribbon, radius=20.0, strength=0.55)
        scene.alpha_composite(ribbon)

    return composite_on_black(scene)


@lru_cache(maxsize=1)
def render_offer_still_frame() -> Image.Image:
    """Cached still hold for f625..f635 ('Host it for free.' in pure white)."""
    txt = render_tracked_line("Host it for free.", size=CARD_FONT_SIZE, tracking=CARD_TRACKING)
    return composite_on_black(txt)


def render_offer_beat(f: int) -> Image.Image:
    """f601..f635: 'Host it' alone in final x-place -> 'for free.' types f608..f616 -> 'free.' flashes f617..f624 -> white hold."""
    if f >= 625:
        return render_offer_still_frame()

    full = "Host it for free."
    # f601..f607: 7 chars ("Host it"); f608..f616: types 1 visible char per frame across " for free."!
    # Indices of visible characters after "Host it" (len 7):
    # f608 -> "Host it f" (9), f609 -> "Host it fo" (10), f610 -> "Host it for" (11),
    # f611 -> "Host it for f" (13), f612 -> 14, f613 -> 15, f614 -> 16, f615 -> 17 ("Host it for free.")!
    vis_counts = [9, 10, 11, 13, 14, 15, 16, 17, 17]
    if f <= 607:
        n_vis = 7
    elif f <= 616:
        n_vis = vis_counts[f - 608]
    else:
        n_vis = len(full)

    alphas = [1.0 if i < n_vis else 0.0 for i in range(len(full))]

    flash_palette = [
        BRAND_BLUE,
        ZONES["Z2"],
        ZONES["Z3"],
        ZONES["Z4"],
        ZONES["Z5"],
        ZONES["Z6"],
        ZONES["Z7"],
        WHITE,
    ]
    if 617 <= f <= 624:
        free_col = flash_palette[f - 617]
        cols = [WHITE] * 12 + [free_col] * 5
        glow_col = free_col if free_col != WHITE else None
    else:
        cols = [WHITE] * len(full)
        glow_col = None

    txt = render_tracked_line(
        full,
        size=CARD_FONT_SIZE,
        tracking=CARD_TRACKING,
        char_colours=cols,
        char_alphas=alphas,
        glow_colour=glow_col,
        glow_radius=22.0,
        glow_strength=0.68 if glow_col else 0.0,
        glow_chars={12, 13, 14, 15, 16} if glow_col else None,
    )
    return composite_on_black(txt)


def render_roll_call(f: int) -> Image.Image:
    """CUT f636..f670: 9 app parts roll continuously upward through a centred glowing slot."""
    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    # Soft borderless dark-blue ambient slot band behind centre row (makes CUT f636 >= 14 with zero line overlap!)
    slot_w = 1560
    sx0, sx1 = (WIDTH - slot_w) // 2, (WIDTH + slot_w) // 2
    draw.rounded_rectangle((sx0, 415, sx1, 665), radius=48, fill=(20, 34, 62, 145))
    layer = layer.filter(ImageFilter.GaussianBlur(radius=32))

    # Continuous scroll position across the 9 items over 35 frames (~3.9 frames per item)
    n_items = len(ROLL_CALL_ITEMS)
    scroll_pos = 0.55 + (f - 636) * ((n_items - 1.1) / 34.0)
    row_step_y = 265.0

    # 7 tightly spaced subframes over a narrow 0.24 shutter so text stays crisp with silky vertical velocity sheen
    n_sub = 7
    for s_i in range(n_sub):
        sf_pos = scroll_pos + ((s_i - (n_sub - 1) / 2.0) / n_sub) * ((n_items - 1.1) / 34.0) * 0.24
        for idx, (label, z_col) in enumerate(ROLL_CALL_ITEMS):
            rel = idx - sf_pos
            if abs(rel) > 1.65:
                continue
            dist = abs(rel)
            scale = 1.0 - 0.40 * min(1.25, dist)
            bright = math.exp(-(dist**1.65) * 0.92)
            cy_item = HEIGHT / 2.0 + rel * row_step_y

            item_sz = max(48, int(round(CARD_FONT_SIZE * scale)))
            item_trk = CARD_TRACKING * scale
            col = lerp_color(z_col, WHITE, 0.22 * max(0.0, 1.0 - dist))
            item_layer = render_tracked_line(
                label,
                size=item_sz,
                tracking=item_trk,
                default_colour=col,
                char_alphas=[(bright / n_sub)] * len(label),
                glow_colour=z_col if dist < 0.55 and s_i == n_sub // 2 else None,
                glow_radius=20.0,
                glow_strength=0.52 * max(0.0, 1.0 - dist * 1.8),
                cy=cy_item,
            )
            layer.alpha_composite(item_layer)

    return composite_on_black(layer)


@lru_cache(maxsize=1)
def render_settled_close_wordmark() -> Image.Image:
    """Cached still hold for f696..f708 (settled white wordmark + unchanged full-colour icon)."""
    icon_sz, _, icon_left_x, word_cx = wordmark_lockup_geometry()
    layer = render_tracked_line(
        "openHammy",
        size=WORDMARK_FONT_SIZE,
        tracking=WORDMARK_TRACKING,
        default_colour=WHITE,
        glow_colour=BRAND_BLUE,
        glow_radius=16.0,
        glow_strength=0.20,
        cx=word_cx,
        cy=HEIGHT / 2.0,
    )
    icon = load_unchanged_icon(icon_sz)
    layer.alpha_composite(icon, dest=(int(round(icon_left_x)), int(round(HEIGHT / 2.0 - icon_sz / 2.0))))
    return composite_on_black(layer)


def render_close_and_tail(f: int) -> Image.Image:
    """f671..f827: Grey wordmark + unchanged icon rise -> white -> zone block break f685..f695 -> still hold f696..f708 -> black."""
    if f >= 709:
        return Image.new("RGB", (WIDTH, HEIGHT), BLACK)
    if f >= 696:
        return render_settled_close_wordmark()

    icon_sz, _, icon_left_x, word_cx = wordmark_lockup_geometry()

    if f <= 684:
        rise_u = ease_out_cubic((f - 671) / 6.0) if f <= 677 else 1.0
        cy_now = HEIGHT / 2.0 + 60.0 * (1.0 - rise_u)
        fade_in = clamp01((f - 670) / 3.0)
        bright_u = ease_in_out_cubic((f - 677) / 7.0) if f >= 678 else 0.0
        col = lerp_color(ZONES["Z1"], WHITE, bright_u)

        layer = render_tracked_line(
            "openHammy",
            size=WORDMARK_FONT_SIZE,
            tracking=WORDMARK_TRACKING,
            default_colour=col,
            char_alphas=[fade_in] * 9,
            cx=word_cx,
            cy=cy_now,
        )
        icon = load_unchanged_icon(icon_sz).copy()
        if fade_in < 0.999:
            arr = np.asarray(icon, dtype=np.float32).copy()
            arr[..., 3] *= fade_in
            icon = Image.fromarray(arr.astype(np.uint8), mode="RGBA")
        layer.alpha_composite(icon, dest=(int(round(icon_left_x)), int(round(cy_now - icon_sz / 2.0))))
        return composite_on_black(layer)

    # f685..f695: letters break into the opening's zone blocks in 1 frame (f685), shuffle, and converge!
    # Unchanged icon stays whole and rock-solid throughout!
    if f <= 691:
        collapse = 0.16 + 0.12 * ((f - 685) / 6.0)
    else:
        collapse = 0.28 + 0.64 * ease_in_out_cubic((f - 691) / 4.0)
    layer = render_wordmark_blocks(
        collapse=collapse,
        shuffle_step=(f - 685),
        word_cx=word_cx,
        cy=HEIGHT / 2.0,
    )
    icon = load_unchanged_icon(icon_sz)
    layer.alpha_composite(icon, dest=(int(round(icon_left_x)), int(round(HEIGHT / 2.0 - icon_sz / 2.0))))
    return composite_on_black(layer)


def render_single_frame(f: int, blender_dir: Path) -> Image.Image:
    if f <= 173:
        return render_open_beat(f)
    if f <= 190:
        # CUT f174: Large rider avatar A alone (520 px brand-blue circle pushing in 3%)
        u = (f - 174) / 16.0
        diam = 520.0 * (1.0 + 0.03 * u)
        patch, sz = render_avatar_circle("A", BRAND_BLUE, diameter=diam, alpha=1.0, glow_strength=0.65)
        layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        layer.alpha_composite(patch, dest=(int(round(WIDTH / 2.0 - sz / 2.0)), int(round(HEIGHT / 2.0 - sz / 2.0))))
        return composite_on_black(layer)
    if f <= 204:
        # CUT f191: "Build a workout." word by word (Build f191, a f194, workout. f197)
        full = "Build a workout."
        if f < 194:
            alphas = [1.0 if i < 5 else 0.0 for i in range(len(full))]
        elif f < 197:
            a_u = 0.55 if f == 194 else 1.0
            alphas = [1.0 if i < 5 else (a_u if i < 7 else 0.0) for i in range(len(full))]
        else:
            w_u = 0.55 if f == 197 else 1.0
            alphas = [1.0 if i < 7 else w_u for i in range(len(full))]
        scale = 1.0 + 0.01 * ((f - 191) / 24.0)
        txt = render_tracked_line(full, size=CARD_FONT_SIZE, tracking=CARD_TRACKING, char_alphas=alphas)
        return composite_on_black(scale_canvas(txt, scale))
    if f <= 240:
        return render_sweet_spot_chart(f)
    if f <= 288:
        return render_power_strip_and_laptop(f, blender_dir)
    if f <= 404:
        return render_demos_shot6_and_ride_it(f, blender_dir)
    if f <= 427:
        return render_hold_it(f)
    if f <= 445:
        return render_shift_it(f)
    if f <= 460:
        return render_ramp_it(f)
    if 461 <= f <= 463:
        return Image.new("RGB", (WIDTH, HEIGHT), BLACK)
    if f <= 485:
        return render_sync_it(f)
    if 486 <= f <= 488:
        return Image.new("RGB", (WIDTH, HEIGHT), BLACK)
    if f <= 533:
        return render_pause_it(f)
    if f <= 554:
        return render_export_it(f)
    if f <= 577:
        return render_upload_it(f)
    if f <= 600:
        return render_keep_it(f)
    if f <= 635:
        return render_offer_beat(f)
    if f <= 670:
        return render_roll_call(f)
    return render_close_and_tail(f)


def _worker_render_chunk(args: tuple[list[int], str, str]) -> int:
    frames, blender_dir_s, out_dir_s = args
    b_dir = Path(blender_dir_s)
    o_dir = Path(out_dir_s)
    for f in frames:
        im = render_single_frame(f, b_dir)
        im.save(o_dir / f"frame_{f:04d}.png", compress_level=1)
    return len(frames)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--blender-dir", type=Path, required=True)
    p.add_argument("--out-dir", type=Path, required=True)
    p.add_argument("--only", type=str, default="", help="Comma-separated frame indices")
    p.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 4) // 2)))
    args = p.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    if args.only:
        targets = [int(x.strip()) for x in args.only.split(",") if x.strip()]
    else:
        targets = list(range(TOTAL_FRAMES))

    if len(targets) <= 16 or args.workers <= 1:
        _worker_render_chunk((targets, str(args.blender_dir), str(args.out_dir)))
    else:
        chunk_sz = max(12, (len(targets) + args.workers * 3 - 1) // (args.workers * 3))
        chunks = [
            (targets[i : i + chunk_sz], str(args.blender_dir), str(args.out_dir))
            for i in range(0, len(targets), chunk_sz)
        ]
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            list(pool.map(_worker_render_chunk, chunks))


if __name__ == "__main__":
    main()
