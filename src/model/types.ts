// Core data model for a Crimson Editor project. Everything the editor shows and exports
// is derived from one Project object, which is saved to disk as JSON (.crimson).

export type MediaKind = 'video' | 'audio' | 'image';

export interface Filmstrip {
  /** Absolute path of a sprite sheet image holding `count` frames side by side. */
  sprite: string;
  count: number;
  /** Seconds between frames in the sprite. */
  interval: number;
  frameWidth: number;
  frameHeight: number;
}

export interface MediaItem {
  id: string;
  path: string;
  name: string;
  kind: MediaKind;
  /** Seconds. Images get a default length when placed. */
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasVideo: boolean;
  hasAudio: boolean;
  /** Small preview image for the media bin. */
  thumb?: string;
  filmstrip?: Filmstrip;
  /** Path of a JSON file with audio peaks (see lib/peaks). */
  peaks?: string;
  /** Beat times (source seconds) found by beat detection, and the tempo. */
  beats?: number[];
  bpm?: number;
  /** Fast seeking preview copy for long videos (preview only; exports use path). */
  proxy?: string;
  /** Transparent video (a background removal or green screen result). */
  alpha?: boolean;
  missing?: boolean;
}

export type TrackKind = 'video' | 'audio';

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  solo: boolean;
  height: number;
}

/**
 * How a clip fills the project frame when its shape differs from the project.
 * fit: whole clip visible with bars. fill: crops to cover the frame.
 * blur: whole clip visible, with a blurred, zoomed copy filling the empty space.
 */
export type FrameMode = 'fit' | 'fill' | 'blur';

/** Properties that can change over time with keyframes. */
export type AnimProp = 'scale' | 'x' | 'y' | 'rotation' | 'opacity' | 'volume';
export type Ease = 'smooth' | 'linear' | 'hold';

export interface Keyframe {
  /** Source time in seconds (so splits and trims keep keyframes on the same footage). */
  t: number;
  v: number;
  /** How the value travels to the next keyframe. */
  ease: Ease;
}

export interface Look {
  filter: string | null;
  /** How strong the filter preset is, 0..1. */
  intensity: number;
  brightness: number; // 1 = unchanged
  contrast: number; // 1 = unchanged
  saturation: number; // 1 = unchanged
  temperature: number; // -1 cool .. 1 warm
  /** A 3D LUT (.cube) applied before the other color settings. */
  lut?: { path: string; name: string; intensity: number };
}

export interface ClipFx {
  blur?: number;
  shake?: number;
  vhs?: number;
  glitch?: number;
  vignette?: number;
}

export type MaskShape = 'rect' | 'rounded' | 'ellipse' | 'heart' | 'star' | 'split' | 'filmstrip';

export interface MaskSpec {
  shape: MaskShape;
  /** Size and center offset as fractions of the clip's picture. */
  w: number;
  h: number;
  x: number;
  y: number;
  /** Soft edge as a fraction of the picture's shorter side. */
  feather: number;
  invert: boolean;
}

export type TextAnim = 'none' | 'fade' | 'pop' | 'slide' | 'typewriter';

export interface TextSpec {
  text: string;
  font: string;
  /** Text height as a fraction of the frame height. */
  size: number;
  color: string;
  outline: string;
  /** Outline width as a fraction of the text size. */
  outlineWidth: number;
  box: boolean;
  boxColor: string;
  /** center: x/y is the middle of the text. left/right: x is that edge. */
  align: 'left' | 'center' | 'right';
  animIn: TextAnim;
  animOut: TextAnim;
}

/** A looping animation for stickers, text, images and video. speed: times per second, amount 0..1. */
export interface LoopAnim {
  kind: 'bounce' | 'pulse' | 'heartbeat' | 'wiggle' | 'spin' | 'float';
  speed: number;
  amount: number;
}

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'difference' | 'add';

/** A blur or pixelate box that hides whatever is under it (names, chats, addresses). */
export interface BlurEffect {
  type: 'blur' | 'pixelate';
  shape: 'rect' | 'ellipse';
  /** Box size as fractions of the frame width and height. */
  w: number;
  h: number;
  /** Blur strength, or pixel block size for pixelate. */
  amount: number;
}

