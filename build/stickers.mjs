// Builds the built-in sticker pack: original designs drawn here as SVG and rendered to PNG.
// Run with: node build/stickers.mjs  (writes assets/stickers/*.png and stickers.json)
import { Resvg } from '@resvg/resvg-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'assets', 'stickers');
fs.mkdirSync(out, { recursive: true });
const font = path.join(root, 'assets', 'fonts', 'CrimsonBebas.ttf');

const CRIMSON = '#c8102e';
const DARK = '#1b1b1f';
const YELLOW = '#ffd23f';
const ORANGE = '#ff7a1a';

// white sticker border and a soft shadow around whatever is inside
const sticker = (body, border = 18) => `
  <defs>
    <filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="8" flood-color="#000" flood-opacity="0.35"/></filter>
  </defs>
  <g filter="url(#sh)">
    <g stroke="#fff" stroke-width="${border * 2}" stroke-linejoin="round" stroke-linecap="round" fill="#fff">${body
      .replace(/fill="(?!none)[^"]*"/g, 'fill="#fff"')
      .replace(/stroke="(?!none)[^"]*"/g, 'stroke="#fff"')
      .replace(/stroke-width="([\d.]+)"/g, (_, w) => `stroke-width="${Number(w) + border * 2}"`)}</g>
    ${body}
  </g>`;

const burst = (points, r1, r2, cx = 256, cy = 256) => {
  const p = [];
  for (let i = 0; i < points * 2; i++) {
    const a = (Math.PI * i) / points - Math.PI / 2;
    const r = i % 2 ? r2 : r1;
    p.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
  }
  return p.join(' ');
};
const star = (cx, cy, r) => burst(5, r, r * 0.45, cx, cy);
const word = (text, size, fill, y = 256, stroke = DARK, sw = 10, rotate = -6) =>
  `<text x="256" y="${y}" text-anchor="middle" dominant-baseline="central" font-family="Crimson Bebas" font-size="${size}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" paint-order="stroke" stroke-linejoin="round" transform="rotate(${rotate} 256 256)">${text}</text>`;

// faces share a round head
const face = (inner, color = YELLOW) => sticker(`<circle cx="256" cy="256" r="190" fill="${color}" stroke="${DARK}" stroke-width="12"/>${inner}`);

