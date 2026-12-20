"""Maps the film's frames onto the beat grid.

scenes.py draws every beat at the recipe's frame numbers ("old" frames). The music is 120 BPM, so a
beat is 12 frames; ANCHORS pin each hard cut, dip and the closing hold to a beat, and the frames
between two anchors are stretched or squeezed by a few percent.
"""
import bisect

NFRAMES = 828
BEAT = 12  # frames per beat at 120 BPM and 24 fps
# (recipe frame, film frame): every film frame in the second column of a cut is a multiple of BEAT
ANCHORS = [(0, 0), (174, 180), (191, 192), (205, 204), (241, 240), (289, 288), (405, 408), (428, 432),
           (462, 468), (487, 492), (534, 540), (600, 600), (636, 636), (671, 672), (696, 696),
           (709, 708), (828, 828)]
_OLD = [a for a, _ in ANCHORS]
_NEW = [b for _, b in ANCHORS]


def old_of_new(n):
    """Recipe frame drawn at film frame n (an integer)."""
    i = max(1, min(bisect.bisect_right(_NEW, n), len(_NEW) - 1))
    a0, a1, b0, b1 = _OLD[i - 1], _OLD[i], _NEW[i - 1], _NEW[i]
    return a0 + int((n - b0) * (a1 - a0) / (b1 - b0))


def new_of_old(f):
    """Film time, in frames (float), of recipe frame f."""
    i = max(1, min(bisect.bisect_right(_OLD, f), len(_OLD) - 1))
    a0, a1, b0, b1 = _OLD[i - 1], _OLD[i], _NEW[i - 1], _NEW[i]
    return b0 + (f - a0) * (b1 - b0) / (a1 - a0)