export interface Clip {
  id: string;
  mediaId: string;
  trackId: string;
  /** Where the clip starts on the timeline, seconds. */
  start: number;
  /** Source in and out points, seconds. The full source stays available, so trimming never loses footage. */
  in: number;
  out: number;
  /** Clips with the same linkId (a video and its audio) move, trim and delete together. */
  linkId?: string;
  volume: number;
  frame: FrameMode;
  /** Extra scale on top of the frame mode (1 = none). */
  scale: number;
  /** Offset from center as a fraction of the project width and height. */
  x: number;
  y: number;
  rotation: number;
  mirror: boolean;
  opacity: number;
  fadeIn: number;
  fadeOut: number;
  blurAmount: number;
  label?: string;
  keyframes?: Partial<Record<AnimProp, Keyframe[]>>;
  /** Playback speed (1 = normal). Ignored when ramp is set. */
  speed?: number;
  /** Speed ramp: speed values at positions u (0 = clip start, 1 = clip end). */
  ramp?: SpeedPoint[];
  /** Color label shown on the timeline. */
  labelColor?: string;
  /** Color: a filter preset and manual adjustments. */
  look?: Look;
  /** Effects, each an amount from 0 (off) to 1. */
  fx?: ClipFx;
  /** Shape mask on the clip's picture. */
  mask?: MaskSpec;
  /** How the clip mixes with what is below it. */
  blend?: BlendMode;
  /** Set on reversed clips: what to go back to when reversing again. */
  reversedFrom?: { mediaId: string; in: number; out: number };
  /** Set on stabilized clips: what to go back to when stabilization is turned off. */
  stabilizedFrom?: { mediaId: string; in: number; out: number; strength: number };
  /** Background removed or keyed out: the original footage to go back to, and the settings used. */
  /** AI enhanced (upscaled) copy: the original footage to go back to, and the settings used. */
  enhancedFrom?: { mediaId: string; in: number; out: number; settings: import('../lib/bridge').EnhanceOpts };
  cutoutFrom?: { mediaId: string; in: number; out: number; settings: import('../lib/bridge').CutoutOpts };
  /** Transition into this clip from the clip that ends where this one starts. */
  transition?: Transition;
  /** Set on text clips (titles, lower thirds...): these clips have no media. */
  text?: TextSpec;
  /** Looping animation on top of position, scale and rotation. */
  loop?: LoopAnim;
  /** Set on blur boxes: these clips have no media and hide what is below them. */
  effect?: BlurEffect;
}

export interface Marker {
  id: string;
  time: number;
  label: string;
  color: string;
}

/** One spoken word, in seconds of the source file. */
export interface Word {
  s: number;
  e: number;
  w: string;
}

/** Speech found in a media file. Captions are built from it, so they follow every edit. */
export interface Transcript {
  model: string;
  language: string;
  words: Word[];
}

export interface CaptionStyle {
  /** Text height as a fraction of the frame height. */
  size: number;
  color: string;
  highlight: string;
  outline: string;
  /** Outline width as a fraction of the text size. */
  outlineWidth: number;
  box: boolean;
  boxColor: string;
  /** Vertical position of the caption center, 0 (top) to 1 (bottom). */
  y: number;
  /** Words shown at once (1 = one word at a time). */
  maxWords: number;
  uppercase: boolean;
  /** Highlight the word being spoken. */
  karaoke: boolean;
}

export interface Captions {
  enabled: boolean;
  /** Audio track whose speech becomes captions. */
  trackId: string | null;
  style: CaptionStyle;
}

export interface RemovedPiece {
  id: string;
  mediaId: string;
  /** Source range of the removed footage. */
  in: number;
  out: number;
  /** Where it was on the timeline when it was removed. */
  at: number;
}

export interface Project {
  version: 1;
  name: string;
  width: number;
  height: number;
  fps: number;
  media: MediaItem[];
  tracks: Track[];
  clips: Clip[];
  markers: Marker[];
  /** Footage cut out by dead space removal, kept so it can be put back. */
  removed?: RemovedPiece[];
  /** Speech per media id. */
  transcripts?: Record<string, Transcript>;
  captions?: Captions;
}

