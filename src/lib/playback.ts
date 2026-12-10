import { setLutNotify } from './lutgl';
// Preview playback: keeps a small pool of <video>/<audio> elements in step with the timeline
// clock and draws the visible layers onto the preview canvas every frame.
import type { Clip, MediaItem, Project } from '../model/types';
import { clipEnd, speedAt, srcAt } from '../model/types';
import { audibleTracks, findMedia, projectDuration, videoLayersAt } from '../model/ops';
import { cachedImage, mediaUrl } from './media';
import { clipAlpha, drawClip, drawEffect } from './compose';
import { resolveClip, valueAt } from '../model/anim';
import { drawCaption, pageAt, projectPages } from './captions';
import { drawTransition, projectTransitions } from './transitions';
import { drawText } from './text';
import type { TransitionWindow } from './transitions';
import { getState, useStore } from '../store';

/** Upcoming clips this many seconds ahead get their player made and parked on their first frame. */
const PRELOAD_AHEAD = 8;
/** Never park more than this many upcoming clips per track (lots of short dead space pieces). */
const MAX_AHEAD_PER_TRACK = 6;
const DRIFT = 0.15; // seconds before a playing element is re-synced
/** If a layer isn't ready yet, keep showing the last frame for up to this long instead of black. */
const HOLD_FRAME_MS = 600;

interface VideoSlot {
  el: HTMLVideoElement;
  path: string;
}

/** The file the preview plays: the proxy copy of long videos when there is one. */
function previewPath(m: MediaItem): string {
  return getState().useProxies && m.proxy ? m.proxy : m.path;
}
interface AudioSlot {
  el: HTMLAudioElement;
  path: string;
  gain: GainNode | null;
}

function sourceTime(c: Clip, t: number, m?: MediaItem) {
  const s = Math.max(0, srcAt(c, t));
  return m && m.duration ? Math.min(s, Math.max(0, m.duration - 0.04)) : s; // hold the last frame past the end
}

class PlaybackEngine {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private videos = new Map<string, VideoSlot>();
  private audios = new Map<string, AudioSlot>();
  private audioCtx: AudioContext | null = null;
  private raf = 0;
  private clockStart = 0;
  private timeAtStart = 0;
  private lastPlayhead = -1;
  private needsDraw = true;
  private lastGoodDraw = 0;
  /** Frames where the previous picture was kept because the next one wasn't decoded yet. */
  heldFrames = 0;
  /** 1 = normal, 2/4 = fast forward, negative = reverse (from J/K/L). */
  rate = 1;

  constructor() {
    setLutNotify(() => (this.needsDraw = true));
  }

  attach(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.needsDraw = true;
    if (!this.raf) this.loop();
  }

