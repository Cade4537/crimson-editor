// Sample project used by the export tests. Media files are made by test/make-samples.sh.
const path = require('path');
const S = (f) => path.join(process.env.CRIMSON_SAMPLES || '/tmp/crimson-samples', f);
const base = { volume: 1, frame: 'fit', scale: 1, x: 0, y: 0, rotation: 0, mirror: false, opacity: 1, fadeIn: 0, fadeOut: 0, blurAmount: 30 };

module.exports = {
  version: 1,
  name: 'Test',
  fps: 30,
  width: 1080,
  height: 1920,
  markers: [],
  media: [
    { id: 'a', path: S('clipA.mp4'), kind: 'video', duration: 12, width: 1280, height: 720, fps: 30, hasVideo: true, hasAudio: true },
    { id: 'p', path: S('pic.png'), kind: 'image', duration: 0, width: 800, height: 600, fps: 25, hasVideo: true, hasAudio: false },
    { id: 'm', path: S('music.mp3'), kind: 'audio', duration: 20, width: 0, height: 0, fps: 0, hasAudio: true, hasVideo: false },
  ],
  tracks: [
    { id: 'v2', kind: 'video', name: 'V2' },
    { id: 'v1', kind: 'video', name: 'V1' },
    { id: 'a1', kind: 'audio', name: 'A1' },
    { id: 'a2', kind: 'audio', name: 'A2' },
  ],
  clips: [
    { ...base, id: 'c1', mediaId: 'a', trackId: 'v1', start: 0, in: 0, out: 6, frame: 'blur', fadeIn: 1, fadeOut: 1, linkId: 'L1' },
    { ...base, id: 'c1a', mediaId: 'a', trackId: 'a1', start: 0, in: 0, out: 6, fadeIn: 1, linkId: 'L1' },
    { ...base, id: 'c2', mediaId: 'a', trackId: 'v1', start: 6, in: 6, out: 12, frame: 'fill', mirror: true },
    { ...base, id: 'c3', mediaId: 'p', trackId: 'v2', start: 2, in: 0, out: 3, scale: 0.4, y: -0.3, rotation: 10, opacity: 0.8, fadeIn: 0.5 },
    { ...base, id: 'c4', mediaId: 'm', trackId: 'a2', start: 1, in: 0, out: 8, volume: 0.3, fadeOut: 2 },
  ],
};
