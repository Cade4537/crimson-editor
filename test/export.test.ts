import { describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const { planChunks, clipWindow } = require('../electron/exportGraph.js');
const { runExport } = require('../electron/export.js');
const fixture = require('./fixture.cjs');

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('export planning', () => {
  it('splits into chunks on frame boundaries within the input limit', () => {
    const chunks = planChunks(fixture, 0, 12, 2);
    expect(chunks[0].start).toBe(0);
    expect(chunks[chunks.length - 1].end).toBe(12);
    for (let i = 1; i < chunks.length; i++) expect(chunks[i].start).toBe(chunks[i - 1].end);
  });

  it('reads extra footage so a fade continues across a chunk edge', () => {
    const clip = { start: 0, in: 0, out: 6, fadeIn: 2, fadeOut: 0 };
    const w = clipWindow(clip, { start: 1, end: 4 });
    expect(w.lead).toBe(1);
    expect(w.seek).toBe(0);
    expect(w.fadeIn).toEqual({ st: 0, d: 2 });
  });
});

describe.runIf(hasFfmpeg)('export with ffmpeg', () => {
  it('renders a range with exact duration', async () => {
    process.env.CRIMSON_FFMPEG = 'ffmpeg';
    execFileSync('bash', [path.join(here, 'make-samples.sh')]);
    const out = path.join(os.tmpdir(), `crimson-test-${Date.now()}.mp4`);
    await runExport({ project: fixture, outFile: out, range: [2, 10], opts: { encoder: 'cpu', quality: 'small', speed: 'ultrafast' } }, () => {});
    const info = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString();
    expect(Number(info)).toBeCloseTo(8, 1);
    fs.unlinkSync(out);
  }, 120000);
});
