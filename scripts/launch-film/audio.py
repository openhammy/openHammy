"""Synthesise the film's sound in numpy: an original 120 BPM instrumental in A minor and its effects.

Every event sits on a frame that timeline.py names. Writes <FILM_OUT>/audio/raw.wav (32-bit float at
about -16 LUFS); normalise.sh trims the level and writes final.wav. Nothing sounds from T.STOP on.
"""
import os
import struct
from pathlib import Path

import numpy as np

import timeline as T

SR = 48000
SPF = SR // T.FPS
N = T.NFRAMES * SPF
BEAT = T.BEAT / T.FPS
OUT = Path(os.environ["FILM_OUT"]) / "audio"
TWO_PI = 2 * np.pi
rng = np.random.default_rng(12)

T_PAUSE, T_BACK, T_STOP = T.PAUSE_STOP / T.FPS, T.CUT_EXPORT / T.FPS, T.STOP / T.FPS
TAPE = 0.2  # seconds the mix takes to slow to a stop at the pause


def at(frame):
    return frame / T.FPS


def tt(dur):
    return np.arange(int(round(SR * dur))) / SR


def plays(t):
    """Whether the groove sounds at t: not under the pause still, not after the stop."""
    return (t < T_PAUSE + TAPE * 0.55 or t >= T_BACK - 1e-6) and t < T_STOP - 1e-6


def shape(x, lo=None, hi=None):
    """Zero-phase high-pass at lo and low-pass at hi, 12 dB an octave."""
    fr = np.fft.rfftfreq(len(x), 1 / SR)
    m = np.ones_like(fr)
    if lo:
        m /= np.sqrt(1 + (lo / np.maximum(fr, 1e-3)) ** 4)
    if hi:
        m /= np.sqrt(1 + (fr / hi) ** 4)
    if x.ndim == 2:
        m = m[:, None]
    return np.fft.irfft(np.fft.rfft(x, axis=0) * m, len(x), axis=0)


_beds = {}


def noise(dur, lo=None, hi=None):
    """Unit-RMS band-limited noise. Cut from a long filtered bed, so a short burst has no filter ring."""
    key = (lo, hi)
    if key not in _beds:
        bed = shape(rng.standard_normal(SR * 6), lo, hi)
        _beds[key] = bed / np.sqrt((bed ** 2).mean())
    n = int(round(SR * dur))
    i = rng.integers(0, SR * 6 - n)
    return _beds[key][i:i + n].copy()


def noise2(dur, lo=None, hi=None, width=1.0):
    """Stereo noise: width 1 is unrelated left and right, 0 is the same on both sides."""
    a, b = noise(dur, lo, hi), noise(dur, lo, hi) * width
    return np.stack([a + b, a - b], 1) / np.sqrt(1 + width ** 2)


