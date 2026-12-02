import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore, getState } from '../store';
import type { Clip, MediaItem, Project, Track } from '../model/types';
import { clipEnd, clipDuration, speedAt, srcAt, timeAtSrc } from '../model/types';
import {
  addTrack, findClip, findMedia, moveClips, placeMedia, projectDuration, removeTrack, rippleTrim as rippleTrimOp, snap, snapPoints, splitAt, trimClip, withLinked,
} from '../model/ops';
import { cachedImage, loadPeaks, peaksReady } from '../lib/media';
import { clamp, shortTime, snapToFrame } from '../lib/format';
import { importPaths, splitAtPlayhead, deleteSelection, closeGapsOnSelectedTracks, addBlurBoxAtPlayhead, addTextAtPlayhead, restorePiece } from '../actions';
import { TEXT_TEMPLATES } from '../lib/text';
import { MEDIA_DRAG_TYPE, PIECE_DRAG_TYPE } from './MediaBin';
import { projectPages } from '../lib/captions';
import { keyframeTimes } from '../model/anim';
import { projectTransitions, transitionLabel } from '../lib/transitions';

const CAP_LANE_H = 27;

const RULER_H = 28;
const SNAP_PX = 8;
/** Peak level (0..255, square root scale) below which audio counts as quiet: about -35 dB. */
const QUIET_LEVEL = Math.round(Math.sqrt(Math.pow(10, -35 / 20)) * 255);

// ---------- clip drawing ----------

interface ClipViewProps {
  clip: Clip;
  media: MediaItem | undefined;
  kind: 'video' | 'audio';
  zoom: number;
  scrollX: number;
  viewW: number;
  height: number;
  selected: boolean;
  onPointerDown: (e: React.PointerEvent, clip: Clip, mode: 'move' | 'l' | 'r') => void;
}

