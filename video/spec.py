# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Frame-accurate timeline, design tokens and workout profile for the 34.5 s launch film."""

from __future__ import annotations

from pathlib import Path

FPS = 24
WIDTH = 1920
HEIGHT = 1080
TOTAL_FRAMES = 828
DURATION_S = TOTAL_FRAMES / FPS  # 34.5 s
AUDIO_RATE = 48000
TOTAL_SAMPLES = int(DURATION_S * AUDIO_RATE)
MUSIC_STOP_FRAME = 696  # 29.000 s exact
MUSIC_STOP_SAMPLE = MUSIC_STOP_FRAME * (AUDIO_RATE // FPS)

# Design tokens from apps/web/src/styles/tokens.css (root / iOS palette specified by the recipe).
BLACK = (0, 0, 0)
WHITE = (255, 255, 255)
BRAND_BLUE = (0x3C, 0x8B, 0xFA)
ZONES: dict[str, tuple[int, int, int]] = {
    "Z1": (0x8E, 0x8E, 0x93),
    "Z2": (0x00, 0x7A, 0xFF),
    "Z3": (0x34, 0xC7, 0x59),
    "Z4": (0xFF, 0xCC, 0x00),
    "Z5": (0xFF, 0x95, 0x00),
    "Z6": (0xFF, 0x3B, 0x30),
    "Z7": (0xAF, 0x52, 0xDE),
}
ZONE_ORDER = [ZONES[f"Z{i}"] for i in range(1, 8)]

AVATAR_INITIALS = ("A", "B", "C", "D", "E", "F", "G", "H")
AVATAR_COLOURS = (
    BRAND_BLUE,
    ZONES["Z2"],
    ZONES["Z3"],
    ZONES["Z4"],
    ZONES["Z5"],
    ZONES["Z6"],
    ZONES["Z7"],
    ZONES["Z1"],
)

ROLL_CALL_ITEMS: tuple[tuple[str, tuple[int, int, int]], ...] = (
    ("Today", BRAND_BLUE),
    ("Plan", ZONES["Z2"]),
    ("Library", ZONES["Z3"]),
    ("Ride", ZONES["Z4"]),
    ("Free ride", ZONES["Z5"]),
    ("Ramp Test", ZONES["Z6"]),
    ("History", ZONES["Z7"]),
    ("Training load", ZONES["Z2"]),
    ("Backups", ZONES["Z3"]),
)

# Authentic 3x12 Sweet Spot structure (64 min total, FTP 248 W):
# 10m ramp 50->75% Z2, 3 x (12m 90% Z3 + 4m 55% Z1), 6m 45% Z1.
SWEET_SPOT_BLOCKS: tuple[dict[str, object], ...] = (
    {"minutes": 10.0, "low": 0.50, "high": 0.75, "zone": "Z2"},
    {"minutes": 12.0, "low": 0.90, "high": 0.90, "zone": "Z3"},
    {"minutes": 4.0, "low": 0.55, "high": 0.55, "zone": "Z1"},
    {"minutes": 12.0, "low": 0.90, "high": 0.90, "zone": "Z3"},
    {"minutes": 4.0, "low": 0.55, "high": 0.55, "zone": "Z1"},
    {"minutes": 12.0, "low": 0.90, "high": 0.90, "zone": "Z3"},
    {"minutes": 4.0, "low": 0.55, "high": 0.55, "zone": "Z1"},
    {"minutes": 6.0, "low": 0.45, "high": 0.45, "zone": "Z1"},
)

# Planned hard cuts and dips through black required by the shot detector.
PLANNED_HARD_CUTS = (174, 191, 205, 241, 289, 405, 428, 534, 636)
PLANNED_DIP_CENTRES = (462, 487)
DIP_BLACK_RANGES = ((461, 463), (486, 488))
TAIL_STILL_RANGE = (696, 708)
TAIL_BLACK_START = 709
PAUSE_STILL_RANGE = (502, 532)

# Card edge frames set aside by verify.py (within 2 frames).
DECLARED_CARD_EDGE_FRAMES = (83, 110, 138, 270, 351, 378, 446, 555, 578, 601, 671, 709)

DARK_SCREENS_24 = (
    "wide-today-dark.jpg",
    "phone-today-dark.jpg",
    "wide-plan-dark.jpg",
    "phone-plan-dark.jpg",
    "wide-ride-dark.jpg",
    "phone-ride-dark.jpg",
    "wide-workout-dark.jpg",
    "phone-workout-dark.jpg",
    "overview-dark.jpg",
    "wide-library-dark.jpg",
    "phone-library-dark.jpg",
    "wide-history-dark.jpg",
    "phone-history-dark.jpg",
    "wide-training-load-dark.jpg",
    "phone-ride-detail-dark.jpg",
    "wide-profile-dark.jpg",
    "phone-profile-dark.jpg",
    "phone-preflight-dark.jpg",
    "phone-completion-dark.jpg",
    "wide-ride-dark.jpg",
    "wide-plan-dark.jpg",
    "phone-ride-dark.jpg",
    "wide-today-dark.jpg",
    "overview-dark.jpg",
)


def repo_root() -> Path:
    return Path(__file__).resolve().parent.parent


def validate_work_dir(work_dir: Path) -> Path:
    root = repo_root()
    resolved = work_dir.resolve()
    if resolved == root or resolved.is_relative_to(root):
        raise ValueError("Keep --work-dir outside the git worktree")
    return resolved
