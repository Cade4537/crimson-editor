// Writes caption pages (built by src/lib/captions.ts) as an ASS subtitle file for FFmpeg to
// burn into the video. Matches the preview: same font, size, outline, position, line breaks
// and the highlighted word.

/** Montserrat's line height (ascent + descent) in em: ASS font sizes are line heights. */
const LINE_HEIGHT_EM = 1.219;
const FONT_NAME = 'Montserrat';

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
function buildAss(pages, style, W, H, window) {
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
    `Style: Cap,${FONT_NAME},${(fontPx * LINE_HEIGHT_EM).toFixed(1)},${assColor(style.color)},${assColor(style.color)},${assColor(style.box ? style.boxColor : style.outline)},${assColor(style.boxColor)},0,0,0,0,100,100,0,0,${style.box ? 3 : 1},${outline.toFixed(1)},0,5,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const [w0, w1] = window;
  const pos = `{\\an5\\pos(${Math.round(W / 2)},${Math.round(style.y * H)})}`;
  const lines = [];
  for (const page of pages) {
    if (page.end <= w0 || page.start >= w1) continue;
    const text = (active) =>
      page.words
        .map((w, i) => {
          let word = clean(style.uppercase ? w.w.toUpperCase() : w.w);
          if (style.karaoke && i === active) word = `{\\c${assColor(style.highlight)}}${word}{\\c${assColor(style.color)}}`;
          return (page.breaks.includes(i) ? '\\N' : i ? ' ' : '') + word;
        })
        .join('');
    // One event per highlighted word (or one for the whole page without karaoke).
    const spans = style.karaoke
      ? page.words.map((w, i) => [i === 0 ? page.start : w.s, i + 1 < page.words.length ? page.words[i + 1].s : page.end, i])
      : [[page.start, page.end, -1]];
    for (const [s, e, i] of spans) {
      const a = Math.max(s, w0);
      const b = Math.min(e, w1);
      if (b - a < 0.005) continue;
      lines.push(`Dialogue: 0,${assTime(a - w0)},${assTime(b - w0)},Cap,,0,0,0,,${pos}${text(i)}`);
    }
  }
  return [...head, ...lines, ''].join('\n');
}

module.exports = { buildAss, assColor, assTime };