const STICKERS = [
  // arrows and highlights
  { id: 'arrow-right', name: 'Arrow', cat: 'Arrows', svg: sticker(`<path d="M70 300 C 150 300 220 280 300 230 L 280 180 L 450 220 L 340 350 L 330 300 C 250 340 160 355 70 350 Z" fill="${CRIMSON}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>`) },
  { id: 'arrow-down', name: 'Arrow down', cat: 'Arrows', svg: sticker(`<path d="M206 60 H306 V290 H390 L256 450 L122 290 H206 Z" fill="${CRIMSON}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>`) },
  { id: 'arrow-curve', name: 'Curved arrow', cat: 'Arrows', svg: sticker(`<path d="M90 400 C 90 200 230 110 380 150" fill="none" stroke="${CRIMSON}" stroke-width="34" stroke-linecap="round"/><path d="M330 90 L 430 160 L 330 220 Z" fill="${CRIMSON}" stroke="${CRIMSON}" stroke-width="16" stroke-linejoin="round"/>`, 14) },
  { id: 'circle', name: 'Circle it', cat: 'Arrows', svg: `<g fill="none" stroke="${CRIMSON}" stroke-width="22" stroke-linecap="round"><path d="M410 170 C 470 260 400 420 250 430 C 110 440 40 330 70 230 C 100 120 230 60 350 100 C 390 112 420 140 430 160"/></g>` },
  { id: 'underline', name: 'Underline', cat: 'Arrows', svg: `<path d="M40 300 C 150 270 300 262 470 280 M80 340 C 200 318 330 316 440 326" fill="none" stroke="${CRIMSON}" stroke-width="20" stroke-linecap="round"/>` },
  { id: 'x-mark', name: 'X', cat: 'Arrows', svg: sticker(`<path d="M120 120 L392 392 M392 120 L120 392" stroke="${CRIMSON}" stroke-width="70" stroke-linecap="round" fill="none"/>`) },
  { id: 'check', name: 'Check', cat: 'Arrows', svg: sticker(`<path d="M100 270 L210 380 L420 140" stroke="#2bb673" stroke-width="70" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`) },
  // shapes
  { id: 'star', name: 'Star', cat: 'Shapes', svg: sticker(`<polygon points="${star(256, 270, 210)}" fill="${YELLOW}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>`) },
  { id: 'sparkle', name: 'Sparkle', cat: 'Shapes', svg: sticker(`<path d="M256 40 C 270 180 330 240 470 256 C 330 272 270 330 256 470 C 242 330 182 272 42 256 C 182 240 242 180 256 40 Z" fill="${YELLOW}" stroke="${DARK}" stroke-width="8"/><path d="M410 70 C 414 110 430 124 466 128 C 430 132 414 148 410 186 C 406 148 390 132 354 128 C 390 124 406 110 410 70 Z" fill="#fff8d6" stroke="${DARK}" stroke-width="6"/>`) },
  { id: 'heart', name: 'Heart', cat: 'Shapes', svg: sticker(`<path d="M256 440 C 120 340 50 270 50 180 C 50 110 105 60 170 60 C 210 60 240 82 256 115 C 272 82 302 60 342 60 C 407 60 462 110 462 180 C 462 270 392 340 256 440 Z" fill="${CRIMSON}" stroke="${DARK}" stroke-width="10"/><path d="M120 150 C 125 120 145 105 170 102" stroke="#fff" stroke-opacity="0.7" stroke-width="16" stroke-linecap="round" fill="none"/>`) },
  { id: 'fire', name: 'Fire', cat: 'Shapes', svg: sticker(`<path d="M256 470 C 140 470 80 390 90 300 C 100 220 170 190 180 110 C 230 150 240 200 236 240 C 270 200 290 130 270 50 C 380 110 440 220 430 320 C 422 410 360 470 256 470 Z" fill="${ORANGE}" stroke="${DARK}" stroke-width="10"/><path d="M256 450 C 200 450 170 410 176 360 C 182 320 220 300 226 260 C 262 290 270 320 266 350 C 290 330 300 300 296 270 C 340 310 350 350 342 390 C 334 430 300 450 256 450 Z" fill="${YELLOW}"/>`) },
  { id: 'lightning', name: 'Lightning', cat: 'Shapes', svg: sticker(`<path d="M290 40 L110 290 H240 L200 470 L400 200 H270 Z" fill="${YELLOW}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>`) },
  { id: 'crown', name: 'Crown', cat: 'Shapes', svg: sticker(`<path d="M70 380 L60 150 L170 260 L256 110 L342 260 L452 150 L442 380 Z" fill="${YELLOW}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/><rect x="70" y="370" width="372" height="60" rx="10" fill="#f0b400" stroke="${DARK}" stroke-width="10"/><circle cx="256" cy="400" r="16" fill="${CRIMSON}"/><circle cx="160" cy="400" r="12" fill="#3a7bd5"/><circle cx="352" cy="400" r="12" fill="#3a7bd5"/>`) },
  { id: 'skull', name: 'Skull', cat: 'Shapes', svg: sticker(`<path d="M256 50 C 140 50 70 130 70 230 C 70 300 110 340 150 360 V 430 H 362 V 360 C 402 340 442 300 442 230 C 442 130 372 50 256 50 Z" fill="#f2f2f2" stroke="${DARK}" stroke-width="10"/><ellipse cx="185" cy="240" rx="50" ry="56" fill="${DARK}"/><ellipse cx="327" cy="240" rx="50" ry="56" fill="${DARK}"/><path d="M256 290 L232 340 H280 Z" fill="${DARK}"/><path d="M200 430 V 390 M240 430 V 390 M280 430 V 390 M320 430 V 390" stroke="${DARK}" stroke-width="10"/>`) },
  { id: 'speech', name: 'Speech bubble', cat: 'Shapes', svg: sticker(`<path d="M256 60 C 380 60 470 130 470 220 C 470 310 380 380 256 380 C 230 380 205 377 182 372 L 90 450 L 110 350 C 66 320 42 272 42 220 C 42 130 132 60 256 60 Z" fill="#fff" stroke="${DARK}" stroke-width="12"/>`, 10) },
  { id: 'thought', name: 'Thought bubble', cat: 'Shapes', svg: sticker(`<path d="M150 130 C 160 70 240 50 280 90 C 320 50 410 70 410 140 C 470 150 480 240 430 270 C 450 330 380 370 330 340 C 300 390 210 390 190 340 C 130 360 70 310 100 260 C 50 230 70 140 150 130 Z" fill="#fff" stroke="${DARK}" stroke-width="12"/><circle cx="130" cy="400" r="26" fill="#fff" stroke="${DARK}" stroke-width="10"/><circle cx="80" cy="455" r="15" fill="#fff" stroke="${DARK}" stroke-width="8"/>`, 10) },
  // reactions
  { id: 'laugh', name: 'Laughing', cat: 'Faces', svg: face(`<path d="M160 210 L210 240 L160 260 M352 210 L302 240 L352 260" stroke="${DARK}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M150 300 H362 C 362 380 310 420 256 420 C 202 420 150 380 150 300 Z" fill="${DARK}"/><path d="M190 370 C 220 350 292 350 322 370 C 300 405 212 405 190 370 Z" fill="#ff6b6b"/><path d="M120 250 C 90 290 100 330 125 330 C 150 330 150 290 120 250 Z M392 250 C 422 290 412 330 387 330 C 362 330 362 290 392 250 Z" fill="#4fc3f7"/>`) },
  { id: 'shocked', name: 'Shocked', cat: 'Faces', svg: face(`<ellipse cx="190" cy="220" rx="34" ry="44" fill="#fff" stroke="${DARK}" stroke-width="10"/><ellipse cx="322" cy="220" rx="34" ry="44" fill="#fff" stroke="${DARK}" stroke-width="10"/><circle cx="190" cy="226" r="14" fill="${DARK}"/><circle cx="322" cy="226" r="14" fill="${DARK}"/><ellipse cx="256" cy="350" rx="44" ry="56" fill="${DARK}"/><path d="M150 150 L210 160 M362 150 L302 160" stroke="${DARK}" stroke-width="12" stroke-linecap="round"/>`) },
  { id: 'cool', name: 'Cool', cat: 'Faces', svg: face(`<path d="M110 200 H402 V230 C 402 280 370 300 330 300 C 290 300 270 270 266 240 H246 C 242 270 222 300 182 300 C 142 300 110 280 110 230 Z" fill="${DARK}"/><path d="M140 225 L180 215" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity="0.6"/><path d="M190 360 C 230 390 300 385 330 350" stroke="${DARK}" stroke-width="14" stroke-linecap="round" fill="none"/>`) },
  { id: 'crying', name: 'Crying', cat: 'Faces', svg: face(`<path d="M160 230 C 180 210 210 210 230 230 M282 230 C 302 210 332 210 352 230" stroke="${DARK}" stroke-width="14" stroke-linecap="round" fill="none"/><path d="M170 245 V 420 M342 245 V 420" stroke="#4fc3f7" stroke-width="30" stroke-linecap="round"/><path d="M200 370 C 230 340 282 340 312 370" stroke="${DARK}" stroke-width="14" stroke-linecap="round" fill="none"/>`) },
  { id: 'angry', name: 'Angry', cat: 'Faces', svg: face(`<path d="M150 180 L230 220 M362 180 L282 220" stroke="${DARK}" stroke-width="16" stroke-linecap="round"/><circle cx="195" cy="250" r="20" fill="${DARK}"/><circle cx="317" cy="250" r="20" fill="${DARK}"/><path d="M190 370 C 230 330 282 330 322 370" stroke="${DARK}" stroke-width="14" stroke-linecap="round" fill="none"/>`, '#ff5a4e') },
  { id: 'thinking', name: 'Thinking', cat: 'Faces', svg: face(`<path d="M160 190 C 180 175 210 175 230 185 M300 200 L350 200" stroke="${DARK}" stroke-width="12" stroke-linecap="round" fill="none"/><circle cx="195" cy="235" r="18" fill="${DARK}"/><circle cx="325" cy="235" r="18" fill="${DARK}"/><path d="M220 340 H310" stroke="${DARK}" stroke-width="14" stroke-linecap="round"/><path d="M150 470 C 140 420 170 380 230 380 C 270 380 290 400 280 420 C 270 440 230 430 220 440 C 210 455 200 470 150 470 Z" fill="#f0b400" stroke="${DARK}" stroke-width="10"/>`) },
  // words and badges
  { id: 'wow', name: 'WOW', cat: 'Words', svg: sticker(`<polygon points="${burst(14, 240, 175)}" fill="${YELLOW}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>${word('WOW', 190, CRIMSON)}`) },
  { id: 'omg', name: 'OMG', cat: 'Words', svg: sticker(`<polygon points="${burst(12, 240, 180)}" fill="#7c4dff" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>${word('OMG', 180, '#fff')}`) },
  { id: 'lol', name: 'LOL', cat: 'Words', svg: sticker(`<circle cx="256" cy="256" r="200" fill="#4fc3f7" stroke="${DARK}" stroke-width="10"/>${word('LOL', 200, '#fff', 266, DARK, 12, 0)}`) },
  { id: 'bruh', name: 'BRUH', cat: 'Words', svg: sticker(`<rect x="40" y="150" width="432" height="212" rx="40" fill="${DARK}" stroke="${DARK}" stroke-width="8"/>${word('BRUH', 170, YELLOW, 262, DARK, 0, -4)}`) },
  { id: 'gg', name: 'GG', cat: 'Gaming', svg: sticker(`<path d="M100 120 H412 L452 256 L412 392 H100 L60 256 Z" fill="${CRIMSON}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>${word('GG', 230, '#fff', 266, DARK, 12, 0)}`) },
  { id: 'clutch', name: 'CLUTCH', cat: 'Gaming', svg: sticker(`<path d="M30 190 L482 150 L470 340 L42 370 Z" fill="${DARK}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>${word('CLUTCH', 150, YELLOW, 262, CRIMSON, 8, -5)}`) },
  { id: 'ace', name: 'ACE', cat: 'Gaming', svg: sticker(`<polygon points="${star(256, 260, 230)}" fill="${CRIMSON}" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>${word('ACE', 140, '#fff', 270, DARK, 10, 0)}`) },
  { id: 'headshot', name: 'Crosshair', cat: 'Gaming', svg: sticker(`<circle cx="256" cy="256" r="150" fill="none" stroke="${CRIMSON}" stroke-width="26"/><circle cx="256" cy="256" r="18" fill="${CRIMSON}"/><path d="M256 60 V 170 M256 342 V 452 M60 256 H 170 M342 256 H 452" stroke="${CRIMSON}" stroke-width="26" stroke-linecap="round"/>`, 12) },
  { id: 'new', name: 'NEW', cat: 'Words', svg: sticker(`<polygon points="${burst(16, 220, 190)}" fill="#2bb673" stroke="${DARK}" stroke-width="10" stroke-linejoin="round"/>${word('NEW', 160, '#fff', 266, DARK, 10, -10)}`) },
];

const manifest = [];
for (const s of STICKERS) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="-36 -36 584 584">${s.svg}</svg>`;
  const png = new Resvg(svg, { font: { fontFiles: [font], loadSystemFonts: false, defaultFontFamily: 'Crimson Bebas' } }).render().asPng();
  fs.writeFileSync(path.join(out, `${s.id}.png`), png);
  manifest.push({ id: s.id, name: s.name, category: s.cat, file: `${s.id}.png` });
}
fs.writeFileSync(path.join(out, 'stickers.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`${manifest.length} stickers`);
