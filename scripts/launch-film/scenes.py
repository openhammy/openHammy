"""Every beat of the openHammy launch film as a function of the frame number.

draw(f) returns the finished frame as uint8 RGB. Frame timing follows the recipe's Timeline.
"""
import functools
import json

import numpy as np
from PIL import Image

from common import *

NAMES = "openHammy"
WM_SIZE = 124  # capitals of about 90 px
CARD = 199  # capitals of 146 px
SENT = 130

BLENDER_DIR = OUT / "blender"


# ---------------------------------------------------------------- wordmark
@functools.lru_cache(None)
def wm_layout():
    xs, x = [], 0.0
    for ch in NAMES:
        xs.append(x)
        x += text_width(ch, WM_SIZE)
    icon = int(round(0.727 * WM_SIZE * 1.4))
    total = icon + 30 + x
    left = (W - total) / 2
    return left, icon, left + icon + 30, xs, x


@functools.lru_cache(None)
def letter_slices(i):
    """Column slices (x0, x1, mask) of one letter's ink; blocks collapse into these."""
    mask, px, py = text_mask(NAMES[i], WM_SIZE)
    cols = np.where(mask.max(0) > 0.02)[0]
    x0, x1 = cols.min(), cols.max() + 1
    rows = np.where(mask.max(1) > 0.02)[0]
    y0, y1 = rows.min(), rows.max() + 1
    out, step = [], 11
    for a in range(x0, x1, step):
        b = min(a + step, x1)
        out.append((a, b, mask[y0:y1, a:b], y0, y1, py))
    return out


def wordmark(cv, f, q, seed, base=WHITE, alpha=1.0, dy=0.0, icon_alpha=None, glow=0.3):
    """The openHammy wordmark. q=1 is the clean name; q<1 shows interval blocks in zone colours."""
    left, isz, tx, xs, _ = wm_layout()
    cy = 540 + dy
    base_y = cy + CAP * WM_SIZE / 2
    if icon_alpha is None:
        icon_alpha = alpha
    if icon_alpha > 0:
        cv.image(logo_img(isz), left, cy - isz / 2, icon_alpha)
    rng = np.random.RandomState(seed)
    for i, ch in enumerate(NAMES):
        sl = letter_slices(i)
        if q >= 0.999:
            mask, px, py = text_mask(ch, WM_SIZE)
            cv.paint(mask, tx + xs[i] - px, base_y - py, base, alpha, glow)
            continue
        for (a, b, m, y0, y1, py) in sl:
            zc = Z[rng.randint(0, 7)]
            hb = rng.uniform(0.25, 1.0) * CAP * WM_SIZE
            sh = rng.uniform(-1, 1) * 70 * (1 - q)
            h, w = m.shape
            blk = np.zeros_like(m)
            top = max(0, int(py - y0 - hb))
            blk[top:, :] = 1.0
            # block bottoms sit on the baseline; letter slices keep their own rows
            mix = (1 - q) * blk + q * m
            col = zc * (1 - clamp01((q - 0.55) / 0.4)) + base * clamp01((q - 0.55) / 0.4)
            cv.paint(mix, tx + xs[i] + a - text_mask(ch, WM_SIZE)[1],
                     base_y - py + y0 + sh, col, alpha, glow)


