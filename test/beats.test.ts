import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { detectBeats } = require('../electron/beats.js');
const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

function track(bpm: number, withBeat = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-beat-'));
  const out = path.join(dir, `t${bpm}.wav`);
  const period = 60 / bpm;
  const kick = withBeat ? `volume='if(lt(mod(t,${period}),0.06),1.6,0)':eval=frame` : 'volume=0';
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=330:d=24', '-f', 'lavfi', '-i', 'sine=f=55:d=24', '-filter_complex', `[1:a]${kick}[k];[0:a]volume=0.3[m];[m][k]amix=inputs=2:normalize=0`, out]);
  return out;
}

describe.runIf(hasFfmpeg)('beat detection', () => {
  process.env.CRIMSON_FFMPEG = process.env.CRIMSON_FFMPEG || 'ffmpeg';
  for (const bpm of [100, 120, 140]) {
    it(`finds the beat at ${bpm} BPM`, async () => {
      const r = await detectBeats({ path: track(bpm) });
      expect(Math.abs(r.bpm - bpm)).toBeLessThanOrEqual(3);
      const gaps = r.beats.slice(1).map((b: number, i: number) => b - r.beats[i]);
      const mean = gaps.reduce((a: number, b: number) => a + b, 0) / gaps.length;
      expect(mean).toBeCloseTo(60 / bpm, 1);
      // beats sit on the kicks (within ~30 ms)
      const off = r.beats.map((b: number) => Math.min(b % (60 / bpm), 60 / bpm - (b % (60 / bpm))));
      expect(off.filter((o: number) => o > 0.035).length).toBeLessThan(r.beats.length * 0.1);
    }, 30000);
  }
  it('says there is no beat in a steady tone', async () => {
    const r = await detectBeats({ path: track(120, false) });
    expect(r.beats).toHaveLength(0);
  }, 30000);
});