const ClipView = memo(function ClipView({ clip, media, kind, zoom, scrollX, viewW, height, selected, onPointerDown }: ClipViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [, force] = useState(0);
  const left = clip.start * zoom - scrollX;
  const width = Math.max(2, clipDuration(clip) * zoom);
  const x0 = Math.max(0, -left);
  const x1 = Math.min(width, viewW - left);
  const drawW = Math.max(0, Math.ceil(x1 - x0));
  const h = height - 4;
  const peaksPath = kind === 'audio' ? media?.peaks : undefined;

  useEffect(() => {
    if (peaksPath && !peaksReady.has(peaksPath)) {
      loadPeaks(peaksPath).then((pk) => {
        if (pk) {
          peaksReady.set(peaksPath, pk);
          force((n) => n + 1);
        }
      });
    }
  }, [peaksPath]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !media || drawW <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.ceil(drawW * dpr);
    c.height = Math.ceil(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, drawW, h);
    const srcAtPx = (px: number) => srcAt(clip, clip.start + (x0 + px) / zoom); // source time at a canvas x

    if (kind === 'video' && media.kind === 'video' && media.filmstrip) {
      const fs = media.filmstrip;
      const img = cachedImage(fs.sprite, () => force((n) => n + 1));
      if (img.complete && img.naturalWidth) {
        const tileH = h;
        const tileW = (fs.frameWidth / fs.frameHeight) * tileH;
        // tiles are anchored to the clip so they don't swim while scrolling
        const first = Math.floor(x0 / tileW);
        for (let i = first; i * tileW < x0 + drawW; i++) {
          const px = i * tileW - x0;
          const t = srcAt(clip, clip.start + (i * tileW + tileW / 2) / zoom);
          const f = clamp(Math.floor(t / fs.interval), 0, fs.count - 1);
          g.drawImage(img, f * fs.frameWidth, 0, fs.frameWidth, fs.frameHeight, px, 0, tileW, tileH);
        }
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(0, 0, drawW, h);
      }
    } else if (kind === 'video' && media.thumb) {
      const img = cachedImage(media.thumb, () => force((n) => n + 1));
      if (img.complete && img.naturalWidth) {
        const tileW = (img.naturalWidth / img.naturalHeight) * h;
        const first = Math.floor(x0 / tileW);
        for (let i = first; i * tileW < x0 + drawW; i++) g.drawImage(img, i * tileW - x0, 0, tileW, h);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(0, 0, drawW, h);
      }
    }

    if (kind === 'audio' && peaksPath) {
      const pk = peaksReady.get(peaksPath);
      if (pk) {
        const gainScale = Math.min(1.6, Math.sqrt(Math.max(0, clip.volume)));
        const mid = h / 2;
        const quiet: boolean[] = new Array(drawW);
        g.fillStyle = '#4fd1c5';
        for (let x = 0; x < drawW; x++) {
          const a = Math.floor(srcAtPx(x) * pk.rate);
          const b = Math.max(a + 1, Math.floor(srcAtPx(x + 1) * pk.rate));
          let m = 0;
          for (let i = Math.max(0, a); i < Math.min(b, pk.data.length); i++) if (pk.data[i] > m) m = pk.data[i];
          quiet[x] = m < QUIET_LEVEL;
          const bh = Math.max(1, (m / 255) * (h - 4) * gainScale);
          g.fillRect(x, mid - bh / 2, 1, bh);
        }
        // Shade stretches of at least half a second that are quiet (dead space).
        const minRun = Math.max(2, 0.5 * zoom);
        g.fillStyle = 'rgba(255, 211, 77, 0.14)';
        let run = -1;
        for (let x = 0; x <= drawW; x++) {
          if (x < drawW && quiet[x]) {
            if (run < 0) run = x;
          } else if (run >= 0) {
            if (x - run >= minRun) g.fillRect(run, 0, x - run, h);
            run = -1;
          }
        }
      }
    }

    if (media.kind === 'image') {
      const img = cachedImage(media.thumb || media.path, () => force((n) => n + 1));
      if (img.complete && img.naturalWidth) {
        const tileW = (img.naturalWidth / img.naturalHeight) * h;
        const first = Math.floor(x0 / tileW);
        for (let i = first; i * tileW < x0 + drawW; i++) g.drawImage(img, i * tileW - x0, 0, tileW, h);
        g.fillStyle = 'rgba(0,0,0,0.3)';
        g.fillRect(0, 0, drawW, h);
      }
    }

    // Beat ticks
    if (media.beats?.length) {
      g.fillStyle = 'rgba(255, 211, 77, 0.85)';
      for (const b of media.beats) {
        const bx = (timeAtSrc(clip, b) - clip.start) * zoom - x0;
        if (bx >= 0 && bx <= drawW) g.fillRect(Math.round(bx), 0, 1, h);
      }
    }

    // Speed ramp curve (log scale, middle line = normal speed)
    if (clip.ramp && clip.ramp.length >= 2) {
      g.strokeStyle = '#ffd34d';
      g.lineWidth = 1.5;
      g.beginPath();
      for (let x = 0; x <= drawW; x += 2) {
        const v = speedAt(clip, clip.start + (x0 + x) / zoom);
        const y = h / 2 - (Math.log2(v) / 3) * (h / 2 - 3);
        if (x) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.stroke();
      g.lineWidth = 1;
    }

    // Fade ramps
    g.strokeStyle = 'rgba(255,255,255,0.8)';
    g.fillStyle = 'rgba(0,0,0,0.35)';
    if (clip.fadeIn > 0) {
      const fx = clip.fadeIn * zoom - x0;
      g.beginPath();
      g.moveTo(-x0, h);
      g.lineTo(fx, 0);
      g.lineTo(-x0, 0);
      g.closePath();
      g.fill();
    }
    if (clip.fadeOut > 0) {
      const sx = width - clip.fadeOut * zoom - x0;
      g.beginPath();
      g.moveTo(sx, 0);
      g.lineTo(width - x0, h);
      g.lineTo(width - x0, 0);
      g.closePath();
      g.fill();
    }
  });

  if (left > viewW || left + width < 0) return null;
  const mediaKind = media?.kind ?? 'video';
  const isFx = !!clip.effect || !!clip.text;
  const cls = `clip ${clip.text ? 'textclip' : isFx ? 'effect' : kind === 'audio' ? 'audio' : mediaKind === 'image' ? 'image' : 'video'}${selected ? ' selected' : ''}${!isFx && (!media || media.missing) ? ' missing' : ''}`;
  const kfs = keyframeTimes(clip);
  const badges: string[] = [];
  if (clip.effect) badges.push(`${Math.round(clip.effect.w * 100)}×${Math.round(clip.effect.h * 100)}%`);
  else if (clip.text) badges.push(clip.text.font);
  else if (kind === 'video') {
    if (clip.frame === 'blur') badges.push('Blur fill');
    if (clip.frame === 'fill') badges.push('Fill');
    if (clip.scale !== 1) badges.push(`${Math.round(clip.scale * 100)}%`);
    if (clip.mirror) badges.push('Mirror');
    if (clip.rotation) badges.push(`${clip.rotation}°`);
  } else if (Math.abs(clip.volume - 1) > 0.01) badges.push(clip.volume === 0 ? 'Muted' : `${(20 * Math.log10(clip.volume)).toFixed(1)} dB`);
  if (clip.ramp && clip.ramp.length >= 2) badges.push('Ramp');
  else if (clip.speed && Math.abs(clip.speed - 1) > 1e-3) badges.push(`${Math.round(clip.speed * 100) / 100}×`);
  if (clip.reversedFrom) badges.push('Reversed');
  if (clip.stabilizedFrom) badges.push('Stable');
  if (clip.enhancedFrom) badges.push('Enhanced');
  if (clip.cutoutFrom) badges.push(clip.cutoutFrom.settings.mode === 'ai' ? 'Cutout' : 'Keyed');
  if (clip.look) badges.push('Color');
  if (clip.fx && Object.values(clip.fx).some((v) => (v ?? 0) > 0)) badges.push('FX');
  if (clip.mask) badges.push('Mask');
  if (clip.blend && clip.blend !== 'normal') badges.push(clip.blend);
  if (clip.linkId) badges.push('🔗');

  return (
    <div className={cls} style={{ left, width, ...(clip.labelColor ? { borderColor: clip.labelColor, boxShadow: `inset 0 3px 0 ${clip.labelColor}` } : {}) }} onPointerDown={(e) => onPointerDown(e, clip, 'move')}>
      {drawW > 0 && <canvas ref={canvasRef} style={{ left: x0, width: drawW }} />}
      {width > 30 && <div className="label" style={{ left: Math.max(5, x0 + 5) }}>{clip.text ? `T ${clip.text.text.split('\n')[0]}` : isFx ? (clip.effect!.type === 'blur' ? '◫ Blur box' : '▦ Pixelate box') : media?.name ?? 'Missing media'}</div>}
      {kfs.map((kt) => {
        const kx = (kt - clip.start) * zoom;
        return kx >= 0 && kx <= width ? <span key={kt} className="kf-dot" style={{ left: kx }} /> : null;
      })}
      {width > 60 && badges.length > 0 && (
        <div className="badges">{badges.map((b) => <span key={b}>{b}</span>)}</div>
      )}
      <div className="handle l" onPointerDown={(e) => { e.stopPropagation(); onPointerDown(e, clip, 'l'); }} />
      <div className="handle r" onPointerDown={(e) => { e.stopPropagation(); onPointerDown(e, clip, 'r'); }} />
    </div>
  );
});

