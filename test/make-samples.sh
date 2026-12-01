#!/usr/bin/env bash
# Creates small sample media for the export tests (needs ffmpeg on PATH).
set -e
OUT="${CRIMSON_SAMPLES:-/tmp/crimson-samples}"
mkdir -p "$OUT"
cd "$OUT"
[ -f clipA.mp4 ] || ffmpeg -v error -y -f lavfi -i "testsrc2=s=1280x720:r=30:d=12" -f lavfi -i "sine=f=440:d=12" \
  -af "volume='if(between(t,3,5)+between(t,8,9.5),0,1)':eval=frame" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest clipA.mp4
[ -f music.mp3 ] || ffmpeg -v error -y -f lavfi -i "sine=f=220:d=20" music.mp3
[ -f pic.png ] || ffmpeg -v error -y -f lavfi -i "testsrc=s=800x600:d=1" -frames:v 1 pic.png
echo "$OUT"
