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
# a yellow square moving over a test pattern, for motion tracking
[ -f moving.mp4 ] || ffmpeg -v error -y -f lavfi -i "testsrc2=s=1280x720:r=30:d=4" -f lavfi -i "color=c=yellow:s=120x120:d=4" \
  -filter_complex "[1:v]drawbox=x=30:y=30:w=60:h=60:color=black:t=fill[sq];[0:v][sq]overlay=x='200+700*t/4':y='150+300*sin(t*1.5)'" -c:v libx264 -pix_fmt yuv420p moving.mp4
# a red square moving over a green screen, for keying
[ -f greenscreen.mp4 ] || ffmpeg -v error -y -f lavfi -i "color=c=0x00b140:s=1280x720:r=30:d=3" -f lavfi -i "color=c=red:s=240x240:d=3" \
  -filter_complex "[0][1]overlay=x='200+200*t':y=240" -c:v libx264 -pix_fmt yuv420p greenscreen.mp4
# a soft, low resolution clip, for AI enhance
[ -f soft.mp4 ] || ffmpeg -v error -y -f lavfi -i "testsrc2=s=1280x720:r=30:d=1" -vf "scale=320:180,gblur=sigma=0.6" -c:v libx264 -crf 30 -pix_fmt yuv420p soft.mp4
# smooth natural looking colors (skin tones to sky), for LUTs
[ -f grad.mp4 ] || ffmpeg -v error -y -f lavfi -i "gradients=s=1280x720:r=30:d=2:c0=0xe8b090:c1=0x4a78b8:c2=0x2f5a2a:c3=0xf2e6c8:nb_colors=4:speed=0.00001:seed=7" -c:v libx264 -crf 12 -pix_fmt yuv420p grad.mp4
echo "$OUT"
