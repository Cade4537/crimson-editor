// Writes caption pages (built by src/lib/captions.ts) as an ASS subtitle file for FFmpeg to
// burn into the video. Matches the preview: same font, size, outline, position, line breaks
// and the highlighted word.

/**
 * libass sizes a font by its own line metrics, so an ASS font size is this many times the
 * em size the preview canvas uses. Measured with the bundled fonts (test/ass-fonts.test.ts).
 */
const ASS_EM = { Montserrat: 1.556, 'Bebas Neue': 1.296, Inter: 1.427 };
const { FONT_META } = require('./fontcal');
const loop = require('./loop');
const familyOf = (id) => (FONT_META[id] || FONT_META.Montserrat).family;
const FONT_NAME = 'Montserrat';
/** Caption line spacing in em, same as the preview (src/lib/captions.ts drawCaption). */
const CAPTION_LINE = 1.18;

function assColor(hex, alpha = 0) {
  const h = (hex || '#ffffff').replace('#', '');
  const r = h.slice(0, 2);
  const g = h.slice(2, 4);
  const b = h.slice(4, 6);
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

function assTime(t) {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor(cs / 6000) % 60;
  const s = Math.floor(cs / 100) % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

const clean = (w) => w.replace(/\\/g, '/').replace(/[{}]/g, (c) => (c === '{' ? '(' : ')'));

/**
 * pages: [{ start, end, words: [{ s, e, w }], breaks: [index] }] in timeline seconds.
 * window: [start, end) of the part being rendered; times are written relative to its start.
 */
function buildAss(pages, style, W, H, window, factors = ASS_EM) {
  const fontPx = style.size * H;
  const outline = style.box ? Math.max(2, fontPx * 0.25) : style.outlineWidth * fontPx;
  const head = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Cap,${familyOf(FONT_NAME)},${(fontPx * factors[FONT_NAME]).toFixed(1)},${assColor(style.color)},${assColor(style.color)},${assColor(style.box ? style.boxColor : style.outline)},${assColor(style.boxColor)},0,0,0,0,100,100,0,0,${style.box ? 3 : 1},${outline.toFixed(1)},0,5,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const [w0, w1] = window;
  const lines = [];
  for (const page of pages) {
    if (page.end <= w0 || page.start >= w1) continue;
    // each line is its own event, placed like the preview places it
    const starts = [0, ...page.breaks];
    const n = starts.length;
    const lineText = (li, active) => {
      const from = starts[li];
      const to = li + 1 < n ? starts[li + 1] : page.words.length;
      return page.words
        .slice(from, to)
        .map((w, j) => {
          const i = from + j;
          let word = clean(style.uppercase ? w.w.toUpperCase() : w.w);
          if (style.karaoke && i === active) word = `{\\c${assColor(style.highlight)}}${word}{\\c${assColor(style.color)}}`;
          return (j ? ' ' : '') + word;
        })
        .join('');
    };
    const lineY = (li) => Math.round(style.y * H + (li - (n - 1) / 2) * fontPx * CAPTION_LINE);
    // One event per highlighted word (or one for the whole page without karaoke).
    const spans = style.karaoke
      ? page.words.map((w, i) => [i === 0 ? page.start : w.s, i + 1 < page.words.length ? page.words[i + 1].s : page.end, i])
      : [[page.start, page.end, -1]];
    for (const [s, e, i] of spans) {
      const a = Math.max(s, w0);
      const b = Math.min(e, w1);
      if (b - a < 0.005) continue;
      for (let li = 0; li < n; li++) {
        lines.push(`Dialogue: 0,${assTime(a - w0)},${assTime(b - w0)},Cap,,0,0,0,,{\\an5\\pos(${Math.round(W / 2)},${lineY(li)})}${lineText(li, i)}`);
      }
    }
  }
  return [...head, ...lines, ''].join('\n');
}

// ---------- text clips (mirrors src/lib/text.ts) ----------

/** Line spacing in em, same as src/lib/text.ts FONTS. */
const FONTS = {
  Montserrat: { lineHeight: 1.219 },
  'Bebas Neue': { lineHeight: 1.2 },
  Inter: { lineHeight: 1.21 },
};
const ANIM_IN = 0.4;
const ANIM_OUT = 0.35;

function textAnim(spec, T, dur) {
  let alpha = 1;
  let scale = 1;
  let dy = 0;
  let chars = Infinity;
  const inP = Math.min(1, Math.max(0, T / ANIM_IN));
  const outP = Math.min(1, Math.max(0, (dur - T) / ANIM_OUT));
  const apply = (a, p, isIn) => {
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
  if (spec.animIn === 'typewriter') chars = Math.floor(spec.text.length * Math.min(1, T / Math.min(1.2, dur * 0.6)));
  return { alpha, scale, dy, chars };
}

function visibleLines(text, chars) {
  const out = [];
  let left = chars;
  for (const line of text.split('\n')) {
    if (left <= 0) {
      out.push('');
      continue;
    }
    out.push(line.slice(0, left));
    left -= line.length + 1;
  }
  return out;
}

function kfValue(c, prop, src) {
  const list = c.keyframes && c.keyframes[prop];
  if (!list || !list.length) return c[prop];
  if (src <= list[0].t) return list[0].v;
  const last = list[list.length - 1];
  if (src >= last.t) return last.v;
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i];
    const b = list[i + 1];
    if (src < b.t) {
      const p = (src - a.t) / Math.max(1e-9, b.t - a.t);
      const e = a.ease === 'hold' ? 0 : a.ease === 'linear' ? p : p * p * (3 - 2 * p);
      return a.v + (b.v - a.v) * e;
    }
  }
  return last.v;
}

/** ASS file for one text clip, for the part of it inside window [w0, w1). */
function buildTextAss(c, W, H, window, factors = ASS_EM) {
  const spec = c.text;
  const f = FONTS[spec.font] || FONTS.Montserrat;
  const fontPx = spec.size * H;
  const dur = c.out - c.in;
  const end = c.start + dur;
  const outline = spec.box ? fontPx * 0.25 : spec.outlineWidth * fontPx;
  const head = [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: T,${familyOf(spec.font)},${(fontPx * (factors[spec.font] || factors.Montserrat)).toFixed(1)},${assColor(spec.color)},${assColor(spec.color)},${assColor(spec.box ? spec.boxColor : spec.outline)},${assColor(spec.boxColor)},0,0,0,0,100,100,0,0,${spec.box ? 3 : 1},${outline.toFixed(1)},0,5,0,0,0,1`,
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const [w0, w1] = window;
  const a0 = Math.max(c.start, w0);
  const a1 = Math.min(end, w1);
  if (a1 - a0 < 0.005) return null;
  // times where the picture changes: animations and keyframes are sampled, still parts are one event
  const animated = c.keyframes && Object.values(c.keyframes).some((l) => l && l.length);
  const cuts = new Set([a0, a1]);
  const sample = (from, to, step) => {
    for (let t = from; t < to; t += step) if (t > a0 && t < a1) cuts.add(Math.round(t * 1000) / 1000);
  };
  if (c.loop) sample(c.start, end, 1 / 30);
  else if (animated) sample(c.start, end, 1 / 15);
  else {
    if (spec.animIn !== 'none') sample(c.start, c.start + (spec.animIn === 'typewriter' ? Math.min(1.2, dur * 0.6) : ANIM_IN), 1 / 30);
    if (spec.animOut !== 'none') sample(end - ANIM_OUT, end, 1 / 30);
  }
  const times = [...cuts].sort((a, b) => a - b);
  const an = spec.align === 'left' ? 4 : spec.align === 'right' ? 6 : 5;
  const lines = [];
  for (let i = 0; i < times.length - 1; i++) {
    const s = times[i];
    const e = times[i + 1];
    // loops are sampled once per frame, so use the frame's own time; other animations use the middle
    const tm = c.loop ? s : (s + e) / 2;
    const T = tm - c.start;
    const src = c.in + T;
    const st = textAnim(spec, T, dur);
    const alpha = st.alpha * kfValue(c, 'opacity', src);
    if (alpha <= 0.001) continue;
    const lp = loop.value(c.loop, T);
    const x = W / 2 + (kfValue(c, 'x', src) + lp.dx) * W;
    const y = H / 2 + (kfValue(c, 'y', src) + st.dy + lp.dy) * H;
    const sc = Math.round(kfValue(c, 'scale', src) * st.scale * lp.scale * 1000) / 10;
    const rot = -(kfValue(c, 'rotation', src) + lp.rot);
    const a = Math.round((1 - Math.min(1, alpha)) * 255).toString(16).padStart(2, '0').toUpperCase();
    const vis = visibleLines(spec.text, st.chars);
    const lineH = fontPx * f.lineHeight * (sc / 100);
    vis.forEach((ln, li) => {
      if (!ln) return;
      // one event per line, spaced like the preview, all rotating around the block's center
      const ly = y + (li - (vis.length - 1) / 2) * lineH;
      lines.push(`Dialogue: 0,${assTime(s - w0)},${assTime(e - w0)},T,,0,0,0,,{\\an${an}\\pos(${Math.round(x)},${Math.round(ly)})\\org(${Math.round(x)},${Math.round(y)})\\fscx${sc}\\fscy${sc}\\frz${num(rot)}\\alpha&H${a}&}${clean(ln)}`);
    });
  }
  return [...head, ...lines, ''].join('\n');
}

const num = (n) => (Math.round(n * 1000) / 1000).toString();

module.exports = { buildAss, buildTextAss, assColor, assTime };
