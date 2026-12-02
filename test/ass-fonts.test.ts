// Exported text must be the same size as the preview. Renders each bundled font through
// FFmpeg's subtitles filter (libass) and checks the capital letter height.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { buildTextAss } = require('../electron/ass.js');
const { calibrateFonts } = require('../electron/fontcal.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const ffmpeg = fs.existsSync(path.join(here, '../node_modules/ffmpeg-static/ffmpeg')) ? path.join(here, '../node_modules/ffmpeg-static/ffmpeg') : 'ffmpeg';
const hasLibass = (() => {
  try {
    return execFileSync(ffmpeg, ['-hide_banner', '-filters']).toString().includes(' subtitles ');
  } catch {
    return false;
  }
})();

// capital height as a fraction of the em, from each font's OS/2 table
const CAP = { Montserrat: 0.7, 'Bebas Neue': 0.7, Inter: 0.728 };

describe.runIf(hasLibass)('exported font sizes', () => {
  it('FFmpeg finds every bundled font', async () => {
    const cal = await calibrateFonts();
    console.log('font factors', JSON.stringify(cal.factors), JSON.stringify(cal.details));
    expect(cal.missing).toEqual([]);
  }, 30000);
  for (const [font, cap] of Object.entries(CAP)) {
    it(`${font} matches the preview size`, async () => {
      const { factors } = await calibrateFonts();
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-font-'));
      fs.mkdirSync(path.join(dir, 'fonts'));
      for (const f of fs.readdirSync(path.join(here, '../assets/fonts'))) if (f.endsWith('.ttf')) fs.copyFileSync(path.join(here, '../assets/fonts', f), path.join(dir, 'fonts', f));
      const clip = { start: 0, in: 0, out: 2, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, text: { text: 'HHHH', font, size: 0.2, color: '#ffffff', outline: '#000000', outlineWidth: 0, box: false, boxColor: '#000000', align: 'center', animIn: 'none', animOut: 'none' } };
      fs.writeFileSync(path.join(dir, 't.ass'), buildTextAss(clip, 1000, 1000, [0, 2], factors));
      const raw = execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=1000x1000:d=1', '-vf', 'subtitles=filename=t.ass:fontsdir=fonts,format=gray', '-frames:v', '1', '-f', 'rawvideo', '-'], { cwd: dir });
      let top = -1;
      let bottom = -1;
      for (let y = 0; y < 1000; y++) {
        for (let x = 0; x < 1000; x++) {
          if (raw[y * 1000 + x] > 128) {
            if (top < 0) top = y;
            bottom = y;
            break;
          }
        }
      }
      const capPx = bottom - top + 1;
      // the preview draws the em at size * height = 200 px
      expect(capPx).toBeGreaterThan(200 * cap * 0.95);
      expect(capPx).toBeLessThan(200 * cap * 1.05);
    }, 30000);
  }
});
