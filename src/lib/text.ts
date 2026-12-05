import { loopMotion } from './loop';
// Text clips: fonts, templates, intro/outro animations and preview drawing. electron/ass.js
// writes the same text as ASS subtitles for export, so the math here is mirrored there.
import type { Clip, TextAnim, TextSpec } from '../model/types';
import { clipDuration } from '../model/types';

/** id is what projects store; family is the renamed font file the preview and export load. */
export const FONTS = [
  { id: 'Montserrat', family: 'Crimson Montserrat', label: 'Montserrat (bold)', lineHeight: 1.219 },
  { id: 'Bebas Neue', family: 'Crimson Bebas', label: 'Bebas Neue (titles)', lineHeight: 1.2 },
  { id: 'Inter', family: 'Crimson Inter', label: 'Inter (clean)', lineHeight: 1.21 },
];
export const fontInfo = (id: string) => FONTS.find((f) => f.id === id) ?? FONTS[0];

export const DEFAULT_TEXT: TextSpec = {
  text: 'Your text',
  font: 'Montserrat',
  size: 0.07,
  color: '#ffffff',
  outline: '#000000',
  outlineWidth: 0.08,
  box: false,
  boxColor: '#e11d2e',
  align: 'center',
  animIn: 'pop',
  animOut: 'fade',
};

export const TEXT_TEMPLATES: { name: string; length: number; text: Partial<TextSpec>; clip?: Partial<Clip> }[] = [
  { name: 'Title', length: 3, text: { text: 'YOUR TITLE', font: 'Bebas Neue', size: 0.16, outlineWidth: 0.05, animIn: 'pop', animOut: 'fade' } },
  { name: 'Lower third', length: 4, text: { text: 'Your Name\nWhat you do', font: 'Inter', size: 0.045, box: true, boxColor: '#e11d2e', outlineWidth: 0, align: 'left', animIn: 'slide', animOut: 'fade' }, clip: { x: -0.43, y: 0.3 } },
  { name: 'Sponsor credit', length: 4, text: { text: 'Thanks to SPONSOR for supporting this video', font: 'Inter', size: 0.035, box: true, boxColor: '#000000', outlineWidth: 0, animIn: 'fade', animOut: 'fade' }, clip: { y: 0.4 } },
  { name: 'Chapter', length: 3, text: { text: 'CHAPTER 1', font: 'Bebas Neue', size: 0.13, outlineWidth: 0.04, animIn: 'typewriter', animOut: 'fade' } },
  { name: 'End card', length: 5, text: { text: 'THANKS FOR WATCHING\nSUBSCRIBE', font: 'Bebas Neue', size: 0.11, color: '#ffffff', outline: '#e11d2e', outlineWidth: 0.06, animIn: 'pop', animOut: 'fade' } },
  { name: 'Caption box', length: 3, text: { text: 'Say something here', font: 'Montserrat', size: 0.05, box: true, boxColor: '#000000', outlineWidth: 0, animIn: 'fade', animOut: 'fade' }, clip: { y: 0.3 } },
];

export const ANIM_IN = 0.4;
export const ANIM_OUT = 0.35;

/** Animation state of a text clip at clip time T: opacity, extra scale, vertical shift, characters shown. */
export function textAnim(spec: TextSpec, T: number, dur: number) {
  let alpha = 1;
  let scale = 1;
  let dy = 0;
  let chars = Infinity;
  const inP = Math.min(1, Math.max(0, T / ANIM_IN));
  const outP = Math.min(1, Math.max(0, (dur - T) / ANIM_OUT));
  const apply = (a: TextAnim, p: number, isIn: boolean) => {
    if (a === 'none' || p >= 1) return;
    if (a === 'fade') alpha *= p;
    if (a === 'pop') {
      alpha *= Math.min(1, p * 2);
      scale *= isIn ? (p < 0.7 ? 0.6 + 0.55 * (p / 0.7) : 1.15 - 0.15 * ((p - 0.7) / 0.3)) : 0.6 + 0.4 * p;
    }
    if (a === 'slide') {
      alpha *= p;
      const e = 1 - (1 - p) * (1 - p);
      dy += (isIn ? 1 : -1) * (1 - e) * 0.06;
    }
  };
  apply(spec.animIn, inP, true);
  apply(spec.animOut, outP, false);
  if (spec.animIn === 'typewriter') {
    const span = Math.min(1.2, dur * 0.6);
    chars = Math.floor(spec.text.length * Math.min(1, T / span));
  }
  return { alpha, scale, dy, chars };
}

