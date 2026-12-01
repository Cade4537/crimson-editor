// Real speech to text test. Runs when a whisper binary and model folder are provided (the
// GitHub build does this): CRIMSON_WHISPER=path/to/whisper-cli CRIMSON_WHISPER_UD=folder that
// holds models/ggml-base.en.bin. Speech is made with espeak-ng.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const ud = process.env.CRIMSON_WHISPER_UD;

describe.runIf(!!ud && !!process.env.CRIMSON_WHISPER)('whisper transcription', () => {
  it('turns speech into timed words', async () => {
    process.env.CRIMSON_FFMPEG = process.env.CRIMSON_FFMPEG || 'ffmpeg';
    const { transcribe } = require('../electron/whisper.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-speech-'));
    const wav = path.join(dir, 'speech.wav');
    execFileSync('espeak-ng', ['-s', '140', '-w', wav, 'Hello world. This is a test of the subtitle feature in the video editor.']);
    const mp4 = path.join(dir, 'speech.mp4');
    // put a second of silence in front, as a video file, like real footage
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=8', '-i', wav, '-filter_complex', '[1:a]adelay=1000:all=1[a]', '-map', '0:v', '-map', '[a]', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', mp4]);
    const seen: number[] = [];
    const tr = await transcribe({ mediaPath: mp4, model: 'base.en', userData: ud, onProgress: (f: number) => seen.push(f) });
    const text = tr.words.map((w: { w: string }) => w.w).join(' ').toLowerCase();
    console.log('heard:', text);
    expect(text).toContain('hello');
    expect(text).toContain('subtitle');
    expect(tr.words[0].s).toBeGreaterThan(0.7); // after the second of silence
    for (let i = 1; i < tr.words.length; i++) expect(tr.words[i].s).toBeGreaterThanOrEqual(tr.words[i - 1].s);
    expect(seen[seen.length - 1]).toBe(1);
  }, 180000);
});
