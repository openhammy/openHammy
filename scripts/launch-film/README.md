# openHammy launch film

The scripts that make `docs/assets/video/openhammy-launch.mp4`: an original 34.5 s film (1920x1080,
24 fps, 828 frames, H.264 and AAC, no voice) in kinetic type. Everything is drawn or synthesised in
code. The only pictures are the project's own dark screenshots in `docs/assets/screens` and the
unchanged icon `apps/web/brand/openhammy-logo.png`.

| File | What it makes |
|---|---|
| `timeline.py` | The frame of every cut and every move, shared by the picture, the device shots and the sound. The music runs at 120 BPM, 12 frames to a beat; cuts sit on its eighth notes (one a sixteenth before a beat) and moves land on its beats. |
| `common.py` | The drawing tools: a canvas in linear light with bloom, and type set glyph by glyph from Inter's own advances and kerning pairs. |
| `scenes.py` | Every 2D beat as a function of the frame number. |
| `render.py` | One PNG per frame. A frame in which something moves is the mean of the picture across a 180 degree shutter. |
| `textures.py`, `blender_scene.py` | The laptop and the phone on a handlebar mount (frames 260 to 392): per-frame screen pictures, then a headless Blender scene that also writes where each screen sits in every frame (`screen_rects.json`). |
| `audio.py`, `normalise.sh` | A 120 BPM instrumental and the effects, synthesised in numpy, then one fixed gain to -16 LUFS. It stops dead at 29.000 s. |

Run order (Python 3.11 or newer with numpy 2, Pillow 10.1, fontTools and brotli; Blender 5.2;
ffmpeg 8 or newer):

```sh
export FILM_OUT=/some/work/folder FILM_FONT=/path/to/Inter.woff2   # Inter ships inside Blender
python textures.py
blender -b -P blender_scene.py -- "$FILM_OUT" 260 392
python render.py                   # all 828 frames; FILM_JOBS sets the number of processes
python audio.py && ./normalise.sh  # -16 LUFS, digital silence from 29.0 s
ffmpeg -framerate 24 -i "$FILM_OUT/frames/f%04d.png" -i "$FILM_OUT/audio/final.wav" \
  -c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
  -c:a aac -b:a 192k -t 34.5 -movflags +faststart film.mp4
```

`python render.py --look 96,300,612 some/folder` writes single frames as JPEG, for looking at a beat
while changing it.

Frame `n` starts at `n / 24` s. Colours come from `apps/web/src/styles/tokens.css` (brand and the
seven power zones). fontTools and brotli are needed because Pillow's plain text layout neither kerns
nor keeps fractional advances: `common.py` cuts one static weight out of the variable Inter and
reads its metrics and kerning pairs from the font itself.
