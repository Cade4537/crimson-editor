// Editing operations on a Project. Each function changes the project it is given in place;
// the store runs them inside immer's produce(), so the real project stays immutable and every
// edit becomes one undo step.

import { BlurEffect, Clip, TextSpec, MediaItem, Project, SpeedPoint, Track, TrackKind, clipDuration, clipEnd, reshape, timeAtSrc } from './types';

/** Shortest a clip can be trimmed to, in seconds. */
export const MIN_CLIP = 1 / 30;
/** Default length for a still image placed on the timeline. */
export const IMAGE_DEFAULT = 5;
/** Images can be stretched to any length, so they report a huge source length. */
export const IMAGE_SOURCE_LENGTH = 60 * 60 * 24;

const EPS = 1e-6;

let counter = 0;
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function makeTrack(kind: TrackKind, name: string): Track {
  return { id: uid('trk'), kind, name, muted: false, hidden: false, locked: false, solo: false, height: kind === 'video' ? 64 : 56 };
}

export function newProject(opts: { name?: string; width?: number; height?: number; fps?: number } = {}): Project {
  return {
    version: 1,
    name: opts.name ?? 'Untitled',
    width: opts.width ?? 1920,
    height: opts.height ?? 1080,
    fps: opts.fps ?? 60,
    media: [],
    // Video tracks are listed top first (V2 draws over V1), then audio tracks.
    tracks: [makeTrack('video', 'V2'), makeTrack('video', 'V1'), makeTrack('audio', 'A1'), makeTrack('audio', 'A2')],
    clips: [],
    markers: [],
  };
}

export function makeClip(media: MediaItem, trackId: string, start: number, partial: Partial<Clip> = {}): Clip {
  const length = media.kind === 'image' ? IMAGE_DEFAULT : media.duration;
  return {
    id: uid('clp'),
    mediaId: media.id,
    trackId,
    start,
    in: 0,
    out: length,
    volume: 1,
    frame: 'fit',
    scale: 1,
    x: 0,
    y: 0,
    rotation: 0,
    mirror: false,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    blurAmount: 30,
    ...partial,
  };
}

export const findTrack = (p: Project, id: string) => p.tracks.find((t) => t.id === id);
export const findClip = (p: Project, id: string) => p.clips.find((c) => c.id === id);
export const findMedia = (p: Project, id: string) => p.media.find((m) => m.id === id);
export const tracksOfKind = (p: Project, kind: TrackKind) => p.tracks.filter((t) => t.kind === kind);

export function sourceLength(p: Project, clip: Clip): number {
  if (clip.effect || clip.text) return IMAGE_SOURCE_LENGTH;
  const m = findMedia(p, clip.mediaId);
  if (!m) return clip.out;
  return m.kind === 'image' ? IMAGE_SOURCE_LENGTH : m.duration;
}

export function projectDuration(p: Project): number {
  return p.clips.reduce((d, c) => Math.max(d, clipEnd(c)), 0);
}

/** A clip plus every clip linked to it. */
export function withLinked(p: Project, ids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  const links = new Set<string>();
  for (const id of ids) {
    const c = findClip(p, id);
    if (!c) continue;
    out.add(c.id);
    if (c.linkId) links.add(c.linkId);
  }
  for (const c of p.clips) if (c.linkId && links.has(c.linkId)) out.add(c.id);
  return out;
}

function sortClips(p: Project) {
  p.clips.sort((a, b) => a.start - b.start);
}

/**
 * Make room for new material on a track: anything between start and end is trimmed,
 * split or removed (overwrite edit). Clips in `keep` are left alone.
 */
export function clearRange(p: Project, trackId: string, start: number, end: number, keep: Set<string> = new Set()) {
  const added: Clip[] = [];
  p.clips = p.clips.filter((c) => {
    if (c.trackId !== trackId || keep.has(c.id)) return true;
    const cs = c.start;
    const ce = clipEnd(c);
    if (ce <= start + EPS || cs >= end - EPS) return true; // no overlap
    if (cs >= start - EPS && ce <= end + EPS) return false; // fully covered
    if (cs < start && ce > end) {
      // covers both sides: keep the left part and add the right part
      const right: Clip = { ...c, id: uid('clp'), linkId: undefined };
      reshape(right, end, ce);
      reshape(c, cs, start);
      c.linkId = undefined; // its partner on another track is not cut, so the pair is unlinked
      added.push(right);
      return true;
    }
    if (cs < start) reshape(c, cs, start);
    else reshape(c, end, ce);
    return true;
  });
  p.clips.push(...added);
  sortClips(p);
}

