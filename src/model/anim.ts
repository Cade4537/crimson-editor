// Keyframe math shared by the preview, the inspector and the timeline. The exporter builds the
// same curves as FFmpeg expressions (electron/exportGraph.js).
import type { AnimProp, Clip, Ease, Keyframe } from './types';
import { srcAt, timeAtSrc } from './types';

export const ANIM_PROPS: AnimProp[] = ['scale', 'x', 'y', 'rotation', 'opacity', 'volume'];

/** How close (seconds) a time must be to count as "on" a keyframe. */
export const KF_SNAP = 1 / 120;

export function eased(e: Ease, p: number): number {
  if (e === 'hold') return 0;
  if (e === 'linear') return p;
  return p * p * (3 - 2 * p); // smooth start and stop
}

export function valueAtSource(kfs: Keyframe[] | undefined, fallback: number, src: number): number {
  if (!kfs || !kfs.length) return fallback;
  if (src <= kfs[0].t) return kfs[0].v;
  const last = kfs[kfs.length - 1];
  if (src >= last.t) return last.v;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (src < b.t) {
      const p = (src - a.t) / Math.max(1e-9, b.t - a.t);
      return a.v + (b.v - a.v) * eased(a.ease, p);
    }
  }
  return last.v;
}

export const sourceTimeAt = (c: Clip, t: number) => srcAt(c, t);

/** A property's value at a timeline time. */
export function valueAt(c: Clip, prop: AnimProp, t: number): number {
  return valueAtSource(c.keyframes?.[prop], c[prop], sourceTimeAt(c, t));
}

/** The clip with every animated property evaluated at a timeline time. */
export function resolveClip(c: Clip, t: number): Clip {
  if (!c.keyframes) return c;
  const r = { ...c };
  for (const p of ANIM_PROPS) if (c.keyframes[p]?.length) r[p] = valueAt(c, p, t);
  return r;
}

export function isAnimated(c: Clip, props: AnimProp[] = ANIM_PROPS): boolean {
  return props.some((p) => (c.keyframes?.[p]?.length ?? 0) > 0);
}

export function keyframeAt(c: Clip, prop: AnimProp, t: number): Keyframe | undefined {
  const src = sourceTimeAt(c, t);
  return c.keyframes?.[prop]?.find((k) => Math.abs(k.t - src) <= KF_SNAP);
}

/** Every keyframe time on a clip (timeline seconds), for drawing diamonds and jumping. */
export function keyframeTimes(c: Clip): number[] {
  const set = new Set<number>();
  for (const p of ANIM_PROPS) for (const k of c.keyframes?.[p] ?? []) set.add(timeAtSrc(c, k.t));
  return [...set].sort((a, b) => a - b);
}

/**
 * Set a property at a timeline time. If the property is animated this adds or updates the
 * keyframe at that time; otherwise it changes the fixed value.
 */
export function setValueAt(c: Clip, prop: AnimProp, t: number, v: number) {
  const kfs = c.keyframes?.[prop];
  if (!kfs || !kfs.length) {
    c[prop] = v;
    return;
  }
  upsertKeyframe(c, prop, sourceTimeAt(c, t), v);
}

export function upsertKeyframe(c: Clip, prop: AnimProp, src: number, v: number, ease?: Ease) {
  c.keyframes = c.keyframes ?? {};
  const list = (c.keyframes[prop] = c.keyframes[prop] ?? []);
  const hit = list.find((k) => Math.abs(k.t - src) <= KF_SNAP);
  if (hit) {
    hit.v = v;
    if (ease) hit.ease = ease;
  } else {
    list.push({ t: src, v, ease: ease ?? 'smooth' });
    list.sort((a, b) => a.t - b.t);
  }
}

/** Turn a keyframe on or off at a timeline time (the ◆ button). */
export function toggleKeyframe(c: Clip, prop: AnimProp, t: number) {
  const existing = keyframeAt(c, prop, t);
  if (existing) {
    const list = c.keyframes![prop]!;
    const v = valueAt(c, prop, t);
    list.splice(list.indexOf(existing), 1);
    if (!list.length) {
      // last keyframe removed: keep the value it had as the fixed value
      delete c.keyframes![prop];
      c[prop] = v;
    }
    return;
  }
  upsertKeyframe(c, prop, sourceTimeAt(c, t), valueAt(c, prop, t));
}

export function setEaseAt(c: Clip, t: number, ease: Ease) {
  for (const p of ANIM_PROPS) {
    const k = keyframeAt(c, p, t);
    if (k) k.ease = ease;
  }
}

export function clearKeyframes(c: Clip, prop: AnimProp, t: number) {
  const v = valueAt(c, prop, t);
  if (c.keyframes) delete c.keyframes[prop];
  c[prop] = v;
}
