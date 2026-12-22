"""Shared constants and drawing tools for the openHammy launch film.

Frame n starts at n/24 s. Everything is drawn at 1920x1080 onto pure black, in linear light, so that
motion blur, glow and defocus add up the way light does; encode() turns a finished frame into sRGB.
"""
import functools
import math
import os
import pickle
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1920, 1080, 24
REPO = Path(__file__).resolve().parents[2]
SCREENS = REPO / "docs/assets/screens"
LOGO = REPO / "apps/web/brand/openhammy-logo.png"
FONT = os.environ["FILM_FONT"]       # the variable Inter, as .woff2 or .ttf
OUT = Path(os.environ["FILM_OUT"])   # the work folder: textures, device frames, frames and sound


# ------------------------------------------------------------------ colour
def to_linear(c):
    c = np.asarray(c, np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def to_srgb(a):
    a = np.clip(a, 0, 1)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(a, 1 / 2.4) - 0.055)


def hexc(h):
    h = h.lstrip("#")
    return to_linear([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])


# apps/web/src/styles/tokens.css: the brand blue and the seven power zones
BRAND = hexc("3c8bfa")
Z = [hexc(c) for c in ("8e8e93", "007aff", "34c759", "ffcc00", "ff9500", "ff3b30", "af52de")]
Z1, Z2, Z3, Z4, Z5, Z6, Z7 = Z
WHITE = np.ones(3, np.float32)
BLACK = np.zeros(3, np.float32)
PANEL = hexc("1c1c1e")   # the dark look's card
LABEL_2 = hexc("98989f")  # secondary text on black


def mix(a, b, t):
    return np.asarray(a, np.float32) * (1 - t) + np.asarray(b, np.float32) * t


# ------------------------------------------------------------------ timing
def clamp01(x):
    return min(1.0, max(0.0, x))


def prog(f, a, b):
    """0 before frame a, 1 from frame b, linear between."""
    return clamp01((f - a) / (b - a)) if b != a else float(f >= a)


def lerp(a, b, t):
    return a + (b - a) * t


def ease_out(t, p=3):
    return 1 - (1 - clamp01(t)) ** p


def ease_in(t, p=3):
    return clamp01(t) ** p


def ease_io(t, p=3):
    t = clamp01(t)
    return 0.5 * (2 * t) ** p if t < 0.5 else 1 - 0.5 * (2 - 2 * t) ** p


def ease_back(t, s=1.6):
    """Ease out past the target and settle back."""
    t = clamp01(t) - 1
    return 1 + t * t * ((s + 1) * t + s)


def spring(t, freq=2.2, damp=5.5):
    """Step response of a damped spring over t in frames/FPS seconds: 0 at 0, settles at 1."""
    if t <= 0:
        return 0.0
    return 1 - math.exp(-damp * t) * math.cos(2 * math.pi * freq * t)


# -------------------------------------------------------------------- type
W_CARD = 640     # the verb cards and the wordmark
W_TEXT = 560     # sentences and labels
W_NUM = 700      # figures
CAP = 0.727      # Inter's cap height as a share of the font size