  detach() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas = null;
    this.ctx = null;
  }

  requestDraw() {
    this.needsDraw = true;
  }

  play(rate = 1) {
    const s = getState();
    if (s.playhead >= projectDuration(s.project) - 0.01 && rate > 0) s.setPlayhead(0);
    this.rate = rate;
    this.ensureAudio();
    this.clockStart = performance.now();
    this.timeAtStart = getState().playhead;
    s.setPlaying(true);
  }

  pause() {
    getState().setPlaying(false);
    this.rate = 1;
    for (const v of this.videos.values()) v.el.pause();
    for (const a of this.audios.values()) a.el.pause();
    this.needsDraw = true;
  }

  toggle() {
    if (getState().playing) this.pause();
    else this.play();
  }

  private ensureAudio() {
    if (!this.audioCtx) {
      try {
        this.audioCtx = new AudioContext({ latencyHint: 'interactive' });
      } catch {
        this.audioCtx = null;
      }
    }
    if (this.audioCtx?.state === 'suspended') this.audioCtx.resume().catch(() => {});
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const s = getState();
    let t = s.playhead;
    if (s.playing) {
      if (Math.abs(t - this.lastPlayhead) > 1e-4 && this.lastPlayhead >= 0) {
        // playhead moved by the user while playing: restart the clock from there
        this.clockStart = performance.now();
        this.timeAtStart = t;
      }
      t = this.timeAtStart + ((performance.now() - this.clockStart) / 1000) * this.rate;
      const end = projectDuration(s.project);
      if (t >= end || t <= 0) {
        t = Math.min(Math.max(t, 0), end);
        s.setPlayhead(t);
        this.lastPlayhead = t;
        this.pause();
      } else {
        s.setPlayhead(t);
        this.lastPlayhead = t;
      }
      this.needsDraw = true;
    } else if (t !== this.lastPlayhead) {
      this.lastPlayhead = t;
      this.needsDraw = true;
    }
    this.sync(s.project, t, s.playing && this.rate > 0, s.playing ? this.rate : 0);
    if (this.needsDraw) this.draw(s.project, t, s.previewScale);
  };

  /** Make sure the right elements exist and are at the right time. */
  private sync(p: Project, t: number, realtime: boolean, rate: number) {
    const audible = audibleTracks(p);
    const wantVideo = new Set<string>();
    const wantAudio = new Set<string>();
    const hiddenTracks = new Set(p.tracks.filter((tr) => tr.hidden).map((tr) => tr.id));

    // Clips in a transition show a little before they start / after they end.
    const extStart = new Map<string, number>();
    const extEnd = new Map<string, number>();
    for (const w of projectTransitions(p)) {
      extStart.set(w.b.id, w.t0);
      extEnd.set(w.a.id, w.t1);
    }
    const ahead = new Map<string, number>();
    for (const c of p.clips) {
      const end = extEnd.get(c.id) ?? clipEnd(c);
      const begin = extStart.get(c.id) ?? c.start;
      const near = begin < t + PRELOAD_AHEAD && end > t - 0.05;
      if (!near) continue;
      if (begin > t) {
        const n = (ahead.get(c.trackId) ?? 0) + 1;
        ahead.set(c.trackId, n);
        if (n > MAX_AHEAD_PER_TRACK) continue;
      }
      const m = findMedia(p, c.mediaId);
      if (!m || m.missing) continue;
      const track = p.tracks.find((tr) => tr.id === c.trackId);
      if (!track) continue;
      const active = begin <= t && end > t;
      if (track.kind === 'video' && m.kind === 'video' && !hiddenTracks.has(track.id)) {
        wantVideo.add(c.id);
        this.syncVideo(c, m, t, active, realtime, rate);
      } else if (track.kind === 'audio' && m.hasAudio && audible.has(track.id) && !(c.ramp && c.ramp.length >= 2)) {
        wantAudio.add(c.id);
        this.syncAudio(c, m, t, active, realtime && Math.abs(rate) <= 4);
      }
    }
    for (const [id, slot] of this.videos) if (!wantVideo.has(id)) this.releaseVideo(id, slot);
    for (const [id, slot] of this.audios) if (!wantAudio.has(id)) this.releaseAudio(id, slot);
  }

  private syncVideo(c: Clip, m: MediaItem, t: number, active: boolean, realtime: boolean, rate: number) {
    const src = previewPath(m);
    let slot = this.videos.get(c.id);
    if (!slot || slot.path !== src) {
      if (slot) this.releaseVideo(c.id, slot);
      const el = document.createElement('video');
      el.muted = true;
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.playsInline = true;
      el.src = mediaUrl(src);
      el.addEventListener('seeked', () => (this.needsDraw = true));
      el.addEventListener('loadeddata', () => (this.needsDraw = true));
      slot = { el, path: src };
      this.videos.set(c.id, slot);
      el.currentTime = active ? sourceTime(c, t, m) : c.in;
    }
    const el = slot.el;
    const want = active ? sourceTime(c, t, m) : c.in;
    const frame = 1 / (m.fps || 30);
    if (active && realtime) {
      el.playbackRate = Math.min(16, Math.max(0.0625, rate * speedAt(c, t)));
      if (el.paused) {
        // A parked clip is already on its first frame: only seek if it is really somewhere else,
        // otherwise starting it would throw away the decoded frame and flash.
        if (Math.abs(el.currentTime - want) > DRIFT) el.currentTime = want;
        el.play().catch(() => {});
      } else if (Math.abs(el.currentTime - want) > DRIFT * Math.max(1, rate * speedAt(c, t))) {
        el.currentTime = want;
      }
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - want) > frame / 2 && !el.seeking) el.currentTime = want;
    }
  }

  private syncAudio(c: Clip, m: MediaItem, t: number, active: boolean, realtime: boolean) {
    const src = m.kind === 'video' ? previewPath(m) : m.path;
    let slot = this.audios.get(c.id);
    if (!slot || slot.path !== src) {
      if (slot) this.releaseAudio(c.id, slot);
      const el = document.createElement('audio');
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.src = mediaUrl(src);
      let gain: GainNode | null = null;
      if (this.audioCtx) {
        try {
          const node = this.audioCtx.createMediaElementSource(el);
          gain = this.audioCtx.createGain();
          node.connect(gain).connect(this.audioCtx.destination);
        } catch {
          gain = null;
        }
      }
      slot = { el, path: src, gain };
      this.audios.set(c.id, slot);
      el.currentTime = active ? sourceTime(c, t) : c.in;
    }
    const el = slot.el;
    const level = Math.max(0, valueAt(c, 'volume', t)) * clipAlpha({ ...c, opacity: 1 }, t);
    if (slot.gain) slot.gain.gain.value = level;
    else el.volume = Math.min(1, level);
    const want = active ? sourceTime(c, t) : c.in;
    if (active && realtime) {
      el.playbackRate = Math.min(16, Math.max(0.0625, this.rate * (c.speed ?? 1)));
      if (el.paused) {
        if (Math.abs(el.currentTime - want) > DRIFT) el.currentTime = want;
        el.play().catch(() => {});
      } else if (Math.abs(el.currentTime - want) > DRIFT * Math.max(1, this.rate)) {
        el.currentTime = want;
      }
    } else {
      if (!el.paused) el.pause();
      if (!active && Math.abs(el.currentTime - want) > 0.05) el.currentTime = want;
    }
  }

  private releaseVideo(id: string, slot: VideoSlot) {
    slot.el.pause();
    slot.el.removeAttribute('src');
    slot.el.load();
    this.videos.delete(id);
  }

  private releaseAudio(id: string, slot: AudioSlot) {
    slot.el.pause();
    slot.el.removeAttribute('src');
    slot.el.load();
    slot.gain?.disconnect();
    this.audios.delete(id);
  }

  private offscreens: HTMLCanvasElement[] = [];
  private offscreen(i: number, w: number, h: number) {
    const c = (this.offscreens[i] = this.offscreens[i] ?? document.createElement('canvas'));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    } else c.getContext('2d')!.clearRect(0, 0, w, h);
    return c;
  }

  /** Draw one media clip at time t (also past its edges, for transitions). */
  private drawLayer(ctx: CanvasRenderingContext2D, p: Project, c0: Clip, t: number, k: number) {
    const c = resolveClip(c0, t);
    const m = findMedia(p, c.mediaId);
    if (!m || m.missing) return;
    const tt = Math.min(Math.max(t, c.start), clipEnd(c) - 1e-3); // fades use the clip's own range
    if (m.kind === 'image') {
      const img = cachedImage(m.path, () => (this.needsDraw = true));
      if (img.complete && img.naturalWidth) drawClip(ctx, img, img.naturalWidth, img.naturalHeight, c, tt, p.width, p.height, k);
    } else if (m.kind === 'video') {
      const slot = this.videos.get(c0.id);
      if (slot && slot.el.readyState >= 2 && !slot.el.seeking) drawClip(ctx, slot.el, slot.el.videoWidth, slot.el.videoHeight, c, tt, p.width, p.height, k);
      else this.needsDraw = true; // try again next frame
    }
  }

  private draw(p: Project, t: number, k: number) {
    const canvas = this.canvas;
    const ctx = this.ctx;
    if (!canvas || !ctx) return;
    const w = Math.round(p.width * k);
    const h = Math.round(p.height * k);
    // what to draw, bottom track first: a clip, or a transition between two clips
    const windows = projectTransitions(p);
    const items: ({ c: Clip } | { w: TransitionWindow })[] = [];
    for (const tr of p.tracks.filter((x) => x.kind === 'video' && !x.hidden).reverse()) {
      const w = windows.find((x) => x.b.trackId === tr.id && t >= x.t0 && t < x.t1);
      if (w) items.push({ w });
      else {
        const c = videoLayersAt(p, t).find((x) => x.trackId === tr.id);
        if (c) items.push({ c });
      }
    }
    const layers = items.flatMap((i) => ('c' in i ? [i.c] : [i.w.a, i.w.b]));
    const notReady = layers.some((c) => {
      const m = findMedia(p, c.mediaId);
      if (!m || m.missing || m.kind !== 'video') return false;
      const slot = this.videos.get(c.id);
      return !slot || slot.el.readyState < 2 || slot.el.seeking;
    });
    const sized = canvas.width === w && canvas.height === h;
    // Paused (scrubbing): keep the last frame until the new one is decoded. Playing: briefly.
    const hold = getState().playing ? HOLD_FRAME_MS : Infinity;
    if (notReady && sized && performance.now() - this.lastGoodDraw < hold) {
      // Keep the previous frame on screen for a moment instead of flashing black.
      this.needsDraw = true;
      if (getState().playing) this.heldFrames++;
      return;
    }
    this.needsDraw = false;
    if (!notReady) this.lastGoodDraw = performance.now();
    if (!sized) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    for (const item of items) {
      if ('w' in item) {
        // draw both clips on their own canvases, then combine them
        const { a, b, type, d, t0 } = item.w;
        const A = this.offscreen(0, w, h);
        const B = this.offscreen(1, w, h);
        this.drawLayer(A.getContext('2d')!, p, a, t, k);
        this.drawLayer(B.getContext('2d')!, p, b, t, k);
        drawTransition(ctx, A, B, type, Math.min(1, Math.max(0, (t - t0) / d)), w, h);
        continue;
      }
      const c0 = item.c;
      if (c0.text) {
        drawText(ctx, resolveClip(c0, t), t, p.width, p.height, k);
        continue;
      }
      if (c0.effect) {
        drawEffect(ctx, resolveClip(c0, t), p.width, p.height, k);
        continue;
      }
      this.drawLayer(ctx, p, c0, t, k);
    }
    if (p.captions?.enabled) {
      const page = pageAt(projectPages(p), t);
      if (page) drawCaption(ctx, page, p.captions.style, t, p.width, p.height, k);
    }
  }
}

export const engine = new PlaybackEngine();

// Redraw whenever the project changes (edits, undo, hiding tracks...).
useStore.subscribe((s, prev) => {
  if (s.project !== prev.project || s.previewScale !== prev.previewScale || s.useProxies !== prev.useProxies) engine.requestDraw();
});
