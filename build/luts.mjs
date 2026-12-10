// Builds the built-in LUTs (original color looks made from math here) as .cube files.
// Run with: node build/luts.mjs  (writes assets/luts/*.cube and luts.json)
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { toCube } = require('../electron/lut.js');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'assets', 'luts');
fs.mkdirSync(out, { recursive: true });

const N = 33;
const clamp = (v) => Math.max(0, Math.min(1, v));
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const sat = (c, s) => { const l = luma(c); return c.map((v) => l + (v - l) * s); };
const curve = (v, amt) => { const s = v * v * (3 - 2 * v); return v + (s - v) * amt; }; // gentle S curve
const lift = (v, black, white = 1) => black + v * (white - black);
const mixc = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const hue = ([r, g, b]) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 1e-6) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return ((h * 60) + 360) % 360;
};

const LOOKS = [
  { id: 'teal-orange', name: 'Teal and Orange', fn: (c) => {
    const l = luma(c);
    const toned = mixc(c, l < 0.5 ? [c[0] * 0.85, c[1] * 1.02, c[2] * 1.12] : [c[0] * 1.1, c[1] * 1.0, c[2] * 0.86], Math.abs(l - 0.5) * 1.6);
    return sat(toned, 1.15).map((v) => curve(v, 0.35));
  } },
  { id: 'warm-film', name: 'Warm Film', fn: (c) => sat([c[0] * 1.06, c[1] * 1.01, c[2] * 0.9], 0.85).map((v) => lift(curve(v, 0.3), 0.05, 0.97)) },
  { id: 'cool-night', name: 'Cool Night', fn: (c) => sat([c[0] * 0.82, c[1] * 0.95, c[2] * 1.15], 0.7).map((v) => curve(Math.pow(v, 1.15), 0.25)) },
  { id: 'bleach', name: 'Bleach Bypass', fn: (c) => sat(c, 0.45).map((v) => curve(v, 0.7)) },
  { id: 'vintage', name: 'Vintage Fade', fn: (c) => { const t = sat(c, 0.75); return [lift(t[0] * 1.03, 0.08, 0.96), lift(t[1] * 1.02, 0.07, 0.94), lift(t[2] * 0.88, 0.1, 0.86)]; } },
  { id: 'crimson', name: 'Crimson', fn: (c) => {
    // reds stay rich, everything else is pulled toward gray, with a bit more contrast
    const h = hue(c);
    const red = Math.max(0, 1 - Math.min(Math.abs(h - 0), Math.abs(h - 360)) / 35);
    return sat(c, 0.35 + 1.0 * red).map((v) => curve(v, 0.4));
  } },
  { id: 'mono', name: 'Mono Contrast', fn: (c) => { const l = curve(luma(c), 0.6); return [l, l, l]; } },
  { id: 'vibrant', name: 'Vibrant', fn: (c) => sat(c, 1.35).map((v) => curve(v, 0.2)) },
];

const list = [];
for (const look of LOOKS) {
  const data = new Float32Array(N * N * N * 3);
  let i = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    const v = look.fn([r / (N - 1), g / (N - 1), b / (N - 1)]).map(clamp);
    data[i++] = v[0]; data[i++] = v[1]; data[i++] = v[2];
  }
  fs.writeFileSync(path.join(out, `${look.id}.cube`), toCube({ size: N, min: [0, 0, 0], max: [1, 1, 1] }, data, `Crimson ${look.name}`));
  list.push({ id: look.id, name: look.name, file: `${look.id}.cube` });
}
fs.writeFileSync(path.join(out, 'luts.json'), JSON.stringify(list, null, 2) + '\n');
console.log(`${list.length} LUTs`);
