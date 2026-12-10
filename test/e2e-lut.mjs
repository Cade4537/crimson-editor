// LUTs in the real app: pick a built-in LUT, set its strength, and check the preview and the export
// show the same colors (and that the LUT really changed them).
// Run with: npm run build:renderer && xvfb-run -a node test/e2e-lut.mjs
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
  // CRIMSON_GL=1 runs a software graphics card so the WebGL path is tested too
  args: [root, '--no-sandbox', ...(process.env.CRIMSON_GL ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] : []), `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-ud-'))}`],
  env: { ...process.env, CRIMSON_TEST: '1' },
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.setViewportSize({ width: 1600, height: 940 });
await page.waitForFunction(() => window.__crimson);
await page.evaluate((s) => window.__crimson.actions.importPaths([`${s}/grad.mp4`]), samples);
await page.waitForFunction(() => window.__crimson.getState().project.media[0]?.thumb, null, { timeout: 30000 });
await page.evaluate(() => {
  const s = window.__crimson.getState();
  s.setPlayhead(0);
  window.__crimson.actions.insertMediaAtPlayhead(s.project.media[0].id);
  const p = window.__crimson.getState().project;
  const v = p.clips.find((c) => p.tracks.find((t) => t.id === c.trackId).kind === 'video');
  window.__crimson.getState().set('selection', [v.id]);
  window.__crimson.getState().setPlayhead(1);
});
const spots = [[0.1, 0.15], [0.5, 0.15], [0.9, 0.15], [0.1, 0.5], [0.5, 0.5], [0.9, 0.5], [0.1, 0.85], [0.5, 0.85], [0.9, 0.85]];
const preview = () =>
  page.evaluate((pts) => {
    const cv = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const g = cv.getContext('2d');
    return pts.map(([fx, fy]) => [...g.getImageData(Math.round(fx * cv.width), Math.round(fy * cv.height), 1, 1).data].slice(0, 3));
  }, spots);
await page.waitForTimeout(800);
const plain = await preview();
// the Color tab, then a built-in LUT at 70%
await page.getByRole('button', { name: 'Color', exact: true }).click().catch(() => {});
await page.getByRole('button', { name: 'Teal and Orange' }).click();
await page.waitForFunction(() => window.__crimson.getState().project.clips.some((c) => c.look?.lut));
await page.evaluate(() => window.__crimson.getState().edit((p) => { for (const c of p.clips) if (c.look?.lut) c.look.lut.intensity = 0.7; }));
await page.waitForTimeout(1000);
const graded = await preview();
console.log('  WebGL2:', await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')));
await page.screenshot({ path: path.join(process.env.CRIMSON_SHOTS || os.tmpdir(), 'lut.png') });
const out = path.join(os.tmpdir(), `crimson-lut-${Date.now()}.mp4`);
await page.evaluate(async (outFile) => {
  const prep = window.__crimson.prepareExport(window.__crimson.getState().project);
  return window.crimson.startExport({ project: prep.project, masks: prep.masks, outFile, range: [0, 2], audioOnly: false, opts: { codec: 'h264', encoder: 'cpu', quality: 'high' } });
}, out);
const exported = spots.map(([fx, fy]) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', out, '-frames:v', '1', '-vf', `crop=1:1:${Math.round(fx * 1280)}:${Math.round(fy * 720)},format=rgb24`, '-f', 'rawvideo', '-'])]);
const diff = (a, b) => Math.max(...a.map((p, i) => Math.max(...p.map((v, c) => Math.abs(v - b[i][c])))));
console.log('  plain    ', JSON.stringify(plain));
console.log('  preview  ', JSON.stringify(graded));
console.log('  export   ', JSON.stringify(exported));
const changed = diff(plain, graded);
const match = diff(graded, exported);
console.log(`  LUT changed colors by up to ${changed}; preview vs export differ by up to ${match}`);
await page.evaluate(() => window.crimson.setDirty(false));
await app.close();
if (errors.length) console.log(errors.join('\n'));
const ok = changed >= 10 && match <= 10 && !errors.length;
console.log(ok ? 'LUT OK' : 'LUT FAILED');
process.exit(ok ? 0 : 1);
