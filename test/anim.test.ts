import { describe, expect, it } from 'vitest';
import { resolveClip, setValueAt, toggleKeyframe, valueAt } from '../src/model/anim';
import { makeClip } from '../src/model/ops';
import type { MediaItem } from '../src/model/types';

const media: MediaItem = { id: 'm', path: '/a.mp4', name: 'a', kind: 'video', duration: 20, width: 1920, height: 1080, fps: 30, hasVideo: true, hasAudio: true };

describe('keyframes', () => {
  it('interpolates smooth, linear and hold', () => {
    const c = makeClip(media, 't', 10, { in: 2, out: 12 });
    c.keyframes = { x: [{ t: 2, v: 0, ease: 'linear' }, { t: 4, v: 1, ease: 'smooth' }, { t: 6, v: 0, ease: 'hold' }, { t: 8, v: 1, ease: 'linear' }] };
    expect(valueAt(c, 'x', 10)).toBe(0); // source 2
    expect(valueAt(c, 'x', 11)).toBeCloseTo(0.5); // linear halfway
    expect(valueAt(c, 'x', 12.5)).toBeCloseTo(0.84375); // smooth at 25%: 1 - 0.15625
    expect(valueAt(c, 'x', 14.5)).toBe(0); // hold
    expect(valueAt(c, 'x', 20)).toBe(1); // after last
    expect(resolveClip(c, 11).x).toBeCloseTo(0.5);
  });

  it('toggling keyframes and editing values at the playhead', () => {
    const c = makeClip(media, 't', 0);
    setValueAt(c, 'scale', 1, 1.5); // not animated yet: fixed value
    expect(c.scale).toBe(1.5);
    toggleKeyframe(c, 'scale', 1);
    setValueAt(c, 'scale', 3, 2); // animated: adds a second keyframe
    expect(c.keyframes!.scale!.map((k) => [k.t, k.v])).toEqual([[1, 1.5], [3, 2]]);
    toggleKeyframe(c, 'scale', 3);
    toggleKeyframe(c, 'scale', 1);
    expect(c.keyframes!.scale).toBeUndefined();
    expect(c.scale).toBe(1.5);
  });
});
