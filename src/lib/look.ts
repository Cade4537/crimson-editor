// Color looks, clip effects, masks and blend modes. The preview applies these on the canvas;
// for export the renderer turns them into numbers and mask images (exportExtras) so FFmpeg uses
// exactly the same values.
import type { BlendMode, Clip, ClipFx, Look, MaskSpec } from '../model/types';

export const DEFAULT_LOOK: Look = { filter: null, intensity: 1, brightness: 1, contrast: 1, saturation: 1, temperature: 0 };

interface Preset {
  name: string;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  temperature?: number;
  sepia?: number;
}

export const FILTERS: Record<string, Preset> = {
  cinematic: { name: 'Cinematic', contrast: 1.18, saturation: 0.82, temperature: -0.25, brightness: 0.97 },
  vivid: { name: 'Vivid', contrast: 1.1, saturation: 1.45, brightness: 1.03 },
  warm: { name: 'Warm', temperature: 0.55, saturation: 1.08 },
  cool: { name: 'Cool', temperature: -0.55, saturation: 0.95 },
  vintage: { name: 'Vintage', sepia: 0.45, contrast: 0.9, brightness: 1.06, saturation: 0.9 },
  faded: { name: 'Faded', contrast: 0.78, brightness: 1.1, saturation: 0.75 },
  bw: { name: 'Black & white', saturation: 0, contrast: 1.12 },
  noir: { name: 'Noir', saturation: 0, contrast: 1.45, brightness: 0.9 },
  portrait: { name: 'Portrait', brightness: 1.05, saturation: 0.9, temperature: 0.2, contrast: 0.95 },
  food: { name: 'Food', saturation: 1.3, temperature: 0.35, brightness: 1.04, contrast: 1.05 },
};

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
type M3 = number[];
const mul = (a: M3, b: M3): M3 => {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
};
const saturate = (s: number): M3 => [
  0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
  0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
  0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
];
const sepia = (a: number): M3 => {
  const i = 1 - a;
  return [
    0.393 + 0.607 * i, 0.769 - 0.769 * i, 0.189 - 0.189 * i,
    0.349 - 0.349 * i, 0.686 + 0.314 * i, 0.168 - 0.168 * i,
    0.272 - 0.272 * i, 0.534 - 0.534 * i, 0.131 + 0.869 * i,
  ];
};
const diag = (r: number, g: number, b: number): M3 => [r, 0, 0, 0, g, 0, 0, 0, b];

/** Final color math for a clip: contrast first, then one 3x3 matrix. Null when unchanged. */
export function lookMath(look: Look | undefined): { contrast: number; matrix: M3 } | null {
  if (!look) return null;
  const p = look.filter ? FILTERS[look.filter] : undefined;
  const k = p ? look.intensity : 0;
  const brightness = mix(1, p?.brightness ?? 1, k) * look.brightness;
  const contrast = mix(1, p?.contrast ?? 1, k) * look.contrast;
  const saturation = mix(1, p?.saturation ?? 1, k) * look.saturation;
  const temperature = mix(0, p?.temperature ?? 0, k) + look.temperature;
  const sep = mix(0, p?.sepia ?? 0, k);
  let m = saturate(saturation);
  if (sep > 0) m = mul(sepia(sep), m);
  m = mul(diag(brightness, brightness, brightness), m);
  if (temperature) m = mul(diag(1 + 0.14 * temperature, 1 + 0.02 * temperature, 1 - 0.14 * temperature), m);
  const identity = Math.abs(contrast - 1) < 1e-3 && m.every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 1e-3);
  return identity ? null : { contrast, matrix: m.map((v) => Math.round(v * 10000) / 10000) };
}

// ---------- preview color filter (SVG filter referenced by the canvas) ----------

const svgIds = new Map<string, string>();
let svgRoot: SVGSVGElement | null = null;

/** A canvas filter string for a clip's look and blur (e.g. "url(#look3) blur(4px)"). */
export function canvasFilter(c: Clip, blurPx: number): string {
  const parts: string[] = [];
  const lm = lookMath(c.look);
  if (lm) {
    const key = JSON.stringify(lm);
    let id = svgIds.get(key);
    if (!id) {
      id = `look${svgIds.size + 1}`;
      svgIds.set(key, id);
      if (!svgRoot) {
        svgRoot = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svgRoot.setAttribute('width', '0');
        svgRoot.setAttribute('height', '0');
        svgRoot.style.position = 'absolute';
        document.body.appendChild(svgRoot);
      }
      const c0 = lm.contrast;
      const m = lm.matrix;
      const f = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
      f.setAttribute('id', id);
      f.setAttribute('color-interpolation-filters', 'sRGB');
      f.innerHTML =
        `<feComponentTransfer>${['R', 'G', 'B'].map((ch) => `<feFunc${ch} type="linear" slope="${c0}" intercept="${0.5 - 0.5 * c0}"/>`).join('')}</feComponentTransfer>` +
        `<feColorMatrix type="matrix" values="${m[0]} ${m[1]} ${m[2]} 0 0 ${m[3]} ${m[4]} ${m[5]} 0 0 ${m[6]} ${m[7]} ${m[8]} 0 0 0 0 0 1 0"/>`;
      svgRoot.appendChild(f);
    }
    parts.push(`url(#${id})`);
  }
  if (blurPx > 0.3) parts.push(`blur(${blurPx}px)`);
  return parts.length ? parts.join(' ') : 'none';
}

