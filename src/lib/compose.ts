import { applyLut, lutFor } from './lutgl';
import { loopMotion } from './loop';
// Draws one clip into the preview frame. This math matches electron/exportGraph.js so the
// preview looks the same as the exported file.
import type { Clip } from '../model/types';
import { BLEND_MODES, canvasFilter, maskCanvas, motionFx, rgbSplit } from './look';
import { clipEnd } from '../model/types';

/** Opacity of a clip at a timeline time, including fades. */
export function clipAlpha(c: Clip, t: number): number {
  let a = c.opacity ?? 1;
  if (c.fadeIn > 0) a *= Math.min(1, Math.max(0, (t - c.start) / c.fadeIn));
  if (c.fadeOut > 0) a *= Math.min(1, Math.max(0, (clipEnd(c) - t) / c.fadeOut));
  return a;
}

/** Size of the clip's main picture in the frame, in project pixels. */
export function layerSize(c: Clip, sw: number, sh: number, W: number, H: number) {
  const s = c.scale || 1;
  const fit = Math.min((W * s) / sw, (H * s) / sh);
  const fill = Math.max((W * s) / sw, (H * s) / sh);
  const k = c.frame === 'fill' ? fill : fit;
  return { w: sw * k, h: sh * k };
}

/**
 * Draw `src` (a video frame or image of size sw x sh) for clip c onto ctx, whose canvas is the
 * project frame scaled by `k` (preview quality).
 */
let pic: HTMLCanvasElement | null = null;
let noise: HTMLCanvasElement | null = null;

