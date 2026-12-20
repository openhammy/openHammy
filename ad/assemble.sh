#!/bin/sh
# Usage: assemble.sh FRAMES_DIR AUDIO_WAV OUT_MP4
# Frames f0001.png..f0240.png at 24 fps become a 10.000 s H.264 file with fine grain.
set -eu
ffmpeg -y -v error -framerate 24 -start_number 1 -i "$1/f%04d.png" -i "$2" \
  -vf "noise=alls=2:allf=t,format=yuv420p" \
  -c:v libx264 -crf 22 -preset slow -r 24 -c:a aac -b:a 192k -shortest -movflags +faststart "$3"
