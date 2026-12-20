"""Render frames 0..827 to PNG (or a subset). Fast moves get a 180-degree shutter of 8 samples."""
import sys
import numpy as np
from PIL import Image
from common import *
import scenes

BLUR = set(list(range(38, 48)) + list(range(138, 162)) + list(range(247, 260)) + list(range(464, 478))
           + list(range(489, 500)) + list(range(592, 600)) + list(range(636, 671)))


def frame(f):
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
        todo = sorted(f for f in BLUR if f % int(sys.argv[3]) == int(sys.argv[2]))
    else:
        todo = range(int(sys.argv[1]), int(sys.argv[2]))
    for f in todo:
        Image.fromarray(frame(f)).save(d / f"f{f:04d}.png", compress_level=1)
