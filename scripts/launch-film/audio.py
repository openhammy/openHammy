"""Synthesise the film's sound: a 120 BPM instrumental and its effects, all in numpy.

Writes <out>/audio/raw.wav (before loudness); film.sh normalises it to -16 LUFS and cuts the tail
to digital silence at 29.0 s (frame 696).
"""
import wave
import numpy as np
from common import OUT, FPS
from timeline import new_of_old

SR = 48000
DUR = 34.5
N = int(SR * DUR)
STOP = int(SR * 696 / FPS)  # 29.000 s
rng = np.random.RandomState(7)
t_all = np.arange(N) / SR


def tt(sec):
    return np.arange(int(SR * sec)) / SR


def put(buf, x, t0, gain=1.0, pan=0.0):
    i = int(round(t0 * SR))
    if i >= N:
        return
    x = x[: N - i] if i >= 0 else x[-i:]
    i = max(i, 0)
    buf[i:i + len(x), 0] += x * gain * (1 - max(0, pan))
    buf[i:i + len(x), 1] += x * gain * (1 + min(0, pan))


def fft_filter(x, lo=None, hi=None):
    X = np.fft.rfft(x)
    fr = np.fft.rfftfreq(len(x), 1 / SR)
    m = np.ones_like(fr)
    if lo:
        m *= 1 / (1 + (lo / np.maximum(fr, 1)) ** 4)
    if hi:
        m *= 1 / (1 + (fr / hi) ** 4)
    return np.fft.irfft(X * m, len(x))


def kick():
    t = tt(0.32)
    f = 45 + 110 * np.exp(-t * 30)
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t * 13) * (1 - np.exp(-t * 900))
    click = fft_filter(rng.randn(len(t)), 2000, 6000) * np.exp(-t * 400) * 0.5
    return body + click


def clap():
    t = tt(0.22)
    n = fft_filter(rng.randn(len(t)), 900, 7000)
    return n * (np.exp(-t * 28) + 0.6 * np.exp(-((t - 0.012) ** 2) * 9e4)) * 0.8


def hat():
    t = tt(0.06)
    return fft_filter(rng.randn(len(t)), 6000) * np.exp(-t * 90)


def bass(freq, dur):
    t = tt(dur)
    x = sum(np.sin(2 * np.pi * freq * k * t) / k * (0.8 ** (k - 1)) for k in range(1, 7))
    x += 0.9 * np.sin(2 * np.pi * freq * t)
    env = np.minimum(1, t * 200) * np.exp(-t * 3.2) * np.minimum(1, (dur - t) * 120)
    return x * env * 0.55


def stab(freqs, dur=0.22):
    t = tt(dur)
    x = 0
    for fr in freqs:
        for k in (1, 2, 3):
            x = x + np.sin(2 * np.pi * fr * k * t + k) / k
    return x * np.exp(-t * 14) * np.minimum(1, t * 400) * 0.12


music = np.zeros((N, 2))
BPM = 120
GRID = 0.0
KICK_IN = new_of_old(38) / FPS  # the kick enters with the wall
beat = 60 / BPM
nbar = int(DUR / (4 * beat)) + 1
roots = [55.0, 55.0, 43.65, 49.0]  # A1 A1 F1 G1 : a four-bar loop
notes_pat = [1, 0, 1, 0, 1.5, 0, 2, 1]  # eighth-note steps as ratios, 0 = rest
kick_s = kick()
clap_s = clap()
for bar in range(nbar):
    t0 = bar * 4 * beat + GRID  # beats fall on multiples of 12 frames, where timeline.py puts every cut
    if t0 >= 29.0:
        break
    root = roots[bar % 4]
    full = t0 >= 8.0
    intro = t0 < KICK_IN
    # sub drone through the filtered intro, the bass thereafter
    if intro or t0 < 8.0:
        pass
    for step, r in enumerate(notes_pat):
        ts = t0 + step * beat / 2
        if r and ts >= 0:
            amp = 0.5 if ts < KICK_IN else 0.75
            put(music, bass(root * r, beat / 2 * 0.95), ts, amp * (0.8 if ts < 8 else 1.0))
    for b in range(4):
        tb = t0 + b * beat
        if tb >= KICK_IN:
            put(music, kick_s, tb, 1.05)
        if b in (1, 3) and tb >= 8.0:
            put(music, clap_s, tb, 0.9, pan=0.1)
        if tb >= KICK_IN:
            for q in range(4):
                put(music, hat(), tb + q * beat / 4, (0.55 if q == 2 else 0.28) * (1 if full else 0.7), pan=0.3 * (1 if q % 2 else -1))
    if full or t0 >= 3:
        am7 = [220.0, 261.63, 329.63, 392.0] if bar % 4 < 2 else ([174.61, 220.0, 261.63, 329.63] if bar % 4 == 2 else [196.0, 246.94, 293.66, 392.0])
        put(music, stab(am7), t0 + 1.5 * beat, 1.0, pan=-0.12)
        put(music, stab([f * 1.003 for f in am7]), t0 + 1.5 * beat, 0.8, pan=0.12)
# sub weight under everything
sub = np.sin(2 * np.pi * 55 * t_all) * 0.05 * (t_all > KICK_IN)
music[:, 0] += sub
music[:, 1] += sub

