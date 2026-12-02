// Draws one clip into the preview frame. This math matches electron/exportGraph.js so the
// preview looks the same as the exported file.
import type { Clip } from '../model/types';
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
export function drawClip(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  sw: number,
  sh: number,
  c: Clip,
  t: number,
  W: number,
  H: number,
  k: number,
) {
  if (!sw || !sh) return;
  const alpha = clipAlpha(c, t);
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.scale(k, k);
  const { w, h } = layerSize(c, sw, sh, W, H);
  const cx = W / 2 + (c.x || 0) * W;
  const cy = H / 2 + (c.y || 0) * H;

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
    ctx.filter = `blur(${sigma}px)`;
    drawMaybeMirrored(ctx, src, (W - bw) / 2, (H - bh) / 2, bw, bh, c.mirror);
    ctx.restore();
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
