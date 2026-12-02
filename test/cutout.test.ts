import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { keyColor } = require('../electron/cutout.js');
const { ffmpegPath } = require('../electron/ffmpeg.js');

describe('green screen keying', () => {
  it('makes the screen clear and keeps the subject', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-key-'));
    const src = path.join(dir, 'green.mp4');
    const out = path.join(dir, 'keyed.webm');
    execFileSync(ffmpegPath(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x00b140:s=320x180:d=1:r=30', '-f', 'lavfi', '-i', 'color=c=red:s=80x80:d=1:r=30',
      '-filter_complex', '[0][1]overlay=x=120:y=50', '-pix_fmt', 'yuv420p', src]);
    await keyColor({ path: src, start: 0, duration: 1, fps: 30, color: '#00b140', similarity: 0.12, blend: 0.08, out }, () => {});
    const px = (x: number, y: number) =>
      [...execFileSync(ffmpegPath(), ['-v', 'error', '-c:v', 'libvpx-vp9', '-ss', '0.5', '-i', out, '-frames:v', '1', '-vf', `crop=1:1:${x}:${y},format=rgba`, '-f', 'rawvideo', '-'])];
    expect(px(160, 90)[3]).toBe(255);
    expect(px(160, 90)[0]).toBeGreaterThan(200);
    expect(px(10, 10)[3]).toBe(0);
  });
});