/** Pick the audio track that pairs with a video track (V1 with A1 and so on). */
function pairedAudioTrack(p: Project, videoTrackId: string): Track | undefined {
  const videos = tracksOfKind(p, 'video');
  const audios = tracksOfKind(p, 'audio');
  // Video tracks are listed top first, so the bottom video track is V1.
  const idx = videos.length - 1 - videos.findIndex((t) => t.id === videoTrackId);
  return audios[Math.min(Math.max(idx, 0), audios.length - 1)];
}

/** Put media on the timeline. Video with sound gets a linked audio clip. Returns the new clip ids. */
export function placeMedia(p: Project, media: MediaItem, trackId: string, start: number, range?: { in: number; out: number }): string[] {
  let track = findTrack(p, trackId);
  if (!track || track.locked) return [];
  const wantsVideoTrack = media.kind !== 'audio';
  if ((track.kind === 'video') !== wantsVideoTrack) {
    // dropped on the wrong kind of track: use the first track of the right kind
    track = tracksOfKind(p, wantsVideoTrack ? 'video' : 'audio').slice(-1)[0];
    if (!track) return [];
  }
  start = Math.max(0, start);
  const main = makeClip(media, track.id, start, range ? { in: range.in, out: range.out } : {});
  const ids = [main.id];
  const end = clipEnd(main);
  clearRange(p, track.id, start, end);
  p.clips.push(main);
  if (media.kind === 'video' && media.hasAudio) {
    const at = pairedAudioTrack(p, track.id);
    if (at && !at.locked) {
      const link = uid('lnk');
      main.linkId = link;
      const audio = makeClip(media, at.id, start, { linkId: link, ...(range ? { in: range.in, out: range.out } : {}) });
      clearRange(p, at.id, start, end);
      p.clips.push(audio);
      ids.push(audio.id);
    }
  }
  sortClips(p);
  return ids;
}

/**
 * Move clips (and their linked partners) by dt seconds. trackDelta moves the clips of the
 * grabbed clip's kind up or down that many tracks. Whatever they land on is overwritten.
 */
export function moveClips(p: Project, ids: string[], dt: number, trackDelta = 0, grabbedId?: string) {
  const moving = withLinked(p, ids);
  const clips = p.clips.filter((c) => moving.has(c.id));
  if (!clips.length) return;
  if (clips.some((c) => findTrack(p, c.trackId)?.locked)) return;
  const minStart = Math.min(...clips.map((c) => c.start));
  if (minStart + dt < 0) dt = -minStart;

  const grabbed = grabbedId ? findClip(p, grabbedId) : undefined;
  const kind = grabbed ? findTrack(p, grabbed.trackId)?.kind : undefined;
  const directlyMoved = new Set(ids);
  for (const c of clips) {
    c.start += dt;
    if (trackDelta && kind && directlyMoved.has(c.id)) {
      const list = tracksOfKind(p, kind);
      const i = list.findIndex((t) => t.id === c.trackId);
      if (i >= 0) {
        const target = list[Math.min(Math.max(i + trackDelta, 0), list.length - 1)];
        if (target && !target.locked) c.trackId = target.id;
      }
    }
  }
  for (const c of clips) clearRange(p, c.trackId, c.start, clipEnd(c), moving);
  sortClips(p);
}

/**
 * Drag one edge of a clip to a new timeline time. Because clips keep their whole source,
 * dragging an edge back out recovers footage that was trimmed or cut away earlier.
 */
