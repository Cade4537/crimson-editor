// Transitions between two clips on the same track. Names are FFmpeg xfade transitions, which
// the exporter uses directly; the preview draws the same looks with the canvas.
import type { Clip, Project } from '../model/types';
import { clipDuration, clipEnd } from '../model/types';

export const TRANSITIONS: { id: string; label: string }[] = [
  { id: 'fade', label: 'Dissolve' },
  { id: 'fadeblack', label: 'Dip to black' },
  { id: 'fadewhite', label: 'Dip to white' },
  { id: 'slideleft', label: 'Push left' },
  { id: 'slideright', label: 'Push right' },
  { id: 'slideup', label: 'Push up' },
  { id: 'slidedown', label: 'Push down' },
  { id: 'wipeleft', label: 'Wipe left' },
  { id: 'wiperight', label: 'Wipe right' },
  { id: 'wipeup', label: 'Wipe up' },
  { id: 'wipedown', label: 'Wipe down' },
  { id: 'smoothleft', label: 'Soft wipe left' },
  { id: 'smoothright', label: 'Soft wipe right' },
  { id: 'circleopen', label: 'Circle open' },
  { id: 'circleclose', label: 'Circle close' },
  { id: 'radial', label: 'Clock' },
  { id: 'zoomin', label: 'Zoom in' },
  { id: 'hblur', label: 'Blur' },
  { id: 'pixelize', label: 'Pixelate' },
];

export const transitionLabel = (id: string) => TRANSITIONS.find((t) => t.id === id)?.label ?? id;

export interface TransitionWindow {
  a: Clip;
  b: Clip;
  type: string;
  d: number;
  t0: number;
  t1: number;
}

/** The clip that ends exactly where c starts on the same track, if any. */
export function previousClip(p: Project, c: Clip): Clip | undefined {
  const tol = 0.5 / p.fps;
  return p.clips.find((o) => o.id !== c.id && o.trackId === c.trackId && Math.abs(clipEnd(o) - c.start) <= tol && !o.effect);
}

/** Longest transition two clips allow (it overlaps both by half its length). */
export const maxTransition = (a: Clip, b: Clip) => Math.max(0.1, Math.min(clipDuration(a), clipDuration(b)));

/** Every active transition, centred on its cut. */
export function transitionWindows(p: Project): TransitionWindow[] {
  const out: TransitionWindow[] = [];
  for (const b of p.clips) {
    if (!b.transition || b.effect) continue;
    const a = previousClip(p, b);
    if (!a) continue;
    const d = Math.min(b.transition.duration, maxTransition(a, b));
    out.push({ a, b, type: b.transition.type, d, t0: b.start - d / 2, t1: b.start + d / 2 });
  }
  return out;
}

const cache = new WeakMap<Project, TransitionWindow[]>();
export function projectTransitions(p: Project): TransitionWindow[] {
  let w = cache.get(p);
  if (!w) {
    w = transitionWindows(p);
    cache.set(p, w);
  }
  return w;
}

let pixCanvas: HTMLCanvasElement | null = null;

/** Combine two full frame pictures (A outgoing, B incoming) at progress p (0..1). */
export function drawTransition(ctx: CanvasRenderingContext2D, A: CanvasImageSource, B: CanvasImageSource, type: string, p: number, w: number, h: number) {
  const draw = (img: CanvasImageSource, x = 0, y = 0, alpha = 1) => {
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, x, y, w, h);
    ctx.globalAlpha = 1;
  };
  const clipped = (img: CanvasImageSource, path: () => void) => {
    ctx.save();
    ctx.beginPath();
    path();
    ctx.clip();
    draw(img);
    ctx.restore();
  };
  const R = Math.hypot(w, h) / 2;
  ctx.save();
  switch (type) {
    case 'fadeblack':
    case 'fadewhite':
      ctx.fillStyle = type === 'fadeblack' ? '#000' : '#fff';
      ctx.fillRect(0, 0, w, h);
      if (p < 0.5) draw(A, 0, 0, 1 - p * 2);
      else draw(B, 0, 0, p * 2 - 1);
      break;
    case 'slideleft': draw(A, -w * p); draw(B, w * (1 - p)); break;
    case 'slideright': draw(A, w * p); draw(B, -w * (1 - p)); break;
    case 'slideup': draw(A, 0, -h * p); draw(B, 0, h * (1 - p)); break;
    case 'slidedown': draw(A, 0, h * p); draw(B, 0, -h * (1 - p)); break;
    case 'wipeleft': draw(A); clipped(B, () => ctx.rect(w * (1 - p), 0, w * p, h)); break;
    case 'wiperight': draw(A); clipped(B, () => ctx.rect(0, 0, w * p, h)); break;
    case 'wipeup': draw(A); clipped(B, () => ctx.rect(0, h * (1 - p), w, h * p)); break;
    case 'wipedown': draw(A); clipped(B, () => ctx.rect(0, 0, w, h * p)); break;
    case 'smoothleft':
    case 'smoothright': {
      draw(A);
      // soft edge: draw B in thin strips with rising opacity across a band
      const band = w * 0.25;
      const edge = type === 'smoothleft' ? w * (1 - p) * 1.25 - band / 2 : w * p * 1.25 - band;
      const steps = 16;
      for (let i = 0; i < steps; i++) {
        const x0 = edge + (band * i) / steps;
        const alpha = type === 'smoothleft' ? (i + 1) / steps : 1 - i / steps;
        ctx.save();
        ctx.beginPath();
        if (type === 'smoothleft') ctx.rect(x0, 0, i === steps - 1 ? w : band / steps + 1, h);
        else ctx.rect(i === 0 ? -w : x0, 0, i === 0 ? w + x0 + band / steps + 1 : band / steps + 1, h);
        ctx.clip();
        draw(B, 0, 0, alpha);
        ctx.restore();
      }
      break;
    }
    case 'circleopen': draw(A); clipped(B, () => ctx.arc(w / 2, h / 2, R * p, 0, Math.PI * 2)); break;
    case 'circleclose': draw(B); clipped(A, () => ctx.arc(w / 2, h / 2, R * (1 - p), 0, Math.PI * 2)); break;
    case 'radial':
      draw(A);
      clipped(B, () => {
        ctx.moveTo(w / 2, h / 2);
        ctx.arc(w / 2, h / 2, R * 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
        ctx.closePath();
      });
      break;
    case 'zoomin': {
      draw(B);
      const z = 1 + p;
      ctx.globalAlpha = 1 - p;
      ctx.drawImage(A, (w - w * z) / 2, (h - h * z) / 2, w * z, h * z);
      break;
    }
    case 'hblur':
      ctx.filter = `blur(${Math.sin(Math.PI * p) * w * 0.02}px)`;
      draw(A);
      draw(B, 0, 0, p);
      break;
    case 'pixelize': {
      const src = p < 0.5 ? A : B;
      const block = Math.max(1, Math.sin(Math.PI * p) * w * 0.05);
      pixCanvas = pixCanvas ?? document.createElement('canvas');
      pixCanvas.width = Math.max(1, Math.round(w / block));
      pixCanvas.height = Math.max(1, Math.round(h / block));
      pixCanvas.getContext('2d')!.drawImage(src, 0, 0, pixCanvas.width, pixCanvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(pixCanvas, 0, 0, w, h);
      break;
    }
    default:
      draw(A);
      draw(B, 0, 0, p);
  }
  ctx.restore();
}
