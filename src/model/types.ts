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
}

export interface Marker {
  id: string;
  time: number;
  label: string;
  color: string;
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
}

export const clipDuration = (c: Clip) => c.out - c.in;
export const clipEnd = (c: Clip) => c.start + (c.out - c.in);
