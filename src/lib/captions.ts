// Captions: turns transcripts into timed caption pages on the timeline, and draws them.
// Pages are built from the clips on the caption track, so trims, cuts and dead space removal
// keep captions in sync automatically. electron/ass.js writes the same pages for export.
import type { CaptionStyle, Captions, Clip, Project, Word } from '../model/types';
import { clipEnd, srcAt, timeAtSrc } from '../model/types';

export const DEFAULT_STYLE: CaptionStyle = {
  size: 0.055,
  color: '#ffffff',
  highlight: '#ffd34d',
  outline: '#000000',
  outlineWidth: 0.12,
  box: false,
  boxColor: '#000000',
  y: 0.72,
  maxWords: 4,
  uppercase: true,
  karaoke: true,
};

export const STYLE_PRESETS: { name: string; style: Partial<CaptionStyle> }[] = [
  { name: 'Bold pop', style: { color: '#ffffff', highlight: '#ffd34d', outline: '#000000', outlineWidth: 0.12, box: false, maxWords: 4, uppercase: true, karaoke: true } },
  { name: 'One word', style: { color: '#ffffff', highlight: '#ffffff', outline: '#000000', outlineWidth: 0.14, box: false, maxWords: 1, uppercase: true, karaoke: false, size: 0.075 } },
  { name: 'Crimson', style: { color: '#ffffff', highlight: '#ff3b4e', outline: '#000000', outlineWidth: 0.12, box: false, maxWords: 3, uppercase: true, karaoke: true } },
  { name: 'Classic', style: { color: '#ffffff', highlight: '#ffffff', outline: '#000000', outlineWidth: 0.06, box: true, boxColor: '#000000', maxWords: 8, uppercase: false, karaoke: false, size: 0.045, y: 0.86 } },
];

export function defaultCaptions(trackId: string | null): Captions {
  return { enabled: true, trackId, style: { ...DEFAULT_STYLE } };
}

/** A word placed on the timeline, remembering where it came from so it can be edited. */
export interface TimedWord {
  s: number;
  e: number;
  w: string;
  mediaId: string;
  index: number;
}

export interface CaptionPage {
  start: number;
  end: number;
  words: TimedWord[];
  /** Word indexes where a new line starts (after the first). */
  breaks: number[];
}

const SENTENCE_END = /[.!?…]["')\]]*$/;

/** Rough characters per line for a style and frame, used by both preview and export. */
export function maxLineChars(style: CaptionStyle, width: number, height: number): number {
  const fontPx = style.size * height;
  return Math.max(6, Math.floor((0.86 * width) / (0.6 * fontPx)));
}

/** Words on the timeline, in order, from every clip on the caption track. */
export function timelineWords(p: Project): TimedWord[] {
  const cap = p.captions;
  if (!cap || !cap.trackId || !p.transcripts) return [];
  const out: TimedWord[] = [];
  const clips = p.clips.filter((c) => c.trackId === cap.trackId).sort((a, b) => a.start - b.start);
  for (const c of clips) addClipWords(out, c, p.transcripts[c.mediaId]?.words, c.mediaId);
  return out;
}

function addClipWords(out: TimedWord[], c: Clip, words: Word[] | undefined, mediaId: string) {
  if (!words) return;
  const end = clipEnd(c);
  if (c.ramp && c.ramp.length >= 2) return; // speed ramped clips have no sound, so no captions
  const lo = srcAt(c, c.start);
  const hi = srcAt(c, end);
  words.forEach((w, index) => {
    // keep a word if most of it is inside the clip
    const mid = (w.s + w.e) / 2;
    if (mid < lo || mid >= hi) return;
    const s = Math.max(c.start, timeAtSrc(c, w.s));
    const e = Math.min(end, timeAtSrc(c, w.e));
    if (e - s > 0.01) out.push({ s, e, w: w.w, mediaId, index });
  });
}

/** Group timeline words into pages of a few words each. */
export function buildPages(words: TimedWord[], style: CaptionStyle, width: number, height: number): CaptionPage[] {
  const pages: CaptionPage[] = [];
  const lineChars = maxLineChars(style, width, height);
  const maxChars = style.maxWords === 1 ? 999 : lineChars * 2;
  let cur: TimedWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    pages.push({ start: cur[0].s, end: cur[cur.length - 1].e, words: cur, breaks: lineBreaks(cur, lineChars) });
    cur = [];
  };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    const chars = cur.reduce((n, x) => n + x.w.length + 1, 0) + w.w.length;
    if (prev && (cur.length >= style.maxWords || w.s - prev.e > 0.7 || chars > maxChars || SENTENCE_END.test(prev.w))) flush();
    cur.push(w);
  }
  flush();
  // Hold each page a little longer so it doesn't blink off between phrases.
  for (let i = 0; i < pages.length; i++) {
    const next = pages[i + 1];
    const hold = pages[i].end + 0.35;
    pages[i].end = next ? Math.min(hold, next.start) : hold;
  }
  return pages;
}