export function trimClip(p: Project, id: string, edge: 'start' | 'end', time: number) {
  const clip = findClip(p, id);
  if (!clip || findTrack(p, clip.trackId)?.locked) return;
  const group = p.clips.filter((c) => c.id === clip.id || (clip.linkId && c.linkId === clip.linkId));
  let delta: number;
  if (edge === 'start') {
    delta = time - clip.start;
    for (const c of group) {
      delta = Math.max(delta, timeAtSrc(c, 0) - c.start, -c.start); // source start, timeline zero
      delta = Math.min(delta, clipDuration(c) - MIN_CLIP);
    }
    for (const c of group) reshape(c, c.start + delta, clipEnd(c));
  } else {
    delta = time - clipEnd(clip);
    for (const c of group) {
      delta = Math.min(delta, timeAtSrc(c, sourceLength(p, c)) - clipEnd(c));
      delta = Math.max(delta, MIN_CLIP - clipDuration(c));
    }
    for (const c of group) reshape(c, c.start, clipEnd(c) + delta);
  }
  const keep = new Set(group.map((c) => c.id));
  for (const c of group) clearRange(p, c.trackId, c.start, clipEnd(c), keep);
  sortClips(p);
}

/**
 * Ripple trim: change a clip's length and slide everything after it so nothing is covered.
 * Dragging an edge outward brings back hidden footage (for example after dead space removal)
 * and pushes later clips right; dragging inward pulls them left. The start edge keeps the clip
 * where it is and changes which footage it begins with. Clips on other unlocked tracks that
 * start after the edit move too, so the whole timeline stays in sync.
 */
export function rippleTrim(p: Project, id: string, edge: 'start' | 'end', time: number) {
  const clip = findClip(p, id);
  if (!clip || findTrack(p, clip.trackId)?.locked) return;
  const group = p.clips.filter((c) => c.id === clip.id || (clip.linkId && c.linkId === clip.linkId));
  const groupIds = new Set(group.map((c) => c.id));
  const oldEnd = clipEnd(clip);
  // How much the clip's length changes (positive = longer).
  let grow: number;
  if (edge === 'end') {
    grow = time - oldEnd;
    for (const c of group) grow = Math.min(grow, timeAtSrc(c, sourceLength(p, c)) - clipEnd(c));
  } else {
    grow = clip.start - time; // dragging the start edge left reveals earlier footage
    for (const c of group) grow = Math.min(grow, c.start - timeAtSrc(c, 0));
  }
  for (const c of group) grow = Math.max(grow, MIN_CLIP - clipDuration(c));
  if (Math.abs(grow) < EPS) return;
  const later = p.clips.filter((c) => !groupIds.has(c.id) && c.start >= oldEnd - EPS && !findTrack(p, c.trackId)?.locked);
  if (grow < 0) {
    // Shrinking pulls later clips left: never further than the free space in front of them.
    const laterIds = new Set(later.map((c) => c.id));
    for (const c of later) {
      const before = p.clips
        .filter((o) => o.trackId === c.trackId && !laterIds.has(o.id) && !groupIds.has(o.id) && clipEnd(o) <= c.start + EPS)
        .reduce((m, o) => Math.max(m, clipEnd(o)), 0);
      const groupBefore = group.filter((g) => g.trackId === c.trackId);
      // on the trimmed clip's own track the clip itself shrinks out of the way
      const limit = groupBefore.length ? Math.max(before, ...groupBefore.map((g) => clipEnd(g) + grow)) : before;
      grow = Math.max(grow, limit - c.start);
    }
    if (grow >= -EPS) return;
  }
  for (const c of group) {
    // the start edge keeps its place on the timeline and reveals earlier footage
    if (edge === 'end') reshape(c, c.start, clipEnd(c) + grow);
    else {
      const s0 = c.start;
      reshape(c, c.start - grow, clipEnd(c));
      c.start = s0;
    }
  }
  for (const c of later) c.start += grow;
  sortClips(p);
}

/** Split clips at a time. With ids, only those clips (and partners) are split; otherwise every clip under the time on unlocked tracks. */
export function splitAt(p: Project, time: number, ids?: string[]): string[] {
  const targets = ids ? withLinked(p, ids) : null;
  const newLinks = new Map<string, string>();
  const created: string[] = [];
  const added: Clip[] = [];
  for (const c of p.clips) {
    if (targets && !targets.has(c.id)) continue;
    if (findTrack(p, c.trackId)?.locked) continue;
    const end = clipEnd(c);
    if (time <= c.start + MIN_CLIP || time >= end - MIN_CLIP) continue;
    let link: string | undefined;
    if (c.linkId) {
      link = newLinks.get(c.linkId) ?? uid('lnk');
      newLinks.set(c.linkId, link);
    }
    const right: Clip = { ...c, id: uid('clp'), linkId: link, fadeIn: 0, transition: undefined };
    reshape(right, time, end);
    reshape(c, c.start, time);
    c.fadeOut = 0;
    added.push(right);
    created.push(right.id);
  }
  p.clips.push(...added);
  sortClips(p);
  return created;
}

