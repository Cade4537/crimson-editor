// Motion tracking in the real app: pin a blur box to a moving square and check the keyframes.
// Run with: npm run build:renderer && xvfb-run -a node test/e2e-track.mjs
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
await page.evaluate((s) => window.__crimson.actions.importPaths([`${s}/moving.mp4`]), samples);
await page.waitForFunction(() => window.__crimson.getState().project.media[0]?.thumb, null, { timeout: 30000 });
await page.evaluate(() => window.__crimson.actions.insertMediaAtPlayhead(window.__crimson.getState().project.media[0].id));
// blur box over the square at t = 0 (square center 260,210 in a 1280x720 frame)
await page.evaluate(() => window.__crimson.getState().setPlayhead(0));
await page.keyboard.press('b');
await page.evaluate(() => {
  const s = window.__crimson.getState();
  const id = s.selection[0];
  s.edit((p) => {
    const c = p.clips.find((x) => x.id === id);
    c.x = 260 / 1280 - 0.5;
    c.y = 210 / 720 - 0.5;
    c.effect.w = 120 / 1280;
    c.effect.h = 120 / 720;
    c.out = 2.3;
  });
});
await page.getByRole('button', { name: /Track motion/ }).click();
await page.waitForFunction(() => (window.__crimson.getState().project.clips.find((c) => c.effect)?.keyframes?.x?.length ?? 0) > 5, null, { timeout: 30000 });
const res = await page.evaluate(() => {
  const c = window.__crimson.getState().project.clips.find((x) => x.effect);
  return c.keyframes.x.map((k, i) => ({ t: k.t - c.in + c.start, x: (k.v + 0.5) * 1280, y: (c.keyframes.y[i].v + 0.5) * 720 }));
});
let worst = 0;
for (const k of res) {
  const ex = 260 + (700 * k.t) / 4;
  const ey = 210 + 300 * Math.sin(k.t * 1.5);
  worst = Math.max(worst, Math.hypot(k.x - ex, k.y - ey));
}
console.log(`keyframes ${res.length}, worst distance from the square ${worst.toFixed(1)} px`);
await page.evaluate(() => window.__crimson.getState().setPlayhead(1.5));
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(process.env.CRIMSON_SHOTS || os.tmpdir(), 'track.png') });
await page.evaluate(() => window.crimson.setDirty(false));
await app.close();
if (errors.length) console.log(errors.join('\n'));
if (worst > 8 || errors.length) {
  console.log('TRACK TEST FAILED');
  process.exitCode = 1;
} else console.log('TRACK OK');
