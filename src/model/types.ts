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
  /** Fast seeking preview copy for long videos (preview only; exports use path). */
  proxy?: string;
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
  /** Speech per media id. */
  transcripts?: Record<string, Transcript>;
  captions?: Captions;
}

export const clipDuration = (c: Clip) => c.out - c.in;
export const clipEnd = (c: Clip) => c.start + (c.out - c.in);
