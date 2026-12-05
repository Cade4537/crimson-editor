// Stickers and loop animations in the real app: add the heart from the Stickers tab, make it bounce,
// add text that wiggles, and check preview and export put the heart in the same place over time.
// Run with: npm run build:renderer && xvfb-run -a node test/e2e-stickers.mjs
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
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
await page.evaluate(() => window.__crimson.getState().edit((p) => Object.assign(p, { width: 1280, height: 720, fps: 30 })));
await page.getByRole('button', { name: 'Stickers', exact: true }).click();
await page.locator('button.sticker[title^="Heart"]').click();
await page.waitForFunction(() => window.__crimson.getState().project.clips.length === 1);
await page.getByRole('button', { name: 'Bounce' }).click();
const loop = await page.evaluate(() => window.__crimson.getState().project.clips[0].loop);
console.log('  heart loop:', JSON.stringify(loop));
// wiggling text, well away from the heart
await page.evaluate(() => {
  window.__crimson.actions.addTextAtPlayhead();
  window.__crimson.getState().edit((p) => {
    const t = p.clips.find((c) => c.text);
    Object.assign(t, { y: 0.35, loop: { kind: 'wiggle', speed: 1, amount: 1 } });
    t.text.color = '#ffffff';
  });
});
const shots = process.env.CRIMSON_SHOTS || os.tmpdir();
const red = 'r > 150 && g < 80 && b < 90';
const centerPreview = async (t) => {
  await page.evaluate((tt) => window.__crimson.getState().setPlayhead(tt), t);
  await page.waitForTimeout(500);
  return page.evaluate((cond) => {
    const cv = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < cv.height; y += 2) for (let x = 0; x < cv.width; x += 2) {
      const i = (y * cv.width + x) * 4; const r = d[i], g = d[i + 1], b = d[i + 2];
      if (eval(cond)) { sx += x; sy += y; n++; }
    }
    return [(sx / n) * (1280 / cv.width), (sy / n) * (720 / cv.height)];
  }, red);
};
const p0 = await centerPreview(0);
const p5 = await centerPreview(0.5);
await page.screenshot({ path: path.join(shots, 'stickers.png') });
const out = path.join(os.tmpdir(), `crimson-stickers-${Date.now()}.mp4`);
await page.evaluate(async (outFile) => {
  const prep = window.__crimson.prepareExport(window.__crimson.getState().project);
  return window.crimson.startExport({ project: prep.project, masks: prep.masks, outFile, range: [0, 1], audioOnly: false, opts: { codec: 'h264', encoder: 'cpu', quality: 'high' } });
}, out);
const centerExport = (t) => {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', out, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 64 << 20 });
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < 720; y += 2) for (let x = 0; x < 1280; x += 2) {
    const i = (y * 1280 + x) * 3; const r = buf[i], g = buf[i + 1], b = buf[i + 2];
    if (r > 150 && g < 80 && b < 90) { sx += x; sy += y; n++; }
  }
  return [sx / n, sy / n];
};
const e0 = centerExport(0);
const e5 = centerExport(0.5);
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '0.5', '-i', out, '-frames:v', '1', path.join(shots, 'stickers-export.png')]);
const f = (p) => p.map((v) => v.toFixed(1)).join(', ');
console.log(`  preview heart at t=0 (${f(p0)}) t=0.5 (${f(p5)})`);
console.log(`  export  heart at t=0 (${f(e0)}) t=0.5 (${f(e5)})`);
await page.evaluate(() => window.crimson.setDirty(false));
await app.close();
if (errors.length) console.log(errors.join('\n'));
const close = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 4;
const bounced = (a, b) => b[1] - a[1] < -15 && b[1] - a[1] > -27; // 3% of 720 = 21.6 px up
const ok = close(p0, e0) && close(p5, e5) && bounced(p0, p5) && bounced(e0, e5) && !errors.length;
console.log(ok ? 'STICKERS OK' : 'STICKERS FAILED');
process.exit(ok ? 0 : 1);
