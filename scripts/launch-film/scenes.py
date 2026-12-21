"""Every beat of the openHammy launch film as a function of the frame number.

draw(f) returns the frame in linear light (encode() in common.py makes it sRGB); f may fall between
two frames, which is how render.py gets its motion blur. Frame numbers come from timeline.py.
"""
import functools
import json
import math

import numpy as np
from PIL import Image

import timeline as T
from common import *

CARD = 199   # capitals of 146 px, 13.5 percent of the frame height
SENT = 150   # the three demo sentences
WM = 150     # the wordmark
CX, CY = W / 2, H / 2
BLENDER_DIR = OUT / "blender"


def drift(f, start, rate=0.012):
    """Held type never stands quite still: about one percent a second."""
    return 1 + rate * (f - start) / FPS


def hash01(*k):
    """A fixed pseudo-random number in 0..1 for a key."""
    x = math.sin(sum((i + 1) * 12.9898 * v for i, v in enumerate(k))) * 43758.5453
    return x - math.floor(x)


# ================================================================ wordmark
SLICE = 12


@functools.lru_cache(None)
def wm_geom():
    mask, pad, base = text_mask("openHammy", WM)
    tw = text_width("openHammy", WM)
    cols = np.where(mask.max(0) > 0.02)[0]
    a0, a1 = cols.min(), cols.max() + 1
    slices = []
    for a in range(a0, a1, SLICE):
        b = min(a + SLICE, a1)
        rows = np.where(mask[:, a:b].max(1) > 0.3)[0]
        ink = (rows.min(), rows.max() + 1) if len(rows) else None
        slices.append((a, b, ink))
    icon = round(CAP * WM * 1.4)
    return mask, pad, base, tw, slices, icon, 38


# The opening picture is a workout profile: (share of the width, zone, height at start, at end)
WM_PROFILE = [(0.19, 1, 0.34, 0.62), (0.13, 2, 0.8, 0.8), (0.05, 0, 0.36, 0.36), (0.13, 2, 0.8, 0.8),
              (0.05, 0, 0.36, 0.36), (0.09, 3, 0.94, 0.94), (0.04, 0, 0.36, 0.36), (0.07, 4, 1.06, 1.06),
              (0.04, 0, 0.36, 0.36), (0.06, 5, 1.18, 1.18), (0.15, 0, 0.46, 0.28)]
WM_BAR = 176  # the tallest bar's height before the 1.18 above


def wm_bar(u):
    """Zone and height of the profile at u in 0..1 across the wordmark."""
    x = 0.0
    for share, zone, h0, h1 in WM_PROFILE:
        if u < x + share or zone == 0 and x + share > 0.999:
            return zone, lerp(h0, h1, clamp01((u - x) / share)) * WM_BAR
        x += share
    return 0, 0.3 * WM_BAR


def wordmark(cv, f, cx, state, alpha=1.0, base_col=WHITE):
    """The name "openHammy", its left edge found from its centre cx.

    state(i, u) gives each slice (rise 0..1, fold 0..1, wobble): rise grows the profile bar from
    the baseline, fold turns the bar into its slice of the letters and its colour into base_col."""
    mask, pad, base, tw, slices, _, _ = wm_geom()
    h, w = mask.shape
    left = cx - tw / 2
    ix = math.floor(left)
    fx = left - ix
    if fx > 0.02:
        mask = text_mask("openHammy", WM, fx=fx)[0]
    y_top = round(CY + CAP * WM / 2) - base
    out_a = np.zeros((h + 80, w), np.float32)
    out_c = np.zeros((h + 80, w, 3), np.float32)
    lift = 80  # head room for bars taller than the letters
    glow_a = np.zeros_like(out_a)
    n = len(slices)
    for i, (a, b, ink) in enumerate(slices):
        u = (i + 0.5) / n
        rise, fold, wob = state(i, u)
        if rise <= 0 and fold <= 0:
            continue
        zone, bh = wm_bar(u)
        bh *= rise * (1 + wob)
        top0, bot0 = base - bh, float(base)
        if ink is None:
            top1 = bot1 = base - CAP * WM / 2
        else:
            top1, bot1 = ink
        q = ease_io(fold)
        top, bot = lerp(top0, top1, q), lerp(bot0, bot1, q)
        letter = prog(fold, 0.72, 1.0)
        gap = 3 * (1 - prog(fold, 0.3, 0.8))
        col = mix(Z[zone], base_col, prog(fold, 0.45, 0.95))
        ys = np.arange(h + 80, dtype=np.float32) - lift
        bar = np.clip(np.minimum(ys + 1 - top, bot - ys), 0, 1)
        xs = np.arange(a, b, dtype=np.float32)
        colcov = np.clip(np.minimum(xs + 1 - (a + gap / 2), (b - gap / 2) - xs), 0, 1)
        m = bar[:, None] * colcov[None, :] * (1 - letter)
        m[lift:lift + h] += mask[:, a:b] * letter
        out_a[:, a:b] = m
        out_c[:, a:b] = col
        glow_a[:, a:b] = m * (1 - prog(fold, 0.45, 0.95))
    cv.paint(out_a, ix - pad, y_top - lift, out_c, alpha)
    if glow_a.any():
        gx, gy = max(ix - pad, 0), max(y_top - lift, 0)
        cv._glow(glow_a[gy - (y_top - lift):, gx - (ix - pad):] * alpha, gx, gy,
                 out_c[gy - (y_top - lift):, gx - (ix - pad):], 0.5)


def icon(cv, cx_text, alpha=1.0, scale=1.0, dx=0.0, dy=0.0):
    """The openHammy icon, whole and unchanged, to the left of a wordmark centred on cx_text."""
    _, _, _, tw, _, size, gap = wm_geom()
    s = size * scale
    x = cx_text - tw / 2 - gap - size / 2 + dx
    cv.image(logo_pic(), x - s / 2, CY + dy - s / 2, s, s, alpha)


def lockup_cx():
    """Centre of the wordmark's text when the icon stands beside it and the pair is centred."""
    _, _, _, _, _, size, gap = wm_geom()
    return CX + (size + gap) / 2


def open_wordmark(cv, f):
    def state(i, u):
        rise = ease_back(prog(f, T.WM_BUILD + 7 * u, T.WM_BUILD + 7 * u + 6), 2.2)
        fold = prog(f, T.WM_COLLAPSE + 3 * u, T.WM_DONE - 2 + 2 * u)
        wob = 0.16 * math.sin(f * 1.9 + i * 1.3) * prog(f, T.WM_BUILD + 7, T.WM_COLLAPSE) * (1 - fold)
        return rise, fold, wob
    make_room = ease_io(prog(f, T.ICON_IN[0] - 2, T.ICON_IN[1]))
    out = ease_in(prog(f, *T.SPREAD), 2)
    sc = drift(f, T.WM_DONE, 0.02) * lerp(1.0, 0.55, out) * lerp(1.6, 1.0, ease_io(prog(f, T.WM_COLLAPSE - 2, T.WM_DONE)))
    cx = lerp(CX, lockup_cx(), make_room)
    al = 1 - prog(f, T.SPREAD[0] + 2, T.SPREAD[1] - 1)
    if al <= 0:
        return
    sub = Canvas()
    wordmark(sub, f, cx, state)
    ia = ease_out(prog(f, *T.ICON_IN))
    if ia > 0:
        icon(sub, cx, ia, lerp(0.86, 1.0, ease_back(prog(f, *T.ICON_IN))), dx=-14 * (1 - ia))
    place(cv, sub, sc, al)


