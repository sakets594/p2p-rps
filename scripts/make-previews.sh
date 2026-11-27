#!/usr/bin/env bash
# Animated WebP previews for the README. GitHub shows these inline and loops them; it cannot play a committed .mp4.
# Usage: scripts/make-previews.sh            # every clip
#        scripts/make-previews.sh tron rps   # just these games
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p assets/gameplay/previews

enc() { ffmpeg -hide_banner -loglevel error -y -i "$1" -vf "$2" \
  -c:v libwebp_anim -lossless 0 -q:v 40 -compression_level 4 -loop 0 "$3"; }

if [ $# -eq 0 ]; then
  set -- $(ls assets/gameplay/*.mp4 | xargs -n1 basename | sed 's/\.mp4$//')
  enc assets/brag/brag.mp4 "fps=12,scale=640:-2:flags=lanczos" assets/brag/brag.webp &
fi
for id in "$@"; do
  # Double speed keeps a 35-second match under about a megabyte.
  enc "assets/gameplay/$id.mp4" "setpts=0.5*PTS,fps=10,scale=420:-2:flags=lanczos" "assets/gameplay/previews/$id.webp" &
done
wait
du -h assets/gameplay/previews/*.webp
