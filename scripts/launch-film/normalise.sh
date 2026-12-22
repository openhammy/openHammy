#!/bin/sh
# Trim audio/raw.wav to -16 LUFS with one fixed gain and write audio/final.wav: 48 kHz, stereo, 16 bit.
# A fixed gain, not loudnorm: loudnorm resamples, and its filter would ring into the silence that
# audio.py leaves from 29.000 s, which has to stay digital zero.
set -eu
cd "${FILM_OUT:?set FILM_OUT}/audio"

loudness() { ffmpeg -hide_banner -nostats -i "$1" -af ebur128=peak=true -f null - 2>&1 | sed -n '/Summary:/,$p'; }
field() { echo "$1" | awk -v key="$2" '$1 == key { print $2; exit }'; }

GAIN=$(field "$(loudness raw.wav)" "I:" | awk '{ printf "%.2f", -16 - $1 }')
ffmpeg -hide_banner -v error -y -i raw.wav -af "volume=${GAIN}dB" -ar 48000 -ac 2 -c:a pcm_s16le final.wav

S=$(loudness final.wav)
I=$(field "$S" "I:")
TP=$(field "$S" "Peak:")
echo "final.wav: gain ${GAIN} dB, ${I} LUFS, true peak ${TP} dBTP"
echo "$I $TP" | awk '{ if ($1 < -16.5 || $1 > -15.5 || $2 > -1.5) { print "outside -16 LUFS +/- 0.5 or over -1.5 dBTP" > "/dev/stderr"; exit 1 } }'