/** Text button with templates (titles, lower thirds, sponsor credits...). */
function TextMenu() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <span style={{ position: 'relative' }}>
      <button className="icon" title="Add text at the playhead (T)" onClick={() => setOpen(!open)}>T Text ▾</button>
      {open && (
        <div className="context-menu" style={{ position: 'absolute', top: '100%', left: 0, bottom: 'auto' }} onPointerDown={(e) => e.stopPropagation()}>
          {TEXT_TEMPLATES.map((t) => (
            <button key={t.name} onClick={() => { addTextAtPlayhead(t.name); setOpen(false); }}>{t.name}</button>
          ))}
        </div>
      )}
    </span>
  );
}

// ---------- ruler ----------

function Ruler({ zoom, scrollX, viewW, fps, inPoint, outPoint, markers, onScrub }: {
  zoom: number; scrollX: number; viewW: number; fps: number; inPoint: number | null; outPoint: number | null;
  markers: Project['markers']; onScrub: (e: React.PointerEvent) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || viewW <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = viewW * dpr;
    c.height = RULER_H * dpr;
    c.style.width = `${viewW}px`;
    c.style.height = `${RULER_H}px`;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, viewW, RULER_H);
    if (inPoint != null || outPoint != null) {
      const a = (inPoint ?? 0) * zoom - scrollX;
      const b = (outPoint ?? 1e9) * zoom - scrollX;
      g.fillStyle = 'rgba(225,29,46,0.22)';
      g.fillRect(Math.max(0, a), 0, Math.min(viewW, b) - Math.max(0, a), RULER_H);
    }
    // pick a label spacing of at least ~80px
    const steps = [1 / fps, 2 / fps, 5 / fps, 10 / fps, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
    const major = steps.find((s) => s * zoom >= 80) ?? 3600;
    const minor = major / 5;
    const start = Math.floor(scrollX / zoom / minor) * minor;
    g.strokeStyle = '#3a3a42';
    g.fillStyle = '#9b9ba3';
    g.font = '10px Segoe UI, sans-serif';
    g.beginPath();
    for (let t = start; t * zoom - scrollX < viewW; t += minor) {
      const x = Math.round(t * zoom - scrollX) + 0.5;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      g.moveTo(x, isMajor ? 12 : 20);
      g.lineTo(x, RULER_H);
      if (isMajor) {
        const label = major < 1 ? `${shortTime(t)}:${String(Math.round((t % 1) * fps)).padStart(2, '0')}` : shortTime(t);
        g.fillText(label, x + 3, 10);
      }
    }
    g.stroke();
    for (const m of markers) {
      const x = m.time * zoom - scrollX;
      if (x < -6 || x > viewW + 6) continue;
      g.fillStyle = m.color;
      g.beginPath();
      g.moveTo(x - 5, 14);
      g.lineTo(x + 5, 14);
      g.lineTo(x, 22);
      g.closePath();
      g.fill();
    }
  }, [zoom, scrollX, viewW, fps, inPoint, outPoint, markers]);
  return (
    <div className="tl-ruler" onPointerDown={onScrub}>
      <canvas ref={ref} />
    </div>
  );
}

