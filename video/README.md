# openHammy launch film generator

Reproducible offline scripts that render a 34.5 s `1920x1080` `24 fps` kinetic-type and 3D product film for openHammy from the repository's own design tokens, dark screenshots and unchanged icon.

## Requirements

- Python 3.11+ with `numpy` (`>=2`) and `pillow` (`>=10.1`), run through `uv`
- Blender 5.2 LTS (`REAV_BLENDER` or `BLENDER_BIN`, which also supplies the SIL OFL 1.1 `Inter.woff2` variable font unless `OPENHAMMY_FONT_PATH` is set)
- `ffmpeg` with `libx264` and `aac`

## Build

Keep scratch renders, `TMPDIR` and the output MP4 outside the git working tree:

```sh
export REAV_BLENDER=/path/to/Blender.app/Contents/MacOS/Blender
export TMPDIR=/path/to/scratch/tmp
uv run --with "numpy>=2" --with "pillow>=10.1" video/build_film.py \
  --work-dir /path/to/scratch/work \
  --out /path/to/scratch/openhammy-launch-film.mp4
```

## Layout

- `spec.py` — 828-frame timeline (`24 fps`, `34.5 s`), zone colours from `apps/web/src/styles/tokens.css`, `3x12 Sweet Spot` block structure and cut frames.
- `typography.py` — Inter SemiBold display setting (`13.2%` capital height on cards, `90 px` capitals on the wordmark), optical centring and accent bloom.
- `synth_audio.py` — 120 BPM stereo score and frame-accurate effects normalised in two passes to `-16 LUFS` with a `>12 dB` pause drop and sample-accurate digital silence from `29.000 s` to `34.500 s`.
- `prep_screen_textures.py` — dynamic screen sequences for the typed Plan view and the phone ride swipe.
- `render_devices.py` — Blender EEVEE scenes for the unbadged dark laptop and handlebar-mounted phone.
- `render_frames.py` — 2D kinetic-type and composite frame renderer across all seven beats.
- `build_film.py` — end-to-end build and H.264/AAC MP4 assembly.
