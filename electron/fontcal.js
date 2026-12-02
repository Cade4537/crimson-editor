// Measures how the bundled FFmpeg (libass) sizes each bundled font, so exported text matches
// the preview on any FFmpeg build. libass picks a font's line metrics differently depending on
// its version, its font provider and flags inside the font, so the factor is measured, not
// assumed. Runs once per app session (about half a second).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ffmpeg } = require('./ffmpeg');

const FONTS_DIR = path.join(__dirname, '..', 'assets', 'fonts');

/** Per font: file family name, capital height in em, and HHHH ink span over cap height. */
const FONT_META = {
  Montserrat: { family: 'Crimson Montserrat', cap: 0.7, span: 4.406, fallback: 1.556 },
  'Bebas Neue': { family: 'Crimson Bebas', cap: 0.7, span: 2.283, fallback: 1.296 },
  Inter: { family: 'Crimson Inter', cap: 0.728, span: 3.926, fallback: 1.427 },
};

const SIZE = 200;
const BOX = 1000;
let cached = null;

async function measure(dir, family) {
  const ass = [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${BOX}`, `PlayResY: ${BOX}`, '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: T,${family},${SIZE},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,0:00:01.00,T,,0,0,0,,{\\an5\\pos(${BOX / 2},${BOX / 2})}HHHH`, '',
  ].join('\n');
  const name = `${family.replace(/\W/g, '')}.ass`;
  fs.writeFileSync(path.join(dir, name), ass);
  const chunks = [];
  await ffmpeg(['-f', 'lavfi', '-i', `color=black:s=${BOX}x${BOX}:d=1`, '-vf', `subtitles=filename=${name}:fontsdir=fonts,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'], {
    cwd: dir,
    onStdout: (d) => chunks.push(d),
  }).promise;
  const px = Buffer.concat(chunks);
  let top = -1;
  let bottom = -1;
  let left = BOX;
  let right = -1;
  for (let y = 0; y < BOX; y++) {
    for (let x = 0; x < BOX; x++) {
      if (px[y * BOX + x] > 128) {
        if (top < 0) top = y;
        bottom = y;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
  }
  return { cap: bottom - top + 1, span: right - left + 1 };
}

/**
 * ASS font size per em for each font id, measured with this FFmpeg. If a font can't be found
 * by libass (it would draw another font), its factor falls back to a typical value and it is
 * reported in `missing`.
 */
function calibrateFonts() {
  if (cached) return cached;
  cached = (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-fontcal-'));
    fs.mkdirSync(path.join(dir, 'fonts'));
    for (const f of fs.readdirSync(FONTS_DIR)) if (f.endsWith('.ttf')) fs.copyFileSync(path.join(FONTS_DIR, f), path.join(dir, 'fonts', f));
    const factors = {};
    const missing = [];
    const details = {};
    try {
      for (const [id, meta] of Object.entries(FONT_META)) {
        try {
          const m = await measure(dir, meta.family);
          const em = m.cap / meta.cap;
          const ratio = m.span / m.cap;
          details[id] = { ...m, ratio: Math.round(ratio * 1000) / 1000 };
          // a different font has a different shape: HHHH width against its height gives it away
          if (m.cap < 20 || Math.abs(ratio / meta.span - 1) > 0.08) {
            missing.push(id);
            factors[id] = meta.fallback;
          } else factors[id] = Math.round((SIZE / em) * 1000) / 1000;
        } catch {
          missing.push(id);
          factors[id] = meta.fallback;
        }
      }
    } finally {
      fs.rm(dir, { recursive: true, force: true }, () => {});
    }
    return { factors, missing, details };
  })();
  return cached;
}

module.exports = { calibrateFonts, FONT_META };
