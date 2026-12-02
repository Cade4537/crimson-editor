// AI enhance in the real app: upscale a soft 180p clip to 720p and check it fills the frame the same way.
// Run with: npm run build:renderer && xvfb-run -a node test/e2e-enhance.mjs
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
await page.evaluate((s) => window.__crimson.actions.importPaths([`${s}/soft.mp4`]), samples);
await page.waitForFunction(() => window.__crimson.getState().project.media[0]?.thumb, null, { timeout: 30000 });
await page.evaluate(() => {
  const s = window.__crimson.getState();
  s.setPlayhead(0);
  window.__crimson.actions.insertMediaAtPlayhead(s.project.media[0].id);
});
const sample = () =>
  page.evaluate(() => {
    const cv = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const g = cv.getContext('2d');
    return [[0.1, 0.3], [0.5, 0.2], [0.9, 0.6], [0.3, 0.85]].map(([fx, fy]) => [...g.getImageData(Math.round(fx * cv.width), Math.round(fy * cv.height), 1, 1).data].slice(0, 3));
  });
await page.evaluate(() => window.__crimson.getState().setPlayhead(0.5));
await page.waitForTimeout(800);
const before = await sample();
const t = Date.now();
await page.getByRole('button', { name: '720p' }).click();
await page.waitForFunction(() => window.__crimson.getState().project.clips.some((c) => c.enhancedFrom), null, { timeout: 240000 });
const m = await page.evaluate(() => {
  const s = window.__crimson.getState();
  const c = s.project.clips.find((x) => x.enhancedFrom);
  const med = s.project.media.find((x) => x.id === c.mediaId);
  return { name: med.name, w: med.width, h: med.height, len: c.out - c.in };
});
console.log('  enhanced', m, `${((Date.now() - t) / 1000).toFixed(0)}s`);
await page.evaluate(() => window.__crimson.getState().setPlayhead(0.25));
await page.evaluate(() => window.__crimson.getState().setPlayhead(0.5));
await page.waitForTimeout(1200);
const after = await sample();
await page.screenshot({ path: path.join(process.env.CRIMSON_SHOTS || os.tmpdir(), 'enhance.png') });
const diff = Math.max(...before.map((p, i) => Math.max(...p.map((v, c) => Math.abs(v - after[i][c])))));
console.log('  same picture before and after (largest color change at 4 spots):', diff);
await page.evaluate(() => window.crimson.setDirty(false));
await app.close();
if (errors.length) console.log(errors.join('\n'));
const ok = m.h === 720 && m.w === 1280 && Math.abs(m.len - 1) < 0.05 && diff < 60 && !errors.length;
console.log(ok ? 'ENHANCE OK' : 'ENHANCE FAILED');
process.exit(ok ? 0 : 1);