export interface SpeedPoint {
  u: number;
  v: number;
}

export interface Transition {
  /** One of TRANSITIONS in src/lib/transitions.ts (also FFmpeg xfade names). */
  type: string;
  duration: number;
}

// ---------- speed ----------
// A clip's speed curve v(u) runs over u = 0..1 of its timeline length. Its timeline length is
// source length / average speed, and the source time at u is in + length * (area under v up
// to u). Outside 0..1 the end speeds continue, which lets edges be dragged out.

const hasRamp = (c: Pick<Clip, 'ramp'>) => !!c.ramp && c.ramp.length >= 2;

function rampValue(r: SpeedPoint[], u: number): number {
  if (u <= r[0].u) return r[0].v;
  for (let i = 0; i < r.length - 1; i++) {
    const a = r[i];
    const b = r[i + 1];
    if (u <= b.u) return a.v + ((b.v - a.v) * (u - a.u)) / Math.max(1e-9, b.u - a.u);
  }
  return r[r.length - 1].v;
}

/** Area under the speed curve from 0 to u (extends with the end speeds). */
function rampArea(r: SpeedPoint[], u: number): number {
  if (u <= 0) return u * r[0].v;
  let area = 0;
  let prevU = 0;
  let prevV = rampValue(r, 0);
  for (const p of r) {
    if (p.u <= 0) continue;
    const upto = Math.min(p.u, u);
    const v = rampValue(r, upto);
    area += ((prevV + v) / 2) * (upto - prevU);
    prevU = upto;
    prevV = v;
    if (upto >= u) return area;
  }
  return area + (u - prevU) * r[r.length - 1].v;
}

export function avgSpeed(c: Pick<Clip, 'ramp' | 'speed'>): number {
  return hasRamp(c) ? Math.max(0.01, rampArea(c.ramp!, 1)) : Math.max(0.01, c.speed ?? 1);
}

export const clipDuration = (c: Clip) => (c.out - c.in) / avgSpeed(c);
export const clipEnd = (c: Clip) => c.start + clipDuration(c);

/** Source time shown at a timeline time. */
export function srcAt(c: Clip, t: number): number {
  if (!hasRamp(c)) return c.in + (t - c.start) * (c.speed ?? 1);
  const D = clipDuration(c);
  return c.in + D * rampArea(c.ramp!, (t - c.start) / D);
}

/** Timeline time where a source time is shown. */
export function timeAtSrc(c: Clip, s: number): number {
  if (!hasRamp(c)) return c.start + (s - c.in) / (c.speed ?? 1);
  let lo = c.start - clipDuration(c) * 4;
  let hi = c.start + clipDuration(c) * 5;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (srcAt(c, mid) < s) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Speed at a timeline time. */
export function speedAt(c: Clip, t: number): number {
  if (!hasRamp(c)) return c.speed ?? 1;
  return rampValue(c.ramp!, (t - c.start) / clipDuration(c));
}

/** The part of a speed curve between u0 and u1, stretched back to 0..1. */
function subRamp(r: SpeedPoint[], u0: number, u1: number): SpeedPoint[] {
  const us = [u0, ...r.map((p) => p.u).filter((u) => u > u0 && u < u1), u1];
  return us.map((u) => ({ u: (u - u0) / (u1 - u0), v: rampValue(r, u) }));
}

/**
 * Change a clip so it covers timeline times t0..t1 of the footage it shows now (either end may
 * reach beyond the clip). Exact for speed ramps too; used by every cut and trim.
 */
export function reshape(c: Clip, t0: number, t1: number) {
  const newIn = srcAt(c, t0);
  const newOut = srcAt(c, t1);
  if (hasRamp(c)) {
    const D = clipDuration(c);
    c.ramp = subRamp(c.ramp!, (t0 - c.start) / D, (t1 - c.start) / D);
  }
  c.in = newIn;
  c.out = newOut;
  c.start = t0;
}