/** Delete clips and their partners. Ripple closes the hole on the tracks they were on. */
export function deleteClips(p: Project, ids: string[], ripple = false) {
  const gone = withLinked(p, ids);
  const removed = p.clips.filter((c) => gone.has(c.id) && !findTrack(p, c.trackId)?.locked);
  const removedIds = new Set(removed.map((c) => c.id));
  p.clips = p.clips.filter((c) => !removedIds.has(c.id));
  if (!ripple) return;
  // Close each removed span, latest first, on the tracks the removed clips were on.
  const tracks = new Set(removed.map((c) => c.trackId));
  const spans = mergeRanges(removed.map((c) => [c.start, clipEnd(c)] as [number, number]));
  for (const [s, e] of spans.reverse()) {
    // Only close the part of the span that is now empty on all those tracks.
    const blocked = p.clips.some((c) => tracks.has(c.trackId) && c.start < e - EPS && clipEnd(c) > s + EPS);
    if (blocked) continue;
    for (const c of p.clips) if (tracks.has(c.trackId) && c.start >= e - EPS) c.start -= e - s;
  }
  sortClips(p);
}

export function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + EPS) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/**
 * Cut a time range out of the given tracks and pull everything after it left
 * (used by dead space removal). Pieces keep their full source, so the cut footage can be
 * dragged back out from either neighbouring edge.
 */
export function rippleRemoveRange(p: Project, start: number, end: number, trackIds: Set<string>) {
  const len = end - start;
  if (len <= EPS) return;
  const newLinks = new Map<string, string>();
  const added: Clip[] = [];
  p.clips = p.clips.filter((c) => {
    if (!trackIds.has(c.trackId) || findTrack(p, c.trackId)?.locked) return true;
    const cs = c.start;
    const ce = clipEnd(c);
    if (ce <= start + EPS) return true;
    if (cs >= end - EPS) {
      c.start -= len;
      return true;
    }
    if (cs >= start - EPS && ce <= end + EPS) return false;
    if (cs < start && ce > end) {
      let link: string | undefined;
      if (c.linkId) {
        link = newLinks.get(c.linkId) ?? uid('lnk');
        newLinks.set(c.linkId, link);
      }
      const right: Clip = { ...c, id: uid('clp'), linkId: link, fadeIn: 0, transition: undefined };
      reshape(right, end, ce);
      right.start = start;
      added.push(right);
      reshape(c, cs, start);
      c.fadeOut = 0;
      return true;
    }
    if (cs < start) reshape(c, cs, start);
    else {
      reshape(c, end, ce);
      c.start = start;
    }
    return true;
  });
  p.clips.push(...added);
  sortClips(p);
}

/** Remove several ranges at once (latest first so earlier times stay valid). Returns total seconds removed. */
export function rippleRemoveRanges(p: Project, ranges: [number, number][], trackIds: Set<string>): number {
  const merged = mergeRanges(ranges);
  let total = 0;
  for (const [s, e] of merged.reverse()) {
    rippleRemoveRange(p, s, e, trackIds);
    total += e - s;
  }
  return total;
}

/** Slide every clip on a track left so there are no gaps, starting from time 0. Linked partners follow. */
export function closeGaps(p: Project, trackId: string) {
  if (findTrack(p, trackId)?.locked) return;
  const clips = p.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const c of clips) {
    const shift = c.start - cursor;
    if (shift > EPS) {
      for (const other of p.clips) {
        if (other.id === c.id || (c.linkId && other.linkId === c.linkId)) other.start -= shift;
      }
    }
    cursor = clipEnd(c);
  }
  sortClips(p);
}

