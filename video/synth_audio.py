# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2"]
# ///
"""Synthesise the 34.5 s 120 BPM stereo launch score and frame-accurate effects."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

from spec import AUDIO_RATE, DURATION_S, FPS, MUSIC_STOP_SAMPLE, TOTAL_SAMPLES


def fft_band_filter(
    sig: np.ndarray,
    low_hz: float = 0.0,
    high_hz: float | None = None,
    sr: int = AUDIO_RATE,
    slope: float = 2.0,
) -> np.ndarray:
    """Smooth zero-phase Butterworth-magnitude filter in FFT domain (fast on numpy)."""
    n = len(sig)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    gain = np.ones_like(freqs)
    if low_hz > 0.0:
        gain *= 1.0 / np.sqrt(1.0 + (low_hz / np.maximum(freqs, 1e-6)) ** (2.0 * slope))
    if high_hz is not None and high_hz > 0.0:
        gain *= 1.0 / np.sqrt(1.0 + (freqs / high_hz) ** (2.0 * slope))
    if sig.ndim == 2:
        spec = np.fft.rfft(sig, axis=0)
        return np.fft.irfft(spec * gain[:, None], n=n, axis=0)
    spec = np.fft.rfft(sig)
    return np.fft.irfft(spec * gain, n=n)


def place_stereo(
    buf: np.ndarray,
    start_sample: int,
    clip: np.ndarray,
    pan: float = 0.0,
    gain: float = 1.0,
) -> None:
    """Mix mono or stereo clip into buf at start_sample with equal-power pan (-1..1)."""
    if start_sample >= len(buf) or len(clip) == 0:
        return
    if start_sample < 0:
        clip = clip[-start_sample:]
        start_sample = 0
    end = min(len(buf), start_sample + len(clip))
    n = end - start_sample
    if n <= 0:
        return
    seg = clip[:n]
    if seg.ndim == 1:
        angle = (np.clip(pan, -1.0, 1.0) + 1.0) * (np.pi / 4.0)
        gl = np.cos(angle) * gain
        gr = np.sin(angle) * gain
        buf[start_sample:end, 0] += seg * gl
        buf[start_sample:end, 1] += seg * gr
    else:
        buf[start_sample:end] += seg * gain


def make_kick(sr: int = AUDIO_RATE) -> np.ndarray:
    dur = 0.34
    t = np.arange(int(dur * sr)) / sr
    # Pitch sweeps from 165 Hz down to 46 Hz for deep sub + chest punch.
    freq = 46.0 + 125.0 * np.exp(-t * 34.0) + 220.0 * np.exp(-t * 140.0)
    phase = 2.0 * np.pi * np.cumsum(freq) / sr
    body = np.sin(phase) * np.exp(-t * 8.5)
    sub = np.sin(2.0 * np.pi * 45.0 * t) * np.exp(-t * 6.2) * (1.0 - np.exp(-t * 120.0))
    click = np.sin(2.0 * np.pi * (1800.0 * np.exp(-t * 220.0)) * t) * np.exp(-t * 160.0) * 0.28
    raw = np.tanh((body * 1.15 + sub * 0.65 + click) * 1.35)
    fade = np.minimum(1.0, (dur - t) * 40.0)
    return raw * fade


def make_clap(rng: np.random.Generator, sr: int = AUDIO_RATE) -> np.ndarray:
    dur = 0.22
    n = int(dur * sr)
    t = np.arange(n) / sr
    noise_l = rng.standard_normal(n)
    noise_r = rng.standard_normal(n)
    # Multi-tap flam envelope (3 micro-aps 9 ms apart + crisp tail)
    env = (
        0.55 * np.exp(-np.maximum(0.0, t - 0.000) * 95.0) * (t >= 0.000)
        + 0.70 * np.exp(-np.maximum(0.0, t - 0.008) * 90.0) * (t >= 0.008)
        + 1.00 * np.exp(-np.maximum(0.0, t - 0.017) * 26.0) * (t >= 0.017)
    )
    body = np.sin(2.0 * np.pi * (210.0 * np.exp(-t * 28.0)) * t) * np.exp(-t * 38.0) * 0.45
    st = np.column_stack([noise_l * env + body, noise_r * env + body])
    st = fft_band_filter(st, low_hz=450.0, high_hz=11500.0, sr=sr)
    st[:, 0] += body * 0.4
    st[:, 1] += body * 0.4
    return st * 0.55


def make_hat(rng: np.random.Generator, open_hat: bool = False, sr: int = AUDIO_RATE) -> np.ndarray:
    dur = 0.20 if open_hat else 0.065
    n = int(dur * sr)
    t = np.arange(n) / sr
    # Metallic 6-oscillator non-harmonic square shimmer + airy white noise up to 18 kHz
    ratios = (263.0, 400.0, 421.0, 474.0, 587.0, 845.0)
    metal = sum(np.sign(np.sin(2.0 * np.pi * (f * 7.2) * t)) for f in ratios) / len(ratios)
    air_l = rng.standard_normal(n)
    air_r = rng.standard_normal(n)
    decay = 15.0 if open_hat else 62.0
    env = np.exp(-t * decay) * (1.0 - np.exp(-t * 900.0))
    st = np.column_stack([(metal * 0.35 + air_l * 0.75) * env, (metal * 0.35 + air_r * 0.75) * env])
    return fft_band_filter(st, low_hz=3600.0, high_hz=18500.0, sr=sr) * (0.34 if open_hat else 0.22)


def synth_bass_note(freq: float, dur_s: float, bright: float = 1.0, sr: int = AUDIO_RATE) -> np.ndarray:
    n = int(dur_s * sr)
    t = np.arange(n) / sr
    # Center sub + slightly stereo-detuned upper saw/FM harmonics
    sub = np.sin(2.0 * np.pi * freq * t) * 0.88
    saw_l = sum(((-1) ** k) * np.sin(2.0 * np.pi * (freq * 1.003 * k) * t) / k for k in range(1, 9))
    saw_r = sum(((-1) ** k) * np.sin(2.0 * np.pi * (freq * 0.997 * k) * t) / k for k in range(1, 9))
    fm_env = np.exp(-t * 11.0) * bright
    fm_l = np.sin(2.0 * np.pi * (2.0 * freq) * t + 1.4 * fm_env * np.sin(2.0 * np.pi * (4.0 * freq) * t))
    fm_r = np.sin(2.0 * np.pi * (2.0 * freq) * t + 1.4 * fm_env * np.cos(2.0 * np.pi * (4.0 * freq) * t))
    amp = (1.0 - np.exp(-t * 160.0)) * np.exp(-t * 2.4) * np.minimum(1.0, (dur_s - t) * 60.0)
    left = np.tanh((sub + 0.42 * bright * saw_l + 0.26 * bright * fm_l) * 1.25) * amp
    right = np.tanh((sub + 0.42 * bright * saw_r + 0.26 * bright * fm_r) * 1.25) * amp
    st = np.column_stack([left, right])
    return fft_band_filter(st, low_hz=26.0, high_hz=260.0 + 950.0 * bright, sr=sr)


def synth_chord_stab(freqs: tuple[float, ...], dur_s: float, bright: float = 1.0, sr: int = AUDIO_RATE) -> np.ndarray:
    n = int(dur_s * sr)
    t = np.arange(n) / sr
    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)
    for idx, f in enumerate(freqs):
        det = 1.0045 if idx % 2 == 0 else 0.9955
        # Rich warm poly-saw (harmonics 1..10) spread left/right
        v_l = sum(np.sin(2.0 * np.pi * (f * det * h) * t + idx * 0.7) / (h**0.85) for h in range(1, 11))
        v_r = sum(np.sin(2.0 * np.pi * (f / det * h) * t + idx * 1.3) / (h**0.85) for h in range(1, 11))
        pan = -0.55 + 1.10 * (idx / max(1, len(freqs) - 1))
        angle = (pan + 1.0) * (np.pi / 4.0)
        left += v_l * np.cos(angle) * 1.1 + v_r * 0.25
        right += v_r * np.sin(angle) * 1.1 + v_l * 0.25
    env = (1.0 - np.exp(-t * 140.0)) * np.exp(-t * 5.2) * np.minimum(1.0, (dur_s - t) * 50.0)
    st = np.column_stack([left * env, right * env]) / max(1, len(freqs))
    return fft_band_filter(st, low_hz=180.0, high_hz=1100.0 + 5200.0 * bright, sr=sr)


def synth_arp_pluck(freq: float, dur_s: float = 0.14, sr: int = AUDIO_RATE) -> np.ndarray:
    n = int(dur_s * sr)
    t = np.arange(n) / sr
    sig = (
        np.sin(2.0 * np.pi * freq * t)
        + 0.55 * np.sin(2.0 * np.pi * freq * 2.0 * t) * np.exp(-t * 22.0)
        + 0.30 * np.sin(2.0 * np.pi * freq * 3.0 * t) * np.exp(-t * 36.0)
        + 0.15 * np.sin(2.0 * np.pi * freq * 5.0 * t) * np.exp(-t * 55.0)
    )
    env = (1.0 - np.exp(-t * 400.0)) * np.exp(-t * 20.0)
    return sig * env * 0.22


def add_foley_effects(mix: np.ndarray, rng: np.random.Generator, sr: int = AUDIO_RATE) -> None:
    def f2s(frame: int) -> int:
        return int(round(frame * sr / FPS))

    # Whoosh helper (f38 opening spread, f592 zone wipe)
    def make_whoosh(dur: float, f_start: float, f_end: float) -> np.ndarray:
        n = int(dur * sr)
        t = np.arange(n) / sr
        env = np.sin(np.pi * (t / dur)) ** 1.6
        sweep_freq = np.linspace(f_start, f_end, n)
        tone = np.sin(2.0 * np.pi * np.cumsum(sweep_freq) / sr) * 0.25
        n_l = fft_band_filter(rng.standard_normal(n), low_hz=280.0, high_hz=9500.0, sr=sr)
        n_r = fft_band_filter(rng.standard_normal(n), low_hz=280.0, high_hz=9500.0, sr=sr)
        pan_l = np.linspace(0.95, 0.25, n)
        pan_r = np.linspace(0.25, 0.95, n)
        return np.column_stack([(n_l * pan_l + tone) * env, (n_r * pan_r + tone) * env]) * 0.42

    place_stereo(mix, f2s(38), make_whoosh(0.42, 180.0, 920.0))
    place_stereo(mix, f2s(592), make_whoosh(0.36, 320.0, 1450.0))

    # Soft promise word ticks: f83, f90, f110, f117
    for idx, fr in enumerate((83, 90, 110, 117)):
        n = int(0.035 * sr)
        t = np.arange(n) / sr
        pitch = 880.0 if idx % 2 == 0 else 1174.66
        tick = np.sin(2.0 * np.pi * pitch * t) * np.exp(-t * 140.0)
        click = rng.standard_normal(n) * np.exp(-t * 450.0) * 0.3
        place_stereo(mix, f2s(fr), (tick + click) * 0.24, pan=(-0.15 if idx % 2 == 0 else 0.15))

    # Tactile key ticks: f289..f317 and f608..f616
    def place_key_ticks(frames: range) -> None:
        for k, fr in enumerate(frames):
            n = int(0.022 * sr)
            t = np.arange(n) / sr
            f0 = 1650.0 + (k % 5) * 115.0
            body = np.sin(2.0 * np.pi * f0 * t) * np.exp(-t * 240.0)
            transient = fft_band_filter(rng.standard_normal(n), low_hz=2200.0, high_hz=12000.0, sr=sr)
            sig = (body * 0.55 + transient * np.exp(-t * 500.0) * 0.65) * 0.20
            place_stereo(mix, f2s(fr), sig, pan=-0.22 + 0.44 * ((k % 4) / 3.0))

    place_key_ticks(range(289, 318))
    place_key_ticks(range(608, 617))

    # Precision gear shift clicks at f434 and f440
    for step_idx, fr in enumerate((434, 440)):
        n = int(0.055 * sr)
        t = np.arange(n) / sr
        f_hi = 2400.0 + step_idx * 320.0
        click1 = np.sin(2.0 * np.pi * f_hi * t) * np.exp(-t * 260.0)
        click2 = np.sin(2.0 * np.pi * (f_hi * 1.45) * np.maximum(0.0, t - 0.011)) * np.exp(-np.maximum(0.0, t - 0.011) * 290.0) * (t >= 0.011)
        snap = fft_band_filter(rng.standard_normal(n), low_hz=2500.0, high_hz=14000.0, sr=sr) * np.exp(-t * 360.0)
        place_stereo(mix, f2s(fr), (click1 * 0.6 + click2 * 0.8 + snap * 0.7) * 0.45, pan=0.12 * (1 if step_idx else -1))

    # Sync latch at f478
    n_latch = int(0.11 * sr)
    tl = np.arange(n_latch) / sr
    latch = (
        np.sin(2.0 * np.pi * 587.33 * tl) * np.exp(-tl * 48.0)
        + np.sin(2.0 * np.pi * 1174.66 * np.maximum(0.0, tl - 0.018))
        * np.exp(-np.maximum(0.0, tl - 0.018) * 38.0)
        * (tl >= 0.018)
    )
    place_stereo(mix, f2s(478), latch * 0.36, pan=0.0)

    # Soft damped thunk at f500 (strictly finishes before f502 = 20.917 s so second 21 stays quiet!)
    n_thunk = int(0.075 * sr)
    tt = np.arange(n_thunk) / sr
    thunk_f = 92.0 + 180.0 * np.exp(-tt * 95.0)
    thunk = np.sin(2.0 * np.pi * np.cumsum(thunk_f) / sr) * np.exp(-tt * 55.0)
    wood = np.sin(2.0 * np.pi * 340.0 * tt) * np.exp(-tt * 120.0) * 0.35
    fade_end = np.minimum(1.0, (0.075 - tt) * 120.0)
    place_stereo(mix, f2s(500), (thunk + wood) * fade_end * 0.58, pan=0.0)

    # Paper fold crease from f540 to f552
    n_fold = f2s(552) - f2s(540)
    tf = np.arange(n_fold) / sr
    crinkle = fft_band_filter(rng.standard_normal(n_fold), low_hz=1400.0, high_hz=13500.0, sr=sr)
    bursts = (
        np.exp(-((tf - 0.06) ** 2) / (2 * 0.025**2))
        + 0.85 * np.exp(-((tf - 0.20) ** 2) / (2 * 0.030**2))
        + 0.95 * np.exp(-((tf - 0.36) ** 2) / (2 * 0.022**2))
    )
    place_stereo(mix, f2s(540), crinkle * bursts * 0.28, pan=0.18)

    # Upload completion blip at f576
    n_blip = int(0.12 * sr)
    tb = np.arange(n_blip) / sr
    blip = (
        np.sin(2.0 * np.pi * 880.0 * tb) * np.exp(-tb * 45.0) * (tb < 0.045)
        + np.sin(2.0 * np.pi * 1318.5 * np.maximum(0.0, tb - 0.038))
        * np.exp(-np.maximum(0.0, tb - 0.038) * 32.0)
        * (tb >= 0.038)
    )
    place_stereo(mix, f2s(576), blip * 0.34, pan=0.08)

    # Folder lid close at f590
    n_lid = int(0.075 * sr)
    td = np.arange(n_lid) / sr
    lid = (
        np.sin(2.0 * np.pi * (240.0 * np.exp(-td * 40.0) + 95.0) * td) * np.exp(-td * 60.0)
        + fft_band_filter(rng.standard_normal(n_lid), low_hz=900.0, high_hz=7000.0, sr=sr)
        * np.exp(-td * 180.0)
        * 0.45
    )
    place_stereo(mix, f2s(590), lid * 0.42, pan=-0.1)

    # Glitch cascade at f685..f695 (resolves cleanly before f696 = 29.000 s!)
    for idx, fr in enumerate(range(685, 696)):
        n_g = int((0.9 / FPS) * sr)
        tg = np.arange(n_g) / sr
        freqs_g = (440.0, 587.33, 659.25, 880.0, 1174.66, 1318.51, 1760.0)
        fg = freqs_g[idx % len(freqs_g)]
        bit = np.sign(np.sin(2.0 * np.pi * fg * tg)) * np.exp(-tg * 75.0)
        bit = fft_band_filter(bit, low_hz=350.0, high_hz=9500.0, sr=sr)
        pan = -0.65 if idx % 2 == 0 else 0.65
        place_stereo(mix, f2s(fr), bit * 0.22, pan=pan)


def calibrate_mid_side(active: np.ndarray, target_side_db: float = -9.9) -> np.ndarray:
    """Adjust M/S width so 10*log10(P_side / P_mid) matches the -9.9 dB reference target."""
    mid = 0.5 * (active[:, 0] + active[:, 1])
    side = 0.5 * (active[:, 0] - active[:, 1])
    p_mid = float(np.mean(mid * mid))
    p_side = float(np.mean(side * side))
    if p_mid <= 1e-12 or p_side <= 1e-12:
        return active
    current_db = 10.0 * np.log10(p_side / p_mid)
    scale = 10.0 ** ((target_side_db - current_db) / 20.0)
    side_scaled = side * scale
    return np.column_stack([mid + side_scaled, mid - side_scaled])


def write_wav_f32_or_pcm24(path: Path, samples: np.ndarray, sr: int = AUDIO_RATE) -> None:
    clipped = np.clip(samples, -0.999, 0.999)
    pcm16 = (clipped * 32767.0).round().astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm16.tobytes())


def build_score_and_mix(out_wav: Path) -> dict[str, float]:
    rng = np.random.default_rng(20261220)
    sr = AUDIO_RATE
    music = np.zeros((TOTAL_SAMPLES, 2), dtype=np.float64)

    kick = make_kick(sr)
    clap = make_clap(rng, sr)
    hat_closed = make_hat(rng, open_hat=False, sr=sr)
    hat_open = make_hat(rng, open_hat=True, sr=sr)

    # 120 BPM => 0.5 s per beat, 2.0 s per 4/4 bar, 0.125 s per 16th note.
    # Progression (Fmin9 -> DbMaj9 -> AbMaj7 -> Eb6) across 2-bar phrases:
    progression = [
        (43.65, (174.61, 207.65, 261.63, 311.13, 392.00)),  # F1, Fm9
        (34.65, (138.59, 174.61, 207.65, 261.63, 311.13)),  # Db1, DbMaj9
        (51.91, (207.65, 261.63, 311.13, 392.00, 466.16)),  # Ab1, AbMaj9
        (38.89, (155.56, 196.00, 233.08, 261.63, 349.23)),  # Eb1, Eb6/9
    ]

    beat_s = 0.5
    sixteenth_s = 0.125
    kick_enter_s = 38 / FPS  # f38 = 1.5833 s
    full_groove_s = 8.0
    final_hit_s = 671 / FPS  # 27.9583 s
    stop_s = MUSIC_STOP_SAMPLE / sr  # 29.000 s

    # 1. Drums & percussion grid up to 29.0 s
    total_beats = int(np.ceil(stop_s / beat_s))
    for b in range(total_beats):
        t_b = b * beat_s
        if t_b >= stop_s - 0.02:
            break
        s_b = int(round(t_b * sr))
        if t_b >= kick_enter_s - 0.01:
            k_gain = 0.88 if t_b < full_groove_s else 0.98
            place_stereo(music, s_b, kick, pan=0.0, gain=k_gain)
            # Subtle syncopated ghost kick before beat 4 every 2nd bar
            if b % 8 == 6 and t_b + 0.375 < stop_s - 0.05:
                place_stereo(music, int(round((t_b + 0.375) * sr)), kick, pan=0.0, gain=0.48)

        # Clap on beats 2 and 4 once kick is in
        if b % 4 in (1, 3) and t_b >= 2.0:
            c_gain = 0.58 if t_b < full_groove_s else 0.84
            place_stereo(music, s_b, clap, gain=c_gain)

        # Offbeat open hat (+ 8th) and 16th stereo shaker/closed hats
        for sub_step in range(4):
            t_16 = t_b + sub_step * sixteenth_s
            if t_16 >= stop_s - 0.02:
                break
            s_16 = int(round(t_16 * sr))
            if sub_step == 2 and t_16 >= kick_enter_s:
                place_stereo(music, s_16, hat_open, pan=0.28, gain=(0.55 if t_16 < full_groove_s else 0.85))
            elif t_16 >= 0.5:
                pan_h = -0.36 if sub_step % 2 == 0 else 0.36
                h_gain = 0.32 if t_16 < kick_enter_s else (0.55 if t_16 < full_groove_s else 0.78)
                place_stereo(music, s_16, hat_closed, pan=pan_h, gain=h_gain)

    # 2. Driving 8th-note syncopated sub/bass + chord stabs + 16th arp
    bass_pattern_16ths = (0, 3, 6, 8, 10, 14)
    stab_pattern_16ths = (0, 6, 12)
    total_bars = int(np.ceil(stop_s / 2.0))
    for bar in range(total_bars):
        t_bar = bar * 2.0
        root_f, chord_f = progression[bar % len(progression)]
        bright = 0.38 if t_bar < 1.5 else (0.72 if t_bar < full_groove_s else 1.0)

        for idx_p, step16 in enumerate(bass_pattern_16ths):
            t_note = t_bar + step16 * sixteenth_s
            if t_note >= stop_s - 0.03:
                continue
            next_step = bass_pattern_16ths[idx_p + 1] if idx_p + 1 < len(bass_pattern_16ths) else 16
            dur_n = min((next_step - step16) * sixteenth_s * 0.92, stop_s - t_note)
            note_f = root_f * (2.0 if step16 in (6, 14) and t_note >= full_groove_s else 1.0)
            b_clip = synth_bass_note(note_f, max(0.06, dur_n), bright=bright, sr=sr)
            place_stereo(music, int(round(t_note * sr)), b_clip, gain=0.76)

        for step16 in stab_pattern_16ths:
            t_stab = t_bar + step16 * sixteenth_s
            if t_stab >= stop_s - 0.04:
                continue
            dur_st = min(0.42 if step16 == 0 else 0.28, stop_s - t_stab)
            stab = synth_chord_stab(chord_f, max(0.06, dur_st), bright=bright, sr=sr)
            place_stereo(music, int(round(t_stab * sr)), stab, gain=(0.48 if t_stab < full_groove_s else 0.64))

        # Subtle stereo 16th-note arpeggio shimmer from 4.0 s onward
        if t_bar >= 4.0:
            for s16 in range(16):
                t_a = t_bar + s16 * sixteenth_s
                if t_a >= stop_s - 0.03:
                    break
                af = chord_f[(s16 + bar) % len(chord_f)] * (2.0 if s16 % 3 != 0 else 4.0)
                pluck = synth_arp_pluck(af, dur_s=min(0.13, stop_s - t_a), sr=sr)
                pan_a = -0.52 if s16 % 2 == 0 else 0.52
                place_stereo(music, int(round(t_a * sr)), pluck, pan=pan_a, gain=(0.35 if t_a < full_groove_s else 0.58))

    # 3. Filtered intro sweep (0 to 1.583 s)
    n_intro = int(round(kick_enter_s * sr))
    intro_lp = fft_band_filter(music[:n_intro], low_hz=25.0, high_hz=620.0, sr=sr)
    ramp = np.linspace(0.0, 1.0, n_intro)[:, None]
    music[:n_intro] = intro_lp * (1.0 - 0.65 * ramp) + music[:n_intro] * (0.65 * ramp)
    # 25 ms fade-in from f0 so there's no DC click
    n_fi = int(0.025 * sr)
    music[:n_fi] *= np.linspace(0.0, 1.0, n_fi)[:, None]

    # 4. Final accent hit at 27.958 s (f671)
    s_hit = int(round(final_hit_s * sr))
    hit_dur = min(0.85, stop_s - final_hit_s)
    hit_chord = synth_chord_stab((174.61, 261.63, 349.23, 440.0, 523.25, 698.46), hit_dur, bright=1.1, sr=sr)
    place_stereo(music, s_hit, hit_chord, gain=0.85)
    place_stereo(music, s_hit, kick, gain=1.0)

    # 5. Pause drop: f502 (20.9167 s) through f533 (ends right at CUT f534 = 22.250 s)
    # At least 12 dB drop required across integer second 21 (21.0..22.0 s); use -22 dB muffled drop!
    s_drop_start = int(round(502 * sr / FPS))
    s_drop_end = int(round(534 * sr / FPS))
    drop_slice = music[s_drop_start:s_drop_end].copy()
    drop_muffled = fft_band_filter(drop_slice, low_hz=28.0, high_hz=240.0, sr=sr) * (10.0 ** (-21.0 / 20.0))
    # Smooth 8 ms ramps at f502 and f534 to avoid pop clicks
    r_len = int(0.008 * sr)
    music[s_drop_start:s_drop_end] = drop_muffled
    w_ramp = np.linspace(0.0, 1.0, r_len)[:, None]
    music[s_drop_start : s_drop_start + r_len] = drop_slice[:r_len] * (1.0 - w_ramp) + drop_muffled[:r_len] * w_ramp

    # 6. Layer frame-accurate foley & UI effects (none fall inside second 21!)
    fx = np.zeros_like(music)
    add_foley_effects(fx, rng, sr=sr)
    combined = music + fx

    # Hard cut at 29.000 s (f696) before M/S calibration and loudnorm, with 4 ms micro-fade at f696-4ms
    anti_click = int(0.004 * sr)
    combined[MUSIC_STOP_SAMPLE - anti_click : MUSIC_STOP_SAMPLE] *= np.linspace(1.0, 0.0, anti_click)[:, None]
    combined[MUSIC_STOP_SAMPLE:] = 0.0

    # Soft bus saturation + M/S stereo width calibration (-9.8 dB side-to-mid, matching reference -9.9 dB)
    active = np.tanh(combined[:MUSIC_STOP_SAMPLE] * 0.92)
    combined[:MUSIC_STOP_SAMPLE] = calibrate_mid_side(active, target_side_db=-9.8)
    combined[MUSIC_STOP_SAMPLE:] = 0.0

    # Two-pass ffmpeg loudnorm to -16.0 LUFS, TP -1.5 dBFS, then re-enforce exact digital zero >= 29.000 s!
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        raw_wav = Path(td) / "raw.wav"
        norm_wav = Path(td) / "norm.wav"
        write_wav_f32_or_pcm24(raw_wav, combined, sr=sr)

        pass1 = subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-hide_banner",
                "-i",
                str(raw_wav),
                "-af",
                "loudnorm=I=-16.0:TP=-1.5:LRA=7.0:print_format=json",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        m = re.search(r"\{\s*\"input_i\"[\s\S]*?\}", pass1.stderr)
        if not m:
            raise RuntimeError(f"Could not parse loudnorm pass 1 JSON:\n{pass1.stderr}")
        stats = json.loads(m.group(0))

        af_pass2 = (
            f"loudnorm=I=-16.0:TP=-1.5:LRA=7.0:linear=true:"
            f"measured_I={stats['input_i']}:"
            f"measured_LRA={stats['input_lra']}:"
            f"measured_TP={stats['input_tp']}:"
            f"measured_thresh={stats['input_thresh']}:"
            f"offset={stats['target_offset']}"
        )
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-nostdin",
                "-hide_banner",
                "-v",
                "error",
                "-i",
                str(raw_wav),
                "-af",
                af_pass2,
                "-ar",
                str(sr),
                "-ac",
                "2",
                "-c:a",
                "pcm_s16le",
                str(norm_wav),
            ],
            check=True,
        )

        # Read back normalized PCM16 and strictly enforce exact digital silence >= MUSIC_STOP_SAMPLE
        # and exact TOTAL_SAMPLES length.
        with wave.open(str(norm_wav), "rb") as wf:
            frames_bytes = wf.readframes(wf.getnframes())
        pcm = np.frombuffer(frames_bytes, dtype="<i2").reshape(-1, 2)
        final_pcm = np.zeros((TOTAL_SAMPLES, 2), dtype="<i2")
        copy_n = min(len(pcm), MUSIC_STOP_SAMPLE)
        final_pcm[:copy_n] = pcm[:copy_n]
        # Zero tail strictly from 29.000 s (sample 1,392,000) to 34.500 s (sample 1,656,000)
        final_pcm[MUSIC_STOP_SAMPLE:] = 0

        with wave.open(str(out_wav), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(final_pcm.tobytes())

    # Verify per-second RMS levels for the pause drop (seconds 20, 21, 22)
    mono = final_pcm.astype(np.float64).mean(axis=1) / 32768.0
    sec_db = {}
    for sec in (19, 20, 21, 22, 23):
        sl = mono[sec * sr : (sec + 1) * sr]
        sec_db[f"s{sec}_db"] = round(float(10.0 * np.log10(max(1e-12, np.mean(sl * sl)))), 2)
    return sec_db


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("out_wav", type=Path, help="Output 48 kHz stereo WAV path")
    args = p.parse_args()
    info = build_score_and_mix(args.out_wav)
    print(json.dumps({"out_wav": str(args.out_wav), "pause_levels_db": info}))


if __name__ == "__main__":
    main()
