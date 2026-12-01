// Preview playback: keeps a small pool of <video>/<audio> elements in step with the timeline
// clock and draws the visible layers onto the preview canvas every frame.
import type { Clip, MediaItem, Project } from '../model/types';
import { clipEnd } from '../model/types';
import { audibleTracks, findMedia, projectDuration, videoLayersAt } from '../model/ops';
import { cachedImage, mediaUrl } from './media';
import { clipAlpha, drawClip } from './compose';
import { getState, useStore } from '../store';

const PRELOAD_AHEAD = 2; // seconds
const DRIFT = 0.12; // seconds before a playing element is re-synced

interface VideoSlot {
  el: HTMLVideoElement;
  path: string;
}
interface AudioSlot {
  el: HTMLAudioElement;
  path: string;
  gain: GainNode | null;
}

function sourceTime(c: Clip, t: number) {
  return c.in + (t - c.start);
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
  /** 1 = normal, 2/4 = fast forward, negative = reverse (from J/K/L). */
  rate = 1;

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

    for (const c of p.clips) {
      const end = clipEnd(c);
      const near = c.start < t + PRELOAD_AHEAD && end > t - 0.05;
      if (!near) continue;
      const m = findMedia(p, c.mediaId);
      if (!m || m.missing) continue;
      const track = p.tracks.find((tr) => tr.id === c.trackId);
      if (!track) continue;
      const active = c.start <= t && end > t;
      if (track.kind === 'video' && m.kind === 'video' && !hiddenTracks.has(track.id)) {
        wantVideo.add(c.id);
        this.syncVideo(c, m, t, active, realtime, rate);
      } else if (track.kind === 'audio' && m.hasAudio && audible.has(track.id)) {
        wantAudio.add(c.id);
        this.syncAudio(c, m, t, active, realtime && Math.abs(rate) <= 4);
      }
    }
    for (const [id, slot] of this.videos) if (!wantVideo.has(id)) this.releaseVideo(id, slot);
    for (const [id, slot] of this.audios) if (!wantAudio.has(id)) this.releaseAudio(id, slot);
  }

  private syncVideo(c: Clip, m: MediaItem, t: number, active: boolean, realtime: boolean, rate: number) {
    let slot = this.videos.get(c.id);
    if (!slot || slot.path !== m.path) {
      if (slot) this.releaseVideo(c.id, slot);
      const el = document.createElement('video');
      el.muted = true;
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.playsInline = true;
      el.src = mediaUrl(m.path);
      el.addEventListener('seeked', () => (this.needsDraw = true));
      el.addEventListener('loadeddata', () => (this.needsDraw = true));
      slot = { el, path: m.path };
      this.videos.set(c.id, slot);
      el.currentTime = active ? sourceTime(c, t) : c.in;
    }
    const el = slot.el;
    const want = active ? sourceTime(c, t) : c.in;
    if (active && realtime) {
      el.playbackRate = Math.min(4, Math.max(0.25, rate));
      if (el.paused) {
        el.currentTime = want;
        el.play().catch(() => {});
      } else if (Math.abs(el.currentTime - want) > DRIFT * Math.max(1, rate)) {
        el.currentTime = want;
      }
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - want) > 0.5 / 60 && !el.seeking) el.currentTime = want;
    }
  }

  private syncAudio(c: Clip, m: MediaItem, t: number, active: boolean, realtime: boolean) {
    let slot = this.audios.get(c.id);
    if (!slot || slot.path !== m.path) {
      if (slot) this.releaseAudio(c.id, slot);
      const el = document.createElement('audio');
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.src = mediaUrl(m.path);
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
      slot = { el, path: m.path, gain };
      this.audios.set(c.id, slot);
      el.currentTime = active ? sourceTime(c, t) : c.in;
    }
    const el = slot.el;
    const level = Math.max(0, c.volume) * clipAlpha({ ...c, opacity: 1 }, t);
    if (slot.gain) slot.gain.gain.value = level;
    else el.volume = Math.min(1, level);
    const want = active ? sourceTime(c, t) : c.in;
    if (active && realtime) {
      el.playbackRate = Math.min(4, Math.max(0.25, this.rate));
      if (el.paused) {
        el.currentTime = want;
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

  private draw(p: Project, t: number, k: number) {
    const canvas = this.canvas;
    const ctx = this.ctx;
    if (!canvas || !ctx) return;
    const w = Math.round(p.width * k);
    const h = Math.round(p.height * k);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    this.needsDraw = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    for (const c of videoLayersAt(p, t)) {
      const m = findMedia(p, c.mediaId);
      if (!m || m.missing) continue;
      if (m.kind === 'image') {
        const img = cachedImage(m.path, () => (this.needsDraw = true));
        if (img.complete && img.naturalWidth) drawClip(ctx, img, img.naturalWidth, img.naturalHeight, c, t, p.width, p.height, k);
      } else if (m.kind === 'video') {
        const slot = this.videos.get(c.id);
        if (slot && slot.el.readyState >= 2) drawClip(ctx, slot.el, slot.el.videoWidth, slot.el.videoHeight, c, t, p.width, p.height, k);
        else this.needsDraw = true; // try again next frame
      }
    }
  }
}

export const engine = new PlaybackEngine();

// Redraw whenever the project changes (edits, undo, hiding tracks...).
useStore.subscribe((s, prev) => {
  if (s.project !== prev.project || s.previewScale !== prev.previewScale) engine.requestDraw();
});