# --------------------------------------------------------------------- wall
@functools.lru_cache(None)
def wall():
    names = ["overview"] + [f"wide-{n}" for n in
                            ("today", "plan", "library", "ride", "workout", "history", "training-load", "profile")]
    names += [f"phone-{n}" for n in ("today", "plan", "library", "ride", "ride-detail", "workout",
                                     "history", "profile", "preflight", "completion")]
    order = names + ["wide-ride", "wide-plan", "phone-ride", "phone-today", "wide-workout"]
    cw, ch, g = 340, 212, 12
    im = Image.new("RGB", (6 * cw + 5 * g, 4 * ch + 3 * g), (0, 0, 0))
    for k, n in enumerate(order[:24]):
        s = screen_img(n)
        sc = max(cw / s.width, ch / s.height)
        r = s.resize((int(s.width * sc) + 1, int(s.height * sc) + 1), Image.LANCZOS)
        ox, oy = (r.width - cw) // 2, 0 if "phone" in n else (r.height - ch) // 2
        r = r.crop((ox, oy, ox + cw, oy + ch))
        im.paste(r, ((k % 6) * (cw + g), (k // 6) * (ch + g)))
    w, h = im.size
    k = 0.035 * h
    return im.transform((w, h), Image.QUAD, (0, 0, 0, h, w, h + k, w, -k), Image.BICUBIC)


def draw_wall(cv, f, mult):
    if mult <= 0:
        return
    w0 = wall()
    s = lerp(0.2, 1.0, ease_out(prog(f, 38, 47)))
    x = 960 + (-0.02 * W * max(0, f - 48) / 24)
    im = w0.resize((int(w0.width * s), int(w0.height * s)), Image.LANCZOS)
    cv.image(im, x - im.width / 2, 540 - im.height / 2, mult)


# ------------------------------------------------------------------ helpers
def line_layout(words, size):
    """Word x offsets for a one-line sentence centred on the frame."""
    full = " ".join(words)
    tw = text_width(full, size)
    left = (W - tw) / 2
    xs, acc = [], ""
    for w_ in words:
        xs.append(left + text_width(acc, size) if acc == "" else left + text_width(acc + " ", size))
        acc = (acc + " " + w_).strip()
    return xs, left, tw


def card(cv, s, f, start, cy=540, size=CARD, color=WHITE, alpha=1.0, glow=0.3, drift=True, dx=0.0, dy=0.0):
    sc = 1 + (0.01 * (f - start) / 24 if drift else 0)
    cv.text(s, size * sc, 960 + dx, cy + dy, color, alpha, glow)


def polyline_mask(h, pts, width):
    s = 2
    im = Image.new("L", (W * s, h * s), 0)
    from PIL import ImageDraw
    ImageDraw.Draw(im).line([(x * s, y * s) for x, y in pts], fill=255, width=width * s, joint="curve")
    return np.asarray(im.resize((W, h), Image.LANCZOS), np.float32) / 255


def dashed_mask(h, y, width, dash=36, gap=22):
    m = np.zeros((h, W), np.float32)
    for x in range(0, W, dash + gap):
        m[int(y - width / 2):int(y + width / 2), x:x + dash] = 1
    return m


# ------------------------------------------------------------------- blender
@functools.lru_cache(maxsize=200)
def blender_frame(f):
    p = BLENDER_DIR / f"b{f:04d}.png"
    if not p.exists():
        return None
    return Image.open(p).convert("RGB")


@functools.lru_cache(None)
def screen_rects():
    p = BLENDER_DIR / "screen_rects.json"
    return {int(k): v for k, v in json.loads(p.read_text()).items()} if p.exists() else {}


def power_trace(f, n, scale):
    t = f / 24
    return [(i, 0.5 + 0.28 * np.sin(0.9 * i / 8 + 7 * t) + 0.16 * np.sin(2.3 * i / 8 + 11 * t)
             + 0.08 * np.sin(5.1 * i / 8 + 3 * t)) for i in range(n)]


def strip(cv, f, cx, cy, w, h, a):
    cv.rect(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, np.array([0.06, 0.07, 0.07]), a, 0.2, r=int(h * 0.18))
    n = 60
    pts = [(cx - w / 2 + 16 + (w - 32) * i / (n - 1), cy + h / 2 - 12 - (h - 48) * y)
           for i, y in power_trace(f, n, 1)]
    from PIL import ImageDraw
    x0, y0 = int(cx - w / 2), int(cy - h / 2)
    m = np.zeros((int(h), int(w)), np.float32)
    im = Image.new("L", (int(w), int(h)), 0)
    ImageDraw.Draw(im).line([(x - x0, y - y0) for x, y in pts], fill=255, width=min(7, max(3, int(h / 28))))
    m = np.asarray(im, np.float32) / 255
    cv.paint(m, x0, y0, Z3, a, 0.8)
    ts = min(40, max(14, h * 0.2))
    cv.text("225 W", ts, cx + w / 2 - 20 - text_width("225 W", ts) / 2, cy - h / 2 + ts * 1.2, WHITE, a * clamp01((h - 40) / 60))


# ====================================================================== draw
def draw(f):
    cv = Canvas()
    if f in (0, 1, 2) or f in (461, 462, 463, 486, 487, 488) or f >= 709:
        return cv.finish()

    # ------------------------------ Open
    if f < 174:
        # wall
        wall_mult = 0.0
        if f >= 38:
            wall_mult = lerp(1.0, 0.45, ease_io(prog(f, 48, 56))) * (1 - ease_io(prog(f, 138, 146)))
        draw_wall(cv, f, wall_mult)
        # wordmark and icon
        if f < 48:
            if f <= 21:
                q = ease_out(prog(f, 3, 21))
                al = clamp01((f - 2) / 2)
                wordmark(cv, f, q, seed=f // 2, alpha=al, icon_alpha=0)
            else:
                s_ = 1 + 0.01 * (f - 22) / 24
                out = ease_io(prog(f, 38, 47))
                sc = lerp(1.0, 0.5, out) * s_
                sub = Canvas()
                wordmark(sub, f, 1.0, 0, icon_alpha=ease_out(prog(f, 22, 28)))
                img = sub.finish()
                if abs(sc - 1) > 1e-3:
                    im = Image.fromarray(img).resize((int(W * sc), int(H * sc)), Image.LANCZOS)
                    img = np.zeros((H, W, 3), np.uint8)
                    y0, x0 = (H - im.height) // 2, (W - im.width) // 2
                    src = np.asarray(im)
                    # crop when scaled past the frame
                    sy0, sx0 = max(0, -y0), max(0, -x0)
                    ty0, tx0 = max(0, y0), max(0, x0)
                    hh, ww = min(H - ty0, im.height - sy0), min(W - tx0, im.width - sx0)
                    img[ty0:ty0 + hh, tx0:tx0 + ww] = src[sy0:sy0 + hh, sx0:sx0 + ww]
                cv.img = np.clip(cv.img + img.astype(np.float32) / 255 * (1 - out), 0, 1)
        # words over the wall
        if 83 <= f < 138:
            line = "One" if f < 90 else "One household." if f < 110 else "Eight" if f < 117 else "Eight riders."
            ln = "One household." if f < 110 else "Eight riders."
            xs, left, tw = line_layout(ln.split(), SENT + 40)
            shown = line.split()
            fade = 1 - ease_io(prog(f, 138, 146))
            for k, wd in enumerate(shown):
                cv.text(wd, SENT + 40, xs[k], 540, WHITE, fade, 0.3, align="l")
        # avatars
        if 138 <= f < 174:
            fills = [BRAND, Z2, Z3, Z4, Z5, Z6, Z7, Z1]
            sel = ease_out(prog(f, 161, 173))
            for i in range(8):
                s0 = 138 + 2 * i
                e = ease_out(prog(f, s0, s0 + 8))
                base_x = 960 - (8 * 120 + 7 * 36) / 2 + 60 + i * 156
                x = base_x + (1 - e) * 1100
                if i == 0:
                    r = 60 * (1 + 0.6 * sel)
                    y = 540 - 40 * sel
                    dim = 1.0
                else:
                    r, y, dim = 60, 540, 1 - 0.6 * sel
                col = fills[i] * dim
                cv.circle(x, y, r, col, 1.0, 0.25)
                cv.text("ABCDEFGH"[i], 52 * r / 60, x, y, WHITE, dim, 0)
        return cv.finish()

    # ------------------------------ Demos
    if f < 378:
        if f < 191:
            e = prog(f, 174, 191)
            r = 260 * (1 + 0.03 * e)
            cv.circle(960, 540, r, BRAND, 1.0, 0.35)
            cv.text("A", 300 * (1 + 0.03 * e), 960, 540, WHITE, 1.0, 0)
        elif f < 205:
            xs, left, tw = line_layout("Build a workout.".split(), SENT)
            for k, (wd, st) in enumerate(zip("Build a workout.".split(), (191, 194, 197))):
                if f >= st:
                    cv.text(wd, SENT, xs[k], 540, WHITE, 1.0, 0.3, align="l")
        elif f < 241:
            sz = SENT * 0.7
            xs, left, tw = line_layout("Build a workout.".split(), sz)
            fade = 1 - prog(f, 228, 240)
            for k, wd in enumerate("Build a workout.".split()):
                cv.text(wd, sz, xs[k], 300, WHITE, fade, 0.3, align="l")
            profile(cv, f)
        elif f < 260:
            sentence_ride(cv, f)
        else:
            device_shots(cv, f)
        return cv.finish()

    # ------------------------------ Run and the rest
    if f < 405:
        device_shots(cv, f)
        return cv.finish()
    if f < 428:  # Hold it.
        e = prog(f, 405, 420)
        cv.rect(0, 740, W, 920, Z3 * 0.5, 1.0, 0.2)
        cv.paint(dashed_mask(H, 830, 5)[:], 0, 0, WHITE, 0.9)
        t = f / 24
        pts = []
        for x in range(0, W + 1, 8):
            jit = (np.sin(x / 90 + t * 31) * 0.6 + np.sin(x / 37 - t * 47) * 0.4)
            pts.append((x, 830 + jit * 40 * (1 - e) ** 1.2))
        m = polyline_mask(H, pts, 8)
        cv.paint(m, 0, 0, Z3, 1.0, 0.9)
        sc = 1 + 0.01 * (f - 405) / 24
        word_two(cv, "Hold ", "it.", CARD * sc, 960, 470, WHITE, Z3 if f >= 420 else WHITE,
                 0.9 if f >= 420 else 0.3)
        return cv.finish()
    if f < 446:  # Shift it.
        sc = 1 + 0.01 * (f - 428) / 24
        rise = 0.0
        val = 12
        pulse = 0.0
        for st, v in ((434, 13), (440, 14)):
            if f >= st:
                val = v
                k = f - st
                if k < 5:
                    pulse = 1 - k / 5
                    rise = 12 * pulse
        word_two(cv, "Shift ", "it.", CARD * sc, 960, 470 - rise, WHITE, Z2, 0.5 + 1.0 * pulse)
        cv.text(f"Gear {val} of 24", 80, 960, 700, WHITE, 0.9, 0.2 + 0.8 * pulse)
        return cv.finish()
    if f < 461:  # Ramp it.
        al = 1 - prog(f, 457, 461)
        chars = [c for c in "Ramp it."]
        sz = CARD
        tw = text_width("Ramp it.", sz)
        left = 960 - tw / 2
        flat = ease_io(prog(f, 452, 456))
        gk = 0
        for i, c in enumerate(chars):
            if c == " ":
                continue
            fe = 446 + gk
            if f >= fe:
                step = -gk * 26 * (1 - flat)
                pop = 0.0
                x = left + text_width("".join(chars[:i]), sz)
                cv.text(c, sz, x, 540 + step, Z[gk], al * clamp01((f - fe + 1) / 2), 0.6, align="l")
            gk += 1
        return cv.finish()
    if f < 486:  # Sync it. (Sync starts at 464 with fade up)
        al = clamp01((f - 463) / 4)
        e = ease_out(prog(f, 464, 478))
        tw = text_width("Sync it.", CARD)
        if f < 478:
            off = (1 - e) * 900
            cv.text("Sync it.", CARD, 960 - off, 540, BRAND, al, 0.7)
            cv.text("Sync it.", CARD, 960 + off, 540, WHITE, al * 0.5, 0.0)
        else:
            k = f - 478
            pulse = max(0.0, 1 - k / 8)
            cv.text("Sync it.", CARD, 960, 540 - 6 * pulse, WHITE, 1.0, 0.4 + 1.2 * pulse)
            if pulse > 0:
                cv.text("Sync it.", CARD, 960, 540, BRAND, 0.5 * pulse, 0.8)
        return cv.finish()
    if f < 534:  # Pause it.
        ff = min(f, 500)
        e = clamp01((ff - 489) / 11) ** 1.6
        word = "Pause it."
        tw = text_width(word, CARD)
        bars_w = 150
        group = tw + 60 + bars_w
        x0 = 960 - group / 2
        x = lerp(-tw, x0, e)
        cv.text(word, CARD, x, 540, WHITE, 1.0, 0.3, align="l")
        if ff >= 500:
            bx = x0 + tw + 60
            for k in range(2):
                cv.rect(bx + k * 90, 540 - 73, bx + k * 90 + 40, 540 + 73, WHITE, 1.0, 0.5, r=8)
        return cv.finish()
    if f < 555:  # Export it.
        p = ease_io(prog(f, 540, 552))
        sc = 1 + 0.01 * (f - 534) / 24
        cw_, ch_ = lerp(900, 160, p), lerp(500, 200, p)
        cy_ = lerp(540, 800, p)
        cv.rect(960 - cw_ / 2, cy_ - ch_ / 2, 960 + cw_ / 2, cy_ + ch_ / 2, Z5, lerp(0.85, 1.0, p), 0.5, r=int(lerp(28, 14, p)))
        # folded corner and crease
        fold = lerp(0, 46, p)
        if fold > 2:
            xr, yt = 960 + cw_ / 2, cy_ - ch_ / 2
            cv.poly([(xr - fold, yt), (xr, yt), (xr, yt + fold)], np.array([0, 0, 0], np.float32), 1.0)
            cv.poly([(xr - fold, yt), (xr, yt + fold), (xr - fold, yt + fold)], Z5 * 0.7, 1.0)
        crease = np.sin(np.pi * prog(f, 540, 552))
        if crease > 0.05:
            cv.rect(960 - cw_ / 2, cy_ - 2, 960 + cw_ / 2, cy_ + 2, np.array([0.2, 0.08, 0.0], np.float32), crease)
        if p > 0.6:
            cv.text(".fit", 44, 960, cy_ + 20, WHITE, clamp01((p - 0.6) / 0.4), 0)
        wy = lerp(540, 380, p)
        cv.text("Export it.", CARD * sc, 960, wy, WHITE, 1.0, 0.3)
        return cv.finish()
    if f < 578:  # Upload it.
        fill = prog(f, 558, 576)
        rise = 8 * ease_out(prog(f, 576, 580))
        cv.text("Upload it.", CARD * (1 + 0.01 * (f - 555) / 24), 960, 500 - rise, WHITE, 1.0, 0.3)
        if f >= 558:
            bw = 760
            cv.rect(960 - bw / 2, 640, 960 + bw / 2, 646, Z4 * 0.25, 1.0)
            if fill > 0:
                cv.rect(960 - bw / 2, 640, 960 - bw / 2 + bw * fill, 646, Z4, 1.0, 0.9)
            if 576 <= f < 580:
                cv.circle(960 + bw / 2, 643, 14 * (1 - (f - 576) / 4), Z4, 0.9, 1.0)
        return cv.finish()
    if f < 600:  # Keep it.
        return keep_card(cv, f)
    # f600.. Offer, roll call, close
    if f < 636:
        return offer(cv, f)
    if f < 671:
        return roll_call(cv, f)
    if f < 709:
        return wordmark_close(cv, f)
    return cv.finish()


def word_two(cv, a, b, size, cx, cy, ca, cb, glow_b):
    wa, wb = text_width(a, size), text_width(b, size)
    left = cx - (wa + wb) / 2
    cv.text(a.rstrip(), size, left, cy, ca, 1.0, 0.3, align="l")
    cv.text(b, size, left + wa, cy, cb, 1.0, glow_b, align="l")


# --------------------------------------------------------------------- demos
PROFILE = [  # kind, width, h0, h1 (share of 500 px)
    ("warm", 480, 0.60, 0.90),
    ("int", 200, 1.0, 1.0), ("rec", 90, 0.62, 0.62),
    ("int", 200, 1.0, 1.0), ("rec", 90, 0.62, 0.62),
    ("int", 200, 1.0, 1.0), ("rec", 90, 0.62, 0.62),
    ("cool", 220, 0.50, 0.40),
]
KIND = {"warm": Z2, "int": Z3, "rec": Z1, "cool": Z1}


def profile(cv, f):
    gap = 6
    total = sum(b[1] for b in PROFILE) + gap * (len(PROFILE) - 1)
    x = 960 - total / 2
    base = 940
    for k, (kind, w_, h0, h1) in enumerate(PROFILE):
        start = 205 if k == 0 else 207 + 2 * (k - 1)
        grow = 1.0 if k == 0 else ease_out(prog(f, start, start + 4))
        if f >= start and grow > 0:
            col = KIND[kind]
            a0, a1 = h0 * 500 * grow, h1 * 500 * grow
            pulse = 0.25 + 0.1 * np.sin((f - start) / 3)
            cv.poly([(x, base), (x, base - a0), (x + w_, base - a1), (x + w_, base)], col, 1.0, pulse)
        x += w_ + gap


def sentence_ride(cv, f):
    words = "Ride an interval.".split()
    xs0, left0, tw0 = line_layout(words, SENT)
    gapw = 440 * ease_out(prog(f, 247, 259))
    # left words shift left, right word shifts right to make a gap between "an" and "interval."
    xs = [xs0[0] - gapw / 2, xs0[1] - gapw / 2, xs0[2] + gapw / 2]
    for wd, x in zip(words, xs):
        cv.text(wd, SENT, x, 540, WHITE, 1.0, 0.3, align="l")
    if gapw > 4:
        cx = (xs[1] + text_width("an", SENT) + xs[2]) / 2
        w = lerp(40, 420, ease_out(prog(f, 247, 259)))
        strip(cv, f, cx, 540, w, 120 * min(1, w / 220), 1.0)


def device_shots(cv, f):
    """Frames 260 to 404: Blender laptop and phone, with the strip and the verb word over them."""
    b = blender_frame(f)
    if f < 289:
        words = "Ride an interval.".split()
        xs0, left0, tw0 = line_layout(words, SENT)
        gapw = 440
        al_t = 1 - prog(f, 260, 270)
        if al_t > 0:
            xs = [xs0[0] - gapw / 2, xs0[1] - gapw / 2, xs0[2] + gapw / 2]
            for wd, x in zip(words, xs):
                cv.text(wd, SENT, x, 540, WHITE, al_t, 0.3, align="l")
        rects = screen_rects()
        tgt = rects.get(276, (360, 140, 1560, 820))
        e = ease_io(prog(f, 260, 278))
        cx0, cy0 = (xs0[1] + text_width("an", SENT) + xs0[2]) / 2, 540
        x0, y0, x1, y1 = tgt
        cx = lerp(cx0 + 0, (x0 + x1) / 2, e)
        cy = lerp(cy0, (y0 + y1) / 2, e)
        w = lerp(420, x1 - x0, e)
        h = lerp(120, y1 - y0, e)
        la = ease_io(prog(f, 266, 282))
        if b is not None:
            cv.image(b, 0, 0, la)
        sa = 1 - ease_io(prog(f, 266, 280))
        if sa > 0:
            strip(cv, f, cx, cy, w, h, sa)
        return
    if b is not None:
        cv.image(b, 0, 0, 1.0 - ease_io(prog(f, 392, 400)))
    if f >= 392:
        k = prog(f, 392, 400)
        if f >= 392:
            # the phone's screen dissolves into the white word
            cv.text("Ride it.", CARD * (0.94 + 0.06 * ease_out(k)), 960, 540, WHITE, ease_io(k), 0.3)


# ------------------------------------------------------------------------ keep
def keep_card(cv, f):
    fx, fy, fw, fh = 960, 790, 520, 260
    ap = clamp01((f - 578) / 3)
    e = prog(f, 580, 590) ** 2
    word_y = lerp(520, 880, e)
    word_s = lerp(1.0, 0.3, e)
    if e < 1:
        cv.text("Keep it.", CARD * word_s * (1 + 0.01 * (f - 578) / 24), 960, word_y, WHITE, 1.0 - 0.0, 0.3)
    grey = Z1
    # back panel
    cv.rect(fx - fw / 2, fy - fh / 2, fx + fw / 2, fy + fh / 2, np.zeros(3, np.float32), 0.0)
    # front panel hides the dropping word
    if f >= 578:
        fa = ap
        cv.rect(fx - fw / 2, fy - fh / 2 + 40, fx + fw / 2, fy + fh / 2, np.zeros(3, np.float32), 1.0)
        cv.rect(fx - fw / 2, fy - fh / 2 + 40, fx + fw / 2, fy - fh / 2 + 46, grey, fa, 0.3)
        cv.rect(fx - fw / 2, fy + fh / 2 - 6, fx + fw / 2, fy + fh / 2, grey, fa, 0.3)
        cv.rect(fx - fw / 2, fy - fh / 2 + 40, fx - fw / 2 + 6, fy + fh / 2, grey, fa, 0.3)
        cv.rect(fx + fw / 2 - 6, fy - fh / 2 + 40, fx + fw / 2, fy + fh / 2, grey, fa, 0.3)
        cv.rect(fx - fw / 2, fy - fh / 2 + 6, fx - fw / 2 + 180, fy - fh / 2 + 42, grey, fa * 0.8, 0.2, r=8)
        cv.text("3:00", 70, fx, fy + 28, WHITE, fa, 0.3)
        # lid closing at f590
        lid = ease_io(prog(f, 586, 590))
        if f >= 586:
            top = fy - fh / 2 + 40
            lift = 70 * (1 - lid)
            cv.poly([(fx - fw / 2, top), (fx + fw / 2, top), (fx + fw / 2 - 20, top - lift), (fx - fw / 2 + 20, top - lift)],
                    grey * (0.55 if lid < 1 else 0.9), 1.0, 0.3)
    if f >= 592:
        t = (f - 592) / 8.6
        xr = lerp(-300, 2700, t)
        slope = 0.4
        # swept area behind the band's leading edge is black
        ys = np.arange(H)
        edge = (xr + (ys - 540) * slope).astype(int)
        for y in range(0, H, 1):
            xe = int(np.clip(edge[y], 0, W))
            cv.img[y, :xe] = 0
        gy = np.clip(edge // 4, 0, W // 4)
        for y in range(H // 4):
            cv.glow[y, :int(gy[y * 4])] = 0
        bw = 480
        sw = bw / 7
        for k in range(7):
            xa, xb = xr - bw + k * sw, xr - bw + (k + 1) * sw
            cv.poly([(xa - 540 * slope, 0), (xb - 540 * slope, 0), (xb + 540 * slope, H), (xa + 540 * slope, H)], Z[k], 1 - prog(f, 597.5, 600.5), 0.4)
    return cv.finish()


# ------------------------------------------------------------------------ offer
def offer(cv, f):
    size = 160
    full = "Host it for free."
    tw = text_width(full, size)
    left = 960 - tw / 2
    cv.text("Host it", size, left, 540, WHITE, 1.0, 0.3, align="l")
    pre = text_width("Host it ", size)
    if f >= 608:
        n = min(9, f - 608 + 1)
        s = "for free."[:n]
        cols = [BRAND, Z2, Z3, Z4, Z5, Z6, Z7, WHITE]
        cv.text("for ", size, left + pre, 540, WHITE, 1.0, 0.3, align="l") if n >= 4 else \
            cv.text(s, size, left + pre, 540, WHITE, 1.0, 0.3, align="l")
        if n >= 4:
            fx = left + pre + text_width("for ", size)
            col = WHITE
            if 617 <= f <= 624:
                col = cols[f - 617]
            cv.text("free."[: n - 4], size, fx, 540, col, 1.0, 0.9 if col is not WHITE else 0.3, align="l")
    return cv.finish()


# ------------------------------------------------------------------- roll call
ROLL = ["Today", "Plan", "Library", "Ride", "Free ride", "Ramp Test", "History", "Training load", "Backups"]


def roll_call(cv, f):
    p = lerp(0.6, 8.0, (f - 636) / 34.0)
    zc = [Z2, Z3, Z4, Z5, Z6, Z7, Z2, Z3, Z4]
    cen = int(round(p))
    cv.rect(0, 540 - 120, W, 540 + 120, np.array([0.38, 0.38, 0.4], np.float32), 1.0)
    for i, name in enumerate(ROLL):
        d = i - p
        ad = abs(d)
        if ad > 2.2:
            continue
        sc = 1 - 0.4 * min(ad, 1)
        br = 1 - 0.6 * min(ad, 1)
        fade = clamp01(2.2 - ad) if ad > 1.2 else 1.0
        cv.text(name, 160 * sc, 960, 540 + d * 210, WHITE if ad < 0.5 else zc[i], br * fade, 0.5 * (1 - min(ad, 1)))
    return cv.finish()


# ------------------------------------------------------------- wordmark close
def wordmark_close(cv, f):
    if f < 678:
        rise = 60 * (1 - ease_out(prog(f, 671, 677)))
        a = clamp01((f - 670) / 3)
        wordmark(cv, f, 1.0, 0, base=Z1, alpha=a, dy=rise, icon_alpha=a, glow=0.2)
    elif f < 685:
        base = Z1 + (WHITE - Z1) * prog(f, 678, 684)
        wordmark(cv, f, 1.0, 0, base=base, glow=0.3)
    elif f < 696:
        wordmark(cv, f, 0.0, 100 + f, base=WHITE, glow=0.4)
    else:
        wordmark(cv, f, 1.0, 0, base=WHITE, glow=0.3)
    return cv.finish()
