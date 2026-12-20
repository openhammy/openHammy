# openHammy launch film

The scripts that make `docs/assets/video/openhammy-launch.mp4`: an original 34.5 s film (1920x1080,
24 fps, 828 frames, H.264 and AAC, no voice) in kinetic type. Everything is drawn or synthesised in
code. The only pictures are the project's own dark screenshots in `docs/assets/screens` and the
unchanged icon `apps/web/brand/openhammy-logo.png`.

| File | What it makes |
|---|---|
| `common.py`, `scenes.py`, `render.py` | Every 2D beat, one PNG per frame (numpy and Pillow). `render.py` gives fast moves a 16-sample half-frame shutter. |
| `timeline.py` | Retimes the recipe's frames so every hard cut falls on a beat of the 120 BPM music (12 frames to a beat). Scene code keeps the recipe's frame numbers; `render.py` and `audio.py` map through it. |
| `textures.py`, `blender_scene.py` | The laptop and the phone on a handlebar mount (recipe frames 260 to 400): per-frame screen pictures, then a headless Blender 5 scene with rounded aluminium, keycaps, glass, rim lights and depth of field. |
| `audio.py` | A 120 BPM instrumental and the effects, synthesised in numpy. It stops dead at 29.000 s. |

Run order (Python 3.11 with numpy 2 and Pillow 10; Blender 5.2; ffmpeg 8 or newer):

```sh
export FILM_OUT=/some/work/folder FILM_FONT=/path/to/Inter.woff2   # Inter ships inside Blender
python textures.py
blender -b -P blender_scene.py -- "$FILM_OUT" 260 400
for r in "0 210" "210 420" "420 630" "630 828"; do python render.py $r & done; wait
python render.py blur 0 1          # the motion-blurred frames, with an index and a stride
python audio.py && ./normalise.sh  # -16 LUFS, -1.5 dBTP, digital silence from 29.0 s
ffmpeg -framerate 24 -i "$FILM_OUT/frames/f%04d.png" -i "$FILM_OUT/audio/final.wav" \
  -c:v libx264 -crf 16 -pix_fmt yuv420p -c:a aac -b:a 192k -t 34.5 -movflags +faststart film.mp4
```

Frame numbers in the code are the film's own: frame `n` starts at `n / 24` s.
Colours come from `apps/web/src/styles/tokens.css` (brand and the seven power zones).