function noiseCanvas() {
  if (noise) return noise;
  noise = document.createElement('canvas');
  noise.width = 256;
  noise.height = 256;
  const g = noise.getContext('2d')!;
  const img = g.createImageData(256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return noise;
}

/**
 * The clip's picture with its look, VHS/glitch color split, vignette and mask applied,
 * at the size it will be drawn. Returns null when the picture needs none of that.
 */
function processedPicture(src: CanvasImageSource, sw: number, sh: number, c: Clip, T: number, pw: number, ph: number, H: number, k: number) {
  const fx = c.fx;
  const split = rgbSplit(fx, T) * (H / 1080) * k;
  const needs = !!c.look || !!c.mask || split > 0.3 || (fx?.vhs ?? 0) > 0 || (fx?.vignette ?? 0) > 0;
  if (!needs) return null;
  const w = Math.max(2, Math.round(Math.min(pw, 2400)));
  const h = Math.max(2, Math.round(Math.min(ph, 2400)));
  pic = pic ?? document.createElement('canvas');
  pic.width = w;
  pic.height = h;
  const g = pic.getContext('2d')!;
  g.filter = c.look ? canvasFilter(c, 0) : 'none';
  g.drawImage(src, 0, 0, sw, sh, 0, 0, w, h);
  g.filter = 'none';
  if (split > 0.3) {
    // shifted red and blue copies, like a misaligned tape
    g.globalCompositeOperation = 'screen';
    g.globalAlpha = 0.45;
    g.filter = 'url(#crimson-red)';
    g.drawImage(pic, -split, 0);
    g.filter = 'url(#crimson-blue)';
    g.drawImage(pic, split, 0);
    g.filter = 'none';
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }
  const vhs = fx?.vhs ?? 0;
  if (vhs > 0) {
    g.globalAlpha = 0.25 * vhs;
    g.fillStyle = '#000';
    const step = Math.max(2, Math.round(4 * (h / 1080) * (1080 / Math.max(1, H)) * (H / 1080) * 1));
    for (let y = 0; y < h; y += step * 2) g.fillRect(0, y, w, step);
    g.globalAlpha = 0.18 * vhs;
    g.globalCompositeOperation = 'overlay';
    const n = noiseCanvas();
    const ox = Math.floor(Math.random() * 256);
    const oy = Math.floor(Math.random() * 256);
    for (let y = -oy; y < h; y += 256) for (let x = -ox; x < w; x += 256) g.drawImage(n, x, y);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  }
  const vig = fx?.vignette ?? 0;
  if (vig > 0) {
    const grad = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.hypot(w, h) / 2);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${0.85 * vig})`);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }
  if (c.mask) {
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(maskCanvas(c.mask, w, h), 0, 0);
    g.globalCompositeOperation = 'source-over';
  }
  return pic;
}

let colorDefs = false;
function ensureColorDefs() {
  if (colorDefs) return;
  colorDefs = true;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  svg.innerHTML =
    '<filter id="crimson-red" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/></filter>' +
    '<filter id="crimson-blue" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0"/></filter>';
  document.body.appendChild(svg);
}

export function drawClip(
  ctx: CanvasRenderingContext2D,
  src0: CanvasImageSource,
  sw0: number,
  sh0: number,
  c: Clip,
  t: number,
  W: number,
  H: number,
  k: number,
) {
  if (!sw0 || !sh0) return;
  const alpha = clipAlpha(c, t);
  if (alpha <= 0) return;
  ensureColorDefs();
  const T = t - c.start;
  const motion = motionFx(c.fx, T);
  if (motion.zoom !== 1) c = { ...c, scale: (c.scale || 1) * motion.zoom };
  if (c.loop) {
    const lp = loopMotion(c.loop, T);
    c = { ...c, scale: (c.scale || 1) * lp.scale, rotation: (c.rotation || 0) + lp.rot };
    motion.dx += lp.dx;
    motion.dy += lp.dy;
  }
  // the clip's LUT first, so everything after (color, effects, blur fill) works on the graded picture
  const lut = c.look?.lut ? lutFor(c.look.lut) : null;
  if (lut) {
    const graded = applyLut(src0, sw0, sh0, lut);
    if (graded) {
      src0 = graded;
      sw0 = graded.width;
      sh0 = graded.height;
    }
  }
  let src = src0;
  let sw = sw0;
  let sh = sh0;
  if (c.frame !== 'blur') {
    const size = layerSize(c, sw0, sh0, W, H);
    const processed = processedPicture(src0, sw0, sh0, c, T, size.w * k, size.h * k, H, k);
    if (processed) {
      src = processed;
      sw = processed.width;
      sh = processed.height;
    }
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  const mode = c.blend && c.blend !== 'normal' ? BLEND_MODES.find((b) => b.id === c.blend)?.canvas : undefined;
  if (mode) ctx.globalCompositeOperation = mode;
  const blurPx = (c.fx?.blur ?? 0) * 20 * (H / 1080) * k;
  if (blurPx > 0.3) ctx.filter = `blur(${blurPx}px)`;
  ctx.scale(k, k);
  const { w, h } = layerSize(c, sw, sh, W, H);
  const cx = W / 2 + ((c.x || 0) + motion.dx) * W;
  const cy = H / 2 + ((c.y || 0) + motion.dy) * H;

  if (c.frame === 'blur') {
    // A blurred copy fills the frame; the picture moves, scales and rotates on top of it.
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    const cover = Math.max(W / sw, H / sh);
    const bw = sw * cover;
    const bh = sh * cover;
    const sigma = Math.max(1, (c.blurAmount || 30) * (H / 1080)) * k;
    ctx.save();
    ctx.filter = `${c.look ? canvasFilter(c, 0) : ''} blur(${sigma}px)`.trim();
    drawMaybeMirrored(ctx, src, (W - bw) / 2, (H - bh) / 2, bw, bh, c.mirror);
    ctx.restore();
    if (c.look) ctx.filter = canvasFilter(c, 0);
    const fit = Math.min((W * (c.scale || 1)) / sw, (H * (c.scale || 1)) / sh);
    ctx.translate(cx, cy);
    if (c.rotation) ctx.rotate((c.rotation * Math.PI) / 180);
    drawMaybeMirrored(ctx, src, (-sw * fit) / 2, (-sh * fit) / 2, sw * fit, sh * fit, c.mirror);
    ctx.restore();
    return;
  }

  ctx.translate(cx, cy);
  if (c.rotation) ctx.rotate((c.rotation * Math.PI) / 180);
  drawMaybeMirrored(ctx, src, -w / 2, -h / 2, w, h, c.mirror);
  ctx.restore();
}

function drawMaybeMirrored(ctx: CanvasRenderingContext2D, src: CanvasImageSource, x: number, y: number, w: number, h: number, mirror: boolean) {
  if (!mirror) {
    ctx.drawImage(src, x, y, w, h);
    return;
  }
  ctx.save();
  ctx.translate(x + w / 2, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(src, -w / 2, y, w, h);
  ctx.restore();
}

let scratch: HTMLCanvasElement | null = null;
const getScratch = () => (scratch = scratch ?? document.createElement('canvas'));

/** Box of a blur effect in canvas pixels (center offset x/y like other clips). */
export function effectBox(c: Clip, W: number, H: number, k: number) {
  const e = c.effect!;
  const w = Math.min(W, e.w * W);
  const h = Math.min(H, e.h * H);
  const x = Math.min(Math.max(W / 2 + (c.x || 0) * W - w / 2, 0), W - w);
  const y = Math.min(Math.max(H / 2 + (c.y || 0) * H - h / 2, 0), H - h);
  return { x: x * k, y: y * k, w: w * k, h: h * k };
}

/** Blur or pixelate the area under a blur box on what has been drawn so far. */
export function drawEffect(ctx: CanvasRenderingContext2D, c: Clip, W: number, H: number, k: number) {
  const e = c.effect;
  if (!e) return;
  const b = effectBox(c, W, H, k);
  const rx = Math.round(b.x);
  const ry = Math.round(b.y);
  const rw = Math.max(2, Math.round(b.w));
  const rh = Math.max(2, Math.round(b.h));
  const tmp = getScratch();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.beginPath();
  if (e.shape === 'ellipse') ctx.ellipse(rx + rw / 2, ry + rh / 2, rw / 2, rh / 2, 0, 0, Math.PI * 2);
  else ctx.rect(rx, ry, rw, rh);
  ctx.clip();
  if (e.type === 'pixelate') {
    const block = Math.max(2, e.amount * (H / 1080) * k);
    tmp.width = Math.max(1, Math.round(rw / block));
    tmp.height = Math.max(1, Math.round(rh / block));
    const g = tmp.getContext('2d')!;
    g.imageSmoothingEnabled = true;
    g.drawImage(ctx.canvas, rx, ry, rw, rh, 0, 0, tmp.width, tmp.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, tmp.width, tmp.height, rx, ry, rw, rh);
  } else {
    const sigma = Math.max(1, e.amount * (H / 1080) * k);
    tmp.width = rw;
    tmp.height = rh;
    tmp.getContext('2d')!.drawImage(ctx.canvas, rx, ry, rw, rh, 0, 0, rw, rh);
    ctx.filter = `blur(${sigma}px)`;
    // draw a few times slightly larger so the soft edge of the blur stays inside the box
    ctx.drawImage(tmp, rx - sigma, ry - sigma, rw + sigma * 2, rh + sigma * 2);
    ctx.drawImage(tmp, rx, ry, rw, rh);
  }
  ctx.restore();
}