export function addTrack(p: Project, kind: TrackKind): Track {
  const n = tracksOfKind(p, kind).length + 1;
  const t = makeTrack(kind, `${kind === 'video' ? 'V' : 'A'}${n}`);
  if (kind === 'video') p.tracks.unshift(t);
  else p.tracks.push(t);
  return t;
}

export function removeTrack(p: Project, trackId: string) {
  const t = findTrack(p, trackId);
  if (!t || tracksOfKind(p, t.kind).length <= 1) return;
  p.tracks = p.tracks.filter((x) => x.id !== trackId);
  const goneLinks = new Set(p.clips.filter((c) => c.trackId === trackId && c.linkId).map((c) => c.linkId));
  p.clips = p.clips.filter((c) => c.trackId !== trackId);
  for (const c of p.clips) if (c.linkId && goneLinks.has(c.linkId)) c.linkId = undefined;
}

export function unlinkClips(p: Project, ids: string[]) {
  for (const id of withLinked(p, ids)) {
    const c = findClip(p, id);
    if (c) c.linkId = undefined;
  }
}

export function linkClips(p: Project, ids: string[]) {
  if (ids.length < 2) return;
  const link = uid('lnk');
  for (const id of ids) {
    const c = findClip(p, id);
    if (c) c.linkId = link;
  }
}

/** Copy clips to start at `at` (keeps relative positions and tracks, and links within the copied set). */
export function pasteClips(p: Project, copied: Clip[], at: number): string[] {
  if (!copied.length) return [];
  const base = Math.min(...copied.map((c) => c.start));
  const links = new Map<string, string>();
  const fresh = copied
    .filter((c) => findTrack(p, c.trackId) && (c.effect || c.text || findMedia(p, c.mediaId)))
    .map((c) => {
      let linkId: string | undefined;
      if (c.linkId) {
        linkId = links.get(c.linkId) ?? uid('lnk');
        links.set(c.linkId, linkId);
      }
      return { ...c, id: uid('clp'), linkId, start: at + (c.start - base) };
    });
  const ids = new Set(fresh.map((c) => c.id));
  for (const c of fresh) clearRange(p, c.trackId, c.start, clipEnd(c), ids);
  p.clips.push(...fresh);
  sortClips(p);
  return [...ids];
}

/**
 * Change the speed (or speed ramp) of clips and their linked partners. Clips keep their start
 * and footage; later clips on the same tracks slide to close or open the difference.
 */
export function setClipSpeed(p: Project, ids: string[], speed: number, ramp?: SpeedPoint[]) {
  const group = p.clips.filter((c) => withLinked(p, ids).has(c.id) && !c.effect && !findTrack(p, c.trackId)?.locked);
  // handle each clip from the latest back so earlier shifts don't move later targets twice
  for (const c of [...group].sort((a, b) => b.start - a.start)) {
    const oldEnd = clipEnd(c);
    c.speed = Math.min(16, Math.max(0.05, speed));
    if (ramp && ramp.length >= 2) c.ramp = ramp.map((x) => ({ ...x }));
    else delete c.ramp;
    // keyframes and fades are in source/timeline seconds; fades must fit the new length
    c.fadeIn = Math.min(c.fadeIn, clipDuration(c));
    c.fadeOut = Math.min(c.fadeOut, clipDuration(c));
    const diff = clipEnd(c) - oldEnd;
    for (const o of p.clips) if (o.trackId === c.trackId && o.id !== c.id && o.start >= oldEnd - EPS) o.start += diff;
  }
  sortClips(p);
}

/** Make room at a time on every unlocked track by pushing later clips right (used by freeze frame). */
export function rippleInsertGap(p: Project, at: number, length: number) {
  for (const c of p.clips) if (!findTrack(p, c.trackId)?.locked && c.start >= at - EPS) c.start += length;
  sortClips(p);
}

export const EFFECT_MEDIA = '__effect';
export const BLUR_DEFAULT: BlurEffect = { type: 'blur', shape: 'rect', w: 0.3, h: 0.12, amount: 30 };

/**
 * Add a blur box at a time. It goes on the top video track, or on a new track above
 * everything when the top track is busy there. Returns the new clip id.
 */