function lineBreaks(words: TimedWord[], lineChars: number): number[] {
  const breaks: number[] = [];
  let len = 0;
  words.forEach((w, i) => {
    const add = (i && len ? 1 : 0) + w.w.length;
    if (len && len + add > lineChars) {
      breaks.push(i);
      len = w.w.length;
    } else len += add;
  });
  return breaks;
}

const pageCache = new WeakMap<Project, CaptionPage[]>();

/** Caption pages for a project (cached per project version). */
export function projectPages(p: Project): CaptionPage[] {
  let pages = pageCache.get(p);
  if (!pages) {
    pages = p.captions?.enabled ? buildPages(timelineWords(p), p.captions.style, p.width, p.height) : [];
    pageCache.set(p, pages);
  }
  return pages;
}

export function pageAt(pages: CaptionPage[], t: number): CaptionPage | undefined {
  let lo = 0;
  let hi = pages.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pages[mid].end <= t) lo = mid + 1;
    else if (pages[mid].start > t) hi = mid - 1;
    else return pages[mid];
  }
  return undefined;
}

export const displayWord = (w: string, style: CaptionStyle) => (style.uppercase ? w.toUpperCase() : w);

export const CAPTION_FONT = 'Crimson Montserrat';

/** Draw the caption for time t onto a preview canvas (scaled by k from project pixels). */
export function drawCaption(ctx: CanvasRenderingContext2D, page: CaptionPage, style: CaptionStyle, t: number, W: number, H: number, k: number) {
  const fontPx = style.size * H * k;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.font = `${fontPx}px '${CAPTION_FONT}', 'Segoe UI', sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const lines: TimedWord[][] = [];
  let start = 0;
  for (const b of [...page.breaks, page.words.length]) {
    lines.push(page.words.slice(start, b));
    start = b;
  }
  const space = ctx.measureText(' ').width;
  const lineH = fontPx * 1.18;
  const cy = style.y * H * k - ((lines.length - 1) * lineH) / 2;
  const active = page.words.findIndex((w, i) => t >= w.s && (t < w.e || i === page.words.length - 1 || t < page.words[i + 1].s));
  lines.forEach((line, li) => {
    const texts = line.map((w) => displayWord(w.w, style));
    const widths = texts.map((x) => ctx.measureText(x).width);
    const total = widths.reduce((a, b) => a + b, 0) + space * (texts.length - 1);
    let x = (W * k - total) / 2;
    const y = cy + li * lineH;
    if (style.box) {
      const pad = fontPx * 0.25;
      ctx.fillStyle = style.boxColor;
      ctx.fillRect(x - pad, y - lineH / 2, total + pad * 2, lineH);
    }
    texts.forEach((txt, i) => {
      const wi = page.words.indexOf(line[i]);
      if (style.outlineWidth > 0) {
        ctx.lineWidth = style.outlineWidth * fontPx * 2;
        ctx.strokeStyle = style.outline;
        ctx.strokeText(txt, x, y);
      }
      ctx.fillStyle = style.karaoke && wi === active ? style.highlight : style.color;
      ctx.fillText(txt, x, y);
      x += widths[i] + space;
    });
  });
  ctx.restore();
}

/** SubRip (.srt) text for the caption pages. */
export function toSrt(pages: CaptionPage[], style: CaptionStyle): string {
  const ts = (t: number) => {
    const ms = Math.round(t * 1000);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor(ms / 60000) % 60;
    const s = Math.floor(ms / 1000) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
  };
  return pages
    .map((p, i) => {
      const lines: string[] = [];
      let start = 0;
      for (const b of [...p.breaks, p.words.length]) {
        lines.push(p.words.slice(start, b).map((w) => displayWord(w.w, style)).join(' '));
        start = b;
      }
      return `${i + 1}\n${ts(p.start)} --> ${ts(p.end)}\n${lines.join('\n')}\n`;
    })
    .join('\n');
}

/** Replace the words of one page with new text, spreading the timing evenly over the page. */
export function editPageText(p: Project, page: CaptionPage, text: string) {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  // a page can span two clips of different media; edit per media run
  const byMedia = new Map<string, TimedWord[]>();
  for (const w of page.words) {
    const list = byMedia.get(w.mediaId) ?? [];
    list.push(w);
    byMedia.set(w.mediaId, list);
  }
  const runs = [...byMedia.entries()];
  let used = 0;
  runs.forEach(([mediaId, list], ri) => {
    const tr = p.transcripts?.[mediaId];
    if (!tr) return;
    const first = list[0].index;
    const last = list[list.length - 1].index;
    const s0 = tr.words[first].s;
    const e0 = tr.words[last].e;
    const share = ri === runs.length - 1 ? parts.length - used : Math.round((parts.length * list.length) / page.words.length);
    const mine = parts.slice(used, used + share);
    used += share;
    const step = (e0 - s0) / Math.max(1, mine.length);
    const fresh = mine.map((w, i) => ({ s: s0 + i * step, e: s0 + (i + 1) * step, w }));
    tr.words.splice(first, last - first + 1, ...fresh);
  });
}
