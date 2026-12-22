"""Render the film's frames, with motion blur.

    render.py [first [last]]        frames first..last (default all) to $FILM_OUT/frames/f0000.png
    render.py --look 96,300,612 DIR the named frames as JPEG, for looking at
    FILM_JOBS sets the number of processes (default: all cores but two).
"""
import os
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image

import scenes
import timeline as T
from common import OUT, encode

SHUTTER = 0.5   # a 180 degree shutter: each frame gathers light for half its duration
STILL = 0.25    # under about a quarter pixel of travel in the shutter, one sample is the frame
FINE = 0.02     # the mean counts as settled when no pixel moves by more than this, in linear light
MOST = 64       # samples a frame, at most


def frame(n):
    """Frame n as 8-bit sRGB: the mean, in linear light, of the picture across the open shutter."""
    first = scenes.draw(float(n))
    if np.abs(first - scenes.draw(n + SHUTTER * 0.999)).max() < STILL:
        return encode(first)
    # Samples sit at k/count of the shutter, so doubling the count keeps every one already drawn.
    # It doubles until the mean stops changing: by then the copies of a moving shape lie closer
    # than a pixel and read as one stroke, however small the shape is in the frame.
    total, count = first, 1
    while count < MOST:
        more = sum(scenes.draw(n + SHUTTER * (2 * k + 1) / (2 * count)) for k in range(count))
        settled = np.abs((total + more) / (2 * count) - total / count).max() < FINE
        total, count = total + more, 2 * count
        if settled:
            break
    return encode(total / count)


def write(n):
    Image.fromarray(frame(n)).save(OUT / "frames" / f"f{n:04d}.png", compress_level=1)
    return n


def look(job):
    n, folder = job
    Image.fromarray(frame(n)).save(os.path.join(folder, f"f{n:04d}.jpg"), quality=93)
    return n


def main(argv):
    jobs = int(os.environ.get("FILM_JOBS", max(1, (os.cpu_count() or 4) - 2)))
    if argv and argv[0] == "--look":
        os.makedirs(argv[2], exist_ok=True)
        todo, fn = [(int(s), argv[2]) for s in argv[1].split(",")], look
    else:
        first = int(argv[0]) if argv else 0
        last = int(argv[1]) if len(argv) > 1 else T.NFRAMES - 1
        (OUT / "frames").mkdir(parents=True, exist_ok=True)
        todo, fn = list(range(first, last + 1)), write
    with Pool(min(jobs, len(todo))) as pool:
        for k, _ in enumerate(pool.imap_unordered(fn, todo, chunksize=1), 1):
            if k % 48 == 0 or k == len(todo):
                print(f"{k}/{len(todo)}", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
