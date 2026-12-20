"""Render film frames 0..827 to PNG (or a subset). Fast moves get a half-frame shutter of 16 samples.

scenes.py draws recipe frames; timeline.py says which recipe frame each film frame shows.
  render.py FIRST LAST        frames FIRST to LAST-1
  render.py blur I STRIDE     only the motion-blurred frames whose index % STRIDE == I
"""
import sys

import numpy as np
from PIL import Image

import scenes
import timeline
from common import *

BLUR = set(list(range(38, 48)) + list(range(138, 162)) + list(range(247, 260)) + list(range(464, 478))
           + list(range(489, 500)) + list(range(592, 600)) + list(range(636, 671)))


def frame(n):
    f = timeline.old_of_new(n)
    if f not in BLUR:
        return scenes.draw(f)
    acc = np.zeros((H, W, 3), np.float32)
    for k in range(16):
        acc += scenes.draw(f + k / 32).astype(np.float32)
    return (acc / 16 + 0.5).astype(np.uint8)


if __name__ == "__main__":
    d = OUT / "frames"
    d.mkdir(parents=True, exist_ok=True)
    if sys.argv[1] == "blur":
        todo = [n for n in range(NFRAMES) if timeline.old_of_new(n) in BLUR and n % int(sys.argv[3]) == int(sys.argv[2])]
    else:
        todo = range(int(sys.argv[1]), int(sys.argv[2]))
    for n in todo:
        Image.fromarray(frame(n)).save(d / f"f{n:04d}.png", compress_level=1)
