import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import {
  addBlurBox, closeGaps, deleteClips, moveClips, rippleTrim, splitAt as split2, newProject, placeMedia, rippleRemoveRanges, splitAt, tracksOfKind, trimClip,
} from '../src/model/ops';
import { MediaItem, Project, clipEnd } from '../src/model/types';

const video = (id: string, duration = 10): MediaItem => ({
  id, path: `/x/${id}.mp4`, name: id, kind: 'video', duration, width: 1920, height: 1080, fps: 60, hasVideo: true, hasAudio: true,
});

function setup() {
  const p = newProject();
  p.media.push(video('a'), video('b', 4));
  const v1 = tracksOfKind(p, 'video').slice(-1)[0].id;
  return { p, v1 };
}

const on = (p: Project, trackId: string) => p.clips.filter((c) => c.trackId === trackId).map((c) => [c.start, c.in, c.out]);

describe('timeline ops', () => {
  it('places video with a linked audio clip', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[0], v1, 0);
    expect(p.clips).toHaveLength(2);
    expect(p.clips[0].linkId).toBeDefined();
    expect(p.clips[0].linkId).toBe(p.clips[1].linkId);
    const a1 = tracksOfKind(p, 'audio')[0].id;
    expect(p.clips.some((c) => c.trackId === a1)).toBe(true);
  });

  it('overwrites what a dropped clip lands on', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[0], v1, 0);
    placeMedia(p, p.media[1], v1, 3); // 3..7 over a 0..10 clip
    expect(on(p, v1)).toEqual([[0, 0, 3], [3, 0, 4], [7, 7, 10]]);
  });

  it('splits linked clips together and keeps them linked in pairs', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[0], v1, 0);
    splitAt(p, 4);
    expect(p.clips).toHaveLength(4);
    const right = p.clips.filter((c) => c.start === 4);
    expect(right[0].linkId).toBe(right[1].linkId);
    expect(right[0].linkId).not.toBe(p.clips.find((c) => c.start === 0)!.linkId);
  });

  it('trim recovers footage that was cut away', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[0], v1, 0);
    trimClip(p, p.clips[0].id, 'end', 5);
    expect(clipEnd(p.clips[0])).toBe(5);
    trimClip(p, p.clips[0].id, 'end', 20); // clamps to source length
    expect(clipEnd(p.clips[0])).toBe(10);
    expect(p.clips.every((c) => c.out === 10)).toBe(true);
  });

  it('ripple delete closes the gap', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[1], v1, 0);
    placeMedia(p, p.media[0], v1, 4);
    const first = p.clips.find((c) => c.trackId === v1 && c.start === 0)!;
    deleteClips(p, [first.id], true);
    expect(on(p, v1)).toEqual([[0, 0, 10]]);
  });

  it('removes dead space ranges and keeps the full source', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[0], v1, 0);
    const tracks = new Set(p.clips.map((c) => c.trackId));
    const removed = rippleRemoveRanges(p, [[2, 3], [6, 8]], tracks);
    expect(removed).toBe(3);
    expect(on(p, v1)).toEqual([[0, 0, 2], [2, 3, 6], [5, 8, 10]]);
    // the middle piece can be dragged back out to recover the cut footage
    const mid = p.clips.find((c) => c.trackId === v1 && c.in === 3)!;
    trimClip(p, mid.id, 'start', 1);
    expect(mid.in).toBe(2);
  });

  it('moves clips with their partner and closes gaps', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[1], v1, 2);
    moveClips(p, [p.clips[0].id], 3);
    expect(p.clips.every((c) => c.start === 5)).toBe(true);
    closeGaps(p, v1);
    expect(p.clips.every((c) => c.start === 0)).toBe(true);
  });

  it('works under immer', () => {
    const { p, v1 } = setup();
    const next = produce(p, (d) => {
      placeMedia(d, d.media[0], v1, 0);
    });
    expect(p.clips).toHaveLength(0);
    expect(next.clips).toHaveLength(2);
  });

  it('ripple trim brings back dead space without covering the next clip', () => {
    const { p, v1 } = setup();
    p.media.push(video('m', 30));
    placeMedia(p, p.media[0], v1, 0);
    const tracks = new Set(p.clips.map((c) => c.trackId));
    rippleRemoveRanges(p, [[2, 3]], tracks); // pieces: 0..2 (src 0..2), 2..9 (src 3..10)
    const first = p.clips.find((c) => c.trackId === v1 && c.start === 0)!;
    rippleTrim(p, first.id, 'end', 2.5);
    expect(on(p, v1)).toEqual([[0, 0, 2.5], [2.5, 3, 10]]);
    const second = p.clips.find((c) => c.trackId === v1 && c.in === 3)!;
    rippleTrim(p, second.id, 'start', 2); // drag start edge left by 0.5s: reveals src 2.5..3
    expect(on(p, v1)).toEqual([[0, 0, 2.5], [2.5, 2.5, 10]]);
    // linked audio followed both edits
    const a1 = tracksOfKind(p, 'audio')[0].id;
    expect(on(p, a1)).toEqual([[0, 0, 2.5], [2.5, 2.5, 10]]);
  });

  it('ripple trim shrinking pulls later clips left without overlaps', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[1], v1, 0); // 0..4
    placeMedia(p, p.media[1], v1, 4); // 4..8
    const first = p.clips.find((c) => c.trackId === v1 && c.start === 0)!;
    rippleTrim(p, first.id, 'end', 3);
    expect(on(p, v1)).toEqual([[0, 0, 3], [3, 0, 4]]);
  });

  it('adds a blur box above everything and lets it stretch freely', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[0], v1, 0);
    const before = p.tracks.length;
    const id = addBlurBox(p, 1);
    const box = p.clips.find((c) => c.id === id)!;
    expect(box.effect?.type).toBe('blur');
    expect(p.tracks[0].id).toBe(box.trackId); // top video track
    addBlurBox(p, 2); // top track busy at 2s: a new track goes on top
    expect(p.tracks.length).toBe(before + 1);
    trimClip(p, id, 'end', 60);
    expect(box.out).toBe(59);
  });

  it('keeps keyframes on the same footage after a split', () => {
    const { p, v1 } = setup();
    placeMedia(p, p.media[0], v1, 0);
    const c = p.clips.find((x) => x.trackId === v1)!;
    c.keyframes = { scale: [{ t: 1, v: 1, ease: 'linear' }, { t: 9, v: 2, ease: 'linear' }] };
    split2(p, 5);
    const right = p.clips.find((x) => x.trackId === v1 && x.start === 5)!;
    expect(right.keyframes?.scale?.length).toBe(2);
    expect(right.in).toBe(5);
  });
});