def additive(f0, dur, cutoff, top=12000.0, coherent=True, lowest=0.0):
    """A band-limited saw through a low-pass whose cut-off may move: cutoff is Hz or a function of t."""
    t = tt(dur)
    fc = cutoff(t) if callable(cutoff) else np.full_like(t, float(cutoff))
    k = np.arange(max(1, int(np.ceil(lowest / f0))), max(1, int(min(top, 9 * fc.max()) // f0)) + 1)[:, None]
    a = 1 / k / np.sqrt(1 + (k * f0 / fc) ** 4)
    ph = 0.0 if coherent else rng.uniform(0, TWO_PI, k.shape)
    return (a * np.sin(TWO_PI * f0 * k * t + ph)).sum(0)


_SEMI = {"C": -9, "D": -7, "E": -5, "F": -4, "G": -2, "A": 0, "B": 2}


def hz(name):
    return 440.0 * 2 ** ((_SEMI[name[0]] + ("#" in name) + 12 * (int(name[-1]) - 4)) / 12)


# One chord a bar: Am9, Fmaj9, Cmaj7 over G, G6/9.
CHORDS = [
    dict(root="A1", stab=("A3", "C4", "E4", "G4", "B4"), arp=("A4", "C5", "E5", "B5")),
    dict(root="F1", stab=("F3", "C4", "E4", "G4", "A4"), arp=("A4", "C5", "E5", "G5")),
    dict(root="C2", stab=("G3", "C4", "E4", "G4", "B4"), arp=("G4", "C5", "E5", "B5")),
    dict(root="G1", stab=("G3", "B3", "D4", "E4", "A4"), arp=("G4", "B4", "D5", "A5")),
]
PENTA = ("A3", "C4", "D4", "E4", "G4", "A4", "C5", "D5", "E5", "G5", "A5", "C6", "D6", "E6")


def chord(frame):
    return CHORDS[(frame // T.BAR) % 4]


# ------------------------------------------------------------------ buses
bus = {k: np.zeros((N, 2)) for k in ("kick", "bass", "drums", "pad", "stab", "arp", "fx")}
send_rev = np.zeros((N, 2))
send_dly = np.zeros((N, 2))


def put(name, x, t0, gain=1.0, pan=0.0, rev=0.0, dly=0.0):
    i = int(round(t0 * SR))
    if x.ndim == 1:
        a = (pan + 1) * np.pi / 4
        x = np.stack([x * np.cos(a), x * np.sin(a)], 1) * np.sqrt(2)
    if i < 0:
        x, i = x[-i:], 0
    x = x[:max(0, N - i)] * gain
    if not len(x):
        return
    bus[name][i:i + len(x)] += x
    if rev:
        send_rev[i:i + len(x)] += x * rev
    if dly:
        send_dly[i:i + len(x)] += x * dly


# ------------------------------------------------------------------ instruments
def make_kick():
    t = tt(0.42)
    f = hz("A1") + 80 * np.exp(-t * 40) + 260 * np.exp(-t * 160)
    body = np.sin(TWO_PI * np.cumsum(f) / SR) * np.exp(-np.maximum(t - 0.04, 0) * 8.5) * (1 - np.exp(-t * 1500))
    click = noise(0.42, 2500, 9000) * np.exp(-t * 420) * 0.18
    return np.tanh(1.5 * (body + click)) / np.tanh(1.5) * np.minimum(1, (0.42 - t) / 0.03)


KICK = make_kick()
KICK_SOFT = shape(np.concatenate([np.zeros(2400), KICK, np.zeros(2400)]), hi=95)

_cache = {}


def cached(key, make):
    if key not in _cache:
        _cache[key] = make()
    return _cache[key]


def bass_note(f0, bright=1.0, dur=0.235):
    def make():
        t = tt(dur)
        env = (1 - np.exp(-t * 700)) * np.exp(-t * 4.0) * np.minimum(1, (dur - t) * 90)
        sweep = lambda t: 240 + 950 * bright * np.exp(-t * 15)
        core = np.tanh(1.3 * (additive(f0, dur, sweep, top=3200) * 0.7 + np.sin(TWO_PI * f0 * t) * 1.05) * env)
        # The sub stays in the middle; only the harmonics above it are spread, one detuned copy a side.
        top = [additive(f0 * 2 ** (c / 1200), dur, lambda t: 2 * sweep(t), top=5000, coherent=False, lowest=240) for c in (-9, 9)]
        return core[:, None] + np.stack(top, 1) * env[:, None] * 0.9
    return cached(("bass", f0, bright, dur), make)


def stab(ch, bright=1.0, dur=0.36):
    def make():
        t = tt(dur)
        env = (1 - np.exp(-t * 900)) * np.exp(-t * 8.5) * np.minimum(1, (dur - t) * 60)
        out = np.zeros((len(t), 2))
        for name in ch["stab"]:
            for cents, pan in ((-11, -0.85), (2, 0.0), (12, 0.85)):
                x = additive(hz(name) * 2 ** (cents / 1200), dur, lambda t: 1100 + 7000 * bright * np.exp(-t * 9),
                             coherent=False)
                a = (pan + 1) * np.pi / 4
                out += np.stack([x * np.cos(a), x * np.sin(a)], 1)
        return out * env[:, None] / len(ch["stab"])
    return cached(("stab", ch["root"], bright, dur), make)


def pad_cutoff(t):
    return np.interp(t, (0, 1.0, 2.0, 8.0), (260, 900, 2400, 5200))


def pad(ch, t0, dur):
    t = tt(dur)
    fc = pad_cutoff(t0 + t)
    out = np.zeros((len(t), 2))
    k = np.arange(1, 11)[:, None]
    for name in ch["stab"]:
        for chn, cents in ((0, -7), (1, 7), (0, 4), (1, -4)):
            f = hz(name) * 2 ** (cents / 1200)
            a = k ** -1.2 / np.sqrt(1 + (k * f / fc) ** 4)
            x = (a * np.sin(TWO_PI * f * k * t + rng.uniform(0, TWO_PI, k.shape))).sum(0)
            out[:, chn] += x * (1 + 0.18 * np.sin(TWO_PI * rng.uniform(0.15, 0.45) * t + rng.uniform(0, TWO_PI)))
    env = np.minimum(1, t / 0.25) * np.minimum(1, (dur - t) / 0.35)
    return out * env[:, None] / len(ch["stab"])


def bell(f, bright=1.0, dur=0.4, decay=11.0):
    def make():
        t = tt(dur)
        index = 2.4 * bright * np.exp(-t * 22) + 0.3
        x = np.sin(TWO_PI * f * t + index * np.sin(TWO_PI * 2 * f * t)) * np.exp(-t * decay)
        x += 0.25 * bright * np.sin(TWO_PI * 3.01 * f * t) * np.exp(-t * 34)
        return x * (1 - np.exp(-t * 1800)) * np.minimum(1, (dur - t) * 80)
    return cached(("bell", round(f, 2), bright, dur, decay), make)


def hat(dur=0.05, decay=105.0, lo=6500):
    t = tt(dur)
    hiss = 0.95 * noise2(dur, lo, None, 0.7) + 0.55 * noise2(dur, 10500, None, 0.7)
    return hiss * (np.exp(-t * decay) * (1 - np.exp(-t * 4000)))[:, None]


def clap():
    t = tt(0.3)
    env = sum(np.exp(-np.maximum(t - d, 0) * 240) * (t >= d) for d in (0, 0.010, 0.021)) * 0.6
    env = env + (t >= 0.03) * np.exp(-(t - 0.03) * 26)
    n = noise2(0.3, 900, 5500)
    mid, side = n.sum(1) / 2, (n[:, 0] - n[:, 1]) / 2
    return np.stack([mid + 0.7 * side, mid - 0.7 * side], 1) * env[:, None]


def snare():
    t = tt(0.2)
    body = np.sin(TWO_PI * np.cumsum(185 + 60 * np.exp(-t * 40)) / SR) * np.exp(-t * 28) * 0.7
    wires = noise2(0.2, 1200, 9000, 0.6) * (np.exp(-t * 24) * 0.8)[:, None]
    return (body[:, None] + wires) * np.minimum(1, (0.2 - t) * 100)[:, None]


def tom(f0):
    t = tt(0.26)
    x = np.sin(TWO_PI * np.cumsum(f0 * (1 + 0.6 * np.exp(-t * 30))) / SR) * np.exp(-t * 13)
    return (x + noise(0.26, 800, 5000) * np.exp(-t * 200) * 0.25) * np.minimum(1, (0.26 - t) * 80)


def crash(dur=1.5, decay=3.0):
    t = tt(dur)
    return noise2(dur, 3500, None) * (np.exp(-t * decay) * (1 - np.exp(-t * 900)) * np.minimum(1, (dur - t) * 20))[:, None]


def boom(f_hi=75.0, f_lo=38.0, dur=0.9, decay=5.0):
    t = tt(dur)
    x = np.sin(TWO_PI * np.cumsum(f_lo + (f_hi - f_lo) * np.exp(-t * 9)) / SR) * np.exp(-t * decay)
    x += noise(dur, 80, 700) * np.exp(-t * 30) * 0.35
    return np.tanh(1.4 * x) * (1 - np.exp(-t * 1200)) * np.minimum(1, (dur - t) * 30)


def swept(dur, f_of_u, width=900.0):
    """A stereo band of noise whose centre follows f_of_u(u), u from 0 to 1: noise riding a moving carrier."""
    ph = TWO_PI * np.cumsum(f_of_u(tt(dur) / dur)) / SR
    return np.stack([noise(dur, None, width) * np.sin(ph) + noise(dur, None, width) * np.cos(ph) for _ in (0, 1)], 1)


def whoosh(dur, f0=350.0, f1=4200.0, width=1100.0, peak=0.55):
    """Up to f1 at `peak` of the way and back down, loudest there."""
    t = tt(dur)
    u = t / dur
    env = np.where(u < peak, u / peak, (1 - u) / (1 - peak)) ** 1.6
    return swept(dur, lambda u: f0 * (f1 / f0) ** np.where(u < peak, u / peak, (1 - u) / (1 - peak)), width) * env[:, None]


def riser(dur, f0=300.0, f1=6000.0, tone=None, power=2.2):
    t = tt(dur)
    u = t / dur
    out = swept(dur, lambda u: f0 * (f1 / f0) ** u, 1600) * (u ** power)[:, None] * 0.8
    if tone:
        f = tone * 2 ** u
        ph = TWO_PI * np.cumsum(f) / SR
        out += ((np.sin(ph) + 0.4 * np.sin(2 * ph) + 0.2 * np.sin(3 * ph)) * u ** power * 0.5)[:, None]
    return out * np.minimum(1, (dur - t) * 400)[:, None]


def suck(dur=0.14):
    """A reversed breath that ends on the cut."""
    t = tt(dur)
    return noise2(dur, 1800, 9000) * (np.exp(-(dur - t) * 26) * np.minimum(1, (dur - t) * 500))[:, None]


def tick(f, decay=70.0, dur=0.08):
    t = tt(dur)
    x = (np.sin(TWO_PI * f * t) + 0.3 * np.sin(TWO_PI * 2 * f * t)) * np.exp(-t * decay)
    return (x + noise(dur, 3000, 9000) * np.exp(-t * 500) * 0.3) * (1 - np.exp(-t * 3000)) * np.minimum(1, (dur - t) * 200)


def key_tick(space=False):
    t = tt(0.035)
    body = np.sin(TWO_PI * (330 if space else rng.uniform(480, 620)) * t) * np.exp(-t * 190) * 0.6
    return (noise(0.035, 1800, 7500) * np.exp(-t * (200 if space else 300)) * 0.8 + body) * np.minimum(1, (0.035 - t) * 400)


def pop(f, dur=0.14):
    t = tt(dur)
    x = np.sin(TWO_PI * np.cumsum(f * (1 + 0.45 * np.exp(-t * 90))) / SR) * np.exp(-t * 34)
    x += 0.5 * np.sin(TWO_PI * f / 2 * t) * np.exp(-t * 26)
    return x * (1 - np.exp(-t * 2500)) * np.minimum(1, (dur - t) * 150)


def blip(f, dur=0.045):
    t = tt(dur)
    return (np.sin(TWO_PI * f * t) + 0.33 * np.sin(TWO_PI * 3 * f * t)) * np.minimum(1, t * 900) * np.minimum(1, (dur - t) * 300)


def thunk(dur=0.3):
    t = tt(dur)
    x = np.sin(TWO_PI * np.cumsum(42 + 40 * np.exp(-t * 22)) / SR) * np.exp(-t * 17)
    return np.tanh(1.5 * (x + noise(dur, 90, 900) * np.exp(-t * 55) * 0.5)) * np.minimum(1, (dur - t) * 60)


def clack(ring=(2140, 3370, 5230, 7900), low=150.0, second=0.022):
    """Two close metal transients, a short ring and a low clunk: a derailleur, or a latch with other figures."""
    t = tt(0.17)
    x = np.zeros_like(t)
    for d, g in ((0.0, 1.0), (second, 0.75)):
        i = int(d * SR)
        seg = noise(0.05, 1500, 9500) * np.exp(-tt(0.05) * 380)
        x[i:i + len(seg)] += seg * g
    x += sum(np.sin(TWO_PI * f * t + k) * np.exp(-t * (60 + 12 * k)) for k, f in enumerate(ring)) * 0.22
    x += np.sin(TWO_PI * low * t) * np.exp(-t * 55) * 0.9
    return x * np.minimum(1, (0.17 - t) * 120)


def crinkle(dur):
    t = tt(dur)
    hits = (rng.random(len(t)) < 85 / SR) * rng.uniform(0.3, 1.0, len(t))
    grain = np.convolve(hits, np.exp(-tt(0.012) * 420))[:len(t)]
    return noise2(dur, 2500, 11000) * (grain * np.sin(np.pi * t / dur) ** 0.7)[:, None]


def bloom(ch, dur=1.3):
    t = tt(dur)
    out = np.zeros((len(t), 2))
    for name in ch["stab"]:
        f = hz(name) * 2
        for chn, cents in ((0, -5), (1, 5)):
            fd = f * 2 ** (cents / 1200)
            out[:, chn] += np.sin(TWO_PI * fd * t) + 0.3 * np.sin(TWO_PI * 2 * fd * t + 1) + 0.12 * np.sin(TWO_PI * 3 * fd * t + 2)
    env = (1 - np.exp(-t * 28)) * np.exp(-t * 3.2) * np.minimum(1, (dur - t) * 12)
    return out * env[:, None] / len(ch["stab"])


# ------------------------------------------------------------------ the groove
kick_times = []


def play_kick(t, gain=1.0):
    put("kick", KICK, t, gain)
    kick_times.append(t)


for f in range(0, T.KICK_IN, T.BEAT):
    put("kick", KICK_SOFT, at(f) - 0.05, 0.8)
for f in (T.KICK_IN - 18, T.KICK_IN - 6):
    put("bass", bass_note(hz(chord(f)["root"]), 0.15), at(f), 0.7)


def groove(frame):
    """Whether the bass, hats, stabs and arp play on this frame: they leave the roll call to the triplet fill."""
    return plays(at(frame)) and not T.CUT_ROLL <= frame < T.CLOSE and frame < T.CLOSE_BREAK


for f in range(T.KICK_IN, T.STOP, T.BEAT):
    bar, beat = f // T.BAR, (f % T.BAR) // T.BEAT
    if not plays(at(f)):
        continue
    ch = chord(f)
    full = f >= T.CUT_BUILD
    play_kick(at(f), 1.0 if full else 0.88)
    if groove(f + 6):
        up = 2 if (beat == 3 and bar % 2) else 1
        put("bass", bass_note(hz(ch["root"]) * up, 1.0 if full else 0.55), at(f + 6), 0.95 if full else 0.82)
        if beat == 3 and not bar % 2 and full:
            put("bass", bass_note(hz(ch["root"]) * 2, 0.8, 0.11), at(f + 9), 0.55)
    for step in range(4):
        g = f + 3 * step
        if not groove(g):
            continue
        if full:
            if step == 2:
                put("drums", hat(0.17, 21, 5500), at(g), 0.43)
            else:
                put("drums", hat(), at(g), (0.36, 0.22, 0, 0.26)[step])
            shaker = noise2(0.07, 3200, 9000) * (np.sin(np.pi * tt(0.07) / 0.07) ** 2)[:, None]
            put("drums", shaker, at(g) - 0.02, 0.16 if step % 2 else 0.09)
        elif step == 2:
            put("drums", hat(), at(g), 0.42)
        elif step % 2 and bar >= 2:
            put("drums", hat(), at(g), 0.16)
    if full and beat in (1, 3) and groove(f):
        put("drums", clap(), at(f), 1.0, rev=0.22)

STAB_FULL = ((0, 0.7), (3, 0.75), (6, 1.0), (10, 0.8), (13, 0.7))
ARP = (0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 1, 2)
for bar in range(T.STOP // T.BAR + 1):
    f0 = bar * T.BAR
    ch = chord(f0)
    span = min(T.BAR, T.STOP - f0)
    put("pad", pad(ch, at(f0), at(span) + 0.3), at(f0) - 0.05, 1.0 if bar else 1.8, rev=0.2)
    full = f0 >= T.CUT_BUILD
    for step, vel in (STAB_FULL if full else ((6, 0.5), (13, 0.45)) if bar >= 1 else ()):
        if groove(f0 + 3 * step):
            put("stab", stab(ch, 1.0 if full else 0.35), at(f0 + 3 * step), vel, rev=0.3, dly=0.3)
    if full:
        level = 0.5 if bar < 6 else 0.8 if bar < 8 else 1.0
        for step, idx in enumerate(ARP):
            if not groove(f0 + 3 * step):
                continue
            vel = (0.4, 0.6, 1.0, 0.6)[step % 4] * level
            pan = 0.45 * (-1) ** step
            put("arp", bell(hz(ch["arp"][idx]), 0.6 if bar < 8 else 1.0), at(f0 + 3 * step), vel, pan, rev=0.35, dly=0.45)
            if bar >= 8 and step % 2:
                put("arp", bell(hz(ch["arp"][idx]) * 2, 0.8, 0.3, 16), at(f0 + 3 * step), vel * 0.32, -pan, rev=0.4, dly=0.4)


def accent(frame, strength=1.0, cymbal=0.0, low=0.0, chord_hit=True):
    """Make a cut feel played: a breath in, then a hit on the frame, also where the frame is off the beat."""
    t = at(frame)
    put("fx", suck(), t - 0.14, 0.11 * strength)
    if frame % T.BEAT:
        play_kick(t, 0.9 * strength)
    if chord_hit:
        put("stab", stab(chord(frame), 1.25, 0.36), t, 0.95 * strength, rev=0.35, dly=0.25)
    if cymbal:
        put("drums", crash(), t, 0.3 * cymbal, rev=0.15)
    if low:
        put("kick", boom(), t, 0.55 * low)


# ------------------------------------------------------------------ the picture's events
# Open
rise = [T.WM_BUILD + round(i * (T.WM_DONE - T.WM_BUILD) / 7) for i in range(7)]
for i, f in enumerate(rise):
    put("arp", bell(hz(("A3", "C4", "E4", "G4", "B4", "C5", "E5")[i]), 0.5 + 0.1 * i, 0.5, 8), at(f), 0.45 + 0.07 * i,
        pan=-0.5 + i / 6, rev=0.5, dly=0.4)
put("fx", riser(at(T.WM_DONE - T.WM_COLLAPSE), 500, 5000, power=1.6), at(T.WM_COLLAPSE), 0.07)
put("pad", bloom(CHORDS[0]), at(T.WM_DONE), 0.55, rev=0.6)
put("kick", boom(60, 40, 0.6, 7), at(T.WM_DONE), 0.4)
put("arp", bell(hz("E6"), 0.6, 0.6, 7), at(T.ICON_IN[1]), 0.22, 0.3, rev=0.6, dly=0.5)
put("fx", riser(at(T.SPREAD[1] - T.SPREAD[0]), 300, 7000, tone=hz("A3")), at(T.SPREAD[0]), 0.16, rev=0.2)
put("fx", whoosh(at(T.SPREAD[1] - T.SPREAD[0]) + 0.25, 300, 3500, peak=0.7), at(T.SPREAD[0]), 0.16)
put("kick", boom(), at(T.KICK_IN), 0.45)
put("drums", crash(1.2, 3.6), at(T.KICK_IN), 0.2, rev=0.2)
for f, name in ((T.W_ONE, "E5"), (T.W_HOUSEHOLD, "A5"), (T.W_EIGHT, "E5"), (T.W_RIDERS, "C6")):
    put("fx", tick(hz(name)), at(f), 0.22, rev=0.45, dly=0.2)
put("fx", whoosh(at(T.WALL_OUT[1] - T.WALL_OUT[0]), 2500, 500, 600, peak=0.3), at(T.WALL_OUT[0]), 0.07)
for i in range(8):
    put("arp", bell(hz(PENTA[5 + i]), 0.9, 0.3, 14), at(T.AVATARS_IN + 2 * i), 0.5, pan=0.6 - 1.2 * i / 7, rev=0.4, dly=0.25)
d = at(T.AVATAR_PICK[1] - T.AVATAR_PICK[0])
put("fx", riser(d, 600, 8000, tone=hz("G3"), power=2.6), at(T.AVATAR_PICK[0]), 0.15, rev=0.2)
accent(T.CUT_AVATAR, 1.0, cymbal=0.5)
for i, f in enumerate(range(T.CUT_AVATAR + 6, T.CUT_BUILD, 3)):
    put("drums", snare(), at(f), 0.28 + 0.12 * i, rev=0.15)
put("fx", riser(at(T.CUT_BUILD - T.CUT_AVATAR), 800, 9000, power=3.0), at(T.CUT_AVATAR), 0.12)

# Demos
accent(T.CUT_BUILD, 1.0, cymbal=1.0, low=1.0, chord_hit=False)
for f, name in zip(T.BUILD_WORDS, ("A5", "C6", "E6")):
    put("fx", tick(hz(name)), at(f), 0.2, rev=0.4, dly=0.2)
accent(T.CUT_PROFILE, 0.6, low=0.5, chord_hit=False)
for i in range(8):
    put("fx", pop(hz(PENTA[i])), at(T.CUT_PROFILE + i * T.PROFILE_BLOCKS), 0.3 + 0.02 * i, pan=-0.5 + i / 7, rev=0.25)
accent(T.CUT_RIDE, 0.8, cymbal=0.6, low=0.7, chord_hit=False)
d = at(T.GAP_OPEN[1] - T.GAP_OPEN[0])
t = tt(d)
gap = swept(d, lambda u: 900 * 3.2 ** u, 500)
gap = gap.mean(1, keepdims=True) * (1 - t / d)[:, None] + gap * (t / d)[:, None]
put("fx", gap * (np.sin(np.pi * t / d) ** 1.4)[:, None], at(T.GAP_OPEN[0]), 0.2)
glide = np.sin(TWO_PI * np.cumsum(hz("A4") * 1.5 ** (t / d)) / SR) * np.sin(np.pi * t / d) ** 2
put("fx", glide, at(T.GAP_OPEN[0]), 0.09, rev=0.5)
d = at(T.STRIP_TO_LAPTOP[1] - T.STRIP_TO_LAPTOP[0])
put("fx", riser(d, 400, 6500, tone=hz("A3"), power=2.0), at(T.STRIP_TO_LAPTOP[0]), 0.13, rev=0.2)
accent(T.CUT_PLAN, 0.9, cymbal=0.8, low=0.9, chord_hit=False)
for start, text in ((T.TYPE_PLAN, T.PLAN_A), (T.TYPE_ANY, T.PLAN_B)):
    for i, c in enumerate(text):
        put("fx", key_tick(c == " "), at(start + i), 0.2 * rng.uniform(0.8, 1.1), pan=rng.uniform(-0.3, 0.3), rev=0.08)
for f, name in zip(T.PLAN_ROWS, ("G4", "C5", "E5", "G5")):
    put("fx", pop(hz(name)), at(f), 0.26, rev=0.35, dly=0.15)
d = at(T.WHIP[1] - T.WHIP[0])
wh = whoosh(d + 0.1, 300, 5200, 1300, peak=0.5)
wh[:, 0] *= np.linspace(1.3, 0.5, len(wh))
wh[:, 1] *= np.linspace(0.5, 1.3, len(wh))
put("fx", wh, at(T.WHIP[0]), 0.34)
put("kick", thunk(0.2), at(T.WHIP[1]), 0.3)
put("fx", whoosh(at(T.SWIPE[1] - T.SWIPE[0]), 1500, 7000, 900, peak=0.6), at(T.SWIPE[0]), 0.12)
d = at(T.PUSH[1] - T.PUSH[0])
put("fx", riser(d, 500, 7500, tone=hz("G3"), power=2.4), at(T.PUSH[0]), 0.13, rev=0.2)

# Run
n_roll = 14
for i in range(n_roll):
    u = i / (n_roll - 1)
    f = T.RIDE_ROLL[0] + u * (T.RIDE_ROLL[1] - T.RIDE_ROLL[0] - 0.5)
    put("fx", tick(900 + 900 * u, 260, 0.03), at(f), 0.13 + 0.09 * u, pan=0.2 * (-1) ** i)
put("kick", thunk(0.25), at(T.RIDE_ROLL[1]), 0.6)
put("fx", noise2(0.12, 400, 5000) * (np.exp(-tt(0.12) * 40))[:, None], at(T.RIDE_ROLL[1]), 0.1, rev=0.4)

accent(T.CUT_HOLD, 0.9)
put("drums", snare(), at(T.CUT_HOLD), 0.4, rev=0.2)
d = at(T.HOLD_LOCK - T.CUT_HOLD)
t = tt(d)
u = t / d
wob = hz("E5") * 2 ** (0.5 / 12 * (1 - u) ** 1.3 * np.sin(TWO_PI * 9 * t))
x = np.sin(TWO_PI * np.cumsum(wob) / SR) * (1 + 0.5 * (1 - u) * np.sin(TWO_PI * 13 * t)) * np.minimum(1, t * 40) * (0.5 + 0.5 * u)
put("fx", x * np.minimum(1, (d - t) * 200), at(T.CUT_HOLD), 0.12, rev=0.3)
t = tt(0.9)
ding = (np.sin(TWO_PI * hz("E5") * t) + 0.5 * np.sin(TWO_PI * hz("E6") * t) * np.exp(-t * 3)
        + 0.2 * np.sin(TWO_PI * hz("B6") * t) * np.exp(-t * 7)) * np.exp(-t * 4.5) * (1 - np.exp(-t * 2500))
put("fx", ding * np.minimum(1, (0.9 - t) * 20), at(T.HOLD_LOCK), 0.3, rev=0.6, dly=0.2)

accent(T.CUT_SHIFT, 0.9)
for i, f in enumerate(T.SHIFT_STEPS):
    put("fx", clack(), at(f), 0.4, pan=-0.15 + 0.3 * i, rev=0.12)
    chain = noise(0.09, 3000, 9000) * (np.sin(TWO_PI * 95 * tt(0.09)) > 0) * np.exp(-tt(0.09) * 30)
    put("fx", chain, at(f) + 0.03, 0.09)
for i in range(7):
    put("arp", bell(hz(("A4", "B4", "C5", "D5", "E5", "G5", "A5")[i]), 0.9 + 0.1 * i, 0.3, 12), at(T.SWAP_RAMP + i * T.RAMP_STEP),
        0.55 + 0.06 * i, pan=-0.5 + i / 6, rev=0.3, dly=0.2)
    put("fx", pop(hz(("A3", "B3", "C4", "D4", "E4", "G4", "A4")[i])), at(T.SWAP_RAMP + i * T.RAMP_STEP), 0.2)

d = at(T.SYNC_LOCK - T.SYNC_IN)
t = tt(d)
u = t / d
fa = hz("C5")
drift = 17 * (1 - u) ** 1.5
env = (0.35 + 0.65 * u) * np.minimum(1, t * 60) * np.minimum(1, (d - t) * 300)
a = np.sin(TWO_PI * fa * t) + 0.25 * np.sin(TWO_PI * 2 * fa * t)
phb = TWO_PI * np.cumsum(fa + drift) / SR
b = np.sin(phb) + 0.25 * np.sin(2 * phb)
spread = 0.9 * (1 - u)
for sig, side in ((a, -1), (b, 1)):
    ang = (side * spread + 1) * np.pi / 4
    put("fx", np.stack([sig * env * np.cos(ang), sig * env * np.sin(ang)], 1), at(T.SYNC_IN), 0.2, rev=0.25)
t = tt(0.6)
put("fx", (np.sin(TWO_PI * fa * t) + 0.3 * np.sin(TWO_PI * 2 * fa * t)) * np.exp(-t * 6) * np.minimum(1, (0.6 - t) * 30),
    at(T.SYNC_LOCK), 0.26, rev=0.5)
put("fx", clack((1750, 2900, 4300), 120.0, 0.014), at(T.SYNC_LOCK), 0.4, rev=0.15)
put("pad", bloom(chord(T.SYNC_LOCK), 0.9), at(T.SYNC_LOCK), 0.5, rev=0.5)

d = at(T.PAUSE_STOP - T.PAUSE_IN)
put("fx", riser(d, 500, 8000, power=1.8), at(T.PAUSE_IN), 0.22)

accent(T.CUT_EXPORT, 1.0, cymbal=1.0, low=1.0)
put("fx", crinkle(at(T.EXPORT_FOLD[1] - T.EXPORT_FOLD[0])), at(T.EXPORT_FOLD[0]), 0.16, rev=0.1)
put("fx", tick(hz("A5")), at(T.SWAP_UPLOAD), 0.22, rev=0.3)
d = at(T.UPLOAD_FILL[1] - T.UPLOAD_FILL[0])
t = tt(d)
ph = TWO_PI * np.cumsum(hz("A4") * 2 ** (t / d)) / SR
fill = (np.sin(ph) + 0.3 * np.sin(2 * ph)) * (0.3 + 0.7 * t / d) * np.minimum(1, t * 50) * np.minimum(1, (d - t) * 200)
put("fx", fill * (1 + 0.3 * np.sin(TWO_PI * 16 * t)), at(T.UPLOAD_FILL[0]), 0.1, rev=0.3)
put("fx", swept(0.3, lambda u: 700 * 9 ** u, 900) * (np.sin(np.pi * tt(0.3) / 0.3) ** 1.5)[:, None], at(T.UPLOAD_GO) - 0.05, 0.22)
for i, name in enumerate(("E6", "A6")):
    put("fx", blip(hz(name), 0.07), at(T.UPLOAD_GO) + i * 0.07, 0.16, rev=0.4, dly=0.2)
put("drums", crash(1.0, 4.0), at(T.UPLOAD_GO), 0.14)
d = at(T.KEEP_LAND - T.SWAP_KEEP)
t = tt(d)
ph = TWO_PI * np.cumsum(1900 * (480 / 1900) ** (t / d)) / SR
put("fx", (np.sin(ph) + 0.2 * np.sin(2 * ph)) * (0.4 + 0.6 * t / d) * np.minimum(1, t * 80) * np.minimum(1, (d - t) * 400),
    at(T.SWAP_KEEP), 0.11, rev=0.2)
put("kick", thunk(), at(T.KEEP_LAND), 0.75)
put("fx", clack((900, 1450, 2300), 210.0, 0.03), at(T.KEEP_LID), 0.36, rev=0.2)
put("fx", whoosh(at(T.WIPE[1] - T.WIPE[0]) + 0.08, 400, 6000, 1200, peak=0.6), at(T.WIPE[0]), 0.26)

# Offer, roll call, close
accent(T.OFFER, 0.7, low=0.5)
for i, c in enumerate("for free."):
    put("fx", key_tick(c == " "), at(T.TYPE_FREE + i), 0.2 * rng.uniform(0.8, 1.1), pan=rng.uniform(-0.3, 0.3), rev=0.08)
flash = range(T.FREE_FLASH[0], T.FREE_FLASH[1] + 1)
for i, f in enumerate(flash):
    put("fx", blip(hz(PENTA[6 + i])), at(f), 0.14, pan=-0.4 + 0.8 * i / (len(flash) - 1), rev=0.3, dly=0.2)
put("arp", bell(hz("A6"), 0.7, 0.7, 6), at(T.FREE_FLASH[1]), 0.3, rev=0.6, dly=0.4)

accent(T.CUT_ROLL, 0.7)
for i in range(len(T.ROLL)):
    f = T.CUT_ROLL + i * T.ROLL_STEP
    put("fx", tick(1100 + 90 * i, 150, 0.04), at(f), 0.2, pan=0.15 * (-1) ** i)
    put("drums", tom((190, 150, 120)[i % 3] * (1 + 0.04 * i)), at(f), 0.3 + 0.045 * i, pan=(-0.4, 0.0, 0.4)[i % 3], rev=0.12)
    if i >= 3:
        put("drums", snare(), at(f), 0.16 + 0.05 * (i - 3), rev=0.15)

put("stab", stab(chord(T.CLOSE), 1.6, 0.9), at(T.CLOSE), 1.5, rev=0.4)
put("kick", boom(85, 36, 1.0, 3.6), at(T.CLOSE), 0.8)
put("drums", crash(1.4, 2.6), at(T.CLOSE), 0.42, rev=0.2)
put("drums", clap(), at(T.CLOSE), 0.9, rev=0.25)
d = at(T.STOP - T.CLOSE)
put("fx", riser(d, 500, 10000, tone=hz("C4"), power=1.7), at(T.CLOSE), 0.2)
for f in np.concatenate([np.arange(T.CLOSE + 3, T.CLOSE_BREAK, 3), np.arange(T.CLOSE_BREAK, T.STOP, 1.5)]):
    put("drums", snare(), at(f), 0.2 + 0.5 * (f - T.CLOSE) / (T.STOP - T.CLOSE), rev=0.1)

# ------------------------------------------------------------------ mix
def ducking(depth, release=0.3, hold=0.025):
    """The pump: every kick pushes the other parts down, and they swell back before the next."""
    g = np.ones(N)
    n = int(release * SR)
    x = np.arange(n) / n
    curve = 1 - depth * np.clip(1 - np.maximum(0, x - hold / release) / (1 - hold / release), 0, 1) ** 2
    pre = int(0.004 * SR)
    for tk in kick_times:
        i = int(round(tk * SR))
        seg = slice(i, min(N, i + n))
        g[seg] = np.minimum(g[seg], curve[:seg.stop - seg.start])
        g[max(0, i - pre):i] = np.minimum(g[max(0, i - pre):i], np.linspace(1, 1 - depth, i - max(0, i - pre)))
    return g[:, None]


def reverb(x, rt=1.1, dur=1.4):
    t = tt(dur)
    ir = np.stack([shape(rng.standard_normal(len(t)), 350, 7500) for _ in (0, 1)], 1) * np.exp(-6.91 * t / rt)[:, None]
    ir[:int(0.012 * SR)] = 0
    ir /= np.sqrt((ir ** 2).sum(0).mean())
    size = 1 << int(np.ceil(np.log2(len(x) + len(ir))))
    return np.fft.irfft(np.fft.rfft(x, size, axis=0) * np.fft.rfft(ir, size, axis=0), size, axis=0)[:len(x)]


def delay(x, time=0.75 * BEAT, feedback=0.42, taps=5):
    """Dotted-eighth echoes that swap sides each time."""
    out = np.zeros_like(x)
    x = shape(x, 300, 5000)
    for k in range(1, taps + 1):
        i = int(round(k * time * SR))
        out[i:] += (x[:, ::-1] if k % 2 else x)[:len(x) - i] * feedback ** (k - 1)
    return out


GAIN = dict(kick=0.8, bass=0.62, drums=0.54, pad=0.28, stab=0.75, arp=0.3, fx=1.33)
DUCK = dict(bass=0.6, pad=0.78, stab=0.5, arp=0.35)
parts = {name: sig * GAIN[name] * (ducking(DUCK[name]) if name in DUCK else 1.0) for name, sig in bus.items()}


def wet(effect, send):
    """An effect's return, with nothing from before the pause still sounding after it."""
    cut = int(T_BACK * SR)
    before, after = send.copy(), send.copy()
    before[cut:] = 0
    after[:cut] = 0
    out = effect(before)
    out[cut:] = 0
    return out + effect(after)


parts["reverb"] = wet(reverb, send_rev) * 0.42 * ducking(0.4)
parts["delay"] = wet(delay, send_dly) * 0.37
main = sum(parts.values())

# The stutter under the wordmark's break-up: one sixteenth, repeated ever shorter until the stop.
i0, six = T.CLOSE_BREAK * SPF, 3 * SPF
src = main[i0:i0 + six].copy()
pos = i0 + six
for length, times in ((six, 1), (six // 2, 2), (six // 4, 4)):
    piece = src[:length] * (np.minimum(1, np.arange(length) / 96) * np.minimum(1, (length - np.arange(length)) / 96))[:, None]
    for _ in range(times):
        main[pos:pos + length] = main[pos:pos + length] * 0.45 + piece
        pos += length

# The pause: the mix slows to a stop like a tape, then stays out until the cut to Export.
i0, i1, n = int(T_PAUSE * SR), int(T_BACK * SR), int(TAPE * SR)
tau = np.arange(n) / SR
read = i0 + (tau - tau ** 2 / (2 * TAPE)) * SR
lo = int(read[-1]) + 2
main[i0:i0 + n] = np.stack([np.interp(read, np.arange(i0, lo), main[i0:lo, c]) for c in (0, 1)], 1) * (1 - (tau / TAPE) ** 2)[:, None]
main[i0 + n:i1] = 0
still = np.zeros((N, 2))
th = thunk()
still[i0:i0 + len(th)] += (th * 0.75)[:, None]
d = T_BACK - T_PAUSE - 0.1
hum = shape(pad(chord(T.PAUSE_STOP), 30.0, d), hi=700) * 0.04
still[i0 + int(0.1 * SR):i0 + int(0.1 * SR) + len(hum)] += hum[:i1 - i0 - int(0.1 * SR)]
swell = at(5)
t = tt(swell)
sw = noise2(swell, 1500, 9000) * (np.exp(-(swell - t) * 22) * np.minimum(1, (swell - t) * 900))[:, None] * 0.1
still[i1 - len(sw):i1] += sw
main += still

for a, b in (T.DIP_1, T.DIP_2):
    ramp_n = int(0.008 * SR)
    g = np.ones(N)
    g[a * SPF:b * SPF] = 0.05
    for edge, (x0, x1) in ((a * SPF, (1, 0.05)), (b * SPF, (0.05, 1))):
        g[edge - ramp_n // 2:edge + ramp_n // 2] = x0 + (x1 - x0) * (0.5 - 0.5 * np.cos(np.pi * np.arange(ramp_n) / ramp_n))
    main *= g[:, None]

main[:96] *= np.linspace(0, 1, 96)[:, None]
main[T.STOP * SPF - 96:T.STOP * SPF] *= np.linspace(1, 0, 96)[:, None]
main[T.STOP * SPF:] = 0.0


# ------------------------------------------------------------------ level
def lufs(x):
    """Integrated loudness after ITU-R BS.1770: K-weighting, 400 ms blocks, absolute and relative gates."""
    w = TWO_PI * np.fft.rfftfreq(len(x), 1 / SR) / SR
    z1 = np.exp(-1j * w)
    z2 = z1 * z1
    h = ((1.53512485958697 - 2.69169618940638 * z1 + 1.19839281085285 * z2) / (1 - 1.69065929318241 * z1 + 0.73248077421585 * z2)
         * (1 - 2 * z1 + z2) / (1 - 1.99004745483398 * z1 + 0.99007225036621 * z2))
    y = np.fft.irfft(np.fft.rfft(x, axis=0) * h[:, None], len(x), axis=0)
    blk, hop = int(0.4 * SR), int(0.1 * SR)
    c = np.concatenate([np.zeros((1, 2)), np.cumsum(y ** 2, 0)])
    starts = np.arange(0, len(y) - blk + 1, hop)
    p = ((c[starts + blk] - c[starts]) / blk).sum(1)
    p = p[-0.691 + 10 * np.log10(p + 1e-20) > -70]
    p = p[10 * np.log10(p) > 10 * np.log10(p.mean()) - 10]
    return -0.691 + 10 * np.log10(p.mean())


def limit(x, ceiling, look=6, release_ms=120.0):
    """Look-ahead peak limiter at a 1 ms control rate."""
    hop = SR // 1000
    nb = len(x) // hop
    need = np.minimum(1.0, ceiling / np.maximum(np.abs(x[:nb * hop]).reshape(nb, hop, 2).max((1, 2)), 1e-9))
    need = np.lib.stride_tricks.sliding_window_view(np.concatenate([need, np.ones(look)]), look + 1).min(1)
    g = np.empty(nb)
    cur, k = 1.0, 1 - np.exp(-1 / release_ms)
    for i in range(nb):
        cur = min(need[i], cur + (1 - cur) * k)
        g[i] = cur
    g = np.convolve(np.concatenate([np.full(look - 1, g[0]), g]), np.ones(look) / look, "valid")
    gs = np.interp(np.arange(len(x)), np.arange(nb) * hop + hop / 2, g)
    return np.clip(x * gs[:, None], -ceiling, ceiling), float(g.min())


CEILING = 10 ** (-2.4 / 20)
gain = 1.0
for _ in range(5):
    out, reduction = limit(main * gain, CEILING)
    gain *= 10 ** ((-16.0 - lufs(out)) / 20)
out, reduction = limit(main * gain, CEILING)
out[T.STOP * SPF:] = 0.0

OUT.mkdir(parents=True, exist_ok=True)
data = out.astype("<f4").tobytes()
with open(OUT / "raw.wav", "wb") as fh:
    fh.write(b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVE")
    fh.write(b"fmt " + struct.pack("<IHHIIHH", 16, 3, 2, SR, SR * 8, 8, 32))
    fh.write(b"data" + struct.pack("<I", len(data)) + data)
print(f"raw.wav: {lufs(out):.2f} LUFS, peak {20 * np.log10(np.abs(out).max()):.2f} dBFS, "
      f"limiter down to {20 * np.log10(reduction):.1f} dB, gain {20 * np.log10(gain):.1f} dB")