class Face:
    """One weight of Inter at its display optical size: outlines, advances and pair kerning.

    Pillow's basic layout neither kerns nor keeps fractional advances, so the advances and the
    kerning pairs are read from the font itself and every glyph is placed by hand.
    """

    def __init__(self, wght):
        cache = OUT / "type"
        cache.mkdir(parents=True, exist_ok=True)
        self.path = cache / f"Inter-{wght}.ttf"
        meta = cache / f"Inter-{wght}.pickle"
        if not (self.path.exists() and meta.exists()):
            self._build(wght, meta)
        self.upm, self.cmap, self.adv, self.kern_tables = pickle.loads(meta.read_bytes())
        self._pair = {}

    def _build(self, wght, meta):
        from fontTools.ttLib import TTFont
        from fontTools.varLib import instancer

        inst = instancer.instantiateVariableFont(TTFont(FONT), {"wght": wght, "opsz": 32})
        tmp = self.path.with_suffix(f".{os.getpid()}.ttf")
        inst.flavor = None
        inst.save(tmp)
        os.replace(tmp, self.path)
        cmap = inst.getBestCmap()
        adv = {name: a for name, (a, _) in inst["hmtx"].metrics.items()}
        gpos = inst["GPOS"].table
        wanted = set()
        for fr in gpos.FeatureList.FeatureRecord:
            if fr.FeatureTag == "kern":
                wanted.update(fr.Feature.LookupListIndex)
        tables = []
        for i in sorted(wanted):
            lookup, subs = gpos.LookupList.Lookup[i], []
            for st in lookup.SubTable:
                st = st.ExtSubTable if st.LookupType == 9 else st
                if st.LookupType != 2:
                    continue
                cover = set(st.Coverage.glyphs)
                if st.Format == 1:
                    pairs = {}
                    for g1, ps in zip(st.Coverage.glyphs, st.PairSet):
                        for rec in ps.PairValueRecord:
                            pairs[(g1, rec.SecondGlyph)] = getattr(rec.Value1, "XAdvance", 0) or 0
                    subs.append((1, cover, pairs))
                else:
                    c1, c2 = dict(st.ClassDef1.classDefs), dict(st.ClassDef2.classDefs)
                    grid = [[getattr(r2.Value1, "XAdvance", 0) or 0 if r2.Value1 else 0 for r2 in r1.Class2Record]
                            for r1 in st.Class1Record]
                    subs.append((2, cover, (c1, c2, grid)))
            tables.append(subs)
        tmp = meta.with_suffix(f".{os.getpid()}.tmp")
        tmp.write_bytes(pickle.dumps((inst["head"].unitsPerEm, cmap, adv, tables)))
        os.replace(tmp, meta)

    def kern(self, a, b):
        """Kerning between two characters, in font units."""
        key = (a, b)
        if key not in self._pair:
            g1, g2, total = self.cmap.get(ord(a)), self.cmap.get(ord(b)), 0
            for subs in self.kern_tables:
                for fmt, cover, data in subs:
                    if g1 not in cover:
                        continue
                    if fmt == 1:
                        if (g1, g2) in data:
                            total += data[(g1, g2)]
                            break
                    else:
                        c1, c2, grid = data
                        total += grid[c1.get(g1, 0)][c2.get(g2, 0)]
                        break
            self._pair[key] = total
        return self._pair[key]

    def advance(self, ch):
        return self.adv[self.cmap[ord(ch)]]

    @functools.lru_cache(maxsize=256)
    def font(self, size64):
        return ImageFont.truetype(str(self.path), size64 / 64)


@functools.lru_cache(None)
def face(wght):
    return Face(wght)


def tracking(size):
    """Letter spacing in em: display sizes sit a little tighter."""
    return -0.018 if size >= 90 else (-0.008 if size >= 40 else 0.0)


@functools.lru_cache(maxsize=4096)
def _layout(s, wght, track_units, tabular):
    fc = face(wght)
    xs, x = [], 0.0
    cell = max(fc.advance(c) for c in "0123456789") if tabular else 0
    for i, ch in enumerate(s):
        adv = fc.advance(ch)
        if tabular and ch.isdigit():
            xs.append(x + (cell - adv) / 2)
            x += cell + track_units
            continue
        if i and not (tabular and s[i - 1].isdigit()):
            x += fc.kern(s[i - 1], ch)
        xs.append(x)
        x += adv + track_units
    return tuple(xs), (x - track_units if s else 0.0)


def layout(s, size, wght=W_CARD, track=None, tabular=False):
    """Pen position of each character and the line's width, in pixels."""
    fc = face(wght)
    track = tracking(size) if track is None else track
    xs, width = _layout(s, wght, round(track * fc.upm), tabular)
    k = size / fc.upm
    return [x * k for x in xs], width * k


def text_width(s, size, wght=W_CARD, track=None, tabular=False):
    return layout(s, size, wght, track, tabular)[1]


def text_mask(s, size, wght=W_CARD, track=None, tabular=False, fx=0.0, fy=0.0):
    """Coverage mask of a line and the pen origin (x, baseline y) inside it; fx, fy shift it by a
    fraction of a pixel."""
    xs, width = layout(s, size, wght, track, tabular)
    fnt = face(wght).font(max(64, round(size * 64)))
    pad = int(size * 0.25) + 2
    base = int(size * 1.0) + pad
    im = Image.new("L", (int(width) + 2 * pad + 2, int(size * 1.34) + 2 * pad), 0)
    d = ImageDraw.Draw(im)
    for ch, x in zip(s, xs):
        if ch != " ":
            d.text((pad + x + fx, base + fy), ch, font=fnt, fill=255, anchor="ls")
    return np.asarray(im, np.float32) / 255, pad, base


