# openHammy ad: first ten seconds

The first ten seconds (shots 1 to 5, 24 fps, 1920 x 1080) of the original openHammy ad
"The interview": two riders at a kitchen table read the resume of a small grey home server.
Everything is built by script and rendered in Blender, so the picture needs no downloaded assets.

| File | Purpose |
| --- | --- |
| `first-ten-seconds.py` | Builds the scene and renders frames `f0001.png` to `f0240.png` |
| `assemble.sh` | Turns the frames and a sound track into the MP4 |

Render (Blender 5.2 or newer, about 5 minutes on an Apple silicon laptop):

```sh
blender -b -P ad/first-ten-seconds.py -- /path/to/frames
ad/assemble.sh /path/to/frames /path/to/sound.wav /path/to/out.mp4
```

Shot list, cut points (frames 1, 47, 107, 157, 212) and the sound plan follow the ad recipe.
The sound track is a scratch track (system voice, synthesised bed), not final audio.
