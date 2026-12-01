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
    // Whole frame (blurred background plus picture) rotates together, like the export.
    ctx.translate(W / 2, H / 2);
    if (c.rotation) ctx.rotate((c.rotation * Math.PI) / 180);
    ctx.translate(-W / 2, -H / 2);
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
    const fw = sw * Math.min((W * (c.scale || 1)) / sw, (H * (c.scale || 1)) / sh);
    const fh = sh * Math.min((W * (c.scale || 1)) / sw, (H * (c.scale || 1)) / sh);
    drawMaybeMirrored(ctx, src, cx - fw / 2, cy - fh / 2, fw, fh, c.mirror);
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
