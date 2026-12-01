import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { newProject, placeMedia, rippleRemoveRanges, tracksOfKind } from '../src/model/ops';
import { defaultCaptions, editPageText, projectPages, toSrt, timelineWords } from '../src/lib/captions';
import type { MediaItem, Project } from '../src/model/types';

const require = createRequire(import.meta.url);
const { buildAss } = require('../electron/ass.js');
const { parseWords } = require('../electron/whisper.js');

function setup(): Project {
  const p = newProject({ width: 1080, height: 1920 });
  const m: MediaItem = { id: 'm', path: '/x.mp4', name: 'x', kind: 'video', duration: 20, width: 1920, height: 1080, fps: 60, hasVideo: true, hasAudio: true };
  p.media.push(m);
  placeMedia(p, m, tracksOfKind(p, 'video').slice(-1)[0].id, 0);
  const a1 = tracksOfKind(p, 'audio')[0].id;
  // "one two three four five six" at 1s, 1.5s... then a pause, then "seven eight."
  const words = ['one', 'two', 'three', 'four', 'five', 'six'].map((w, i) => ({ s: 1 + i * 0.5, e: 1.4 + i * 0.5, w }));
  words.push({ s: 8, e: 8.4, w: 'seven' }, { s: 8.5, e: 8.9, w: 'eight.' });
  p.transcripts = { m: { model: 'base.en', language: 'en', words } };
  p.captions = defaultCaptions(a1);
  return p;
}

describe('captions', () => {
  it('groups words into pages of a few words and splits on pauses', () => {
    const p = setup();
    const pages = projectPages(p);
    expect(pages.map((pg) => pg.words.map((w) => w.w).join(' '))).toEqual(['one two three four', 'five six', 'seven eight.']);
    expect(pages[0].start).toBe(1);
  });

  it('follows dead space removal', () => {
    const p = setup();
    rippleRemoveRanges(p, [[4.5, 7.5]], new Set(p.tracks.map((t) => t.id)));
    const words = timelineWords(p);
    const seven = words.find((w) => w.w === 'seven')!;
    expect(seven.s).toBeCloseTo(5, 5);
  });

  it('edits a line and keeps its timing', () => {
    const p = setup();
    const page = projectPages(p)[1];
    editPageText(p, page, 'FIVE SIX SEVEN');
    const words = p.transcripts!.m.words.map((w) => w.w);
    expect(words).toEqual(['one', 'two', 'three', 'four', 'FIVE', 'SIX', 'SEVEN', 'seven', 'eight.']);
  });

  it('writes srt and ass with the highlighted word', () => {
    const p = setup();
    const pages = projectPages(p);
    expect(toSrt(pages, p.captions!.style)).toContain('00:00:01,000 --> ');
    const ass = buildAss(pages, p.captions!.style, 1080, 1920, [0, 20]);
    expect(ass).toContain('PlayResY: 1920');
    expect(ass).toMatch(/\{\\c&H00[0-9A-F]{6}\}TWO/);
  });

  it('parses whisper word output', () => {
    const words = parseWords({
      transcription: [
        { offsets: { from: 0, to: 400 }, text: ' Hello' },
        { offsets: { from: 400, to: 420 }, text: ',' },
        { offsets: { from: 500, to: 900 }, text: ' world' },
        { offsets: { from: 900, to: 2000 }, text: ' [BLANK_AUDIO]' },
      ],
    });
    expect(words).toEqual([{ s: 0, e: 0.42, w: 'Hello,' }, { s: 0.5, e: 0.9, w: 'world' }]);
  });
});
