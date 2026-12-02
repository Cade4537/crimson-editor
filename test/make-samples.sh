#!/usr/bin/env bash
# Creates small sample media for the export tests (needs ffmpeg on PATH).
set -e
OUT="${CRIMSON_SAMPLES:-/tmp/crimson-samples}"
mkdir -p "$OUT"
cd "$OUT"
[ -f clipA.mp4 ] || ffmpeg -v error -y -f lavfi -i "testsrc2=s=1280x720:r=30:d=12" -f lavfi -i "sine=f=440:d=12" \
  -af "volume='if(between(t,3,5)+between(t,8,9.5),0,1)':eval=frame" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest clipA.mp4
# music: a 220 Hz tone with a kick drum at 120 BPM
[ -f music.mp3 ] || ffmpeg -v error -y -f lavfi -i "sine=f=220:d=20" -f lavfi -i "sine=f=55:d=20" \
  -filter_complex "[1:a]volume='if(lt(mod(t,0.5),0.07),1.6,0)':eval=frame[k];[0:a]volume=0.4[m];[m][k]amix=inputs=2:normalize=0" music.mp3
[ -f pic.png ] || ffmpeg -v error -y -f lavfi -i "testsrc=s=800x600:d=1" -frames:v 1 pic.png
# A long recording with sparse keyframes (like OBS) and a quiet gap every 6 seconds.
[ -f long.mp4 ] || ffmpeg -v error -y -f lavfi -i "testsrc2=s=1280x720:r=60:d=150" -f lavfi -i "sine=f=330:d=150" \
  -af "volume='if(lt(mod(t,6),1.2),0,1)':eval=frame" -c:v libx264 -preset ultrafast -g 600 -pix_fmt yuv420p -c:a aac -shortest long.mp4
echo "$OUT" > /dev/null
echo "$OUT"
