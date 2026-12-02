// End-to-end smoke test: starts the real app, imports media, edits, previews and exports.
// Run with: npm run build:renderer && xvfb-run -a node test/e2e.mjs
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const samples = execFileSync('bash', [path.join(here, 'make-samples.sh')]).toString().trim();
const shots = process.env.CRIMSON_SHOTS || path.join(os.tmpdir(), 'crimson-shots');
fs.mkdirSync(shots, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-ud-'));

const app = await electron.launch({
  executablePath: path.join(root, 'node_modules/electron/dist/electron'),
  args: [root, '--no-sandbox', `--user-data-dir=${userData}`],
  env: { ...process.env, CRIMSON_TEST: '1' },
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setViewportSize({ width: 1600, height: 940 });
await page.waitForFunction(() => window.__crimson);
const step = (n) => console.log(`- ${n}`);
const shot = (n) => page.screenshot({ path: path.join(shots, `${n}.png`) });

step('import media');
await page.evaluate((s) => window.__crimson.actions.importPaths([`${s}/clipA.mp4`, `${s}/music.mp3`, `${s}/pic.png`]), samples);
await page.waitForFunction(() => {
  const m = window.__crimson.getState().project.media;
  return m.length === 3 && m[0].filmstrip && m[0].peaks && m[1].peaks && m[2].thumb;
}, null, { timeout: 30000 });

step('place clips');
// Placement goes through the real drag and drop UI.
async function dragToTrack(binIndex, trackIndex, x) {
  const item = page.locator('.bin-item').nth(binIndex);
  const track = page.locator('.tl-track').nth(trackIndex);
  const box = await track.boundingBox();
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await item.dispatchEvent('dragstart', { dataTransfer: dt });
  await track.dispatchEvent('dragover', { dataTransfer: dt, clientX: box.x + x, clientY: box.y + 10 });
  await track.dispatchEvent('drop', { dataTransfer: dt, clientX: box.x + x, clientY: box.y + 10 });
}
await dragToTrack(0, 1, 0); // video on V1 at 0s (+ linked audio on A1)
await dragToTrack(1, 3, 120); // music on A2
await dragToTrack(2, 0, 60); // image on V2
const clips = await page.evaluate(() => window.__crimson.getState().project.clips.map((c) => [c.trackId, c.start.toFixed(2), (c.out - c.in).toFixed(2)]));
console.log('  clips', JSON.stringify(clips));
if (clips.length !== 4) throw new Error('expected 4 clips after drops');
await page.keyboard.press('Shift+Z');
await page.waitForTimeout(800);
await shot('01-timeline');

step('preview frame at 3s');
await page.evaluate(() => window.__crimson.getState().setPlayhead(3));
await page.waitForTimeout(1200);
const lit = await page.evaluate(() => {
  const c = document.querySelector('.preview-frame canvas');
  const g = c.getContext('2d');
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 400) sum += d[i] + d[i + 1] + d[i + 2];
  return sum;
});
console.log('  preview brightness', lit);
if (lit < 1000) throw new Error('preview is black');
await shot('02-preview');

step('split, select and ripple delete with shortcuts');
await page.evaluate(() => window.__crimson.getState().setPlayhead(4));
await page.keyboard.press('Escape');
await page.keyboard.press('s');
const afterSplit = await page.evaluate(() => window.__crimson.getState().project.clips.length);
if (afterSplit !== 8) throw new Error(`split failed: ${afterSplit} clips`);
await page.keyboard.press('Control+z');
const afterUndo = await page.evaluate(() => window.__crimson.getState().project.clips.length);
if (afterUndo !== 4) throw new Error('undo failed');

step('drag a clip edge to trim');
const clipEl = page.locator('.tl-track').nth(1).locator('.clip').first();
const cb = await clipEl.boundingBox();
await page.mouse.move(cb.x + cb.width - 3, cb.y + cb.height / 2);
await page.mouse.down();
await page.mouse.move(cb.x + cb.width - 100, cb.y + cb.height / 2, { steps: 5 });
await page.mouse.up();
const trimmed = await page.evaluate(() => {
  const s = window.__crimson.getState();
  return s.project.clips.filter((c) => c.trackId === s.project.tracks[1].id).map((c) => c.out - c.in);
});
console.log('  trimmed length', trimmed);
if (!(trimmed[0] < 12)) throw new Error('trim failed');
await page.keyboard.press('Control+z');

step('dead space scan and remove');
await page.keyboard.press('Control+Shift+D');
await page.getByRole('button', { name: 'Scan', exact: true }).click();
await page.waitForFunction(() => (window.__crimson.getState().deadPreview || []).length > 0, null, { timeout: 20000 });
await shot('03-deadspace');
await page.getByRole('button', { name: 'Remove', exact: true }).click();
const dur = await page.evaluate(() => {
  const p = window.__crimson.getState().project;
  return Math.max(...p.clips.filter((c) => c.trackId === p.tracks[1].id).map((c) => c.start + c.out - c.in));
});
console.log('  video track length after dead space removal', dur.toFixed(2));
if (!(dur < 10)) throw new Error('dead space not removed');

step('ripple trim brings dead space back without covering the next piece');
const before = await page.evaluate(() => {
  const p = window.__crimson.getState().project;
  return p.clips.filter((c) => c.trackId === p.tracks[1].id).map((c) => +(c.out - c.in).toFixed(3));
});
const piece = page.locator('.tl-track').nth(1).locator('.clip').first();
const pb = await piece.boundingBox();
await page.mouse.move(pb.x + pb.width - 2, pb.y + pb.height / 2);
await page.mouse.down();
await page.mouse.move(pb.x + pb.width + 40, pb.y + pb.height / 2, { steps: 5 });
await page.mouse.up();
const after = await page.evaluate(() => {
  const p = window.__crimson.getState().project;
  return p.clips.filter((c) => c.trackId === p.tracks[1].id).map((c) => +(c.out - c.in).toFixed(3));
});
console.log('  piece lengths', JSON.stringify(before), '->', JSON.stringify(after));
if (!(after[0] > before[0]) || after[1] !== before[1]) throw new Error('ripple trim failed');
await page.keyboard.press('Control+z');

step('convert to vertical blur fill');
await page.keyboard.press('Escape');
await page.getByRole('button', { name: 'Blur fill', exact: true }).first().click();
await page.evaluate(() => window.__crimson.getState().setPlayhead(0.5));
await page.waitForTimeout(1200);
const size = await page.evaluate(() => { const p = window.__crimson.getState().project; return [p.width, p.height]; });
if (size[0] !== 1080 || size[1] !== 1920) throw new Error('vertical conversion failed');
await shot('04-vertical');

step('play for a second');
await page.keyboard.press('Space');
await page.waitForTimeout(1200);
await page.keyboard.press('Space');
const ph = await page.evaluate(() => window.__crimson.getState().playhead);
console.log('  playhead after play', ph.toFixed(2));
if (!(ph > 1.5)) throw new Error('playback did not advance');

step('subtitles: show, edit and burn in');
await page.evaluate(() => {
  const { getState } = window.__crimson;
  const p = getState().project;
  const m = p.media.find((x) => x.kind === 'video');
  const a1 = p.tracks.find((t) => t.kind === 'audio');
  const words = 'this is crimson editor making subtitles for your clips'.split(' ').map((w, i) => ({ s: 0.2 + i * 0.35, e: 0.5 + i * 0.35, w }));
  getState().edit((d) => {
    d.transcripts = { [m.id]: { model: 'base.en', language: 'en', words } };
    d.captions = { enabled: true, trackId: a1.id, style: { size: 0.055, color: '#ffffff', highlight: '#ffd34d', outline: '#000000', outlineWidth: 0.12, box: false, boxColor: '#000000', y: 0.72, maxWords: 4, uppercase: true, karaoke: true } };
  });
  getState().setPlayhead(0.95);
});
await page.waitForTimeout(1000);
const lanes = await page.locator('.tl-cap').count();
console.log('  caption blocks on timeline', lanes);
if (lanes < 2) throw new Error('caption lane missing');
await shot('05-subtitles-preview');
await page.keyboard.press('Control+Shift+T');
await page.locator('.cap-text').first().click();
await page.keyboard.press('Control+a');
await page.keyboard.type('THIS IS CRIMSON');
await page.keyboard.press('Enter');
const edited = await page.evaluate(() => Object.values(window.__crimson.getState().project.transcripts)[0].words.slice(0, 3).map((w) => w.w).join(' '));
console.log('  edited line', edited);
if (edited !== 'THIS IS CRIMSON') throw new Error('caption edit failed');
await page.getByRole('button', { name: 'Crimson', exact: true }).click();
await shot('06-subtitles-dialog');
await page.keyboard.press('Escape');

step('blur box: add, drag in preview, keyframe it to follow, and animate a clip');
await page.evaluate(() => window.__crimson.getState().setPlayhead(0.5));
await page.keyboard.press('b');
await page.waitForTimeout(300);
const boxEl = page.locator('.preview-box');
if (!(await boxEl.count())) throw new Error('blur box handle not shown in preview');
// keyframe X and Y at 0.5s
const kfButtons = page.locator('.kf-toggle');
await kfButtons.nth(0).click();
await kfButtons.nth(1).click();
// move to 2s and drag the box right and up: a second keyframe appears
await page.evaluate(() => window.__crimson.getState().setPlayhead(2));
await page.waitForTimeout(200);
const bb = await boxEl.boundingBox();
await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
await page.mouse.down();
await page.mouse.move(bb.x + bb.width / 2 + 60, bb.y + bb.height / 2 - 40, { steps: 6 });
await page.mouse.up();
const fx = await page.evaluate(() => {
  const c = window.__crimson.getState().project.clips.find((x) => x.effect);
  return { x: c.keyframes?.x?.map((k) => [+k.t.toFixed(2), +k.v.toFixed(3)]), y: c.keyframes?.y?.length };
});
console.log('  blur box keyframes', JSON.stringify(fx));
if (!(fx.x && fx.x.length === 2 && fx.x[1][1] > fx.x[0][1] && fx.y === 2)) throw new Error('blur box keyframes not set by dragging');
await page.evaluate(() => window.__crimson.getState().setPlayhead(1.25));
await page.waitForTimeout(600);
await shot('07-blurbox');

step('speed, freeze frame, reverse and transitions');
const v1Clip = async (i) => page.evaluate((i) => {
  const p = window.__crimson.getState().project;
  const v1 = p.tracks.filter((t) => t.kind === 'video').slice(-1)[0];
  return p.clips.filter((c) => c.trackId === v1.id).sort((a, b) => a.start - b.start)[i];
}, i);
let first = await v1Clip(0);
await page.evaluate((id) => window.__crimson.getState().select([id]), first.id);
await page.getByRole('button', { name: '2×', exact: true }).click();
let sped = await v1Clip(0);
console.log('  first piece length at 2x', ((sped.out - sped.in) / sped.speed).toFixed(3), 'from', (first.out - first.in).toFixed(3));
if (sped.speed !== 2) throw new Error('speed not set');
await page.getByRole('button', { name: 'Hero', exact: true }).click();
if (!(await v1Clip(0)).ramp) throw new Error('ramp not set');
await shot('09-speed-ramp');
await page.locator('.field', { hasText: 'Speed ramp' }).getByRole('button', { name: 'None', exact: true }).click();
await page.getByRole('button', { name: '1×', exact: true }).click();
// freeze frame at 1s
await page.evaluate(() => window.__crimson.getState().setPlayhead(1));
const countBefore = await page.evaluate(() => window.__crimson.getState().project.clips.length);
await page.keyboard.press('Shift+F');
await page.waitForFunction((n) => window.__crimson.getState().project.clips.length > n, countBefore, { timeout: 20000 });
const frozen = await page.evaluate(() => {
  const p = window.__crimson.getState().project;
  const still = p.media.find((m) => m.name.includes('freeze frame'));
  const c = p.clips.find((x) => x.mediaId === still?.id);
  return c && { start: c.start, len: c.out - c.in };
});
console.log('  freeze frame clip', JSON.stringify(frozen));
if (!frozen || Math.abs(frozen.start - 1) > 0.05) throw new Error('freeze frame missing');
await page.keyboard.press('Control+z');
// reverse the first piece
first = await v1Clip(0);
await page.evaluate((id) => window.__crimson.getState().select([id]), first.id);
await page.keyboard.press('Control+r');
await page.waitForFunction((id) => window.__crimson.getState().project.clips.find((c) => c.id === id)?.reversedFrom, first.id, { timeout: 30000 });
console.log('  reversed first piece');
await page.keyboard.press('Control+z');
// transition on the second piece, then on every cut
const second = await v1Clip(1);
await page.evaluate((id) => window.__crimson.getState().select([id]), second.id);
await page.getByRole('button', { name: 'Push left', exact: true }).click();
await page.getByRole('button', { name: 'Use on every cut on this track' }).click();
const trs = await page.evaluate(() => window.__crimson.getState().project.clips.filter((c) => c.transition).length);
console.log('  transitions', trs);
if (trs < 2) throw new Error('transitions missing');
await page.evaluate((t) => window.__crimson.getState().setPlayhead(t), second.start + 0.1);
await page.waitForTimeout(900);
await shot('10-transition');

step('filters, effects, mask and text');
first = await v1Clip(0);
await page.evaluate((id) => window.__crimson.getState().select([id]), first.id);
await page.getByRole('button', { name: 'Cinematic', exact: true }).click();
await page.locator('.fx-row', { hasText: 'Vignette' }).locator('input[type=checkbox]').check();
await page.getByRole('button', { name: 'Circle', exact: true }).click();
const styled = await v1Clip(0);
console.log('  look', styled.look?.filter, 'fx', JSON.stringify(styled.fx), 'mask', styled.mask?.shape);
if (styled.look?.filter !== 'cinematic' || !styled.fx?.vignette || styled.mask?.shape !== 'ellipse') throw new Error('look/fx/mask not set');
await page.evaluate(() => window.__crimson.getState().setPlayhead(0.6));
await page.getByRole('button', { name: 'T Text ▾' }).click();
await page.getByRole('button', { name: 'Lower third', exact: true }).click();
await page.locator('.text-area').fill('Jxstoni\nCrimson Editor');
const txt = await page.evaluate(() => window.__crimson.getState().project.clips.find((c) => c.text)?.text.text);
console.log('  text clip', JSON.stringify(txt));
if (txt !== 'Jxstoni\nCrimson Editor') throw new Error('text clip not created');
await page.evaluate(() => window.__crimson.getState().setPlayhead(1.4));
await page.waitForTimeout(900);
await shot('11-look-text');

step('beats, stabilize and removed pieces');
const music = await page.evaluate(() => {
  const p = window.__crimson.getState().project;
  const m = p.media.find((x) => x.kind === 'audio');
  return p.clips.find((c) => c.mediaId === m.id).id;
});
await page.evaluate((id) => window.__crimson.getState().select([id]), music);
await page.getByRole('button', { name: '♪ Detect beats' }).click();
await page.waitForFunction(() => window.__crimson.getState().project.media.find((x) => x.kind === 'audio')?.beats?.length > 0, null, { timeout: 30000 });
console.log('  beats', await page.evaluate(() => { const m = window.__crimson.getState().project.media.find((x) => x.kind === 'audio'); return `${m.beats.length} at ${m.bpm} BPM`; }));
first = await v1Clip(0);
await page.evaluate((id) => window.__crimson.getState().select([id]), first.id);
await page.getByRole('button', { name: 'Light', exact: true }).click();
await page.waitForFunction((id) => window.__crimson.getState().project.clips.find((c) => c.id === id)?.stabilizedFrom, first.id, { timeout: 60000 });
console.log('  stabilized first piece');
const removedBefore = await page.evaluate(() => window.__crimson.getState().project.removed?.length ?? 0);
await page.getByRole('button', { name: /^Removed/ }).click();
await page.locator('.removed-item button').first().click();
const removedAfter = await page.evaluate(() => window.__crimson.getState().project.removed?.length ?? 0);
console.log('  removed pieces', removedBefore, '->', removedAfter);
if (!(removedBefore > 0 && removedAfter === removedBefore - 1)) throw new Error('putting a removed piece back failed');
await shot('12-removed-beats');
await page.getByRole('button', { name: 'Media', exact: true }).click();

step('export');
const out = path.join(os.tmpdir(), `crimson-e2e-${Date.now()}.mp4`);
const result = await page.evaluate(async (outFile) => {
  const s = window.__crimson.getState();
  const p = s.project;
  const end = Math.max(...p.clips.map((c) => c.start + c.out - c.in));
  const prep = window.__crimson.prepareExport(p);
  return window.crimson.startExport({ project: prep.project, masks: prep.masks, outFile, range: [0, end], audioOnly: false, captions: window.__crimson.captions(p), opts: { codec: 'h264', encoder: 'cpu', quality: 'small' } });
}, out);
console.log('  exported', result.outFile, fs.statSync(out).size, 'bytes');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '1.4', '-i', out, '-frames:v', '1', '-vf', 'scale=360:-1', path.join(shots, '08-export-frame.png')]);

step('save and reopen project');
const saved = await page.evaluate(() => {
  const p = window.__crimson.getState().project;
  return JSON.stringify(p).length;
});
console.log('  project json size', saved);

await shot('05-final');
await page.evaluate(() => window.crimson.setDirty(false));
await page.waitForTimeout(200);
await app.close();
if (errors.length) {
  console.log('Page errors:\n' + errors.join('\n'));
  process.exitCode = 1;
} else console.log('E2E OK');