export function addBlurBox(p: Project, start: number, length = 5, effect: Partial<BlurEffect> = {}): string {
  let track = tracksOfKind(p, 'video')[0];
  const busy = (t: Track) => p.clips.some((c) => c.trackId === t.id && c.start < start + length && clipEnd(c) > start);
  if (!track || busy(track) || track.locked) track = addTrack(p, 'video');
  const clip: Clip = {
    id: uid('clp'), mediaId: EFFECT_MEDIA, trackId: track.id, start, in: 0, out: length,
    volume: 0, frame: 'fit', scale: 1, x: 0, y: 0, rotation: 0, mirror: false, opacity: 1, fadeIn: 0, fadeOut: 0, blurAmount: 0,
    effect: { ...BLUR_DEFAULT, ...effect },
  };
  p.clips.push(clip);
  sortClips(p);
  return clip.id;
}

export const TEXT_MEDIA = '__text';

/** Add a text clip at a time, on the top video track (or a new one when that is busy there). */
/** The top video track if it is free over [start, start + length], otherwise a new track above. */
export function overlayTrack(p: Project, start: number, length: number): Track {
  const track = tracksOfKind(p, 'video')[0];
  const busy = (t: Track) => p.clips.some((c) => c.trackId === t.id && c.start < start + length && clipEnd(c) > start);
  return !track || busy(track) || track.locked ? addTrack(p, 'video') : track;
}

/** A sticker (or any image) on top of everything at the playhead, small and centered. */
export function addStickerClip(p: Project, media: MediaItem, start: number, length = 3): string {
  const track = overlayTrack(p, start, length);
  const clip = makeClip(media, track.id, start, { out: length, scale: 0.3, volume: 0 });
  p.clips.push(clip);
  sortClips(p);
  return clip.id;
}

export function addTextClip(p: Project, start: number, text: TextSpec, length: number, partial: Partial<Clip> = {}): string {
  const track = overlayTrack(p, start, length);
  const clip: Clip = {
    id: uid('clp'), mediaId: TEXT_MEDIA, trackId: track.id, start, in: 0, out: length,
    volume: 0, frame: 'fit', scale: 1, x: 0, y: 0, rotation: 0, mirror: false, opacity: 1, fadeIn: 0, fadeOut: 0, blurAmount: 0,
    ...partial,
    text: { ...text },
  };
  p.clips.push(clip);
  sortClips(p);
  return clip.id;
}

/** Beat times on the timeline, from every clip whose media has detected beats. */
export function beatTimes(p: Project): number[] {
  const out: number[] = [];
  for (const c of p.clips) {
    const m = findMedia(p, c.mediaId);
    if (!m?.beats?.length) continue;
    const lo = Math.min(c.in, c.out);
    const hi = Math.max(c.in, c.out);
    for (const b of m.beats) if (b >= lo && b <= hi) out.push(timeAtSrc(c, b));
  }
  return out;
}

/** Times other edges can snap to. */
export function snapPoints(p: Project, exclude: Set<string>, playhead: number, extra: number[] = []): number[] {
  const pts = [0, playhead, ...extra, ...beatTimes(p)];
  for (const c of p.clips) {
    if (exclude.has(c.id)) continue;
    pts.push(c.start, clipEnd(c));
  }
  for (const m of p.markers) pts.push(m.time);
  return pts;
}

export function snap(t: number, points: number[], threshold: number): number | null {
  let best: number | null = null;
  let dist = threshold;
  for (const pt of points) {
    const d = Math.abs(pt - t);
    if (d < dist) {
      dist = d;
      best = pt;
    }
  }
  return best;
}

/** Clips visible at a time, video tracks from bottom to top (draw order). */
export function videoLayersAt(p: Project, time: number): Clip[] {
  const videos = tracksOfKind(p, 'video').filter((t) => !t.hidden).reverse();
  const out: Clip[] = [];
  for (const t of videos) {
    const c = p.clips.find((c) => c.trackId === t.id && c.start <= time + EPS && clipEnd(c) > time + EPS);
    if (c) out.push(c);
  }
  return out;
}

/** Which tracks are audible, honoring mute and solo. */
export function audibleTracks(p: Project): Set<string> {
  const anySolo = p.tracks.some((t) => t.solo);
  return new Set(p.tracks.filter((t) => !t.muted && (!anySolo || t.solo)).map((t) => t.id));
}
