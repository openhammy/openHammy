"""Shared constants and drawing helpers for the openHammy launch film.

Frame n starts at n/24 s. Everything is drawn at 1920x1080 onto pure black.
"""
import functools
import os
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H, FPS, NFRAMES = 1920, 1080, 24, 828
REPO = Path(__file__).resolve().parents[2]
SCREENS = REPO / "docs/assets/screens"
LOGO = REPO / "apps/web/brand/openhammy-logo.png"
FONT = os.environ.get(
    "FILM_FONT",
    "/Volumes/Data/tools/blender/Blender.app/Contents/Resources/5.2/datafiles/fonts/Inter.woff2",
)
OUT = Path(os.environ.get("FILM_OUT", "/Volumes/Data/openhammy-film"))


def hexc(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], np.float32)


BRAND = hexc("3c8bfa")
Z = [hexc(c) for c in ("8e8e93", "007aff", "34c759", "ffcc00", "ff9500", "ff3b30", "af52de")]
Z1, Z2, Z3, Z4, Z5, Z6, Z7 = Z
WHITE = np.array([1, 1, 1], np.float32)

CAP = 0.727  # Inter cap height as a share of the font size


def clamp01(x):
    return min(1.0, max(0.0, x))


def prog(f, a, b):
    """0 before frame a, 1 from frame b, linear between."""
    return clamp01((f - a) / (b - a)) if b != a else float(f >= a)


def ease_out(t):
    t = clamp01(t)
    return 1 - (1 - t) ** 3


def ease_io(t):
    t = clamp01(t)
    return t * t * (3 - 2 * t)


@functools.lru_cache(None)
def font(size):
    f = ImageFont.truetype(FONT, int(round(size)))
    f.set_variation_by_name("SemiBold")
    return f


@functools.lru_cache(maxsize=4096)
def text_mask(s, size):
    """Float mask of the string plus its origin (baseline-left) inside the mask."""
    f = font(size)
    pad = int(size * 0.3)
    w = int(f.getlength(s)) + 2 * pad
    h = int(size * 1.5)
    im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(im).text((pad, int(size * 1.1)), s, font=f, fill=255, anchor="ls")
    return np.asarray(im, np.float32) / 255, pad, int(size * 1.1)


def text_width(s, size):
    return font(size).getlength(s)


class Canvas:
    def __init__(self):
        self.img = np.zeros((H, W, 3), np.float32)
        self.glow = np.zeros((H // 4, W // 4, 3), np.float32)

    def paint(self, mask, x, y, color, alpha=1.0, glow=0.0):
        """Composite colour through mask (float HxW) with top-left at (x, y); over, not add."""
        if alpha <= 0.001:
            return
        h, w = mask.shape
        x, y = int(round(x)), int(round(y))
        x0, y0, x1, y1 = max(x, 0), max(y, 0), min(x + w, W), min(y + h, H)
        if x0 >= x1 or y0 >= y1:
            return
        m = mask[y0 - y:y1 - y, x0 - x:x1 - x] * alpha
        reg = self.img[y0:y1, x0:x1]
        col = np.asarray(color, np.float32)
        if col.ndim == 3:  # per-pixel colour image of the same size
            col = col[y0 - y:y1 - y, x0 - x:x1 - x]
        reg *= (1 - m[..., None])
        reg += m[..., None] * col
        if glow > 0:
            gm = Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)).resize(
                (max(1, (x1 - x0) // 4), max(1, (y1 - y0) // 4)), Image.BILINEAR)
            gm = np.asarray(gm, np.float32) / 255
            gx0, gy0 = x0 // 4, y0 // 4
            gh, gw = gm.shape
            gh = min(gh, self.glow.shape[0] - gy0)
            gw = min(gw, self.glow.shape[1] - gx0)
            if gh > 0 and gw > 0:
                gc = col if col.ndim == 1 else col.reshape(-1, 3).mean(0)
                self.glow[gy0:gy0 + gh, gx0:gx0 + gw] += gm[:gh, :gw, None] * gc * glow

    def text(self, s, size, cx, cy, color=WHITE, alpha=1.0, glow=0.0, align="c"):
        """Draw s with its cap-height box centred on (cx, cy); align 'l' puts cx at the left edge."""
        if alpha <= 0.001 or not s:
            return
        mask, px, py = text_mask(s, round(size))
        tw = text_width(s, round(size))
        left = cx - tw / 2 if align == "c" else cx
        base = cy + CAP * size / 2
        self.paint(mask, left - px, base - py, color, alpha, glow)

    def rect(self, x0, y0, x1, y1, color, alpha=1.0, glow=0.0, r=0):
        w, h = int(round(x1 - x0)), int(round(y1 - y0))
        if w < 1 or h < 1:
            return
        self.paint(rrect_mask(w, h, r), x0, y0, color, alpha, glow)

    def poly(self, pts, color, alpha=1.0, glow=0.0):
        pts = np.asarray(pts, np.float32)
        x0, y0 = np.floor(pts.min(0)).astype(int) - 2
        x1, y1 = np.ceil(pts.max(0)).astype(int) + 2
        x0c, y0c, x1c, y1c = max(x0, 0), max(y0, 0), min(x1, W), min(y1, H)
        if x1c <= x0c or y1c <= y0c:
            return
        s = 2
        im = Image.new("L", ((x1 - x0) * s, (y1 - y0) * s), 0)
        ImageDraw.Draw(im).polygon([((px - x0) * s, (py - y0) * s) for px, py in pts], fill=255)
        im = im.resize((x1 - x0, y1 - y0), Image.LANCZOS)
        self.paint(np.asarray(im, np.float32) / 255, x0, y0, color, alpha, glow)

    def circle(self, cx, cy, r, color, alpha=1.0, glow=0.0):
        self.paint(rrect_mask(int(2 * r), int(2 * r), r), cx - r, cy - r, color, alpha, glow)

    def image(self, im, x, y, alpha=1.0):
        """Paste an RGB PIL image (opaque) with top-left at (x, y)."""
        a = np.asarray(im.convert("RGB"), np.float32) / 255
        self.paint(np.ones(a.shape[:2], np.float32), x, y, a, alpha)

    def finish(self):
        g = Image.fromarray((np.clip(self.glow, 0, 1) * 255).astype(np.uint8))
        g = g.filter(ImageFilter.GaussianBlur(4.5)).resize((W, H), Image.BILINEAR)
        out = self.img + np.asarray(g, np.float32) / 255 * 0.5
        return (np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)


@functools.lru_cache(maxsize=512)
def rrect_mask(w, h, r):
    s = 3
    im = Image.new("L", (w * s, h * s), 0)
    ImageDraw.Draw(im).rounded_rectangle([0, 0, w * s - 1, h * s - 1], radius=r * s, fill=255)
    return np.asarray(im.resize((w, h), Image.LANCZOS), np.float32) / 255


def lerp(a, b, t):
    return a + (b - a) * t


@functools.lru_cache(None)
def screen_img(name):
    return Image.open(SCREENS / f"{name}-dark.jpg").convert("RGB")


@functools.lru_cache(None)
def logo_img(size):
    return Image.open(LOGO).convert("RGB").resize((size, size), Image.LANCZOS)
