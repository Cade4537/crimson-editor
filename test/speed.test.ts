import { describe, expect, it } from 'vitest';
import { newProject, placeMedia, rippleRemoveRanges, setClipSpeed, splitAt, tracksOfKind, trimClip } from '../src/model/ops';
import { clipDuration, clipEnd, srcAt, timeAtSrc } from '../src/model/types';
import type { MediaItem } from '../src/model/types';

const media: MediaItem = { id: 'm', path: '/a.mp4', name: 'a', kind: 'video', duration: 20, width: 1920, height: 1080, fps: 30, hasVideo: true, hasAudio: true };
const HERO = [{ u: 0, v: 1.5 }, { u: 0.35, v: 1.5 }, { u: 0.45, v: 0.25 }, { u: 0.65, v: 0.25 }, { u: 0.75, v: 1.5 }, { u: 1, v: 1.5 }];

function setup() {
  const p = newProject();
  p.media.push(media);
  const v1 = tracksOfKind(p, 'video').slice(-1)[0].id;
  placeMedia(p, media, v1, 0);
  const c = p.clips.find((x) => x.trackId === v1)!;
  return { p, v1, c };
}

describe('speed', () => {
  it('2x halves the length and pushes later clips on the same track', () => {
    const { p, v1, c } = setup();
    trimClip(p, c.id, 'end', 10);
    placeMedia(p, media, v1, 10);
    setClipSpeed(p, [c.id], 2);
    expect(clipDuration(c)).toBeCloseTo(5);
    expect(p.clips.filter((x) => x.trackId === v1).map((x) => x.start)).toEqual([0, 5]);
    expect(srcAt(c, 2)).toBeCloseTo(4);
  });

  it('splitting a speed ramp keeps every frame where it was', () => {
    const { p, v1, c } = setup();
    setClipSpeed(p, [c.id], 1, HERO);
    const before = [0.5, 3, 6, 9, 12].map((t) => srcAt(c, t));
    const end = clipEnd(c);
    splitAt(p, 4.2);
    const pieces = p.clips.filter((x) => x.trackId === v1);
    expect(pieces).toHaveLength(2);
    expect(clipEnd(pieces[1])).toBeCloseTo(end, 6);
    const at = (t: number) => {
      const piece = pieces.find((x) => t >= x.start && t < clipEnd(x))!;
      return srcAt(piece, t);
    };
    [0.5, 3, 6, 9, 12].forEach((t, i) => expect(at(t)).toBeCloseTo(before[i], 6));
  });

  it('dead space removal works on sped up clips', () => {
    const { p, v1, c } = setup();
    setClipSpeed(p, [c.id], 2); // 20s source -> 10s
    rippleRemoveRanges(p, [[2, 3]], new Set(p.tracks.map((t) => t.id)));
    const pieces = p.clips.filter((x) => x.trackId === v1);
    expect(pieces.map((x) => [x.start, x.in, x.out])).toEqual([[0, 0, 4], [2, 6, 20]]);
    expect(timeAtSrc(pieces[1], 6)).toBeCloseTo(2);
  });
});
