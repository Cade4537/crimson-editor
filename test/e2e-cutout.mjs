// Green screen keying in the real app: key a red square off green, lay it over a test pattern,
// check the preview and the export both show the pattern through the keyed area.
// Run with: npm run build:renderer && xvfb-run -a node test/e2e-cutout.mjs
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const samples = execFileSync('bash', [path.join(here, 'make-samples.sh')]).toString().trim();
const app = await electron.launch({
  executablePath: path.join(root, 'node_modules/electron/dist/electron'),
  args: [root, '--no-sandbox', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-ud-'))}`],
  env: { ...process.env, CRIMSON_TEST: '1' },
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.setViewportSize({ width: 1600, height: 940 });
await page.waitForFunction(() => window.__crimson);
await page.evaluate((s) => window.__crimson.actions.importPaths([`${s}/moving.mp4`, `${s}/greenscreen.mp4`]), samples);
await page.waitForFunction(() => window.__crimson.getState().project.media.length === 2 && window.__crimson.getState().project.media.every((m) => m.thumb), null, { timeout: 30000 });
// pattern on V1, green screen on V2 above it
await page.evaluate(() => {
  const s = window.__crimson.getState();
  const [bg, gs] = s.project.media;
  s.setPlayhead(0);
  window.__crimson.actions.insertMediaAtPlayhead(bg.id);
  window.__crimson.actions.insertMediaAtPlayhead(gs.id);
  const v2 = s.project.tracks[0].id;
  window.__crimson.getState().edit((p) => {
    for (const c of p.clips.filter((c) => c.mediaId === gs.id && p.tracks.find((t) => t.id === c.trackId).kind === 'video')) c.trackId = v2;
    // inserting pushed the pattern later: put it back at the start, under the green screen
    for (const c of p.clips.filter((c) => c.mediaId === bg.id)) Object.assign(c, { start: 0, in: 0, out: 4 });
  });
  const top = window.__crimson.getState().project.clips.find((c) => c.trackId === v2);
  window.__crimson.getState().set('selection', [top.id]);
});
await page.getByRole('button', { name: 'Screen key' }).click();
await page.waitForFunction(() => window.__crimson.getState().project.clips.some((c) => c.cutoutFrom), null, { timeout: 60000 });
const badge = await page.evaluate(() => window.__crimson.getState().project.media.find((m) => m.alpha)?.name);
console.log('  keyed media:', badge);

// preview: at t=1 the square is at x 400..640, y 240..480
await page.evaluate(() => window.__crimson.getState().setPlayhead(1));
await page.waitForTimeout(1200);
const shots = process.env.CRIMSON_SHOTS || os.tmpdir();
await page.screenshot({ path: path.join(shots, 'cutout.png') });
const prev = await page.evaluate(() => {
  const cv = document.querySelector('canvas.preview-canvas') || [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const g = cv.getContext('2d');
  const at = (fx, fy) => [...g.getImageData(Math.round(fx * cv.width), Math.round(fy * cv.height), 1, 1).data];
  return { square: at(520 / 1280, 360 / 720), outside: at(1000 / 1280, 600 / 720) };
});
console.log('  preview square', prev.square, 'outside', prev.outside);

// export
const out = path.join(os.tmpdir(), `crimson-cutout-${Date.now()}.mp4`);
await page.evaluate(async (outFile) => {
  const p = window.__crimson.getState().project;
  const prep = window.__crimson.prepareExport(p);
  return window.crimson.startExport({ project: prep.project, masks: prep.masks, outFile, range: [0, 3], audioOnly: false, opts: { codec: 'h264', encoder: 'cpu', quality: 'small' } });
}, out);
const px = (x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', out, '-frames:v', '1', '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'])];
const exp = { square: px(520, 360), outside: px(1000, 600) };
console.log('  export square', exp.square, 'outside', exp.outside);
await page.evaluate(() => window.crimson.setDirty(false));
await app.close();
if (errors.length) console.log(errors.join('\n'));
const greenish = ([r, g, b]) => g > 120 && r < 80 && b < 110;
const black = ([r, g, b]) => r + g + b < 40;
const red = ([r, g, b]) => r > 180 && g < 70 && b < 70;
const ok = red(prev.square) && red(exp.square) && !greenish(prev.outside) && !greenish(exp.outside) && !black(prev.outside) && !black(exp.outside) && !errors.length;
console.log(ok ? 'CUTOUT OK' : 'CUTOUT FAILED');
process.exit(ok ? 0 : 1);