// ---------- track headers ----------

function TrackHead({ t, onlyOne }: { t: Track; onlyOne: boolean }) {
  const edit = useStore((s) => s.edit);
  const toggle = (k: 'muted' | 'hidden' | 'locked' | 'solo') => edit((p) => {
    const x = p.tracks.find((y) => y.id === t.id);
    if (x) x[k] = !x[k];
  });
  return (
    <div className={`tl-head ${t.kind}`} style={{ height: t.height }}>
      <span className="name">{t.name}</span>
      {t.kind === 'video' ? (
        <button className={t.hidden ? 'on' : ''} title="Hide track" onClick={() => toggle('hidden')}>{t.hidden ? '◌' : '◉'}</button>
      ) : (
        <>
          <button className={t.muted ? 'on' : ''} title="Mute track" onClick={() => toggle('muted')}>M</button>
          <button className={t.solo ? 'on' : ''} title="Solo track" onClick={() => toggle('solo')}>S</button>
        </>
      )}
      <button className={t.locked ? 'on' : ''} title="Lock track" onClick={() => toggle('locked')}>{t.locked ? '🔒' : '🔓'}</button>
      <button title="Make track taller" onClick={() => edit((p) => { const x = p.tracks.find((y) => y.id === t.id); if (x) x.height = x.height >= 140 ? 44 : x.height + 32; })}>↕</button>
      {!onlyOne && <button title="Remove track" onClick={() => { if (confirm(`Remove track ${t.name} and its clips?`)) edit((p) => removeTrack(p, t.id)); }}>✕</button>}
    </div>
  );
}