# ----------------------------------------------------------------- filters
def gauss(a, sigma):
    """Gaussian blur of an HxW or HxWxC float array."""
    if sigma <= 0.05:
        return a
    p = int(3 * sigma) + 1
    pad = ((p, p), (p, p)) + (((0, 0),) if a.ndim == 3 else ())
    b = np.pad(a, pad, mode="edge")
    fy = np.fft.fftfreq(b.shape[0])[:, None]
    fx = np.fft.rfftfreq(b.shape[1])[None, :]
    k = np.exp(-2 * (np.pi * sigma) ** 2 * (fx * fx + fy * fy)).astype(np.float32)
    if a.ndim == 3:
        k = k[..., None]
    out = np.fft.irfft2(np.fft.rfft2(b, axes=(0, 1)) * k, s=b.shape[:2], axes=(0, 1))
    return out[p:-p, p:-p].astype(np.float32)


def resize(a, w, h, how=Image.BILINEAR):
    """Resample an HxW or HxWxC float array to w by h."""
    if a.ndim == 2:
        return np.asarray(Image.fromarray(a, "F").resize((w, h), how), np.float32)
    return np.dstack([np.asarray(Image.fromarray(np.ascontiguousarray(a[..., c]), "F").resize((w, h), how), np.float32)
                      for c in range(a.shape[2])])


def affine(a, w, h, m, how=Image.BICUBIC):
    """Resample a float array into a w by h window; m maps window pixels to source pixels
    (a, b, c, d, e, f): xs = a*x + b*y + c, ys = d*x + e*y + f."""
    def one(ch):
        return np.asarray(Image.fromarray(np.ascontiguousarray(ch), "F").transform((w, h), Image.AFFINE, m, how), np.float32)
    if a.ndim == 2:
        return one(a)
    return np.dstack([one(a[..., c]) for c in range(a.shape[2])])


@functools.lru_cache(maxsize=512)
def rrect_mask(w, h, r):
    s = 3
    im = Image.new("L", (w * s, h * s), 0)
    ImageDraw.Draw(im).rounded_rectangle([0, 0, w * s - 1, h * s - 1], radius=min(r, w / 2, h / 2) * s, fill=255)
    return np.asarray(im.resize((w, h), Image.BOX), np.float32) / 255


# ------------------------------------------------------------------ canvas
GLOW_DIV = 4