// ---------- effects ----------

/** Deterministic pseudo random 0..1 for a whole number (same formula as the exporter). */
export const hash01 = (n: number) => {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};

/** Shake and glitch offsets (fractions of the frame) and extra zoom at clip time T. */
export function motionFx(fx: ClipFx | undefined, T: number) {
  const shake = fx?.shake ?? 0;
  const glitch = fx?.glitch ?? 0;
  let dx = 0;
  let dy = 0;
  if (shake > 0) {
    const a = 0.02 * shake;
    dx += (a * (Math.sin(T * 13.1) + 0.6 * Math.sin(T * 29.7 + 1.3))) / 1.6;
    dy += (a * (Math.sin(T * 11.3 + 0.7) + 0.6 * Math.sin(T * 23.9 + 2.1))) / 1.6;
  }
  if (glitch > 0) {
    const r = hash01(Math.floor(T * 10));
    dx += r > 0.7 ? (r - 0.85) * 0.12 * glitch : 0;
  }
  return { dx, dy, zoom: 1 + 0.05 * shake };
}

/** Color split amount in pixels (of a 1080 high frame) for VHS and glitch at clip time T. */
export function rgbSplit(fx: ClipFx | undefined, T: number): number {
  const vhs = fx?.vhs ?? 0;
  const glitch = fx?.glitch ?? 0;
  let px = vhs * 5;
  if (glitch > 0) {
    const r = hash01(Math.floor(T * 10) + 7);
    if (r > 0.6) px += glitch * 18 * r;
  }
  return px;
}

// ---------- masks ----------

function shapePath(g: CanvasRenderingContext2D, m: MaskSpec, w: number, h: number) {
  const cx = w / 2 + m.x * w;
  const cy = h / 2 + m.y * h;
  const mw = m.w * w;
  const mh = m.h * h;
  g.beginPath();
  switch (m.shape) {
    case 'ellipse':
      g.ellipse(cx, cy, mw / 2, mh / 2, 0, 0, Math.PI * 2);
      break;
    case 'rounded': {
      const r = Math.min(mw, mh) * 0.12;
      g.roundRect(cx - mw / 2, cy - mh / 2, mw, mh, r);
      break;
    }
    case 'heart': {
      const s = Math.min(mw, mh);
      const x = cx;
      const y = cy - s * 0.25;
      g.moveTo(x, y + s * 0.2);
      g.bezierCurveTo(x, y - s * 0.1, x - s * 0.5, y - s * 0.1, x - s * 0.5, y + s * 0.2);
      g.bezierCurveTo(x - s * 0.5, y + s * 0.45, x - s * 0.15, y + s * 0.6, x, y + s * 0.75);
      g.bezierCurveTo(x + s * 0.15, y + s * 0.6, x + s * 0.5, y + s * 0.45, x + s * 0.5, y + s * 0.2);
      g.bezierCurveTo(x + s * 0.5, y - s * 0.1, x, y - s * 0.1, x, y + s * 0.2);
      break;
    }
    case 'star': {
      const R = Math.min(mw, mh) / 2;
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? R * 0.45 : R;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        if (i) g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
        else g.moveTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
      }
      g.closePath();
      break;
    }
    case 'split':
      g.rect(0, 0, cx, h); // keeps the left part, split line moves with X
      break;
    case 'filmstrip':
      g.rect(0, cy - mh / 2, w, mh); // a horizontal band
      break;
    default:
      g.rect(cx - mw / 2, cy - mh / 2, mw, mh);
  }
}

const maskCache = new Map<string, HTMLCanvasElement>();

/** White (kept) on transparent mask image at a picture size. */
export function maskCanvas(m: MaskSpec, w: number, h: number): HTMLCanvasElement {
  const key = `${JSON.stringify(m)}|${w}x${h}`;
  let c = maskCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const feather = m.feather * Math.min(w, h);
  if (feather > 0.5) g.filter = `blur(${feather}px)`;
  g.fillStyle = '#fff';
  shapePath(g, m, w, h);
  g.fill();
  if (m.invert) {
    g.filter = 'none';
    g.globalCompositeOperation = 'xor';
    g.fillRect(0, 0, w, h);
  }
  if (maskCache.size > 40) maskCache.clear();
  maskCache.set(key, c);
  return c;
}

/** Same mask as a black and white PNG (data URL) for the exporter. */
export function maskPng(m: MaskSpec, w: number, h: number): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  g.drawImage(maskCanvas(m, w, h), 0, 0);
  return c.toDataURL('image/png');
}

export const BLEND_MODES: { id: BlendMode; label: string; canvas: GlobalCompositeOperation }[] = [
  { id: 'normal', label: 'Normal', canvas: 'source-over' },
  { id: 'multiply', label: 'Multiply', canvas: 'multiply' },
  { id: 'screen', label: 'Screen', canvas: 'screen' },
  { id: 'overlay', label: 'Overlay', canvas: 'overlay' },
  { id: 'darken', label: 'Darken', canvas: 'darken' },
  { id: 'lighten', label: 'Lighten', canvas: 'lighten' },
  { id: 'difference', label: 'Difference', canvas: 'difference' },
  { id: 'add', label: 'Add', canvas: 'lighter' },
];