def place(cv, sub, scale=1.0, alpha=1.0, cx=CX, cy=CY, dx=0.0, dy=0.0):
    """Lay a canvas over cv, scaled about (cx, cy) and then moved by (dx, dy)."""
    if abs(scale - 1) > 1e-4 or dx or dy:
        k = 1 / scale
        m = (k, 0, cx - (cx + dx) * k, 0, k, cy - (cy + dy) * k)
        sub.img = np.clip(affine(sub.img, W, H, m), 0, None)
        sub.a = np.clip(affine(sub.a, W, H, m), 0, 1)
        gm = (k, 0, m[2] / GLOW_DIV, 0, k, m[5] / GLOW_DIV)
        sub.glow = np.clip(affine(sub.glow, W // GLOW_DIV, H // GLOW_DIV, gm, Image.BILINEAR), 0, None)
    cv.over(sub, alpha)


def close_wordmark(cv, f):
    """The roll call's wheel turns once more and its last row is the name itself; it breaks into
    the profile it was built from, and comes to rest."""
    cx = lockup_cx()
    turn = ease_io(prog(f, T.CLOSE - 1.6, T.CLOSE + 0.4), 2)
    if turn <= 0:
        return
    grey = mix(Z1 * 0.6, WHITE, max(turn ** 1.5 * 0.55, ease_io(prog(f, *T.CLOSE_WHITE))))

    def state(i, u):
        if f < T.CLOSE_BREAK:
            return 1.0, 1.0, 0.0
        back = prog(f, T.STOP - 5 + 2 * u, T.STOP - 1 + u)
        beat = math.floor((f - T.CLOSE_BREAK) / 2)
        wob = (hash01(i, beat) - 0.45) * 0.7 * (1 - back)
        return 1.0, back if f >= T.STOP - 5 else 0.0, wob
    sub = Canvas()
    wordmark(sub, f, cx, state, base_col=grey)
    icon(sub, cx)
    sc = 1.0 if f >= T.STOP else drift(f, T.CLOSE, 0.02) / drift(T.STOP, T.CLOSE, 0.02)
    place(cv, sub, sc * lerp(0.62, 1.0, turn), clamp01(turn * 2.4), dy=420 * math.sin((1 - turn) * 0.5))


# ==================================================================== wall
WIDE, PHONE, GAP = (448, 280), (216, 468), 22
WALL = [("w", "history ride library training-load today workout"),
        ("p", "today workout ride-detail completion"),
        ("w", "workout plan overview profile ride history"),
        ("p", "preflight ride plan history"),
        ("w", "training-load today ride library workout plan"),
        ("p", "library profile today ride-detail"),
        ("w", "plan profile history overview training-load library")]
TILT = math.radians(-7)


@functools.lru_cache(None)
def wall_columns():
    cols, x = [], 0
    for kind, names in WALL:
        tw, th = WIDE if kind == "w" else PHONE
        names = names.split()
        strip = np.zeros((len(names) * th + (len(names) - 1) * GAP, tw, 3), np.float32)
        for k, n in enumerate(names):
            pic = screen_pic("overview" if n == "overview" else ("wide-" if kind == "w" else "phone-") + n)
            want = round(pic.shape[0] * tw / th)
            off = (pic.shape[1] - want) // 2
            small = np.clip(resize(pic[:, off:off + want], tw, th, Image.LANCZOS), 0, None)
            small *= rrect_mask(tw, th, 16 if kind == "w" else 26)[..., None]
            strip[k * (th + GAP):k * (th + GAP) + th] = small
        cols.append((x, strip))
        x += tw + GAP
    return cols, x - GAP


def draw_wall(cv, f, gain):
    if gain <= 0.003:
        return
    cols, total = wall_columns()
    s = lerp(0.16, 1.0, ease_out(prog(f, *T.SPREAD), 4)) * drift(f, T.SPREAD[1], 0.014)
    co, si = math.cos(TILT), math.sin(TILT)
    for i, (X, strip) in enumerate(cols):
        sh, sw = strip.shape[:2]
        qx = X - total / 2
        qy = -sh / 2 + (1 if i % 2 == 0 else -1) * (28 + 15 * (f - T.SPREAD[1]) / FPS)
        cs = [(CX + s * (co * x - si * y), CY + s * (si * x + co * y))
              for x, y in ((qx, qy), (qx + sw, qy), (qx + sw, qy + sh), (qx, qy + sh))]
        bx0, by0 = max(0, math.floor(min(c[0] for c in cs))), max(0, math.floor(min(c[1] for c in cs)))
        bx1, by1 = min(W, math.ceil(max(c[0] for c in cs))), min(H, math.ceil(max(c[1] for c in cs)))
        if bx1 <= bx0 or by1 <= by0:
            continue
        m = (co / s, si / s, (co * (bx0 - CX) + si * (by0 - CY)) / s - qx,
             -si / s, co / s, (-si * (bx0 - CX) + co * (by0 - CY)) / s - qy)
        cv.img[by0:by1, bx0:bx1] += np.clip(affine(strip, bx1 - bx0, by1 - by0, m), 0, None) * gain


def words_on(cv, f, words, starts, size, y=CY, alpha=1.0, wght=W_TEXT):
    """A centred line whose words arrive on their own frames, each with a short rise."""
    line = " ".join(words)
    xs, width = layout(line, size, wght)
    left, k = CX - width / 2, 0
    for wd, st in zip(words, starts):
        e = ease_out(prog(f, st, st + 4))
        if e > 0:
            cv.text(wd, size, left + xs[k], y + 14 * (1 - e), WHITE, alpha * e, anchor="lc", wght=wght)
        k += len(wd) + 1


AVATARS = "AMJSLTKN"
AV_FILL = [BRAND, Z2, Z3, Z4, Z5, Z6, Z7, Z1]
AV_D, AV_GAP = 150, 40


def avatar(cv, x, y, d, initial, fill, dim=1.0, alpha=1.0, glow=0.25):
    cv.circle(x, y, d / 2, fill * dim, alpha, glow)
    cv.text(initial, d * 0.46, x, y, WHITE * dim, alpha, wght=W_CARD)


def open_scene(cv, f):
    # the wall of screens, bright as it spreads, then dimmed and out of focus behind the words
    if f >= T.SPREAD[0]:
        gain = 1.25 * prog(f, T.SPREAD[0], T.SPREAD[0] + 5)
        gain *= lerp(1.0, 0.42, ease_io(prog(f, *T.WALL_DIM)))
        back = ease_io(prog(f, T.W_ONE - 8, T.W_ONE + 2))
        gain *= lerp(1.0, 0.55, back) * (1 - ease_io(prog(f, *T.WALL_OUT)))
        draw_wall(cv, f, gain)
        cv.blur(5.5 * back)
    open_wordmark(cv, f)
    if T.W_ONE <= f < T.WALL_OUT[1]:
        out = 1 - prog(f, T.WALL_OUT[0] - 2, T.WALL_OUT[0] + 6)
        size = 176 * drift(f, T.W_ONE)
        a1 = 1 - prog(f, T.W_EIGHT - 3, T.W_EIGHT)
        words_on(cv, f, ["One", "household."], (T.W_ONE, T.W_HOUSEHOLD), size, alpha=a1)
        words_on(cv, f, ["Eight", "riders."], (T.W_EIGHT, T.W_RIDERS), size, alpha=out)
    if f >= T.AVATARS_IN:
        pick = ease_io(prog(f, *T.AVATAR_PICK))
        row = len(AVATARS) * AV_D + (len(AVATARS) - 1) * AV_GAP
        for i, ch in enumerate(AVATARS):
            t = (f - (T.AVATARS_IN + 2 * i)) / FPS
            if t <= 0:
                continue
            e = spring(t, 1.5, 9.0)
            x = CX - row / 2 + AV_D / 2 + i * (AV_D + AV_GAP) + (1 - e) * 1500
            if i == 0:
                avatar(cv, x - 34 * pick, CY - 36 * pick, AV_D * (1 + 0.6 * pick), ch, AV_FILL[i], glow=0.25 + 0.5 * pick)
            else:
                avatar(cv, x + 34 * pick, CY, AV_D, ch, AV_FILL[i], dim=1 - 0.62 * pick)


# =================================================================== demos
def avatar_shot(cv, f):
    e = prog(f, T.CUT_AVATAR, T.CUT_BUILD)
    d = 520 * (1 + 0.035 * e)
    cv.circle(CX, CY, d / 2, BRAND, 1.0, 0.45)
    cv.text(AVATARS[0], d * 0.46, CX, CY, WHITE)
    sweep = 360 * ease_out(prog(f, T.CUT_AVATAR, T.CUT_BUILD - 3), 2.2)
    cv.ring(CX, CY, d / 2 + 34, 7, WHITE, 0.92, 0.5, start=-90, end=-90 + max(sweep, 26))


# 3x12 Sweet Spot, as the app draws it: (zone, minutes, share of FTP at start, at end)
SWEET_SPOT = [(1, 10, 0.50, 0.75), (2, 12, 0.90, 0.90), (0, 4, 0.55, 0.55), (2, 12, 0.90, 0.90),
              (0, 4, 0.55, 0.55), (2, 12, 0.90, 0.90), (0, 4, 0.55, 0.55), (0, 6, 0.45, 0.45)]
PROFILE_W, PROFILE_H, PROFILE_BASE = 1480, 480, 900


def profile(cv, f):
    """The workout's blocks rise on a baseline, one after another, under the FTP line."""
    total = sum(b[1] for b in SWEET_SPOT)
    gap = 7
    unit = (PROFILE_W - gap * (len(SWEET_SPOT) - 1)) / total
    x = CX - PROFILE_W / 2
    ftp_y = PROFILE_BASE - PROFILE_H
    mins = 0.0
    for k, (zone, minutes, p0, p1) in enumerate(SWEET_SPOT):
        start = T.CUT_PROFILE + T.PROFILE_BLOCKS * k
        w_ = minutes * unit
        t = (f - start) / FPS
        grow = 1.0 if k == 0 and f < start + 1 else (spring(t + (0.07 if k == 0 else 0), 2.6, 9.0) if t > 0 else 0.0)
        if grow > 0:
            h0, h1 = p0 * PROFILE_H * grow, p1 * PROFILE_H * grow
            pulse = 0.34 + 0.3 * math.exp(-max(t, 0) * 7)
            pts = [(x, PROFILE_BASE), (x, PROFILE_BASE - h0), (x + w_, PROFILE_BASE - h1), (x + w_, PROFILE_BASE)]
            cv.poly(pts, Z[zone], 1.0, pulse)
            mins += minutes * clamp01((math.floor(f) - start) / 3)
        x += w_ + gap
    # the FTP line and the label draw across as the blocks arrive
    reach = ease_out(prog(f, T.CUT_PROFILE, T.CUT_PROFILE + T.PROFILE_BLOCKS * 8))
    x0 = CX - PROFILE_W / 2
    xe = x0 + PROFILE_W * reach
    dash, space = 14, 10
    xd = x0
    while xd < xe:
        cv.rect(xd, ftp_y - 1.5, min(xd + dash, xe), ftp_y + 1.5, WHITE, 0.5)
        xd += dash + space
    cv.text("FTP 248 W", 42, CX + PROFILE_W / 2, ftp_y - 38, LABEL_2, prog(f, T.CUT_PROFILE + 2, T.CUT_PROFILE + 8),
            anchor="rc", wght=W_TEXT)
    la = prog(f, T.CUT_PROFILE + 1, T.CUT_PROFILE + 6)
    cv.text("3×12 Sweet Spot", 50, x0, PROFILE_BASE + 64, WHITE, la, anchor="lc", wght=W_TEXT)
    m = int(mins)
    cv.text(f"{m // 60}:{m % 60:02d}:00", 50, CX + PROFILE_W / 2, PROFILE_BASE + 64, LABEL_2, la, anchor="rc",
            wght=W_TEXT, tabular=True)


def build_scene(cv, f):
    words = ["Build", "a", "workout."]
    if f < T.CUT_PROFILE:
        words_on(cv, f, words, T.BUILD_WORDS, SENT * drift(f, T.CUT_BUILD))
        return
    fade = 1 - prog(f, *T.PROFILE_OUT)
    cv.text(" ".join(words), SENT * 0.62 * drift(f, T.CUT_PROFILE), CX, 235, WHITE, fade, wght=W_TEXT)
    profile(cv, f)


def trace_y(x, t):
    """The live power trace: a wandering line, moving left as time passes."""
    p = x / 90 + t * 5.2
    return 0.5 * math.sin(p) + 0.3 * math.sin(2.3 * p + 1.1) + 0.2 * math.sin(4.1 * p + 0.4)


STRIP_EDGE, STRIP_FILL = hexc("3a3a3e"), hexc("15171c")
STRIP_NUM, STRIP_INSET = 0.55, 0.18   # the strip's figure: font size and left margin, as parts of the strip's height


def strip_panel(cv, x0, y0, x1, y1, r, edge=1.0, fill=1.0):
    cv.rect(x0 - 2, y0 - 2, x1 + 2, y1 + 2, STRIP_EDGE, edge, r=r + 2)
    cv.rect(x0, y0, x1, y1, STRIP_FILL, fill, r=r)


def strip_readout(cv, f, box, left, mid, num, alpha=1.0, live=True):
    """The ride screen's live readout: the power figure, of font size num with its left edge and
    the middle of its capitals at (left, mid), and the 3 second trace after it, inside box."""
    x0, y0, x1, y1 = box
    if alpha <= 0.01 or x1 - x0 < 60:
        return
    # a readout changes on whole frames, or the shutter would blend two figures
    tw_ = math.floor(f) / FPS
    watts = 225 + (round(3 * math.sin(tw_ * 9) + 2 * math.sin(tw_ * 23)) if live else 0)
    cv.text(str(watts), num, left, mid, WHITE, alpha, anchor="lc", wght=W_NUM, tabular=True, clip=box)
    nw = text_width("225", num, W_NUM, tabular=True)
    cv.text("W", num * 0.42, left + nw + num * 0.1, mid + CAP * num / 2, LABEL_2, alpha, anchor="lb", wght=W_TEXT, clip=box)
    tx0 = left + nw + num * 0.62
    tx1 = x1 - num * 0.4
    if tx1 - tx0 > 24:
        amp = num * 0.45
        pts = [(x, mid - amp * trace_y(x - tx0, f / FPS)) for x in np.linspace(tx0, tx1, max(8, int((tx1 - tx0) / 6)))]
        cv.line(pts, max(3.0, num * 0.085), Z3, alpha, 1.1, clip=box)


@functools.lru_cache(maxsize=3)
def blender_frame(n):
    p = BLENDER_DIR / f"b{n:04d}.png"
    if not p.exists():
        return None
    return to_linear(np.asarray(Image.open(p).convert("RGB"), np.float32) / 255)


@functools.lru_cache(None)
def screen_rects():
    p = BLENDER_DIR / "screen_rects.json"
    return {int(k): v for k, v in json.loads(p.read_text()).items()} if p.exists() else {}


def device(cv, f, alpha=1.0):
    """The Blender render for this frame. Its own motion blur is baked in, so it is taken whole."""
    pic = blender_frame(int(math.floor(f)))
    if pic is not None and alpha > 0:
        cv.img = cv.img * (1 - alpha) + pic * alpha
        cv.a = np.maximum(cv.a, alpha)


def lap_rect(n):
    """The laptop screen's bounding box in the device shot at frame n."""
    q = screen_rects().get(n, {}).get("lap")
    if not q:
        return (370.0, 150.0, 1550.0, 887.5)
    xs, ys = [p[0] for p in q], [p[1] for p in q]
    return (min(xs), min(ys), max(xs), max(ys))


PHONE_FIGURE = (128, 234, 110)   # the power figure on the phone's ride screen: centre x, y and font size, in its pixels
PHONE_W = 590


def figure_in(n):
    """The phone's power figure in the device shot of frame n: centre x, y and font size."""
    q = screen_rects().get(n, {}).get("ph")
    if not q:
        return CX, CY, float(CARD)
    (ax, ay), (bx, by), _, (dx, dy) = q
    u, v = PHONE_FIGURE[0] / PHONE_W, PHONE_FIGURE[1] / (PHONE_W * math.hypot(dx - ax, dy - ay) / math.hypot(bx - ax, by - ay))
    k = math.hypot(bx - ax, by - ay) / PHONE_W
    return ax + (bx - ax) * u + (dx - ax) * v, ay + (by - ay) * u + (dy - ay) * v, PHONE_FIGURE[2] * k


def phone_figure(f):
    """The same at film time f. Between two frames it moves with the camera, so the shutter blurs
    it as Blender blurred the phone; after the last device frame it stays where that frame left it."""
    n = min(int(f), T.DEVICE_LAST - 1)
    return tuple(lerp(a, b, min(f - n, 1.0)) for a, b in zip(figure_in(n), figure_in(n + 1)))


SHOT_W = 1440                        # wide-ride-dark.jpg: its width,
FIG_AT, FIG_SIZE = (46, 200), 132    # and its power figure: left edge, middle of the capitals and font size, in its pixels


def ride_scene(cv, f):
    """A gap opens in the sentence and a live power strip grows in it. Then the strip turns out to
    be a window onto the laptop's ride screen, standing on that screen's own power figure: the
    window opens to the whole screen while the laptop comes up around it."""
    words = ["Ride", "an", "interval."]
    size = SENT * drift(f, T.CUT_RIDE)
    xs, width = layout(" ".join(words), size, W_TEXT)
    left = CX - width / 2
    gap = 470 * ease_io(prog(f, *T.GAP_OPEN))
    x_an = left + xs[5] - gap / 2
    x_int = left + xs[8] + gap / 2
    cx0 = (x_an + text_width("an", size, W_TEXT) + x_int) / 2
    w0 = max(gap - 78, 8)
    h0 = min(132, w0 * 0.34)
    strip = (cx0 - w0 / 2, CY - h0 / 2, cx0 + w0 / 2, CY + h0 / 2)
    fig = (strip[0] + STRIP_INSET * h0, CY, STRIP_NUM * h0)
    u = ease_io(prog(f, *T.STRIP_TO_LAPTOP))
    n = min(int(f), T.CUT_PLAN - 1)
    pic = blender_frame(n) if f >= T.STRIP_TO_LAPTOP[0] else None
    dev = None
    if pic is not None:
        # One scale and one shift take the device shot to where the strip needs it: its screen's
        # power figure lies on the strip's figure at first and is home, at full size, at the end.
        x0, y0, x1, y1 = lap_rect(n)
        kd = (x1 - x0) / SHOT_W                                     # frame pixels per screenshot pixel in the shot
        home = (x0 + FIG_AT[0] * kd, y0 + FIG_AT[1] * kd)
        k = lerp(fig[2] / FIG_SIZE, kd, u)
        fig = (lerp(fig[0], home[0], u), lerp(fig[1], home[1], u), FIG_SIZE * k)
        s = k / kd
        dev = Canvas()
        dev.image(pic, fig[0] - s * home[0], fig[1] - s * home[1], s * W, s * H)
        strip = tuple(lerp(a, b, u) for a, b in zip(strip, (x0, y0, x1, y1)))
        around = ease_io(prog(f, T.STRIP_TO_LAPTOP[0] + 4, T.STRIP_TO_LAPTOP[1] - 4))
        cv.img = cv.img * (1 - around) + dev.img * around
        cv.a = np.maximum(cv.a, around)
    ta = 1 - prog(f, T.STRIP_TO_LAPTOP[0], T.STRIP_TO_LAPTOP[0] + 9)
    if ta > 0:
        cv.text("Ride", size, left + xs[0] - gap / 2, CY, WHITE, ta, anchor="lc", wght=W_TEXT)
        cv.text("an", size, x_an, CY, WHITE, ta, anchor="lc", wght=W_TEXT)
        cv.text("interval.", size, x_int, CY, WHITE, ta, anchor="lc", wght=W_TEXT)
    if gap <= 6:
        return
    shown = prog(u, 0.0, 0.3) if dev else 0.0   # the readout gives way to the screen it stands on
    r = lerp(min(h0 * 0.26, 44), 8, u)
    strip_panel(cv, *strip, r, edge=1 - prog(u, 0.35, 0.85), fill=1.0 if shown < 1 else 0.0)
    strip_readout(cv, f, strip, *fig, alpha=1 - shown, live=f < T.STRIP_TO_LAPTOP[0] - 2)
    if shown > 0:
        window = Canvas()
        window.rect(*strip, WHITE, shown, r=r)
        cv.img = cv.img * (1 - window.a[..., None]) + dev.img * window.a[..., None]


def plan_scene(cv, f):
    device(cv, f)
    a, b = T.PLAN_A, T.PLAN_B
    na = int(clamp01((f - T.TYPE_PLAN + 1) / len(a)) * len(a)) if f >= T.TYPE_PLAN else 0
    nb = int(clamp01((f - T.TYPE_ANY + 1) / len(b)) * len(b)) if f >= T.TYPE_ANY else 0
    al = 1 - prog(f, *T.PLAN_TEXT_OUT)
    if al <= 0:
        return
    size = 112
    wa = text_width(a, size, W_TEXT)
    wf = text_width(a + b, size, W_TEXT)
    # the line re-centres a step with every character, on whole frames, so the shutter never smears it
    left = lerp(CX - wa / 2, CX - wf / 2, ease_io(prog(math.floor(f), T.TYPE_ANY - 1, T.TYPE_ANY + len(b))))
    shown = a[:na] + b[:nb]
    y = 148
    cv.text(shown, size, left, y, WHITE, al, anchor="lc", wght=W_TEXT)
    typing = (T.TYPE_PLAN <= f < T.TYPE_PLAN + len(a) + 2) or (T.TYPE_ANY <= f < T.TYPE_ANY + len(b) + 2)
    if typing or int(f // 8) % 2 == 0:
        x = left + text_width(shown, size, W_TEXT) + (10 if shown else 0)
        cv.rect(x, y - CAP * size / 2 - 12, x + 7, y + CAP * size / 2 + 12, BRAND, al, 0.8, r=3)


# ===================================================================== run
def roll(cv, f, old, new, start, size, y=CY, step=0.7, dur=6.0, wght=W_CARD, old_wght=None, old_at=None):
    """Swap one centred line for another the way a counter turns: each character leaves upward and
    its successor comes up from below. old_at is (centre x, y, size) of the leaving line when it is
    not where the new one lands."""
    for s, leaving, wg in ((old, True, old_wght or wght), (new, False, wght)):
        if not s:
            continue
        cx, cy, sz = old_at if leaving and old_at else (CX, y, size)
        band = (0, cy - sz * 0.62, W, cy + sz * 0.62)
        xs, width = layout(s, sz, wg)
        left = cx - width / 2
        for i, ch in enumerate(s):
            if ch == " ":
                continue
            t = prog(f, start + i * step, start + i * step + dur)
            if leaving:
                e = ease_in(t, 2.4)
                if e < 1:
                    cv.text(ch, sz, left + xs[i], cy - sz * 0.95 * e, WHITE, 1.0, anchor="lc", wght=wg, clip=band)
            elif t > 0:
                cv.text(ch, sz, left + xs[i], cy + sz * 0.95 * (1 - ease_back(t, 1.2)), WHITE, 1.0, anchor="lc", wght=wg,
                        clip=band)


RIDE_FIG = "223"


def ride_card(cv, f):
    """The push into the phone ends on its power figure; the figure turns, digit by digit, into the
    first verb, and the phone falls away into black."""
    seen = 1 - ease_io(prog(f, T.RIDE_ROLL[0], T.RIDE_ROLL[0] + 7))
    if seen > 0:
        device(cv, min(f, T.DEVICE_LAST))
        cv.dim(seen)
    fx, fy, fs = phone_figure(f)
    if f < T.RIDE_ROLL[0]:
        cv.text(RIDE_FIG, fs, fx, fy, WHITE, ease_io(prog(f, T.RIDE_ROLL[0] - 4, T.RIDE_ROLL[0])), wght=W_NUM)
    else:
        roll(cv, f, RIDE_FIG, "Ride it.", T.RIDE_ROLL[0], CARD * drift(f, T.RIDE_ROLL[0]), dur=5.0, old_wght=W_NUM,
             old_at=(fx, fy, fs))


def two_tone(cv, a, b, size, cx, cy, col_b, glow_b=0.0, alpha=1.0):
    """A verb and its "it." as one centred line, the "it." in its own colour."""
    xs, width = layout(a + " " + b, size)
    left = cx - width / 2
    cv.text(a, size, left, cy, WHITE, alpha, anchor="lc")
    cv.text(b, size, left + xs[len(a) + 1], cy, col_b, alpha, glow_b, anchor="lc")


def hold_card(cv, f):
    """The letters stand on the live power trace. It jitters, settles onto its target line inside
    the green band, and holds; the word holds with it."""
    settle = ease_out(prog(f, T.CUT_HOLD, T.HOLD_LOCK), 2.0)
    lock = f >= T.HOLD_LOCK
    since = max(0.0, (f - T.HOLD_LOCK) / FPS)
    hit = math.exp(-since * 9) if lock else 0.0
    y_line, t = 668, f / FPS
    cv.rect(-4, y_line - 84, W + 4, y_line + 84, Z3 * (0.09 + 0.08 * hit), 1.0)
    xd = 14
    while xd < W:
        cv.rect(xd, y_line - 1.5, xd + 26, y_line + 1.5, WHITE, 0.4)
        xd += 48

    def trace(x, t=t, settle=settle):
        return y_line + 62 * (1 - settle) * (0.6 * math.sin(x / 95 + t * 13) + 0.4 * math.sin(x / 41 - t * 19))
    cv.line([(x, trace(x)) for x in range(-10, W + 20, 10)], 9, mix(Z3, WHITE, 0.6 * hit), 1.0, 0.8 + 1.0 * hit)
    size = CARD * drift(f, T.CUT_HOLD)
    s = "Hold it."
    xs, width = layout(s, size)
    fc = face(W_CARD)
    left = CX - width / 2
    for i, ch in enumerate(s):
        if ch == " ":
            continue
        mid = left + xs[i] + fc.advance(ch) * size / fc.upm / 2
        green = lock and i >= 5
        cv.text(ch, size, left + xs[i], trace(mid) - 11, Z3 if green else WHITE, 1.0, 0.3 + 0.9 * hit if green else 0.0,
                anchor="lb")
    whole = math.floor(f)   # a readout changes on whole frames, or the shutter would blend two figures
    at = whole / FPS, ease_out(prog(whole, T.CUT_HOLD, T.HOLD_LOCK), 2.0)
    watts = 225 + round((trace(300, *at) - y_line) / 4 + (trace(990, *at) - y_line) / 7)
    cv.text(f"{watts} W", 56, 96, y_line + 150, WHITE, 0.95, anchor="lc", wght=W_NUM, tabular=True)
    cv.text("In band" if lock else "Target 225 W", 44, W - 96, y_line + 150, Z3 if lock else LABEL_2, 0.95,
            0.5 * hit, anchor="rc", wght=W_TEXT)


def shift_card(cv, f):
    """The word shifts a notch with every gear, like a chain across a cassette, and on the third
    click it shifts right out of the frame."""
    gear, kick = 12, 0.0
    for st in T.SHIFT_STEPS:
        if f >= st:
            gear += 1
            kick = math.exp(-(f - st) / FPS * 14)
    pos = 12.0
    for st in T.SHIFT_STEPS:
        pos += spring((f - st) / FPS, 3.2, 13.0) if f > st else 0.0
    out = ease_in(prog(f, T.SWAP_RAMP - 3, T.SWAP_RAMP + 2), 2) * 2100
    size = CARD * drift(f, T.CUT_SHIFT)
    two_tone(cv, "Shift", "it.", size, CX + (pos - 13) * 56 + out, 400 - 10 * kick, Z2, 0.4 + 1.0 * kick)
    # twenty-four sprockets as a row of teeth; the chain sits on one of them
    n, span, y = 24, 1320, 790
    for g in range(1, n + 1):
        x = CX - span / 2 + (g - 0.5) * span / n + out * 0.8
        on = clamp01(1 - abs(g - pos))
        hgt = lerp(64, 150, on) + 20 * kick * on
        cv.rect(x - 10, y - hgt, x + 10, y, mix(hexc("3a3a3e"), Z2, on), 1.0, 0.8 * on, r=10)
    ly, lx = y + 100, CX + out * 0.8
    cv.text("Gear", 60, lx - 96, ly, LABEL_2, 1.0, anchor="rc", wght=W_TEXT)
    for st, old in zip(T.SHIFT_STEPS, (12, 13)):
        if st <= f < st + 4:
            e = ease_out(prog(f, st, st + 4))
            band = (0, ly - 40, W, ly + 40)
            cv.text(str(old), 60, lx - 74, ly - 60 * e, WHITE, 1 - e, anchor="lc", wght=W_NUM, tabular=True, clip=band)
            cv.text(str(old + 1), 60, lx - 74, ly + 60 * (1 - e), WHITE, e, anchor="lc", wght=W_NUM, tabular=True, clip=band)
            break
    else:
        cv.text(str(gear), 60, lx - 74, ly, WHITE, 1.0, anchor="lc", wght=W_NUM, tabular=True)
    cv.text("of 24", 60, lx + 20, ly, LABEL_2, 1.0, anchor="lc", wght=W_TEXT)


RAMP_RISE = 42   # how much higher each step of the ramp stands


def ramp_card(cv, f):
    """The word comes in whole, then a ramp test builds under it: each glyph is pushed one step
    higher than the last, a zone at a time."""
    s = "Ramp it."
    size = CARD
    xs, width = layout(s, size)
    fc = face(W_CARD)
    left = CX - width / 2 - (1 - ease_out(prog(f, T.SWAP_RAMP - 3, T.SWAP_RAMP + 2), 3)) * 1900
    y0 = CY + 150
    k = 0
    for i, ch in enumerate(s):
        if ch == " ":
            continue
        start = T.SWAP_RAMP + T.RAMP_STEP * k
        e = spring((f - start) / FPS, 2.6, 12.0) if f > start else 0.0
        up = k * RAMP_RISE * e
        foot = y0 + CAP * size / 2 + 26
        rise = ease_out(prog(f, start - 2, start + 1), 2)
        if rise > 0:
            x0 = left + xs[i]
            cv.rect(x0 + 2, lerp(H + 12, foot, rise) - up, x0 + fc.advance(ch) * size / fc.upm - 6, H + 40,
                    Z[k] * 0.7, 1.0, 0.25, r=8)
        cv.text(ch, size, left + xs[i], y0 - up, mix(WHITE, mix(Z[k], WHITE, 0.72), clamp01(e)), 1.0, anchor="lc")
        k += 1


def sync_card(cv, f):
    """Two copies drift in from both sides, snap into one, and the ring around them closes."""
    al = prog(f, T.SYNC_IN - 0.5, T.SYNC_IN + 3) * (1 - prog(f, *T.SYNC_OUT))
    t = prog(f, T.SYNC_IN, T.SYNC_LOCK)
    since = (f - T.SYNC_LOCK) / FPS
    size = CARD * drift(f, T.SYNC_IN)
    r = 430
    if since < 0:
        off = 700 * (1 - t ** 2.4) + 40 * (1 - t)    # slow at first, fastest as they meet
        cv.text("Sync it.", size, CX - off, CY, BRAND, al, 0.6)
        cv.text("Sync it.", size, CX + off, CY, WHITE, al * 0.6)
        spin = 300 * (1 - t ** 2)
        arc = lerp(60, 180, t ** 2)
        for k in (0, 180):
            cv.ring(CX, CY, r, 8, BRAND, al * 0.9, 0.5, start=k + spin, end=k + spin + arc)
    else:
        pulse = math.exp(-since * 9)
        cv.text("Sync it.", size, CX, CY, mix(WHITE, BRAND, 0.35 * pulse), al, 0.25 + 0.5 * pulse)
        cv.ring(CX, CY, r + 36 * (1 - math.exp(-since * 7)), 8, mix(BRAND, WHITE, 0.4 * pulse),
                al * (0.35 + 0.65 * pulse), 0.5 + 0.4 * pulse)


def pause_card(cv, f):
    """The word runs in and stops dead; the ride's clock and its line stop with it."""
    g = min(f, T.PAUSE_STOP)
    e = clamp01((g - T.PAUSE_IN) / (T.PAUSE_STOP - T.PAUSE_IN))
    word, size = "Pause it.", CARD
    tw = text_width(word, size)
    bar_w, bar_h, bar_gap = 44, CAP * size, 40
    group = tw + 70 + 2 * bar_w + bar_gap
    x0 = CX - group / 2
    x = lerp(-tw - 500, x0, 1 - (1 - e) ** 1.35)
    cv.text(word, size, x, 470, WHITE, 1.0, anchor="lc")
    stopped = f >= T.PAUSE_STOP
    if stopped:
        bx = x0 + tw + 70
        for k in range(2):
            cv.rect(bx + k * (bar_w + bar_gap), 470 - bar_h / 2, bx + k * (bar_w + bar_gap) + bar_w, 470 + bar_h / 2, WHITE, 1.0, r=10)
    # the workout's progress line: it runs while the word runs, and stops with it
    y, xa, xb = 760, 260, W - 260
    head = lerp(xa + 240, xa + (xb - xa) * 0.42, e)
    cv.rect(xa, y - 3, xb, y + 3, hexc("3a3a3e"), 1.0, r=3)
    cv.rect(xa, y - 3, head, y + 3, WHITE, 1.0, r=3)
    cv.circle(head, y, 13, WHITE, 1.0)
    secs = 14 * 60 + 2 - (1 - clamp01((math.floor(g) - T.PAUSE_IN) / (T.PAUSE_STOP - T.PAUSE_IN))) * 1.4
    cv.text(f"{int(secs) // 60}:{int(secs) % 60:02d}", 52, xa, y + 62, WHITE, 1.0, anchor="lc", wght=W_NUM, tabular=True)
    cv.text("Paused" if stopped else "Interval 2 of 8", 44, xb, y + 62, LABEL_2, 1.0, anchor="rc", wght=W_TEXT)


FILE_COL = Z5


def file_tile(cv, cx, cy, w, h, fold, alpha=1.0, label=1.0, glow=0.35):
    """A file: a rounded sheet with a folded corner, marked .fit."""
    x0, y0, x1, y1 = cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2
    r = min(w, h) * 0.1
    cv.rect(x0, y0, x1, y1, FILE_COL, alpha, glow, r=r)
    if fold > 1.5:
        cv.poly([(x1 - fold, y0 - 2), (x1 + 2, y0 - 2), (x1 + 2, y0 + fold)], BLACK, alpha)
        cv.poly([(x1 - fold, y0), (x1, y0 + fold), (x1 - fold, y0 + fold)], FILE_COL * 0.6, alpha)
    if label > 0.01:
        cv.text(".fit", h * 0.26, cx, cy + h * 0.16, WHITE, alpha * label, wght=W_NUM)


SHEET_PAD = (64, 52)    # the export sheet's margin around its word
SHEET_COL = hexc("48484a")
TILE_W, TILE_H = 190, 236
FOLDS = 6


def tile_y(f):
    """The .fit file drops from where the sheet folded to where it waits to be uploaded."""
    return lerp(CY, 820, ease_io(prog(f, T.EXPORT_FOLD[1] - 1, T.SWAP_UPLOAD + 5)))


def export_card(cv, f):
    """The word stands on a sheet; the sheet folds up like a map, six panels into one, and what is
    left is a small file marked .fit."""
    p = ease_io(prog(f, *T.EXPORT_FOLD), 2)
    size = CARD
    mask, pad, base = text_mask("Export it.", size)
    tw = text_width("Export it.", size)
    sw, sh = round(tw + 2 * SHEET_PAD[0]), round(CAP * size + 2 * SHEET_PAD[1])
    turn = prog(p, 0.4, 0.92)                     # the sheet takes the file's colour as it closes
    paper = mix(SHEET_COL, FILE_COL, turn)
    sheet = np.empty((sh, sw, 3), np.float32)
    sheet[:] = paper
    ink = 1 - prog(p, 0.5, 0.88)
    ty, tx = SHEET_PAD[1] + round(CAP * size) - base, SHEET_PAD[0] - pad
    y0, y1, x0, x1 = max(ty, 0), min(ty + mask.shape[0], sh), max(tx, 0), min(tx + mask.shape[1], sw)
    m = mask[y0 - ty:y1 - ty, x0 - tx:x1 - tx, None] * ink
    sheet[y0:y1, x0:x1] = sheet[y0:y1, x0:x1] * (1 - m) + m
    if p <= 0:
        cv.image(sheet, CX - sw / 2, CY - sh / 2, sw, sh, r=22)
        return
    done = prog(p, 0.86, 1.0)
    if done < 1:
        th = p * math.acos(TILE_W / sw)
        c, sn = math.cos(th), math.sin(th)
        pw = sw / FOLDS
        tilt = 26 * sn                             # how far a panel's far edge sits below its near one
        left = CX - sw * c / 2
        for i in range(FOLDS):
            wp = max(2, math.ceil(pw * c) + 1)
            k = tilt / (pw * c)
            even = i % 2 == 0
            mp = (1 / c, 0, i * pw, -k if even else k, 1, 0 if even else -tilt)
            hp = sh + math.ceil(tilt) + 1
            pic = np.clip(affine(sheet, wp, hp, mp, Image.BILINEAR), 0, None) * (1 + 0.22 * sn if even else 1 - 0.5 * sn)
            cover = np.clip(affine(np.ones((sh, sw), np.float32), wp, hp, mp, Image.BILINEAR), 0, 1)
            cv.paint(cover, math.floor(left + i * pw * c), round(CY - sh / 2 - tilt / 2), pic, 1 - done,
                     0.1 * turn if even else 0.0)
    if done > 0:
        file_tile(cv, CX, tile_y(f), TILE_W, TILE_H, 52 * prog(p, 0.9, 1.0), alpha=done, label=done, glow=0.3)


def upload_card(cv, f):
    """A bar fills, the word and its file crouch, and both leave upward in two frames."""
    go = f - T.UPLOAD_GO
    up = 0.0 if go < 0 else 640 * go ** 1.6
    size = CARD * drift(f, T.SWAP_UPLOAD)
    fill = ease_io(prog(f, *T.UPLOAD_FILL), 2)
    crouch = 22 * ease_io(prog(f, T.UPLOAD_GO - 4, T.UPLOAD_GO)) * (1 if go < 0 else 0)
    y = CY - 90
    if f < T.SWAP_UPLOAD + 7:
        roll(cv, f, "", "Upload it.", T.SWAP_UPLOAD, size, y=y, step=0.45, dur=4.5)
    else:
        cv.text("Upload it.", size, CX, y + crouch - up, WHITE, 1.0)
    bw, by = 760, y + 138
    ba = prog(f, T.SWAP_UPLOAD, T.SWAP_UPLOAD + 3) * (1 - prog(f, T.UPLOAD_GO, T.UPLOAD_GO + 1))
    cv.rect(CX - bw / 2, by - 5, CX + bw / 2, by + 5, Z4 * 0.22, ba, r=5)
    if fill > 0:
        cv.rect(CX - bw / 2, by - 5, CX - bw / 2 + bw * fill, by + 5, Z4, ba, 0.9, r=5)
    file_tile(cv, CX, tile_y(f) - up * 1.2 + crouch, TILE_W, TILE_H, 52, glow=0.3)


BOX_W, BOX_H, BOX_Y = 700, 320, 790


def keep_card(cv, f):
    """The word drops into the folder of the nightly copy, the folder shuts, and the zone colours
    wipe the card away."""
    size = CARD
    fall = ease_in(prog(f, T.SWAP_KEEP + 4, T.KEEP_LAND + 1), 2.2)
    x0, x1 = CX - BOX_W / 2, CX + BOX_W / 2
    top, bot = BOX_Y - BOX_H / 2, BOX_Y + BOX_H / 2
    ba = prog(f, T.SWAP_KEEP - 1, T.SWAP_KEEP + 3)
    since = max(0.0, (f - T.KEEP_LID) / FPS)
    thump = math.exp(-since * 10) if f >= T.KEEP_LID else 0.0
    gap = 1 - ease_in(prog(f, T.KEEP_LID - 4, T.KEEP_LID), 2)      # how far the folder stands open
    sub = Canvas()
    sub.rect(x0, top - 46, x0 + 270, top + 40, Z7 * 0.42, 1.0, r=20)   # the tab
    sub.rect(x0, top, x1, bot, Z7 * 0.42, 1.0, r=26)
    if f < T.KEEP_LID:
        drop = ease_out(prog(f, T.SWAP_KEEP - 1, T.SWAP_KEEP + 4), 3)
        wy = lerp(lerp(-170, 330, drop), BOX_Y + 60, fall)
        sub.text("Keep it.", size * lerp(1.0, 0.62, fall), CX, wy, WHITE, 1.0, clip=(0, 0, W, bot - 8))
    # the front of the folder is drawn over the word, so the word goes in behind it
    front = top + 36 + 96 * gap
    sub.rect(x0, front + 6 * thump, x1, bot, mix(Z7 * 0.9, WHITE, 0.14 * thump), 1.0, 0.2 + 0.3 * thump, r=26)
    sub.text("Nightly copy", 48, CX, bot - 172, WHITE, 0.8, wght=W_TEXT)
    sub.text("3:00", 112, CX, bot - 82, WHITE, 1.0, wght=W_NUM)
    cv.over(sub, 1.0)
    if ba < 1:   # the folder fades up under the falling word, which is there from its first frame
        cv.img = cv.img * ba
        cv.glow *= ba
        if f < T.KEEP_LID:
            drop = ease_out(prog(f, T.SWAP_KEEP - 1, T.SWAP_KEEP + 4), 3)
            cv.text("Keep it.", size, CX, lerp(-170, 330, drop), WHITE, 1.0)
    # the wipe: seven zone stripes cross the frame; behind them the next card already stands
    if f >= T.WIPE[0]:
        t = prog(f, *T.WIPE)
        slope, stripe, space = 0.36, 30, 26
        band = 7 * stripe + 6 * space
        reach = CY * slope + 30
        lead = lerp(-reach, W + band + reach, t)
        ys = np.arange(H, dtype=np.float32)[:, None]
        xs = np.arange(W, dtype=np.float32)[None, :]
        behind = np.clip(lead - band / 2 - (ys - CY) * slope - xs + 0.5, 0, 1)
        nxt = Canvas()
        offer(nxt, f)
        cv.img = cv.img * (1 - behind)[..., None] + nxt.img * behind[..., None]
        small = behind[::GLOW_DIV, ::GLOW_DIV, None]
        cv.glow = cv.glow * (1 - small) + nxt.glow * small
        for k in range(7):
            xa = lead - band + k * (stripe + space)
            xb = xa + stripe
            cv.poly([(xa + CY * slope, -2), (xb + CY * slope, -2), (xb - CY * slope, H + 2), (xa - CY * slope, H + 2)],
                    Z[k], 1.0, 0.5)


# ====================================================== offer, roll, close
def offer(cv, f):
    """"Host it" stands where the wipe has passed; "for free." is typed after it and flashes
    through the zone colours."""
    size = 176 * drift(min(f, T.FREE_FLASH[1]), T.WIPE[0])
    full = "Host it for free."
    xs, width = layout(full, size)
    left = CX - width / 2
    cv.text("Host it", size, left, CY, WHITE, 1.0, anchor="lc")
    n = int(f - T.TYPE_FREE + 1) if f >= T.TYPE_FREE else 0
    tail = "for free."[:max(0, min(9, n))]
    if tail:
        cv.text(tail[:4].rstrip(), size, left + xs[8], CY, WHITE, 1.0, anchor="lc")
    if len(tail) > 4:
        k = int(f) - T.FREE_FLASH[0]
        hot = 0 <= k < 7
        cv.text(tail[4:], size, left + xs[12], CY, Z[k] if hot else WHITE, 1.0, 0.8 if hot else 0.0, anchor="lc")
    if T.OFFER + 2 <= f < T.FREE_FLASH[0]:
        shown = "Host it " + tail
        x = left + text_width(shown.rstrip(), size) + (text_width(" ", size) if shown.endswith(" ") else 0) + 12
        cv.rect(x, CY - CAP * size / 2 - 14, x + 9, CY + CAP * size / 2 + 14, BRAND, 1.0, 0.8, r=4)


def roll_call(cv, f):
    """The app's parts turn through a centred slot like a picker wheel, a triplet to a name."""
    names = T.ROLL
    pos = 0.0
    for k in range(1, len(names) + 1):
        st = T.CUT_ROLL + k * T.ROLL_STEP
        pos += ease_io(prog(f, st - 1.6, st + 0.4), 2)
    gone = 1 - prog(f, T.CLOSE, T.CLOSE + 5)
    cols = [Z2, Z3, Z4, Z5, Z6, Z7, Z2, Z3, Z4]
    # the slot the wheel turns through lights up on the cut and cools in a quarter of a second
    lit = math.exp(-(f - T.CUT_ROLL) / FPS * 10)
    cv.rect(CX - 640, CY - 132, CX + 640, CY + 132, mix(PANEL, BRAND, 0.55 * lit), gone, 0.5 * lit, r=30)
    for i, name in enumerate(names):
        d = i - pos
        ad = abs(d)
        if ad > 2.6:
            continue
        ang = d * 0.5                       # the wheel's angle to this row
        y = CY + 420 * math.sin(ang)
        sc = max(0.2, math.cos(ang)) ** 1.4
        near = clamp01(1 - ad)
        col = mix(cols[i] * 0.5, mix(cols[i], WHITE, 0.62), near ** 1.5)
        cv.text(name, CARD * lerp(0.62, 1.0, near) * (0.75 + 0.25 * sc), CX, y, col,
                clamp01(2.4 - ad) * lerp(0.75, 1.0, near) * gone, 0.1 * (1 - near))


# ==================================================================== draw
def draw(f):
    """Frame f in linear light. A beat that hands over to the next in motion is drawn with it."""
    cv = Canvas()
    if f < T.WM_BUILD or T.DIP_1[0] <= f < T.DIP_1[1] or T.DIP_2[0] <= f < T.DIP_2[1] or f >= T.BLACK:
        return cv.img
    if f < T.CUT_AVATAR:
        open_scene(cv, f)
    elif f < T.CUT_BUILD:
        avatar_shot(cv, f)
    elif f < T.CUT_RIDE:
        build_scene(cv, f)
    elif f < T.CUT_PLAN:
        ride_scene(cv, f)
    elif f < T.RIDE_ROLL[0] - 4:
        plan_scene(cv, f)
    elif f < T.CUT_HOLD:
        ride_card(cv, f)
    elif f < T.CUT_SHIFT:
        hold_card(cv, f)
    elif f < T.DIP_1[0]:
        if f < T.SWAP_RAMP + 2:
            shift_card(cv, f)
        if f >= T.SWAP_RAMP - 3:
            ramp_card(cv, f)
    elif f < T.DIP_2[0]:
        sync_card(cv, f)
    elif f < T.CUT_EXPORT:
        pause_card(cv, f)
    elif f < T.SWAP_UPLOAD:
        export_card(cv, f)
    elif f < T.SWAP_KEEP:
        upload_card(cv, f)
    elif f < T.OFFER:
        keep_card(cv, f)
    elif f < T.CUT_ROLL:
        offer(cv, f)
    else:
        if f < T.CLOSE + 5:
            roll_call(cv, f)
        close_wordmark(cv, f)
    return cv.finish()