class Canvas:
    """A frame in linear light with its coverage, plus a quarter-size buffer of what glows."""

    def __init__(self):
        self.img = np.zeros((H, W, 3), np.float32)
        self.a = np.zeros((H, W), np.float32)
        self.glow = np.zeros((H // GLOW_DIV, W // GLOW_DIV, 3), np.float32)

    # -- the one compositing step everything else ends in
    def paint(self, mask, x, y, color, alpha=1.0, glow=0.0, clip=None, add=False):
        """Composite colour through a float mask whose top-left pixel is (x, y) (integers).

        color is one linear RGB triple or an image as large as the mask. glow adds the same shape
        to the bloom. clip is (x0, y0, x1, y1) in frame pixels. add lays light on top instead of
        covering what is there."""
        if alpha <= 0.001:
            return
        h, w = mask.shape
        x, y = int(x), int(y)
        cx0, cy0, cx1, cy1 = (0, 0, W, H) if clip is None else clip
        x0, y0 = max(x, int(cx0), 0), max(y, int(cy0), 0)
        x1, y1 = min(x + w, int(cx1), W), min(y + h, int(cy1), H)
        if x0 >= x1 or y0 >= y1:
            return
        m = mask[y0 - y:y1 - y, x0 - x:x1 - x] * alpha
        col = np.asarray(color, np.float32)
        if col.ndim == 3:
            col = col[y0 - y:y1 - y, x0 - x:x1 - x]
        reg = self.img[y0:y1, x0:x1]
        if add:
            reg += m[..., None] * col
        else:
            reg *= (1 - m[..., None])
            reg += m[..., None] * col
            ar = self.a[y0:y1, x0:x1]
            ar += m * (1 - ar)
        if glow > 0:
            self._glow(m, x0, y0, col, glow)

    def _glow(self, m, x0, y0, col, amount):
        gx0, gy0 = x0 // GLOW_DIV, y0 // GLOW_DIV
        gx1, gy1 = -(-(x0 + m.shape[1]) // GLOW_DIV), -(-(y0 + m.shape[0]) // GLOW_DIV)
        full = np.zeros(((gy1 - gy0) * GLOW_DIV, (gx1 - gx0) * GLOW_DIV, 3), np.float32)
        oy, ox = y0 - gy0 * GLOW_DIV, x0 - gx0 * GLOW_DIV
        full[oy:oy + m.shape[0], ox:ox + m.shape[1]] = m[..., None] * col
        small = full.reshape(gy1 - gy0, GLOW_DIV, gx1 - gx0, GLOW_DIV, 3).mean((1, 3))
        gy1, gx1 = min(gy1, self.glow.shape[0]), min(gx1, self.glow.shape[1])
        self.glow[gy0:gy1, gx0:gx1] += small[:gy1 - gy0, :gx1 - gx0] * amount

    # -- type
    def text(self, s, size, x, y, color=WHITE, alpha=1.0, glow=0.0, anchor="mc", wght=W_CARD, track=None,
             tabular=False, clip=None):
        """Draw a line of type. anchor is two letters: l, m or r for where x sits on the line, and
        c (middle of the cap height), b (baseline) or t (cap top) for where y sits."""
        if alpha <= 0.001 or not s or size < 2:
            return
        width = text_width(s, size, wght, track, tabular)
        left = x - {"l": 0, "m": width / 2, "r": width}[anchor[0]]
        base = y + {"c": CAP * size / 2, "b": 0, "t": CAP * size}[anchor[1]]
        ix, iy = math.floor(left), math.floor(base)
        mask, px, py = text_mask(s, size, wght, track, tabular, left - ix, base - iy)
        self.paint(mask, ix - px, iy - py, color, alpha, glow, clip)

    # -- shapes, drawn three times too large and averaged down
    def shape(self, bbox, draw, color, alpha=1.0, glow=0.0, clip=None, add=False):
        """draw(d, tx) draws white on a PIL ImageDraw; tx maps a frame point to its coordinates."""
        if alpha <= 0.001:
            return
        s = 3
        x0, y0 = math.floor(bbox[0]) - 1, math.floor(bbox[1]) - 1
        x1, y1 = math.ceil(bbox[2]) + 1, math.ceil(bbox[3]) + 1
        x0c, y0c, x1c, y1c = max(x0, -8), max(y0, -8), min(x1, W + 8), min(y1, H + 8)
        if x1c <= x0c or y1c <= y0c:
            return
        im = Image.new("L", ((x1c - x0c) * s, (y1c - y0c) * s), 0)
        draw(ImageDraw.Draw(im), lambda px, py: ((px - x0c) * s, (py - y0c) * s))
        m = np.asarray(im.resize((x1c - x0c, y1c - y0c), Image.BOX), np.float32) / 255
        self.paint(m, x0c, y0c, color, alpha, glow, clip, add)

    def rect(self, x0, y0, x1, y1, color, alpha=1.0, glow=0.0, r=0.0, clip=None, add=False):
        if x1 - x0 < 0.3 or y1 - y0 < 0.3:
            return
        rr = min(r, (x1 - x0) / 2, (y1 - y0) / 2)

        def draw(d, tx):
            a, b = tx(x0, y0), tx(x1, y1)
            d.rounded_rectangle([a[0], a[1], max(a[0], b[0] - 1), max(a[1], b[1] - 1)], radius=rr * 3, fill=255)
        self.shape((x0, y0, x1, y1), draw, color, alpha, glow, clip, add)

    def poly(self, pts, color, alpha=1.0, glow=0.0, clip=None, add=False):
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        self.shape((min(xs), min(ys), max(xs), max(ys)),
                   lambda d, tx: d.polygon([tx(*p) for p in pts], fill=255), color, alpha, glow, clip, add)

    def circle(self, cx, cy, r, color, alpha=1.0, glow=0.0, clip=None, add=False):
        if r <= 0.2:
            return

        def draw(d, tx):
            a, b = tx(cx - r, cy - r), tx(cx + r, cy + r)
            d.ellipse([a[0], a[1], b[0] - 1, b[1] - 1], fill=255)
        self.shape((cx - r, cy - r, cx + r, cy + r), draw, color, alpha, glow, clip, add)

    def ring(self, cx, cy, r, width, color, alpha=1.0, glow=0.0, start=0.0, end=360.0, add=False):
        """A circle's outline, or the arc of it from start to end degrees (clockwise from 3 o'clock)."""
        if r <= 0.5 or width <= 0.1:
            return
        ro = r + width / 2

        def draw(d, tx):
            a, b = tx(cx - ro, cy - ro), tx(cx + ro, cy + ro)
            d.arc([a[0], a[1], b[0] - 1, b[1] - 1], start, end, fill=255, width=max(1, round(width * 3)))
        self.shape((cx - ro, cy - ro, cx + ro, cy + ro), draw, color, alpha, glow, add=add)

    def line(self, pts, width, color, alpha=1.0, glow=0.0, clip=None, add=False):
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        hw = width / 2 + 1

        def draw(d, tx):
            q = [tx(*p) for p in pts]
            d.line(q, fill=255, width=max(1, round(width * 3)), joint="curve")
            rad = width * 1.5
            for px, py in (q[0], q[-1]):
                d.ellipse([px - rad, py - rad, px + rad, py + rad], fill=255)
        self.shape((min(xs) - hw, min(ys) - hw, max(xs) + hw, max(ys) + hw), draw, color, alpha, glow, clip, add)

    # -- pictures
    def image(self, pic, x, y, w, h, alpha=1.0, r=0.0, gain=1.0, clip=None):
        """Place a linear float picture (HxWx3) scaled to w by h with its top-left at (x, y)."""
        if alpha <= 0.001 or w < 1 or h < 1:
            return
        ix, iy = math.floor(x), math.floor(y)
        bw, bh = math.ceil(x + w) - ix, math.ceil(y + h) - iy
        sx, sy = pic.shape[1] / w, pic.shape[0] / h
        if max(sx, sy) > 1.6:  # shrink in one good step first, then place to the sub-pixel
            k = max(sx, sy) / 1.2
            pic = resize(pic, max(1, round(pic.shape[1] / k)), max(1, round(pic.shape[0] / k)), Image.LANCZOS)
            sx, sy = pic.shape[1] / w, pic.shape[0] / h
        m = (sx, 0, (ix - x) * sx, 0, sy, (iy - y) * sy)
        col = np.clip(affine(pic, bw, bh, m), 0, None) * gain
        mask = np.zeros((bh, bw), np.float32)
        rm = rrect_mask(max(1, round(w)), max(1, round(h)), round(r))
        ox, oy = round(x - ix), round(y - iy)
        hh, ww = min(rm.shape[0], bh - oy), min(rm.shape[1], bw - ox)
        mask[oy:oy + hh, ox:ox + ww] = rm[:hh, :ww]
        self.paint(mask, ix, iy, col, alpha, 0.0, clip)

    def sprite(self, mask, m, w, h, x, y, color, alpha=1.0, glow=0.0, clip=None):
        """Composite a mask through an affine map into a w by h window at (x, y)."""
        self.paint(np.clip(affine(mask, w, h, m), 0, 1), x, y, color, alpha, glow, clip)

    # -- whole-frame steps
    def over(self, other, alpha=1.0):
        """Lay another canvas over this one."""
        k = (1 - other.a * alpha)[..., None]
        self.img = self.img * k + other.img * alpha
        self.a = self.a + other.a * alpha * (1 - self.a)
        self.glow += other.glow * alpha

    def blur(self, sigma):
        if sigma > 0.3:
            small = resize(self.img, W // 2, H // 2)
            self.img = resize(gauss(small, sigma / 2), W, H, Image.BICUBIC)

    def dim(self, k):
        self.img *= k
        self.glow *= k

    def finish(self, bloom=1.0):
        """The frame in linear light with its bloom laid on."""
        if bloom <= 0 or not self.glow.any():
            return self.img
        g = self.glow
        halo = 0.55 * gauss(g, 2.0) + 0.3 * gauss(g, 6.0) + 0.15 * gauss(g, 16.0)
        return self.img + resize(halo, W, H, Image.BICUBIC).clip(0, None) * bloom


_DITHER = np.random.RandomState(4).uniform(-0.5, 0.5, (H, W, 1)).astype(np.float32)


def encode(lin):
    """Linear float frame to 8-bit sRGB. Fixed-pattern dither keeps soft glows from banding; black
    stays exactly black and a still frame stays exactly still."""
    v = to_srgb(lin) * 255
    return np.where(v > 0.5, np.clip(v + _DITHER + 0.5, 0, 255), 0).astype(np.uint8)


# ----------------------------------------------------------------- pictures
@functools.lru_cache(None)
def screen_pic(name):
    """One of the app's own dark screenshots, as a linear float picture."""
    return to_linear(np.asarray(Image.open(SCREENS / f"{name}-dark.jpg").convert("RGB"), np.float32) / 255)


@functools.lru_cache(None)
def logo_pic():
    """The openHammy icon, whole and unchanged."""
    return to_linear(np.asarray(Image.open(LOGO).convert("RGB"), np.float32) / 255)
