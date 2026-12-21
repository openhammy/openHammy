# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "pillow>=10.1"]
# ///
"""Build the complete 34.5 s 1920x1080 24 fps openHammy launch film offline."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

from prep_screen_textures import build_laptop_plan_textures, build_phone_textures
from spec import AUDIO_RATE, DURATION_S, FPS, TOTAL_FRAMES, repo_root, validate_work_dir
from synth_audio import build_score_and_mix


import shutil

DEFAULT_BLENDER_BINS = (
    "/Applications/Blender.app/Contents/MacOS/Blender",
)


def resolve_blender_bin() -> Path:
    for env_key in ("REAV_BLENDER", "BLENDER_BIN"):
        val = os.environ.get(env_key)
        if val and Path(val).is_file():
            return Path(val)
    found = shutil.which("blender")
    if found:
        return Path(found)
    for cand in DEFAULT_BLENDER_BINS:
        if Path(cand).is_file():
            return Path(cand)
    raise FileNotFoundError("Blender binary not found; set REAV_BLENDER or BLENDER_BIN")


def encode_mp4(frames_dir: Path, audio_wav: Path, out_mp4: Path, max_seconds: float | None = None) -> None:
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    dur = DURATION_S if max_seconds is None else min(DURATION_S, max_seconds)
    n_frames = TOTAL_FRAMES if max_seconds is None else int(round(dur * FPS))
    cmd = [
        "ffmpeg",
        "-y",
        "-nostdin",
        "-hide_banner",
        "-v",
        "error",
        "-framerate",
        str(FPS),
        "-i",
        str(frames_dir / "frame_%04d.png"),
        "-i",
        str(audio_wav),
        "-frames:v",
        str(n_frames),
        "-t",
        f"{dur:.3f}",
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        "17",
        "-pix_fmt",
        "yuv420p",
        "-video_track_timescale",
        "12288",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        str(AUDIO_RATE),
        "-ac",
        "2",
        "-movflags",
        "+faststart",
        str(out_mp4),
    ]
    subprocess.run(cmd, check=True)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--work-dir", type=Path, required=True, help="Scratch render directory (outside the repository)")
    p.add_argument("--out", type=Path, required=True, help="Output MP4 path")
    p.add_argument("--skip-blender", action="store_true", help="Reuse existing blender_0260..0394.png frames")
    p.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 4) // 2)))
    args = p.parse_args()

    root = repo_root()
    work = validate_work_dir(args.work_dir)

    work.mkdir(parents=True, exist_ok=True)
    audio_wav = work / "audio.wav"
    tex_dir = work / "tex"
    blender_dir = work / "blender"
    frames_dir = work / "frames"

    pause_info = build_score_and_mix(audio_wav)

    screens_dir = root / "docs" / "assets" / "screens"
    build_laptop_plan_textures(screens_dir, tex_dir / "laptop_plan")
    build_phone_textures(screens_dir, tex_dir / "phone_screen")

    if not args.skip_blender:
        blender_bin = resolve_blender_bin()
        subprocess.run(
            [
                str(blender_bin),
                "-b",
                "-P",
                str(root / "video" / "render_devices.py"),
                "--",
                "--repo",
                str(root),
                "--tex",
                str(tex_dir),
                "--out",
                str(blender_dir),
            ],
            check=True,
        )

    subprocess.run(
        [
            sys.executable,
            str(root / "video" / "render_frames.py"),
            "--blender-dir",
            str(blender_dir),
            "--out-dir",
            str(frames_dir),
            "--workers",
            str(args.workers),
        ],
        check=True,
    )

    encode_mp4(frames_dir, audio_wav, args.out)
    print(
        json.dumps(
            {
                "film": str(args.out),
                "bytes": args.out.stat().st_size,
                "frames": TOTAL_FRAMES,
                "duration_s": DURATION_S,
                "pause_levels_db": pause_info,
            }
        )
    )


if __name__ == "__main__":
    main()
