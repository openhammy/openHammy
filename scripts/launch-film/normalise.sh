#!/bin/sh
# Two-pass loudnorm of audio/raw.wav to -16 LUFS and -1.5 dBTP, then digital silence from 29.000 s.
set -e
cd "${FILM_OUT:?set FILM_OUT}/audio"
J=$(ffmpeg -y -i raw.wav -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
g() { echo "$J" | grep "\"$1\"" | sed 's/[^0-9.-]*\(-\{0,1\}[0-9.]*\).*/\1/'; }
ffmpeg -y -v error -i raw.wav -af "loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=$(g input_i):measured_TP=$(g input_tp):measured_LRA=$(g input_lra):measured_thresh=$(g input_thresh):offset=$(g target_offset):linear=true,atrim=end=29.0,apad=whole_dur=34.5,aresample=48000" -ar 48000 -ac 2 final.wav
