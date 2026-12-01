// Preview performance test: seeking in a long recording (with and without the fast seek copy)
// and black frames while playing across many short dead space pieces.
// Run with: npm run build:renderer && xvfb-run -a node test/e2e-preview.mjs
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const samples = execFileSync('bash', [path.join(here, 'make-samples.sh')]).toString().trim();
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-ud-'));

const app = await electron.launch({
  executablePath: path.join(root, 'node_modules/electron/dist/electron'),
  args: [root, '--no-sandbox', `--user-data-dir=${userData}`],
  env: { ...process.env, CRIMSON_TEST: '1' },
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.setViewportSize({ width: 1600, height: 940 });
await page.waitForFunction(() => window.__crimson);

console.log('importing');
await page.evaluate((s) => window.__crimson.actions.importPaths([`${s}/long.mp4`]), samples);
await page.waitForFunction(() => window.__crimson.getState().project.media[0]?.peaks, null, { timeout: 60000 });
console.log('analyzed');
await page.evaluate(() => window.__crimson.actions.insertMediaAtPlayhead(window.__crimson.getState().project.media[0].id));

// Seek to random spots and time how long until the frame is on screen.
async function seekTimes(label) {
  const times = await page.evaluate(async () => {
    const { getState } = window.__crimson;
    const out = [];
    const spots = [97.3, 12.1, 143.8, 61.5, 5.2, 120.9, 33.3, 88.8];
    for (const t of spots) {
      const start = performance.now();
      getState().setPlayhead(t);
      await new Promise((r) => {
        const check = () => {
          const v = [...window.__crimson.engine.videos.values()].map((x) => x.el);
          const near = v.some((el) => Math.abs(el.currentTime - t) < 0.05 && !el.seeking && el.readyState >= 2);
          if (near) r();
          else requestAnimationFrame(check);
        };
        setTimeout(check, 16);
        setTimeout(r, 8000); // give up after 8s so a stuck seek shows up as 8000
      });
      out.push(Math.round(performance.now() - start));
    }
    return out;
  });
  const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
  console.log(`${label}: seeks ${times.join(', ')} ms (avg ${avg} ms, max ${Math.max(...times)} ms)`);
  return Math.max(...times);
}

await page.evaluate(() => window.__crimson.getState().set('useProxies', false));
await page.waitForTimeout(500);
await seekTimes('original file');

const t0 = Date.now();
await page.waitForFunction(() => window.__crimson.getState().project.media[0]?.proxy, null, { timeout: 300000 });
console.log(`fast seek copy made in ${((Date.now() - t0) / 1000).toFixed(1)}s after waveform`);
await page.evaluate(() => window.__crimson.getState().set('useProxies', true));
await page.waitForTimeout(800);
const maxProxy = await seekTimes('fast seek copy');

// Dead space removal: quiet 1.2s every 6s gives about 25 short pieces.
const trackIds = await page.evaluate(async () => {
  const { getState, actions } = window.__crimson;
  const p = getState().project;
  const audio = p.tracks.find((t) => t.kind === 'audio' && p.clips.some((c) => c.trackId === t.id));
  const cut = p.tracks.map((t) => t.id);
  const ranges = await actions.findDeadSpace({ noiseDb: -35, minSilence: 0.5, padding: 0.1, trackId: audio.id, cutTracks: cut });
  actions.removeDeadSpace(ranges, cut);
  return getState().project.clips.length;
});
console.log(`clips after dead space removal: ${trackIds}`);

// Play 12 seconds across several cuts, sampling the canvas every frame.
async function playAcrossCuts(label, proxies) {
  const r = await page.evaluate(async (proxies) => {
    const { getState, engine } = window.__crimson;
    getState().set('useProxies', proxies);
    getState().setPlayhead(0);
    await new Promise((r) => setTimeout(r, 1500));
    const c = document.querySelector('.preview-frame canvas');
    const g = c.getContext('2d', { willReadFrequently: true });
    let frames = 0;
    let black = 0;
    engine.heldFrames = 0;
    engine.play();
    const end = performance.now() + 12000;
    await new Promise((r) => {
      const tick = () => {
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4000) sum += d[i] + d[i + 1] + d[i + 2];
        frames++;
        if (sum < 50) black++;
        if (performance.now() < end) requestAnimationFrame(tick);
        else r();
      };
      requestAnimationFrame(tick);
    });
    engine.pause();
    return { frames, black, held: engine.heldFrames, playhead: getState().playhead };
  }, proxies);
  console.log(`${label}: ${r.frames} frames, ${r.black} black, ${r.held} held, reached ${r.playhead.toFixed(1)}s`);
  return r;
}
const result = await playAcrossCuts('playback with fast seek copy', true);
const resultOrig = await playAcrossCuts('playback from original file', false);
result.black += resultOrig.black;

await page.evaluate(() => window.crimson.setDirty(false));
await app.close();
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
if (result.black > 0 || maxProxy > 1000 || errors.length) {
  console.log('PREVIEW TEST FAILED');
  process.exitCode = 1;
} else console.log('PREVIEW OK');