// ---------- timeline ----------

interface Drag {
  mode: 'move' | 'l' | 'r';
  ripple: boolean;
  clipId: string;
  startX: number;
  startY: number;
  started: boolean;
  ids: string[];
  base: Project;
}

export default function Timeline() {
  const project = useStore((s) => s.project);
  const zoom = useStore((s) => s.zoom);
  const scrollX = useStore((s) => s.scrollX);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const selection = useStore((s) => s.selection);
  const tool = useStore((s) => s.tool);
  const snapping = useStore((s) => s.snapping);
  const rippleTrim = useStore((s) => s.rippleTrim);
  const inPoint = useStore((s) => s.inPoint);
  const outPoint = useStore((s) => s.outPoint);
  const deadPreview = useStore((s) => s.deadPreview);
  const st = useStore.getState;

  const mainRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headsRef = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(800);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const [razorX, setRazorX] = useState<number | null>(null);
  const [dropTrack, setDropTrack] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);

  const duration = projectDuration(project);
  const capPages = project.captions?.enabled ? projectPages(project) : [];
  const showCaps = !!project.captions?.enabled;
  const contentW = Math.max(viewW, (duration + 30) * zoom);
  const selected = new Set(selection);

  useLayoutEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    setViewW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Fit to window (Shift+Z)
  useEffect(() => {
    const fit = () => {
      const d = projectDuration(getState().project);
      getState().setZoom(d > 0 ? (viewW * 0.95) / d : 60);
      getState().setScrollX(0);
    };
    window.addEventListener('crimson:fit', fit);
    return () => window.removeEventListener('crimson:fit', fit);
  }, [viewW]);

  // Keep the playhead in view while playing
  useEffect(() => {
    if (!playing) return;
    const x = playhead * zoom - scrollX;
    if (x > viewW - 40 || x < 0) getState().setScrollX(playhead * zoom - 40);
  }, [playhead, playing, zoom, scrollX, viewW]);

  const timeAt = useCallback((clientX: number) => {
    const r = mainRef.current!.getBoundingClientRect();
    return Math.max(0, (clientX - r.left + getState().scrollX) / getState().zoom);
  }, []);

  /** Which track row is under a screen y position. */
  const trackAt = useCallback((clientY: number): Track | undefined => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const r = el.getBoundingClientRect();
    const p0 = getState().project;
    let y = clientY - r.top + el.scrollTop - (p0.captions?.enabled ? CAP_LANE_H : 0);
    for (const t of p0.tracks) {
      if (y < t.height) return t;
      y -= t.height;
    }
    return undefined;
  }, []);

  // ----- scrubbing -----
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const set = () => getState().setPlayhead(snapToFrame(timeAt(e.clientX), getState().project.fps));
    set();
    const move = (ev: PointerEvent) => getState().setPlayhead(snapToFrame(timeAt(ev.clientX), getState().project.fps));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ----- clip dragging, trimming and razor -----
  const onClipDown = useCallback((e: React.PointerEvent, clip: Clip, mode: 'move' | 'l' | 'r') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = getState();
    const track = s.project.tracks.find((t) => t.id === clip.trackId);
    if (s.tool === 'razor' && mode === 'move') {
      let t = snapToFrame(timeAt(e.clientX), s.project.fps);
      if (Math.abs(t - s.playhead) * s.zoom < SNAP_PX) t = s.playhead;
      if (!track?.locked) s.edit((p) => splitAt(p, t, [clip.id]));
      return;
    }
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    let ids = s.selection;
    if (additive) {
      s.select([clip.id], true);
      ids = getState().selection;
    } else if (!s.selection.includes(clip.id)) {
      s.select([clip.id]);
      ids = [clip.id];
    }
    if (track?.locked) return;
    drag.current = { mode, ripple: s.rippleTrim !== e.altKey, clipId: clip.id, startX: e.clientX, startY: e.clientY, started: false, ids: mode === 'move' ? ids : [clip.id], base: s.project };

    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.started) {
        if (Math.abs(ev.clientX - d.startX) < 3 && Math.abs(ev.clientY - d.startY) < 3) return;
        d.started = true;
        getState().beginGesture();
      }
      const gs = getState();
      const base = d.base;
      const c0 = findClip(base, d.clipId);
      if (!c0) return;
      const fps = base.fps;
      const thr = SNAP_PX / gs.zoom;
      const moving = withLinked(base, d.ids);
      const pts = gs.snapping ? snapPoints(base, moving, gs.playhead, [gs.inPoint, gs.outPoint].filter((x): x is number => x != null)) : [];
      if (d.mode === 'move') {
        let dt = snapToFrame((ev.clientX - d.startX) / gs.zoom, fps);
        let line: number | null = null;
        if (gs.snapping) {
          const s1 = snap(c0.start + dt, pts, thr);
          const s2 = snap(clipEnd(c0) + dt, pts, thr);
          if (s1 != null && (s2 == null || Math.abs(s1 - c0.start - dt) <= Math.abs(s2 - clipEnd(c0) - dt))) {
            dt = s1 - c0.start;
            line = s1;
          } else if (s2 != null) {
            dt = s2 - clipEnd(c0);
            line = s2;
          }
        }
        // vertical: move to another track of the same kind
        const from = base.tracks.find((t) => t.id === c0.trackId)!;
        const over = trackAt(ev.clientY);
        let trackDelta = 0;
        if (over && over.kind === from.kind) {
          const list = base.tracks.filter((t) => t.kind === from.kind);
          trackDelta = list.findIndex((t) => t.id === over.id) - list.findIndex((t) => t.id === from.id);
        }
        setSnapLine(line);
        gs.gestureEdit((p) => moveClips(p, d.ids, dt, trackDelta, d.clipId));
      } else {
        let t = snapToFrame(timeAt(ev.clientX), fps);
        let line: number | null = null;
        if (gs.snapping) {
          const sp = snap(t, pts, thr);
          if (sp != null) {
            t = sp;
            line = sp;
          }
        }
        setSnapLine(line);
        const edge = d.mode === 'l' ? 'start' : 'end';
        gs.gestureEdit((p) => (d.ripple ? rippleTrimOp(p, d.clipId, edge, t) : trimClip(p, d.clipId, edge, t)));
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = drag.current;
      drag.current = null;
      setSnapLine(null);
      if (d?.started) getState().endGesture(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [timeAt, trackAt]);

  // ----- wheel: scroll and zoom -----
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const s = getState();
      if (e.ctrlKey || e.altKey) {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        const px = e.clientX - r.left;
        const t = (px + s.scrollX) / s.zoom;
        s.setZoom(s.zoom * Math.pow(1.0015, -e.deltaY), t, px);
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        s.setScrollX(s.scrollX + (e.shiftKey ? e.deltaY : e.deltaX));
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  // ----- dropping media onto tracks -----
  const onDragOver = (e: React.DragEvent, t: Track) => {
    if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) || e.dataTransfer.types.includes(PIECE_DRAG_TYPE) || e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setDropTrack(t.id);
    }
  };
  const onDrop = (e: React.DragEvent, t: Track) => {
    e.preventDefault();
    setDropTrack(null);
    const time = snapToFrame(timeAt(e.clientX), project.fps);
    const piece = e.dataTransfer.getData(PIECE_DRAG_TYPE);
    if (piece) {
      restorePiece(piece, time);
      return;
    }
    const id = e.dataTransfer.getData(MEDIA_DRAG_TYPE);
    if (id) {
      const s = getState();
      let ids: string[] = [];
      s.edit((p) => {
        const m = findMedia(p, id);
        if (m) ids = placeMedia(p, m, t.id, time);
      });
      s.set('selection', ids);
    } else if (e.dataTransfer.files.length) {
      const paths = [...e.dataTransfer.files].map((f) => window.crimson.pathForFile(f)).filter(Boolean);
      importPaths(paths, { trackId: t.id, time });
    }
  };

  const onEmptyDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    getState().set('selection', []);
    scrub(e);
  };

  const videoCount = project.tracks.filter((t) => t.kind === 'video').length;
  const audioCount = project.tracks.length - videoCount;
  const px = (t: number) => t * zoom - scrollX;
  const thumbW = Math.max(20, (viewW / contentW) * viewW);
  const thumbX = (scrollX / Math.max(1, contentW - viewW)) * (viewW - thumbW);

  return (
    <div className={`timeline${tool === 'razor' ? ' razor' : ''}`}>
      <div className="tl-toolbar">
        <button className={`icon${tool === 'select' ? ' active' : ''}`} title="Selection tool (V)" onClick={() => st().setTool('select')}>➤ Select</button>
        <button className={`icon${tool === 'razor' ? ' active' : ''}`} title="Razor tool (C)" onClick={() => st().setTool('razor')}>✂ Razor</button>
        <span className="sep" />
        <button className="icon" title="Split at playhead (S)" onClick={splitAtPlayhead}>Split</button>
        <button className="icon" title="Delete (Delete)" disabled={!selection.length} onClick={() => deleteSelection(false)}>Delete</button>
        <button className="icon" title="Ripple delete (Shift+Delete)" disabled={!selection.length} onClick={() => deleteSelection(true)}>Ripple delete</button>
        <button className="icon" title="Close gaps (Shift+G)" onClick={closeGapsOnSelectedTracks}>Close gaps</button>
        <span className="sep" />
        <button className="icon" title="Add a blur box at the playhead to hide sensitive info (B)" onClick={addBlurBoxAtPlayhead}>◫ Blur box</button>
        <TextMenu />
        <span className="sep" />
        <button className="icon" title="Undo (Ctrl+Z)" onClick={() => st().undo()}>↶</button>
        <button className="icon" title="Redo (Ctrl+Shift+Z)" onClick={() => st().redo()}>↷</button>
        <span className="spacer" />
        <button className={`icon${rippleTrim ? ' active' : ''}`} title="Ripple trim: dragging a clip edge pushes later clips instead of covering them. Hold Alt while dragging to do the opposite. (R)" onClick={() => st().set('rippleTrim', !rippleTrim)}>⇆ Ripple trim</button>
        <button className={`icon${snapping ? ' active' : ''}`} title="Snapping (N)" onClick={() => st().set('snapping', !snapping)}>🧲 Snap</button>
        <button className="icon" title="Zoom out (-)" onClick={() => st().setZoom(zoom / 1.4)}>−</button>
        <input type="range" style={{ width: 120 }} min={0} max={1} step={0.001} value={Math.log(zoom / 0.5) / Math.log(4000)}
          onChange={(e) => st().setZoom(0.5 * Math.pow(4000, Number(e.target.value)))} title="Zoom" />
        <button className="icon" title="Zoom in (=)" onClick={() => st().setZoom(zoom * 1.4)}>+</button>
        <button className="icon" title="Fit to window (Shift+Z)" onClick={() => window.dispatchEvent(new Event('crimson:fit'))}>Fit</button>
      </div>
      <div className="tl-body">
        <div className="tl-heads">
          <div className="tl-heads-inner" ref={headsRef}>
            {showCaps && <div className="tl-head caps" title="Subtitles (Ctrl+Shift+T)" onClick={() => st().set('dialog', 'subtitles')}>CC Subtitles</div>}
            {project.tracks.map((t) => (
              <TrackHead key={t.id} t={t} onlyOne={(t.kind === 'video' ? videoCount : audioCount) <= 1} />
            ))}
            <div className="tl-add">
              <button onClick={() => st().edit((p) => { addTrack(p, 'video'); })}>+ Video</button>
              <button onClick={() => st().edit((p) => { addTrack(p, 'audio'); })}>+ Audio</button>
            </div>
          </div>
        </div>
        <div className="tl-main" ref={mainRef}
          onPointerMove={(e) => {
            if (getState().tool !== 'razor') return;
            const r = mainRef.current!.getBoundingClientRect();
            setRazorX(e.clientX - r.left);
          }}
          onPointerLeave={() => setRazorX(null)}>
          <Ruler zoom={zoom} scrollX={scrollX} viewW={viewW} fps={project.fps} inPoint={inPoint} outPoint={outPoint} markers={project.markers} onScrub={scrub} />
          <div className="tl-scroll" ref={scrollRef}
            onScroll={(e) => { if (headsRef.current) headsRef.current.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`; }}>
            {showCaps && (
              <div className="tl-caplane" onPointerDown={onEmptyDown}>
                {capPages.map((pg, i) => {
                  const x = px(pg.start);
                  const w = (pg.end - pg.start) * zoom;
                  if (x > viewW || x + w < 0) return null;
                  return (
                    <div key={i} className="tl-cap" style={{ left: x, width: Math.max(2, w - 1) }} title={pg.words.map((ww) => ww.w).join(' ')}
                      onPointerDown={(e) => { e.stopPropagation(); getState().setPlayhead(pg.start); }}
                      onDoubleClick={() => st().set('dialog', 'subtitles')}>
                      {w > 24 ? pg.words.map((ww) => ww.w).join(' ') : ''}
                    </div>
                  );
                })}
              </div>
            )}
            {project.tracks.map((t) => (
              <div key={t.id} className={`tl-track${t.locked ? ' locked' : ''}${dropTrack === t.id ? ' drop' : ''}`} style={{ height: t.height }}
                onPointerDown={onEmptyDown}
                onDragOver={(e) => onDragOver(e, t)}
                onDragLeave={() => setDropTrack(null)}
                onDrop={(e) => onDrop(e, t)}>
                {projectTransitions(project).filter((w) => w.b.trackId === t.id).map((w) => (
                  <div key={`tr-${w.b.id}`} className="tl-tr" style={{ left: px(w.t0), width: Math.max(10, w.d * zoom) }} title={`${transitionLabel(w.type)} ${w.d.toFixed(2)}s`}
                    onPointerDown={(e) => { e.stopPropagation(); getState().select([w.b.id]); }}>⧓</div>
                ))}
                {project.clips.filter((c) => c.trackId === t.id).map((c) => (
                  <ClipView key={c.id} clip={c} media={findMedia(project, c.mediaId)} kind={t.kind} zoom={zoom} scrollX={scrollX}
                    viewW={viewW} height={t.height} selected={selected.has(c.id)} onPointerDown={onClipDown} />
                ))}
              </div>
            ))}
            <div style={{ height: 40 }} onPointerDown={onEmptyDown} />
          </div>
          {deadPreview?.map(([a, b], i) => (
            px(b) > 0 && px(a) < viewW ? <div key={i} className="tl-dead" style={{ left: px(a), width: Math.max(1, (b - a) * zoom), top: RULER_H, bottom: 12 }} /> : null
          ))}
          <div className="tl-playhead" style={{ left: px(playhead), bottom: 12 }} />
          {snapLine != null && <div className="tl-snapline" style={{ left: px(snapLine), top: RULER_H, bottom: 12 }} />}
          {tool === 'razor' && razorX != null && <div className="tl-razor-line" style={{ left: razorX, top: RULER_H, bottom: 12 }} />}
          <div className="tl-hscroll"
            onPointerDown={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const start = e.clientX;
              const startScroll = getState().scrollX;
              const onThumb = e.clientX - r.left >= thumbX && e.clientX - r.left <= thumbX + thumbW;
              if (!onThumb) {
                getState().setScrollX(((e.clientX - r.left - thumbW / 2) / (viewW - thumbW)) * (contentW - viewW));
                return;
              }
              const move = (ev: PointerEvent) => getState().setScrollX(startScroll + ((ev.clientX - start) / (viewW - thumbW)) * (contentW - viewW));
              const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}>
            <div className="thumb" style={{ left: thumbX, width: thumbW }} />
          </div>
        </div>
      </div>
    </div>
  );
}