# the pause drop: at least 12 dB under the still second, back on the Export cut
g = np.ones(N)
a, b = int(SR * new_of_old(502) / FPS), int(SR * new_of_old(534) / FPS)
g[a:b] = 10 ** (-17 / 20)
rmp = int(SR * 0.03)
g[a - rmp:a] = np.linspace(1, g[a], rmp)
g[b:b + rmp] = np.linspace(g[b - 1], 1, rmp)
music *= g[:, None]

# a final hit as the roll call ends, and the glitch layer under the wordmark break
fx = np.zeros((N, 2))


def noise_burst(dur, lo, hi, decay):
    t = tt(dur)
    return fft_filter(rng.randn(len(t)), lo, hi) * np.exp(-t * decay)


def whoosh(dur=0.55, up=True):
    t = tt(dur)
    n = rng.randn(len(t))
    out = np.zeros_like(n)
    cuts = np.geomspace(300, 6000, 6) if up else np.geomspace(6000, 300, 6)
    seg = len(t) // 6
    for k, c in enumerate(cuts):
        s = slice(k * seg, (k + 1) * seg if k < 5 else len(t))
        out[s] = fft_filter(n, c * 0.6, c * 1.4)[s]
    env = np.sin(np.pi * np.linspace(0, 1, len(t))) ** 1.5
    return out * env * 0.9


def tick(f0=2000, dur=0.03):
    t = tt(dur)
    return np.sin(2 * np.pi * f0 * t) * np.exp(-t * 160) * 0.6


def key(dur=0.025):
    t = tt(dur)
    return (fft_filter(rng.randn(len(t)), 1500, 6000) * 0.8 + np.sin(2 * np.pi * 900 * t) * 0.4) * np.exp(-t * 200)


def click_gear():
    t = tt(0.09)
    return (fft_filter(rng.randn(len(t)), 800, 5000) * np.exp(-t * 260) + 0.5 * np.sin(2 * np.pi * 1300 * t) * np.exp(-t * 120)
            + 0.7 * np.sin(2 * np.pi * 180 * t) * np.exp(-t * 60))


def thunk():
    t = tt(0.4)
    return np.sin(2 * np.pi * (70 - 30 * t) * t) * np.exp(-t * 11) * 1.1 + noise_burst(0.4, 100, 700, 40) * 0.5


def fb(f):
    return new_of_old(f) / FPS


put(fx, whoosh(0.7), fb(38) - 0.05, 0.5)
for f_ in (83, 90, 110, 117):
    put(fx, tick(1800 if f_ in (83, 110) else 2400), fb(f_), 0.5)
for f_ in range(289, 318):
    put(fx, key(), fb(f_), 0.45, pan=rng.uniform(-0.2, 0.2))
for f_ in (434, 440):
    put(fx, click_gear(), fb(f_), 0.8)
t = tt(0.25)
put(fx, (np.sin(2 * np.pi * 140 * t) * np.exp(-t * 30) + noise_burst(0.25, 2000, 8000, 120) + 0.5 * tick(900, 0.25)), fb(478), 0.7)
put(fx, thunk(), fb(500), 0.9)
t = tt(0.55)
paper = fft_filter(rng.randn(len(t)), 1800, 9000) * (np.sin(np.pi * np.linspace(0, 1, len(t))) ** 2) * (0.5 + 0.5 * np.sin(2 * np.pi * 9 * t) ** 2)
put(fx, paper, fb(540), 0.6)
t = tt(0.1)
put(fx, np.sin(2 * np.pi * (1200 + 6000 * t) * t) * np.exp(-t * 28), fb(576), 0.6)
put(fx, thunk() * 0.4, fb(590), 0.6)
put(fx, noise_burst(0.1, 1000, 6000, 80), fb(590), 0.4)
put(fx, whoosh(0.5), fb(592) - 0.05, 0.55)
for f_ in range(608, 617):
    put(fx, key(), fb(f_), 0.45)
t = tt(0.9)
hit = np.sin(2 * np.pi * (60 - 14 * t) * t) * np.exp(-t * 5) + noise_burst(0.9, 300, 6000, 9) * 0.4
put(fx, hit, fb(671), 0.9)
for k in range(11):  # the glitch layer: crushed stutters
    t0 = fb(685) + k * 0.042
    t = tt(0.04)
    seg = np.round(np.sin(2 * np.pi * rng.choice([330, 520, 880, 1250]) * t) * 4) / 4 * np.exp(-t * 20)
    put(fx, seg, t0, 0.35, pan=rng.uniform(-0.5, 0.5))

for cut in (180, 192, 204, 240, 288, 408, 432, 540, 636):
    t = tt(0.35)
    boom = np.sin(2 * np.pi * (55 + 90 * np.exp(-t * 25)) * t) * np.exp(-t * 9) + noise_burst(0.35, 800, 9000, 22) * 0.5
    put(fx, boom, cut / FPS, 0.6)

mix = music * 0.42 + fx * 0.55
mix[STOP:] = 0.0  # the music and every effect stop dead on the settle frame
mix = mix / np.abs(mix).max() * 0.8
d = OUT / "audio"
d.mkdir(exist_ok=True)
pcm = (mix * 32767).astype("<i2")
with wave.open(str(d / "raw.wav"), "wb") as w_:
    w_.setnchannels(2)
    w_.setsampwidth(2)
    w_.setframerate(SR)
    w_.writeframes(pcm.tobytes())
print("peak", float(np.abs(mix).max()))