/** The visible lines, cut short while the typewriter is typing. */
export function visibleLines(spec: TextSpec, chars: number): string[] {
  const out: string[] = [];
  let left = chars;
  for (const line of spec.text.split('\n')) {
    if (left <= 0) {
      out.push('');
      continue;
    }
    out.push(line.slice(0, left));
    left -= line.length + 1;
  }
  return out;
}

/** Draw a text clip (already resolved for keyframes) at timeline time t. */
export function drawText(ctx: CanvasRenderingContext2D, c: Clip, t: number, W: number, H: number, k: number) {
  const spec = c.text;
  if (!spec) return;
  const a = textAnim(spec, t - c.start, clipDuration(c));
  const alpha = a.alpha * (c.opacity ?? 1);
  if (alpha <= 0.001) return;
  const f = fontInfo(spec.font);
  const fontPx = spec.size * H * k;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha;
  const lp = loopMotion(c.loop, t - c.start);
  const ax = (W / 2 + (c.x + lp.dx) * W) * k;
  const ay = (H / 2 + (c.y + a.dy + lp.dy) * H) * k;
  ctx.translate(ax, ay);
  const rot = (c.rotation || 0) + lp.rot;
  if (rot) ctx.rotate((rot * Math.PI) / 180);
  const s = (c.scale || 1) * a.scale * lp.scale;
  ctx.scale(s, s);
  ctx.font = `${fontPx}px '${f.family}', 'Segoe UI', sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.textAlign = spec.align;
  const lines = visibleLines(spec, a.chars);
  const lineH = fontPx * f.lineHeight;
  const top = -((lines.length - 1) * lineH) / 2;
  lines.forEach((line, i) => {
    const y = top + i * lineH;
    if (spec.box && line) {
      const wdt = ctx.measureText(line).width;
      const pad = fontPx * 0.25;
      const x0 = spec.align === 'left' ? 0 : spec.align === 'right' ? -wdt : -wdt / 2;
      ctx.fillStyle = spec.boxColor;
      ctx.fillRect(x0 - pad, y - lineH / 2, wdt + pad * 2, lineH);
    }
    if (spec.outlineWidth > 0 && !spec.box) {
      ctx.lineWidth = spec.outlineWidth * fontPx * 2;
      ctx.strokeStyle = spec.outline;
      ctx.strokeText(line, 0, y);
    }
    ctx.fillStyle = spec.color;
    ctx.fillText(line, 0, y);
  });
  ctx.restore();
}

/** Rough box of a text clip in project pixels, for the drag handle in the preview. */
export function textBox(c: Clip, W: number, H: number): { x: number; y: number; w: number; h: number } {
  const spec = c.text!;
  const f = fontInfo(spec.font);
  const fontPx = spec.size * H * (c.scale || 1);
  const lines = spec.text.split('\n');
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const w = longest * fontPx * (spec.font === 'Bebas Neue' ? 0.42 : 0.62);
  const h = lines.length * fontPx * f.lineHeight;
  const ax = W / 2 + c.x * W;
  const x = spec.align === 'left' ? ax : spec.align === 'right' ? ax - w : ax - w / 2;
  return { x, y: H / 2 + c.y * H - h / 2, w, h };
}
